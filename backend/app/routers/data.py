from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
from typing import Any

import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Course, CourseOffering, OfferingInstructor, Professor
from ..services.analytics import (
    compute_offering_metrics,
    course_analytics,
    professor_analytics,
)
from ..services.demo import clear_demo, demo_counts, seed_demo
from ..services.settings_service import get_grade_scale
from .common import iso, mode_is_demo, professor_history_rows

router = APIRouter(prefix="/api/data", tags=["data"])

EXPORT_KINDS = {"offerings", "courses", "professors"}


def _safe_cell(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
        return f"'{value}"
    return value


@router.get("/audit")
def data_audit(mode: str = Query("real", pattern="^(real|demo)$")) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        offerings = db.query(CourseOffering).filter(CourseOffering.is_demo == is_demo).all()
        issues: list[dict[str, Any]] = []
        severe = 0
        warning = 0
        for offering in offerings:
            metrics = compute_offering_metrics(db, offering)
            label = f"{offering.course.code} · {offering.academic_year} · {offering.semester}"
            for item in metrics["warnings"]:
                severity = "warning"
                if item.startswith("Grade counts total") or "differs from" in item:
                    severity = "error" if item.startswith("Grade counts total") else "warning"
                if severity == "error":
                    severe += 1
                else:
                    warning += 1
                issues.append(
                    {
                        "severity": severity,
                        "type": "offering_validation",
                        "record": label,
                        "offering_id": offering.id,
                        "message": item,
                    }
                )
            if not offering.instructors:
                warning += 1
                issues.append(
                    {
                        "severity": "warning",
                        "type": "missing_instructor",
                        "record": label,
                        "offering_id": offering.id,
                        "message": "No instructor linked to this offering.",
                    }
                )
            if offering.agp is not None and not 0 <= offering.agp <= 10:
                severe += 1
                issues.append(
                    {
                        "severity": "error",
                        "type": "agp_range",
                        "record": label,
                        "offering_id": offering.id,
                        "message": f"AGP {offering.agp} is outside the 0–10 range.",
                    }
                )
            if offering.course.is_demo != offering.is_demo:
                severe += 1
                issues.append(
                    {
                        "severity": "error",
                        "type": "dataset_mismatch",
                        "record": label,
                        "offering_id": offering.id,
                        "message": "Offering and course belong to different datasets.",
                    }
                )
            for link in offering.instructors:
                if link.professor.is_demo != offering.is_demo:
                    severe += 1
                    issues.append(
                        {
                            "severity": "error",
                            "type": "dataset_mismatch",
                            "record": label,
                            "offering_id": offering.id,
                            "message": (
                                f"Instructor {link.professor.name} belongs to a different dataset."
                            ),
                        }
                    )
        courses_without_offerings = []
        for course in db.query(Course).filter(Course.is_demo == is_demo).all():
            if not db.query(CourseOffering).filter(CourseOffering.course_id == course.id).first():
                courses_without_offerings.append(course.code)
                warning += 1
                issues.append(
                    {
                        "severity": "info",
                        "type": "course_without_offerings",
                        "record": course.code,
                        "course_id": course.id,
                        "message": "Course exists but has no offerings.",
                    }
                )
        return {
            "mode": mode,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "summary": {
                "offerings_checked": len(offerings),
                "severe_issues": severe,
                "warnings": warning,
                "issues_total": len(issues),
                "courses_without_offerings": len(courses_without_offerings),
            },
            "issues": issues[:300],
            "issues_truncated": len(issues) > 300,
            "checks": [
                "Grade-count totals reconcile with students graded.",
                "Reported AGP is compared with AGP computed from grade counts.",
                "AGP falls within 0–10.",
                "Every offering has an instructor where recorded.",
                "Offerings and instructors belong to the same dataset.",
                "Percentages are always derived from counts and never stored independently.",
            ],
        }
    finally:
        db.close()


@router.post("/demo/load")
def load_demo(reset: bool = False) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        if reset:
            clear_demo(db)
        return seed_demo(db)
    finally:
        db.close()


@router.delete("/demo")
def remove_demo() -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        return clear_demo(db)
    finally:
        db.close()


@router.get("/demo/status")
def demo_status() -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        return {"counts": demo_counts(db), "is_demo_separated": True}
    finally:
        db.close()


def _offerings_frame(db: Session, is_demo: bool) -> pd.DataFrame:
    grade_labels = [item["label"] for item in get_grade_scale(db)]
    rows = []
    offerings = (
        db.query(CourseOffering)
        .filter(CourseOffering.is_demo == is_demo)
        .order_by(CourseOffering.academic_year.desc(), CourseOffering.semester.asc())
        .all()
    )
    for offering in offerings:
        metrics = compute_offering_metrics(db, offering)
        row = {
            "course_code": offering.course.code,
            "course_title": offering.course.title,
            "department": offering.course.department,
            "professor": "; ".join(link.professor.name for link in offering.instructors),
            "academic_year": offering.academic_year,
            "semester": offering.semester,
            "enrollment": offering.enrollment,
            "students_graded": offering.students_graded,
            "agp": offering.agp,
            "computed_agp": metrics["computed_agp"],
            "failure_count": metrics["failure_count"],
            "failure_percentage": metrics["failure_percentage"],
            "classification": metrics["classification"]["label"],
            "verification_status": offering.verification_status,
            "source": offering.source,
            "is_demo": offering.is_demo,
            "imported_at": iso(offering.imported_at),
        }
        counts = {row["label"]: row["count"] for row in metrics["grade_distribution"]}
        for label in grade_labels:
            row[f"grade_{label}"] = counts.get(label, 0)
        rows.append(row)
    return pd.DataFrame(rows)


def _courses_frame(db: Session, is_demo: bool) -> pd.DataFrame:
    rows = []
    for course in db.query(Course).filter(Course.is_demo == is_demo).order_by(Course.code).all():
        offerings = db.query(CourseOffering).filter(CourseOffering.course_id == course.id).all()
        analytics = course_analytics(db, offerings)
        rows.append(
            {
                "code": course.code,
                "title": course.title,
                "department": course.department,
                "offerings_count": analytics["offerings_count"],
                "students_graded": analytics["total_students_graded"],
                "average_agp": analytics["average_agp"],
                "weighted_agp": analytics["weighted_agp"],
                "failure_percentage": analytics["failure_percentage"],
                "classification": analytics["classification"]["label"],
                "is_demo": course.is_demo,
            }
        )
    return pd.DataFrame(rows)


def _professors_frame(db: Session, is_demo: bool) -> pd.DataFrame:
    rows = []
    professors = db.query(Professor).filter(Professor.is_demo == is_demo).order_by(Professor.name).all()
    histories = professor_history_rows(db, professors)
    for professor in professors:
        offerings = (
            db.query(CourseOffering)
            .join(OfferingInstructor)
            .filter(OfferingInstructor.professor_id == professor.id)
            .all()
        )
        analytics = professor_analytics(db, professor.id, offerings)
        rows.append(
            {
                "name": professor.name,
                "department": professor.department,
                "offerings_count": analytics["offerings_count"],
                "courses_count": analytics["courses_count"],
                "students_graded": analytics["total_students_graded"],
                "average_agp": analytics["average_agp"],
                "weighted_agp": analytics["weighted_agp"],
                "std_dev": analytics["std_dev"],
                "consistency": analytics["consistency"]["label"],
                "is_demo": professor.is_demo,
            }
        )
    return pd.DataFrame(rows)


@router.get("/export/{kind}")
def export_data(
    kind: str,
    fmt: str = Query("csv", pattern="^(csv|xlsx)$"),
    mode: str = Query("real", pattern="^(real|demo)$"),
) -> Response:
    if kind not in EXPORT_KINDS:
        raise HTTPException(status_code=404, detail="Unknown export type.")
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        if kind == "offerings":
            frame = _offerings_frame(db, is_demo)
        elif kind == "courses":
            frame = _courses_frame(db, is_demo)
        else:
            frame = _professors_frame(db, is_demo)
        frame = frame.map(_safe_cell)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        base = f"campiq_{kind}_{mode}_{stamp}"
        if fmt == "csv":
            content = frame.to_csv(index=False).encode("utf-8-sig")
            return Response(
                content=content,
                media_type="text/csv",
                headers={"Content-Disposition": f'attachment; filename="{base}.csv"'},
            )
        buffer = BytesIO()
        with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
            frame.to_excel(writer, sheet_name=kind.title(), index=False)
            notes = pd.DataFrame(
                [
                    ["CampusIQ export", ""],
                    ["Dataset", mode],
                    ["Exported at (UTC)", datetime.now(timezone.utc).isoformat()],
                    ["Rows", len(frame)],
                    ["Note", "Missing historical values are blank, not estimated."],
                    ["Note", "Demo data is illustrative and must not be treated as real records."],
                ]
            )
            notes.to_excel(writer, sheet_name="README", index=False, header=False)
        return Response(
            content=buffer.getvalue(),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{base}.xlsx"'},
        )
    finally:
        db.close()
