from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..models import (
    Course,
    CourseOffering,
    GradeDistribution,
    ImportBatch,
    OfferingInstructor,
    Professor,
    RecentView,
    StudentFeedback,
)

DEMO_SOURCE = "DEMO — illustrative dataset (not real IITK records)"
DEMO_NOTE = (
    "This record belongs to the CampusIQ demo sandbox. Values are illustrative only "
    "and are never shown in the real dataset."
)
GRADE_LABELS = ["A*", "A", "B+", "B", "C+", "C", "D+", "D", "F"]
POINTS = {"A*": 10, "A": 10, "B+": 9, "B": 8, "C+": 7, "C": 6, "D+": 5, "D": 4, "F": 0}

PATTERNS: dict[str, dict[str, int]] = {
    "top": {"A*": 20, "A": 15, "B+": 10, "B": 5, "C+": 4, "C": 3, "D+": 1, "D": 1, "F": 1},
    "b_range": {"A*": 2, "A": 7, "B+": 15, "B": 15, "C+": 5, "C": 4, "D+": 2, "D": 1, "F": 1},
    "strict": {"A*": 2, "A": 5, "B+": 8, "B": 8, "C+": 10, "C": 10, "D+": 4, "D": 3, "F": 10},
    "low": {"A*": 1, "A": 3, "B+": 4, "B": 5, "C+": 7, "C": 10, "D+": 8, "D": 9, "F": 13},
    "normal": {"A*": 5, "A": 7, "B+": 11, "B": 10, "C+": 7, "C": 7, "D+": 3, "D": 2, "F": 8},
    "small": {"A*": 1, "A": 1, "B+": 2, "B": 1, "C+": 1, "C": 0, "D+": 0, "D": 0, "F": 0},
}

COURSES = [
    ("CE351", "Foundation Design", "Civil Engineering"),
    ("CE351A", "Soil Mechanics", "Civil Engineering"),
    ("CE331", "Structural Analysis", "Civil Engineering"),
    ("CS315", "Principles of Database Systems", "Computer Science and Engineering"),
    ("EE210", "Signals and Systems", "Electrical Engineering"),
    ("ME231", "Fluid Mechanics", "Mechanical Engineering"),
]

PROFESSORS = [
    ("Demo Professor Alpha", "Civil Engineering"),
    ("Demo Professor Beta", "Civil Engineering"),
    ("Demo Professor Gamma", "Computer Science and Engineering"),
    ("Demo Professor Delta", "Electrical Engineering"),
    ("Demo Professor Epsilon", "Mechanical Engineering"),
]

# course, year, semester, instructors, pattern, enrollment, verification
OFFERINGS = [
    ("CE351", "2022-23", "Odd", ["Demo Professor Alpha"], "b_range", 62, "partial"),
    ("CE351", "2022-23", "Even", ["Demo Professor Alpha"], "normal", 58, "partial"),
    ("CE351", "2023-24", "Odd", ["Demo Professor Alpha"], "b_range", 66, "partial"),
    ("CE351", "2024-25", "Odd", ["Demo Professor Alpha", "Demo Professor Beta"], "top", 70, "partial"),
    ("CE351", "2025-26", "Odd", ["Demo Professor Alpha"], "normal", 64, "partial"),
    ("CE351A", "2023-24", "Even", ["Demo Professor Alpha"], "strict", 52, "partial"),
    ("CE351A", "2025-26", "Even", ["Demo Professor Beta"], "b_range", 48, "partial"),
    ("CE331", "2022-23", "Even", ["Demo Professor Beta"], "low", 55, "partial"),
    ("CE331", "2024-25", "Even", ["Demo Professor Beta"], "normal", 60, "partial"),
    ("CE331", "2025-26", "Odd", ["Demo Professor Beta"], "strict", 57, "partial"),
    ("CS315", "2023-24", "Odd", ["Demo Professor Gamma"], "top", 85, "partial"),
    ("CS315", "2024-25", "Odd", ["Demo Professor Gamma"], "normal", 92, "partial"),
    ("CS315", "2025-26", "Even", ["Demo Professor Gamma"], "b_range", 88, "partial"),
    ("EE210", "2022-23", "Even", ["Demo Professor Delta"], "strict", 74, "partial"),
    ("EE210", "2024-25", "Even", ["Demo Professor Delta"], "low", 70, "partial"),
    ("EE210", "2025-26", "Even", ["Demo Professor Delta"], "normal", 76, "partial"),
    ("ME231", "2024-25", "Odd", ["Demo Professor Epsilon"], "b_range", 61, "partial"),
    ("ME231", "2025-26", "Odd", ["Demo Professor Epsilon"], "top", 59, "partial"),
    ("ME231", "2025-26", "Summer", ["Demo Professor Epsilon"], "small", 14, "partial"),
]


def _agp(pattern: dict[str, int]) -> float:
    total = sum(pattern.values())
    return round(sum(POINTS[label] * count for label, count in pattern.items()) / total, 3)


