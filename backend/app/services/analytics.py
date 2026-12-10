from __future__ import annotations

import math
from collections import defaultdict
from statistics import pstdev
from typing import Any

from sqlalchemy.orm import Session

from ..models import CourseOffering
from .settings_service import (
    get_grade_scale,
    get_setting,
    grade_group_map,
    grade_points_map,
)

SEMESTER_ORDER = {"Odd": 0, "Even": 1, "Summer": 2}


def academic_year_start(year: str) -> int:
    try:
        return int(str(year).split("-")[0])
    except (ValueError, AttributeError):
        return 0


def term_sort_key(academic_year: str, semester: str) -> tuple[int, int]:
    return (academic_year_start(academic_year), SEMESTER_ORDER.get(semester, 9))


def offering_grade_rows(
    db: Session, offering: CourseOffering
) -> tuple[list[dict[str, Any]], int, list[str]]:
    """Build normalized grade rows. Percentages are derived from recorded counts only."""
    point_map = grade_points_map(db)
    group_map = grade_group_map(db)
    scale = get_grade_scale(db)
    order = {item["label"]: idx for idx, item in enumerate(scale)}
    rows: list[dict[str, Any]] = []
    total = sum(max(0, int(g.count or 0)) for g in offering.grades)
    warnings: list[str] = []
    seen: set[str] = set()
    sorted_grades = sorted(
        offering.grades, key=lambda g: (order.get(g.grade_label, 999), g.grade_label)
    )
    for grade in sorted_grades:
        count = max(0, int(grade.count or 0))
        if grade.grade_label in seen:
            warnings.append(f"Duplicate grade row for {grade.grade_label}; counts summed above.")
        seen.add(grade.grade_label)
        rows.append(
            {
                "label": grade.grade_label,
                "count": count,
                "percentage": round((count / total) * 100, 2) if total else 0.0,
                "grade_point": point_map.get(grade.grade_label),
                "group": group_map.get(grade.grade_label, "low"),
            }
        )
    return rows, total, warnings


def compute_offering_metrics(db: Session, offering: CourseOffering) -> dict[str, Any]:
    rows, grade_total, warnings = offering_grade_rows(db, offering)
    scale = get_grade_scale(db)
    point_map = grade_points_map(db)
    reported_agp = offering.agp
    computed_agp: float | None = None
    agp_source = "unavailable"

    if rows and all(row["grade_point"] is not None for row in rows):
        weighted = sum(float(row["count"]) * float(row["grade_point"]) for row in rows)
        computed_agp = round(weighted / grade_total, 3) if grade_total else None

    agp = None
    if reported_agp is not None:
        agp = round(float(reported_agp), 3)
        agp_source = "reported"
    elif computed_agp is not None:
        agp = computed_agp
        agp_source = "computed from grade distribution"

    if offering.students_graded is not None and grade_total:
        if int(offering.students_graded) != grade_total:
            warnings.append(
                f"Grade counts total {grade_total}, but students graded is "
                f"{offering.students_graded}."
            )
    if not rows:
        warnings.append("No grade distribution recorded.")
    if offering.enrollment is None:
        warnings.append("Enrollment is not recorded.")
    if agp is None:
        warnings.append("AGP is unavailable and cannot be computed from the recorded data.")
    if reported_agp is not None and computed_agp is not None:
        if abs(float(reported_agp) - computed_agp) > 0.15:
            warnings.append(
                f"Reported AGP {float(reported_agp):.2f} differs from the value computed "
                f"from grade counts ({computed_agp:.2f})."
            )

    fail_labels = {label for label, group in grade_group_map(db).items() if group == "fail"}
    failure_count = sum(row["count"] for row in rows if row["label"] in fail_labels)
    total_for_pct = grade_total or 0
    failure_pct = round((failure_count / total_for_pct) * 100, 2) if total_for_pct else None

    awarded = [row for row in rows if row["count"] > 0 and row["grade_point"] is not None]
    highest = max(awarded, key=lambda r: (r["grade_point"], -r["count"])) if awarded else None
    lowest = min(awarded, key=lambda r: (r["grade_point"], -r["count"])) if awarded else None

    students_graded = offering.students_graded
    if students_graded is None and grade_total:
        students_graded = grade_total

    classification = classify_offering(
        db,
        agp=agp,
        grade_total=grade_total,
        rows=rows,
        failure_pct=failure_pct,
        agp_available=agp is not None,
    )

    return {
        "offering_id": offering.id,
        "grade_distribution": rows,
        "grade_total": grade_total,
        "students_graded": students_graded,
        "agp": agp,
        "reported_agp": round(float(reported_agp), 3) if reported_agp is not None else None,
        "computed_agp": computed_agp,
        "agp_source": agp_source,
        "failure_count": failure_count,
        "failure_percentage": failure_pct,
        "failure_labels": sorted(fail_labels),
        "highest_awarded": highest,
        "lowest_awarded": lowest,
        "classification": classification,
        "warnings": warnings,
        "grade_scale_labels": [item["label"] for item in scale],
        "has_distribution": bool(rows),
        "point_map": point_map,
    }


