from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import (
    Course,
    CourseOffering,
    GradeDistribution,
    ImportBatch,
    OfferingInstructor,
    Professor,
)
from ..schemas import ImportOptions, normalize_academic_year, normalize_course_code, normalize_name
from ..services.settings_service import get_grade_scale
from ..services.analytics import compute_offering_metrics

MAX_ROWS = 50000
SEMESTER_ALIASES = {
    "odd": "Odd",
    "semester 1": "Odd",
    "semester i": "Odd",
    "sem i": "Odd",
    "i": "Odd",
    "1": "Odd",
    "even": "Even",
    "semester 2": "Even",
    "semester ii": "Even",
    "sem ii": "Even",
    "ii": "Even",
    "2": "Even",
    "summer": "Summer",
    "s": "Summer",
    "summer term": "Summer",
}
VERIFICATION_ALIASES = {
    "verified": "verified",
    "partial": "partial",
    "unverified": "unverified",
    "no": "unverified",
    "yes": "verified",
}

FIELD_ALIASES: dict[str, dict[str, list[str]]] = {
    "offerings": {
        "course_code": ["course code", "course_code", "coursecode", "code", "subject code", "course id"],
        "course_title": ["course title", "course_title", "title", "course name", "name of course", "subject"],
        "department": ["department", "dept", "discipline", "department name"],
        "professor": ["professor", "professor name", "professors", "instructor", "instructor name", "instructors", "faculty", "teacher", "taught by", "prof"],
        "academic_year": ["academic year", "academic_year", "year", "ay", "session", "acad year"],
        "semester": ["semester", "sem", "term", "semester type"],
        "enrollment": ["enrollment", "enrolment", "strength", "class size", "total students", "students enrolled"],
        "students_graded": ["students graded", "students_graded", "graded", "graded students", "appeared", "students appeared", "num graded"],
        "agp": ["agp", "average grade point", "avg grade point", "average gpa", "avg gpa", "average grade", "mean grade point"],
        "source": ["source", "data source", "reference"],
        "verification_status": ["verification_status", "verification", "status", "verified"],
    },
    "professors": {
        "name": ["professor name", "name", "prof name", "faculty name", "professor", "instructor"],
        "department": ["department", "dept", "discipline"],
    },
    "courses": {
        "code": ["course code", "code", "course_code", "subject code"],
        "title": ["course title", "course_title", "title", "course_name", "course name", "name of course"],
        "department": ["department", "dept", "discipline"],
    },
}

TARGET_FIELDS = {
    "offerings": [
        {"key": "course_code", "label": "Course code", "required": True},
        {"key": "course_title", "label": "Course title", "required": False},
        {"key": "department", "label": "Department", "required": False},
        {"key": "professor", "label": "Professor(s)", "required": False},
        {"key": "academic_year", "label": "Academic year", "required": True},
        {"key": "semester", "label": "Semester", "required": True},
        {"key": "enrollment", "label": "Enrollment", "required": False},
        {"key": "students_graded", "label": "Students graded", "required": False},
        {"key": "agp", "label": "AGP", "required": False},
        {"key": "source", "label": "Source", "required": False},
        {"key": "verification_status", "label": "Verification status", "required": False},
    ],
    "professors": [
        {"key": "name", "label": "Professor name", "required": True},
        {"key": "department", "label": "Department", "required": False},
    ],
    "courses": [
        {"key": "code", "label": "Course code", "required": True},
        {"key": "title", "label": "Course title", "required": True},
        {"key": "department", "label": "Department", "required": False},
    ],
}


def _norm_header(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value).strip().lower())


def _norm_grade_header(value: str) -> str:
    text = _norm_header(value)
    text = text.replace("grade ", "").replace("grade_", "")
    text = text.replace("count ", "").replace("count_", "")
    text = text.replace("students ", "")
    return text.strip(" _-:")


