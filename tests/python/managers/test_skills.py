"""Skills: frame-agnostic content presets, CRUD + on-demand rendering.

If this silently breaks: a fan-out to several frames re-fetches non-date-
seeded content per frame (showing different content on each "of the day"
send); concurrent renders of the same skill clobber each other's
config.json/xotd.bin; a render failure crashes instead of degrading to a
per-mapping failure.

Text-mode (joke/quote/scripture/word) rendering subprocess-execs a script --
like scene_packs.py's widget execution and xotd.py's old per-instance
execution, the actual subprocess is faked here (see _FakeProcess) rather
than really invoking python3, matching this suite's existing carve-out for
subprocess-based execution (see test_scene_packs.py's module docstring).
"""

from __future__ import annotations

import asyncio
import os

import pytest

from custom_components.digital_frames.const import DOMAIN
from custom_components.digital_frames.skills import SkillError, SkillManager

_XOTD_PACK = {
    "id": "xotd",
    "script_url": "addons/xotd/xotd_renderer.py",
    "config_schema": [
        {"name": "content_mode"},
        {"name": "theme"},
        {"name": "drop_cap"},
        {"name": "joke_feed"},
        {"name": "quote_feed"},
        {"name": "word_feed"},
        {"name": "bible_translation"},
        {"name": "scripture_source"},
    ],
}


class _FakeScenePacks:
    def __init__(self, pack=None):
        self.pack = pack or dict(_XOTD_PACK)
        self.get_pack_calls = 0

    async def async_get_pack(self, pack_id):
        self.get_pack_calls += 1
        assert pack_id == "xotd"
        return self.pack


class _FakeLibrary:
    def __init__(self, images=None):
        self.images = images or []
        self.uploads = []

    async def async_list_images(self):
        return list(self.images)

    async def async_upload(self, filename, raw_bytes, albums=None):
        record = {"image_id": f"uploaded_{len(self.uploads)}", "filename": filename, "albums": list(albums or [])}
        self.uploads.append({**record, "raw": raw_bytes})
        self.images.append(record)
        return record

    async def async_get_original(self, image_id):
        for up in self.uploads:
            if up["image_id"] == image_id:
                return up["raw"], "image/png"
        raise KeyError(image_id)


class _FakeProcess:
    def __init__(self, returncode=0, stdout=b"rendered ok", stderr=b"", hang=False):
        self.returncode = returncode
        self._stdout = stdout
        self._stderr = stderr
        self._hang = hang
        self.killed = False

    async def communicate(self):
        if self._hang:
            await asyncio.sleep(10)
        return self._stdout, self._stderr

    def kill(self):
        self.killed = True


@pytest.fixture
def fake_scene_packs():
    return _FakeScenePacks()


@pytest.fixture
def fake_library():
    return _FakeLibrary()


@pytest.fixture
def skill_manager(hass, fake_library, fake_scene_packs):
    return SkillManager(hass, fake_library, fake_scene_packs)


@pytest.fixture
def mock_script_download(aioclient_mock):
    """Local renderer script execution - no network downloads to mock."""
    return aioclient_mock


def _fake_subprocess_exec_writing_bin(bin_bytes=b"fake-bin-bytes", **process_kwargs):
    """A fake asyncio.create_subprocess_exec that writes *bin_bytes* to the
    xotd.bin path the real renderer would have written, next to the
    --config path it's invoked with (args[4])."""

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(bin_bytes)
        return _FakeProcess(**process_kwargs)

    return _fake_exec


# ---------------------------------------------------------------------------
# CRUD + built-in seeding
# ---------------------------------------------------------------------------


async def test_built_in_skills_seeded_on_first_load(skill_manager):
    await skill_manager.async_load()
    skills = await skill_manager.async_list_skills()
    names = {s["name"] for s in skills}
    assert names == {
        "Word of the Day",
        "Joke of the Day",
        "Quote of the Day",
        "Scripture of the Day",
        "Daily Agenda",
        "Daily Newspaper",
    }


async def test_built_ins_not_reseeded_after_user_deletes_one(hass, fake_library, fake_scene_packs):
    first = SkillManager(hass, fake_library, fake_scene_packs)
    await first.async_load()
    skills = await first.async_list_skills()
    victim = next(s for s in skills if s["skill_id"] != "daily_agenda")
    await first.async_delete_skill(victim["skill_id"])

    second = SkillManager(hass, fake_library, fake_scene_packs)
    await second.async_load()
    remaining = await second.async_list_skills()
    assert len(remaining) == 5
    assert victim["skill_id"] not in {s["skill_id"] for s in remaining}


async def test_deleted_daily_agenda_stays_deleted_on_reload(
    hass, fake_library, fake_scene_packs
):
    first = SkillManager(hass, fake_library, fake_scene_packs)
    await first.async_load()
    assert any(s["skill_id"] == "daily_agenda" for s in await first.async_list_skills())
    await first.async_delete_skill("daily_agenda")

    second = SkillManager(hass, fake_library, fake_scene_packs)
    await second.async_load()
    ids = {s["skill_id"] for s in await second.async_list_skills()}
    assert "daily_agenda" not in ids


async def test_create_custom_skill(skill_manager):
    await skill_manager.async_load()
    result = await skill_manager.async_save_skill("My Joke", "joke", {"joke_feed": "icanhazdadjoke"})
    assert result["name"] == "My Joke"
    assert result["content_mode"] == "joke"


async def test_name_collision_with_builtin_gets_disambiguated(skill_manager):
    await skill_manager.async_load()
    result = await skill_manager.async_save_skill("Word of the Day", "word", {})
    assert result["name"] == "Word of the Day (2)"


