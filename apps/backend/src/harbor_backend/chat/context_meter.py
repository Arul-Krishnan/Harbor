"""Token counting, budget management, and context compaction for chat."""

from __future__ import annotations

import re
from typing import Any

# Rough estimate: 1 token ≈ 4 chars for English/code.
_CHARS_PER_TOKEN = 4
_COMPACTION_THRESHOLD = 0.75  # compact when usage exceeds 75% of budget


def estimate_tokens(text: str) -> int:
    """Estimate token count without a real tokenizer."""
    return max(1, len(text) // _CHARS_PER_TOKEN)


def trim_tool_output(text: str, max_tokens: int = 512) -> str:
    """Keep head + tail + matched sections; drop the middle when too long."""
    max_chars = max_tokens * _CHARS_PER_TOKEN
    if len(text) <= max_chars:
        return text
    head = max_chars // 3
    tail = max_chars // 3
    return text[:head] + "\n…[trimmed]…\n" + text[-tail:]


def build_context_breakdown(
    system: str,
    rules: str,
    files: str,
    history: list[dict[str, Any]],
    tool_outputs: list[str],
) -> dict[str, int]:
    """Return per-section token estimates."""
    history_text = " ".join(m.get("content", "") for m in history)
    tool_text = " ".join(tool_outputs)
    return {
        "system": estimate_tokens(system),
        "rules": estimate_tokens(rules),
        "files": estimate_tokens(files),
        "history": estimate_tokens(history_text),
        "toolOutput": estimate_tokens(tool_text),
    }


def total_tokens(breakdown: dict[str, int]) -> int:
    return sum(breakdown.values())


def should_compact(used: int, budget: int) -> bool:
    return budget > 0 and used / budget >= _COMPACTION_THRESHOLD


def compact_history(
    history: list[dict[str, Any]],
    model: Any,
    model_id: str,
    budget_tokens: int,
) -> tuple[list[dict[str, Any]], bool]:
    """Summarise old messages when history is too large. Returns (new_history, compacted)."""
    if not history:
        return history, False
    history_tokens = estimate_tokens(" ".join(m.get("content", "") for m in history))
    if not should_compact(history_tokens, budget_tokens):
        return history, False

    # Keep the last 4 messages verbatim; summarise the rest.
    keep_tail = history[-4:]
    to_summarise = history[:-4]
    if not to_summarise:
        return history, False

    combined = "\n".join(
        f"{m.get('role','?')}: {m.get('content','')}" for m in to_summarise
    )
    try:
        result = model.generate(
            system="Summarise the following conversation in 3-5 sentences. Be concise.",
            prompt=combined[:8000],
            model_id=model_id,
        )
        summary_text = result.text.strip() or combined[:400]
    except Exception:
        summary_text = combined[:400]

    summary_msg: dict[str, Any] = {
        "role": "assistant",
        "content": f"[Conversation compacted]\n{summary_text}",
        "compacted": True,
    }
    return [summary_msg, *keep_tail], True


def safe_vram_ctx(model_size_bytes: int, vram_bytes: int = 8 * 1024**3) -> int:
    """Return a context length that fits in available VRAM after model weights."""
    _BYTES_PER_TOKEN_KV = 512
    available = max(0, vram_bytes - model_size_bytes)
    return max(2048, available // _BYTES_PER_TOKEN_KV)