def detect_mapping(
    columns: list[str], grade_labels: list[str], import_type: str = "offerings"
) -> dict[str, str | None]:
    mapping: dict[str, str | None] = {}
    used_targets: set[str] = set()
    grade_lookup: dict[str, str] = {}
    for label in grade_labels:
        variants = {
            _norm_grade_header(label),
            _norm_grade_header(f"grade_{label}"),
            _norm_grade_header(f"grade {label}"),
        }
        if label == "A*":
            variants.update({"a star", "grade a star", "a*"})
        for variant in variants:
            grade_lookup[variant] = label
    aliases_by_field = FIELD_ALIASES.get(import_type, FIELD_ALIASES["offerings"])
    for column in columns:
        key = _norm_header(column)
        target: str | None = None
        if import_type == "offerings":
            if key in grade_lookup:
                target = f"grade:{grade_lookup[key]}"
            else:
                grade_variant = _norm_grade_header(key)
                if grade_variant in grade_lookup:
                    target = f"grade:{grade_lookup[grade_variant]}"
        if target is None:
            for field, aliases in aliases_by_field.items():
                if key in aliases and field not in used_targets:
                    target = field
                    break
        if target and target in used_targets:
            target = None
        if target:
            used_targets.add(target)
        mapping[column] = target
    return mapping


@dataclass
class FileInfo:
    path: Path
    filename: str
    ext: str


def read_table(info: FileInfo, sheet: str | None = None) -> pd.DataFrame:
    if info.ext == ".csv":
        last_error: Exception | None = None
        for encoding in ("utf-8-sig", "utf-8", "latin-1"):
            try:
                return pd.read_csv(
                    info.path,
                    dtype=str,
                    keep_default_na=False,
                    encoding=encoding,
                    nrows=MAX_ROWS + 1,
                )
            except UnicodeDecodeError as exc:
                last_error = exc
                continue
        raise ValueError(f"Could not decode the CSV file: {last_error}")
    if info.ext == ".xlsx":
        return pd.read_excel(
            info.path,
            dtype=str,
            keep_default_na=False,
            sheet_name=sheet or 0,
            nrows=MAX_ROWS + 1,
            engine="openpyxl",
        )
    if info.ext == ".xls":
        return pd.read_excel(
            info.path,
            dtype=str,
            keep_default_na=False,
            sheet_name=sheet or 0,
            nrows=MAX_ROWS + 1,
            engine="xlrd",
        )
    raise ValueError("Unsupported file type.")


def list_sheets(info: FileInfo) -> list[str]:
    if info.ext == ".csv":
        return []
    try:
        workbook = pd.ExcelFile(info.path)
        return list(workbook.sheet_names)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"Could not read the workbook: {exc}") from exc


def file_columns(info: FileInfo, sheet: str | None = None) -> tuple[list[str], int]:
    df = read_table(info, sheet)
    if len(df) > MAX_ROWS:
        raise ValueError(f"The file exceeds the {MAX_ROWS:,} row import limit.")
    columns = [str(column) for column in df.columns]
    return columns, len(df)


def _clean_header_grade_counts(
    row: dict[str, Any], mapping: dict[str, str], grade_labels: list[str]
) -> tuple[dict[str, int], list[str]]:
    counts: dict[str, int] = {}
    errors: list[str] = []
    for source, target in mapping.items():
        if not target.startswith("grade:"):
            continue
        label = target.split(":", 1)[1]
        raw = row.get(source)
        if raw is None or str(raw).strip() == "":
            continue
        try:
            value = int(float(str(raw).strip()))
        except (TypeError, ValueError):
            errors.append(f"Grade {label} count '{raw}' is not a whole number.")
            continue
        if value < 0:
            errors.append(f"Grade {label} count cannot be negative.")
            continue
        if value:
            counts[label] = value
    for label in grade_labels:
        if label not in counts:
            counts[label] = 0
    return counts, errors


def _parse_int(value: Any) -> int | None:
    if value is None:
        return None
    text = str(value).strip().replace(",", "")
    if text == "":
        return None
    number = float(text)
    if number != int(number):
        raise ValueError("must be a whole number")
    return int(number)


def _parse_float(value: Any) -> float | None:
    if value is None:
        return None
    text = str(value).strip().replace("%", "")
    if text == "":
        return None
    number = float(text)
    if math.isnan(number):
        return None
    return number


def _parse_semester(value: Any) -> tuple[str | None, str | None]:
    if value is None:
        return None, "Semester is required."
    raw = str(value).strip()
    if not raw:
        return None, "Semester is required."
    key = raw.lower()
    if key in SEMESTER_ALIASES:
        result = SEMESTER_ALIASES[key]
        warning = None if raw in {"Odd", "Even", "Summer"} else f"Normalized semester '{raw}' to {result}."
        return result, warning
    return None, f"Semester '{raw}' is not recognised (use Odd, Even or Summer)."


