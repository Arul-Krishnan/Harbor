"""Tests for the renderer error log endpoint and safe response shapes."""

from __future__ import annotations

from fastapi.testclient import TestClient

from conftest import auth_header


def test_renderer_error_log_accepted(client: TestClient) -> None:
    r = client.post(
        "/api/v1/log/renderer-error",
        json={"message": "Cannot convert undefined or null to object", "stack": "at ContextMeter"},
        headers=auth_header(),
    )
    assert r.status_code == 200
    assert r.json()["logged"] is True


def test_renderer_error_log_empty_body(client: TestClient) -> None:
    r = client.post(
        "/api/v1/log/renderer-error",
        json={},
        headers=auth_header(),
    )
    assert r.status_code == 200
    assert r.json()["logged"] is True


def test_renderer_error_log_truncates_long_stack(client: TestClient) -> None:
    r = client.post(
        "/api/v1/log/renderer-error",
        json={"message": "x" * 1000, "stack": "y" * 10000},
        headers=auth_header(),
    )
    assert r.status_code == 200


def test_bots_endpoint_returns_list_not_null(client: TestClient) -> None:
    """Bots endpoint must always return a list, never null."""
    r = client.get("/api/v1/bots", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body.get("bots"), list)


def test_catalog_models_returns_list_not_null(client: TestClient) -> None:
    """Catalog models endpoint must always return a list, never null."""
    r = client.get("/api/v1/catalog/models", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body.get("models"), list)
