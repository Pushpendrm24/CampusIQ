"""Regenerate the fictional sample import files in this folder.

These files exist only to exercise the import wizard. Every course, professor
and number below is invented; nothing here is an IIT Kanpur record.

Usage:  .venv/bin/python samples/generate_samples.py
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent

GRADES = ["A*", "A", "B+", "B", "C+", "C", "D+", "D", "F"]

OFFERING_COLUMNS = [
    "course_code",
    "course_title",
    "department",
    "professor",
    "academic_year",
    "semester",
    "enrollment",
    "students_graded",
    "agp",
    *[f"grade_{label}" for label in GRADES],
    "source",
    "verification_status",
]

OFFERINGS = [
    {
        "course_code": "SMP101",
        "course_title": "Foundations of Sample Data",
        "department": "Sample Department",
        "professor": "Example Instructor One",
        "academic_year": "2025-26",
        "semester": "Odd",
        "enrollment": 60,
        "students_graded": 50,
        "grade_A*": 5,
        "grade_A": 10,
        "grade_B+": 12,
        "grade_B": 10,
        "grade_C+": 6,
        "grade_C": 4,
        "grade_D+": 2,
        "grade_D": 1,
        "grade_F": 0,
    },
    {
        "course_code": "SMP102",
        "course_title": "Applied Sample Analysis",
        "department": "Sample Department",
        "professor": "Example Instructor Two",
        "academic_year": "2025-26",
        "semester": "Odd",
        "enrollment": 45,
        "students_graded": 35,
        "grade_A*": 3,
        "grade_A": 6,
        "grade_B+": 8,
        "grade_B": 7,
        "grade_C+": 5,
        "grade_C": 3,
        "grade_D+": 2,
        "grade_D": 1,
        "grade_F": 0,
    },
    {
        "course_code": "SMP201",
        "course_title": "Sample Systems Studio",
        "department": "Sample Department",
        "professor": "Example Instructor Three; Example Instructor One",
        "academic_year": "2025-26",
        "semester": "Even",
        "enrollment": 30,
        "students_graded": 24,
        "grade_A*": 1,
        "grade_A": 4,
        "grade_B+": 5,
        "grade_B": 5,
        "grade_C+": 4,
        "grade_C": 3,
        "grade_D+": 1,
        "grade_D": 1,
        "grade_F": 0,
    },
]

COURSES = [
    {
        "code": "SMP101",
        "title": "Foundations of Sample Data",
        "department": "Sample Department",
    },
    {
        "code": "SMP102",
        "title": "Applied Sample Analysis",
        "department": "Sample Department",
    },
    {
        "code": "SMP201",
        "title": "Sample Systems Studio",
        "department": "Sample Department",
    },
]

PROFESSORS = [
    {"name": "Example Instructor One", "department": "Sample Department"},
    {"name": "Example Instructor Two", "department": "Sample Department"},
    {"name": "Example Instructor Three", "department": "Sample Department"},
]

DISCLAIMER = [
    "FICTIONAL SAMPLE — not real IIT Kanpur data.",
    "Use these rows to try the CampusIQ import wizard, then revert the import.",
    "Every code, name and number here was invented for interface testing.",
    "Do not present these records as official or verified information.",
]


def _offerings_frame() -> pd.DataFrame:
    frame = pd.DataFrame(OFFERINGS, columns=OFFERING_COLUMNS)
    frame["agp"] = ""
    frame["source"] = "SAMPLE FILE — fictional data for import-wizard testing"
    frame["verification_status"] = "unverified"
    return frame


def _write_csv(frame: pd.DataFrame, filename: str) -> None:
    frame.to_csv(ROOT / filename, index=False, encoding="utf-8-sig")


def _write_xlsx(frame: pd.DataFrame, filename: str, title: str) -> None:
    with pd.ExcelWriter(ROOT / filename, engine="openpyxl") as writer:
        frame.to_excel(writer, sheet_name=title, index=False)
        pd.DataFrame([[line] for line in DISCLAIMER]).to_excel(
            writer, sheet_name="Read me first", index=False, header=False
        )


def main() -> None:
    offerings = _offerings_frame()
    courses = pd.DataFrame(COURSES)
    professors = pd.DataFrame(PROFESSORS)

    _write_csv(offerings, "offerings_sample.csv")
    _write_csv(courses, "courses_sample.csv")
    _write_csv(professors, "professors_sample.csv")
    _write_xlsx(offerings, "offerings_sample.xlsx", "Offerings")
    _write_xlsx(courses, "courses_sample.xlsx", "Courses")
    _write_xlsx(professors, "professors_sample.xlsx", "Professors")

    tally = offerings[[f"grade_{label}" for label in GRADES]].sum(axis=1)
    assert (tally == offerings["students_graded"]).all(), "grade counts must match"
    assert (offerings["students_graded"] <= offerings["enrollment"]).all()
    print(f"Wrote 6 sample files to {ROOT}")


if __name__ == "__main__":
    main()