def clean_professor_name(value: str) -> str:
    cleaned = re.sub(r"^(prof\.?|dr\.?|mr\.?|mrs\.?|ms\.?)\s+", "", normalize_name(value), flags=re.I)
    return cleaned.strip()


def _split_professors(value: Any) -> list[str]:
    if value is None:
        return []
    raw = str(value).strip()
    if not raw:
        return []
    parts = re.split(r"\s*(?:,|;|&|/|\band\b)\s*", raw)
    result = []
    for part in parts:
        cleaned = clean_professor_name(part)
        if cleaned and cleaned.lower() not in {n.lower() for n in result}:
            result.append(cleaned)
    return result


def _empty_preview_row(
    row_number: int,
    raw: dict[str, Any],
    mapping: dict[str, str],
) -> dict[str, Any]:
    record: dict[str, Any] = {
        "row_number": row_number,
        "course_code": "",
        "course_title": "",
        "department": None,
        "professors": [],
        "academic_year": None,
        "semester": None,
        "enrollment": None,
        "students_graded": None,
        "agp": None,
        "source": None,
        "verification_status": None,
        "grades": {},
    }
    for source, target in mapping.items():
        value = raw.get(source)
        record.setdefault("_raw", {})[target] = value
    return record


def validate_rows(
    db: Session,
    df: pd.DataFrame,
    options: ImportOptions,
    grade_labels: list[str],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if len(df) > MAX_ROWS:
        raise ValueError(f"The file exceeds the {MAX_ROWS:,} row import limit.")
    mapping = {source: target for source, target in options.mapping.items() if target}
    if options.import_type == "offerings":
        required = ["course_code", "academic_year", "semester"]
    elif options.import_type == "professors":
        required = ["name"]
    else:
        required = ["code", "title"]
    for field in required:
        if field not in mapping.values():
            raise ValueError(f"Map a column to the required field '{field}' before continuing.")

    is_demo = options.is_demo
    course_cache = {
        course.code: course
        for course in db.query(Course).filter(Course.is_demo == is_demo).all()
    }
    professor_cache = {
        prof.name.lower(): prof
        for prof in db.query(Professor).filter(Professor.is_demo == is_demo).all()
    }
    offering_cache: dict[tuple[str, str, str], CourseOffering] = {}
    if options.import_type == "offerings":
        for offering in (
            db.query(CourseOffering).filter(CourseOffering.is_demo == is_demo).all()
        ):
            key = (offering.course.code, offering.academic_year, offering.semester)
            offering_cache[key] = offering

    rows: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, str]] = set()
    new_courses: set[str] = set()
    new_professors: set[str] = set()
    error_count = duplicate_count = valid_count = 0

    for index, raw_series in df.iterrows():
        raw = {str(key): value for key, value in raw_series.items()}
        row_number = int(index) + 2
        errors: list[str] = []
        warnings: list[str] = []
        fields: dict[str, Any] = {}
        original: dict[str, Any] = {}
        is_duplicate = False
        for source, target in mapping.items():
            original[target] = raw.get(source)

        if options.import_type == "offerings":
            code_raw = original.get("course_code")
            code = normalize_course_code(str(code_raw)) if code_raw not in (None, "") else ""
            if not code:
                errors.append("Course code is missing.")
            title = normalize_name(str(original.get("course_title") or ""))
            department = normalize_name(str(original.get("department") or "")) or options.default_department
            year_raw = original.get("academic_year")
            try:
                year = normalize_academic_year(str(year_raw)) if year_raw not in (None, "") else None
                if year is None:
                    errors.append("Academic year is missing.")
            except ValueError as exc:
                year = None
                errors.append(str(exc))
            semester, semester_warning = _parse_semester(original.get("semester"))
            if semester_warning:
                warnings.append(semester_warning) if semester else errors.append(semester_warning)
            professors = _split_professors(original.get("professor"))
            try:
                enrollment = _parse_int(original.get("enrollment"))
                if enrollment is not None and enrollment < 0:
                    errors.append("Enrollment cannot be negative.")
            except ValueError:
                enrollment = None
                errors.append("Enrollment must be a whole number.")
            try:
                students_graded = _parse_int(original.get("students_graded"))
                if students_graded is not None and students_graded < 0:
                    errors.append("Students graded cannot be negative.")
            except ValueError:
                students_graded = None
                errors.append("Students graded must be a whole number.")
            try:
                agp = _parse_float(original.get("agp"))
                if agp is not None and not 0 <= agp <= 10:
                    errors.append("AGP must be between 0 and 10.")
            except ValueError:
                agp = None
                errors.append("AGP must be numeric.")
            grades, grade_errors = _clean_header_grade_counts(raw, mapping, grade_labels)
            errors.extend(grade_errors)
            grade_total = sum(grades.values())
            if students_graded is not None and grade_total and students_graded != grade_total:
                if options.reconcile_from_grades:
                    warnings.append(
                        f"Students graded changed from {students_graded} to the grade-count total {grade_total}."
                    )
                    students_graded = grade_total
                else:
                    errors.append(
                        f"Grade counts total {grade_total}, but students graded is {students_graded}."
                    )
            if students_graded is None and grade_total:
                students_graded = grade_total
                warnings.append("Students graded was derived from the grade-count total.")
            if enrollment is not None and students_graded is not None and students_graded > enrollment:
                errors.append(
                    f"Students graded ({students_graded}) exceeds enrollment ({enrollment})."
                )
            if not professors:
                warnings.append("No instructor is recorded for this offering.")
            if not grades or grade_total == 0:
                warnings.append("No grade distribution recorded.")
            if agp is None:
                warnings.append("AGP is not provided; it may be computed later from grade counts if possible.")
            verification_raw = str(original.get("verification_status") or "").strip().lower()
            verification = VERIFICATION_ALIASES.get(verification_raw, options.verification_status)
            source_value = (
                normalize_name(str(original.get("source") or "")) or options.source
            )

            exists_course = code in course_cache
            if code and not exists_course:
                if options.create_missing_courses:
                    new_courses.add(code)
                    if not title:
                        errors.append("A course title is required to create a new course.")
                else:
                    errors.append(
                        f"Course '{code}' is not in the catalogue. Enable 'Create missing "
                        "courses' or import the course first."
                    )
            elif exists_course and title and title != course_cache[code].title:
                warnings.append(
                    f"Existing course title '{course_cache[code].title}' will be kept."
                )
            for professor in professors:
                if professor.lower() not in professor_cache:
                    if options.create_missing_professors:
                        new_professors.add(professor)
                    else:
                        errors.append(
                            f"Professor '{professor}' is not in the catalogue. Enable "
                            "'Create missing professors' or add the professor first."
                        )

            key = (code, year or "", semester or "")
            if code and year and semester:
                if key in seen_keys:
                    duplicate_count += 1
                    is_duplicate = True
                    errors.append(
                        "Duplicate offering in this file (same course, academic year and semester)."
                    )
                elif key in offering_cache:
                    duplicate_count += 1
                    is_duplicate = True
                    warnings.append(
                        "An existing offering matches this term. "
                        + ("It will be updated." if options.update_existing else "It will be skipped.")
                    )
                seen_keys.add(key)

            fields = {
                "course_code": code,
                "course_title": title,
                "department": department,
                "professors": professors,
                "academic_year": year,
                "semester": semester,
                "enrollment": enrollment,
                "students_graded": students_graded,
                "agp": agp,
                "grades": grades,
                "source": source_value,
                "verification_status": verification,
            }
        elif options.import_type == "professors":
            name = clean_professor_name(str(original.get("name") or ""))
            if not name:
                errors.append("Professor name is missing.")
            department = normalize_name(str(original.get("department") or "")) or options.default_department
            if name.lower() in professor_cache:
                duplicate_count += 1
                is_duplicate = True
                warnings.append(
                    "Professor already exists. "
                    + ("Department will be updated." if options.update_existing else "It will be skipped.")
                )
            elif name:
                new_professors.add(name)
            fields = {"name": name, "department": department}
        else:
            code = normalize_course_code(str(original.get("code") or ""))
            title = normalize_name(str(original.get("title") or ""))
            department = normalize_name(str(original.get("department") or "")) or options.default_department
            if not code:
                errors.append("Course code is missing.")
            if not title:
                errors.append("Course title is missing.")
            if code in course_cache:
                duplicate_count += 1
                is_duplicate = True
                warnings.append(
                    "Course already exists. "
                    + ("It will be updated." if options.update_existing else "It will be skipped.")
                )
            elif code:
                new_courses.add(code)
            fields = {"code": code, "title": title, "department": department}

        status = "error" if errors else "valid"
        if errors:
            error_count += 1
        else:
            valid_count += 1
        rows.append(
            {
                "row_number": row_number,
                "status": status,
                "fields": fields,
                "errors": errors,
                "warnings": warnings,
                "duplicate": is_duplicate,
            }
        )

    # Only advertise records that a valid row would actually create. A row that
    # fails validation is never committed, so it must not inflate these counts.
    valid_codes: set[str] = set()
    valid_professors: set[str] = set()
    for row in rows:
        if row["status"] != "valid":
            continue
        fields = row["fields"]
        code = fields.get("course_code") or fields.get("code")
        if code:
            valid_codes.add(str(code))
        name = fields.get("name")
        if name:
            valid_professors.add(str(name))
        for professor in fields.get("professors") or []:
            valid_professors.add(str(professor))

    summary = {
        "total_rows": len(df),
        "valid_rows": valid_count,
        "error_rows": error_count,
        "duplicate_rows": duplicate_count,
        "new_courses": sorted(code for code in new_courses if code in valid_codes),
        "new_professors": sorted(
            name for name in new_professors if name in valid_professors
        ),
        "columns": [str(column) for column in df.columns],
        "mapping": options.mapping,
        "import_type": options.import_type,
        "is_demo": options.is_demo,
        "reconcile_from_grades": options.reconcile_from_grades,
        "update_existing": options.update_existing,
    }
    return rows, summary


