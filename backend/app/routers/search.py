from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Query, Request
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Course,
    CourseOffering,
    OfferingInstructor,
    Professor,
    RecentSearch,
    RecentView,
    SavedCalculation,
    SavedNote,
)
from ..schemas import SearchRecentRequest, ViewTrackRequest
from ..security import SESSION_COOKIE, authenticated_session
from ..services.analytics import compute_offering_metrics
from .common import iso, mode_is_demo, professor_list_item

router = APIRouter(prefix="/api", tags=["search"])

TOOLS: list[dict[str, Any]] = [
    {"id": "spi-calculator", "label": "SPI / CPI Calculator", "path": "/tools/academic?tab=spi", "keywords": "spi cpi cgpa grade credits gpa", "group": "Academic Tools"},
    {"id": "scientific-calculator", "label": "Scientific Calculator", "path": "/tools/academic?tab=scientific", "keywords": "scientific math sin cos log", "group": "Academic Tools"},
    {"id": "matrix-calculator", "label": "Matrix Calculator", "path": "/tools/academic?tab=matrix", "keywords": "matrix determinant inverse multiply", "group": "Academic Tools"},
    {"id": "percentage-calculator", "label": "Percentage Calculator", "path": "/tools/academic?tab=percentage", "keywords": "percent percentage change", "group": "Academic Tools"},
    {"id": "unit-converter", "label": "Unit Converter", "path": "/tools/academic?tab=units", "keywords": "unit convert length mass temperature", "group": "Academic Tools"},
    {"id": "equation-solver", "label": "Equation Solver", "path": "/tools/academic?tab=equations", "keywords": "equation quadratic linear solve", "group": "Academic Tools"},
    {"id": "course-planner", "label": "Semester Course Planner", "path": "/tools/student?tab=planned", "keywords": "planner courses credits semester", "group": "IITK Student Tools"},
    {"id": "timetable", "label": "Timetable Builder", "path": "/tools/student?tab=timetable", "keywords": "timetable schedule classes", "group": "IITK Student Tools"},
    {"id": "attendance", "label": "Attendance Tracker", "path": "/tools/student?tab=attendance", "keywords": "attendance bunk classes", "group": "IITK Student Tools"},
    {"id": "academic-record", "label": "Academic Record & CPI", "path": "/tools/student?tab=records", "keywords": "transcript record cpi grades", "group": "IITK Student Tools"},
    {"id": "todo", "label": "To-do List", "path": "/productivity?tab=tasks", "keywords": "todo tasks checklist", "group": "Productivity"},
    {"id": "pomodoro", "label": "Pomodoro Timer", "path": "/productivity?tab=timer", "keywords": "pomodoro timer focus", "group": "Productivity"},
    {"id": "notes", "label": "Notes Manager", "path": "/productivity?tab=notes", "keywords": "notes write", "group": "Productivity"},
    {"id": "study-tracker", "label": "Study Tracker", "path": "/productivity?tab=study", "keywords": "study hours tracker", "group": "Productivity"},
    {"id": "calendar", "label": "Calendar", "path": "/productivity?tab=planner", "keywords": "calendar deadlines events", "group": "Productivity"},
    {"id": "pdf-merge", "label": "Merge PDF", "path": "/tools/files?tab=pdf-merge", "keywords": "pdf merge combine", "group": "File Tools"},
    {"id": "pdf-split", "label": "Split PDF", "path": "/tools/files?tab=pdf-split", "keywords": "pdf split", "group": "File Tools"},
    {"id": "pdf-compress", "label": "Compress PDF", "path": "/tools/files?tab=pdf-compress", "keywords": "pdf compress size", "group": "File Tools"},
    {"id": "pdf-images", "label": "PDF to Images", "path": "/tools/files?tab=pdf-images", "keywords": "pdf images png", "group": "File Tools"},
    {"id": "images-pdf", "label": "Images to PDF", "path": "/tools/files?tab=images-pdf", "keywords": "images pdf jpg", "group": "File Tools"},
    {"id": "image-compress", "label": "Image Compressor", "path": "/tools/files?tab=image-compress", "keywords": "image compress jpg png", "group": "File Tools"},
    {"id": "image-resize", "label": "Image Resizer", "path": "/tools/files?tab=image-resize", "keywords": "image resize dimensions", "group": "File Tools"},
    {"id": "image-convert", "label": "Image Converter", "path": "/tools/files?tab=image-convert", "keywords": "image convert webp png jpeg", "group": "File Tools"},
    {"id": "data-import", "label": "Import Course Data", "path": "/admin?tab=import", "keywords": "import csv excel data gradiat", "group": "Data"},
    {"id": "backups", "label": "Database Backups", "path": "/admin?tab=backups", "keywords": "backup restore export", "group": "Data"},
    {"id": "settings", "label": "Settings & Grade Scale", "path": "/settings", "keywords": "settings grade scale theme", "group": "Settings"},
]


