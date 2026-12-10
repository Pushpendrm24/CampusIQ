from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Query, Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..database import engine, get_db
from ..models import (
    Course,
    CourseOffering,
    GradeDistribution,
    ImportBatch,
    Professor,
    RecentSearch,
    RecentView,
)
from ..services.settings_service import all_settings, grade_points_map
from ..security import SESSION_COOKIE, authenticated_session
from .common import iso, mode_is_demo

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("")
def dashboard(
    request: Request, mode: str = Query("real", pattern="^(real|demo)$")
) -> dict[str, Any]:
    db: Session = next(get_db())
    try:
        is_demo = mode_is_demo(mode)
        is_admin = authenticated_session(request.cookies.get(SESSION_COOKIE)) is not None
        courses_count = db.query(func.count(Course.id)).filter(Course.is_demo == is_demo).scalar() or 0
        offerings = (
            db.query(CourseOffering).filter(CourseOffering.is_demo == is_demo).all()
        )
        professors_count = (
            db.query(func.count(Professor.id)).filter(Professor.is_demo == is_demo).scalar() or 0
        )
        students_total = sum((o.students_graded or 0) for o in offerings)
        enrollment_total = sum((o.enrollment or 0) for o in offerings)
        departments_count = (
            db.query(func.count(func.distinct(Course.department)))
            .filter(Course.is_demo == is_demo, Course.department.isnot(None))
            .scalar()
            or 0
        )

        grade_rows = (
            db.query(
                CourseOffering.id,
                CourseOffering.students_graded,
                func.coalesce(func.sum(GradeDistribution.count), 0),
            )
            .outerjoin(GradeDistribution, GradeDistribution.offering_id == CourseOffering.id)
            .filter(CourseOffering.is_demo == is_demo)
            .group_by(CourseOffering.id)
            .all()
        )
        with_grades = sum(1 for row in grade_rows if row[2] > 0)
        discrepancies = sum(
            1
            for row in grade_rows
            if row[2] > 0 and row[1] is not None and int(row[1]) != int(row[2])
        )
        missing_agp = sum(1 for o in offerings if o.agp is None)
        verified = sum(1 for o in offerings if o.verification_status == "verified")
        partial = sum(1 for o in offerings if o.verification_status == "partial")
        unverified = sum(1 for o in offerings if o.verification_status == "unverified")

        department_rows = (
            db.query(
                Course.department,
                func.count(CourseOffering.id),
                func.avg(CourseOffering.agp),
                func.sum(CourseOffering.students_graded),
            )
            .join(CourseOffering, CourseOffering.course_id == Course.id)
            .filter(
                Course.is_demo == is_demo,
                Course.department.isnot(None),
                Course.department != "",
            )
            .group_by(Course.department)
            .order_by(func.count(CourseOffering.id).desc())
            .limit(6)
            .all()
        )

        recent_courses = [
            {
                "id": row.ref_id,
                "label": row.label,
                "viewed_at": iso(row.viewed_at),
            }
            for row in db.query(RecentView)
            .filter(RecentView.is_demo == is_demo, RecentView.kind == "course")
            .order_by(RecentView.viewed_at.desc())
            .limit(5)
            .all()
        ] if is_admin else []
        recent_professors = [
            {
                "id": row.ref_id,
                "label": row.label,
                "viewed_at": iso(row.viewed_at),
            }
            for row in db.query(RecentView)
            .filter(RecentView.is_demo == is_demo, RecentView.kind == "professor")
            .order_by(RecentView.viewed_at.desc())
            .limit(5)
            .all()
        ] if is_admin else []
        recent_searches = [
            row.query
            for row in db.query(RecentSearch)
            .order_by(RecentSearch.searched_at.desc())
            .limit(6)
            .all()
        ] if is_admin else []
        recent_imports = [
            {
                "id": row.id,
                "filename": row.filename,
                "import_type": row.import_type,
                "rows_imported": row.rows_imported,
                "rows_updated": row.rows_updated,
                "rows_skipped": row.rows_skipped,
                "created_at": iso(row.created_at),
                "is_demo": row.is_demo,
                "status": row.status,
            }
            for row in db.query(ImportBatch)
            .filter(ImportBatch.is_demo == is_demo)
            .order_by(ImportBatch.created_at.desc())
            .limit(5)
            .all()
        ] if is_admin else []

        years = sorted(
            {o.academic_year for o in offerings},
            key=lambda year: int(str(year).split("-")[0]) if str(year).split("-")[0].isdigit() else 0,
            reverse=True,
        )
        latest_updated = max((o.updated_at for o in offerings), default=None)
        db_path = settings.database_path
        db_size = db_path.stat().st_size if db_path and db_path.exists() else 0
        if engine.dialect.name == "postgresql":
            db_size = int(
                db.execute(func.pg_database_size(func.current_database())).scalar() or 0
            )
        backups = (
            sorted([*settings.backups_dir.glob("*.db"), *settings.backups_dir.glob("*.dump")])
            if settings.backups_dir.exists()
            else []
        )
        user_settings = all_settings(db)

        coverage_pct = round((with_grades / len(offerings)) * 100, 1) if offerings else 0.0
        return {
            "mode": mode,
            "generated_at": iso(datetime.now(timezone.utc)),
            "counters": {
                "courses": int(courses_count),
                "offerings": len(offerings),
                "professors": int(professors_count),
                "students": students_total,
                "enrollment": enrollment_total,
                "departments": int(departments_count),
                "grade_records": sum(int(row[2]) for row in grade_rows),
                "verified_offerings": verified,
                "partial_offerings": partial,
                "unverified_offerings": unverified,
                "missing_agp": missing_agp,
                "with_grades": with_grades,
                "missing_grades": len(offerings) - with_grades,
                "discrepancies": discrepancies,
                "coverage_percentage": coverage_pct,
            },
            "recent": {
                "courses": recent_courses,
                "professors": recent_professors,
                "searches": recent_searches,
                "imports": recent_imports,
            },
            "departments": [
                {
                    "department": row[0],
                    "offerings": int(row[1]),
                    "average_agp": round(float(row[2]), 3) if row[2] is not None else None,
                    "students": int(row[3] or 0),
                }
                for row in department_rows
            ],
            "data_health": {
                "years": years,
                "latest_update": iso(latest_updated),
                "database_size_bytes": db_size if is_admin else 0,
                "backup_count": len(backups) if is_admin else 0,
                "last_backup_at": user_settings.get("last_backup_at") if is_admin else None,
                "grade_scale_configured": len(grade_points_map(db)) > 0,
            },
            "disclaimer": (
                "CampusIQ displays only imported records. Missing values are shown as "
                "unavailable and are never estimated. Personal notes are not official feedback."
            ),
        }
    finally:
        db.close()
