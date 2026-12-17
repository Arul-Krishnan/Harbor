from pathlib import Path

import pytest

from harbor_backend.models.local_engines import (
    find_ollama,
    ollama_candidates,
    tier_for_ram,
    write_engines,
)
from harbor_backend.providers.engines import strip_think
from harbor_backend.providers.guard import ProviderError


def test_strip_think_keeps_the_answer() -> None:
    text = '<think>plan the edit</think>\n{"answer":"local"}'
    assert strip_think(text) == '{"answer":"local"}'
    assert "hidden" not in strip_think("<think>hidden")


def test_eight_gigabytes_is_the_low_tier() -> None:
    assert tier_for_ram(8 * 1024**3) == "low"
    assert tier_for_ram(16 * 1024**3) == "mid"
    assert tier_for_ram(64 * 1024**3) == "high"


def test_windows_ollama_candidates_include_the_user_install(tmp_path: Path) -> None:
    env = {"LOCALAPPDATA": str(tmp_path), "PATH": ""}
    # The candidate layout is LOCALAPPDATA/Programs/Ollama/ollama.exe.
    root = tmp_path / "Programs" / "Ollama"
    root.mkdir(parents=True)
    installed = root / "ollama.exe"
    installed.write_text("", encoding="utf-8")
    found = find_ollama("win32", {"LOCALAPPDATA": str(tmp_path), "PATH": ""})
    assert found == str(installed)
    assert any(item.endswith("ollama.exe") for item in ollama_candidates("win32", env))


def test_engine_urls_stay_on_loopback(tmp_path: Path) -> None:
    saved = write_engines(tmp_path, {"ollamaUrl": "http://127.0.0.1:11434"})
    assert saved["ollamaUrl"] == "http://127.0.0.1:11434"
    with pytest.raises(ProviderError):
        write_engines(tmp_path, {"ollamaUrl": "http://example.com:11434"})
