from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path
from typing import Iterable

import pymupdf
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image, ImageOps, UnidentifiedImageError
from pypdf import PdfReader, PdfWriter

router = APIRouter(prefix="/api/files", tags=["file-tools"])

PDF_LIMIT = 30 * 1024 * 1024
IMAGE_LIMIT = 20 * 1024 * 1024
TOTAL_LIMIT = 120 * 1024 * 1024
MAX_FILES = 30
MAX_PAGES = 300
MAX_IMAGE_PIXELS = 50_000_000
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


def _safe_stem(filename: str, fallback: str = "document") -> str:
    stem = Path(filename or fallback).stem
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
    return cleaned[:80] or fallback


def _disposition(filename: str) -> dict[str, str]:
    ascii_name = re.sub(r"[^A-Za-z0-9._-]+", "_", filename)
    return {"Content-Disposition": f'attachment; filename="{ascii_name}"'}


async def _read_limited(file: UploadFile, limit: int, label: str) -> bytes:
    content = await file.read(limit + 1)
    if not content:
        raise HTTPException(status_code=400, detail=f"{label} is empty.")
    if len(content) > limit:
        raise HTTPException(
            status_code=413,
            detail=f"{label} exceeds the {limit // (1024 * 1024)} MB limit.",
        )
    return content


async def _read_pdf(file: UploadFile) -> tuple[bytes, str]:
    content = await _read_limited(file, PDF_LIMIT, "PDF file")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="This file is not a valid PDF.")
    return content, _safe_stem(file.filename or "document")


async def _read_image(file: UploadFile) -> tuple[bytes, str]:
    content = await _read_limited(file, IMAGE_LIMIT, "Image")
    try:
        with Image.open(io.BytesIO(content)) as probe:
            probe.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(status_code=400, detail="Unsupported or invalid image file.") from exc
    return content, _safe_stem(file.filename or "image")


def _open_pdf(content: bytes) -> pymupdf.Document:
    try:
        document = pymupdf.open(stream=content, filetype="pdf")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Could not open the PDF.") from exc
    if document.page_count > MAX_PAGES:
        document.close()
        raise HTTPException(
            status_code=400,
            detail=f"PDF has more than the {MAX_PAGES}-page processing limit.",
        )
    return document


def _pypdf_reader(content: bytes) -> PdfReader:
    try:
        reader = PdfReader(io.BytesIO(content))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Could not read the PDF structure.") from exc
    if reader.is_encrypted:
        try:
            if not reader.decrypt(""):
                raise HTTPException(
                    status_code=400, detail="Password-protected PDFs are not supported."
                )
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=400, detail="Password-protected PDFs are not supported."
            ) from exc
    if len(reader.pages) > MAX_PAGES:
        raise HTTPException(status_code=400, detail=f"PDF exceeds {MAX_PAGES} pages.")
    return reader


@router.post("/pdf/merge")
async def merge_pdf(files: list[UploadFile] = File(...)) -> Response:
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="Select at least two PDF files to merge.")
    if len(files) > MAX_FILES:
        raise HTTPException(status_code=400, detail=f"A maximum of {MAX_FILES} files is supported.")
    writer = PdfWriter()
    total = 0
    first_name = "merged"
    for index, file in enumerate(files):
        content, stem = await _read_pdf(file)
        total += len(content)
        if total > TOTAL_LIMIT:
            raise HTTPException(status_code=413, detail="Combined PDF size exceeds the processing limit.")
        if index == 0:
            first_name = stem
        reader = _pypdf_reader(content)
        for page in reader.pages:
            writer.add_page(page)
    if len(writer.pages) > MAX_PAGES:
        raise HTTPException(status_code=400, detail=f"Merged PDF would exceed {MAX_PAGES} pages.")
    buffer = io.BytesIO()
    writer.write(buffer)
    return Response(
        content=buffer.getvalue(),
        media_type="application/pdf",
        headers=_disposition(f"{first_name}_merged.pdf"),
    )


def _parse_ranges(value: str, page_count: int) -> list[list[int]]:
    value = (value or "").strip()
    if not value or value.lower() == "all":
        return [[index] for index in range(page_count)]
    groups: list[list[int]] = []
    for chunk in value.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        match = re.fullmatch(r"(\d+)(?:\s*-\s*(\d+))?", chunk)
        if not match:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid page range '{chunk}'. Use values like 1-3,5.",
            )
        start = int(match.group(1))
        end = int(match.group(2) or start)
        if start < 1 or end < 1 or start > page_count or end > page_count:
            raise HTTPException(
                status_code=400,
                detail=f"Page range '{chunk}' is outside 1–{page_count}.",
            )
        if end < start:
            start, end = end, start
        groups.append(list(range(start - 1, end)))
    if not groups:
        raise HTTPException(status_code=400, detail="Provide at least one page range.")
    return groups


