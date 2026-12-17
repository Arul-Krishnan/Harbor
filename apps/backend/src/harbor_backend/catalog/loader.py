"""Load the curated catalog from package data."""

import sys
from functools import lru_cache
from importlib.resources import files
from pathlib import Path

from harbor_backend.catalog.schema import ModelCatalogFile, ScannerCatalogFile


def read_catalog_text(name: str) -> str:
    try:
        return files("harbor_backend.catalog").joinpath(name).read_text(encoding="utf-8")
    except (FileNotFoundError, OSError, TypeError, ModuleNotFoundError):
        candidates = [Path(__file__).resolve().parent / name]
        meipass = getattr(sys, "_MEIPASS", None)
        if isinstance(meipass, str):
            candidates.insert(0, Path(meipass) / "harbor_backend" / "catalog" / name)
        for candidate in candidates:
            if candidate.is_file():
                return candidate.read_text(encoding="utf-8")
        raise FileNotFoundError(name) from None


@lru_cache(maxsize=1)
def load_model_catalog() -> ModelCatalogFile:
    return ModelCatalogFile.model_validate_json(read_catalog_text("default_models.json"))


@lru_cache(maxsize=1)
def load_scanner_catalog() -> ScannerCatalogFile:
    return ScannerCatalogFile.model_validate_json(read_catalog_text("default_scanners.json"))