def _offering_snapshot(offering: CourseOffering) -> dict[str, Any]:
    return {
        "course_id": offering.course_id,
        "academic_year": offering.academic_year,
        "semester": offering.semester,
        "enrollment": offering.enrollment,
        "students_graded": offering.students_graded,
        "agp": offering.agp,
        "source": offering.source,
        "verification_status": offering.verification_status,
        "notes": offering.notes,
        "grades": {g.grade_label: g.count for g in offering.grades},
        "instructor_ids": [link.professor_id for link in offering.instructors],
    }


def _grades_summary(grades: dict[str, int]) -> dict[str, Any]:
    return {label: count for label, count in grades.items() if count > 0}


def commit_rows(
    db: Session,
    df: pd.DataFrame,
    options: ImportOptions,
    grade_labels: list[str],
    *,
    filename: str,
) -> dict[str, Any]:
    rows, preview_summary = validate_rows(db, df, options, grade_labels)
    is_demo = options.is_demo
    batch = ImportBatch(
        filename=filename,
        import_type=options.import_type,
        status="completed",
        is_demo=is_demo,
        rows_total=len(rows),
        mapping_json=options.mapping,
    )
    db.add(batch)
    db.flush()

    undo: dict[str, Any] = {
        "created_offerings": [],
        "created_courses": [],
        "created_professors": [],
        "updated_offerings": [],
        "updated_courses": [],
        "updated_professors": [],
    }
    imported = updated = skipped = failed = 0
    skipped_details: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    course_cache = {
        course.code: course for course in db.query(Course).filter(Course.is_demo == is_demo).all()
    }
    professor_cache = {
        prof.name.lower(): prof
        for prof in db.query(Professor).filter(Professor.is_demo == is_demo).all()
    }
    offering_cache: dict[tuple[str, str, str], CourseOffering] = {}
    if options.import_type == "offerings":
        for offering in db.query(CourseOffering).filter(CourseOffering.is_demo == is_demo).all():
            offering_cache[(offering.course.code, offering.academic_year, offering.semester)] = offering

    for row in rows:
        if row["errors"]:
            failed += 1
            skipped_details.append(
                {"row": row["row_number"], "reason": "Validation error", "details": row["errors"]}
            )
            continue
        fields = row["fields"]
        row_warnings = list(row["warnings"])
        if options.import_type == "offerings":
            key = (fields["course_code"], fields["academic_year"], fields["semester"])
            existing_offering = offering_cache.get(key)
            if existing_offering and not options.update_existing:
                skipped += 1
                skipped_details.append(
                    {
                        "row": row["row_number"],
                        "reason": "Existing offering skipped",
                        "details": [f"{fields['course_code']} {fields['academic_year']} {fields['semester']}"],
                    }
                )
                continue
            if (
                fields["course_code"] not in course_cache
                and not options.create_missing_courses
            ):
                failed += 1
                skipped_details.append(
                    {
                        "row": row["row_number"],
                        "reason": "Missing course",
                        "details": [
                            f"Course {fields['course_code']} does not exist and creating "
                            "missing courses is disabled."
                        ],
                    }
                )
                continue
            missing_professors = [
                name
                for name in fields["professors"]
                if name.lower() not in professor_cache
            ]
            if missing_professors and not options.create_missing_professors:
                failed += 1
                skipped_details.append(
                    {
                        "row": row["row_number"],
                        "reason": "Missing professor",
                        "details": [
                            "Instructors not found and creating missing professors is "
                            "disabled: " + ", ".join(missing_professors)
                        ],
                    }
                )
                continue
            course = course_cache.get(fields["course_code"])
            if course is None:
                if not fields["course_title"]:
                    failed += 1
                    skipped_details.append(
                        {"row": row["row_number"], "reason": "Missing course title for new course"}
                    )
                    continue
                course = Course(
                    code=fields["course_code"],
                    title=fields["course_title"],
                    department=fields["department"],
                    is_demo=is_demo,
                    notes=f"Created by import batch #{batch.id}.",
                )
                db.add(course)
                db.flush()
                course_cache[course.code] = course
                undo["created_courses"].append(course.id)
            professors: list[Professor] = []
            for name in fields["professors"]:
                professor = professor_cache.get(name.lower())
                if professor is None:
                    professor = Professor(name=name, department=fields["department"], is_demo=is_demo)
                    db.add(professor)
                    db.flush()
                    professor_cache[name.lower()] = professor
                    undo["created_professors"].append(professor.id)
                professors.append(professor)
            if existing_offering:
                undo["updated_offerings"].append(
                    {"id": existing_offering.id, "before": _offering_snapshot(existing_offering)}
                )
                offering = existing_offering
                offering.enrollment = fields["enrollment"]
                offering.students_graded = fields["students_graded"]
                offering.agp = fields["agp"]
                offering.source = fields["source"]
                offering.verification_status = fields["verification_status"]
                offering.import_batch_id = batch.id
                offering.imported_at = datetime.now(timezone.utc)
                db.query(GradeDistribution).filter(
                    GradeDistribution.offering_id == offering.id
                ).delete(synchronize_session=False)
                db.query(OfferingInstructor).filter(
                    OfferingInstructor.offering_id == offering.id
                ).delete(synchronize_session=False)
                updated += 1
                action = "updated"
            else:
                offering = CourseOffering(
                    course_id=course.id,
                    academic_year=fields["academic_year"],
                    semester=fields["semester"],
                    enrollment=fields["enrollment"],
                    students_graded=fields["students_graded"],
                    agp=fields["agp"],
                    source=fields["source"],
                    verification_status=fields["verification_status"],
                    is_demo=is_demo,
                    import_batch_id=batch.id,
                )
                db.add(offering)
                db.flush()
                undo["created_offerings"].append(offering.id)
                offering_cache[key] = offering
                imported += 1
                action = "created"
            for label, count in fields["grades"].items():
                if count > 0:
                    db.add(
                        GradeDistribution(
                            offering_id=offering.id, grade_label=label, count=count
                        )
                    )
            for professor in professors:
                db.add(
                    OfferingInstructor(offering_id=offering.id, professor_id=professor.id)
                )
            db.flush()
            if row_warnings:
                warnings.append({"row": row["row_number"], "action": action, "warnings": row_warnings})
        elif options.import_type == "professors":
            name = fields["name"]
            professor = professor_cache.get(name.lower())
            if professor:
                if not options.update_existing:
                    skipped += 1
                    skipped_details.append(
                        {"row": row["row_number"], "reason": "Professor already exists", "details": [name]}
                    )
                    continue
                if fields["department"] and fields["department"] != professor.department:
                    undo["updated_professors"].append(
                        {"id": professor.id, "before": {"department": professor.department}}
                    )
                    professor.department = fields["department"]
                    updated += 1
                else:
                    skipped += 1
                    skipped_details.append(
                        {"row": row["row_number"], "reason": "No changes", "details": [name]}
                    )
                continue
            professor = Professor(name=name, department=fields["department"], is_demo=is_demo)
            db.add(professor)
            db.flush()
            professor_cache[name.lower()] = professor
            undo["created_professors"].append(professor.id)
            imported += 1
        else:
            course = course_cache.get(fields["code"])
            if course:
                if not options.update_existing:
                    skipped += 1
                    skipped_details.append(
                        {"row": row["row_number"], "reason": "Course already exists", "details": [fields["code"]]}
                    )
                    continue
                if fields["title"] != course.title or fields["department"] != course.department:
                    undo["updated_courses"].append(
                        {
                            "id": course.id,
                            "before": {
                                "title": course.title,
                                "department": course.department,
                            },
                        }
                    )
                    course.title = fields["title"]
                    course.department = fields["department"]
                    updated += 1
                else:
                    skipped += 1
                    skipped_details.append(
                        {"row": row["row_number"], "reason": "No changes", "details": [fields["code"]]}
                    )
                continue
            course = Course(
                code=fields["code"],
                title=fields["title"],
                department=fields["department"],
                is_demo=is_demo,
            )
            db.add(course)
            db.flush()
            course_cache[course.code] = course
            undo["created_courses"].append(course.id)
            imported += 1

    batch.rows_imported = imported
    batch.rows_updated = updated
    batch.rows_skipped = skipped
    batch.rows_failed = failed
    batch.summary_json = {
        **preview_summary,
        "imported": imported,
        "updated": updated,
        "skipped": skipped,
        "failed": failed,
        "skipped_details": skipped_details[:500],
        "warnings": warnings[:500],
        "warnings_count": len(warnings),
    }
    batch.undo_json = undo
    db.commit()
    return {
        "batch_id": batch.id,
        "status": "completed",
        "filename": filename,
        "import_type": options.import_type,
        "imported": imported,
        "updated": updated,
        "skipped": skipped,
        "failed": failed,
        "total": len(rows),
        "skipped_details": skipped_details,
        "warnings": warnings,
        "is_demo": is_demo,
    }