@router.post("/pdf/split")
async def split_pdf(
    file: UploadFile = File(...),
    ranges: str = Form(default=""),
) -> Response:
    content, stem = await _read_pdf(file)
    reader = _pypdf_reader(content)
    groups = _parse_ranges(ranges, len(reader.pages))
    if len(groups) == 1 and len(groups[0]) == 1:
        writer = PdfWriter()
        writer.add_page(reader.pages[groups[0][0]])
        buffer = io.BytesIO()
        writer.write(buffer)
        return Response(
            content=buffer.getvalue(),
            media_type="application/pdf",
            headers=_disposition(f"{stem}_page_{groups[0][0] + 1}.pdf"),
        )
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for group in groups:
            writer = PdfWriter()
            for page_index in group:
                writer.add_page(reader.pages[page_index])
            buffer = io.BytesIO()
            writer.write(buffer)
            if len(group) == 1:
                name = f"{stem}_page_{group[0] + 1}.pdf"
            else:
                name = f"{stem}_pages_{group[0] + 1}-{group[-1] + 1}.pdf"
            archive.writestr(name, buffer.getvalue())
    return Response(
        content=zip_buffer.getvalue(),
        media_type="application/zip",
        headers=_disposition(f"{stem}_split.zip"),
    )


@router.post("/pdf/compress")
async def compress_pdf(
    file: UploadFile = File(...),
    quality: str = Form(default="balanced"),
) -> Response:
    content, stem = await _read_pdf(file)
    if quality not in {"light", "balanced", "strong"}:
        quality = "balanced"
    document = _open_pdf(content)
    try:
        document.set_metadata({})
        buffer = io.BytesIO()
        document.save(
            buffer,
            garbage=4,
            deflate=True,
            deflate_images=True,
            deflate_fonts=True,
            clean=True,
        )
        optimized = buffer.getvalue()
    finally:
        document.close()
    # Never return a larger file.
    if len(optimized) >= len(content):
        return Response(
            content=content,
            media_type="application/pdf",
            headers={
                **_disposition(f"{stem}_optimized.pdf"),
                "X-CampusIQ-Note": "already-optimized",
            },
        )
    return Response(
        content=optimized,
        media_type="application/pdf",
        headers=_disposition(f"{stem}_compressed.pdf"),
    )


