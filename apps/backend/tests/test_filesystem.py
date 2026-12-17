from pathlib import Path

import pytest

from harbor_backend.errors import InvalidProjectPath
from harbor_backend.filesystem import DirectoryResolver, display_name


def test_resolver_accepts_directory(tmp_path: Path) -> None:
    resolved = DirectoryResolver().resolve_directory(str(tmp_path))
    assert resolved == tmp_path.resolve()
    assert display_name(resolved) == tmp_path.name


def test_resolver_rejects_bad_paths(tmp_path: Path) -> None:
    resolver = DirectoryResolver()
    file_path = tmp_path / "file.txt"
    file_path.write_text("x", encoding="utf-8")
    with pytest.raises(InvalidProjectPath):
        resolver.resolve_directory(str(file_path))
    with pytest.raises(InvalidProjectPath):
        resolver.resolve_directory("relative")
    with pytest.raises(InvalidProjectPath):
        resolver.resolve_directory(str(tmp_path / "missing"))
    with pytest.raises(InvalidProjectPath):
        resolver.resolve_directory(str(tmp_path) + "\x00")
    with pytest.raises(InvalidProjectPath):
        resolver.resolve_directory("   ")