def classify_offering(
    db: Session,
    *,
    agp: float | None,
    grade_total: int,
    rows: list[dict[str, Any]],
    failure_pct: float | None,
    agp_available: bool,
) -> dict[str, Any]:
    """Transparent, ordered rules. The same thresholds are shown in the UI."""
    thresholds = get_setting(db, "classification_thresholds")
    min_students = int(thresholds.get("min_students", 10))
    low_agp = float(thresholds.get("low_agp", 5.5))
    top_share_threshold = float(thresholds.get("top_share", 0.5))
    b_share_threshold = float(thresholds.get("b_share", 0.4))
    low_fail_threshold = float(thresholds.get("low_fail_share", 0.5))
    version = str(get_setting(db, "classification_rules_version", "1.0"))

    if grade_total < min_students:
        return {
            "code": "insufficient_data",
            "label": "Insufficient data",
            "reason": f"Fewer than {min_students} graded students are recorded.",
            "rules_version": version,
            "thresholds": thresholds,
        }
    if not rows:
        return {
            "code": "insufficient_data",
            "label": "Insufficient data",
            "reason": "No grade distribution is available.",
            "rules_version": version,
            "thresholds": thresholds,
        }

    group_counts: dict[str, int] = defaultdict(int)
    for row in rows:
        group_counts[row["group"]] += row["count"]
    top_share = group_counts["top"] / grade_total
    b_share = group_counts["b_range"] / grade_total
    low_fail_share = (group_counts["low"] + group_counts["fail"]) / grade_total
    fail_share = (failure_pct or 0) / 100

    if agp_available and agp is not None and agp < low_agp:
        return {
            "code": "low_average",
            "label": "Low average grade",
            "reason": f"AGP {agp:.2f} is below the configured threshold of {low_agp:.2f}.",
            "rules_version": version,
            "thresholds": thresholds,
        }
    if top_share >= top_share_threshold:
        return {
            "code": "top_heavy",
            "label": "Top-heavy grading",
            "reason": (
                f"{top_share * 100:.0f}% of grades are in the top band "
                f"(threshold {top_share_threshold * 100:.0f}%)."
            ),
            "rules_version": version,
            "thresholds": thresholds,
        }
    if b_share >= b_share_threshold:
        return {
            "code": "b_dominated",
            "label": "B-dominated grading",
            "reason": (
                f"{b_share * 100:.0f}% of grades are B+/B "
                f"(threshold {b_share_threshold * 100:.0f}%)."
            ),
            "rules_version": version,
            "thresholds": thresholds,
        }
    if low_fail_share >= low_fail_threshold or fail_share >= 0.2:
        reason = (
            f"{low_fail_share * 100:.0f}% of grades are C-or-lower/fail"
            if low_fail_share >= low_fail_threshold
            else f"Failure rate is {fail_share * 100:.0f}% (threshold 20%)."
        )
        return {
            "code": "strict",
            "label": "Strict grading",
            "reason": reason,
            "rules_version": version,
            "thresholds": thresholds,
        }

    max_share = max((row["count"] / grade_total for row in rows), default=0)
    return {
        "code": "normal",
        "label": "Normal distribution",
        "reason": (
            "No threshold above is met and no single grade exceeds "
            f"{max_share * 100:.0f}% of the cohort."
        ),
        "rules_version": version,
        "thresholds": thresholds,
    }


