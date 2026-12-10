from __future__ import annotations

import copy
from typing import Any

from sqlalchemy.orm import Session

from ..models import UserSetting

# This is an editable template, not a claim about official IITK policy.
# The user is explicitly required to verify the mapping before relying on it.
DEFAULT_GRADE_SCALE: list[dict[str, Any]] = [
    {"label": "A*", "points": 10.0, "group": "top"},
    {"label": "A", "points": 10.0, "group": "top"},
    {"label": "B+", "points": 9.0, "group": "b_range"},
    {"label": "B", "points": 8.0, "group": "b_range"},
    {"label": "C+", "points": 7.0, "group": "low"},
    {"label": "C", "points": 6.0, "group": "low"},
    {"label": "D+", "points": 5.0, "group": "low"},
    {"label": "D", "points": 4.0, "group": "low"},
    {"label": "F", "points": 0.0, "group": "fail"},
]

DEFAULT_SETTINGS: dict[str, Any] = {
    "profile": {"name": "", "roll_number": "", "department": "", "program": "IIT Kanpur"},
    "appearance": {"theme": "system", "sidebar_mode": "expanded", "reduce_motion": False},
    "grade_scale": DEFAULT_GRADE_SCALE,
    "grade_scale_disclaimer": (
        "Editable template only. Verify grade points against the official IITK academic "
        "policy before using them for CPI/SPI calculations."
    ),
    "classification_thresholds": {
        "min_students": 10,
        "low_agp": 5.5,
        "top_share": 0.5,
        "b_share": 0.4,
        "low_fail_share": 0.5,
    },
    "classification_rules_version": "1.0",
    "default_data_mode": "real",
    "last_backup_at": None,
}

READ_ONLY_SETTING_KEYS = {"last_backup_at", "classification_rules_version"}


def _merge_defaults(key: str, value: Any) -> Any:
    default = DEFAULT_SETTINGS[key]
    if isinstance(default, dict) and isinstance(value, dict):
        merged = copy.deepcopy(default)
        merged.update(value)
        return merged
    return value


def get_setting(db: Session, key: str, default: Any = None) -> Any:
    row = db.get(UserSetting, key)
    if row is None:
        return copy.deepcopy(DEFAULT_SETTINGS.get(key, default))
    return _merge_defaults(key, row.value)


def set_setting(db: Session, key: str, value: Any) -> Any:
    row = db.get(UserSetting, key)
    if row is None:
        row = UserSetting(key=key, value=value)
        db.add(row)
    else:
        row.value = value
    db.commit()
    return value


def all_settings(db: Session) -> dict[str, Any]:
    result = copy.deepcopy(DEFAULT_SETTINGS)
    for row in db.query(UserSetting).all():
        if row.key in DEFAULT_SETTINGS:
            result[row.key] = _merge_defaults(row.key, row.value)
        else:
            result[row.key] = row.value
    return result


def get_grade_scale(db: Session) -> list[dict[str, Any]]:
    scale = get_setting(db, "grade_scale", DEFAULT_GRADE_SCALE)
    return scale if isinstance(scale, list) else copy.deepcopy(DEFAULT_GRADE_SCALE)


def grade_points_map(db: Session) -> dict[str, float]:
    result: dict[str, float] = {}
    for item in get_grade_scale(db):
        try:
            result[str(item["label"])] = float(item["points"])
        except (KeyError, TypeError, ValueError):
            continue
    return result


def grade_group_map(db: Session) -> dict[str, str]:
    result: dict[str, str] = {}
    for item in get_grade_scale(db):
        label = str(item.get("label", ""))
        group = str(item.get("group", "low"))
        if label:
            result[label] = group if group in {"top", "b_range", "low", "fail"} else "low"
    return result


def validate_grade_scale(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not value:
        raise ValueError("Grade scale must be a non-empty list.")
    if len(value) > 20:
        raise ValueError("A grade scale can contain at most 20 grades.")
    seen: set[str] = set()
    clean: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            raise ValueError("Each grade must be an object.")
        label = str(item.get("label", "")).strip()
        if not label:
            raise ValueError("Every grade needs a label.")
        if label in seen:
            raise ValueError(f"Duplicate grade label: {label}")
        seen.add(label)
        try:
            points = float(item.get("points"))
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Grade {label} needs a numeric point value.") from exc
        if not 0 <= points <= 100:
            raise ValueError(f"Grade {label} points must be between 0 and 100.")
        group = str(item.get("group", "low"))
        if group not in {"top", "b_range", "low", "fail"}:
            raise ValueError(f"Grade {label} has an invalid group.")
        clean.append({"label": label, "points": points, "group": group})
    if not any(g["group"] == "fail" for g in clean):
        raise ValueError("At least one grade must be marked as a failing grade.")
    return clean