def revert_batch(db: Session, batch: ImportBatch) -> dict[str, Any]:
    if batch.reverted_at:
        raise ValueError("This import has already been reverted.")
    undo = batch.undo_json or {}
    removed_offerings = removed_courses = removed_professors = restored = 0
    for offering_id in undo.get("created_offerings", []):
        offering = db.get(CourseOffering, offering_id)
        if offering:
            db.delete(offering)
            removed_offerings += 1
    db.flush()
    for item in undo.get("updated_offerings", []):
        offering = db.get(CourseOffering, item["id"])
        if not offering:
            continue
        before = item["before"]
        offering.course_id = before["course_id"]
        offering.academic_year = before["academic_year"]
        offering.semester = before["semester"]
        offering.enrollment = before["enrollment"]
        offering.students_graded = before["students_graded"]
        offering.agp = before["agp"]
        offering.source = before["source"]
        offering.verification_status = before["verification_status"]
        offering.notes = before["notes"]
        db.query(GradeDistribution).filter(
            GradeDistribution.offering_id == offering.id
        ).delete(synchronize_session=False)
        db.query(OfferingInstructor).filter(
            OfferingInstructor.offering_id == offering.id
        ).delete(synchronize_session=False)
        for label, count in before.get("grades", {}).items():
            if count:
                db.add(GradeDistribution(offering_id=offering.id, grade_label=label, count=count))
        for professor_id in before.get("instructor_ids", []):
            if db.get(Professor, professor_id):
                db.add(OfferingInstructor(offering_id=offering.id, professor_id=professor_id))
        restored += 1
    for item in undo.get("updated_professors", []):
        professor = db.get(Professor, item["id"])
        if professor:
            for key, value in item["before"].items():
                setattr(professor, key, value)
            restored += 1
    for item in undo.get("updated_courses", []):
        course = db.get(Course, item["id"])
        if course:
            for key, value in item["before"].items():
                setattr(course, key, value)
            restored += 1
    db.flush()
    for professor_id in undo.get("created_professors", []):
        professor = db.get(Professor, professor_id)
        if professor and not db.query(OfferingInstructor).filter(
            OfferingInstructor.professor_id == professor_id
        ).first():
            db.delete(professor)
            removed_professors += 1
    db.flush()
    for course_id in undo.get("created_courses", []):
        course = db.get(Course, course_id)
        if course and not db.query(CourseOffering).filter(
            CourseOffering.course_id == course_id
        ).first():
            db.delete(course)
            removed_courses += 1
    batch.reverted_at = datetime.now(timezone.utc)
    batch.status = "reverted"
    db.commit()
    return {
        "status": "reverted",
        "batch_id": batch.id,
        "removed_offerings": removed_offerings,
        "removed_courses": removed_courses,
        "removed_professors": removed_professors,
        "restored_records": restored,
    }
