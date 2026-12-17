"""Local embeddings. Tests use a deterministic vector. Ollama is optional."""

import hashlib
import math
import re
from typing import Protocol, cast

from harbor_backend.catalog.loader import load_model_catalog
from harbor_backend.providers.guard import ProviderError, assert_loopback
from harbor_backend.providers.http import request_json

_DIM = 32


class Embedder(Protocol):
    name: str

    def embed(self, text: str) -> list[float]: ...


class EmbeddingError(Exception):
    pass


class FakeEmbedder:
    """Stable stand-in. It does not call a model."""

    name = "fake"

    def embed(self, text: str) -> list[float]:
        vector = [0.0] * _DIM
        for token in _tokens(text):
            digest = hashlib.sha256(token.encode("utf-8")).digest()
            slot = digest[0] % _DIM
            sign = 1.0 if digest[1] % 2 == 0 else -1.0
            vector[slot] += sign
        return _normalize(vector)


class OllamaEmbedder:
    name = "ollama"

    def __init__(self, base_url: str, model_id: str, allow_remote: bool) -> None:
        self.base_url = assert_loopback(base_url, allow_remote)
        self.model_id = model_id

    def embed(self, text: str) -> list[float]:
        from harbor_backend.providers.engines import ollama_tag

        body = request_json(
            "POST",
            f"{self.base_url}/api/embed",
            {"model": ollama_tag(self.model_id), "input": text},
            timeout=180,
        )
        rows = body.get("embeddings")
        if not isinstance(rows, list) or not rows or not isinstance(rows[0], list):
            raise EmbeddingError("Ollama did not return an embedding.")
        values = cast(list[float], rows[0])
        return [float(value) for value in values]


def catalog_embedding_model(profile: str) -> str:
    catalog = load_model_catalog()
    choice = catalog.recommendations["embedding"]
    model_id = getattr(choice, profile, None) or choice.low
    if not model_id:
        raise EmbeddingError("The catalog has no embedding model for this profile.")
    return str(model_id)


def build_embedder(
    kind: str,
    engine_url: str,
    model_id: str,
    allow_remote: bool,
) -> Embedder:
    if kind == "fake":
        return FakeEmbedder()
    if kind == "ollama":
        try:
            return OllamaEmbedder(engine_url, model_id, allow_remote)
        except ProviderError as exc:
            raise EmbeddingError(str(exc)) from exc
    raise EmbeddingError("Set HARBOR_EMBEDDER to fake or ollama.")


def _tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9_]+", text.lower())


def _normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(value * value for value in vector))
    if norm == 0:
        return vector
    return [value / norm for value in vector]
