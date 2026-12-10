from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    AttendanceCourse,
    PlannedCourse,
    SemesterRecord,
    TimetableEntry,
)
from ..schemas import (
    AttendanceCreate,
    AttendanceUpdate,
    CalculationRequest,
    PlannedCourseCreate,
    PlannedCourseUpdate,
    SemesterRecordCreate,
    SemesterRecordUpdate,
    TimetableCreate,
    TimetableUpdate,
)
from ..services.analytics import term_sort_key
from ..services.settings_service import get_grade_scale, grade_points_map
from ..security import require_admin_request
from .common import iso

router = APIRouter(prefix="/api", tags=["student-tools"])

DAY_ORDER = {"Mon": 0, "Tue": 1, "Wed": 2, "Thu": 3, "Fri": 4, "Sat": 5, "Sun": 6}


# ---------------- planned courses ----------------


def _planned_json(row: PlannedCourse) -> dict[str, Any]:
    return {
        "id": row.id,
        "term": row.term,
        "course_code": row.course_code,
        "course_name": row.course_name,
        "credits": row.credits,
        "category": row.category,
        "notes": row.notes,
        "created_at": iso(row.created_at),
    }


@router.get("/planned-courses")
def planned_courses() -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        rows = db.query(PlannedCourse).order_by(PlannedCourse.term, PlannedCourse.course_code).all()
        terms: dict[str, dict[str, Any]] = {}
        for row in rows:
            term = terms.setdefault(row.term, {"term": row.term, "credits": 0.0, "courses": 0})
            term["credits"] += row.credits
            term["courses"] += 1
        return {
            "items": [_planned_json(row) for row in rows],
            "terms": [
                {**term, "credits": round(term["credits"], 2)}
                for term in sorted(terms.values(), key=lambda item: item["term"])
            ],
            "total_credits": round(sum(row.credits for row in rows), 2),
        }
    finally:
        db.close()


@router.post("/planned-courses", status_code=201)
def create_planned_course(payload: PlannedCourseCreate) -> dict[str, Any]:
    db = next(get_db())
    try:
        row = PlannedCourse(**payload.model_dump())
        db.add(row)
        db.commit()
        db.refresh(row)
        return _planned_json(row)
    finally:
        db.close()


