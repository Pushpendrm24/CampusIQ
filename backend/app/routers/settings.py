from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..schemas import AppearanceUpdate, GradeScaleUpdate, ProfileUpdate
from ..services.demo import demo_counts
from ..services.settings_service import (
    DEFAULT_GRADE_SCALE,
    all_settings,
    get_setting,
    set_setting,
    validate_grade_scale,
)
from ..security import SESSION_COOKIE, authenticated_session

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("")
def get_settings(request: Request) -> dict[str, Any]:
    db = next(get_db())
    try:
        values = all_settings(db)
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        if not is_admin:
            values.pop("last_backup_at", None)
            values["profile"] = {
                "name": "",
                "roll_number": "",
                "department": "",
                "program": "",
            }
        return {
            **values,
            "app": {
                "name": settings.app_name,
                "version": settings.app_version,
                "host": "127.0.0.1",
                "privacy": (
                    "Public access is read-only. Only the configured owner can modify records."
                ),
            },
            "demo": {
                "counts": demo_counts(db) if is_admin else {
                    "courses": 0,
                    "professors": 0,
                    "offerings": 0,
                }
            },
            "default_grade_scale": DEFAULT_GRADE_SCALE,
        }
    finally:
        db.close()


@router.put("/profile")
def update_profile(payload: ProfileUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        set_setting(db, "profile", payload.model_dump())
        return {"status": "saved", "profile": payload.model_dump()}
    finally:
        db.close()


@router.put("/appearance")
def update_appearance(payload: AppearanceUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        set_setting(db, "appearance", payload.model_dump())
        return {"status": "saved", "appearance": payload.model_dump()}
    finally:
        db.close()


@router.put("/grade-scale")
def update_grade_scale(payload: GradeScaleUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        try:
            clean = validate_grade_scale(payload.grade_scale)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        set_setting(db, "grade_scale", clean)
        if payload.classification_thresholds is not None:
            clean_thresholds = _validate_thresholds(payload.classification_thresholds)
            set_setting(db, "classification_thresholds", clean_thresholds)
        return {
            "status": "saved",
            "grade_scale": clean,
            "note": (
                "Existing imported AGP values are unchanged. Computed values use this mapping "
                "from now on."
            ),
        }
    finally:
        db.close()


@router.post("/grade-scale/reset")
def reset_grade_scale() -> dict[str, Any]:
    db = next(get_db())
    try:
        set_setting(db, "grade_scale", DEFAULT_GRADE_SCALE)
        return {
            "status": "reset",
            "grade_scale": DEFAULT_GRADE_SCALE,
            "note": "Verify the template mapping before using it for calculations.",
        }
    finally:
        db.close()


def _validate_thresholds(value: dict[str, Any]) -> dict[str, Any]:
    defaults = {
        "min_students": 10,
        "low_agp": 5.5,
        "top_share": 0.5,
        "b_share": 0.4,
        "low_fail_share": 0.5,
    }
    result = {**defaults, **value}
    try:
        result["min_students"] = int(result["min_students"])
        result["low_agp"] = float(result["low_agp"])
        for key in ("top_share", "b_share", "low_fail_share"):
            result[key] = float(result[key])
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Threshold values must be numeric.") from exc
    if not 1 <= result["min_students"] <= 10000:
        raise HTTPException(status_code=400, detail="Minimum students must be 1–10,000.")
    if not 0 <= result["low_agp"] <= 10:
        raise HTTPException(status_code=400, detail="Low-AGP threshold must be 0–10.")
    for key in ("top_share", "b_share", "low_fail_share"):
        if not 0 <= result[key] <= 1:
            raise HTTPException(status_code=400, detail=f"{key} must be between 0 and 1.")
    return result


@router.put("/thresholds")
def update_thresholds(values: dict[str, Any]) -> dict[str, Any]:
    db = next(get_db())
    try:
        clean = _validate_thresholds(values)
        set_setting(db, "classification_thresholds", clean)
        return {"status": "saved", "thresholds": clean}
    finally:
        db.close()


@router.get("/classification-rules")
def classification_rules() -> dict[str, Any]:
    db = next(get_db())
    try:
        thresholds = get_setting(db, "classification_thresholds")
        return {
            "version": get_setting(db, "classification_rules_version"),
            "thresholds": thresholds,
            "ordered_rules": [
                {
                    "code": "insufficient_data",
                    "label": "Insufficient data",
                    "rule": f"Fewer than {thresholds['min_students']} graded students or no grade distribution.",
                },
                {
                    "code": "low_average",
                    "label": "Low average grade",
                    "rule": f"AGP is below {thresholds['low_agp']}.",
                },
                {
                    "code": "top_heavy",
                    "label": "Top-heavy grading",
                    "rule": f"The A*/A group is at least {thresholds['top_share'] * 100:.0f}% of grades.",
                },
                {
                    "code": "b_dominated",
                    "label": "B-dominated grading",
                    "rule": f"The B+/B group is at least {thresholds['b_share'] * 100:.0f}% of grades.",
                },
                {
                    "code": "strict",
                    "label": "Strict grading",
                    "rule": (
                        f"C-or-lower/fail grades are at least {thresholds['low_fail_share'] * 100:.0f}% "
                        "of grades, or the failure rate is at least 20%."
                    ),
                },
                {
                    "code": "normal",
                    "label": "Normal distribution",
                    "rule": "No earlier rule applies; no single grade dominates above 45%.",
                },
            ],
            "note": (
                "Rules are applied in order. The first matching rule wins. Group membership is "
                "configured in the grade scale. These labels describe recorded distributions, "
                "not teaching quality."
            ),
        }
    finally:
        db.close()
