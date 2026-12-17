"""Local engine endpoints, Ollama discovery, and explicit pulls."""

# JSON from disk and from local engines has no static shape.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from harbor_backend.providers.guard import ProviderError, assert_loopback


class EngineConfigError(Exception):
    pass


def total_ram_bytes() -> int:
    if sys.platform == "win32":
        import ctypes

        class MemoryStatus(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        status = MemoryStatus()
        status.dwLength = ctypes.sizeof(MemoryStatus)
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
        return int(status.ullTotalPhys)
    page = os.sysconf("SC_PAGE_SIZE")
    pages = os.sysconf("SC_PHYS_PAGES")
    return int(page * pages)


def tier_for_ram(ram_bytes: int) -> str:
    gib = 1024**3
    if ram_bytes <= 12 * gib:
        return "low"
    if ram_bytes <= 24 * gib:
        return "mid"
    return "high"


def default_engines() -> dict[str, str]:
    return {
        "ollamaUrl": "http://127.0.0.1:11434",
        "llamaCppUrl": "http://127.0.0.1:8080",
        "llamaCppServer": "",
        "vllmUrl": "http://127.0.0.1:8000",
    }


def read_engines(data_dir: Path) -> dict[str, str]:
    path = data_dir / "engines.json"
    merged = default_engines()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return merged
    if not isinstance(raw, dict):
        return merged
    for key in merged:
        value = raw.get(key)
        if isinstance(value, str):
            merged[key] = value.strip()
    return merged


def write_engines(data_dir: Path, value: dict[str, Any]) -> dict[str, str]:
    current = read_engines(data_dir)
    for key in current:
        incoming = value.get(key)
        if isinstance(incoming, str):
            current[key] = incoming.strip()
    for key in ("ollamaUrl", "llamaCppUrl", "vllmUrl"):
        if current[key]:
            current[key] = assert_loopback(current[key], False)
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "engines.json").write_text(json.dumps(current, indent=2) + "\n", encoding="utf-8")
    return current


def ollama_candidates(platform: str, env: dict[str, str]) -> list[str]:
    names: list[str] = []
    if platform == "win32":
        local = env.get("LOCALAPPDATA", "")
        program = env.get("ProgramFiles", r"C:\Program Files")
        program_x86 = env.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        names.extend(
            [
                str(Path(local) / "Programs" / "Ollama" / "ollama.exe") if local else "",
                str(Path(program) / "Ollama" / "ollama.exe"),
                str(Path(program_x86) / "Ollama" / "ollama.exe"),
            ]
        )
    else:
        names.extend(
            [
                "/usr/local/bin/ollama",
                "/usr/bin/ollama",
                str(Path.home() / ".local" / "bin" / "ollama"),
            ]
        )
    which = shutil.which("ollama", path=env.get("PATH") or env.get("Path"))
    if which:
        names.append(which)
    return [name for name in names if name]


def find_ollama(
    platform: str,
    env: dict[str, str],
    exists: Callable[[str], bool] | None = None,
) -> str | None:
    check = exists or os.path.exists
    for candidate in ollama_candidates(platform, env):
        if check(candidate):
            return candidate
    return None


def _get_json(url: str, timeout: float = 3) -> dict[str, Any]:
    request = urllib.request.Request(url)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = json.loads(response.read().decode("utf-8"))
    if not isinstance(body, dict):
        raise EngineConfigError("The engine did not return an object.")
    return body


def probe_engine(kind: str, engines: dict[str, str]) -> dict[str, Any]:
    try:
        if kind == "ollama":
            body = _get_json(f"{engines['ollamaUrl'].rstrip('/')}/api/version")
            return {"ok": True, "engine": "ollama", "detail": str(body.get("version", "ollama"))}
        if kind == "llama.cpp":
            body = _get_json(f"{engines['llamaCppUrl'].rstrip('/')}/health")
            return {"ok": body.get("status") == "ok", "engine": "llama.cpp", "detail": "llama.cpp"}
        if kind == "vllm":
            body = _get_json(f"{engines['vllmUrl'].rstrip('/')}/v1/models")
            return {"ok": "data" in body or "object" in body, "engine": "vllm", "detail": "vLLM"}
    except ProviderError as exc:
        return {"ok": False, "engine": kind, "detail": str(exc)}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        return {"ok": False, "engine": kind, "detail": str(exc)}
    return {"ok": False, "engine": kind, "detail": "Unknown engine."}


