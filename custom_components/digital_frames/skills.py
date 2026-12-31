"""Skills: frame-agnostic, on-demand-renderable content presets (Word of the
Day, Joke of the Day, Quote of the Day, Scripture of the Day, or a rotating
photo feed/album) -- the frame-agnostic counterpart to a library image_id.

A skill owns *what* content to generate, never *which* frame it goes to or
*when* -- that's supplied by whoever asks for a render: a wall/scene mapping
entry (see Scene.mappings in scenes.py), a schedule's "skill" action (see
schedules.py), the fraimic.send_skill service, or the DigitalFramesSendSkill voice
intent. This mirrors how a library image_id works today, just with the bytes
generated per-request instead of stored.

Two execution paths, dispatched by content_mode at render time -- the same
split the retired XotdManager used (see git history: xotd.py):
  - joke/quote/scripture/word ("text" modes): the frame-addons renderer
    script is downloaded from a *pinned* commit (XOTD_RENDERER_PINNED_BASE
    in const.py -- deliberately not the scene-pack catalog's main-tracking
    script_url, since this depends on that exact commit's --render-only/
    --config CLI contract) and cached (see _async_script_bytes), then run
    as a subprocess with --render-only in a fresh per-render temp
    directory, so concurrent renders (e.g. one skill mapped to five frames
    in a single scene send) never collide on the same config.json/xotd.bin.
    The resulting Spectra .bin and full-RGB xotd_preview.png are read back;
    text_skill_payload_for_codec passes .bin to Fraimic and encodes JPEG from
    the RGB PNG for Meural (preserving font anti-aliasing).
  - image_feed/image_album: no script, no subprocess -- a web feed (NASA
    APOD / Wikimedia Picture of the Day / Bing wallpaper) is fetched
    directly and imported into the photo library, or an existing photo is
    picked at random from a user-chosen album; either way the result is a
    library image_id, resolved by the caller exactly like any other scene
    mapping.

A short content cache (keyed by skill_id + local date) avoids re-fetching a
non-date-seeded feed (icanhazdadjoke, random-word-api) once per frame when
one skill fans out to several frames at once -- without it, "Joke of the
Day" mapped to five frames in one scene could show five different jokes.
"""

from __future__ import annotations

import asyncio
from email.utils import parsedate_to_datetime
import hashlib
import html
import json
import logging
import os
import random
import re
import shutil
import sys
import time
import urllib.parse
import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import aiohttp
from yarl import URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    ADDONS_DIRNAME,
    CONF_COLOR_PIPELINE,
    DEFAULT_COLOR_PIPELINE,
    DOMAIN,
    SIGNAL_SKILLS_UPDATED,
    XOTD_RENDERER_RELATIVE_PATH,
    AGENDA_RENDERER_RELATIVE_PATH,
    NEWSPAPER_RENDERER_RELATIVE_PATH,
)
from .image_overlay import (
    DEFAULT_OVERLAY_POSITION,
    DEFAULT_OVERLAY_STYLE,
    OVERLAY_POSITIONS,
    OVERLAY_STYLES,
    compose_feed_image_with_overlay,
)
from .panel_codec import panel_codec_for_resolution

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant

    from .library import LibraryManager
    from .scene_packs import ScenePackManager

_LOGGER = logging.getLogger(__name__)

_STORAGE_KEY = f"{DOMAIN}_skills"
_STORAGE_VERSION = 1

_FETCH_TIMEOUT = aiohttp.ClientTimeout(total=15)
_DOWNLOAD_TIMEOUT = aiohttp.ClientTimeout(total=30)
_RENDER_TIMEOUT = 45  # seconds -- one hung subprocess fails just its own mapping, not a whole fan-out

_TEXT_CONTENT_MODES = ("joke", "quote", "scripture", "word")
_IMAGE_SUB_MODES = ("image_feed", "image_album")
_AGENDA_MODE = "agenda"
_NEWSPAPER_MODE = "newspaper"
_CONTENT_MODES = _TEXT_CONTENT_MODES + _IMAGE_SUB_MODES + (
    _AGENDA_MODE,
    _NEWSPAPER_MODE,
)
_IMAGE_FEED_PROVIDERS = (
    "nasa_apod",
    "wikimedia_potd",
    "bing_wallpaper",
    "art_institute_chicago",
    "met_museum",
    "cleveland_museum",
    "unsplash",
    "nasa_earth_observatory",
)
_ORIENTATION_AWARE_FEED_PROVIDERS = frozenset(
    {
        "art_institute_chicago",
        "met_museum",
        "cleveland_museum",
        "unsplash",
    }
)
_FEED_USER_AGENT = (
    "ha-digital-frames/1.0 (Home Assistant; "
    "https://github.com/dsackr/ha-digital-frames)"
)
# Art Institute of Chicago's IIIF image CDN sits behind Cloudflare WAF, which
# returns HTTP 403 to non-browser User-Agent strings on /iiif/2/*. Include
# AIC-User-Agent per AIC's API guidelines alongside a standard browser UA.
_AIC_IIIF_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "AIC-User-Agent": _FEED_USER_AGENT,
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "Referer": "https://www.artic.edu/",
}
# NASA Earth Observatory redirects to this WordPress feed with an encoded comma
# (%2C); passing a pre-encoded yarl.URL prevents aiohttp from decoding %2C to
# ',' and triggering WordPress's canonical 301 redirect loop.
_NASA_EO_FEED_URL = URL(
    "https://science.nasa.gov/feed/?science_org=19791%2C22453",
    encoded=True,
)
_FEED_PROVIDER_LABELS: dict[str, str] = {
    "nasa_apod": "NASA APOD",
    "wikimedia_potd": "Wikimedia Commons",
    "bing_wallpaper": "Bing Daily",
    "art_institute_chicago": "Art Institute of Chicago",
    "met_museum": "The Met Museum",
    "cleveland_museum": "Cleveland Museum of Art",
    "unsplash": "Unsplash",
    "nasa_earth_observatory": "NASA Earth Observatory",
}
_FEED_METADATA_MAX_ENTRIES = 100
_IMAGE_OTD_ALBUM = "Image of the Day"
# Museum daily feeds persist recently shown artwork IDs so consecutive days
# do not repeat until the candidate pool has been cycled. Bounded so a
# long-running install cannot grow the store without limit.
_FEED_SHOWN_HISTORY_MAX = 400
_MUSEUM_FEED_PROVIDERS = frozenset(
    {
        "art_institute_chicago",
        "met_museum",
        "cleveland_museum",
    }
)
_AIC_SEARCH_PAGES = 5
_MET_SEARCH_WINDOWS = 8
_MET_PROBES_PER_WINDOW = 10
_CLEVELAND_SKIP_WINDOWS = 80
_CLEVELAND_PAGE_SIZE = 40
_CLEVELAND_WINDOW_ATTEMPTS = 5

_SCRIPT_CACHE_TTL = 3600  # seconds -- the renderer script changes far less often than the pack catalog
_CONTENT_CACHE_TTL = 1800  # seconds -- a fan-out to N frames within this window reuses one fetch
_AGENDA_RENDER_TIMEOUT = 90  # calendar + weather + pillow pack can exceed text-mode budget
_NEWSPAPER_RENDER_TIMEOUT = 90  # multi-feed RSS + newspaper layout pack

# Seeded once, on first load, before any XotdInstance migration runs -- so a
# migrated instance's name never collides silently with one of these (see
# SkillManager._unique_name).
_BUILTIN_SKILLS: tuple[dict[str, Any], ...] = (
    {
        "skill_id": "word_of_the_day",
        "name": "Word of the Day",
        "content_mode": "word",
        "config": {"word_feed": "random_word", "style": "neon_noir", "use_ai_enhancement": True},
    },
    {
        "skill_id": "joke_of_the_day",
        "name": "Joke of the Day",
        "content_mode": "joke",
        "config": {"joke_feed": "icanhazdadjoke", "style": "pop_art", "use_ai_enhancement": True},
    },
    {
        "skill_id": "quote_of_the_day",
        "name": "Quote of the Day",
        "content_mode": "quote",
        "config": {"quote_feed": "zenquotes", "style": "movie_poster", "use_ai_enhancement": True},
    },
    {
        "skill_id": "scripture_of_the_day",
        "name": "Scripture of the Day",
        "content_mode": "scripture",
        "config": {"bible_translation": "niv", "scripture_source": "daily_api", "style": "gothic_gold", "use_ai_enhancement": True},
    },
    {
        "skill_id": "daily_agenda",
        "name": "Daily Agenda",
        "content_mode": _AGENDA_MODE,
        "config": {
            "calendar_source": "ha",
            "ha_calendar_entities": "",
            "temp_unit": "fahrenheit",
            "weather_enabled": True,
        },
    },
    {
        "skill_id": "daily_newspaper",
        "name": "Daily Newspaper",
        "content_mode": _NEWSPAPER_MODE,
        "config": {
            "paper_name": "The Daily Frame",
            "edition": "Morning Edition",
            "news_mix": "general",
            "topics": "world,national,politics,tech",
            "sources": "",
            "custom_rss_url": "",
            "max_stories": 10,
        },
    },
)


class SkillError(Exception):
    """Raised for invalid skill operations (bad shape, not found) and for
    render failures (script/network/subprocess) -- callers resolving a
    single mapping (SceneManager.async_send_mappings) catch this and turn
    it into a per-mapping failure, same as any other resolution error."""


def _daily_seed(provider: str, today_str: str, orientation: str, extra: str = "") -> int:
    """Deterministic daily integer seed for museum feed selection."""
    digest = hashlib.sha256(
        f"{provider}:{today_str}:{orientation}:{extra}".encode("utf-8")
    ).digest()
    return int.from_bytes(digest[:8], "big")


def _feed_shown_key(provider: str, orientation: str) -> str:
    """Store key for a museum feed's recently shown artwork IDs."""
    return f"{provider}:{orientation}"


def _artwork_id_from_filename(filename: str, prefix: str) -> str:
    """Extract the trailing artwork ID from an Image of the Day filename."""
    if not filename or not prefix or not filename.startswith(prefix):
        return ""
    return os.path.splitext(filename[len(prefix) :])[0]


def _pick_unseen_or_lru(
    pool: list[Any],
    seed: int,
    history: list[str],
    artwork_id_of: Any,
) -> Any | None:
    """Pick a deterministic unseen item, or the least-recently-shown fallback.

    *history* is oldest-first. When every candidate has already been shown,
    the item whose ID appears earliest in *history* is returned so the feed
    cycles instead of erroring or getting stuck.
    """
    if not pool:
        return None
    shown = set(history)
    unseen = [
        item
        for item in pool
        if (aid := str(artwork_id_of(item) or "")) and aid not in shown
    ]
    if unseen:
        return unseen[seed % len(unseen)]

    def _recency(item: Any) -> int:
        aid = str(artwork_id_of(item) or "")
        try:
            return history.index(aid)
        except ValueError:
            return -1

    return min(pool, key=_recency)