@router.post("/pdf/images")
async def pdf_to_images(
    file: UploadFile = File(...),
    format: str = Form(default="png"),
    dpi: int = Form(default=150),
) -> Response:
    content, stem = await _read_pdf(file)
    fmt = format.lower()
    if fmt not in {"png", "jpg", "jpeg"}:
        raise HTTPException(status_code=400, detail="Image format must be PNG or JPG.")
    extension = "jpg" if fmt in {"jpg", "jpeg"} else "png"
    dpi = max(72, min(300, int(dpi)))
    document = _open_pdf(content)
    try:
        if document.page_count > 100:
            raise HTTPException(
                status_code=400,
                detail="PDF-to-image export is limited to 100 pages per request.",
            )
        zoom = dpi / 72
        matrix = pymupdf.Matrix(zoom, zoom)
        zip_buffer = io.BytesIO()
        with zipfile.ZipFile(zip_buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for index, page in enumerate(document):
                pixmap = page.get_pixmap(matrix=matrix, alpha=False)
                image_bytes = pixmap.tobytes(extension)
                archive.writestr(
                    f"{stem}_page_{index + 1:03d}.{extension}", image_bytes
                )
    finally:
        document.close()
    return Response(
        content=zip_buffer.getvalue(),
        media_type="application/zip",
        headers=_disposition(f"{stem}_images.zip"),
    )


@router.post("/images/pdf")
async def images_to_pdf(files: list[UploadFile] = File(...)) -> Response:
    if not files:
        raise HTTPException(status_code=400, detail="Select at least one image.")
    if len(files) > 60:
        raise HTTPException(status_code=400, detail="A maximum of 60 images is supported.")
    images: list[Image.Image] = []
    total = 0
    first_name = "images"
    try:
        for index, file in enumerate(files):
            content, stem = await _read_image(file)
            total += len(content)
            if total > TOTAL_LIMIT:
                raise HTTPException(status_code=413, detail="Combined image size is too large.")
            if index == 0:
                first_name = stem
            image = Image.open(io.BytesIO(content))
            image = ImageOps.exif_transpose(image)
            if image.mode in {"RGBA", "LA", "P"}:
                background = Image.new("RGB", image.size, "white")
                rgba = image.convert("RGBA")
                background.paste(rgba, mask=rgba.split()[-1])
                image = background
            else:
                image = image.convert("RGB")
            images.append(image.copy())
            image.close()
        buffer = io.BytesIO()
        images[0].save(
            buffer,
            format="PDF",
            save_all=True,
            append_images=images[1:],
            resolution=120.0,
        )
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not build the PDF: {exc}") from exc
    finally:
        for image in images:
            image.close()
    return Response(
        content=buffer.getvalue(),
        media_type="application/pdf",
        headers=_disposition(f"{first_name}_images.pdf"),
    )


def _output_format(image: Image.Image, requested: str | None, action: str) -> str:
    if requested:
        normalized = requested.upper()
        if normalized not in {"JPEG", "PNG", "WEBP"}:
            raise HTTPException(status_code=400, detail="Output format must be JPEG, PNG or WEBP.")
        return normalized
    if action == "compress":
        return "JPEG" if image.mode not in {"RGBA", "LA", "P"} else "PNG"
    source = (image.format or "PNG").upper()
    return "JPEG" if source == "JPG" else source if source in {"PNG", "WEBP", "JPEG"} else "PNG"


@router.post("/image/process")
async def process_image(
    file: UploadFile = File(...),
    action: str = Form(...),
    format: str | None = Form(default=None),
    quality: int = Form(default=82),
    width: int | None = Form(default=None),
    height: int | None = Form(default=None),
) -> Response:
    if action not in {"compress", "resize", "convert"}:
        raise HTTPException(status_code=400, detail="Unknown image action.")
    if not 1 <= quality <= 100:
        raise HTTPException(status_code=400, detail="Quality must be between 1 and 100.")
    content, stem = await _read_image(file)
    try:
        image = Image.open(io.BytesIO(content))
        image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(status_code=400, detail="Could not decode the image.") from exc
    try:
        image = ImageOps.exif_transpose(image)
        output_format = _output_format(image, format, action)
        if action == "resize":
            if width is None and height is None:
                raise HTTPException(
                    status_code=400, detail="Provide a width, a height, or both."
                )
            if width is not None and not 1 <= width <= 10000:
                raise HTTPException(status_code=400, detail="Width must be between 1 and 10,000 px.")
            if height is not None and not 1 <= height <= 10000:
                raise HTTPException(status_code=400, detail="Height must be between 1 and 10,000 px.")
            if width and height:
                target_size = ImageOps.contain(
                    image, (width, height), Image.Resampling.LANCZOS
                ).size
            elif width:
                ratio = width / image.width
                target_size = (width, max(1, round(image.height * ratio)))
            else:
                ratio = height / image.height  # type: ignore[operator]
                target_size = (
                    max(1, round(image.width * ratio)),
                    height,  # type: ignore[arg-type]
                )
            if (
                target_size[0] > 10000
                or target_size[1] > 10000
                or target_size[0] * target_size[1] > MAX_IMAGE_PIXELS
            ):
                raise HTTPException(
                    status_code=400,
                    detail="The resized image would exceed the 10,000 px dimension or 50 MP limit.",
                )
            resized = image.resize(target_size, Image.Resampling.LANCZOS)
            image.close()
            image = resized
        if output_format in {"JPEG"} and image.mode in {"RGBA", "LA", "P"}:
            background = Image.new("RGB", image.size, "white")
            rgba = image.convert("RGBA")
            background.paste(rgba, mask=rgba.split()[-1])
            image.close()
            image = background
        elif output_format == "JPEG":
            image = image.convert("RGB")
        elif output_format == "WEBP" and image.mode not in {"RGB", "RGBA"}:
            image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
        buffer = io.BytesIO()
        save_options: dict = {}
        if output_format in {"JPEG", "WEBP"}:
            save_options["quality"] = quality
            save_options["optimize"] = True
        if output_format == "PNG":
            save_options["optimize"] = True
        image.save(buffer, format=output_format, **save_options)
    finally:
        image.close()
    extension = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[output_format]
    suffix = {"compress": "compressed", "resize": f"{image.width}x{image.height}", "convert": "converted"}[action]
    media_type = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}[output_format]
    return Response(
        content=buffer.getvalue(),
        media_type=media_type,
        headers=_disposition(f"{stem}_{suffix}.{extension}"),
    )
