"""Unified AI provider client. Supports OpenAI-compatible, Anthropic, and Google Gemini APIs."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any

from harbor_backend.providers.engines import GenerateResult, strip_think


class CloudProviderError(Exception):
    pass


def _http(
    method: str,
    url: str,
    headers: dict[str, str],
    body: dict[str, Any] | None = None,
    timeout: float = 120,
) -> dict[str, Any]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise CloudProviderError(f"HTTP {exc.code}: {raw[:400]}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise CloudProviderError(str(exc)) from exc
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise CloudProviderError(f"Invalid JSON from provider: {raw[:200]}") from exc
    if not isinstance(parsed, dict):
        raise CloudProviderError("Provider returned a non-object response.")
    return parsed


# ── OpenAI-compatible (OpenAI, DeepSeek, Groq, OpenRouter, Together, Mistral,
#    SambaNova, Cohere-compat, Perplexity, xAI Grok, Fireworks, Anyscale) ──────


def _openai_headers(api_key: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    h = {"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"}
    if extra:
        h.update(extra)
    return h


def openai_generate(
    *,
    base_url: str,
    api_key: str,
    model: str,
    system: str,
    prompt: str,
    extra_headers: dict[str, str] | None = None,
    timeout: float = 120,
) -> GenerateResult:
    url = f"{base_url.rstrip('/')}/chat/completions"
    body: dict[str, Any] = {
        "model": model,
        "temperature": 0,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }
    resp = _http("POST", url, _openai_headers(api_key, extra_headers), body, timeout)
    choices = resp.get("choices") or []
    text = ""
    if choices and isinstance(choices[0], dict):
        msg = choices[0].get("message") or {}
        text = str(msg.get("content") or "")
    usage = resp.get("usage") or {}
    return GenerateResult(
        text=strip_think(text),
        prompt_tokens=int(usage.get("prompt_tokens") or 0),
        completion_tokens=int(usage.get("completion_tokens") or 0),
    )


def openai_list_models(base_url: str, api_key: str, timeout: float = 10) -> list[str]:
    url = f"{base_url.rstrip('/')}/models"
    try:
        resp = _http("GET", url, _openai_headers(api_key), timeout=timeout)
        data = resp.get("data") or []
        return sorted(str(m.get("id") or m) for m in data if isinstance(m, dict))
    except CloudProviderError:
        return []


def openai_health(base_url: str, api_key: str, timeout: float = 8) -> dict[str, Any]:
    models = openai_list_models(base_url, api_key, timeout)
    return {"ok": True, "models": models[:20], "detail": f"{len(models)} models available"}


# ── Anthropic ─────────────────────────────────────────────────────────────────

_ANTHROPIC_BASE = "https://api.anthropic.com/v1"
_ANTHROPIC_VERSION = "2023-06-01"


def anthropic_generate(
    *,
    api_key: str,
    model: str,
    system: str,
    prompt: str,
    timeout: float = 120,
) -> GenerateResult:
    url = f"{_ANTHROPIC_BASE}/messages"
    headers = {
        "Content-Type": "application/json",
        "x-api-key": api_key,
        "anthropic-version": _ANTHROPIC_VERSION,
    }
    body: dict[str, Any] = {
        "model": model,
        "max_tokens": 4096,
        "system": system,
        "messages": [{"role": "user", "content": prompt}],
    }
    resp = _http("POST", url, headers, body, timeout)
    content = resp.get("content") or []
    text = ""
    for block in content:
        if isinstance(block, dict) and block.get("type") == "text":
            text += str(block.get("text") or "")
    usage = resp.get("usage") or {}
    return GenerateResult(
        text=strip_think(text),
        prompt_tokens=int(usage.get("input_tokens") or 0),
        completion_tokens=int(usage.get("output_tokens") or 0),
    )


def anthropic_list_models(api_key: str, timeout: float = 10) -> list[str]:
    url = f"{_ANTHROPIC_BASE}/models"
    headers = {
        "x-api-key": api_key,
        "anthropic-version": _ANTHROPIC_VERSION,
    }
    try:
        resp = _http("GET", url, headers, timeout=timeout)
        data = resp.get("data") or []
        return sorted(str(m.get("id") or m) for m in data if isinstance(m, dict))
    except CloudProviderError:
        # Fall back to well-known models if the endpoint is unavailable
        return [
            "claude-opus-4-5",
            "claude-sonnet-4-5",
            "claude-haiku-4-5",
            "claude-3-7-sonnet-20250219",
            "claude-3-5-haiku-20241022",
        ]


def anthropic_health(api_key: str, timeout: float = 8) -> dict[str, Any]:
    models = anthropic_list_models(api_key, timeout)
    return {"ok": True, "models": models[:20], "detail": f"{len(models)} models available"}


# ── Google Gemini ─────────────────────────────────────────────────────────────

_GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


def gemini_generate(
    *,
    api_key: str,
    model: str,
    system: str,
    prompt: str,
    timeout: float = 120,
) -> GenerateResult:
    url = f"{_GEMINI_BASE}/models/{model}:generateContent?key={api_key}"
    headers = {"Content-Type": "application/json"}
    body: dict[str, Any] = {
        "system_instruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0},
    }
    resp = _http("POST", url, headers, body, timeout)
    candidates = resp.get("candidates") or []
    text = ""
    if candidates and isinstance(candidates[0], dict):
        content = candidates[0].get("content") or {}
        parts = content.get("parts") or []
        for part in parts:
            if isinstance(part, dict):
                text += str(part.get("text") or "")
    usage = resp.get("usageMetadata") or {}
    return GenerateResult(
        text=strip_think(text),
        prompt_tokens=int(usage.get("promptTokenCount") or 0),
        completion_tokens=int(usage.get("candidatesTokenCount") or 0),
    )


def gemini_list_models(api_key: str, timeout: float = 10) -> list[str]:
    url = f"{_GEMINI_BASE}/models?key={api_key}"
    try:
        resp = _http("GET", url, {"Content-Type": "application/json"}, timeout=timeout)
        models = resp.get("models") or []
        names = []
        for m in models:
            if isinstance(m, dict):
                name = str(m.get("name") or "")
                if name.startswith("models/"):
                    name = name[len("models/") :]
                if "generateContent" in (m.get("supportedGenerationMethods") or []):
                    names.append(name)
        return sorted(names)
    except CloudProviderError:
        return [
            "gemini-2.5-pro",
            "gemini-2.5-flash",
            "gemini-2.0-flash",
            "gemini-1.5-pro",
            "gemini-1.5-flash",
        ]


def gemini_health(api_key: str, timeout: float = 8) -> dict[str, Any]:
    models = gemini_list_models(api_key, timeout)
    return {"ok": True, "models": models[:20], "detail": f"{len(models)} models available"}


# ── Cohere native ─────────────────────────────────────────────────────────────

_COHERE_BASE = "https://api.cohere.com/v2"


def cohere_generate(
    *,
    api_key: str,
    model: str,
    system: str,
    prompt: str,
    timeout: float = 120,
) -> GenerateResult:
    url = f"{_COHERE_BASE}/chat"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }
    body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }
    resp = _http("POST", url, headers, body, timeout)
    message = resp.get("message") or {}
    content = message.get("content") or []
    text = ""
    for block in content:
        if isinstance(block, dict) and block.get("type") == "text":
            text += str(block.get("text") or "")
    usage = resp.get("usage") or {}
    tokens = usage.get("tokens") or {}
    return GenerateResult(
        text=strip_think(text),
        prompt_tokens=int(tokens.get("input_tokens") or 0),
        completion_tokens=int(tokens.get("output_tokens") or 0),
    )


def cohere_list_models(api_key: str, timeout: float = 10) -> list[str]:
    url = f"{_COHERE_BASE}/models"
    try:
        resp = _http("GET", url, {"Authorization": f"Bearer {api_key}"}, timeout=timeout)
        models = resp.get("models") or []
        return sorted(str(m.get("name") or m) for m in models if isinstance(m, dict))
    except CloudProviderError:
        return ["command-r-plus-08-2024", "command-r-08-2024", "command-r7b-12-2024"]


def cohere_health(api_key: str, timeout: float = 8) -> dict[str, Any]:
    models = cohere_list_models(api_key, timeout)
    return {"ok": True, "models": models[:20], "detail": f"{len(models)} models available"}
