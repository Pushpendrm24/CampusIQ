from __future__ import annotations

import io
import zipfile

import pymupdf
import pytest
from PIL import Image
from pypdf import PdfReader

CSV_HEADER = (
    "Code,Title,Year,Sem,Professor,Enrollment,Graded,AGP,A,B\n"
)
CSV_ROWS = (
    "TST300,Data Structures,2025-26,Odd,Prof Ada,50,20,,10,10\n"
    "TST301,Algorithms,2025-26,Even,Prof Babbage,40,10,,5,5\n"
    "TST102,,,Odd,,,,\n"
)
MAPPING = {
    "Code": "course_code",
    "Title": "course_title",
    "Year": "academic_year",
    "Sem": "semester",
    "Professor": "professor",
    "Enrollment": "enrollment",
    "Graded": "students_graded",
    "AGP": "agp",
    "A": "grade:A",
    "B": "grade:B",
}


def _offerings_csv() -> bytes:
    return (CSV_HEADER + CSV_ROWS).encode()


def _upload(client, content: bytes, filename: str = "offerings.csv"):
    return client.post(
        "/api/imports/upload",
        files={"file": (filename, content, "text/csv")},
    )


def _options(**overrides):
    payload = {
        "import_type": "offerings",
        "mapping": dict(MAPPING),
        "create_missing_courses": True,
        "create_missing_professors": True,
        "update_existing": False,
        "reconcile_from_grades": False,
        "is_demo": False,
        "source": "Automated import test",
        "verification_status": "unverified",
        "default_department": "Test Department",
    }
    payload.update(overrides)
    return payload


