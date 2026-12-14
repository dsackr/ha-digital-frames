"""Official Fraimic scheduled-wake planning.

Firmware that answers ``GET /api/wake-schedule`` stores one schedule: up to
four clock times, or one interval, plus a single weekday set that applies
to every time. Home Assistant schedules are richer than that (hourly mixed
with a daily time, two weekly schedules on different days, one-shots).
This module decides the one POST body that is faithful, or refuses to
invent one.

The coordinator owns the HTTP. Nothing here talks to a frame.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

# Minutes that divide a 24-hour day. Confirmed against 0.2.29 and 0.2.31:
# 100, 30, and 1500 are rejected; 60, 90, and 1440 are stored.
LEGAL_INTERVALS = frozenset({60, 90, 120, 180, 240, 360, 480, 720, 1440})
MAX_CLOCK_TIMES = 4
# Python weekday, Monday = 0, matching ScheduleManager.
WEEKDAY_NAMES = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
ALL_WEEKDAYS = tuple(WEEKDAY_NAMES)

# Hourly Home Assistant schedules fire on the clock hour. The firmware
# interval is anchored so that it divides the local day, which lines an
# interval of 60 up with those hours.
HOURLY_INTERVAL_MINUTES = 60

NOTE_NOT_PROGRAMMED = (
    "One-time and monthly schedules run only when the frame is already awake. "
    "They are not written to the frame."
)
CONFLICT_MIXED = (
    "Hourly and clock-time schedules cannot share one Fraimic wake schedule. "
    "Nothing was written to the frame."
)
CONFLICT_WEEKDAYS = (
    "Fraimic applies one weekday set to every wake time. These schedules use "
    "different days, so nothing was written to the frame."
)
CONFLICT_TOO_MANY = (
    "Fraimic stores at most four clock times. These schedules need more than "
    "that, so nothing was written to the frame."
)


class FrameChargingError(Exception):
    """POST /api/sleep returned 409 charging_cable_connected.

    The guide's name says "cable", but on 0.2.29 and 0.2.31 the 409 means
    the battery is charging right now. A plugged-in frame that is not
    charging can still sleep.
    """


@dataclass(frozen=True)
class WakeContribution:
    """One Home Assistant schedule's claim on a single frame."""

    times: tuple[str, ...] = ()
    weekdays: tuple[str, ...] = ALL_WEEKDAYS
    interval_minutes: int | None = None


@dataclass(frozen=True)
class WakePlan:
    """What the coordinator should POST.

    ``body`` is set only for ``push`` and ``disable``. ``conflict`` is set
    only when writing any schedule would be wrong. ``note`` is extra
    context that does not block a push (one-shots ignored, for example).
    ``empty`` means this frame has no recurring Home Assistant schedule.
    The caller decides whether that should disable a schedule it previously
    wrote. This module does not.
    """

    action: str
    body: dict[str, Any] | None = None
    conflict: str | None = None
    note: str | None = None


def _hhmm(value: Any) -> str | None:
    if not isinstance(value, str) or value.count(":") != 1:
        return None
    hour_s, minute_s = value.split(":")
    if not (hour_s.isdigit() and minute_s.isdigit()):
        return None
    hour, minute = int(hour_s), int(minute_s)
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    return f"{hour:02d}:{minute:02d}"


def _weekdays_from_days(days: Any) -> tuple[str, ...] | None:
    if not isinstance(days, list) or not days:
        return None
    names: list[str] = []
    for day in days:
        if not isinstance(day, int) or not 0 <= day <= 6:
            return None
        name = WEEKDAY_NAMES[day]
        if name not in names:
            names.append(name)
    return tuple(name for name in WEEKDAY_NAMES if name in names)


def contributions_for_entry(
    schedules: list[dict[str, Any]],
    entry_id: str,
    scene_frames: dict[str, set[str]],
) -> tuple[list[WakeContribution], str | None]:
    """Recurring claims this entry should wake for, plus a note for the rest.

    ``scene_frames`` maps a scene id to the entry ids that scene paints.
    Disabled, completed, and broken schedules are ignored. One-time and
    monthly schedules are not claims; they produce the shared note when
    one of them targets this frame.
    """
    claims: list[WakeContribution] = []
    ignored_unprogrammable = False
    for schedule in schedules:
        if not schedule.get("enabled", True):
            continue
        if schedule.get("status") in ("completed", "target_missing"):
            continue
        if not _targets_entry(schedule, entry_id, scene_frames):
            continue
        trigger = schedule.get("trigger") or {}
        if trigger.get("type") == "once" or trigger.get("freq") == "monthly":
            ignored_unprogrammable = True
            continue
        claim = _contribution(trigger)
        if claim is not None:
            claims.append(claim)
    note = NOTE_NOT_PROGRAMMED if ignored_unprogrammable else None
    return claims, note


def _targets_entry(
    schedule: dict[str, Any],
    entry_id: str,
    scene_frames: dict[str, set[str]],
) -> bool:
    action = schedule.get("action") or {}
    kind = action.get("type")
    if kind in ("image", "skill"):
        return action.get("entry_id") == entry_id
    if kind == "scene":
        return entry_id in scene_frames.get(action.get("scene_id") or "", set())
    return False


