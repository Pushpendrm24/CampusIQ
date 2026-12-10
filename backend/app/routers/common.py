from __future__ import annotations

from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import (
    Course,
    CourseOffering,
    OfferingInstructor,
    Professor,
    RecentView,
    StudentFeedback,
)
from ..services.analytics import compute_offering_metrics, professor_analytics
from ..services.settings_service import grade_points_map


def mode_is_demo(mode: str | None) -> bool:
    return (mode or "real").lower() == "demo"


def iso(value: Any) -> Any:
    return value.isoformat() if hasattr(value, "isoformat") else value


def offered_course_ids(db: Session, *, is_demo: bool, filters: list[Any] | None = None) -> set[int]:
    query = db.query(CourseOffering.course_id).filter(CourseOffering.is_demo == is_demo)
    for condition in filters or []:
        query = query.filter(condition)
    return {row[0] for row in query.distinct().all()}


def feedback_list(db: Session, **filters: Any) -> list[dict[str, Any]]:
    query = db.query(StudentFeedback)
    for key, value in filters.items():
        query = query.filter(getattr(StudentFeedback, key) == value)
    rows = query.order_by(StudentFeedback.updated_at.desc()).all()
    return [
        {
            "id": row.id,
            "offering_id": row.offering_id,
            "professor_id": row.professor_id,
            "course_code": row.course_code,
            "professor_name": row.professor_name,
            "title": row.title,
            "personal_notes": row.personal_notes,
            "difficulty": row.difficulty,
            "workload_hours": row.workload_hours,
            "recommendation": row.recommendation,
            "created_at": iso(row.created_at),
            "updated_at": iso(row.updated_at),
            "is_private": True,
        }
        for row in rows
    ]


def professor_history_rows(db: Session, professors: list[Professor]) -> dict[int, dict[str, Any]]:
    """Batch-load teaching history to keep professor lists efficient."""
    result: dict[int, dict[str, Any]] = {
        p.id: {"offering_count": 0, "students": 0, "agps": [], "courses": set()}
        for p in professors
    }
    if not professors:
        return result
    ids = [p.id for p in professors]
    links = (
        db.query(OfferingInstructor)
        .filter(OfferingInstructor.professor_id.in_(ids))
        .all()
    )
    offering_ids = [link.offering_id for link in links]
    offerings = (
        db.query(CourseOffering).filter(CourseOffering.id.in_(offering_ids)).all()
        if offering_ids
        else []
    )
    offering_map = {o.id: o for o in offerings}
    for link in links:
        offering = offering_map.get(link.offering_id)
        if not offering:
            continue
        entry = result[link.professor_id]
        entry["offering_count"] += 1
        entry["students"] += offering.students_graded or 0
        entry["courses"].add(offering.course_id)
        metrics = compute_offering_metrics(db, offering)
        if metrics["agp"] is not None:
            entry["agps"].append(metrics["agp"])
    for entry in result.values():
        entry["courses_count"] = len(entry.pop("courses"))
        agps = entry.pop("agps")
        entry["average_agp"] = round(sum(agps) / len(agps), 3) if agps else None
    return result


def professor_list_item(db: Session, professor: Professor, history: dict[str, Any] | None = None) -> dict[str, Any]:
    if history is None:
        history = professor_history_rows(db, [professor])[professor.id]
    return {
        "id": professor.id,
        "name": professor.name,
        "department": professor.department,
        "is_demo": professor.is_demo,
        "offering_count": history["offering_count"],
        "courses_count": history["courses_count"],
        "total_students": history["students"],
        "average_agp": history["average_agp"],
    }


def professor_detail(
    db: Session, professor: Professor, *, include_private: bool = False
) -> dict[str, Any]:
    offerings = (
        db.query(CourseOffering)
        .join(OfferingInstructor)
        .filter(OfferingInstructor.professor_id == professor.id)
        .all()
    )
    analytics = professor_analytics(db, professor.id, offerings)
    return {
        "id": professor.id,
        "name": professor.name,
        "department": professor.department,
        "notes": professor.notes if include_private else None,
        "is_demo": professor.is_demo,
        "created_at": iso(professor.created_at),
        "updated_at": iso(professor.updated_at),
        "analytics": analytics,
        "feedback": feedback_list(db, professor_id=professor.id) if include_private else [],
        "rating_disclaimer": "No verified aggregate student feedback is available.",
    }


