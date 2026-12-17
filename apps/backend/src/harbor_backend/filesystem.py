"""Resolve a user-chosen folder before it is stored."""

from pathlib import Path

from harbor_backend.errors import InvalidProjectPath


class DirectoryResolver:
    def resolve_directory(self, raw: str) -> Path:
        if not raw.strip():
            raise InvalidProjectPath("Path is empty.")
        if "\x00" in raw:
            raise InvalidProjectPath("Path contains a null byte.")
        path = Path(raw)
        if not path.is_absolute():
            raise InvalidProjectPath("Path must be absolute.")
        try:
            resolved = path.resolve(strict=True)
        except FileNotFoundError as exc:
            raise InvalidProjectPath("Path does not exist.") from exc
        except OSError as exc:
            raise InvalidProjectPath("Path could not be resolved.") from exc
        if not resolved.is_dir():
            raise InvalidProjectPath("Path is not a directory.")
        return resolved


def display_name(path: Path) -> str:
    name = path.name.strip()
    return name or str(path)
