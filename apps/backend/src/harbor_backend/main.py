"""Process entrypoint. The default app is created only when this module is launched."""

from typing import Any

import uvicorn

from harbor_backend.app import create_app
from harbor_backend.config import Settings, assert_bind_host


def create_runtime_app() -> Any:
    settings = Settings()
    assert_bind_host(settings.host, settings.allow_remote)
    return create_app(settings)


def main() -> None:
    import multiprocessing

    multiprocessing.freeze_support()
    settings = Settings()
    assert_bind_host(settings.host, settings.allow_remote)
    uvicorn.run(
        create_runtime_app,
        factory=True,
        host=settings.host,
        port=settings.port,
        log_config=None,
    )


__all__ = ["create_runtime_app", "main"]