async def test_update_existing_skill(skill_manager):
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom", "joke", {"joke_feed": "icanhazdadjoke"})
    updated = await skill_manager.async_save_skill(
        "Renamed", "quote", {"quote_feed": "zenquotes"}, skill_id=created["skill_id"]
    )
    assert updated["skill_id"] == created["skill_id"]
    assert updated["name"] == "Renamed"
    assert updated["content_mode"] == "quote"


async def test_update_of_deleted_skill_fails_cleanly(skill_manager):
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Temp", "joke", {})
    await skill_manager.async_delete_skill(created["skill_id"])
    with pytest.raises(SkillError, match="not found"):
        await skill_manager.async_save_skill("Temp2", "joke", {}, skill_id=created["skill_id"])


async def test_invalid_content_mode_rejected(skill_manager):
    await skill_manager.async_load()
    with pytest.raises(SkillError, match="Invalid content_mode"):
        await skill_manager.async_save_skill("Bad", "carrier_pigeon", {})


async def test_image_feed_requires_known_provider(skill_manager):
    await skill_manager.async_load()
    with pytest.raises(SkillError, match="feed_provider"):
        await skill_manager.async_save_skill(
            "Feed", "image_feed", {"feed_provider": "carrier_pigeon"}
        )


async def test_image_album_requires_album_name(skill_manager):
    await skill_manager.async_load()
    with pytest.raises(SkillError, match="needs an album"):
        await skill_manager.async_save_skill("Album", "image_album", {})


async def test_deleting_skill_disarms_referencing_schedules(hass, skill_manager):
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom", "joke", {})

    calls = []

    class _FakeScheduleManager:
        async def async_handle_skill_deleted(self, skill_id):
            calls.append(skill_id)

    hass.data.setdefault(DOMAIN, {})["_schedules"] = _FakeScheduleManager()

    await skill_manager.async_delete_skill(created["skill_id"])
    assert calls == [created["skill_id"]]


# ---------------------------------------------------------------------------
# Rendering: image_feed / image_album (fully in-process, no subprocess)
# ---------------------------------------------------------------------------


async def test_image_album_render_picks_from_named_album(
    hass, skill_manager, fake_library, make_frame_entry
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    fake_library.images = [
        {"image_id": "img1", "albums": ["Vacation"]},
        {"image_id": "img2", "albums": ["Family"]},
    ]
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Vacation Rotation", "image_album", {"album": "Vacation"}
    )

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result == {"kind": "image_id", "image_id": "img1"}


async def test_image_album_with_no_matching_images_raises(
    hass, skill_manager, fake_library, make_frame_entry
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    fake_library.images = [{"image_id": "img1", "albums": ["Family"]}]
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Vacation Rotation", "image_album", {"album": "Vacation"}
    )

    with pytest.raises(SkillError, match="no images"):
        await skill_manager.async_render_for_entry(created["skill_id"], entry)


async def test_image_feed_uploads_tagged_and_returns_image_id(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    aioclient_mock.get(
        "https://api.nasa.gov/planetary/apod",
        json={"media_type": "image", "url": "https://example.com/apod.jpg", "date": "2026-01-01"},
    )
    aioclient_mock.get("https://example.com/apod.jpg", content=b"fake-jpeg-bytes")

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "APOD", "image_feed", {"feed_provider": "nasa_apod"}
    )

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "image_id"
    assert fake_library.uploads[0]["albums"] == ["Image of the Day"]
    assert result["image_id"] == fake_library.uploads[0]["image_id"]


async def test_image_feed_non_image_apod_raises(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    aioclient_mock.get(
        "https://api.nasa.gov/planetary/apod",
        json={"media_type": "video", "url": "https://example.com/apod.mp4", "date": "2026-01-01"},
    )
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "APOD", "image_feed", {"feed_provider": "nasa_apod"}
    )

    with pytest.raises(SkillError, match="not an image"):
        await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert fake_library.uploads == []


async def test_image_feed_deduplicates_downloads_when_already_in_library(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    entry1 = make_frame_entry(entry_id="e1")
    entry1.add_to_hass(hass)
    entry2 = make_frame_entry(entry_id="e2")
    entry2.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.nasa.gov/planetary/apod",
        json={"media_type": "image", "url": "https://example.com/apod.jpg", "date": "2026-01-01"},
    )
    aioclient_mock.get("https://example.com/apod.jpg", content=b"fake-jpeg-bytes")

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "APOD", "image_feed", {"feed_provider": "nasa_apod"}
    )

    # First frame fetch: downloads and uploads image to library album
    res1 = await skill_manager.async_render_for_entry(created["skill_id"], entry1)
    assert res1["kind"] == "image_id"
    assert len(fake_library.uploads) == 1
    image_id_1 = res1["image_id"]

    # Second frame fetch: reuses the image already in the library album without re-uploading
    res2 = await skill_manager.async_render_for_entry(created["skill_id"], entry2)
    assert res2["kind"] == "image_id"
    assert res2["image_id"] == image_id_1
    assert len(fake_library.uploads) == 1


async def test_image_feed_concurrent_renders_deduplicate_in_flight_fetches(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    entry1 = make_frame_entry(entry_id="e1")
    entry1.add_to_hass(hass)
    entry2 = make_frame_entry(entry_id="e2")
    entry2.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.nasa.gov/planetary/apod",
        json={"media_type": "image", "url": "https://example.com/apod.jpg", "date": "2026-01-01"},
    )
    aioclient_mock.get("https://example.com/apod.jpg", content=b"fake-jpeg-bytes")

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "APOD", "image_feed", {"feed_provider": "nasa_apod"}
    )

    # Render for entry1 and entry2 concurrently
    res1, res2 = await asyncio.gather(
        skill_manager.async_render_for_entry(created["skill_id"], entry1),
        skill_manager.async_render_for_entry(created["skill_id"], entry2),
    )
    assert res1["kind"] == "image_id"
    assert res2["kind"] == "image_id"
    assert res1["image_id"] == res2["image_id"]
    assert len(fake_library.uploads) == 1


