"""Application factory. Importing this module does not touch the home directory."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from harbor_backend import __version__
from harbor_backend.agent.routes import router as agent_router
from harbor_backend.agents.background import router as background_agent_router
from harbor_backend.api import router
from harbor_backend.auth import ensure_token
from harbor_backend.broker import EventBroker
from harbor_backend.catalog.routes import router as catalog_router
from harbor_backend.chat.autocomplete import router as autocomplete_router
from harbor_backend.chat.checkpoint_routes import router as checkpoint_router
from harbor_backend.chat.commit import router as commit_router
from harbor_backend.chat.history import router as chat_history_router
from harbor_backend.chat.routes import router as chat_router
from harbor_backend.clock import Clock, SystemClock
from harbor_backend.config import Settings
from harbor_backend.db import Database
from harbor_backend.errors import HarborError
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.indexing.routes import router as index_router
from harbor_backend.logging_config import configure_logging
from harbor_backend.models.downloads import DownloadManager
from harbor_backend.models.routes import router as model_router
from harbor_backend.orchestration.routes import router as workflow_router
from harbor_backend.project_service import ProjectService
from harbor_backend.providers.engines import EngineSession
from harbor_backend.providers.routes import router as ai_provider_router
from harbor_backend.reports.routes import router as report_router
from harbor_backend.repository import ProjectRepository
from harbor_backend.reviews.routes import router as review_router
from harbor_backend.safety.routes import router as safety_router
from harbor_backend.scanners.routes import router as scanner_router
from harbor_backend.studio.routes import router as studio_router
from harbor_backend.testing.routes import router as test_router
from harbor_backend.bots.routes import router as bots_router
from harbor_backend.workflows.routes import router as loop_router
from harbor_backend.supervisor.routes import router as supervisor_router
from harbor_backend.mcp.routes import router as mcp_router

logger = logging.getLogger(__name__)


@dataclass
class Services:
    settings: Settings
    projects: ProjectService
    broker: EventBroker
    database: Database
    downloads: DownloadManager
    engine: EngineSession
    clock: Clock
    started_at: datetime
    version: str


def create_app(settings: Settings | None = None, clock: Clock | None = None) -> FastAPI:
    resolved_settings = settings or Settings()
    resolved_clock = clock or SystemClock()
    token = ensure_token(resolved_settings)
    active_settings = resolved_settings.model_copy(update={"token": token})

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        configure_logging(active_settings.log_level, active_settings.data_dir)
        database = Database(active_settings.data_dir / "harbor.db")
        await database.connect()
        repository = ProjectRepository(database, active_settings.max_projects)
        broker = EventBroker()
        projects = ProjectService(repository, DirectoryResolver(), broker, resolved_clock)
        app.state.services = Services(
            settings=active_settings,
            projects=projects,
            broker=broker,
            database=database,
            downloads=DownloadManager(active_settings.data_dir),
            engine=EngineSession(),
            clock=resolved_clock,
            started_at=resolved_clock.now(),
            version=__version__,
        )
        logger.info("Harbor backend ready on %s:%s", active_settings.host, active_settings.port)
        try:
            yield
        finally:
            await database.close()

    app = FastAPI(
        title="Harbor",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def log_request(request: Request, call_next: Any) -> Any:
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("Unhandled error on %s %s", request.method, request.url.path)
            raise
        logger.info("%s %s %s", request.method, request.url.path, response.status_code)
        response.headers["X-Harbor-Phase"] = "1"
        return response

    @app.exception_handler(HarborError)
    async def harbor_error(_request: Request, exc: HarborError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, exc: HTTPException) -> JSONResponse:
        detail = exc.detail
        if isinstance(detail, dict) and "code" in detail and "message" in detail:
            body: dict[str, Any] = {"error": detail}
        else:
            code = {401: "unauthorized", 404: "not_found"}.get(exc.status_code, "http_error")
            body = {"error": {"code": code, "message": str(detail)}}
        return JSONResponse(status_code=exc.status_code, content=body)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        cleaned = [
            {"loc": [str(part) for part in error.get("loc", [])], "msg": str(error.get("msg", ""))}
            for error in exc.errors()
        ]
        return JSONResponse(
            status_code=400,
            content={
                "error": {
                    "code": "invalid_request",
                    "message": "Request validation failed.",
                    "details": {"errors": cleaned},
                }
            },
        )

    app.include_router(router, prefix="/api/v1")
    app.include_router(agent_router, prefix="/api/v1")
    app.include_router(catalog_router, prefix="/api/v1")
    app.include_router(background_agent_router, prefix="/api/v1")
    app.include_router(model_router, prefix="/api/v1")
    app.include_router(workflow_router, prefix="/api/v1")
    app.include_router(chat_router, prefix="/api/v1")
    app.include_router(chat_history_router, prefix="/api/v1")
    app.include_router(autocomplete_router, prefix="/api/v1")
    app.include_router(commit_router, prefix="/api/v1")
    app.include_router(checkpoint_router, prefix="/api/v1")
    app.include_router(loop_router, prefix="/api/v1")
    app.include_router(studio_router, prefix="/api/v1")
    app.include_router(index_router, prefix="/api/v1")
    app.include_router(review_router, prefix="/api/v1")
    app.include_router(scanner_router, prefix="/api/v1")
    app.include_router(test_router, prefix="/api/v1")
    app.include_router(report_router, prefix="/api/v1")
    app.include_router(safety_router, prefix="/api/v1")
    app.include_router(ai_provider_router, prefix="/api/v1")
    app.include_router(bots_router, prefix="/api/v1")
    app.include_router(supervisor_router, prefix="/api/v1")
    app.include_router(mcp_router, prefix="/api/v1")
    return app
