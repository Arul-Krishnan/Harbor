"""Hybrid lexical and vector search inside a fixed character budget."""

import math
import re
from typing import Any

from harbor_backend.indexing.scan import CONTEXT_BUDGET_CHARS


def hybrid_search(
    chunks: list[dict[str, Any]],
    query: str,
    query_vector: list[float],
    budget: int = CONTEXT_BUDGET_CHARS,
) -> dict[str, Any]:
    ranked = sorted(chunks, key=lambda chunk: _score(chunk, query, query_vector), reverse=True)
    chosen: list[dict[str, Any]] = []
    parts: list[str] = []
    used = 0
    for chunk in ranked:
        if _score(chunk, query, query_vector) <= 0 and chosen:
            break
        header = f"{chunk['path']}:{chunk['startLine']}-{chunk['endLine']} {chunk['symbol']}\n"
        piece = header + str(chunk["text"])
        separator = 1 if parts else 0
        room = budget - used - separator
        if room <= 0:
            break
        if len(piece) > room:
            piece = piece[:room]
        parts.append(piece)
        used += separator + len(piece)
        chosen.append({**chunk, "score": round(_score(chunk, query, query_vector), 4)})
        if used >= budget:
            break
    context = "\n".join(parts)
    return {"budgetChars": budget, "usedChars": len(context), "chunks": chosen, "context": context}


def _score(chunk: dict[str, Any], query: str, query_vector: list[float]) -> float:
    lexical = _overlap(query, f"{chunk['symbol']}\n{chunk['text']}")
    vector = _cosine(query_vector, list(chunk["embedding"]))
    return (0.45 * lexical) + (0.55 * max(vector, 0.0))


def _overlap(query: str, text: str) -> float:
    wanted = set(re.findall(r"[a-z0-9_]+", query.lower()))
    if not wanted:
        return 0.0
    have = set(re.findall(r"[a-z0-9_]+", text.lower()))
    return len(wanted & have) / len(wanted)


def _cosine(left: list[float], right: list[float]) -> float:
    if not left or not right or len(left) != len(right):
        return 0.0
    dot = sum(a * b for a, b in zip(left, right, strict=True))
    left_norm = math.sqrt(sum(value * value for value in left))
    right_norm = math.sqrt(sum(value * value for value in right))
    if left_norm == 0 or right_norm == 0:
        return 0.0
    return dot / (left_norm * right_norm)