def _contribution(trigger: dict[str, Any]) -> WakeContribution | None:
    if trigger.get("type") != "recurring":
        return None
    freq = trigger.get("freq")
    if freq == "hourly":
        return WakeContribution(interval_minutes=HOURLY_INTERVAL_MINUTES)
    clock = _hhmm(trigger.get("time"))
    if clock is None:
        return None
    if freq == "daily":
        return WakeContribution(times=(clock,))
    if freq == "weekly":
        days = _weekdays_from_days(trigger.get("days"))
        if days is None:
            return None
        return WakeContribution(times=(clock,), weekdays=days)
    return None


def plan_wake_schedule(
    claims: list[WakeContribution],
    *,
    note: str | None = None,
) -> WakePlan:
    """Merge claims into one firmware body, or a conflict."""
    if not claims:
        return WakePlan(action="empty", note=note)

    intervals = {c.interval_minutes for c in claims if c.interval_minutes is not None}
    clock_claims = [c for c in claims if c.times]
    if intervals and clock_claims:
        return WakePlan(action="conflict", conflict=CONFLICT_MIXED, note=note)
    if intervals:
        # Several hourly schedules are still one wake an hour.
        minutes = HOURLY_INTERVAL_MINUTES
        if minutes not in LEGAL_INTERVALS:
            return WakePlan(action="conflict", conflict=CONFLICT_MIXED, note=note)
        return WakePlan(
            action="push",
            body={
                "enabled": True,
                "interval_minutes": minutes,
                "weekdays": list(ALL_WEEKDAYS),
            },
            note=note,
        )

    weekday_sets = {c.weekdays for c in clock_claims}
    if len(weekday_sets) > 1:
        return WakePlan(action="conflict", conflict=CONFLICT_WEEKDAYS, note=note)
    times = tuple(sorted({t for c in clock_claims for t in c.times}))
    if len(times) > MAX_CLOCK_TIMES:
        return WakePlan(action="conflict", conflict=CONFLICT_TOO_MANY, note=note)
    if not times:
        return WakePlan(action="empty", note=note)
    weekdays = clock_claims[0].weekdays
    return WakePlan(
        action="push",
        body={
            "enabled": True,
            "times": list(times),
            "weekdays": list(weekdays),
        },
        note=note,
    )


def schedule_matches(current: dict[str, Any] | None, body: dict[str, Any]) -> bool:
    """True when a POST of ``body`` would not change the stored schedule.

    Omitted fields on the firmware are kept, so a match has to look at the
    fields we would send and at the mode we would replace. Weekdays are
    compared in order because a partial update keeps the previous list.
    """
    if not isinstance(current, dict):
        return False
    if bool(current.get("enabled")) != bool(body.get("enabled")):
        return False
    if "weekdays" in body and set(current.get("weekdays") or []) != set(body["weekdays"]):
        return False
    if "times" in body:
        if sorted(current.get("times") or []) != sorted(body["times"]):
            return False
        if current.get("interval_minutes") not in (None,):
            return False
    if "interval_minutes" in body:
        if current.get("interval_minutes") != body["interval_minutes"]:
            return False
        if current.get("times"):
            return False
    if body.get("enabled") is False and "times" not in body and "interval_minutes" not in body:
        return not bool(current.get("enabled"))
    return True


def frame_should_sleep_after_upload(
    info: dict[str, Any] | None,
    *,
    keep_awake_actual: bool | None = None,
) -> bool:
    """Whether HA should POST /api/sleep at the end of a wake window.

    Charging frames stay awake (and refuse sleep with 409). A frame whose
    own keep-awake is on also stays up: that switch belongs to the frame,
    not to this schedule.
    """
    if keep_awake_actual:
        return False
    if not info:
        return True
    battery = info.get("battery") or {}
    if battery.get("charging") is True:
        return False
    settings = info.get("settings") or {}
    if settings.get("keep_awake") is True:
        return False
    return True


def battery_telemetry_attributes(data: dict[str, Any] | None) -> dict[str, Any]:
    """Battery and LED fields the firmware actually sent.

    0.2.31 adds voltage, cable, sleep delta, charged-while-asleep, and LED
    state. 0.2.29 does not. Missing keys stay missing so older frames don't
    grow empty attributes.
    """
    if not data:
        return {}
    extra: dict[str, Any] = {}
    battery = data.get("battery")
    if isinstance(battery, dict):
        for key in (
            "voltage_mv",
            "cable_connected",
            "sleep_delta_mv",
            "charged_while_asleep",
        ):
            if key in battery:
                extra[key] = battery[key]
    for key in ("led_state", "led_state_id"):
        if key in data:
            extra[key] = data[key]
    return extra


def next_wake_iso(document: dict[str, Any] | None) -> str | None:
    """The frame's next programmed wake, or None when the schedule is off."""
    if not isinstance(document, dict) or not document.get("enabled"):
        return None
    wakes = document.get("next_wakes") or []
    if not wakes or not isinstance(wakes[0], str):
        return None
    return wakes[0]