@router.get("/search")
def global_search(
    request: Request,
    q: str = Query("", max_length=200),
    mode: str = Query("real", pattern="^(real|demo)$"),
    limit: int = Query(6, ge=1, le=20),
) -> dict[str, Any]:
    query = q.strip()
    if not query:
        return {
            "query": "",
            "courses": [],
            "professors": [],
            "notes": [],
            "calculations": [],
            "tools": [],
            "total": 0,
        }
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        term = f"%{query}%"
        professor_course_ids = (
            db.query(CourseOffering.course_id)
            .join(OfferingInstructor, OfferingInstructor.offering_id == CourseOffering.id)
            .join(Professor, Professor.id == OfferingInstructor.professor_id)
            .filter(Professor.name.ilike(term))
        )
        courses = (
            db.query(Course)
            .filter(
                Course.is_demo == is_demo,
                or_(
                    Course.code.ilike(term),
                    Course.title.ilike(term),
                    Course.department.ilike(term),
                    Course.id.in_(professor_course_ids),
                ),
            )
            .order_by(
                (Course.code.ilike(f"{query}%")).desc(),
                Course.code.asc(),
            )
            .limit(limit)
            .all()
        )
        course_items = []
        for course in courses:
            offerings = (
                db.query(CourseOffering)
                .filter(CourseOffering.course_id == course.id)
                .order_by(CourseOffering.academic_year.desc())
                .all()
            )
            latest = offerings[0] if offerings else None
            latest_metrics = compute_offering_metrics(db, latest) if latest else None
            instructor_names = sorted(
                {
                    link.professor.name
                    for offering in offerings
                    for link in offering.instructors
                }
            )
            course_items.append(
                {
                    "id": course.id,
                    "code": course.code,
                    "title": course.title,
                    "department": course.department,
                    "offerings_count": len(offerings),
                    "latest_agp": latest_metrics["agp"] if latest_metrics else None,
                    "latest_term": (
                        f"{latest.academic_year} · {latest.semester}" if latest else None
                    ),
                    "instructors": instructor_names[:3],
                }
            )
        professors = (
            db.query(Professor)
            .filter(
                Professor.is_demo == is_demo,
                or_(Professor.name.ilike(term), Professor.department.ilike(term)),
            )
            .order_by(Professor.name.asc())
            .limit(limit)
            .all()
        )
        professor_items = [
            {
                "id": p.id,
                "name": p.name,
                "department": p.department,
            }
            for p in professors
        ]
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        notes = (
            db.query(SavedNote)
            .filter(
                or_(
                    SavedNote.title.ilike(term),
                    SavedNote.content.ilike(term),
                    SavedNote.tags.ilike(term),
                )
            )
            .order_by(SavedNote.pinned.desc(), SavedNote.updated_at.desc())
            .limit(limit)
            .all()
        ) if is_admin else []
        note_items = [
            {
                "id": note.id,
                "title": note.title,
                "excerpt": (note.content or "")[:140],
                "tags": note.tags,
            }
            for note in notes
        ]
        calculations = (
            db.query(SavedCalculation)
            .filter(SavedCalculation.title.ilike(term))
            .order_by(SavedCalculation.updated_at.desc())
            .limit(limit)
            .all()
        ) if is_admin else []
        calculation_items = [
            {"id": calc.id, "title": calc.title, "kind": calc.kind}
            for calc in calculations
        ]
        lowered = query.lower()
        tools = [
            tool
            for tool in TOOLS
            if (
                is_admin or tool["id"] not in {"data-import", "backups", "settings"}
            )
            and (
                lowered in tool["label"].lower()
                or lowered in tool["keywords"].lower()
            )
        ][:limit]
        total = (
            len(course_items)
            + len(professor_items)
            + len(note_items)
            + len(calculation_items)
            + len(tools)
        )
        return {
            "query": query,
            "courses": course_items,
            "professors": professor_items,
            "notes": note_items,
            "calculations": calculation_items,
            "tools": tools,
            "total": total,
        }
    finally:
        db.close()