def test_import_upload_preview_commit_and_revert(client):
    upload = _upload(client, _offerings_csv())
    assert upload.status_code == 200, upload.text
    uploaded = upload.json()
    assert uploaded["row_count"] == 3
    assert {"Code", "Title", "Year", "Sem"} <= set(uploaded["columns"])
    assert uploaded["detected"]["offerings"]["Code"] == "course_code"
    file_id = uploaded["file_id"]

    preview = client.post(
        "/api/imports/preview",
        json={"file_id": file_id, "options": _options()},
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    summary = body["summary"]
    assert summary["total_rows"] == 3
    assert summary["valid_rows"] == 2
    assert summary["error_rows"] == 1
    assert summary["new_courses"] == ["TST300", "TST301"]
    # Invalid rows must not advertise records they cannot create.
    assert "TST102" not in summary["new_courses"]
    assert summary["new_professors"] == ["Ada", "Babbage"]
    assert body["has_errors"] is True and body["can_commit"] is True
    assert body["error_rows_count"] == 1
    invalid_row = body["error_rows"][0]
    assert invalid_row["row_number"] == 4
    assert any("Academic year" in message for message in invalid_row["errors"])
    assert any("title" in message.lower() for message in invalid_row["errors"])

    unconfirmed = client.post(
        "/api/imports/commit",
        json={"file_id": file_id, "options": _options(), "confirm": False},
    )
    assert unconfirmed.status_code == 400

    commit = client.post(
        "/api/imports/commit",
        json={"file_id": file_id, "options": _options(), "confirm": True},
    )
    assert commit.status_code == 200, commit.text
    result = commit.json()
    assert result["imported"] == 2
    assert result["failed"] == 1
    assert result["total"] == 3
    batch_id = result["batch_id"]

    courses = client.get("/api/courses", params={"mode": "real", "page_size": 100}).json()
    codes = {item["code"] for item in courses["items"]}
    assert {"TST300", "TST301"} <= codes
    assert "TST102" not in codes

    course = next(item for item in courses["items"] if item["code"] == "TST300")
    detail = client.get(f"/api/courses/{course['id']}").json()
    offering = detail["offerings"][0]
    assert offering["students_graded"] == 20
    assert offering["computed_agp"] == pytest.approx(9.0)
    assert offering["source"] == "Automated import test"
    assert offering["instructors"][0]["name"] == "Ada"

    history = client.get("/api/imports/history", params={"mode": "real"}).json()
    entry = next(item for item in history["items"] if item["id"] == batch_id)
    assert entry["status"] == "completed"
    assert entry["can_revert"] is True

    reverted = client.post(f"/api/imports/history/{batch_id}/revert")
    assert reverted.status_code == 200, reverted.text
    stats = reverted.json()
    assert stats["removed_offerings"] == 2
    assert stats["removed_courses"] == 2
    assert stats["removed_professors"] == 2

    courses = client.get("/api/courses", params={"mode": "real", "page_size": 100}).json()
    assert not any(item["code"] in {"TST300", "TST301"} for item in courses["items"])
    professors = client.get(
        "/api/professors", params={"mode": "real", "page_size": 100}
    ).json()
    assert not any(item["name"] in {"Ada", "Babbage"} for item in professors["items"])

    # Reverting twice is an explicit error, never a silent no-op.
    again = client.post(f"/api/imports/history/{batch_id}/revert")
    assert again.status_code == 400


def test_import_duplicate_detection_and_grade_reconciliation(client):
    upload = _upload(client, _offerings_csv())
    file_id = upload.json()["file_id"]
    options = _options()

    first = client.post(
        "/api/imports/commit",
        json={"file_id": file_id, "options": options, "confirm": True},
    )
    assert first.status_code == 200, first.text
    batch_id = first.json()["batch_id"]

    duplicate_upload = _upload(client, _offerings_csv())
    duplicate_id = duplicate_upload.json()["file_id"]
    preview = client.post(
        "/api/imports/preview",
        json={"file_id": duplicate_id, "options": options},
    ).json()
    assert preview["duplicate_rows_count"] >= 2
    assert preview["summary"]["valid_rows"] == 2
    skipped = client.post(
        "/api/imports/commit",
        json={"file_id": duplicate_id, "options": options, "confirm": True},
    )
    assert skipped.status_code == 200, skipped.text
    assert skipped.json()["imported"] == 0
    assert skipped.json()["skipped"] == 2

    # Grade counts disagree with students_graded: rejected by default.
    mismatch_csv = (
        "Code,Title,Year,Sem,Graded,A,B\n"
        "TST310,Discrete Math,2025-26,Odd,100,10,10\n"
    ).encode()
    mismatch_upload = _upload(client, mismatch_csv)
    mismatch_options = _options(
        mapping={
            "Code": "course_code",
            "Title": "course_title",
            "Year": "academic_year",
            "Sem": "semester",
            "Graded": "students_graded",
            "A": "grade:A",
            "B": "grade:B",
        }
    )
    mismatch = client.post(
        "/api/imports/preview",
        json={"file_id": mismatch_upload.json()["file_id"], "options": mismatch_options},
    ).json()
    assert mismatch["error_rows_count"] == 1
    assert any("total" in message.lower() for message in mismatch["error_rows"][0]["errors"])

    reconcile_options = _options(
        mapping=mismatch_options["mapping"],
        reconcile_from_grades=True,
    )
    reconciled = client.post(
        "/api/imports/preview",
        json={
            "file_id": mismatch_upload.json()["file_id"],
            "options": reconcile_options,
        },
    ).json()
    assert reconciled["error_rows_count"] == 0
    assert reconciled["rows"][0]["warnings"]
    assert reconciled["rows"][0]["fields"]["students_graded"] == 20

    assert client.post(f"/api/imports/history/{batch_id}/revert").status_code == 200


def test_import_rejects_bad_files_and_missing_mapping(client):
    assert _upload(client, b"", "empty.csv").status_code == 400
    assert _upload(client, b"data", "notes.txt").status_code == 400

    upload = _upload(client, _offerings_csv())
    file_id = upload.json()["file_id"]

    incomplete = _options()
    incomplete["mapping"] = {"Code": "course_code"}
    preview = client.post(
        "/api/imports/preview",
        json={"file_id": file_id, "options": incomplete},
    )
    assert preview.status_code == 400
    assert "required field" in preview.json()["detail"].lower()

    assert client.get("/api/imports/files/not-a-real-id").status_code == 400
    assert client.get("/api/imports/files/" + "0" * 32).status_code == 404


def test_import_respects_create_missing_toggles(client):
    csv_content = (
        "Code,Title,Year,Sem,Professor,Graded,A,B\n"
        "TST320,Control Systems,2025-26,Odd,Prof Noether,2,1,1\n"
    ).encode()
    upload = _upload(client, csv_content)
    file_id = upload.json()["file_id"]

    no_courses = _options(create_missing_courses=False)
    preview = client.post(
        "/api/imports/preview",
        json={"file_id": file_id, "options": no_courses},
    ).json()
    assert preview["error_rows_count"] == 1
    assert any(
        "Create missing courses" in message
        for message in preview["error_rows"][0]["errors"]
    )
    assert preview["summary"]["new_courses"] == []

    no_professors = _options(create_missing_professors=False)
    preview = client.post(
        "/api/imports/preview",
        json={"file_id": file_id, "options": no_professors},
    ).json()
    assert preview["error_rows_count"] == 1
    assert any(
        "Create missing professors" in message
        for message in preview["error_rows"][0]["errors"]
    )
    assert preview["summary"]["new_professors"] == []

    # Commit re-checks the flags even if a caller bypasses the preview.
    commit = client.post(
        "/api/imports/commit",
        json={"file_id": file_id, "options": no_courses, "confirm": True},
    )
    assert commit.status_code == 200, commit.text
    assert commit.json()["imported"] == 0
    assert commit.json()["failed"] == 1
    real = client.get("/api/courses", params={"mode": "real", "q": "TST320"}).json()
    assert real["total"] == 0


def test_import_templates(client):
    csv_template = client.get("/api/imports/template/offerings.csv")
    assert csv_template.status_code == 200
    assert csv_template.headers["content-type"].startswith("text/csv")
    header = csv_template.text.splitlines()[0]
    assert "course_code" in header and "academic_year" in header

    xlsx_template = client.get("/api/imports/template/offerings.xlsx")
    assert xlsx_template.status_code == 200
    assert xlsx_template.content.startswith(b"PK")

    assert client.get("/api/imports/template/unknown.csv").status_code == 404
    assert client.get("/api/imports/template/courses.json").status_code == 404


def _pdf_bytes(text: str) -> bytes:
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text((72, 72), text)
    content = document.tobytes()
    document.close()
    return content


def _png_bytes(size=(64, 48), color=(32, 96, 200)) -> bytes:
    image = Image.new("RGB", size, color)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    image.close()
    return buffer.getvalue()


def test_sample_offerings_file_is_importable(client):
    from pathlib import Path

    sample = Path(__file__).resolve().parents[2] / "samples" / "offerings_sample.csv"
    assert sample.exists(), "run samples/generate_samples.py"

    upload = _upload(client, sample.read_bytes(), "offerings_sample.csv")
    assert upload.status_code == 200, upload.text
    uploaded = upload.json()
    mapping = uploaded["detected"]["offerings"]
    options = _options(mapping=mapping, source="Sample import test")

    preview = client.post(
        "/api/imports/preview",
        json={"file_id": uploaded["file_id"], "options": options},
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["summary"]["total_rows"] == 3
    assert body["summary"]["error_rows"] == 0
    assert body["summary"]["valid_rows"] == 3

    commit = client.post(
        "/api/imports/commit",
        json={"file_id": uploaded["file_id"], "options": options, "confirm": True},
    )
    assert commit.status_code == 200, commit.text
    result = commit.json()
    assert result["imported"] == 3
    assert result["failed"] == 0

    assert client.post(f"/api/imports/history/{result['batch_id']}/revert").status_code == 200
    professors = client.get(
        "/api/professors", params={"mode": "real", "page_size": 100}
    ).json()
    assert not any(item["name"].startswith("Example Instructor") for item in professors["items"])


def test_file_pdf_operations(client):
    first = _pdf_bytes("First")
    second = _pdf_bytes("Second")

    merged = client.post(
        "/api/files/pdf/merge",
        files=[
            ("files", ("one.pdf", first, "application/pdf")),
            ("files", ("two.pdf", second, "application/pdf")),
        ],
    )
    assert merged.status_code == 200, merged.text
    assert merged.content.startswith(b"%PDF")
    assert len(PdfReader(io.BytesIO(merged.content)).pages) == 2

    split_single = client.post(
        "/api/files/pdf/split",
        files={"file": ("one.pdf", first, "application/pdf")},
        data={"ranges": "1"},
    )
    assert split_single.status_code == 200
    assert len(PdfReader(io.BytesIO(split_single.content)).pages) == 1

    split_zip = client.post(
        "/api/files/pdf/split",
        files={"file": ("doc.pdf", merged.content, "application/pdf")},
        data={"ranges": "1-2"},
    )
    assert split_zip.status_code == 200
    assert split_zip.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(split_zip.content)) as archive:
        assert len(archive.namelist()) == 1

    compressed = client.post(
        "/api/files/pdf/compress",
        files={"file": ("doc.pdf", merged.content, "application/pdf")},
        data={"quality": "strong"},
    )
    assert compressed.status_code == 200
    assert compressed.content.startswith(b"%PDF")

    images = client.post(
        "/api/files/pdf/images",
        files={"file": ("doc.pdf", first, "application/pdf")},
        data={"format": "png", "dpi": "96"},
    )
    assert images.status_code == 200
    with zipfile.ZipFile(io.BytesIO(images.content)) as archive:
        names = archive.namelist()
        assert len(names) == 1
        assert Image.open(io.BytesIO(archive.read(names[0]))).format == "PNG"

    bad = client.post(
        "/api/files/pdf/split",
        files={"file": ("bad.pdf", b"this is not a pdf", "application/pdf")},
        data={"ranges": "1"},
    )
    assert bad.status_code == 400


def test_public_file_processing_works_without_database_access(public_client):
    pdf = _pdf_bytes("Public temporary processing")
    response = public_client.post(
        "/api/files/pdf/compress",
        files={"file": ("document.pdf", pdf, "application/pdf")},
    )
    assert response.status_code == 200
    assert response.content.startswith(b"%PDF")


def test_file_image_operations(client):
    png = _png_bytes()

    as_pdf = client.post(
        "/api/files/images/pdf",
        files=[("files", ("one.png", png, "image/png"))],
    )
    assert as_pdf.status_code == 200
    assert as_pdf.content.startswith(b"%PDF")
    assert len(PdfReader(io.BytesIO(as_pdf.content)).pages) == 1

    resized = client.post(
        "/api/files/image/process",
        files={"file": ("one.png", png, "image/png")},
        data={"action": "resize", "width": "32"},
    )
    assert resized.status_code == 200
    resized_image = Image.open(io.BytesIO(resized.content))
    assert resized_image.format == "PNG"
    assert resized_image.size == (32, 24)

    oversized_resize = client.post(
        "/api/files/image/process",
        files={"file": ("one.png", png, "image/png")},
        data={"action": "resize", "width": "10000"},
    )
    assert oversized_resize.status_code == 400

    converted = client.post(
        "/api/files/image/process",
        files={"file": ("one.png", png, "image/png")},
        data={"action": "convert", "format": "jpeg", "quality": "70"},
    )
    assert converted.status_code == 200
    assert converted.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(converted.content)).format == "JPEG"

    compressed = client.post(
        "/api/files/image/process",
        files={"file": ("one.png", png, "image/png")},
        data={"action": "compress", "quality": "60"},
    )
    assert compressed.status_code == 200
    # Compression writes an optimized JPEG unless a format is requested.
    assert compressed.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(compressed.content)).format == "JPEG"

    assert (
        client.post(
            "/api/files/image/process",
            files={"file": ("one.png", png, "image/png")},
            data={"action": "resize"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/files/image/process",
            files={"file": ("one.png", png, "image/png")},
            data={"action": "rotate"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/files/image/process",
            files={"file": ("bad.png", b"not an image", "image/png")},
            data={"action": "compress"},
        ).status_code
        == 400
    )
