"""Persist AI provider configurations to ~/.harbor/ai-providers.json.

Keys are stored as base64-encoded strings. The caller is responsible for
encryption/decryption (the Electron main process uses safeStorage; the backend
stores the already-encrypted blob it receives from the frontend).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_FILE = "ai-providers.json"

# ── catalog of known providers ────────────────────────────────────────────────

PROVIDER_CATALOG: list[dict[str, Any]] = [
    # ── Local ──────────────────────────────────────────────────────────────
    {
        "id": "ollama",
        "label": "Ollama (local)",
        "kind": "ollama",
        "baseUrl": "http://127.0.0.1:11434",
        "requiresKey": False,
        "defaultModel": "",
        "description": "Run open-weight models locally. No API key required.",
        "docsUrl": "https://ollama.com",
        "free": True,
        "local": True,
        "models": [],
    },
    # ── Free / open-weight cloud ────────────────────────────────────────────
    {
        "id": "groq",
        "label": "Groq",
        "kind": "openai-compat",
        "baseUrl": "https://api.groq.com/openai/v1",
        "requiresKey": True,
        "defaultModel": "llama-3.3-70b-versatile",
        "description": "Fast inference on open-weight models. Free tier available.",
        "docsUrl": "https://console.groq.com",
        "free": True,
        "local": False,
        "models": [
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant",
            "llama3-70b-8192",
            "llama3-8b-8192",
            "mixtral-8x7b-32768",
            "gemma2-9b-it",
            "gemma-7b-it",
            "openai/gpt-oss-20b",
            "openai/gpt-oss-120b",
        ],
    },
    {
        "id": "openrouter",
        "label": "OpenRouter",
        "kind": "openai-compat",
        "baseUrl": "https://openrouter.ai/api/v1",
        "requiresKey": True,
        "defaultModel": "openai/gpt-oss-120b:free",
        "description": "Route to hundreds of models. Free variants available.",
        "docsUrl": "https://openrouter.ai",
        "free": True,
        "local": False,
        "models": [
            "openai/gpt-oss-120b:free",
            "openai/gpt-oss-20b:free",
            "meta-llama/llama-3.3-70b-instruct:free",
            "meta-llama/llama-3.1-8b-instruct:free",
            "google/gemma-3-27b-it:free",
            "mistralai/mistral-7b-instruct:free",
            "deepseek/deepseek-r1:free",
            "deepseek/deepseek-chat:free",
            "qwen/qwen3-235b-a22b:free",
            "qwen/qwen3-30b-a3b:free",
        ],
    },
    {
        "id": "sambanova",
        "label": "SambaNova",
        "kind": "openai-compat",
        "baseUrl": "https://api.sambanova.ai/v1",
        "requiresKey": True,
        "defaultModel": "Meta-Llama-3.3-70B-Instruct",
        "description": "High-throughput inference. Free tier available.",
        "docsUrl": "https://cloud.sambanova.ai",
        "free": True,
        "local": False,
        "models": [
            "Meta-Llama-3.3-70B-Instruct",
            "Meta-Llama-3.1-405B-Instruct",
            "Meta-Llama-3.1-8B-Instruct",
            "Qwen2.5-72B-Instruct",
            "DeepSeek-R1",
            "gpt-oss-120b",
        ],
    },
    {
        "id": "together",
        "label": "Together AI",
        "kind": "openai-compat",
        "baseUrl": "https://api.together.xyz/v1",
        "requiresKey": True,
        "defaultModel": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        "description": "Open-source models with generous free credits.",
        "docsUrl": "https://api.together.ai",
        "free": True,
        "local": False,
        "models": [
            "meta-llama/Llama-3.3-70B-Instruct-Turbo",
            "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
            "mistralai/Mixtral-8x7B-Instruct-v0.1",
            "Qwen/Qwen2.5-72B-Instruct-Turbo",
            "deepseek-ai/DeepSeek-R1",
        ],
    },
    {
        "id": "cerebras",
        "label": "Cerebras",
        "kind": "openai-compat",
        "baseUrl": "https://api.cerebras.ai/v1",
        "requiresKey": True,
        "defaultModel": "llama3.3-70b",
        "description": "Ultra-fast inference on Llama models. Free tier available.",
        "docsUrl": "https://cloud.cerebras.ai",
        "free": True,
        "local": False,
        "models": ["llama3.3-70b", "llama3.1-8b", "llama-4-scout-17b-16e-instruct"],
    },
    # ── Paid commercial ─────────────────────────────────────────────────────
    {
        "id": "openai",
        "label": "OpenAI",
        "kind": "openai-compat",
        "baseUrl": "https://api.openai.com/v1",
        "requiresKey": True,
        "defaultModel": "gpt-4o",
        "description": "GPT-4o, o3, o4-mini and more.",
        "docsUrl": "https://platform.openai.com",
        "free": False,
        "local": False,
        "models": [
            "gpt-4o",
            "gpt-4o-mini",
            "o3",
            "o3-mini",
            "o4-mini",
            "gpt-4-turbo",
            "gpt-3.5-turbo",
        ],
    },
    {
        "id": "anthropic",
        "label": "Anthropic",
        "kind": "anthropic",
        "baseUrl": "https://api.anthropic.com/v1",
        "requiresKey": True,
        "defaultModel": "claude-sonnet-4-5",
        "description": "Claude Opus, Sonnet, and Haiku.",
        "docsUrl": "https://console.anthropic.com",
        "free": False,
        "local": False,
        "models": [
            "claude-opus-4-5",
            "claude-sonnet-4-5",
            "claude-haiku-4-5",
            "claude-3-7-sonnet-20250219",
            "claude-3-5-haiku-20241022",
        ],
    },
    {
        "id": "gemini",
        "label": "Google Gemini",
        "kind": "gemini",
        "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
        "requiresKey": True,
        "defaultModel": "gemini-2.5-flash",
        "description": "Gemini 2.5 Pro, Flash, and more.",
        "docsUrl": "https://aistudio.google.com",
        "free": False,
        "local": False,
        "models": [
            "gemini-2.5-pro",
            "gemini-2.5-flash",
            "gemini-2.0-flash",
            "gemini-1.5-pro",
            "gemini-1.5-flash",
        ],
    },
    {
        "id": "deepseek",
        "label": "DeepSeek",
        "kind": "openai-compat",
        "baseUrl": "https://api.deepseek.com/v1",
        "requiresKey": True,
        "defaultModel": "deepseek-chat",
        "description": "DeepSeek-V3 and DeepSeek-R1 reasoning model.",
        "docsUrl": "https://platform.deepseek.com",
        "free": False,
        "local": False,
        "models": ["deepseek-chat", "deepseek-reasoner"],
    },
    {
        "id": "mistral",
        "label": "Mistral AI",
        "kind": "openai-compat",
        "baseUrl": "https://api.mistral.ai/v1",
        "requiresKey": True,
        "defaultModel": "mistral-large-latest",
        "description": "Mistral Large, Codestral, and open models.",
        "docsUrl": "https://console.mistral.ai",
        "free": False,
        "local": False,
        "models": [
            "mistral-large-latest",
            "mistral-medium-latest",
            "mistral-small-latest",
            "codestral-latest",
            "open-mistral-nemo",
        ],
    },
    {
        "id": "cohere",
        "label": "Cohere",
        "kind": "cohere",
        "baseUrl": "https://api.cohere.com/v2",
        "requiresKey": True,
        "defaultModel": "command-r-plus-08-2024",
        "description": "Command R+ for RAG and enterprise use.",
        "docsUrl": "https://dashboard.cohere.com",
        "free": False,
        "local": False,
        "models": [
            "command-r-plus-08-2024",
            "command-r-08-2024",
            "command-r7b-12-2024",
        ],
    },
    {
        "id": "perplexity",
        "label": "Perplexity",
        "kind": "openai-compat",
        "baseUrl": "https://api.perplexity.ai",
        "requiresKey": True,
        "defaultModel": "sonar-pro",
        "description": "Online models with web search.",
        "docsUrl": "https://www.perplexity.ai/settings/api",
        "free": False,
        "local": False,
        "models": ["sonar-pro", "sonar", "sonar-reasoning-pro", "sonar-reasoning"],
    },
    {
        "id": "xai",
        "label": "xAI Grok",
        "kind": "openai-compat",
        "baseUrl": "https://api.x.ai/v1",
        "requiresKey": True,
        "defaultModel": "grok-3",
        "description": "Grok 3 and Grok 3 Mini.",
        "docsUrl": "https://console.x.ai",
        "free": False,
        "local": False,
        "models": ["grok-3", "grok-3-mini", "grok-3-fast", "grok-3-mini-fast"],
    },
    {
        "id": "fireworks",
        "label": "Fireworks AI",
        "kind": "openai-compat",
        "baseUrl": "https://api.fireworks.ai/inference/v1",
        "requiresKey": True,
        "defaultModel": "accounts/fireworks/models/llama-v3p3-70b-instruct",
        "description": "Fast open-source model inference.",
        "docsUrl": "https://fireworks.ai",
        "free": False,
        "local": False,
        "models": [
            "accounts/fireworks/models/llama-v3p3-70b-instruct",
            "accounts/fireworks/models/llama-v3p1-8b-instruct",
            "accounts/fireworks/models/deepseek-r1",
            "accounts/fireworks/models/qwen2p5-72b-instruct",
        ],
    },
    {
        "id": "custom",
        "label": "Custom / Self-hosted",
        "kind": "openai-compat",
        "baseUrl": "",
        "requiresKey": False,
        "defaultModel": "",
        "description": "Any OpenAI-compatible endpoint (vLLM, LM Studio, LocalAI, etc.).",
        "docsUrl": "",
        "free": True,
        "local": True,
        "models": [],
    },
]

PROVIDER_BY_ID: dict[str, dict[str, Any]] = {p["id"]: p for p in PROVIDER_CATALOG}


# ── persistence ───────────────────────────────────────────────────────────────


def _path(data_dir: Path) -> Path:
    return data_dir / _FILE


def read_providers(data_dir: Path) -> list[dict[str, Any]]:
    """Return saved provider configs merged with catalog defaults."""
    saved: dict[str, dict[str, Any]] = {}
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            for item in raw:
                if isinstance(item, dict) and isinstance(item.get("id"), str):
                    saved[item["id"]] = item
    except (OSError, json.JSONDecodeError):
        pass

    result = []
    for catalog_entry in PROVIDER_CATALOG:
        pid = catalog_entry["id"]
        merged = {**catalog_entry}
        if pid in saved:
            s = saved[pid]
            # Overlay user-saved fields (never expose the raw key)
            for field in ("enabled", "apiKey", "baseUrl", "defaultModel", "customModels"):
                if field in s:
                    merged[field] = s[field]
        result.append(merged)

    # Append any user-created custom entries not in the catalog
    for pid, s in saved.items():
        if pid not in PROVIDER_BY_ID:
            result.append(s)

    return result


def write_provider(data_dir: Path, provider_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Upsert a single provider config. Returns the merged entry."""
    saved: list[dict[str, Any]] = []
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            saved = [item for item in raw if isinstance(item, dict)]
    except (OSError, json.JSONDecodeError):
        pass

    existing = next((item for item in saved if item.get("id") == provider_id), None)
    if existing is None:
        catalog = PROVIDER_BY_ID.get(provider_id, {})
        existing = {"id": provider_id, **{k: v for k, v in catalog.items() if k != "models"}}
        saved.append(existing)

    for field in ("enabled", "apiKey", "baseUrl", "defaultModel", "customModels", "label", "kind"):
        if field in patch:
            existing[field] = patch[field]

    data_dir.mkdir(parents=True, exist_ok=True)
    _path(data_dir).write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")
    return existing


def delete_provider(data_dir: Path, provider_id: str) -> None:
    """Remove a user-created provider (catalog entries cannot be deleted, only disabled)."""
    saved: list[dict[str, Any]] = []
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            saved = [item for item in raw if isinstance(item, dict)]
    except (OSError, json.JSONDecodeError):
        pass
    saved = [item for item in saved if item.get("id") != provider_id]
    data_dir.mkdir(parents=True, exist_ok=True)
    _path(data_dir).write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")


def get_active_provider(data_dir: Path) -> dict[str, Any] | None:
    """Return the first enabled provider with a key (or Ollama if running)."""
    for p in read_providers(data_dir):
        if p.get("enabled") and (p.get("apiKey") or p.get("kind") == "ollama"):
            return p
    return None
