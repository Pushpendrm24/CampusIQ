from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SEMESTERS = ("Odd", "Even", "Summer")
VERIFICATION_STATES = ("unverified", "partial", "verified")


def normalize_course_code(value: str) -> str:
    return re.sub(r"\s+", "", value).upper()


def normalize_name(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def normalize_academic_year(value: str) -> str:
    raw = str(value).strip()
    match = re.fullmatch(r"(\d{4})\s*[-/]\s*(\d{2,4})", raw)
    if match:
        start = match.group(1)
        end_part = match.group(2)
        end = end_part[-2:]
        expected = str(int(start) + 1)[-2:]
        if end != expected:
            raise ValueError(
                f"Academic year must span consecutive years (for example {start}-{expected})."
            )
        return f"{start}-{end}"
    if re.fullmatch(r"\d{4}", raw):
        return f"{raw}-{str(int(raw) + 1)[-2:]}"
    raise ValueError("Academic year must look like 2024-25 or 2024.")


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class CourseBase(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    title: str = Field(min_length=1, max_length=255)
    department: str | None = Field(default=None, max_length=120)
    notes: str | None = None

    @field_validator("code")
    @classmethod
    def clean_code(cls, value: str) -> str:
        cleaned = normalize_course_code(value)
        if not cleaned:
            raise ValueError("Course code cannot be blank.")
        return cleaned

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = normalize_name(value)
        if not cleaned:
            raise ValueError("Course title cannot be blank.")
        return cleaned

    @field_validator("department")
    @classmethod
    def clean_department(cls, value: str | None) -> str | None:
        return normalize_name(value) if value else None


class CourseCreate(CourseBase):
    is_demo: bool = False


class CourseUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=32)
    title: str | None = Field(default=None, min_length=1, max_length=255)
    department: str | None = Field(default=None, max_length=120)
    notes: str | None = None

    @field_validator("code")
    @classmethod
    def clean_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = normalize_course_code(value)
        if not cleaned:
            raise ValueError("Course code cannot be blank.")
        return cleaned

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = normalize_name(value)
        if not cleaned:
            raise ValueError("Course title cannot be blank.")
        return cleaned


class ProfessorBase(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    department: str | None = Field(default=None, max_length=120)
    notes: str | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = normalize_name(value)
        if not cleaned:
            raise ValueError("Professor name cannot be blank.")
        return cleaned

    @field_validator("department")
    @classmethod
    def clean_department(cls, value: str | None) -> str | None:
        return normalize_name(value) if value else None


class ProfessorCreate(ProfessorBase):
    is_demo: bool = False


class ProfessorUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    department: str | None = Field(default=None, max_length=120)
    notes: str | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = normalize_name(value)
        if not cleaned:
            raise ValueError("Professor name cannot be blank.")
        return cleaned


class GradeCount(BaseModel):
    label: str = Field(min_length=1, max_length=16)
    count: int = Field(ge=0)

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        return value.strip()


class OfferingInput(BaseModel):
    course_id: int
    academic_year: str
    semester: Literal["Odd", "Even", "Summer"]
    enrollment: int | None = Field(default=None, ge=0)
    students_graded: int | None = Field(default=None, ge=0)
    agp: float | None = Field(default=None, ge=0, le=10)
    source: str = Field(default="Manual entry", max_length=255)
    verification_status: Literal["unverified", "partial", "verified"] = "unverified"
    notes: str | None = None
    instructor_ids: list[int] = Field(default_factory=list)
    grades: list[GradeCount] = Field(default_factory=list)
    is_demo: bool = False

    @field_validator("academic_year")
    @classmethod
    def clean_year(cls, value: str) -> str:
        return normalize_academic_year(value)

    @field_validator("source")
    @classmethod
    def clean_source(cls, value: str) -> str:
        cleaned = normalize_name(value)
        return cleaned or "Manual entry"

    @model_validator(mode="after")
    def check_reconciliation(self) -> OfferingInput:
        labels = [g.label for g in self.grades]
        if len(labels) != len(set(labels)):
            raise ValueError("Duplicate grade labels are not allowed.")
        grade_total = sum(g.count for g in self.grades)
        if self.students_graded is not None and grade_total and grade_total != self.students_graded:
            raise ValueError(
                f"Grade counts total {grade_total}, which does not match students graded "
                f"({self.students_graded})."
            )
        if (
            self.enrollment is not None
            and self.students_graded is not None
            and self.students_graded > self.enrollment
        ):
            raise ValueError("Students graded cannot exceed enrollment.")
        return self


class OfferingPatch(BaseModel):
    course_id: int | None = None
    academic_year: str | None = None
    semester: Literal["Odd", "Even", "Summer"] | None = None
    enrollment: int | None = Field(default=None, ge=0)
    students_graded: int | None = Field(default=None, ge=0)
    agp: float | None = Field(default=None, ge=0, le=10)
    source: str | None = Field(default=None, max_length=255)
    verification_status: Literal["unverified", "partial", "verified"] | None = None
    notes: str | None = None
    instructor_ids: list[int] | None = None
    grades: list[GradeCount] | None = None

    @field_validator("academic_year")
    @classmethod
    def clean_year(cls, value: str | None) -> str | None:
        return normalize_academic_year(value) if value is not None else None


class FeedbackCreate(BaseModel):
    offering_id: int | None = None
    professor_id: int | None = None
    course_code: str | None = Field(default=None, max_length=32)
    professor_name: str | None = Field(default=None, max_length=255)
    title: str = Field(default="Personal note", max_length=255)
    personal_notes: str = ""
    difficulty: int | None = Field(default=None, ge=1, le=5)
    workload_hours: float | None = Field(default=None, ge=0)
    recommendation: str | None = None


class FeedbackUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    personal_notes: str | None = None
    difficulty: int | None = Field(default=None, ge=1, le=5)
    workload_hours: float | None = Field(default=None, ge=0)
    recommendation: str | None = None


class NoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    content: str = ""
    tags: str | None = Field(default=None, max_length=255)
    pinned: bool = False


class NoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    content: str | None = None
    tags: str | None = Field(default=None, max_length=255)
    pinned: bool | None = None


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str | None = None
    category: Literal["task", "assignment", "exam"] = "task"
    course_code: str | None = Field(default=None, max_length=32)
    due_date: date | None = None
    due_time: str | None = Field(default=None, max_length=10)
    priority: Literal["low", "medium", "high"] = "medium"
    done: bool = False


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    category: Literal["task", "assignment", "exam"] | None = None
    course_code: str | None = Field(default=None, max_length=32)
    due_date: date | None = None
    due_time: str | None = Field(default=None, max_length=10)
    priority: Literal["low", "medium", "high"] | None = None
    done: bool | None = None


class BlockCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    block_date: date
    start_time: str = Field(default="09:00", max_length=10)
    end_time: str = Field(default="10:00", max_length=10)
    category: Literal["study", "class", "personal", "break", "other"] = "study"
    color: str | None = Field(default=None, max_length=16)


class BlockUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    block_date: date | None = None
    start_time: str | None = Field(default=None, max_length=10)
    end_time: str | None = Field(default=None, max_length=10)
    category: Literal["study", "class", "personal", "break", "other"] | None = None
    color: str | None = Field(default=None, max_length=16)


class StudySessionCreate(BaseModel):
    subject: str = Field(min_length=1, max_length=255)
    course_code: str | None = Field(default=None, max_length=32)
    minutes: int = Field(default=30, gt=0, le=1440)
    session_date: date
    notes: str | None = None


class AttendanceCreate(BaseModel):
    course_code: str = Field(min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    held: int = Field(default=0, ge=0)
    attended: int = Field(default=0, ge=0)
    target_percentage: float = Field(default=80.0, ge=0, le=100)


class AttendanceUpdate(BaseModel):
    course_code: str | None = Field(default=None, min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    held: int | None = Field(default=None, ge=0)
    attended: int | None = Field(default=None, ge=0)
    target_percentage: float | None = Field(default=None, ge=0, le=100)


class TimetableCreate(BaseModel):
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    start_time: str = Field(max_length=10)
    end_time: str = Field(max_length=10)
    course_code: str = Field(min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    location: str | None = Field(default=None, max_length=120)
    kind: Literal["lecture", "lab", "tutorial", "other"] = "lecture"


class TimetableUpdate(BaseModel):
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] | None = None
    start_time: str | None = Field(default=None, max_length=10)
    end_time: str | None = Field(default=None, max_length=10)
    course_code: str | None = Field(default=None, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    location: str | None = Field(default=None, max_length=120)
    kind: Literal["lecture", "lab", "tutorial", "other"] | None = None


class SemesterRecordCreate(BaseModel):
    academic_year: str
    semester: Literal["Odd", "Even", "Summer"]
    course_code: str = Field(min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    credits: float = Field(default=9.0, gt=0, le=100)
    grade: str = Field(min_length=1, max_length=16)
    include_in_cpi: bool = True

    @field_validator("academic_year")
    @classmethod
    def clean_year(cls, value: str) -> str:
        return normalize_academic_year(value)


class SemesterRecordUpdate(BaseModel):
    academic_year: str | None = None
    semester: Literal["Odd", "Even", "Summer"] | None = None
    course_code: str | None = Field(default=None, min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    credits: float | None = Field(default=None, gt=0, le=100)
    grade: str | None = Field(default=None, min_length=1, max_length=16)
    include_in_cpi: bool | None = None

    @field_validator("academic_year")
    @classmethod
    def clean_year(cls, value: str | None) -> str | None:
        return normalize_academic_year(value) if value is not None else None


class PlannedCourseCreate(BaseModel):
    term: str = Field(min_length=1, max_length=40)
    course_code: str = Field(min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    credits: float = Field(default=9.0, gt=0, le=100)
    category: str = Field(default="core", max_length=40)
    notes: str | None = None


class PlannedCourseUpdate(BaseModel):
    term: str | None = Field(default=None, min_length=1, max_length=40)
    course_code: str | None = Field(default=None, min_length=1, max_length=32)
    course_name: str | None = Field(default=None, max_length=255)
    credits: float | None = Field(default=None, gt=0, le=100)
    category: str | None = Field(default=None, max_length=40)
    notes: str | None = None


class PomodoroCreate(BaseModel):
    label: str = Field(default="Focus session", max_length=255)
    minutes: int = Field(default=25, gt=0, le=180)


class CalculationRequest(BaseModel):
    kind: Literal["spi", "cpi", "weighted"]
    title: str | None = None
    entries: list[dict[str, Any]]
    previous_credits: float | None = Field(default=None, ge=0)
    previous_cpi: float | None = Field(default=None, ge=0, le=100)
    save: bool = False


class GradeScaleUpdate(BaseModel):
    grade_scale: list[dict[str, Any]]
    classification_thresholds: dict[str, Any] | None = None


class ProfileUpdate(BaseModel):
    name: str = Field(default="", max_length=120)
    roll_number: str = Field(default="", max_length=40)
    department: str = Field(default="", max_length=120)
    program: str = Field(default="IIT Kanpur", max_length=120)


class AppearanceUpdate(BaseModel):
    theme: Literal["dark", "light", "system"] = "dark"
    sidebar_mode: Literal["expanded", "collapsed"] = "expanded"
    reduce_motion: bool = False


class ImportOptions(BaseModel):
    import_type: Literal["offerings", "courses", "professors"] = "offerings"
    mapping: dict[str, str | None]
    create_missing_courses: bool = True
    create_missing_professors: bool = True
    update_existing: bool = False
    reconcile_from_grades: bool = False
    is_demo: bool = False
    source: str = Field(default="Imported file", max_length=255)
    verification_status: Literal["unverified", "partial", "verified"] = "unverified"
    default_department: str | None = Field(default=None, max_length=120)


class ImportPreviewRequest(BaseModel):
    file_id: str
    options: ImportOptions
    sheet: str | None = None


class ImportCommitRequest(ImportPreviewRequest):
    confirm: bool = True


class BackupRestoreRequest(BaseModel):
    filename: str


class ViewTrackRequest(BaseModel):
    kind: Literal["course", "professor"]
    ref_id: int
    label: str = Field(min_length=1, max_length=255)


class SearchRecentRequest(BaseModel):
    query: str = Field(min_length=1, max_length=255)


class PdfSplitOptions(BaseModel):
    ranges: str = Field(default="1", description="Page ranges like 1-3,5,7-9")


class ImageProcessOptions(BaseModel):
    action: Literal["compress", "resize", "convert"]
    format: Literal["JPEG", "PNG", "WEBP"] | None = None
    quality: int = Field(default=80, ge=1, le=100)
    width: int | None = Field(default=None, ge=1, le=10000)
    height: int | None = Field(default=None, ge=1, le=10000)


class CompareRequest(BaseModel):
    professor_ids: list[int] = Field(min_length=2, max_length=6)
