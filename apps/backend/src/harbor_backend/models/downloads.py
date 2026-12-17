"""Local model files. A download runs only for a URL published in the catalog."""

from __future__ import annotations

import hashlib
import threading
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from uuid import uuid4

from harbor_backend.catalog.schema import CatalogModel, ModelArtifact


class DownloadError(Exception):
    pass


JobState = Literal["running", "paused", "installed", "failed"]


@dataclass
class DownloadJob:
    id: str
    model_id: str
    quantization: str
    url: str
    sha256: str
    received: int
    total: int
    state: JobState
    message: str
    path: str


class DownloadManager:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.jobs: dict[str, DownloadJob] = {}
        self._pause: dict[str, threading.Event] = {}
        self._threads: dict[str, threading.Thread] = {}

    def start(self, model: CatalogModel, quantization: str) -> DownloadJob:
        artifact = _artifact(model, quantization)
        job_id = uuid4().hex
        partial = self.root / "downloads" / f"{job_id}.partial"
        partial.parent.mkdir(parents=True, exist_ok=True)
        job = DownloadJob(
            id=job_id,
            model_id=model.id,
            quantization=quantization,
            url=artifact.url,
            sha256=artifact.sha256,
            received=0,
            total=artifact.size_bytes,
            state="running",
            message="This download uses the network.",
            path=str(partial),
        )
        self.jobs[job_id] = job
        self._pause[job_id] = threading.Event()
        thread = threading.Thread(target=self._transfer, args=(job, 0), daemon=True)
        self._threads[job_id] = thread
        thread.start()
        return job

    def pause(self, job_id: str) -> DownloadJob:
        job = self._require(job_id)
        self._pause[job_id].set()
        job.state = "paused"
        job.message = "Paused. The partial file is still on this computer."
        return job

    def resume(self, job_id: str) -> DownloadJob:
        job = self._require(job_id)
        if job.state == "installed":
            return job
        self._pause[job_id].clear()
        job.state = "running"
        job.message = "This download uses the network."
        thread = threading.Thread(target=self._transfer, args=(job, job.received), daemon=True)
        self._threads[job_id] = thread
        thread.start()
        return job

    def delete_installed(self, model_id: str, quantization: str, confirmed: bool) -> None:
        if confirmed is not True:
            raise DownloadError("Confirm deletion before removing a local model.")
        path = self._install_path(model_id, quantization)
        if path.is_file():
            path.unlink()

    def installed(self) -> list[dict[str, object]]:
        root = self.root / "models"
        if not root.is_dir():
            return []
        rows: list[dict[str, object]] = []
        for model_dir in root.iterdir():
            if not model_dir.is_dir():
                continue
            for file in model_dir.iterdir():
                rows.append(
                    {
                        "modelId": model_dir.name,
                        "quantization": file.stem,
                        "path": str(file),
                        "bytes": file.stat().st_size,
                    }
                )
        return rows

    def wait(self, job_id: str, timeout: float = 5) -> DownloadJob:
        thread = self._threads.get(job_id)
        if thread is not None:
            thread.join(timeout)
        return self._require(job_id)

    def _transfer(self, job: DownloadJob, start: int) -> None:
        request = urllib.request.Request(job.url)
        if start:
            request.add_header("Range", f"bytes={start}-")
        mode = "ab" if start else "wb"
        response = None
        handle = None
        try:
            response = urllib.request.urlopen(request, timeout=30)
            handle = Path(job.path).open(mode)  # noqa: SIM115
            while True:
                if self._pause[job.id].is_set():
                    job.state = "paused"
                    return
                chunk = response.read(8)
                if not chunk:
                    break
                handle.write(chunk)
                job.received += len(chunk)
        except Exception as exc:
            if self._pause[job.id].is_set():
                job.state = "paused"
                return
            job.state = "failed"
            job.message = str(exc)
            return
        finally:
            if handle is not None:
                handle.close()
            if response is not None:
                response.close()
        if self._pause[job.id].is_set():
            job.state = "paused"
            return
        digest = hashlib.sha256(Path(job.path).read_bytes()).hexdigest()
        if digest != job.sha256:
            job.state = "failed"
            job.message = "The checksum did not match the catalog."
            Path(job.path).unlink(missing_ok=True)
            return
        target = self._install_path(job.model_id, job.quantization)
        target.parent.mkdir(parents=True, exist_ok=True)
        Path(job.path).replace(target)
        job.path = str(target)
        job.state = "installed"
        job.message = "Installed on this computer. The engine has not reported live RAM or VRAM."

    def _install_path(self, model_id: str, quantization: str) -> Path:
        return self.root / "models" / model_id / f"{quantization}.bin"

    def _require(self, job_id: str) -> DownloadJob:
        job = self.jobs.get(job_id)
        if job is None:
            raise DownloadError("That download does not exist.")
        return job


def _artifact(model: CatalogModel, quantization: str) -> ModelArtifact:
    for artifact in model.artifacts:
        if artifact.quantization == quantization:
            return artifact
    raise DownloadError("No download is published in the catalog for that quantization.")
