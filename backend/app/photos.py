"""Caregiver memory photo storage (data/photos/<uuid>.jpg). File names come from UUIDs only."""
from __future__ import annotations

import io
import os
import re
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_SIDE = 1024
JPEG_QUALITY = 85
_UUID_FILE = re.compile(r"^[0-9a-f-]{36}\.jpg$")


class InvalidImageError(ValueError):
    pass


def sanitize(data: bytes) -> tuple[bytes, int, int]:
    """Validate, apply EXIF orientation, drop all metadata, resize, re-encode as JPEG."""
    try:
        with Image.open(io.BytesIO(data)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)
            img = img.convert("RGB")  # new pixel-only image: no EXIF/GPS carried over
            img.thumbnail((MAX_SIDE, MAX_SIDE))
            out = io.BytesIO()
            img.save(out, format="JPEG", quality=JPEG_QUALITY)
            return out.getvalue(), img.width, img.height
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as e:
        raise InvalidImageError("Uploaded file is not a valid image") from e


def photo_path(photos_dir: Path, photo_id: str) -> Path:
    return photos_dir / f"{photo_id}.jpg"


def write_photo(photos_dir: Path, photo_id: str, jpeg: bytes) -> None:
    photos_dir.mkdir(parents=True, exist_ok=True)
    final = photo_path(photos_dir, photo_id)
    tmp = final.with_suffix(".jpg.tmp")
    tmp.write_bytes(jpeg)
    os.replace(tmp, final)


def remove_photo_files(photos_dir: Path, photo_ids) -> None:
    for pid in photo_ids:
        photo_path(photos_dir, pid).unlink(missing_ok=True)


def sweep_orphans(photos_dir: Path, known_ids: set[str]) -> int:
    """Delete files in photos_dir that have no DB row (and stale .tmp files)."""
    if not photos_dir.is_dir():
        return 0
    removed = 0
    for f in photos_dir.iterdir():
        if not f.is_file():
            continue
        if not (_UUID_FILE.match(f.name) and f.stem in known_ids):
            f.unlink(missing_ok=True)
            removed += 1
    return removed