async def test_image_feed_art_institute_chicago_orientation_aware_and_dedup(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    portrait_1 = make_frame_entry(entry_id="e_p1", width=1440, height=2560, size="31.5_das2")
    portrait_2 = make_frame_entry(entry_id="e_p2", width=1200, height=1600, size="13.3")
    landscape_1 = make_frame_entry(entry_id="e_l1", width=800, height=480, size="7.3")
    for e in (portrait_1, portrait_2, landscape_1):
        e.add_to_hass(hass)

    aic_payload = {
        "config": {"iiif_url": "https://www.artic.edu/iiif/2"},
        "data": [
            {
                "id": 99,
                "title": "Anonymous Workshop Piece",
                "artist_title": "Northern Italian",
                "image_id": "img-portrait-anon",
                "thumbnail": {"width": 1200, "height": 1800},
            },
            {
                "id": 11,
                "title": "Portrait Painting",
                "artist_title": "Vincent van Gogh",
                "image_id": "img-portrait-1",
                "thumbnail": {"width": 1200, "height": 1800},
            },
            {
                "id": 22,
                "title": "Landscape Painting",
                "artist_title": "Claude Monet",
                "image_id": "img-landscape-1",
                "thumbnail": {"width": 1800, "height": 1200},
            },
        ],
    }
    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/search",
        json=aic_payload,
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-portrait-1/full/1686,/0/default.jpg",
        content=b"aic-portrait-jpeg",
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-landscape-1/full/1686,/0/default.jpg",
        content=b"aic-landscape-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "AIC Daily", "image_feed", {"feed_provider": "art_institute_chicago"}
    )

    r_p1 = await skill_manager.async_render_for_entry(created["skill_id"], portrait_1)
    r_p2 = await skill_manager.async_render_for_entry(created["skill_id"], portrait_2)
    r_l1 = await skill_manager.async_render_for_entry(created["skill_id"], landscape_1)

    # Both portrait frames share the same portrait artwork (1 download)
    assert r_p1["image_id"] == r_p2["image_id"]
    # Landscape frame picks the landscape artwork separately
    assert r_l1["image_id"] != r_p1["image_id"]
    assert len(fake_library.uploads) == 2
    assert "_portrait_11.jpg" in fake_library.uploads[0]["filename"]
    assert fake_library.uploads[0]["raw"] == b"aic-portrait-jpeg"
    assert "_landscape_22.jpg" in fake_library.uploads[1]["filename"]
    assert fake_library.uploads[1]["raw"] == b"aic-landscape-jpeg"
    # Overlay off still persists feed metadata so a per-frame Info Box can
    # stamp title/artist/date on the subsequent library send (KPF 45).
    portrait_meta = skill_manager.feed_metadata_for(r_p1["image_id"])
    assert portrait_meta["title"] == "Portrait Painting"
    assert portrait_meta["artist"] == "Vincent van Gogh"
    landscape_meta = skill_manager.feed_metadata_for(r_l1["image_id"])
    assert landscape_meta["title"] == "Landscape Painting"
    assert landscape_meta["artist"] == "Claude Monet"
    # Verify AIC search requests always stay within AIC's 1,000-result cap (page <= 25 for limit=40)
    aic_search_calls = [
        call for call in aioclient_mock.mock_calls
        if "api.artic.edu/api/v1/artworks/search" in str(call[1])
    ]
    assert aic_search_calls
    for call in aic_search_calls:
        params = dict(call[1].query)
        assert int(params["page"]) * int(params["limit"]) <= 1000


async def test_image_feed_met_museum_v1_1_public_domain_and_orientation(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1.1/search",
        json={"total": 2, "objectIDs": [101, 202]},
    )
    # 101 is not public domain -> skipped; 202 is public domain portrait -> picked
    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1/objects/101",
        json={"objectID": 101, "isPublicDomain": False, "primaryImage": "https://images.metmuseum.org/private.jpg"},
    )
    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1/objects/202",
        json={
            "objectID": 202,
            "isPublicDomain": True,
            "primaryImage": "https://images.metmuseum.org/public_portrait.jpg",
            "measurements": [{"elementMeasurements": {"Width": 50.0, "Height": 80.0}}],
        },
    )
    aioclient_mock.get(
        "https://images.metmuseum.org/public_portrait.jpg",
        content=b"met-portrait-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Met Daily", "image_feed", {"feed_provider": "met_museum"}
    )
    res = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    assert res["kind"] == "image_id"
    assert len(fake_library.uploads) == 1
    assert "_portrait_202.jpg" in fake_library.uploads[0]["filename"]
    assert fake_library.uploads[0]["raw"] == b"met-portrait-jpeg"


async def test_image_feed_cleveland_museum_prefers_print_and_orientation(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://openaccess-api.clevelandart.org/api/artworks/",
        json={
            "data": [
                {
                    "id": 94979,
                    "title": "Portrait Work",
                    "images": {
                        "web": {"url": "https://openaccess-cdn.clevelandart.org/web.jpg", "width": "748", "height": "893"},
                        "print": {"url": "https://openaccess-cdn.clevelandart.org/print.jpg", "width": "2849", "height": "3400"},
                    },
                },
                {
                    "id": 151904,
                    "title": "Landscape Work",
                    "images": {
                        "print": {"url": "https://openaccess-cdn.clevelandart.org/land.jpg", "width": "3400", "height": "2247"},
                    },
                },
            ]
        },
    )
    aioclient_mock.get(
        "https://openaccess-cdn.clevelandart.org/print.jpg",
        content=b"cleveland-print-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Cleveland Daily", "image_feed", {"feed_provider": "cleveland_museum"}
    )
    res = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    assert res["kind"] == "image_id"
    assert len(fake_library.uploads) == 1
    assert "_portrait_94979.jpg" in fake_library.uploads[0]["filename"]
    assert fake_library.uploads[0]["raw"] == b"cleveland-print-jpeg"