def aggregate_distributions(
    db: Session, offering_metrics: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    counts: dict[str, int] = defaultdict(int)
    for metrics in offering_metrics:
        for row in metrics["grade_distribution"]:
            counts[row["label"]] += row["count"]
    total = sum(counts.values())
    point_map = grade_points_map(db)
    group_map = grade_group_map(db)
    scale = get_grade_scale(db)
    order = {item["label"]: idx for idx, item in enumerate(scale)}
    return [
        {
            "label": label,
            "count": count,
            "percentage": round((count / total) * 100, 2) if total else 0.0,
            "grade_point": point_map.get(label),
            "group": group_map.get(label, "low"),
        }
        for label, count in sorted(counts.items(), key=lambda kv: (order.get(kv[0], 999), kv[0]))
    ]


def classify_aggregate(
    db: Session,
    metrics: list[dict[str, Any]],
    aggregate_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    total = sum(row["count"] for row in aggregate_rows)
    agps = [m["agp"] for m in metrics if m["agp"] is not None]
    weighted_agp = None
    weight_sum = sum(
        m["students_graded"] for m in metrics if m["agp"] is not None and m["students_graded"]
    )
    if weight_sum:
        weighted_agp = sum(
            m["agp"] * m["students_graded"]
            for m in metrics
            if m["agp"] is not None and m["students_graded"]
        ) / weight_sum
    elif agps:
        weighted_agp = sum(agps) / len(agps)

    fail_labels = {label for label, group in grade_group_map(db).items() if group == "fail"}
    failure_count = sum(row["count"] for row in aggregate_rows if row["label"] in fail_labels)
    failure_pct = round((failure_count / total) * 100, 2) if total else None
    return classify_offering(
        db,
        agp=round(weighted_agp, 3) if weighted_agp is not None else None,
        grade_total=total,
        rows=aggregate_rows,
        failure_pct=failure_pct,
        agp_available=weighted_agp is not None,
    )


def offering_summary(
    db: Session, offering: CourseOffering, *, include_private: bool = False
) -> dict[str, Any]:
    metrics = compute_offering_metrics(db, offering)
    return {
        "id": offering.id,
        "academic_year": offering.academic_year,
        "semester": offering.semester,
        "enrollment": offering.enrollment,
        "students_graded": metrics["students_graded"],
        "agp": metrics["agp"],
        "reported_agp": metrics["reported_agp"],
        "computed_agp": metrics["computed_agp"],
        "agp_source": metrics["agp_source"],
        "verification_status": offering.verification_status,
        "source": offering.source,
        "is_demo": offering.is_demo,
        "imported_at": offering.imported_at,
        "notes": offering.notes if include_private else None,
        "instructors": [
            {
                "id": link.professor.id,
                "name": link.professor.name,
                "department": link.professor.department,
            }
            for link in offering.instructors
        ],
        "grade_distribution": metrics["grade_distribution"],
        "total_graded": metrics["grade_total"],
        "failure_count": metrics["failure_count"],
        "failure_percentage": metrics["failure_percentage"],
        "highest_awarded": metrics["highest_awarded"],
        "lowest_awarded": metrics["lowest_awarded"],
        "classification": metrics["classification"],
        "warnings": metrics["warnings"],
    }


def course_analytics(db: Session, offerings: list[CourseOffering]) -> dict[str, Any]:
    ordered = sorted(
        offerings, key=lambda o: term_sort_key(o.academic_year, o.semester)
    )
    metrics = [compute_offering_metrics(db, offering) for offering in ordered]
    agps = [m["agp"] for m in metrics if m["agp"] is not None]
    total_students = sum(
        (m["students_graded"] or 0) for m in metrics
    )
    weighted_numerator = sum(
        (m["agp"] or 0) * (m["students_graded"] or 0)
        for m in metrics
        if m["agp"] is not None and m["students_graded"]
    )
    weight_sum = sum(
        m["students_graded"] or 0
        for m in metrics
        if m["agp"] is not None and m["students_graded"]
    )
    aggregate = aggregate_distributions(db, metrics)
    total_graded = sum(row["count"] for row in aggregate)
    fail_labels = {label for label, group in grade_group_map(db).items() if group == "fail"}
    failure_count = sum(row["count"] for row in aggregate if row["label"] in fail_labels)
    highest = None
    lowest = None
    awarded = [
        row for row in aggregate if row["count"] > 0 and row["grade_point"] is not None
    ]
    if awarded:
        highest = max(awarded, key=lambda r: r["grade_point"])
        lowest = min(awarded, key=lambda r: r["grade_point"])

    history = []
    for offering, m in zip(ordered, metrics):
        history.append(
            {
                "offering_id": offering.id,
                "label": f"{offering.academic_year} · {offering.semester}",
                "academic_year": offering.academic_year,
                "semester": offering.semester,
                "agp": m["agp"],
                "enrollment": offering.enrollment,
                "students_graded": m["students_graded"],
                "failure_percentage": m["failure_percentage"],
                "distribution": {
                    row["label"]: row["percentage"] for row in m["grade_distribution"]
                },
                "classification": m["classification"]["label"],
            }
        )

    return {
        "offerings_count": len(ordered),
        "total_students_graded": total_graded,
        "total_enrollment": sum((o.enrollment or 0) for o in ordered),
        "average_agp": round(sum(agps) / len(agps), 3) if agps else None,
        "weighted_agp": (
            round(weighted_numerator / weight_sum, 3) if weight_sum else None
        ),
        "latest_agp": metrics[-1]["agp"] if metrics else None,
        "oldest_agp": metrics[0]["agp"] if metrics else None,
        "agp_change": (
            round(metrics[-1]["agp"] - metrics[0]["agp"], 3)
            if len(metrics) >= 2
            and metrics[-1]["agp"] is not None
            and metrics[0]["agp"] is not None
            else None
        ),
        "aggregate_distribution": aggregate,
        "failure_count": failure_count,
        "failure_percentage": (
            round((failure_count / total_graded) * 100, 2) if total_graded else None
        ),
        "highest_awarded": highest,
        "lowest_awarded": lowest,
        "classification": classify_aggregate(db, metrics, aggregate),
        "history": history,
        "students_total": total_students,
    }


def professor_analytics(
    db: Session, professor_id: int, offerings: list[CourseOffering]
) -> dict[str, Any]:
    ordered = sorted(
        offerings, key=lambda o: term_sort_key(o.academic_year, o.semester)
    )
    metrics_by_offering = [
        (offering, compute_offering_metrics(db, offering)) for offering in ordered
    ]
    met = [m for _, m in metrics_by_offering]
    agps = [m["agp"] for m in met if m["agp"] is not None]
    total_students = sum((m["students_graded"] or 0) for m in met)
    weight_sum = sum(
        m["students_graded"] or 0 for m in met if m["agp"] is not None and m["students_graded"]
    )
    weighted_agp = (
        sum(
            m["agp"] * m["students_graded"]
            for m in met
            if m["agp"] is not None and m["students_graded"]
        )
        / weight_sum
        if weight_sum
        else None
    )
    simple_avg = sum(agps) / len(agps) if agps else None
    sigma = pstdev(agps) if len(agps) >= 2 else None

    if sigma is None:
        consistency = {
            "code": "unavailable",
            "label": "Insufficient offerings",
            "reason": "At least two offerings with AGP are needed to measure variation.",
        }
    elif sigma < 0.5:
        consistency = {
            "code": "very_consistent",
            "label": "Very consistent",
            "reason": f"σ = {sigma:.2f}, below 0.50.",
        }
    elif sigma < 1.0:
        consistency = {
            "code": "consistent",
            "label": "Consistent",
            "reason": f"σ = {sigma:.2f}, between 0.50 and 1.00.",
        }
    elif sigma < 1.5:
        consistency = {
            "code": "moderate",
            "label": "Moderate variation",
            "reason": f"σ = {sigma:.2f}, between 1.00 and 1.50.",
        }
    else:
        consistency = {
            "code": "high_variation",
            "label": "High variation",
            "reason": f"σ = {sigma:.2f}, 1.50 or above.",
        }

    course_frequency: dict[int, dict[str, Any]] = {}
    history = []
    for offering, metrics in metrics_by_offering:
        history.append(
            {
                "offering_id": offering.id,
                "course_id": offering.course.id,
                "course_code": offering.course.code,
                "course_title": offering.course.title,
                "academic_year": offering.academic_year,
                "semester": offering.semester,
                "students": metrics["students_graded"],
                "enrollment": offering.enrollment,
                "agp": metrics["agp"],
                "agp_source": metrics["agp_source"],
                "failure_percentage": metrics["failure_percentage"],
                "classification": metrics["classification"]["label"],
                "distribution": metrics["grade_distribution"],
            }
        )
        key = offering.course.id
        if key not in course_frequency:
            course_frequency[key] = {
                "course_id": key,
                "course_code": offering.course.code,
                "course_title": offering.course.title,
                "times_taught": 0,
                "total_students": 0,
                "agps": [],
            }
        course_frequency[key]["times_taught"] += 1
        course_frequency[key]["total_students"] += metrics["students_graded"] or 0
        if metrics["agp"] is not None:
            course_frequency[key]["agps"].append(metrics["agp"])

    courses = []
    for item in course_frequency.values():
        courses.append(
            {
                "course_id": item["course_id"],
                "course_code": item["course_code"],
                "course_title": item["course_title"],
                "times_taught": item["times_taught"],
                "total_students": item["total_students"],
                "average_agp": (
                    round(sum(item["agps"]) / len(item["agps"]), 3)
                    if item["agps"]
                    else None
                ),
            }
        )
    courses.sort(key=lambda c: (-c["times_taught"], c["course_code"]))

    with_agp = [h for h in history if h["agp"] is not None]
    highest = max(with_agp, key=lambda h: h["agp"]) if with_agp else None
    lowest = min(with_agp, key=lambda h: h["agp"]) if with_agp else None
    most_taught = courses[0] if courses else None
    aggregate = aggregate_distributions(db, met)
    total_graded = sum(row["count"] for row in aggregate)
    fail_labels = {label for label, group in grade_group_map(db).items() if group == "fail"}
    failure_count = sum(row["count"] for row in aggregate if row["label"] in fail_labels)

    trend = [
        {
            "label": f"{h['academic_year']} · {h['semester']}",
            "course_code": h["course_code"],
            "agp": h["agp"],
            "students": h["students"],
            "offering_id": h["offering_id"],
        }
        for h in history
        if h["agp"] is not None
    ]

    return {
        "professor_id": professor_id,
        "offerings_count": len(ordered),
        "courses_count": len(courses),
        "total_students_graded": total_graded,
        "average_agp": round(simple_avg, 3) if simple_avg is not None else None,
        "weighted_agp": round(weighted_agp, 3) if weighted_agp is not None else None,
        "offering_average_agp": round(simple_avg, 3) if simple_avg is not None else None,
        "std_dev": round(sigma, 3) if sigma is not None else None,
        "agp_min": round(min(agps), 3) if agps else None,
        "agp_max": round(max(agps), 3) if agps else None,
        "consistency": consistency,
        "aggregate_distribution": aggregate,
        "failure_count": failure_count,
        "failure_percentage": (
            round((failure_count / total_graded) * 100, 2) if total_graded else None
        ),
        "teaching_history": history,
        "courses": courses,
        "highlights": {
            "most_frequent_course": most_taught,
            "highest_agp": highest,
            "lowest_agp": lowest,
            "most_generous": highest,
            "toughest": lowest,
        },
        "trend": trend,
        "methodology": {
            "weighted_average": (
                "Σ(offering AGP × students graded) ÷ Σ(students graded), using offerings "
                "with both AGP and student counts."
            ),
            "simple_average": "Arithmetic mean of offering-level AGPs, one vote per offering.",
            "std_dev": "Population standard deviation (σ) across offering-level AGPs.",
            "note": (
                "AGP reflects recorded grade points, not teaching quality. Small samples "
                "and missing records can distort comparisons."
            ),
        },
    }


def safe_round(value: float | None, digits: int = 2) -> float | None:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return round(value, digits)
