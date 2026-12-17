"""Guarded actions and host isolation. The UI says when a container is absent."""

import shutil
from typing import Any

GUARDED = ("delete", "install", "migrate", "network", "deploy")


class PolicyError(ValueError):
    pass


def require_confirmation(action: str, confirmed: bool) -> None:
    if action in GUARDED and confirmed is not True:
        raise PolicyError(f"{action} needs confirmation before Harbor will do it.")


def isolation() -> dict[str, Any]:
    runtime = ""
    if shutil.which("docker"):
        runtime = "docker"
    elif shutil.which("podman"):
        runtime = "podman"
    if runtime:
        message = f"Container isolation is available through {runtime}."
        return {"container": runtime, "message": message}
    message = "Container isolation is not available on this machine. Commands stay allowlisted."
    return {"container": "unavailable", "message": message}