def _aic_preferred_pool(
    items: list[dict[str, Any]], target_orient: str
) -> list[dict[str, Any]]:
    """Orientation-matched AIC artworks, preferring named artists."""
    usable = [a for a in items if a.get("image_id")]
    matched: list[dict[str, Any]] = []
    matched_named: list[dict[str, Any]] = []
    for item in usable:
        thumb = item.get("thumbnail") or {}
        w = thumb.get("width") or 0
        h = thumb.get("height") or 0
        if w >= 400 and h >= 400 and _matches_orientation(w, h, target_orient):
            matched.append(item)
            if _has_named_artist(str(item.get("artist_title") or "")):
                matched_named.append(item)
    return matched_named or matched or usable


def _cleveland_preferred_pool(
    items: list[dict[str, Any]], target_orient: str
) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """CC0 Cleveland paintings with a usable image, preferring orientation + named artist."""
    all_candidates: list[tuple[dict[str, Any], dict[str, Any]]] = []
    oriented_candidates: list[tuple[dict[str, Any], dict[str, Any]]] = []
    oriented_named: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for item in items:
        images_obj = item.get("images") or {}
        variant = images_obj.get("print") or images_obj.get("web")
        if not isinstance(variant, dict) or not variant.get("url"):
            continue
        all_candidates.append((item, variant))
        try:
            w = float(variant.get("width") or 0)
            h = float(variant.get("height") or 0)
        except (TypeError, ValueError):
            w = h = 0.0
        if w > 0 and h > 0 and _matches_orientation(w, h, target_orient):
            oriented_candidates.append((item, variant))
            creators = item.get("creators") or []
            c_desc = (
                str(creators[0].get("description") or "")
                if creators and isinstance(creators[0], dict)
                else ""
            )
            c_name = re.sub(r"\s*\([^)]*\)\s*$", "", _clean_text(c_desc)).strip()
            if _has_named_artist(c_name):
                oriented_named.append((item, variant))
    return oriented_named or oriented_candidates or all_candidates


def _slug_for_filename(text: str) -> str:
    """Sanitize *text* into a short lowercase filename-safe token."""
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", text.strip().lower()).strip("_")
    return cleaned[:32]


def _matches_orientation(width: float, height: float, target_orient: str) -> bool:
    """Return True when (*width*, *height*) matches 'portrait' or 'landscape'."""
    if width <= 0 or height <= 0:
        return False
    if target_orient == "landscape":
        return width >= height
    return height >= width


def _met_object_dimensions(obj: dict[str, Any]) -> tuple[float, float] | None:
    """Extract (width, height) from a Met Museum object's measurements list."""
    measurements = obj.get("measurements")
    if not isinstance(measurements, list):
        return None
    for entry in measurements:
        if not isinstance(entry, dict):
            continue
        em = entry.get("elementMeasurements")
        if not isinstance(em, dict):
            continue
        w = em.get("Width")
        h = em.get("Height")
        try:
            wf = float(w)
            hf = float(h)
        except (TypeError, ValueError):
            continue
        if wf > 0 and hf > 0:
            return (wf, hf)
    return None


_ANONYMOUS_ARTIST_LABELS = frozenset(
    {
        "unknown",
        "unidentified",
        "anonymous",
        "netherlandish",
        "northern italian",
        "south german",
        "north italian",
        "italian",
        "german",
        "french",
        "dutch",
        "spanish",
        "flemish",
        "japanese",
        "chinese",
        "american",
        "english",
        "british",
        "greek",
        "roman",
        "egyptian",
        "persian",
        "indian",
        "korean",
    }
)


def _has_named_artist(artist: str) -> bool:
    """Return True when *artist* looks like a named creator rather than anonymous/regional."""
    cleaned = _clean_text(artist).lower()
    if not cleaned:
        return False
    if cleaned in _ANONYMOUS_ARTIST_LABELS:
        return False
    if cleaned.startswith(("unknown", "unidentified", "anonymous")):
        return False
    return True


def _clean_text(raw: Any) -> str:
    """Strip HTML tags, unescape entities, and collapse whitespace."""
    if not raw:
        return ""
    text = html.unescape(re.sub(r"<[^>]+>", " ", str(raw)))
    return " ".join(text.split())


def _extract_nasa_eo_item(rss_text: str) -> tuple[str | None, dict[str, str]]:
    """Extract (image_url, metadata) from NASA Earth Observatory's IOTD RSS.

    Uses regex extraction over ``<item>`` blocks rather than strict XML parsing
    because NASA Science's WordPress RSS template has emitted malformed
    namespace attributes (missing whitespace between ``xmlns:*`` declarations).
    Prefers the first item tagged ``Earth Observatory`` (or linked under
    ``/earth-observatory/``) because NASA's combined ``science_org`` feed also
    interleaves non-Earth-Observatory posts (e.g. LRO mission graphs).
    """
    items = re.findall(
        r"<item\b[^>]*>(.*?)</item>", rss_text, re.DOTALL | re.IGNORECASE
    )
    if not items:
        return None, {}

    def _item_image(item_xml: str) -> str | None:
        for pattern in (
            r"<enclosure\b[^>]*\burl=[\"']([^\"']+)[\"']",
            r"<media:content\b[^>]*\burl=[\"']([^\"']+)[\"']",
            r"<img\b[^>]*\bsrc=[\"']([^\"']+)[\"']",
        ):
            url_match = re.search(pattern, item_xml, re.IGNORECASE)
            if url_match:
                candidate = html.unescape(url_match.group(1)).strip()
                if candidate.startswith(("http://", "https://")):
                    return candidate
        return None

    def _item_meta(item_xml: str) -> dict[str, str]:
        title_m = re.search(r"<title\b[^>]*>(.*?)</title>", item_xml, re.DOTALL | re.IGNORECASE)
        title = ""
        if title_m:
            raw_t = re.sub(r"^\s*<!\[CDATA\[(.*?)\]\]>\s*$", r"\1", title_m.group(1), flags=re.DOTALL)
            title = _clean_text(raw_t)
        date_str = ""
        pub_m = re.search(r"<pubDate\b[^>]*>(.*?)</pubDate>", item_xml, re.DOTALL | re.IGNORECASE)
        if pub_m:
            raw_d = _clean_text(pub_m.group(1))
            try:
                date_str = parsedate_to_datetime(raw_d).strftime("%Y-%m-%d")
            except (TypeError, ValueError):
                date_str = raw_d[:16]
        return {
            "title": title,
            "date": date_str,
            "artist": "",
            "source": "NASA Earth Observatory",
        }

    eo_items = [
        item
        for item in items
        if "/earth-observatory/" in item.lower()
        or "earth observatory" in item.lower()
    ]
    for item_xml in (*eo_items, *items):
        url = _item_image(item_xml)
        if url:
            return url, _item_meta(item_xml)
    return None, {}


def _extract_nasa_eo_image_url(rss_text: str) -> str | None:
    """Extract only the hero image URL from NASA Earth Observatory's RSS feed."""
    url, _meta = _extract_nasa_eo_item(rss_text)
    return url


def _validate_mode_config(content_mode: str, mode_config: Any) -> dict[str, Any]:
    """Text modes accept whatever the xotd catalog pack's own config_schema
    collected -- validated generically by the panel's schema-driven form,
    not re-validated field-by-field here. Image sub-modes have no catalog
    backing, so they're validated explicitly."""
    mode_config = dict(mode_config) if isinstance(mode_config, dict) else {}
    if content_mode not in _IMAGE_SUB_MODES:
        return mode_config
    if content_mode == "image_feed":
        provider = mode_config.get("feed_provider")
        if provider not in _IMAGE_FEED_PROVIDERS:
            raise SkillError(f"Invalid feed_provider: {provider!r}")
        if provider == "unsplash" and not str(
            mode_config.get("unsplash_access_key") or ""
        ).strip():
            raise SkillError("Unsplash feed requires an unsplash_access_key")
        if "overlay_position" in mode_config and mode_config["overlay_position"]:
            pos = str(mode_config["overlay_position"])
            if pos not in OVERLAY_POSITIONS:
                raise SkillError(f"Invalid overlay_position: {pos!r}")
        if "overlay_style" in mode_config and mode_config["overlay_style"]:
            st = str(mode_config["overlay_style"])
            if st not in OVERLAY_STYLES:
                raise SkillError(f"Invalid overlay_style: {st!r}")
    else:  # image_album
        if not mode_config.get("album"):
            raise SkillError("image_album mode needs an album")
    return mode_config


@dataclass
class Skill:
    """A named (content_mode, config) content preset -- no frame, no
    schedule; those are supplied by whoever renders it."""

    skill_id: str
    name: str
    content_mode: str
    config: dict[str, Any] = field(default_factory=dict)
    created_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "skill_id": self.skill_id,
            "name": self.name,
            "content_mode": self.content_mode,
            "config": self.config,
            "created_at": self.created_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Skill":
        return cls(
            skill_id=data["skill_id"],
            name=data["name"],
            content_mode=data["content_mode"],
            config=dict(data.get("config") or {}),
            created_at=data.get("created_at", 0.0),
        )


