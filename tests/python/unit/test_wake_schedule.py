"""Official Fraimic wake-schedule planning (KPF 4d).

The firmware stores one schedule. These tests pin which Home Assistant
schedules can be written honestly, and which must be refused.
"""

from __future__ import annotations

from custom_components.digital_frames.wake_schedule import (
    ALL_WEEKDAYS,
    CONFLICT_MIXED,
    CONFLICT_TOO_MANY,
    CONFLICT_WEEKDAYS,
    NOTE_NOT_PROGRAMMED,
    WakeContribution,
    battery_telemetry_attributes,
    contributions_for_entry,
    frame_should_sleep_after_upload,
    plan_wake_schedule,
    schedule_matches,
)


def _image(entry_id: str, *, freq: str, time: str | None = None, days=None, enabled=True, status="pending"):
    trigger: dict = {"type": "recurring", "freq": freq}
    if time is not None:
        trigger["time"] = time
    if days is not None:
        trigger["days"] = days
    return {
        "enabled": enabled,
        "status": status,
        "action": {"type": "image", "entry_id": entry_id, "image_id": "img"},
        "trigger": trigger,
    }


def test_daily_times_merge_and_normalize():
    claims, note = contributions_for_entry(
        [
            _image("frame", freq="daily", time="8:05"),
            _image("frame", freq="daily", time="18:00"),
            _image("other", freq="daily", time="09:00"),
        ],
        "frame",
        {},
    )
    plan = plan_wake_schedule(claims, note=note)
    assert plan.action == "push"
    assert plan.conflict is None
    assert plan.body == {
        "enabled": True,
        "times": ["08:05", "18:00"],
        "weekdays": list(ALL_WEEKDAYS),
    }


def test_weekly_same_days_merge_and_different_days_conflict():
    same, _ = contributions_for_entry(
        [
            _image("frame", freq="weekly", time="08:00", days=[0, 2]),
            _image("frame", freq="weekly", time="20:00", days=[2, 0]),
        ],
        "frame",
        {},
    )
    plan = plan_wake_schedule(same)
    assert plan.action == "push"
    assert plan.body["times"] == ["08:00", "20:00"]
    assert plan.body["weekdays"] == ["mon", "wed"]

    mixed, _ = contributions_for_entry(
        [
            _image("frame", freq="weekly", time="08:00", days=[0]),
            _image("frame", freq="weekly", time="08:00", days=[4]),
        ],
        "frame",
        {},
    )
    refused = plan_wake_schedule(mixed)
    assert refused.action == "conflict"
    assert refused.body is None
    assert refused.conflict == CONFLICT_WEEKDAYS


def test_hourly_alone_is_interval_60_and_mixed_with_daily_is_refused():
    hourly, _ = contributions_for_entry(
        [_image("frame", freq="hourly"), _image("frame", freq="hourly")],
        "frame",
        {},
    )
    plan = plan_wake_schedule(hourly)
    assert plan.body == {
        "enabled": True,
        "interval_minutes": 60,
        "weekdays": list(ALL_WEEKDAYS),
    }

    mixed, _ = contributions_for_entry(
        [_image("frame", freq="hourly"), _image("frame", freq="daily", time="08:00")],
        "frame",
        {},
    )
    refused = plan_wake_schedule(mixed)
    assert refused.action == "conflict"
    assert refused.conflict == CONFLICT_MIXED


def test_five_clock_times_are_refused():
    schedules = [
        _image("frame", freq="daily", time=f"{hour:02d}:00") for hour in range(5, 10)
    ]
    claims, _ = contributions_for_entry(schedules, "frame", {})
    plan = plan_wake_schedule(claims)
    assert plan.action == "conflict"
    assert plan.conflict == CONFLICT_TOO_MANY


def test_once_and_monthly_are_notes_not_a_frame_schedule():
    schedules = [
        {
            "enabled": True,
            "status": "pending",
            "action": {"type": "image", "entry_id": "frame", "image_id": "img"},
            "trigger": {"type": "once", "at": "2026-11-09T08:00:00"},
        },
        _image("frame", freq="monthly", time="08:00"),
        _image("frame", freq="daily", time="09:00", enabled=False),
    ]
    # monthly trigger from the helper includes time; freq monthly is ignored
    # by contributions even if the dict is a bit loose.
    schedules[1]["trigger"] = {"type": "recurring", "freq": "monthly", "time": "08:00", "day_of_month": 1}
    claims, note = contributions_for_entry(schedules, "frame", {})
    plan = plan_wake_schedule(claims, note=note)
    assert plan.action == "empty"
    assert plan.body is None
    assert note == NOTE_NOT_PROGRAMMED


def test_scene_schedule_counts_for_every_mapped_frame():
    scene = {
        "enabled": True,
        "status": "pending",
        "action": {"type": "scene", "scene_id": "morning"},
        "trigger": {"type": "recurring", "freq": "daily", "time": "07:30"},
    }
    claims, _ = contributions_for_entry([scene], "frame-b", {"morning": {"frame-a", "frame-b"}})
    plan = plan_wake_schedule(claims)
    assert plan.body["times"] == ["07:30"]
    missed, _ = contributions_for_entry([scene], "frame-c", {"morning": {"frame-a"}})
    assert plan_wake_schedule(missed).action == "empty"


def test_duplicate_clock_times_are_stored_once():
    claims = [
        WakeContribution(times=("08:00",)),
        WakeContribution(times=("08:00",)),
    ]
    plan = plan_wake_schedule(claims)
    assert plan.body["times"] == ["08:00"]


def test_schedule_matches_ignores_order_and_treats_disable_as_enabled_flag():
    current = {
        "enabled": True,
        "times": ["18:00", "08:00"],
        "interval_minutes": None,
        "weekdays": ["sun", "mon"],
    }
    assert schedule_matches(
        current,
        {"enabled": True, "times": ["08:00", "18:00"], "weekdays": ["mon", "sun"]},
    )
    assert not schedule_matches(current, {"enabled": False})
    assert schedule_matches(
        {"enabled": False, "times": ["08:00"], "interval_minutes": None, "weekdays": list(ALL_WEEKDAYS)},
        {"enabled": False},
    )


def test_sleep_after_upload_respects_charging_and_keep_awake():
    assert frame_should_sleep_after_upload({"battery": {"charging": False}, "settings": {"keep_awake": False}})
    assert not frame_should_sleep_after_upload({"battery": {"charging": True}})
    assert not frame_should_sleep_after_upload({"settings": {"keep_awake": True}})
    assert not frame_should_sleep_after_upload({}, keep_awake_actual=True)
    assert frame_should_sleep_after_upload(None)


def test_battery_attributes_keep_only_fields_the_firmware_sent():
    assert battery_telemetry_attributes(
        {"battery": {"percent": 80, "charging": True}}
    ) == {}
    assert battery_telemetry_attributes(
        {
            "battery": {
                "percent": 76,
                "voltage_mv": 8142,
                "cable_connected": True,
                "sleep_delta_mv": None,
                "charged_while_asleep": False,
            },
            "led_state": "awake_idle",
            "led_state_id": 17,
        }
    ) == {
        "voltage_mv": 8142,
        "cable_connected": True,
        "sleep_delta_mv": None,
        "charged_while_asleep": False,
        "led_state": "awake_idle",
        "led_state_id": 17,
    }