def _aic_portrait_item(art_id, image_id, title):
    return {
        "id": art_id,
        "title": title,
        "artist_title": "Jean Siméon Chardin",
        "date_display": "c. 1775",
        "image_id": image_id,
        "thumbnail": {"width": 1200, "height": 1800},
    }


def _artwork_id_from_upload(filename):
    return filename.rsplit("_", 1)[-1].removesuffix(".jpg")


async def test_image_feed_aic_skips_previously_shown_artworks_across_days(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock, freezer
):
    """Museum daily feeds must not repeat a recently shown artwork (KPF 28)."""
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/search",
        json={
            "config": {"iiif_url": "https://www.artic.edu/iiif/2"},
            "data": [
                _aic_portrait_item(36495, "img-chardin", "Self-Portrait with a Visor"),
                _aic_portrait_item(11, "img-other", "Portrait Painting"),
            ],
        },
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-chardin/full/1686,/0/default.jpg",
        content=b"aic-chardin-jpeg",
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-other/full/1686,/0/default.jpg",
        content=b"aic-other-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "AIC Daily", "image_feed", {"feed_provider": "art_institute_chicago"}
    )

    freezer.move_to("2026-12-22 08:00:00")
    first = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    first_art_id = _artwork_id_from_upload(fake_library.uploads[0]["filename"])

    # Same-day fan-out still reuses the cached library image.
    again = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    assert again["image_id"] == first["image_id"]
    assert len(fake_library.uploads) == 1

    freezer.move_to("2026-12-24 08:00:00")
    second = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    second_art_id = _artwork_id_from_upload(fake_library.uploads[1]["filename"])

    assert first["image_id"] != second["image_id"]
    assert first_art_id != second_art_id
    assert {first_art_id, second_art_id} == {"36495", "11"}
    assert len(fake_library.uploads) == 2


async def test_image_feed_aic_shown_history_persists_across_reload(
    hass, fake_library, fake_scene_packs, make_frame_entry, aioclient_mock, freezer
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/search",
        json={
            "config": {"iiif_url": "https://www.artic.edu/iiif/2"},
            "data": [
                _aic_portrait_item(36495, "img-chardin", "Self-Portrait with a Visor"),
                _aic_portrait_item(11, "img-other", "Portrait Painting"),
            ],
        },
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-chardin/full/1686,/0/default.jpg",
        content=b"aic-chardin-jpeg",
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-other/full/1686,/0/default.jpg",
        content=b"aic-other-jpeg",
    )

    first_manager = SkillManager(hass, fake_library, fake_scene_packs)
    await first_manager.async_load()
    created = await first_manager.async_save_skill(
        "AIC Daily", "image_feed", {"feed_provider": "art_institute_chicago"}
    )

    freezer.move_to("2026-12-22 08:00:00")
    await first_manager.async_render_for_entry(created["skill_id"], portrait)
    first_art_id = _artwork_id_from_upload(fake_library.uploads[0]["filename"])
    assert first_manager._feed_shown["art_institute_chicago:portrait"] == [first_art_id]

    reloaded = SkillManager(hass, fake_library, fake_scene_packs)
    await reloaded.async_load()
    assert reloaded._feed_shown["art_institute_chicago:portrait"] == [first_art_id]

    freezer.move_to("2026-12-24 08:00:00")
    await reloaded.async_render_for_entry(created["skill_id"], portrait)
    second_art_id = _artwork_id_from_upload(fake_library.uploads[1]["filename"])
    assert second_art_id != first_art_id
    assert {first_art_id, second_art_id} == {"36495", "11"}