@router.get("/search/recent")
def recent_searches() -> list[dict[str, Any]]:
    db: Session = next(get_db())
    try:
        rows = (
            db.query(RecentSearch)
            .order_by(RecentSearch.searched_at.desc())
            .limit(8)
            .all()
        )
        return [{"id": row.id, "query": row.query, "searched_at": iso(row.searched_at)} for row in rows]
    finally:
        db.close()


@router.post("/search/recent")
def add_recent_search(payload: SearchRecentRequest) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        query = payload.query.strip()
        row = db.query(RecentSearch).filter(RecentSearch.query == query).first()
        if row:
            row.searched_at = datetime.now(timezone.utc)
        else:
            row = RecentSearch(query=query)
            db.add(row)
        db.commit()
        db.refresh(row)
        return {"id": row.id, "query": row.query}
    finally:
        db.close()


@router.delete("/search/recent")
def clear_recent_searches() -> dict[str, str]:
    db: Session = next(get_db())
    try:
        db.query(RecentSearch).delete()
        db.commit()
        return {"status": "cleared"}
    finally:
        db.close()


@router.get("/activity/recent")
def recent_activity(
    mode: str = Query("real", pattern="^(real|demo)$"),
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        rows = (
            db.query(RecentView)
            .filter(RecentView.is_demo == is_demo)
            .order_by(RecentView.viewed_at.desc())
            .limit(12)
            .all()
        )
        return {
            "items": [
                {
                    "id": row.id,
                    "kind": row.kind,
                    "ref_id": row.ref_id,
                    "label": row.label,
                    "viewed_at": iso(row.viewed_at),
                }
                for row in rows
            ]
        }
    finally:
        db.close()


@router.post("/activity/view")
def track_view(payload: ViewTrackRequest) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = payload.kind == "professor"
        # Derive the dataset from the referenced entity rather than trusting the client.
        if payload.kind == "course":
            course = db.get(Course, payload.ref_id)
            if not course:
                return {"status": "ignored"}
            is_demo = course.is_demo
        else:
            professor = db.get(Professor, payload.ref_id)
            if not professor:
                return {"status": "ignored"}
            is_demo = professor.is_demo
        row = (
            db.query(RecentView)
            .filter(
                RecentView.kind == payload.kind,
                RecentView.ref_id == payload.ref_id,
                RecentView.is_demo == is_demo,
            )
            .first()
        )
        if row:
            row.label = payload.label
            row.viewed_at = datetime.now(timezone.utc)
            row.is_demo = is_demo
        else:
            row = RecentView(
                kind=payload.kind,
                ref_id=payload.ref_id,
                label=payload.label,
                is_demo=is_demo,
            )
            db.add(row)
        db.commit()
        db.refresh(row)
        return {"id": row.id, "status": "tracked"}
    finally:
        db.close()