def offering_instructors_json(offering: CourseOffering) -> list[dict[str, Any]]:
    return [
        {
            "id": link.professor.id,
            "name": link.professor.name,
            "department": link.professor.department,
        }
        for link in offering.instructors
    ]


def course_list_item(db: Session, course: Course) -> dict[str, Any]:
    offerings = (
        db.query(CourseOffering)
        .filter(CourseOffering.course_id == course.id)
        .order_by(CourseOffering.academic_year.desc(), CourseOffering.semester.desc())
        .all()
    )
    latest = offerings[0] if offerings else None
    latest_metrics = compute_offering_metrics(db, latest) if latest else None
    instructors: dict[int, dict[str, Any]] = {}
    for offering in offerings:
        for instructor in offering_instructors_json(offering):
            instructors[instructor["id"]] = instructor
    return {
        "id": course.id,
        "code": course.code,
        "title": course.title,
        "department": course.department,
        "is_demo": course.is_demo,
        "offerings_count": len(offerings),
        "latest_offering": (
            {
                "id": latest.id,
                "academic_year": latest.academic_year,
                "semester": latest.semester,
                "agp": latest_metrics["agp"] if latest_metrics else None,
                "students": latest_metrics["students_graded"] if latest_metrics else None,
            }
            if latest
            else None
        ),
        "instructors": list(instructors.values())[:4],
        "total_students": sum((o.students_graded or 0) for o in offerings),
        "updated_at": iso(course.updated_at),
    }


def course_detail(
    db: Session, course: Course, *, include_private: bool = False
) -> dict[str, Any]:
    from ..services.analytics import course_analytics, offering_summary

    offerings = (
        db.query(CourseOffering)
        .filter(CourseOffering.course_id == course.id)
        .order_by(CourseOffering.academic_year.desc(), CourseOffering.semester.desc())
        .all()
    )
    analytics = course_analytics(db, offerings)
    instructor_map: dict[int, dict[str, Any]] = {}
    for offering in offerings:
        for instructor in offering_instructors_json(offering):
            instructor_map[instructor["id"]] = instructor
    return {
        "id": course.id,
        "code": course.code,
        "title": course.title,
        "department": course.department,
        "notes": course.notes if include_private else None,
        "is_demo": course.is_demo,
        "created_at": iso(course.created_at),
        "updated_at": iso(course.updated_at),
        "offerings": [
            offering_summary(db, offering)
            if not include_private
            else offering_summary(db, offering, include_private=True)
            for offering in sorted(
                offerings, key=lambda o: (o.academic_year, o.semester), reverse=True
            )
        ],
        "analytics": analytics,
        "instructors": list(instructor_map.values()),
        "grade_scale": [
            {"label": label, "points": points}
            for label, points in grade_points_map(db).items()
        ],
        "feedback": (
            feedback_list(db, offering_id=offerings[0].id)
            if include_private and offerings
            else []
        ),
        "rating_disclaimer": "No verified aggregate student feedback is available.",
    }


def recent_views(db: Session, *, is_demo: bool, limit: int = 6) -> list[dict[str, Any]]:
    rows = (
        db.query(RecentView)
        .filter(RecentView.is_demo == is_demo)
        .order_by(RecentView.viewed_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": row.id,
            "kind": row.kind,
            "ref_id": row.ref_id,
            "label": row.label,
            "viewed_at": iso(row.viewed_at),
        }
        for row in rows
    ]


def count_rows(db: Session, model: Any, **filters: Any) -> int:
    query = db.query(func.count()).select_from(model)
    for key, value in filters.items():
        query = query.filter(getattr(model, key) == value)
    return int(query.scalar() or 0)