async def test_image_feed_aic_cycles_when_candidate_pool_exhausted(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock, freezer
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/search",
        json={
            "config": {"iiif_url": "https://www.artic.edu/iiif/2"},
            "data": [
                _aic_portrait_item(36495, "img-chardin", "Self-Portrait with a Visor"),
                _aic_portrait_item(11, "img-other", "Portrait Painting"),
            ],
        },
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-chardin/full/1686,/0/default.jpg",
        content=b"aic-chardin-jpeg",
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/img-other/full/1686,/0/default.jpg",
        content=b"aic-other-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "AIC Daily", "image_feed", {"feed_provider": "art_institute_chicago"}
    )

    freezer.move_to("2026-12-22 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    first_art_id = _artwork_id_from_upload(fake_library.uploads[0]["filename"])

    freezer.move_to("2026-12-23 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    second_art_id = _artwork_id_from_upload(fake_library.uploads[1]["filename"])
    assert second_art_id != first_art_id

    freezer.move_to("2026-12-24 08:00:00")
    third = await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    third_art_id = _artwork_id_from_upload(fake_library.uploads[2]["filename"])
    assert third["kind"] == "image_id"
    # Pool exhausted: wrap to the least-recently-shown artwork instead of erroring.
    assert third_art_id == first_art_id
    assert skill_manager._feed_shown["art_institute_chicago:portrait"][-1] == first_art_id


async def test_image_feed_met_skips_previously_shown_artworks_across_days(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock, freezer
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1.1/search",
        json={"total": 2, "objectIDs": [101, 202]},
    )
    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1/objects/101",
        json={
            "objectID": 101,
            "isPublicDomain": True,
            "primaryImage": "https://images.metmuseum.org/one.jpg",
            "artistDisplayName": "Johannes Vermeer",
            "measurements": [{"elementMeasurements": {"Width": 50.0, "Height": 80.0}}],
        },
    )
    aioclient_mock.get(
        "https://collectionapi.metmuseum.org/public/collection/v1/objects/202",
        json={
            "objectID": 202,
            "isPublicDomain": True,
            "primaryImage": "https://images.metmuseum.org/two.jpg",
            "artistDisplayName": "Rembrandt",
            "measurements": [{"elementMeasurements": {"Width": 50.0, "Height": 80.0}}],
        },
    )
    aioclient_mock.get("https://images.metmuseum.org/one.jpg", content=b"met-one")
    aioclient_mock.get("https://images.metmuseum.org/two.jpg", content=b"met-two")

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Met Daily", "image_feed", {"feed_provider": "met_museum"}
    )

    freezer.move_to("2026-12-22 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    first_art_id = _artwork_id_from_upload(fake_library.uploads[0]["filename"])

    freezer.move_to("2026-12-24 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    second_art_id = _artwork_id_from_upload(fake_library.uploads[1]["filename"])
    assert first_art_id != second_art_id
    assert {first_art_id, second_art_id} == {"101", "202"}


async def test_image_feed_cleveland_skips_previously_shown_artworks_across_days(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock, freezer
):
    portrait = make_frame_entry(entry_id="e_p", width=1440, height=2560, size="31.5_das2")
    portrait.add_to_hass(hass)

    aioclient_mock.get(
        "https://openaccess-api.clevelandart.org/api/artworks/",
        json={
            "data": [
                {
                    "id": 94979,
                    "title": "Portrait Work",
                    "creators": [{"description": "Claude Monet (French, 1840-1926)"}],
                    "images": {
                        "print": {
                            "url": "https://openaccess-cdn.clevelandart.org/print.jpg",
                            "width": "2849",
                            "height": "3400",
                        },
                    },
                },
                {
                    "id": 151900,
                    "title": "Second Portrait",
                    "creators": [{"description": "Mary Cassatt (American, 1844-1926)"}],
                    "images": {
                        "print": {
                            "url": "https://openaccess-cdn.clevelandart.org/print2.jpg",
                            "width": "2800",
                            "height": "3400",
                        },
                    },
                },
            ]
        },
    )
    aioclient_mock.get(
        "https://openaccess-cdn.clevelandart.org/print.jpg",
        content=b"cleveland-print-jpeg",
    )
    aioclient_mock.get(
        "https://openaccess-cdn.clevelandart.org/print2.jpg",
        content=b"cleveland-print2-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Cleveland Daily", "image_feed", {"feed_provider": "cleveland_museum"}
    )

    freezer.move_to("2026-12-22 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    first_art_id = _artwork_id_from_upload(fake_library.uploads[0]["filename"])

    freezer.move_to("2026-12-24 08:00:00")
    await skill_manager.async_render_for_entry(created["skill_id"], portrait)
    second_art_id = _artwork_id_from_upload(fake_library.uploads[1]["filename"])
    assert first_art_id != second_art_id
    assert {first_art_id, second_art_id} == {"94979", "151900"}


async def test_image_feed_unsplash_requires_key_and_deduplicates_daily(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    await skill_manager.async_load()
    with pytest.raises(SkillError, match="unsplash_access_key"):
        await skill_manager.async_save_skill(
            "Unsplash Missing Key", "image_feed", {"feed_provider": "unsplash"}
        )

    portrait_1 = make_frame_entry(entry_id="e_u1", width=1440, height=2560, size="31.5_das2")
    portrait_2 = make_frame_entry(entry_id="e_u2", width=1200, height=1600, size="13.3")
    portrait_1.add_to_hass(hass)
    portrait_2.add_to_hass(hass)

    aioclient_mock.get(
        "https://api.unsplash.com/photos/random",
        json={
            "id": "abc123XYZ",
            "urls": {"raw": "https://images.unsplash.com/photo-1?ixid=test"},
        },
    )
    aioclient_mock.get(
        "https://images.unsplash.com/photo-1?ixid=test&w=2000&fm=jpg&q=85",
        content=b"unsplash-portrait-jpeg",
    )

    created = await skill_manager.async_save_skill(
        "Unsplash Nature",
        "image_feed",
        {
            "feed_provider": "unsplash",
            "unsplash_access_key": "secret-access-key",
            "unsplash_query": "mountains",
        },
    )
    r1 = await skill_manager.async_render_for_entry(created["skill_id"], portrait_1)
    r2 = await skill_manager.async_render_for_entry(created["skill_id"], portrait_2)

    assert r1["image_id"] == r2["image_id"]
    assert len(fake_library.uploads) == 1
    assert "_portrait_mountains_abc123xyz.jpg" in fake_library.uploads[0]["filename"]
    assert fake_library.uploads[0]["raw"] == b"unsplash-portrait-jpeg"


async def test_image_feed_nasa_earth_observatory_parses_malformed_xmlns_rss(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    entry = make_frame_entry(entry_id="e_eo")
    entry.add_to_hass(hass)

    # Mirrors NASA Science's live WordPress RSS feed (missing space before xmlns:media,
    # non-Earth-Observatory LRO post interleaved at index 0, and HTML-escaped &amp;).
    rss_xml = (
        '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" '
        'xmlns:apod="https://science.nasa.gov/apod/"xmlns:media="http://search.yahoo.com/mrss/">'
        "<channel>"
        "<item><title>LRO Fuel Chart</title>"
        "<link>https://science.nasa.gov/missions/lro/fuel/</link>"
        '<description><![CDATA[<img src="https://assets.science.nasa.gov/lro/chart.png" />]]></description>'
        "</item>"
        "<item><title>Blue Planet</title>"
        "<link>https://science.nasa.gov/earth/earth-observatory/a-gold-view-of-the-blue-planet/</link>"
        "<category><![CDATA[Earth Observatory]]></category>"
        '<description><![CDATA[<img src="https://assets.science.nasa.gov/eo/earth.jpg?w=2000&amp;h=1998&amp;fit=clip" />]]></description>'
        "</item></channel></rss>"
    )
    aioclient_mock.get(
        "https://science.nasa.gov/feed/?science_org=19791%2C22453",
        text=rss_xml,
    )
    aioclient_mock.get(
        "https://assets.science.nasa.gov/eo/earth.jpg?w=2000&h=1998&fit=clip",
        content=b"nasa-eo-jpeg",
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Earth Obs", "image_feed", {"feed_provider": "nasa_earth_observatory"}
    )
    res = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert res["kind"] == "image_id"
    assert len(fake_library.uploads) == 1
    assert fake_library.uploads[0]["filename"].endswith("_earth.jpg")
    assert fake_library.uploads[0]["raw"] == b"nasa-eo-jpeg"


async def test_image_feed_metadata_overlay_validation_and_bin_render(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    import io
    from PIL import Image

    await skill_manager.async_load()
    with pytest.raises(SkillError, match="overlay_position"):
        await skill_manager.async_save_skill(
            "Bad Pos",
            "image_feed",
            {"feed_provider": "art_institute_chicago", "overlay_enabled": True, "overlay_position": "middle_nowhere"},
        )
    with pytest.raises(SkillError, match="overlay_style"):
        await skill_manager.async_save_skill(
            "Bad Style",
            "image_feed",
            {"feed_provider": "art_institute_chicago", "overlay_enabled": True, "overlay_style": "comic_sans"},
        )

    entry = make_frame_entry(entry_id="e_ov", width=1200, height=1600, size="13.3")
    entry.add_to_hass(hass)

    buf = io.BytesIO()
    Image.new("RGB", (600, 800), (40, 120, 180)).save(buf, format="JPEG")
    real_jpeg = buf.getvalue()

    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/search",
        json={
            "config": {"iiif_url": "https://www.artic.edu/iiif/2"},
            "data": [
                {
                    "id": 77,
                    "title": "The Bedroom",
                    "artist_title": "Vincent van Gogh",
                    "date_display": "1889",
                    "image_id": "bedroom-id",
                    "thumbnail": {"width": 1200, "height": 1600},
                }
            ],
        },
    )
    aioclient_mock.get(
        "https://www.artic.edu/iiif/2/bedroom-id/full/1686,/0/default.jpg",
        content=real_jpeg,
    )

    created = await skill_manager.async_save_skill(
        "AIC Placard",
        "image_feed",
        {
            "feed_provider": "art_institute_chicago",
            "overlay_enabled": True,
            "overlay_position": "bottom_right",
            "overlay_style": "museum_placard",
        },
    )
    res = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert res["kind"] == "bin"
    assert len(res["bytes"]) == 960_000
    assert res["preview"].startswith(b"\x89PNG")
    # Clean original image was still stored in library, and metadata persisted
    assert len(fake_library.uploads) == 1
    img_id = fake_library.uploads[0]["image_id"]
    meta = skill_manager._feed_metadata[img_id]
    assert meta["title"] == "The Bedroom"
    assert meta["artist"] == "Vincent van Gogh"
    assert meta["date"] == "1889"
    assert meta["source"] == "Art Institute of Chicago"


async def test_image_feed_overlay_backfills_exact_artwork_id_for_existing_aic_image(
    hass, skill_manager, fake_library, make_frame_entry, aioclient_mock
):
    import io
    from PIL import Image
    from homeassistant.util import dt as dt_util

    entry = make_frame_entry(entry_id="e_bf", width=1200, height=1600, size="13.3")
    entry.add_to_hass(hass)
    today_str = dt_util.now().strftime("%Y-%m-%d")

    buf = io.BytesIO()
    Image.new("RGB", (600, 800), (80, 60, 40)).save(buf, format="JPEG")
    existing = await fake_library.async_upload(
        f"aic_{today_str}_portrait_36495.jpg",
        buf.getvalue(),
        albums=["Image of the Day"],
    )

    # Exact artwork lookup endpoint (NOT search) must be used for backfill
    aioclient_mock.get(
        "https://api.artic.edu/api/v1/artworks/36495",
        json={
            "data": {
                "id": 36495,
                "title": "Liberation of Saint Peter from Prison",
                "artist_title": "Netherlandish",
                "artist_display": "Netherlandish",
                "date_display": "c. 1600",
            }
        },
    )

    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "AIC Backfill",
        "image_feed",
        {
            "feed_provider": "art_institute_chicago",
            "overlay_enabled": True,
            "overlay_position": "bottom_left",
            "overlay_style": "museum_placard",
        },
    )
    res = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert res["kind"] == "bin"
    assert len(fake_library.uploads) == 1
    meta = skill_manager._feed_metadata[existing["image_id"]]
    assert meta["title"] == "Liberation of Saint Peter from Prison"
    assert meta["artist"] == "Netherlandish"
    assert meta["date"] == "c. 1600"


# ---------------------------------------------------------------------------
# Rendering: text modes (subprocess faked, see _FakeProcess)
# ---------------------------------------------------------------------------


async def test_text_render_returns_bin_bytes_and_cleans_up_run_dir(
    hass, skill_manager, make_frame_entry, monkeypatch,
    mock_script_download,
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    captured_run_dir = {}

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        captured_run_dir["path"] = run_dir
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(b"fake-bin-bytes")
        return _FakeProcess(returncode=0)

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    # preview is None here because the fake bin isn't a valid packed length --
    # preview generation is best-effort and must not fail the render.
    assert result == {"kind": "bin", "bytes": b"fake-bin-bytes", "preview": None}
    assert not os.path.exists(captured_run_dir["path"])  # cleaned up after


async def test_text_render_builds_preview_png_from_valid_bin(
    hass, skill_manager, make_frame_entry, monkeypatch,
    mock_script_download,
):
    """A correctly-sized bin yields a PNG preview so the frame's last-image
    thumbnail survives a text-skill (xOTD) send instead of going blank."""
    entry = make_frame_entry(entry_id="e1")  # 1200x1600 default
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(bytes((1200 * 1600) // 2))  # valid length, all-black
        return _FakeProcess(returncode=0)

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "bin"
    assert result["preview"] is not None
    assert result["preview"][:8] == b"\x89PNG\r\n\x1a\n"


async def test_text_render_meural_returns_jpeg_not_spectra_bin(
    hass, skill_manager, monkeypatch, mock_script_download,
):
    """Meural panels get JPEG postcard bytes from the same xOTD .bin render."""
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    from custom_components.digital_frames.const import (
        CONF_DEVICE_KEY,
        CONF_DRIVER,
        CONF_HEIGHT,
        CONF_HOST,
        CONF_MAC,
        CONF_NAME,
        CONF_SIZE,
        CONF_WIDTH,
        DOMAIN,
        DRIVER_MEURAL,
        MEURAL_SIZE_LABEL,
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Kitchen Meural",
        data={
            CONF_HOST: "192.168.1.32",
            CONF_NAME: "Kitchen Meural",
            CONF_WIDTH: 1920,
            CONF_HEIGHT: 1080,
            CONF_SIZE: MEURAL_SIZE_LABEL,
            CONF_DEVICE_KEY: "meural:test",
            CONF_MAC: "",
            CONF_DRIVER: DRIVER_MEURAL,
        },
        entry_id="meural_e1",
    )
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Custom Word", "word", {"word_feed": "custom"}
    )

    # Renderer writes Spectra bin + full RGB preview (like real xotd_renderer).
    from PIL import Image
    import io

    packed = bytes((1920 * 1080) // 2)
    rgb = Image.new("RGB", (1920, 1080), color=(18, 44, 190))
    rgb_buf = io.BytesIO()
    rgb.save(rgb_buf, format="PNG")
    rgb_png = rgb_buf.getvalue()

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(packed)
        with open(os.path.join(run_dir, "xotd_preview.png"), "wb") as f:
            f.write(rgb_png)
        return _FakeProcess(returncode=0)

    monkeypatch.setattr(
        "custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec
    )

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "bin"
    assert result["bytes"][:2] == b"\xff\xd8"
    assert result["preview"] is not None
    assert result["preview"][:8] == b"\x89PNG\r\n\x1a\n"


async def test_text_render_samsung_returns_png_not_spectra_bin(
    hass, skill_manager, monkeypatch, mock_script_download,
):
    """Regression: Samsung (CODEC_PNG) skill sends used to fall through to
    the Spectra branch of text_skill_payload_for_codec and silently return
    raw Spectra6-packed bytes mislabeled as PNG."""
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    from custom_components.digital_frames.const import (
        CONF_DRIVER,
        CONF_HEIGHT,
        CONF_HOST,
        CONF_MDC_PIN,
        CONF_NAME,
        CONF_SIZE,
        CONF_WIDTH,
        DEFAULT_MDC_PIN,
        DOMAIN,
        DRIVER_SAMSUNG,
        SAMSUNG_SIZE_LABEL,
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Living Room Samsung",
        data={
            CONF_HOST: "192.168.1.40",
            CONF_NAME: "Living Room Samsung",
            CONF_WIDTH: 2560,
            CONF_HEIGHT: 1440,
            CONF_SIZE: SAMSUNG_SIZE_LABEL,
            CONF_MDC_PIN: DEFAULT_MDC_PIN,
            CONF_DRIVER: DRIVER_SAMSUNG,
        },
        entry_id="samsung_e1",
    )
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Custom Word", "word", {"word_feed": "custom"}
    )

    # Renderer writes Spectra bin + full RGB preview (like real xotd_renderer).
    from PIL import Image
    import io

    packed = bytes((2560 * 1440) // 2)
    rgb = Image.new("RGB", (2560, 1440), color=(18, 44, 190))
    rgb_buf = io.BytesIO()
    rgb.save(rgb_buf, format="PNG")
    rgb_png = rgb_buf.getvalue()

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(packed)
        with open(os.path.join(run_dir, "xotd_preview.png"), "wb") as f:
            f.write(rgb_png)
        return _FakeProcess(returncode=0)

    monkeypatch.setattr(
        "custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec
    )

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "bin"
    # Must be a real PNG, never the raw Spectra .bin bytes mislabeled.
    assert result["bytes"][:8] == b"\x89PNG\r\n\x1a\n"
    assert result["bytes"] != packed
    assert result["preview"] is not None
    assert result["preview"][:8] == b"\x89PNG\r\n\x1a\n"


async def test_text_render_rotated_spectra_bad_bin_raises_instead_of_soft_fallback(
    hass, skill_manager, make_frame_entry, monkeypatch, mock_script_download,
):
    """Regression (issue #6): a rotation-locked Spectra frame whose renderer
    output can't be unpacked/rotated must raise SkillError, not silently
    fall back to the un-rotated bin -- that fallback is packed at the wrong
    (composition, not native) size and would reintroduce the exact
    sideways/garbled render this rotation support exists to prevent."""
    from custom_components.digital_frames.const import (
        CONF_ORIENTATION,
        ORIENTATION_LANDSCAPE,
    )

    # Native 1200x1600 (portrait) locked to landscape -> rotation=90.
    entry = make_frame_entry(
        entry_id="e1", options={CONF_ORIENTATION: ORIENTATION_LANDSCAPE}
    )
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "Custom Word", "word", {"word_feed": "custom"}
    )

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        # Malformed .bin, no preview PNG -- forces the Spectra branch to
        # actually decode+rotate spectra_bin itself rather than taking the
        # rgb_png shortcut.
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(b"not-a-bin")
        return _FakeProcess(returncode=0)

    monkeypatch.setattr(
        "custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec
    )

    with pytest.raises(SkillError, match="rotated Spectra"):
        await skill_manager.async_render_for_entry(created["skill_id"], entry)


async def test_text_render_nonzero_exit_raises_skill_error(
    hass, skill_manager, make_frame_entry, monkeypatch,
    mock_script_download,
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    async def _fake_exec(*args, **kwargs):
        return _FakeProcess(returncode=1, stderr=b"boom")

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)

    with pytest.raises(SkillError, match="boom"):
        await skill_manager.async_render_for_entry(created["skill_id"], entry)


async def test_text_render_timeout_raises_and_kills_process(
    hass, skill_manager, make_frame_entry, monkeypatch,
    mock_script_download,
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    fake_process = _FakeProcess(hang=True)

    async def _fake_exec(*args, **kwargs):
        return fake_process

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)
    monkeypatch.setattr("custom_components.digital_frames.skills._RENDER_TIMEOUT", 0.05)

    with pytest.raises(SkillError, match="timed out"):
        await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert fake_process.killed is True


async def test_concurrent_renders_of_same_skill_use_isolated_run_dirs(
    hass, skill_manager, make_frame_entry, monkeypatch,
    mock_script_download,
):
    """Two renders of the same skill_id at once must not collide on a
    shared config.json/xotd.bin (see module docstring)."""
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    seen_run_dirs = []

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        seen_run_dirs.append(run_dir)
        # Simulate slow rendering so both invocations are in-flight together.
        await asyncio.sleep(0.02)
        with open(os.path.join(run_dir, "xotd.bin"), "wb") as f:
            f.write(f"bin-for-{run_dir}".encode())
        return _FakeProcess(returncode=0)

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)

    results = await asyncio.gather(
        skill_manager.async_render_for_entry(created["skill_id"], entry),
        skill_manager.async_render_for_entry(created["skill_id"], entry),
    )

    assert len(set(seen_run_dirs)) == 2  # each render got its own directory
    assert results[0]["bytes"] != results[1]["bytes"]  # each read back its own bin


async def test_content_fields_cached_across_renders_same_day(
    hass, skill_manager, fake_scene_packs, make_frame_entry, monkeypatch,
    mock_script_download,
):
    """A fan-out of a skill to multiple frames must reuse one content
    payload -- otherwise a non-date-seeded feed (joke/word) could show
    different content on each frame in the same send."""
    entry_a = make_frame_entry(entry_id="e1")
    entry_a.add_to_hass(hass)
    entry_b = make_frame_entry(entry_id="e2")
    entry_b.add_to_hass(hass)
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill("Custom Word", "word", {"word_feed": "custom"})

    monkeypatch.setattr(
        "custom_components.digital_frames.skills.asyncio.create_subprocess_exec",
        _fake_subprocess_exec_writing_bin(),
    )

    await skill_manager.async_render_for_entry(created["skill_id"], entry_a)
    cache_size_after_first = len(skill_manager._content_cache)
    await skill_manager.async_render_for_entry(created["skill_id"], entry_b)

    # Content fields are cached per (skill, day) -- second render same skill
    # same day must not grow the content cache. Text modes no longer hit the
    # Gallery catalog (xotd pack was removed).
    assert len(skill_manager._content_cache) == cache_size_after_first
    assert fake_scene_packs.get_pack_calls == 0


async def test_text_skill_fields_come_from_config_not_catalog(
    skill_manager, fake_scene_packs, make_frame_entry, monkeypatch, mock_script_download,
):
    """Regression: removing xotd from the Gallery catalog must not break
    joke/quote/word/scripture renders (they used to call async_get_pack)."""
    entry = make_frame_entry()
    await skill_manager.async_load()
    created = await skill_manager.async_save_skill(
        "My Joke", "joke", {"joke_feed": "icanhazdadjoke", "theme": "classic"}
    )
    monkeypatch.setattr(
        "custom_components.digital_frames.skills.asyncio.create_subprocess_exec",
        _fake_subprocess_exec_writing_bin(),
    )
    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "bin"
    assert result["bytes"]
    assert fake_scene_packs.get_pack_calls == 0


async def test_agenda_render_handles_dict_and_string_calendar_formats(
    hass, skill_manager, make_frame_entry, monkeypatch,
):
    entry = make_frame_entry(entry_id="e1")
    entry.add_to_hass(hass)
    await skill_manager.async_load()

    created = await skill_manager.async_save_skill(
        "My Agenda", "agenda", {
            "calendar_source": "ha",
            "ha_calendar_entities": "calendar.personal"
        }
    )

    mock_response = {
        "calendar.personal": {
            "events": [
                {
                    "start": {"dateTime": "2026-07-28T09:00:00-07:00"},
                    "end": {"dateTime": "2026-07-28T10:00:00-07:00"},
                    "summary": "Workout (dict)"
                },
                {
                    "start": "2026-07-28T11:00:00-07:00",
                    "end": "2026-07-28T12:00:00-07:00",
                    "summary": "Meeting (string)"
                }
            ]
        }
    }

    async def _mock_async_call(self, domain, service, service_data=None, *args, **kwargs):
        assert domain == "calendar"
        assert service == "get_events"
        return mock_response

    monkeypatch.setattr("homeassistant.core.ServiceRegistry.async_call", _mock_async_call)

    async def _fake_exec(*args, **kwargs):
        config_path = args[4]
        run_dir = os.path.dirname(config_path)
        with open(os.path.join(run_dir, "agenda.bin"), "wb") as f:
            f.write(b"mock-bin")
        with open(os.path.join(run_dir, "agenda_preview.png"), "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
        return _FakeProcess(returncode=0)

    monkeypatch.setattr("custom_components.digital_frames.skills.asyncio.create_subprocess_exec", _fake_exec)

    result = await skill_manager.async_render_for_entry(created["skill_id"], entry)
    assert result["kind"] == "bin"




