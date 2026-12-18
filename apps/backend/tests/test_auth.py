import os
import stat
import sys
from pathlib import Path

from harbor_backend.auth import ensure_token
from harbor_backend.config import Settings


def test_token_file_is_private_even_with_a_permissive_umask(tmp_path: Path) -> None:
    previous = os.umask(0)
    try:
        settings = Settings(data_dir=tmp_path, token="local-test-token")
        ensure_token(settings)
    finally:
        os.umask(previous)
    path = tmp_path / "auth.token"
    assert path.read_text(encoding="utf-8") == "local-test-token"
    if sys.platform != "win32":
        mode = stat.S_IMODE(path.stat().st_mode)
        assert mode == 0o600