def ollama_status(platform: str, env: dict[str, str], base_url: str) -> dict[str, Any]:
    binary = find_ollama(platform, env)
    running = False
    version = ""
    models: list[dict[str, str]] = []
    try:
        version_body = _get_json(f"{base_url.rstrip('/')}/api/version")
        running = True
        version = str(version_body.get("version", ""))
        tags = _get_json(f"{base_url.rstrip('/')}/api/tags")
        for item in tags.get("models") or []:
            if isinstance(item, dict) and isinstance(item.get("name"), str):
                models.append({"name": item["name"], "size": str(item.get("size", ""))})
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, ProviderError):
        running = False
    guidance = ""
    if not binary and not running:
        guidance = (
            "Ollama is not installed. Download it from https://ollama.com/download, "
            "then start it and return here. Harbor keeps working offline without it."
        )
    elif binary and not running:
        guidance = (
            f"Ollama is installed at {binary} but it is not running. "
            "Start it, then test the connection."
        )
    return {
        "installed": binary is not None or running,
        "binary": binary,
        "running": running,
        "version": version,
        "models": models,
        "guidance": guidance,
        "installUrl": "https://ollama.com/download",
    }


def start_ollama(platform: str, env: dict[str, str]) -> dict[str, Any]:
    binary = find_ollama(platform, env)
    if not binary:
        raise EngineConfigError(
            "Ollama was not found. Install it from https://ollama.com/download."
        )
    subprocess.Popen(  # noqa: S603
        [binary, "serve"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
    )
    return {"started": True, "binary": binary}


@dataclass
class PullJob:
    id: str
    tag: str
    received: int
    total: int
    state: str
    message: str


class OllamaPulls:
    def __init__(self) -> None:
        self.jobs: dict[str, PullJob] = {}

    def start(self, base_url: str, tag: str) -> PullJob:
        if not tag or ".." in tag or any(char in tag for char in "\n\r\0 "):
            raise EngineConfigError("That model tag is not valid.")
        job = PullJob(
            id=uuid4().hex,
            tag=tag,
            received=0,
            total=0,
            state="running",
            message="This pull uses the network.",
        )
        self.jobs[job.id] = job
        thread = threading.Thread(target=self._pull, args=(base_url, job), daemon=True)
        thread.start()
        return job

    def delete(self, base_url: str, tag: str) -> None:
        payload = json.dumps({"name": tag}).encode("utf-8")
        request = urllib.request.Request(
            f"{base_url.rstrip('/')}/api/delete",
            data=payload,
            method="DELETE",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            response.read()

    def _pull(self, base_url: str, job: PullJob) -> None:
        payload = json.dumps({"name": job.tag, "stream": True}).encode("utf-8")
        request = urllib.request.Request(
            f"{base_url.rstrip('/')}/api/pull",
            data=payload,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                for raw in response:
                    line = raw.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    event = json.loads(line)
                    job.message = str(event.get("status") or job.message)
                    completed = event.get("completed")
                    total = event.get("total")
                    if isinstance(completed, int):
                        job.received = completed
                    if isinstance(total, int):
                        job.total = total
                    if event.get("error"):
                        job.state = "failed"
                        job.message = str(event["error"])
                        return
            job.state = "installed"
            job.message = f"{job.tag} is installed."
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
            job.state = "failed"
            job.message = str(exc)


_pulls: dict[str, OllamaPulls] = {}


def pulls_for(data_dir: Path) -> OllamaPulls:
    key = str(data_dir)
    if key not in _pulls:
        _pulls[key] = OllamaPulls()
    return _pulls[key]