@router.put("/planned-courses/{item_id}")
def update_planned_course(item_id: int, payload: PlannedCourseUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        row = db.get(PlannedCourse, item_id)
        if not row:
            raise HTTPException(status_code=404, detail="Planned course not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(row, key, value)
        db.commit()
        db.refresh(row)
        return _planned_json(row)
    finally:
        db.close()


@router.delete("/planned-courses/{item_id}")
def delete_planned_course(item_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        row = db.get(PlannedCourse, item_id)
        if not row:
            raise HTTPException(status_code=404, detail="Planned course not found.")
        db.delete(row)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------------- timetable ----------------


def _timetable_json(row: TimetableEntry) -> dict[str, Any]:
    return {
        "id": row.id,
        "day": row.day,
        "start_time": row.start_time,
        "end_time": row.end_time,
        "course_code": row.course_code,
        "course_name": row.course_name,
        "location": row.location,
        "kind": row.kind,
    }


@router.get("/timetable")
def timetable() -> list[dict[str, Any]]:
    db = next(get_db())
    try:
        rows = db.query(TimetableEntry).all()
        rows.sort(key=lambda row: (DAY_ORDER.get(row.day, 9), row.start_time))
        return [_timetable_json(row) for row in rows]
    finally:
        db.close()


@router.post("/timetable", status_code=201)
def create_timetable_entry(payload: TimetableCreate) -> dict[str, Any]:
    db = next(get_db())
    try:
        row = TimetableEntry(**payload.model_dump())
        db.add(row)
        db.commit()
        db.refresh(row)
        return _timetable_json(row)
    finally:
        db.close()


@router.put("/timetable/{entry_id}")
def update_timetable_entry(entry_id: int, payload: TimetableUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        row = db.get(TimetableEntry, entry_id)
        if not row:
            raise HTTPException(status_code=404, detail="Timetable entry not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(row, key, value)
        db.commit()
        db.refresh(row)
        return _timetable_json(row)
    finally:
        db.close()


@router.delete("/timetable/{entry_id}")
def delete_timetable_entry(entry_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        row = db.get(TimetableEntry, entry_id)
        if not row:
            raise HTTPException(status_code=404, detail="Timetable entry not found.")
        db.delete(row)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------------- attendance ----------------


def _attendance_json(row: AttendanceCourse) -> dict[str, Any]:
    percentage = round((row.attended / row.held) * 100, 2) if row.held else None
    target = row.target_percentage
    safe_bunks = None
    needed = None
    if row.held and target > 0:
        allowed_total = math.floor((row.attended * 100) / target)
        safe_bunks = max(0, allowed_total - row.held)
        if percentage is not None and percentage < target and target < 100:
            # Future classes must be attended: (attended + x) / (held + x) >= target.
            shortfall = (target / 100) * row.held - row.attended
            needed = max(0, math.ceil(shortfall / (1 - target / 100)))
    return {
        "id": row.id,
        "course_code": row.course_code,
        "course_name": row.course_name,
        "held": row.held,
        "attended": row.attended,
        "target_percentage": target,
        "percentage": percentage,
        "safe_bunks": safe_bunks,
        "classes_needed": needed,
        "below_target": percentage is not None and percentage < target,
    }


@router.get("/attendance")
def attendance() -> dict[str, Any]:
    db = next(get_db())
    try:
        rows = db.query(AttendanceCourse).order_by(AttendanceCourse.course_code).all()
        items = [_attendance_json(row) for row in rows]
        total_held = sum(row.held for row in rows)
        total_attended = sum(row.attended for row in rows)
        return {
            "items": items,
            "summary": {
                "courses": len(rows),
                "total_held": total_held,
                "total_attended": total_attended,
                "overall_percentage": (
                    round((total_attended / total_held) * 100, 2) if total_held else None
                ),
                "below_target": sum(1 for item in items if item["below_target"]),
            },
        }
    finally:
        db.close()


@router.post("/attendance", status_code=201)
def create_attendance(payload: AttendanceCreate) -> dict[str, Any]:
    db = next(get_db())
    try:
        if payload.attended > payload.held:
            raise HTTPException(
                status_code=400, detail="Classes attended cannot exceed classes held."
            )
        row = AttendanceCourse(**payload.model_dump())
        db.add(row)
        db.commit()
        db.refresh(row)
        return _attendance_json(row)
    finally:
        db.close()


@router.put("/attendance/{course_id}")
def update_attendance(course_id: int, payload: AttendanceUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        row = db.get(AttendanceCourse, course_id)
        if not row:
            raise HTTPException(status_code=404, detail="Attendance record not found.")
        changes = payload.model_dump(exclude_unset=True)
        held = changes.get("held", row.held)
        attended = changes.get("attended", row.attended)
        if attended > held:
            raise HTTPException(
                status_code=400, detail="Classes attended cannot exceed classes held."
            )
        for key, value in changes.items():
            setattr(row, key, value)
        db.commit()
        db.refresh(row)
        return _attendance_json(row)
    finally:
        db.close()


@router.delete("/attendance/{course_id}")
def delete_attendance(course_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        row = db.get(AttendanceCourse, course_id)
        if not row:
            raise HTTPException(status_code=404, detail="Attendance record not found.")
        db.delete(row)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------------- semester records ----------------


def _semester_computation(db: Session, records: list[SemesterRecord]) -> dict[str, Any]:
    points_map = grade_points_map(db)
    enriched = []
    unknown_grades: set[str] = set()
    by_term: dict[tuple[str, str], list[dict[str, Any]]] = {}
    total_credits = 0.0
    total_points = 0.0
    for record in records:
        point = points_map.get(record.grade)
        if point is None:
            unknown_grades.add(record.grade)
        quality = round(record.credits * point, 3) if point is not None else None
        row = {
            "id": record.id,
            "academic_year": record.academic_year,
            "semester": record.semester,
            "course_code": record.course_code,
            "course_name": record.course_name,
            "credits": record.credits,
            "grade": record.grade,
            "grade_point": point,
            "quality_points": quality,
            "include_in_cpi": record.include_in_cpi,
        }
        enriched.append(row)
        if record.include_in_cpi and point is not None:
            total_credits += record.credits
            total_points += quality or 0
            by_term.setdefault((record.academic_year, record.semester), []).append(row)
    terms = []
    for (year, semester), rows in sorted(
        by_term.items(), key=lambda item: term_sort_key(item[0][0], item[0][1])
    ):
        credits = sum(row["credits"] for row in rows)
        points = sum(row["quality_points"] or 0 for row in rows)
        terms.append(
            {
                "academic_year": year,
                "semester": semester,
                "term": f"{year} · {semester}",
                "courses": len(rows),
                "credits": round(credits, 2),
                "spi": round(points / credits, 3) if credits else None,
                "quality_points": round(points, 3),
            }
        )
    enriched.sort(key=lambda row: term_sort_key(row["academic_year"], row["semester"]))
    return {
        "items": enriched,
        "terms": terms,
        "summary": {
            "cpi": round(total_points / total_credits, 3) if total_credits else None,
            "total_credits": round(total_credits, 2),
            "total_quality_points": round(total_points, 3),
            "courses": len(records),
            "unknown_grades": sorted(unknown_grades),
            "method": "Credit-weighted CPI using the active configurable grade scale.",
        },
    }


@router.get("/semester-records")
def semester_records() -> dict[str, Any]:
    db = next(get_db())
    try:
        records = db.query(SemesterRecord).all()
        return _semester_computation(db, records)
    finally:
        db.close()


@router.post("/semester-records", status_code=201)
def create_semester_record(payload: SemesterRecordCreate) -> dict[str, Any]:
    db = next(get_db())
    try:
        record = SemesterRecord(**payload.model_dump())
        db.add(record)
        db.commit()
        db.refresh(record)
        return {"id": record.id, "status": "created"}
    finally:
        db.close()


@router.put("/semester-records/{record_id}")
def update_semester_record(record_id: int, payload: SemesterRecordUpdate) -> dict[str, Any]:
    db = next(get_db())
    try:
        record = db.get(SemesterRecord, record_id)
        if not record:
            raise HTTPException(status_code=404, detail="Semester record not found.")
        for key, value in payload.model_dump(exclude_unset=True).items():
            setattr(record, key, value)
        db.commit()
        return {"id": record.id, "status": "updated"}
    finally:
        db.close()


@router.delete("/semester-records/{record_id}")
def delete_semester_record(record_id: int) -> dict[str, str]:
    db = next(get_db())
    try:
        record = db.get(SemesterRecord, record_id)
        if not record:
            raise HTTPException(status_code=404, detail="Semester record not found.")
        db.delete(record)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()


# ---------------- academic calculator ----------------


@router.get("/academic/scale")
def scale() -> dict[str, Any]:
    db = next(get_db())
    try:
        grade_scale = get_grade_scale(db)
        return {
            "grade_scale": grade_scale,
            "disclaimer": (
                "This mapping is fully configurable. It is an editable template, not a "
                "verified IITK conversion. Confirm official grade points before relying on results."
            ),
        }
    finally:
        db.close()


@router.post("/academic/calculate")
def calculate(payload: CalculationRequest, request: Request) -> dict[str, Any]:
    if payload.save:
        require_admin_request(request)
    db = next(get_db())
    try:
        points_map = grade_points_map(db)
        entries = []
        errors: list[str] = []
        for index, entry in enumerate(payload.entries, start=1):
            name = str(entry.get("name") or f"Course {index}").strip()
            try:
                credits = float(entry.get("credits"))
            except (TypeError, ValueError):
                errors.append(f"Row {index}: credits must be numeric.")
                continue
            if credits <= 0:
                errors.append(f"Row {index}: credits must be greater than zero.")
                continue
            grade = str(entry.get("grade") or "").strip()
            point = points_map.get(grade)
            if point is None:
                errors.append(f"Row {index}: grade '{grade}' is not in the active grade scale.")
                continue
            quality = round(credits * point, 3)
            entries.append(
                {
                    "name": name,
                    "credits": credits,
                    "grade": grade,
                    "grade_point": point,
                    "quality_points": quality,
                }
            )
        if errors:
            raise HTTPException(status_code=400, detail={"message": "Fix invalid entries.", "errors": errors})
        if not entries:
            raise HTTPException(status_code=400, detail="Add at least one valid course entry.")
        credits_total = sum(entry["credits"] for entry in entries)
        quality_total = sum(entry["quality_points"] for entry in entries)
        semester_result = quality_total / credits_total if credits_total else None
        result = semester_result
        steps = [
            f"{entry['name']}: {entry['credits']:g} credits × {entry['grade_point']:g} "
            f"({entry['grade']}) = {entry['quality_points']:g} quality points"
            for entry in entries
        ]
        steps.append(
            f"Semester total: {quality_total:g} quality points ÷ {credits_total:g} credits "
            f"= {semester_result:.3f}" if semester_result is not None else "No credits."
        )
        formula = "Σ(credits × grade point) ÷ Σ(credits)"
        previous_credits = payload.previous_credits or 0
        if payload.kind in {"cpi", "weighted"} and payload.previous_cpi is not None and previous_credits:
            prior_points = previous_credits * payload.previous_cpi
            result = (prior_points + quality_total) / (previous_credits + credits_total)
            steps.append(
                f"Prior record: {previous_credits:g} credits × {payload.previous_cpi:g} CPI "
                f"= {prior_points:g} quality points"
            )
            steps.append(
                f"Cumulative: ({prior_points:g} + {quality_total:g}) ÷ "
                f"({previous_credits:g} + {credits_total:g}) = {result:.3f}"
            )
            formula = (
                "Σ(previous credits × previous CPI + current quality points) ÷ "
                "Σ(previous credits + current credits)"
            )
        result = round(result, 3) if result is not None else None
        response = {
            "kind": payload.kind,
            "entries": entries,
            "semester_spi": round(semester_result, 3) if semester_result is not None else None,
            "result": result,
            "credits": round(credits_total, 2),
            "quality_points": round(quality_total, 3),
            "previous_credits": previous_credits,
            "previous_cpi": payload.previous_cpi,
            "formula": formula,
            "steps": steps,
            "grade_scale_used": points_map,
            "saved_id": None,
        }
        if payload.save:
            from ..models import SavedCalculation

            title = payload.title or f"{payload.kind.upper()} calculation"
            saved = SavedCalculation(
                kind=payload.kind,
                title=title,
                inputs={
                    "entries": payload.entries,
                    "previous_credits": payload.previous_credits,
                    "previous_cpi": payload.previous_cpi,
                },
                result=response,
            )
            db.add(saved)
            db.commit()
            db.refresh(saved)
            response["saved_id"] = saved.id
        return response
    finally:
        db.close()


@router.get("/academic/calculations")
def saved_calculations() -> list[dict[str, Any]]:
    from ..models import SavedCalculation

    db = next(get_db())
    try:
        rows = (
            db.query(SavedCalculation)
            .order_by(SavedCalculation.updated_at.desc())
            .limit(50)
            .all()
        )
        return [
            {
                "id": row.id,
                "kind": row.kind,
                "title": row.title,
                "inputs": row.inputs,
                "result": row.result,
                "created_at": iso(row.created_at),
            }
            for row in rows
        ]
    finally:
        db.close()


@router.delete("/academic/calculations/{calc_id}")
def delete_calculation(calc_id: int) -> dict[str, str]:
    from ..models import SavedCalculation

    db = next(get_db())
    try:
        row = db.get(SavedCalculation, calc_id)
        if not row:
            raise HTTPException(status_code=404, detail="Saved calculation not found.")
        db.delete(row)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