def demo_counts(db: Session) -> dict[str, int]:
    return {
        "courses": db.query(Course).filter(Course.is_demo.is_(True)).count(),
        "professors": db.query(Professor).filter(Professor.is_demo.is_(True)).count(),
        "offerings": db.query(CourseOffering).filter(CourseOffering.is_demo.is_(True)).count(),
    }


def seed_demo(db: Session) -> dict[str, Any]:
    existing = demo_counts(db)
    if existing["offerings"]:
        return {
            "status": "already_loaded",
            "message": "Demo data already exists. Clear it first to reload.",
            "counts": existing,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    course_map: dict[str, Course] = {}
    for code, title, department in COURSES:
        course = Course(
            code=code,
            title=title,
            department=department,
            is_demo=True,
            notes=DEMO_NOTE,
        )
        db.add(course)
        course_map[code] = course
    prof_map: dict[str, Professor] = {}
    for name, department in PROFESSORS:
        professor = Professor(name=name, department=department, is_demo=True, notes=DEMO_NOTE)
        db.add(professor)
        prof_map[name] = professor
    batch = ImportBatch(
        filename="campiq_demo_seed",
        import_type="offerings",
        status="completed",
        is_demo=True,
        rows_total=len(OFFERINGS),
        rows_imported=len(OFFERINGS),
        summary_json={
            "note": "Built-in illustrative demo dataset. Not real IITK records.",
            "generated_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    db.add(batch)
    db.flush()

    for code, year, semester, instructors, pattern_key, enrollment, verification in OFFERINGS:
        pattern = PATTERNS[pattern_key]
        students = sum(pattern.values())
        offering = CourseOffering(
            course_id=course_map[code].id,
            academic_year=year,
            semester=semester,
            enrollment=enrollment,
            students_graded=students,
            agp=None,
            source=DEMO_SOURCE,
            verification_status=verification,
            is_demo=True,
            notes=f"Illustrative demo offering ({pattern_key} pattern).",
            import_batch_id=batch.id,
        )
        db.add(offering)
        db.flush()
        for label in GRADE_LABELS:
            count = pattern.get(label, 0)
            if count:
                db.add(
                    GradeDistribution(
                        offering_id=offering.id, grade_label=label, count=count
                    )
                )
        for name in instructors:
            db.add(
                OfferingInstructor(
                    offering_id=offering.id, professor_id=prof_map[name].id
                )
            )

    # One offering deliberately has no verified historical distribution.
    unavailable = CourseOffering(
        course_id=course_map["CE351A"].id,
        academic_year="2022-23",
        semester="Odd",
        enrollment=50,
        students_graded=None,
        agp=None,
        source=DEMO_SOURCE,
        verification_status="unverified",
        is_demo=True,
        notes="Demo record showing an unavailable historical distribution.",
        import_batch_id=batch.id,
    )
    db.add(unavailable)
    db.flush()
    db.add(
        OfferingInstructor(
            offering_id=unavailable.id, professor_id=prof_map["Demo Professor Alpha"].id
        )
    )
    batch.rows_total = len(OFFERINGS) + 1
    batch.rows_imported = len(OFFERINGS) + 1
    db.commit()

    return {
        "status": "loaded",
        "message": "Illustrative demo dataset loaded into the separate demo sandbox.",
        "counts": demo_counts(db),
        "offerings": batch.rows_imported,
        "demo_agp_examples": {
            key: _agp(PATTERNS[key]) for key in ("top", "b_range", "strict", "low", "normal")
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "disclaimer": (
            "All demo values are invented for interface testing. They are isolated from the "
            "real dataset and must not be interpreted as IITK records."
        ),
    }


def clear_demo(db: Session) -> dict[str, Any]:
    counts = demo_counts(db)
    offerings = db.query(CourseOffering).filter(CourseOffering.is_demo.is_(True)).all()
    offering_ids = [offering.id for offering in offerings]
    if offering_ids:
        db.query(StudentFeedback).filter(
            StudentFeedback.offering_id.in_(offering_ids)
        ).update({StudentFeedback.offering_id: None}, synchronize_session=False)

    # Detach demo offerings before deleting their import batches.
    for offering in offerings:
        offering.import_batch_id = None
    professor_ids = [
        professor.id
        for professor in db.query(Professor).filter(Professor.is_demo.is_(True)).all()
    ]
    if professor_ids:
        db.query(StudentFeedback).filter(
            StudentFeedback.professor_id.in_(professor_ids)
        ).update({StudentFeedback.professor_id: None}, synchronize_session=False)
    for offering in offerings:
        db.delete(offering)
    db.flush()
    for course in db.query(Course).filter(Course.is_demo.is_(True)).all():
        db.delete(course)
    for professor in db.query(Professor).filter(Professor.is_demo.is_(True)).all():
        db.delete(professor)
    db.query(RecentView).filter(RecentView.is_demo.is_(True)).delete(synchronize_session=False)
    db.query(ImportBatch).filter(ImportBatch.is_demo.is_(True)).delete(synchronize_session=False)
    db.commit()
    return {
        "status": "cleared",
        "removed": counts,
        "note": "Personal feedback notes were preserved but detached from demo records.",
    }