class SkillManager:
    """Owns the set of skills, plus the renderer-script and fetched-content
    caches shared across every render (see module docstring)."""

    def __init__(
        self,
        hass: "HomeAssistant",
        library: "LibraryManager",
        scene_packs: "ScenePackManager",
    ) -> None:
        self.hass = hass
        self._library = library
        self._scene_packs = scene_packs
        self._store: Store = Store(hass, _STORAGE_VERSION, _STORAGE_KEY)
        self._skills: dict[str, Skill] = {}
        # Built-in skill_ids the user deleted — never auto-seed again.
        self._deleted_builtins: set[str] = set()

        # (skill_id, local_date) -> (fields, fetched_at); see
        # _async_fetch_content_fields.
        self._content_cache: dict[tuple[str, str], tuple[dict[str, Any], float]] = {}
        # (wall_id, message_text, style, canvas_w, canvas_h) -> in-flight
        # render task. Scene sends resolve every mapping concurrently
        # (asyncio.gather in scenes.py), so a wall message split across N
        # frames enters async_render_message_wall_crop_for_entry N times at
        # once; a plain check-then-set cache dict would let every one of
        # them race past a cache-miss check before the first render
        # finishes, spawning N redundant subprocess renders instead of one.
        # Tracking the in-flight Task (not just its eventual result) lets
        # every caller after the first await the same render.
        self._wall_canvas_renders: dict[tuple[Any, ...], "asyncio.Task"] = {}
        # (provider, date_str, orient, query) -> in-flight feed fetch Task
        self._in_flight_feed_fetches: dict[tuple[str, ...], "asyncio.Task[str]"] = {}
        # image_id -> {title, date, artist, source} for Image of the Day overlays
        self._feed_metadata: dict[str, dict[str, str]] = {}
        # "provider:orientation" -> oldest-first artwork IDs shown by museum feeds
        self._feed_shown: dict[str, list[str]] = {}

    async def async_load(self) -> None:
        stored = await self._store.async_load() or {}
        self._deleted_builtins = {
            str(x) for x in (stored.get("deleted_builtins") or []) if x
        }
        raw_meta = stored.get("feed_metadata")
        if isinstance(raw_meta, dict):
            self._feed_metadata = {
                str(k): {
                    "title": str(v.get("title") or ""),
                    "date": str(v.get("date") or ""),
                    "artist": str(v.get("artist") or ""),
                    "source": str(v.get("source") or ""),
                }
                for k, v in raw_meta.items()
                if isinstance(v, dict)
            }
        raw_shown = stored.get("feed_shown")
        if isinstance(raw_shown, dict):
            loaded_shown: dict[str, list[str]] = {}
            for key, values in raw_shown.items():
                if not isinstance(values, list):
                    continue
                cleaned_ids: list[str] = []
                seen_ids: set[str] = set()
                for raw_id in values:
                    aid = str(raw_id or "").strip()
                    if not aid or aid in seen_ids:
                        continue
                    seen_ids.add(aid)
                    cleaned_ids.append(aid)
                if cleaned_ids:
                    loaded_shown[str(key)] = cleaned_ids[-_FEED_SHOWN_HISTORY_MAX:]
            self._feed_shown = loaded_shown
        for data in stored.get("skills", []):
            try:
                skill = Skill.from_dict(data)
            except KeyError:
                _LOGGER.warning("Dropping malformed stored skill: %s", data)
                continue
            self._skills[skill.skill_id] = skill

        # Fresh install: seed every built-in not tombstoned. Upgrades that
        # already have skills only gain *new* built-in ids (e.g. daily_agenda,
        # daily_newspaper) when the user has never deleted that id.
        seeded = False
        _upgrade_seed_ids = {"daily_agenda", "daily_newspaper"}
        if not self._skills:
            to_seed = [
                b
                for b in _BUILTIN_SKILLS
                if b["skill_id"] not in self._deleted_builtins
            ]
        else:
            to_seed = [
                b
                for b in _BUILTIN_SKILLS
                if b["skill_id"] in _upgrade_seed_ids
                and b["skill_id"] not in self._skills
                and b["skill_id"] not in self._deleted_builtins
            ]
        for builtin in to_seed:
            skill = Skill(
                skill_id=builtin["skill_id"],
                name=builtin["name"],
                content_mode=builtin["content_mode"],
                config=dict(builtin["config"]),
                created_at=time.time(),
            )
            self._skills[skill.skill_id] = skill
            seeded = True
        if seeded:
            await self._async_persist()

    async def _async_persist(self) -> None:
        if len(self._feed_metadata) > _FEED_METADATA_MAX_ENTRIES:
            keys = list(self._feed_metadata.keys())[-_FEED_METADATA_MAX_ENTRIES:]
            self._feed_metadata = {k: self._feed_metadata[k] for k in keys}
        await self._store.async_save(
            {
                "skills": [skill.to_dict() for skill in self._skills.values()],
                "deleted_builtins": sorted(self._deleted_builtins),
                "feed_metadata": self._feed_metadata,
                "feed_shown": self._feed_shown,
            }
        )

    def _signal(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_SKILLS_UPDATED)

    @property
    def skills(self) -> dict[str, Skill]:
        """Synchronous read-only view, mirroring SceneManager.scenes."""
        return self._skills

    # ------------------------------------------------------------------
    # CRUD
    # ------------------------------------------------------------------

    async def async_list_skills(self) -> list[dict[str, Any]]:
        return [skill.to_dict() for skill in self._skills.values()]

    async def async_get_skill(self, skill_id: str) -> Skill | None:
        return self._skills.get(skill_id)

    async def async_get_skill_by_name(self, name: str) -> Skill | None:
        name = (name or "").strip().lower()
        for skill in self._skills.values():
            if skill.name.strip().lower() == name:
                return skill
        return None

    def _unique_name(self, name: str, *, skill_id: str | None) -> str:
        """*name*, disambiguated with a " (2)", " (3)", ... suffix if it
        collides with another skill's name (built-in or not) -- so a
        migrated instance or a hand-typed name never silently overwrites an
        existing skill's identity."""
        existing_names = {
            skill.name.strip().lower()
            for skill in self._skills.values()
            if skill.skill_id != skill_id
        }
        candidate = name
        suffix = 1
        while candidate.strip().lower() in existing_names:
            suffix += 1
            candidate = f"{name} ({suffix})"
        return candidate

    async def async_save_skill(
        self,
        name: str,
        content_mode: str,
        config: Any,
        skill_id: str | None = None,
    ) -> dict[str, Any]:
        """Create a new skill (skill_id=None) or update an existing one."""
        name = (name or "").strip()
        if not name:
            raise SkillError("Skill name can't be empty")
        if content_mode not in _CONTENT_MODES:
            raise SkillError(f"Invalid content_mode: {content_mode!r}")
        config = _validate_mode_config(content_mode, config)

        if skill_id is not None and skill_id not in self._skills:
            raise SkillError(f"Skill '{skill_id}' not found")

        name = self._unique_name(name, skill_id=skill_id)

        if skill_id is not None:
            skill = self._skills[skill_id]
            skill.name = name
            skill.content_mode = content_mode
            skill.config = config
        else:
            skill = Skill(
                skill_id=uuid.uuid4().hex[:12],
                name=name,
                content_mode=content_mode,
                config=config,
                created_at=time.time(),
            )
            self._skills[skill.skill_id] = skill

        await self._async_persist()
        self._signal()
        return skill.to_dict()

    async def async_delete_skill(self, skill_id: str) -> None:
        skill_id = (skill_id or "").strip()
        if skill_id not in self._skills:
            return
        del self._skills[skill_id]
        # Remember deleted built-ins so async_load does not resurrect them
        # (especially daily_agenda, which was force-seeded on upgrades).
        builtin_ids = {b["skill_id"] for b in _BUILTIN_SKILLS}
        if skill_id in builtin_ids:
            self._deleted_builtins.add(skill_id)
        await self._async_persist()
        self._signal()
        # Any schedule pointing at this skill is now broken -- disable
        # it and mark it target_missing, same treatment
        # SceneManager.async_delete_scene gives a deleted scene.
        schedule_manager = self.hass.data.get(DOMAIN, {}).get("_schedules")
        if schedule_manager is not None:
            await schedule_manager.async_handle_skill_deleted(skill_id)

    # ------------------------------------------------------------------
    # Rendering
    # ------------------------------------------------------------------



    async def _async_fetch_content_fields(self, skill: Skill) -> dict[str, Any]:
        """Build the renderer config payload from the skill's stored config.

        Used to depend on the Gallery catalog pack id ``xotd`` for its
        config_schema — that pack was removed (Live skills are not Gallery
        installs), which broke every text-mode render. Fields now come
        straight from ``skill.config`` plus ``content_mode``.

        Memoized per (skill, local day) so fan-out to N frames reuses the
        same of-the-day content within ``_CONTENT_CACHE_TTL``.
        """
        cache_key = (skill.skill_id, dt_util.now().strftime("%Y-%m-%d"))
        cached = self._content_cache.get(cache_key)
        now = time.time()
        if cached is not None and now - cached[1] < _CONTENT_CACHE_TTL:
            return cached[0]

        fields: dict[str, Any] = {"content_mode": skill.content_mode}
        # JSON-ish list fields the renderer accepts as Python lists when
        # the panel stored them as text (custom_jokes / custom_quotes / …).
        _json_list_keys = (
            "custom_jokes",
            "custom_quotes",
            "custom_scriptures",
            "custom_words",
        )
        for field_name, val in (skill.config or {}).items():
            if field_name == "content_mode" or val is None:
                continue
            if field_name in _json_list_keys and isinstance(val, str):
                try:
                    val = json.loads(val)
                except (TypeError, ValueError):
                    # Keep the string; renderer may ignore empty/invalid lists.
                    pass
            fields[field_name] = val

        self._content_cache[cache_key] = (fields, now)
        return fields

    async def _async_run_renderer_script(
        self,
        script_path: str,
        script_config: dict[str, Any],
        run_dir_parts: tuple[str, ...],
        error_label: str,
    ) -> tuple[bytes, bytes | None]:
        """Shared subprocess-per-isolated-run-dir execution for any local
        xOTD renderer invocation, skill-backed (Word/Joke/Quote/Scripture)
        or ephemeral (a typed message, never a stored Skill) -- runs
        --render-only against script_path, reads back xotd.bin +
        xotd_preview.png (if present), and always cleans up the directory afterward.

        *run_dir_parts* are path segments under ADDONS_DIRNAME identifying
        this run; callers must make each call's parts unique (e.g. include
        a fresh uuid), never shared across concurrent renders, or
        concurrent invocations clobber each other's config.json/xotd.bin.
        """
        run_dir = self.hass.config.path(ADDONS_DIRNAME, *run_dir_parts)

        def _write_inputs() -> str:
            os.makedirs(run_dir, exist_ok=True)
            config_path = os.path.join(run_dir, "config.json")
            with open(config_path, "w") as f:
                json.dump(script_config, f)
            return config_path

        try:
            config_path = await self.hass.async_add_executor_job(
                _write_inputs
            )

            try:
                process = await asyncio.create_subprocess_exec(
                    sys.executable,
                    script_path,
                    "--render-only",
                    "--config",
                    config_path,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=run_dir,
                )
            except Exception as err:  # noqa: BLE001
                raise SkillError(f"Failed to start renderer: {err}") from err

            try:
                stdout, stderr = await asyncio.wait_for(
                    process.communicate(), timeout=_RENDER_TIMEOUT
                )
            except asyncio.TimeoutError as err:
                process.kill()
                await process.communicate()
                raise SkillError(f"Rendering '{error_label}' timed out") from err

            if process.returncode != 0:
                raise SkillError(
                    f"Rendering '{error_label}' failed: {stderr.decode().strip()}"
                )
            _LOGGER.debug(
                "'%s' rendered: %s", error_label, stdout.decode().strip()
            )

            bin_path = os.path.join(run_dir, "xotd.bin")
            rgb_path = os.path.join(run_dir, "xotd_preview.png")

            def _read_outputs() -> tuple[bytes, bytes | None]:
                with open(bin_path, "rb") as f:
                    bin_bytes = f.read()
                rgb_png: bytes | None = None
                if os.path.isfile(rgb_path):
                    with open(rgb_path, "rb") as f:
                        rgb_png = f.read()
                return bin_bytes, rgb_png

            return await self.hass.async_add_executor_job(_read_outputs)
        finally:
            await self.hass.async_add_executor_job(shutil.rmtree, run_dir, True)

    async def _async_render_text(
        self, skill: Skill, entry: "ConfigEntry"
    ) -> tuple[bytes, bytes | None]:
        """Run the local xOTD renderer; return (spectra_bin, rgb_png|None).

        The renderer writes ``xotd.bin`` (Spectra pack) and
        ``xotd_preview.png`` (full RGB composition before pack). RGB is used
        for Meural JPEG encode and sharper previews.
        """
        script_path = os.path.join(
            os.path.dirname(__file__), XOTD_RENDERER_RELATIVE_PATH
        )
        content_fields = await self._async_fetch_content_fields(skill)

        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415

        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            layout = panel_codec_for_resolution(spec.width, spec.height).byte_layout
        except ValueError:
            layout = "split_half"

        style = (skill.config or {}).get("style", "plain")
        use_ai = (skill.config or {}).get("use_ai_enhancement", True)

        # If AI enhancement is enabled for this skill, try AI generation first
        if use_ai:
            from .ai_enhancer import async_generate_ai_enhanced_image  # noqa: PLC0415
            mode = skill.content_mode
            text = content_fields.get("quote") or content_fields.get("scripture") or content_fields.get("joke") or content_fields.get("word") or content_fields.get("message_text") or ""
            attribution = content_fields.get("author") or content_fields.get("reference") or content_fields.get("punchline") or None

            if text:
                ai_bytes = await async_generate_ai_enhanced_image(
                    self.hass, text, attribution=attribution, style=style, content_mode=mode
                )
                if ai_bytes:
                    try:
                        import io  # noqa: PLC0415
                        from PIL import Image  # noqa: PLC0415
                        from .image_converter import pack_image_to_spectra6_bin  # noqa: PLC0415

                        img = Image.open(io.BytesIO(ai_bytes)).convert("RGB")
                        img = img.resize((spec.width, spec.height), Image.Resampling.LANCZOS)
                        bin_bytes, _ = pack_image_to_spectra6_bin(img)
                        buf = io.BytesIO()
                        img.save(buf, format="PNG")
                        return bin_bytes, buf.getvalue()
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.warning("Failed to format AI image for skill render: %s", err)

        script_config: dict[str, Any] = {
            "frame": {"resolution": [spec.width, spec.height], "layout": layout},
            **content_fields,
        }

        # Fresh directory per render (not per skill_id): a skill fanned out
        # to several frames at once (or two schedules firing near
        # simultaneously) must never share a config.json/xotd.bin, or
        # concurrent renders clobber each other's files.
        return await self._async_run_renderer_script(
            script_path,
            script_config,
            (f"skill_{skill.skill_id}", f"run_{uuid.uuid4().hex[:8]}"),
            skill.name,
        )

    async def _async_render_message(
        self, message_text: str, style: str, width: int, height: int, use_ai: bool = False
    ) -> tuple[bytes, bytes | None]:
        """Run the local xOTD renderer's "message" content_mode for a
        user-typed message -- never a stored Skill, so no content cache and
        no skill_id involved."""
        if use_ai:
            from .ai_enhancer import async_generate_ai_enhanced_image  # noqa: PLC0415
            ai_bytes = await async_generate_ai_enhanced_image(
                self.hass, message_text, style=style, content_mode="message"
            )
            if ai_bytes:
                try:
                    import io  # noqa: PLC0415
                    from PIL import Image  # noqa: PLC0415
                    from .image_converter import pack_image_to_spectra6_bin  # noqa: PLC0415

                    img = Image.open(io.BytesIO(ai_bytes)).convert("RGB")
                    img = img.resize((width, height), Image.Resampling.LANCZOS)
                    bin_bytes, _ = pack_image_to_spectra6_bin(img)
                    buf = io.BytesIO()
                    img.save(buf, format="PNG")
                    return bin_bytes, buf.getvalue()
                except Exception as err:  # noqa: BLE001
                    _LOGGER.warning("Failed to format AI image for message render: %s", err)

        script_path = os.path.join(
            os.path.dirname(__file__), XOTD_RENDERER_RELATIVE_PATH
        )
        try:
            layout = panel_codec_for_resolution(width, height).byte_layout
        except ValueError:
            layout = "split_half"

        script_config: dict[str, Any] = {
            "frame": {"resolution": [width, height], "layout": layout},
            "content_mode": "message",
            "message_text": message_text,
            "style": style,
        }
        return await self._async_run_renderer_script(
            script_path,
            script_config,
            ("message", f"run_{uuid.uuid4().hex[:8]}"),
            "message",
        )

    async def async_render_message_canvas(
        self, message_text: str, style: str, width: int, height: int
    ) -> bytes:
        """Render a user-typed message at an arbitrary canvas size and
        return just the RGB PNG bytes -- used by messages_http.py's
        save-to-library path, which needs a normal Pillow-readable image to
        hand to LibraryManager.async_upload (the library's own backfill
        then re-encodes it per frame codec/crop), not a per-frame
        codec-encoded wire payload like async_render_message_for_entry
        returns."""
        _bin_bytes, rgb_png = await self._async_render_message(
            message_text, style, width, height
        )
        if rgb_png is None:
            raise SkillError("Message renderer did not produce an RGB preview")
        return rgb_png

    async def _async_prefetch_ha_calendar_events(
        self, skill: Skill
    ) -> list[dict[str, Any]]:
        """Same shape as calendar.get_events so agenda_renderer can parse it."""
        cfg = skill.config or {}
        raw = cfg.get("ha_calendar_entities") or cfg.get("ha_calendar_entity") or ""
        if isinstance(raw, str):
            entity_ids = [e.strip() for e in raw.split(",") if e.strip()]
        elif isinstance(raw, list):
            entity_ids = [str(e).strip() for e in raw if str(e).strip()]
        else:
            entity_ids = []
        if not entity_ids:
            entity_ids = list(self.hass.states.async_entity_ids("calendar")[:1])
        if not entity_ids:
            return []

        tz_name = self.hass.config.time_zone or "UTC"
        now = dt_util.now()
        start_dt = now.replace(hour=0, minute=0, second=0, microsecond=0)
        end_dt = now.replace(hour=23, minute=59, second=59, microsecond=0)
        try:
            response = await self.hass.services.async_call(
                "calendar",
                "get_events",
                {
                    "entity_id": entity_ids,
                    "start_date_time": start_dt.isoformat(),
                    "end_date_time": end_dt.isoformat(),
                },
                blocking=True,
                return_response=True,
            )
        except Exception as err:  # noqa: BLE001
            raise SkillError(f"Failed to fetch calendar events: {err}") from err

        events: list[dict[str, Any]] = []
        if isinstance(response, dict):
            for entity_id in entity_ids:
                events.extend(
                    (response.get(entity_id) or {}).get("events") or []
                )

        def _get_start_time(e: dict[str, Any]) -> str:
            start = e.get("start")
            if isinstance(start, str):
                return start
            if isinstance(start, dict):
                return start.get("dateTime") or start.get("date") or ""
            return ""

        events.sort(key=_get_start_time)
        _LOGGER.debug(
            "Agenda skill '%s': prefetched %d events from %s (tz=%s)",
            skill.skill_id,
            len(events),
            entity_ids,
            tz_name,
        )
        return events

    def _agenda_script_config(
        self, skill: Skill, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415

        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            layout = panel_codec_for_resolution(spec.width, spec.height).byte_layout
        except ValueError:
            layout = "split_half"

        cfg = dict(skill.config or {})
        source = (cfg.get("calendar_source") or "ha").strip().lower()
        if source not in ("ha", "ical"):
            source = "ha"

        calendar: dict[str, Any] = {"source_type": source}
        if source == "ical":
            calendar["ical_url"] = cfg.get("calendar_url") or cfg.get("ical_url") or ""
        else:
            raw = cfg.get("ha_calendar_entities") or cfg.get("ha_calendar_entity") or ""
            if isinstance(raw, list):
                entities = [str(e).strip() for e in raw if str(e).strip()]
            else:
                entities = [e.strip() for e in str(raw).split(",") if e.strip()]
            calendar["ha_calendar_entities"] = entities

        weather_enabled = cfg.get("weather_enabled", True)
        if isinstance(weather_enabled, str):
            weather_enabled = weather_enabled.strip().lower() not in (
                "0",
                "false",
                "no",
            )
        weather: dict[str, Any] = {
            "enabled": bool(weather_enabled),
            "temp_unit": cfg.get("temp_unit") or "fahrenheit",
        }
        if cfg.get("zip_code"):
            weather["zip_code"] = str(cfg["zip_code"]).strip()
        elif (
            self.hass.config.latitude is not None
            and self.hass.config.longitude is not None
        ):
            weather["latitude"] = self.hass.config.latitude
            weather["longitude"] = self.hass.config.longitude

        return {
            "frame": {
                "resolution": [spec.width, spec.height],
                "layout": layout,
            },
            "timezone": self.hass.config.time_zone or "UTC",
            "calendar": calendar,
            "weather": weather,
        }

    async def _async_render_agenda(
        self, skill: Skill, entry: "ConfigEntry"
    ) -> tuple[bytes, bytes | None]:
        """Run local agenda_renderer --render-only; return (bin, rgb_png)."""
        script_path = os.path.join(
            os.path.dirname(__file__), AGENDA_RENDERER_RELATIVE_PATH
        )
        script_config = self._agenda_script_config(skill, entry)

        ha_events: list[dict[str, Any]] = []
        if script_config.get("calendar", {}).get("source_type") == "ha":
            ha_events = await self._async_prefetch_ha_calendar_events(skill)

        run_dir = self.hass.config.path(
            ADDONS_DIRNAME, f"skill_{skill.skill_id}", f"run_{uuid.uuid4().hex[:8]}"
        )

        def _write_inputs() -> str:
            os.makedirs(run_dir, exist_ok=True)
            config_path = os.path.join(run_dir, "config.json")
            with open(config_path, "w") as f:
                json.dump(script_config, f)
            if ha_events is not None:
                with open(os.path.join(run_dir, "ha_events.json"), "w") as f:
                    json.dump(ha_events, f)
            return config_path

        try:
            config_path = await self.hass.async_add_executor_job(
                _write_inputs
            )
            try:
                process = await asyncio.create_subprocess_exec(
                    sys.executable,
                    script_path,
                    "--render-only",
                    "--config",
                    config_path,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=run_dir,
                )
            except Exception as err:  # noqa: BLE001
                raise SkillError(f"Failed to start agenda renderer: {err}") from err

            try:
                stdout, stderr = await asyncio.wait_for(
                    process.communicate(), timeout=_AGENDA_RENDER_TIMEOUT
                )
            except asyncio.TimeoutError as err:
                process.kill()
                await process.communicate()
                raise SkillError(f"Rendering '{skill.name}' timed out") from err

            if process.returncode != 0:
                raise SkillError(
                    f"Rendering '{skill.name}' failed: {stderr.decode().strip()}"
                )
            _LOGGER.debug(
                "Agenda skill '%s' rendered: %s", skill.name, stdout.decode().strip()
            )

            bin_path = os.path.join(run_dir, "agenda.bin")
            rgb_path = os.path.join(run_dir, "agenda_preview.png")

            def _read_outputs() -> tuple[bytes, bytes | None]:
                with open(bin_path, "rb") as f:
                    bin_bytes = f.read()
                rgb_png: bytes | None = None
                if os.path.isfile(rgb_path):
                    with open(rgb_path, "rb") as f:
                        rgb_png = f.read()
                return bin_bytes, rgb_png

            return await self.hass.async_add_executor_job(_read_outputs)
        finally:
            await self.hass.async_add_executor_job(shutil.rmtree, run_dir, True)

    def _newspaper_script_config(
        self, skill: Skill, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415

        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            layout = panel_codec_for_resolution(spec.width, spec.height).byte_layout
        except ValueError:
            layout = "split_half"

        cfg = dict(skill.config or {})
        # Leave max_stories unset when the user did not pick a value so the
        # renderer can size the story budget to the canvas (31.5" gets more
        # than 13.3"). Explicit ints still win.
        raw_max = cfg.get("max_stories", None)
        max_stories: int | str | None
        if raw_max in (None, "", 0, "0"):
            max_stories = ""
        else:
            try:
                max_stories = max(3, min(18, int(raw_max)))
            except (TypeError, ValueError):
                max_stories = ""

        return {
            "frame": {
                "resolution": [spec.width, spec.height],
                "layout": layout,
            },
            "timezone": self.hass.config.time_zone or "UTC",
            "paper_name": (cfg.get("paper_name") or "The Daily Frame").strip()
            or "The Daily Frame",
            "edition": (cfg.get("edition") or "Morning Edition").strip()
            or "Morning Edition",
            "news_mix": (cfg.get("news_mix") or "general").strip().lower()
            or "general",
            "topics": cfg.get("topics") or "",
            "sources": cfg.get("sources") or "",
            "custom_rss_url": (cfg.get("custom_rss_url") or "").strip(),
            "max_stories": max_stories,
        }

    async def _async_render_newspaper(
        self, skill: Skill, entry: "ConfigEntry"
    ) -> tuple[bytes, bytes | None]:
        """Run local newspaper_renderer --render-only; return (bin, rgb_png)."""
        script_path = os.path.join(
            os.path.dirname(__file__), NEWSPAPER_RENDERER_RELATIVE_PATH
        )
        script_config = self._newspaper_script_config(skill, entry)

        run_dir = self.hass.config.path(
            ADDONS_DIRNAME, f"skill_{skill.skill_id}", f"run_{uuid.uuid4().hex[:8]}"
        )

        def _write_inputs() -> str:
            os.makedirs(run_dir, exist_ok=True)
            config_path = os.path.join(run_dir, "config.json")
            with open(config_path, "w") as f:
                json.dump(script_config, f)
            return config_path

        try:
            config_path = await self.hass.async_add_executor_job(_write_inputs)
            try:
                process = await asyncio.create_subprocess_exec(
                    sys.executable,
                    script_path,
                    "--render-only",
                    "--config",
                    config_path,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=run_dir,
                )
            except Exception as err:  # noqa: BLE001
                raise SkillError(
                    f"Failed to start newspaper renderer: {err}"
                ) from err

            try:
                stdout, stderr = await asyncio.wait_for(
                    process.communicate(), timeout=_NEWSPAPER_RENDER_TIMEOUT
                )
            except asyncio.TimeoutError as err:
                process.kill()
                await process.communicate()
                raise SkillError(f"Rendering '{skill.name}' timed out") from err

            if process.returncode != 0:
                raise SkillError(
                    f"Rendering '{skill.name}' failed: {stderr.decode().strip()}"
                )
            _LOGGER.debug(
                "Newspaper skill '%s' rendered: %s",
                skill.name,
                stdout.decode().strip(),
            )

            bin_path = os.path.join(run_dir, "newspaper.bin")
            rgb_path = os.path.join(run_dir, "newspaper_preview.png")

            def _read_outputs() -> tuple[bytes, bytes | None]:
                with open(bin_path, "rb") as f:
                    bin_bytes = f.read()
                rgb_png: bytes | None = None
                if os.path.isfile(rgb_path):
                    with open(rgb_path, "rb") as f:
                        rgb_png = f.read()
                return bin_bytes, rgb_png

            return await self.hass.async_add_executor_job(_read_outputs)
        finally:
            await self.hass.async_add_executor_job(shutil.rmtree, run_dir, True)

    def _target_orientation_for_entry(
        self, entry: "ConfigEntry | None"
    ) -> str:
        """Resolve 'portrait' or 'landscape' from *entry*'s effective render spec."""
        if entry is None:
            return "portrait"
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415

        spec = render_spec_for_hass_entry(self.hass, entry)
        return "portrait" if spec.height >= spec.width else "landscape"

    async def _find_existing_feed_image_record(
        self,
        *,
        filename: str | None = None,
        prefix: str | None = None,
    ) -> tuple[str, str] | None:
        """Return ``(image_id, filename)`` for an existing Image of the Day match."""
        existing_images = await self._library.async_list_images()
        for img in existing_images:
            albums = (
                img.get("albums")
                if isinstance(img, dict)
                else getattr(img, "albums", [])
            )
            if _IMAGE_OTD_ALBUM not in (albums or []):
                continue
            img_filename = (
                img.get("filename")
                if isinstance(img, dict)
                else getattr(img, "filename", None)
            )
            if not img_filename:
                continue
            matched = (filename is not None and img_filename == filename) or (
                prefix is not None and img_filename.startswith(prefix)
            )
            if matched:
                image_id = (
                    img.get("image_id")
                    if isinstance(img, dict)
                    else getattr(img, "image_id", None)
                )
                if image_id:
                    return (image_id, img_filename)
        return None

    async def _find_existing_feed_image(
        self,
        *,
        filename: str | None = None,
        prefix: str | None = None,
    ) -> str | None:
        """Return an existing Image of the Day library image_id matching *filename* or *prefix*."""
        found = await self._find_existing_feed_image_record(
            filename=filename, prefix=prefix
        )
        return found[0] if found else None

    def _shown_artwork_history(self, provider: str, orientation: str) -> list[str]:
        """Oldest-first artwork IDs already shown for *provider* + *orientation*."""
        return list(self._feed_shown.get(_feed_shown_key(provider, orientation), []))

    async def _async_remember_shown_artwork(
        self, provider: str, orientation: str, artwork_id: str
    ) -> None:
        """Persist *artwork_id* as the most recently shown work for this feed."""
        if provider not in _MUSEUM_FEED_PROVIDERS:
            return
        aid = str(artwork_id or "").strip()
        if not aid:
            return
        key = _feed_shown_key(provider, orientation)
        history = [x for x in self._feed_shown.get(key, []) if x != aid]
        history.append(aid)
        if len(history) > _FEED_SHOWN_HISTORY_MAX:
            history = history[-_FEED_SHOWN_HISTORY_MAX:]
        if self._feed_shown.get(key) == history:
            return
        self._feed_shown[key] = history
        await self._async_persist()

    async def _async_remember_shown_from_filename(
        self, provider: str, orientation: str, filename: str, prefix: str
    ) -> None:
        """Record the artwork ID encoded in a same-day cached feed filename."""
        await self._async_remember_shown_artwork(
            provider, orientation, _artwork_id_from_filename(filename, prefix)
        )

    async def _async_aic_search_page(
        self,
        session: aiohttp.ClientSession,
        page: int,
        ua_headers: dict[str, str],
    ) -> dict[str, Any]:
        """Fetch one AIC highlights search page (limit 45, pages 1-5)."""
        params = {
            "q": "painting",
            "query[bool][must][0][term][is_public_domain]": "true",
            "query[bool][must][1][term][is_boosted]": "true",
            "fields": "id,title,artist_title,artist_display,date_display,image_id,thumbnail",
            "page": str(page),
            "limit": "45",
        }
        async with session.get(
            "https://api.artic.edu/api/v1/artworks/search",
            params=params,
            headers=ua_headers,
            timeout=_FETCH_TIMEOUT,
        ) as resp:
            if resp.status != 200:
                raise SkillError(
                    f"Art Institute of Chicago HTTP {resp.status}"
                )
            data = await resp.json()
        return data if isinstance(data, dict) else {}

    async def _async_fetch_image_feed(
        self, skill: Skill, entry: "ConfigEntry | None" = None
    ) -> str:
        provider = str(skill.config.get("feed_provider") or "")
        today_str = dt_util.now().strftime("%Y-%m-%d")
        target_orient = (
            self._target_orientation_for_entry(entry)
            if provider in _ORIENTATION_AWARE_FEED_PROVIDERS
            else ""
        )
        query_key = (
            str(skill.config.get("unsplash_query") or "").strip().lower()
            if provider == "unsplash"
            else ""
        )
        key = (provider, today_str, target_orient, query_key)

        if key in self._in_flight_feed_fetches:
            return await self._in_flight_feed_fetches[key]

        async def _do_fetch() -> str:
            try:
                return await self._async_fetch_image_feed_uncached(
                    skill, target_orient=target_orient or "portrait"
                )
            finally:
                self._in_flight_feed_fetches.pop(key, None)

        task = asyncio.create_task(_do_fetch())
        self._in_flight_feed_fetches[key] = task
        return await task

    async def _async_record_feed_metadata(
        self, image_id: str, metadata: dict[str, str]
    ) -> None:
        """Cache & persist Image of the Day metadata for *image_id*."""
        cleaned = {
            "title": _clean_text(metadata.get("title")),
            "date": _clean_text(metadata.get("date")),
            "artist": _clean_text(metadata.get("artist")),
            "source": _clean_text(metadata.get("source")),
        }
        if not any(cleaned.values()):
            return
        if self._feed_metadata.get(image_id) == cleaned:
            return
        self._feed_metadata[image_id] = cleaned
        await self._async_persist()

    def feed_metadata_for(self, image_id: str) -> dict[str, str] | None:
        """Return persisted Image of the Day metadata for *image_id*, if any."""
        meta = self._feed_metadata.get(image_id)
        return dict(meta) if meta else None

    async def _async_fetch_image_feed_uncached(
        self, skill: Skill, *, target_orient: str = "portrait"
    ) -> str:
        provider = skill.config.get("feed_provider")
        # Always persist feed metadata so a per-frame Info Box (KPF 45) can
        # stamp title/artist/date even when this skill's overlay is off.
        need_meta = True
        session = async_get_clientsession(self.hass)
        today = dt_util.now()
        today_str = today.strftime("%Y-%m-%d")
        ua_headers = {"User-Agent": _FEED_USER_AGENT}
        metadata: dict[str, str] = {
            "title": "",
            "date": today_str,
            "artist": "",
            "source": _FEED_PROVIDER_LABELS.get(str(provider), str(provider or "")),
        }
        shown_artwork_id = ""

        try:
            if provider == "nasa_apod":
                api_key = skill.config.get("nasa_api_key") or "DEMO_KEY"
                async with session.get(
                    "https://api.nasa.gov/planetary/apod",
                    params={"api_key": api_key},
                    timeout=_FETCH_TIMEOUT,
                ) as resp:
                    if resp.status != 200:
                        raise SkillError(f"NASA APOD HTTP {resp.status}")
                    data = await resp.json()
                if data.get("media_type") != "image":
                    raise SkillError(
                        f"Today's APOD is not an image (media_type={data.get('media_type')})"
                    )
                image_url = data.get("hdurl") or data.get("url")
                apod_date = str(data.get("date") or today_str)
                filename = f"apod_{apod_date}.jpg"
                metadata = {
                    "title": _clean_text(data.get("title")),
                    "date": apod_date,
                    "artist": _clean_text(data.get("copyright")),
                    "source": "NASA APOD",
                }

            elif provider == "wikimedia_potd":
                url = (
                    "https://en.wikipedia.org/api/rest_v1/feed/featured/"
                    f"{today.strftime('%Y/%m/%d')}"
                )
                async with session.get(
                    url, headers=ua_headers, timeout=_FETCH_TIMEOUT
                ) as resp:
                    if resp.status != 200:
                        raise SkillError(f"Wikimedia POTD HTTP {resp.status}")
                    data = await resp.json()
                image_block = data.get("image") or {}
                image = image_block.get("image") or {}
                image_url = image.get("source")
                if not image_url:
                    raise SkillError("Wikimedia POTD response missing an image")
                basename = os.path.basename(urllib.parse.urlparse(image_url).path)
                filename = basename or f"wikimedia_potd_{today_str}.jpg"
                raw_title = _clean_text(
                    (image_block.get("description") or {}).get("text")
                    or image_block.get("title")
                )
                if raw_title.startswith("File:"):
                    raw_title = os.path.splitext(raw_title[5:])[0].replace("_", " ")
                metadata = {
                    "title": raw_title,
                    "date": today_str,
                    "artist": _clean_text(
                        (image_block.get("artist") or {}).get("text")
                    ),
                    "source": "Wikimedia Commons",
                }

            elif provider == "bing_wallpaper":
                async with session.get(
                    "https://www.bing.com/HPImageArchive.aspx",
                    params={"format": "js", "idx": "0", "n": "1", "mkt": "en-US"},
                    timeout=_FETCH_TIMEOUT,
                ) as resp:
                    if resp.status != 200:
                        raise SkillError(f"Bing wallpaper HTTP {resp.status}")
                    data = await resp.json()
                images = data.get("images") or []
                if not images:
                    raise SkillError("Bing wallpaper response had no images")
                img0 = images[0]
                image_url = f"https://www.bing.com{img0['url']}"
                raw_sd = str(img0.get("startdate") or today.strftime("%Y%m%d"))
                filename = f"bing_wallpaper_{raw_sd}.jpg"
                bing_date = (
                    f"{raw_sd[:4]}-{raw_sd[4:6]}-{raw_sd[6:8]}"
                    if len(raw_sd) == 8 and raw_sd.isdigit()
                    else today_str
                )
                raw_copy = _clean_text(img0.get("copyright"))
                credit_m = re.search(r"\(([^)]+)\)\s*$", raw_copy)
                bing_artist = (
                    credit_m.group(1).lstrip("©").strip()
                    if credit_m
                    else ""
                )
                bing_title = _clean_text(img0.get("title")) or (
                    raw_copy[: credit_m.start()].strip() if credit_m else raw_copy
                )
                metadata = {
                    "title": bing_title,
                    "date": bing_date,
                    "artist": bing_artist,
                    "source": "Bing Daily",
                }

            elif provider == "art_institute_chicago":
                prefix = f"aic_{today_str}_{target_orient}_"
                existing = await self._find_existing_feed_image_record(prefix=prefix)
                if existing:
                    existing_id, existing_fn = existing
                    await self._async_remember_shown_from_filename(
                        "art_institute_chicago",
                        target_orient,
                        existing_fn,
                        prefix,
                    )
                    if not need_meta or existing_id in self._feed_metadata:
                        return existing_id
                    # Backfill metadata for the EXACT already-saved artwork ID
                    # rather than re-running search (whose ranking can shift).
                    art_id_str = os.path.splitext(existing_fn[len(prefix):])[0]
                    if art_id_str.isdigit():
                        async with session.get(
                            f"https://api.artic.edu/api/v1/artworks/{art_id_str}",
                            params={"fields": "id,title,artist_title,artist_display,date_display"},
                            headers=ua_headers,
                            timeout=_FETCH_TIMEOUT,
                        ) as resp:
                            if resp.status == 200:
                                art_data = (await resp.json()).get("data") or {}
                                artist_disp = _clean_text(
                                    str(art_data.get("artist_display") or "").splitlines()[0]
                                    if art_data.get("artist_display")
                                    else ""
                                )
                                await self._async_record_feed_metadata(
                                    existing_id,
                                    {
                                        "title": _clean_text(art_data.get("title")),
                                        "date": _clean_text(art_data.get("date_display")),
                                        "artist": _clean_text(art_data.get("artist_title")) or artist_disp,
                                        "source": "Art Institute of Chicago",
                                    },
                                )
                    return existing_id
                seed = _daily_seed("aic", today_str, target_orient)
                # AIC's curated highlights (is_boosted=true, ~229 iconic public-domain
                # paintings by Van Gogh, Monet, Renoir, Cassatt, Seurat, Hopper, etc.)
                # fit cleanly inside AIC's 1,000-result search window.
                history = self._shown_artwork_history(
                    "art_institute_chicago", target_orient
                )
                shown_ids = set(history)
                start_page = (seed % _AIC_SEARCH_PAGES) + 1
                union_pool: list[dict[str, Any]] = []
                union_ids: set[str] = set()
                picked: dict[str, Any] | None = None
                data: dict[str, Any] = {}
                for step in range(_AIC_SEARCH_PAGES):
                    page = ((start_page - 1 + step) % _AIC_SEARCH_PAGES) + 1
                    data = await self._async_aic_search_page(
                        session, page, ua_headers
                    )
                    items = [
                        a for a in (data.get("data") or []) if a.get("image_id")
                    ]
                    pool = _aic_preferred_pool(items, target_orient)
                    for item in pool:
                        aid = str(item.get("id") or item.get("image_id") or "")
                        if aid and aid not in union_ids:
                            union_ids.add(aid)
                            union_pool.append(item)
                    unseen = [
                        item
                        for item in pool
                        if str(item.get("id") or item.get("image_id") or "")
                        not in shown_ids
                    ]
                    if unseen:
                        picked = unseen[seed % len(unseen)]
                        break
                if picked is None:
                    if not union_pool:
                        raise SkillError(
                            "Art Institute of Chicago returned no public-domain artworks"
                        )
                    picked = _pick_unseen_or_lru(
                        union_pool,
                        seed,
                        history,
                        lambda item: item.get("id") or item.get("image_id"),
                    )
                if not picked:
                    raise SkillError(
                        "Art Institute of Chicago returned no public-domain artworks"
                    )
                iiif_base = (
                    (data.get("config") or {}).get("iiif_url")
                    or "https://www.artic.edu/iiif/2"
                ).rstrip("/")
                image_url = (
                    f"{iiif_base}/{picked['image_id']}/full/1686,/0/default.jpg"
                )
                shown_artwork_id = str(
                    picked.get("id") or picked.get("image_id") or ""
                )
                filename = f"{prefix}{picked.get('id', picked['image_id'])}.jpg"
                raw_disp = str(picked.get("artist_display") or "")
                first_disp = _clean_text(raw_disp.splitlines()[0]) if raw_disp else ""
                metadata = {
                    "title": _clean_text(picked.get("title")),
                    "date": _clean_text(picked.get("date_display")),
                    "artist": _clean_text(picked.get("artist_title")) or first_disp,
                    "source": "Art Institute of Chicago",
                }

            elif provider == "met_museum":
                prefix = f"met_{today_str}_{target_orient}_"
                existing = await self._find_existing_feed_image_record(prefix=prefix)
                if existing:
                    existing_id, existing_fn = existing
                    await self._async_remember_shown_from_filename(
                        "met_museum", target_orient, existing_fn, prefix
                    )
                    if not need_meta or existing_id in self._feed_metadata:
                        return existing_id
                    oid_str = os.path.splitext(existing_fn[len(prefix):])[0]
                    if oid_str.isdigit():
                        async with session.get(
                            f"https://collectionapi.metmuseum.org/public/collection/v1/objects/{oid_str}",
                            headers=ua_headers,
                            timeout=_FETCH_TIMEOUT,
                        ) as resp:
                            if resp.status == 200:
                                obj = await resp.json()
                                await self._async_record_feed_metadata(
                                    existing_id,
                                    {
                                        "title": _clean_text(obj.get("title")),
                                        "date": _clean_text(obj.get("objectDate")),
                                        "artist": _clean_text(obj.get("artistDisplayName"))
                                        or _clean_text(obj.get("culture")),
                                        "source": "The Met Museum",
                                    },
                                )
                    return existing_id
                seed = _daily_seed("met", today_str, target_orient)
                history = self._shown_artwork_history("met_museum", target_orient)
                shown_ids = set(history)
                search_url = (
                    "https://collectionapi.metmuseum.org/public/collection/v1.1/search"
                )
                start_window = seed % _MET_SEARCH_WINDOWS
                picked_obj: dict[str, Any] | None = None
                cycle_pool: list[dict[str, Any]] = []
                cycle_ids: set[str] = set()
                saw_any_ids = False

                async def _met_search(offset: int) -> list[Any]:
                    params = {
                        "isHighlight": "true",
                        "hasImages": "true",
                        "q": "painting",
                        "offset": str(offset),
                        "limit": "100",
                    }
                    async with session.get(
                        search_url,
                        params=params,
                        headers=ua_headers,
                        timeout=_FETCH_TIMEOUT,
                    ) as resp:
                        if resp.status != 200:
                            raise SkillError(
                                f"Met Museum search HTTP {resp.status}"
                            )
                        payload = await resp.json()
                    return list(payload.get("objectIDs") or [])

                async def _met_probe(
                    object_ids: list[Any], *, skip_shown: bool
                ) -> dict[str, Any] | None:
                    chosen_obj: dict[str, Any] | None = None
                    oriented_fallback: dict[str, Any] | None = None
                    fallback_obj: dict[str, Any] | None = None
                    start_idx = seed % len(object_ids)
                    probes = 0
                    for step in range(len(object_ids)):
                        if probes >= _MET_PROBES_PER_WINDOW:
                            break
                        oid = object_ids[(start_idx + step) % len(object_ids)]
                        oid_str = str(oid)
                        if skip_shown and oid_str in shown_ids:
                            continue
                        probes += 1
                        obj_url = (
                            "https://collectionapi.metmuseum.org/public/collection/v1/"
                            f"objects/{oid}"
                        )
                        async with session.get(
                            obj_url, headers=ua_headers, timeout=_FETCH_TIMEOUT
                        ) as resp:
                            if resp.status != 200:
                                continue
                            obj = await resp.json()
                        img_src = obj.get("primaryImage") or obj.get(
                            "primaryImageSmall"
                        )
                        if not obj.get("isPublicDomain") or not img_src:
                            continue
                        if oid_str not in cycle_ids:
                            cycle_ids.add(oid_str)
                            cycle_pool.append(obj)
                        if fallback_obj is None:
                            fallback_obj = obj
                        dims = _met_object_dimensions(obj)
                        if dims is not None and _matches_orientation(
                            dims[0], dims[1], target_orient
                        ):
                            if oriented_fallback is None:
                                oriented_fallback = obj
                            if _has_named_artist(
                                str(obj.get("artistDisplayName") or "")
                            ):
                                chosen_obj = obj
                                break
                    return chosen_obj or oriented_fallback or fallback_obj

                for window_step in range(_MET_SEARCH_WINDOWS):
                    offset = (
                        (start_window + window_step) % _MET_SEARCH_WINDOWS
                    ) * 100
                    object_ids = await _met_search(offset)
                    if not object_ids and offset != 0:
                        object_ids = await _met_search(0)
                    if not object_ids:
                        continue
                    saw_any_ids = True
                    picked_obj = await _met_probe(object_ids, skip_shown=True)
                    if picked_obj:
                        break
                if not saw_any_ids:
                    raise SkillError("Met Museum search returned no artworks")
                if not picked_obj:
                    # Candidate windows were exhausted of unseen works: cycle
                    # through the least-recently-shown suitable object.
                    offset = start_window * 100
                    object_ids = await _met_search(offset)
                    if not object_ids and offset != 0:
                        object_ids = await _met_search(0)
                    if object_ids:
                        await _met_probe(object_ids, skip_shown=False)
                    picked_obj = _pick_unseen_or_lru(
                        cycle_pool,
                        seed,
                        history,
                        lambda obj: obj.get("objectID"),
                    )
                if not picked_obj:
                    raise SkillError(
                        "Met Museum returned no public-domain images in daily candidates"
                    )
                image_url = picked_obj.get("primaryImage") or picked_obj.get(
                    "primaryImageSmall"
                )
                shown_artwork_id = str(picked_obj.get("objectID") or "")
                filename = f"{prefix}{picked_obj.get('objectID', 'artwork')}.jpg"
                metadata = {
                    "title": _clean_text(picked_obj.get("title")),
                    "date": _clean_text(picked_obj.get("objectDate")),
                    "artist": _clean_text(picked_obj.get("artistDisplayName"))
                    or _clean_text(picked_obj.get("culture")),
                    "source": "The Met Museum",
                }

            elif provider == "cleveland_museum":
                prefix = f"cleveland_{today_str}_{target_orient}_"
                existing = await self._find_existing_feed_image_record(prefix=prefix)
                if existing:
                    existing_id, existing_fn = existing
                    await self._async_remember_shown_from_filename(
                        "cleveland_museum", target_orient, existing_fn, prefix
                    )
                    if not need_meta or existing_id in self._feed_metadata:
                        return existing_id
                    cid_str = os.path.splitext(existing_fn[len(prefix):])[0]
                    if cid_str.isdigit():
                        async with session.get(
                            f"https://openaccess-api.clevelandart.org/api/artworks/{cid_str}",
                            headers=ua_headers,
                            timeout=_FETCH_TIMEOUT,
                        ) as resp:
                            if resp.status == 200:
                                art_data = (await resp.json()).get("data") or {}
                                creators = art_data.get("creators") or []
                                artist_name = ""
                                if creators and isinstance(creators[0], dict):
                                    raw_creator = _clean_text(creators[0].get("description"))
                                    artist_name = re.sub(r"\s*\([^)]*\)\s*$", "", raw_creator).strip() or raw_creator
                                if not artist_name:
                                    culture = art_data.get("culture") or []
                                    if isinstance(culture, list) and culture:
                                        artist_name = _clean_text(culture[0])
                                await self._async_record_feed_metadata(
                                    existing_id,
                                    {
                                        "title": _clean_text(art_data.get("title")),
                                        "date": _clean_text(art_data.get("creation_date")),
                                        "artist": artist_name,
                                        "source": "Cleveland Museum of Art",
                                    },
                                )
                    return existing_id
                seed = _daily_seed("cleveland", today_str, target_orient)
                history = self._shown_artwork_history(
                    "cleveland_museum", target_orient
                )
                shown_ids = set(history)
                start_window = seed % _CLEVELAND_SKIP_WINDOWS
                base_url = (
                    "https://openaccess-api.clevelandart.org/api/artworks/"
                )
                union_pool: list[tuple[dict[str, Any], dict[str, Any]]] = []
                union_ids: set[str] = set()
                picked_pair: tuple[dict[str, Any], dict[str, Any]] | None = None

                async def _cleveland_page(skip: int) -> list[dict[str, Any]]:
                    params = {
                        "cc0": "1",
                        "has_image": "1",
                        "type": "Painting",
                        "limit": str(_CLEVELAND_PAGE_SIZE),
                        "skip": str(skip),
                    }
                    async with session.get(
                        base_url,
                        params=params,
                        headers=ua_headers,
                        timeout=_FETCH_TIMEOUT,
                    ) as resp:
                        if resp.status != 200:
                            raise SkillError(
                                f"Cleveland Museum HTTP {resp.status}"
                            )
                        payload = await resp.json()
                    return list(payload.get("data") or [])

                for step in range(_CLEVELAND_WINDOW_ATTEMPTS):
                    skip = (
                        (start_window + step) % _CLEVELAND_SKIP_WINDOWS
                    ) * _CLEVELAND_PAGE_SIZE
                    items = await _cleveland_page(skip)
                    if not items and skip != 0:
                        items = await _cleveland_page(0)
                    pool = _cleveland_preferred_pool(items, target_orient)
                    for pair in pool:
                        aid = str(pair[0].get("id") or "")
                        if aid and aid not in union_ids:
                            union_ids.add(aid)
                            union_pool.append(pair)
                    unseen = [
                        pair
                        for pair in pool
                        if str(pair[0].get("id") or "") not in shown_ids
                    ]
                    if unseen:
                        picked_pair = unseen[seed % len(unseen)]
                        break
                if picked_pair is None:
                    if not union_pool:
                        raise SkillError(
                            "Cleveland Museum of Art returned no CC0 images"
                        )
                    picked_pair = _pick_unseen_or_lru(
                        union_pool,
                        seed,
                        history,
                        lambda pair: pair[0].get("id"),
                    )
                if not picked_pair:
                    raise SkillError(
                        "Cleveland Museum of Art returned no CC0 images"
                    )
                picked_item, picked_variant = picked_pair
                image_url = picked_variant["url"]
                shown_artwork_id = str(picked_item.get("id") or "")
                filename = f"{prefix}{picked_item.get('id', 'artwork')}.jpg"
                creators = picked_item.get("creators") or []
                artist_name = ""
                if creators and isinstance(creators[0], dict):
                    raw_creator = _clean_text(creators[0].get("description"))
                    artist_name = re.sub(r"\s*\([^)]*\)\s*$", "", raw_creator).strip() or raw_creator
                if not artist_name:
                    culture = picked_item.get("culture") or []
                    if isinstance(culture, list) and culture:
                        artist_name = _clean_text(culture[0])
                metadata = {
                    "title": _clean_text(picked_item.get("title")),
                    "date": _clean_text(picked_item.get("creation_date")),
                    "artist": artist_name,
                    "source": "Cleveland Museum of Art",
                }

            elif provider == "unsplash":
                access_key = str(
                    skill.config.get("unsplash_access_key") or ""
                ).strip()
                if not access_key:
                    raise SkillError(
                        "Unsplash feed requires an unsplash_access_key"
                    )
                query = str(skill.config.get("unsplash_query") or "").strip()
                slug = _slug_for_filename(query)
                prefix = (
                    f"unsplash_{today_str}_{target_orient}"
                    f"{f'_{slug}' if slug else ''}_"
                )
                existing_id = await self._find_existing_feed_image(prefix=prefix)
                if existing_id:
                    return existing_id
                params = {"orientation": target_orient}
                if query:
                    params["query"] = query
                headers = {
                    **ua_headers,
                    "Authorization": f"Client-ID {access_key}",
                    "Accept-Version": "v1",
                }
                async with session.get(
                    "https://api.unsplash.com/photos/random",
                    params=params,
                    headers=headers,
                    timeout=_FETCH_TIMEOUT,
                ) as resp:
                    if resp.status != 200:
                        raise SkillError(f"Unsplash HTTP {resp.status}")
                    data = await resp.json()
                urls = data.get("urls") or {}
                raw_url = urls.get("raw")
                if raw_url:
                    sep = "&" if "?" in raw_url else "?"
                    image_url = f"{raw_url}{sep}w=2000&fm=jpg&q=85"
                else:
                    image_url = urls.get("full") or urls.get("regular")
                if not image_url:
                    raise SkillError("Unsplash response missing photo URL")
                photo_id = _slug_for_filename(str(data.get("id") or "photo"))
                filename = f"{prefix}{photo_id or 'photo'}.jpg"
                raw_desc = _clean_text(
                    data.get("description") or data.get("alt_description")
                )
                if raw_desc and raw_desc[0].islower():
                    raw_desc = raw_desc[0].upper() + raw_desc[1:]
                metadata = {
                    "title": raw_desc,
                    "date": str(data.get("created_at") or "")[:10] or today_str,
                    "artist": _clean_text((data.get("user") or {}).get("name")),
                    "source": "Unsplash",
                }

            elif provider == "nasa_earth_observatory":
                async with session.get(
                    _NASA_EO_FEED_URL,
                    headers=ua_headers,
                    timeout=_FETCH_TIMEOUT,
                ) as resp:
                    if resp.status != 200:
                        raise SkillError(
                            f"NASA Earth Observatory HTTP {resp.status}"
                        )
                    rss_text = await resp.text()
                image_url, eo_meta = _extract_nasa_eo_item(rss_text)
                if not image_url:
                    raise SkillError(
                        "NASA Earth Observatory RSS feed missing an image"
                    )
                basename = os.path.basename(
                    urllib.parse.urlparse(image_url).path
                )
                filename = (
                    f"nasa_eo_{today_str}_{basename}"
                    if basename
                    else f"nasa_eo_{today_str}.jpg"
                )
                metadata = {
                    "title": eo_meta.get("title") or "",
                    "date": eo_meta.get("date") or today_str,
                    "artist": eo_meta.get("artist") or "",
                    "source": "NASA Earth Observatory",
                }

            else:
                raise SkillError(f"Unknown feed_provider: {provider!r}")

            # Reuse today's feed image if already saved in the Image of the Day album
            existing_id = await self._find_existing_feed_image(filename=filename)
            if existing_id:
                await self._async_record_feed_metadata(existing_id, metadata)
                if shown_artwork_id:
                    await self._async_remember_shown_artwork(
                        str(provider), target_orient, shown_artwork_id
                    )
                return existing_id

            download_headers = (
                _AIC_IIIF_HEADERS
                if provider == "art_institute_chicago"
                else ua_headers
            )
            download_url: Any = (
                URL(image_url, encoded=True) if "%" in image_url else image_url
            )
            async with session.get(
                download_url, headers=download_headers, timeout=_DOWNLOAD_TIMEOUT
            ) as resp:
                if resp.status != 200:
                    raise SkillError(f"HTTP {resp.status} downloading image")
                image_bytes = await resp.read()
        except aiohttp.ClientError as err:
            raise SkillError(f"Failed to fetch {provider} feed: {err}") from err

        record = await self._library.async_upload(
            filename, image_bytes, albums=[_IMAGE_OTD_ALBUM]
        )
        image_id = (
            record["image_id"]
            if isinstance(record, dict)
            else getattr(record, "image_id")
        )
        await self._async_record_feed_metadata(image_id, metadata)
        if shown_artwork_id:
            await self._async_remember_shown_artwork(
                str(provider), target_orient, shown_artwork_id
            )
        return image_id

    async def _async_pick_image_album(self, skill: Skill, entry: "ConfigEntry") -> str:
        album = skill.config.get("album")
        images = await self._library.async_list_images()

        from .helpers import orientation_for_hass_entry  # noqa: PLC0415
        from .const import ORIENTATION_PORTRAIT, ORIENTATION_LANDSCAPE  # noqa: PLC0415

        frame_orient = orientation_for_hass_entry(self.hass, entry)

        candidates = []
        for img in images:
            img_albums = img.albums if hasattr(img, "albums") else img.get("albums")
            if album not in (img_albums or []):
                continue

            lock = getattr(img, "orientation_lock", None) or img.get("orientation_lock", "unlocked")
            if frame_orient == ORIENTATION_PORTRAIT and lock == "landscape":
                continue
            if frame_orient == ORIENTATION_LANDSCAPE and lock == "portrait":
                continue

            candidates.append(img)

        if not candidates:
            import logging  # noqa: PLC0415
            logger = logging.getLogger(__name__)
            logger.warning(
                "No compatible images found in album '%s' for frame '%s' (locked to %s). Skipping rotation update.",
                album,
                entry.title,
                frame_orient
            )
            raise SkillError(f"Album '{album}' has no images (or no compatible images found for frame orientation {frame_orient})")

        picked = random.choice(candidates)
        return picked.image_id if hasattr(picked, "image_id") else picked["image_id"]

    async def _async_render_image_feed_with_overlay(
        self, skill: Skill, image_id: str, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        """Compose a fetched Image of the Day with its metadata info box for *entry*."""
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415
        from .panel_codec import panel_codec_for_entry  # noqa: PLC0415

        try:
            raw_bytes, _mime = await self._library.async_get_original(image_id)
        except Exception as err:  # noqa: BLE001
            raise SkillError(
                f"Could not read original image '{image_id}' for overlay: {err}"
            ) from err

        provider = str(skill.config.get("feed_provider") or "")
        today_str = dt_util.now().strftime("%Y-%m-%d")
        metadata = self._feed_metadata.get(image_id) or {
            "title": "",
            "date": today_str,
            "artist": "",
            "source": _FEED_PROVIDER_LABELS.get(provider, provider),
        }

        position = str(
            skill.config.get("overlay_position") or DEFAULT_OVERLAY_POSITION
        )
        style = str(skill.config.get("overlay_style") or DEFAULT_OVERLAY_STYLE)
        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = None
        color_pipeline = entry.options.get(
            CONF_COLOR_PIPELINE, DEFAULT_COLOR_PIPELINE
        )

        try:
            wire_bytes, preview_png = await self.hass.async_add_executor_job(
                lambda: compose_feed_image_with_overlay(
                    raw_bytes,
                    spec.width,
                    spec.height,
                    spec.rotation,
                    spec.locked,
                    metadata,
                    position=position,
                    style=style,
                    codec_id=codec_id,
                    color_pipeline=color_pipeline,
                )
            )
        except Exception as err:  # noqa: BLE001
            raise SkillError(
                f"Could not render metadata overlay for '{skill.name}': {err}"
            ) from err

        return {"kind": "bin", "bytes": wire_bytes, "preview": preview_png}

    async def async_render_for_entry(
        self, skill_id: str, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        """Render *skill_id* for *entry*'s resolution/layout.

        Returns {"kind": "bin", "bytes": ..., "preview": png_bytes|None} for
        text modes or {"kind": "image_id", "image_id": ...} for image
        sub-modes. Raises SkillError on any failure -- callers
        (SceneManager.async_send_mappings) catch this and turn it into a
        per-mapping failure, exactly like any other resolution error (e.g. a
        deleted library image).
        """
        skill = self._skills.get(skill_id)
        if skill is None:
            raise SkillError(f"Skill '{skill_id}' not found")

        if skill.content_mode == "image_feed":
            image_id = await self._async_fetch_image_feed(skill, entry)
            # IOTD overlay ON wins for this send (skill placement/style),
            # even when the frame Info Box is off. When the skill overlay
            # is off, return the library image_id so a frame with Info Box
            # on can stamp its own placard on the normal library send path.
            if not bool(skill.config.get("overlay_enabled")):
                return {"kind": "image_id", "image_id": image_id}
            return await self._async_render_image_feed_with_overlay(
                skill, image_id, entry
            )
        if skill.content_mode == "image_album":
            image_id = await self._async_pick_image_album(skill, entry)
            return {"kind": "image_id", "image_id": image_id}
        if skill.content_mode == _AGENDA_MODE:
            bin_bytes, rgb_png = await self._async_render_agenda(skill, entry)
        elif skill.content_mode == _NEWSPAPER_MODE:
            bin_bytes, rgb_png = await self._async_render_newspaper(skill, entry)
        else:
            bin_bytes, rgb_png = await self._async_render_text(skill, entry)

        # Re-encode for the target panel codec: Spectra .bin as-is, or JPEG
        # from full RGB xotd_preview.png for Meural (not Spectra-unpack).
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415
        from .panel_codec import (  # noqa: PLC0415
            panel_codec_for_entry,
            text_skill_payload_for_codec,
        )

        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = None

        try:
            wire_bytes, preview = await self.hass.async_add_executor_job(
                text_skill_payload_for_codec,
                bin_bytes,
                spec.width,
                spec.height,
                spec.rotation,
                codec_id,
                rgb_png,
            )
        except Exception as err:  # noqa: BLE001
            # Spectra with no rotation needed: unpack/preview failures are
            # soft (return raw bin -- still the right wire format for this
            # driver, just missing a preview). JPEG/PNG, and Spectra WITH a
            # required rotation, are hard failures -- for JPEG/PNG the raw
            # bin fallback is Spectra-packed bytes, the wrong format
            # entirely; for a rotation-locked Spectra frame, the raw bin is
            # still packed at the un-rotated composition size, so sending it
            # silently reintroduces the exact sideways/garbled render this
            # rotation support exists to prevent (see KPF 28/22).
            from .panel_codec import CODEC_JPEG_Q90, CODEC_PNG  # noqa: PLC0415

            if codec_id in (CODEC_JPEG_Q90, CODEC_PNG) or spec.rotation:
                raise SkillError(
                    f"Could not encode skill '{skill.name}' for "
                    f"{'JPEG' if codec_id == CODEC_JPEG_Q90 else 'PNG' if codec_id == CODEC_PNG else 'rotated Spectra'} panel: {err}"
                ) from err
            _LOGGER.debug(
                "Could not build preview for skill '%s' render: %s",
                skill.name,
                err,
            )
            wire_bytes, preview = bin_bytes, None

        return {"kind": "bin", "bytes": wire_bytes, "preview": preview}

    async def async_render_message_for_entry(
        self, message_text: str, style: str, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        """Render a user-typed message for *entry*'s own resolution/layout
        -- a single frame, or one member of a scene (each scene member
        independently re-renders the same text at its own aspect ratio,
        exactly like a Skill fanned out to several frames today).

        Ephemeral: never touches self._skills/storage. Returns
        {"kind": "bin", "bytes": ..., "preview": png_bytes|None}, the same
        shape async_render_for_entry returns for text-mode skills, so
        scenes.py's _prepare_one can share its existing "kind"=="bin"
        handling for both.
        """
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415
        from .panel_codec import (  # noqa: PLC0415
            panel_codec_for_entry,
            text_skill_payload_for_codec,
        )

        spec = render_spec_for_hass_entry(self.hass, entry)
        bin_bytes, rgb_png = await self._async_render_message(
            message_text, style, spec.width, spec.height
        )

        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = None

        try:
            wire_bytes, preview = await self.hass.async_add_executor_job(
                text_skill_payload_for_codec,
                bin_bytes,
                spec.width,
                spec.height,
                spec.rotation,
                codec_id,
                rgb_png,
            )
        except Exception as err:  # noqa: BLE001
            # See async_render_for_entry's identical handler above: a
            # rotation-locked Spectra frame's raw-bin fallback is still
            # packed at the un-rotated composition size, so it must be a
            # hard failure too, not just JPEG/PNG.
            from .panel_codec import CODEC_JPEG_Q90, CODEC_PNG  # noqa: PLC0415

            if codec_id in (CODEC_JPEG_Q90, CODEC_PNG) or spec.rotation:
                raise SkillError(
                    f"Could not encode message for "
                    f"{'JPEG' if codec_id == CODEC_JPEG_Q90 else 'PNG' if codec_id == CODEC_PNG else 'rotated Spectra'} panel: {err}"
                ) from err
            _LOGGER.debug("Could not build preview for message render: %s", err)
            wire_bytes, preview = bin_bytes, None

        return {"kind": "bin", "bytes": wire_bytes, "preview": preview}

    async def async_render_message_wall_crop_for_entry(
        self, message_text: str, style: str, wall_id: str, entry: "ConfigEntry"
    ) -> dict[str, Any]:
        """Render *entry*'s slice of a shared wall-banner canvas.

        The canvas (the whole banner, at the synthesized size
        wall_geometry.compute_wall_canvas_geometry computes) is rendered
        once and shared across every frame in the wall via an in-flight
        asyncio.Task keyed on the render's own inputs -- required, not an
        optimization, since scenes.py resolves every mapping in a wall send
        concurrently (asyncio.gather); without de-duping the in-flight
        task, every frame's call would race past a plain cache-miss check
        before the first render finishes and each would trigger its own
        redundant subprocess render.
        """
        from .helpers import render_spec_for_hass_entry  # noqa: PLC0415
        from .panel_codec import panel_codec_for_entry  # noqa: PLC0415
        from .wall_geometry import compute_wall_canvas_geometry  # noqa: PLC0415

        wall_manager = self.hass.data.get(DOMAIN, {}).get("_walls")
        if wall_manager is None:
            raise SkillError("Wall manager not initialised")
        wall = await wall_manager.async_get_wall(wall_id)
        if wall is None:
            raise SkillError(f"Wall '{wall_id}' not found")

        from .wall_geometry import WallGeometryError  # noqa: PLC0415

        try:
            geometry = compute_wall_canvas_geometry(
                self.hass, wall, list(wall.placements)
            )
        except WallGeometryError as err:
            raise SkillError(str(err)) from err

        if entry.entry_id not in geometry.crop_boxes:
            raise SkillError(
                f"Frame '{entry.entry_id}' is not part of wall '{wall_id}'"
            )

        cache_key = (
            wall_id,
            message_text,
            style,
            geometry.canvas_width,
            geometry.canvas_height,
        )
        task = self._wall_canvas_renders.get(cache_key)
        if task is None:

            async def _render() -> tuple[bytes, bytes | None]:
                try:
                    return await self._async_render_message(
                        message_text, style, geometry.canvas_width, geometry.canvas_height
                    )
                finally:
                    self._wall_canvas_renders.pop(cache_key, None)

            task = self.hass.async_create_task(_render())
            self._wall_canvas_renders[cache_key] = task
        _canvas_bin, canvas_rgb_png = await task
        if canvas_rgb_png is None:
            raise SkillError("Message renderer did not produce an RGB preview")

        spec = render_spec_for_hass_entry(self.hass, entry)
        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = None

        from .panel_codec import encode_for_panel_with_preview  # noqa: PLC0415

        wire_bytes, preview = await self.hass.async_add_executor_job(
            encode_for_panel_with_preview,
            canvas_rgb_png,
            spec.width,
            spec.height,
            spec.rotation,
            spec.locked,
            codec_id,
            geometry.crop_boxes[entry.entry_id],
        )
        return {"kind": "bin", "bytes": wire_bytes, "preview": preview}
