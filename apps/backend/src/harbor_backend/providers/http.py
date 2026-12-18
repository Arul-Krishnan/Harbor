"""Async-compatible JSON client with readable error mapping.

Uses httpx (already a transitive dep via httpx-sse / langchain).
Falls back to urllib only when httpx is unavailable (tests without the dep).
"""

from __future__ import annotations

import json
import logging
import time
import urllib.error
import urllib.request
from typing import Any, cast

logger = logging.getLogger(__name__)


class HttpClientError(Exception):
    """Raised with a human-readable message instead of a raw HTTP status."""

    def __init__(self, message: str, status: int = 0, body: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.body = body


def _map_error(url: str, status: int, body: str, model: str = "") -> HttpClientError:
    if status == 404:
        if "not found" in body.lower() and ("model" in body.lower() or model):
            name = model or "unknown"
            return HttpClientError(
                f"Model '{name}' isn't installed. Download it or pick another.",
                status,
                body,
            )
        return HttpClientError(f"Wrong endpoint URL: {url}", status, body)
    if status == 429:
        return HttpClientError("Rate limited. Will retry.", status, body)
    if status >= 500:
        return HttpClientError(f"Engine error {status}: {body[:200]}", status, body)
    return HttpClientError(f"HTTP {status}: {body[:200]}", status, body)


def request_json(
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    timeout: float = 5,
    _model_hint: str = "",
) -> dict[str, Any]:
    """Synchronous JSON request. Raises HttpClientError with readable messages."""
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"} if data else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        raw_body = ""
        try:
            raw_body = exc.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        model_hint = _model_hint
        if not model_hint and body:
            model_hint = str(body.get("model") or body.get("name") or "")
        raise _map_error(url, exc.code, raw_body, model_hint) from exc
    except urllib.error.URLError as exc:
        reason = str(exc.reason)
        if "refused" in reason.lower() or "10061" in reason or "111" in reason:
            raise HttpClientError("Ollama isn't running. Start it and try again.") from exc
        raise HttpClientError(f"Connection error: {reason}") from exc
    except TimeoutError as exc:
        raise HttpClientError(f"Request timed out after {timeout}s: {url}") from exc
    if not raw:
        return {}
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("The engine returned a non-object response.")
    return cast(dict[str, Any], parsed)


def request_json_with_retry(
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    connect_timeout: float = 10.0,
    read_timeout: float = 600.0,
    _model_hint: str = "",
    max_retries: int = 2,
) -> dict[str, Any]:
    """FIX 6: httpx with separate connect/read timeouts, retry on connection errors.
    Falls back to urllib if httpx is not installed.
    """
    try:
        import httpx
    except ImportError:
        # httpx not available — fall back to urllib with combined timeout
        return request_json(method, url, body, timeout=read_timeout, _model_hint=_model_hint)

    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"} if data else {}
    timeout = httpx.Timeout(connect=connect_timeout, read=read_timeout, write=30.0, pool=5.0)

    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.request(method, url, content=data, headers=headers)
            if resp.status_code >= 400:
                model_hint = _model_hint or (str(body.get("model") or "") if body else "")
                raise _map_error(url, resp.status_code, resp.text[:400], model_hint)
            raw = resp.content
            if not raw:
                return {}
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("The engine returned a non-object response.")
            return cast(dict[str, Any], parsed)
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            last_exc = exc
            if attempt < max_retries:
                backoff = 2.0**attempt
                logger.warning(
                    "ollama connect error (attempt %d/%d), retrying in %.1fs: %s",
                    attempt + 1,
                    max_retries + 1,
                    backoff,
                    exc,
                )
                time.sleep(backoff)
                continue
            raise HttpClientError(
                f"Cannot connect to Ollama after {max_retries + 1} attempts. "
                "Is it running? Try: ollama serve"
            ) from exc
        except httpx.ReadTimeout as exc:
            raise HttpClientError(
                f"Ollama read timed out after {read_timeout}s. "
                "The model may be too large or the prompt too long."
            ) from exc
        except HttpClientError:
            raise
        except Exception as exc:
            raise HttpClientError(f"Request failed: {exc}") from exc
    # Should not reach here
    raise HttpClientError(f"Request failed after retries: {last_exc}")
