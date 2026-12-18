"""Ollama and llama.cpp adapters. Callers use this module, not engine URLs."""

import logging
import re
import time
from typing import Any, Protocol, cast

from harbor_backend.providers.guard import ProviderError, assert_loopback
from harbor_backend.providers.http import HttpClientError, request_json
from harbor_backend.providers.http import request_json_with_retry as _request_json_with_retry

agent_logger = logging.getLogger("harbor.agent")

_THINK = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_THINK_OPEN = re.compile(r"<think>.*", re.IGNORECASE | re.DOTALL)

# 8 GB VRAM budget: model weights + KV cache. Conservative default.
_VRAM_BYTES = 8 * 1024**3
_BYTES_PER_TOKEN_KV = 512  # rough estimate for q8_0 KV cache


def ollama_model_context_length(base_url: str, tag: str) -> int | None:
    """Query /api/show and return the model's maximum context length, or None."""
    try:
        body = request_json("POST", f"{base_url}/api/show", {"name": tag}, timeout=10)
        info = body.get("model_info") or {}
        for key, value in info.items():
            if key.endswith(".context_length") and isinstance(value, int):
                return value
        ctx = body.get("context_length")
        if isinstance(ctx, int):
            return ctx
    except Exception:
        pass
    return None


def ollama_model_size_bytes(base_url: str, tag: str) -> int:
    """Return the model's weight size in bytes from /api/show, or 0."""
    try:
        body = request_json("POST", f"{base_url}/api/show", {"name": tag}, timeout=10)
        details = body.get("details") or {}
        # parameter_size like "7B" -> rough bytes estimate
        param_str = str(details.get("parameter_size") or "")
        if param_str.endswith("B"):
            try:
                billions = float(param_str[:-1])
                # Q4 quantization: ~0.5 bytes/param
                return int(billions * 1e9 * 0.5)
            except ValueError:
                pass
    except Exception:
        pass
    return 0


def context_info(base_url: str, tag: str, requested: int | None = None) -> dict[str, object]:
    """Return context metadata for the UI: max, safe default, VRAM warning."""
    max_ctx = ollama_model_context_length(base_url, tag)
    model_bytes = ollama_model_size_bytes(base_url, tag)
    available_vram = max(0, _VRAM_BYTES - model_bytes)
    vram_limit = max(2048, available_vram // _BYTES_PER_TOKEN_KV)
    safe = safe_num_ctx(max_ctx, requested, model_bytes)
    warn = requested is not None and requested > 0 and requested > vram_limit
    return {
        "maxCtx": max_ctx,
        "safeDefault": safe,
        "vramLimitCtx": vram_limit,
        "warnVram": warn,
        "modelSizeBytes": model_bytes,
    }


def safe_num_ctx(max_ctx: int | None, requested: int | None, model_size_bytes: int = 0) -> int:
    """Return a num_ctx that fits in 8 GB VRAM. Warns via return value capping."""
    # Estimate available VRAM for KV cache after model weights
    available = max(0, _VRAM_BYTES - model_size_bytes)
    vram_limit = max(2048, available // _BYTES_PER_TOKEN_KV)
    cap = min(max_ctx or 131072, vram_limit)
    if requested and requested > 0:
        return min(requested, cap)
    # Default: 16K or cap, whichever is smaller (FIX 5: spec says num_ctx 16384)
    return min(16384, cap)


def strip_think(text: str) -> str:
    """Drop reasoning traces so the answer is what the rest of Harbor parses."""
    closed = _THINK.sub("", text)
    return _THINK_OPEN.sub("", closed).strip()


class GenerateResult:
    def __init__(self, text: str, prompt_tokens: int, completion_tokens: int) -> None:
        self.text = text
        self.prompt_tokens = prompt_tokens
        self.completion_tokens = completion_tokens


class Engine(Protocol):
    engine: str

    def health(self) -> dict[str, Any]: ...

    def load(self, model_id: str) -> None: ...

    def unload(self, model_id: str) -> None: ...

    def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult: ...


def ollama_tag(model_id: str) -> str:
    """Catalog ids are not Ollama tags. Unknown ids pass through for tests."""
    from harbor_backend.catalog.loader import load_model_catalog

    for model in load_model_catalog().models:
        if model.id == model_id and model.ollama_tag:
            return model.ollama_tag
    # Treat bare names (no colon) as name:latest so Ollama doesn't 404
    if model_id and ":" not in model_id:
        return f"{model_id}:latest"
    return model_id


class OllamaEngine:
    engine = "ollama"

    def __init__(
        self,
        base_url: str,
        allow_remote: bool = False,
        num_ctx: int | None = None,
    ) -> None:
        self.base_url = assert_loopback(base_url, allow_remote)
        self._resident: str | None = None
        self._num_ctx = num_ctx  # None = auto-detect per model
        self._ctx_cache: dict[str, int] = {}

    def _resolve_ctx(self, tag: str) -> int:
        if tag not in self._ctx_cache:
            max_ctx = ollama_model_context_length(self.base_url, tag)
            self._ctx_cache[tag] = safe_num_ctx(max_ctx, self._num_ctx)
        return self._ctx_cache[tag]

    def health(self) -> dict[str, Any]:
        body = request_json("GET", f"{self.base_url}/api/version")
        return {
            "ok": True,
            "detail": str(body.get("version", "ollama")),
            "memory": body.get("memory"),
        }

    def load(self, model_id: str) -> None:
        tag = self._resolve_tag(model_id)
        num_ctx = self._resolve_ctx(tag)
        request_json(
            "POST",
            f"{self.base_url}/api/generate",
            {
                "model": tag,
                "prompt": "",
                "stream": False,
                "keep_alive": "10m",
                "options": {"num_ctx": num_ctx},
            },
            _model_hint=tag,
        )
        self._resident = tag

    def unload(self, model_id: str) -> None:
        tag = ollama_tag(model_id)
        request_json(
            "POST",
            f"{self.base_url}/api/generate",
            {"model": tag, "prompt": "", "stream": False, "keep_alive": 0},
            _model_hint=tag,
        )
        if self._resident == tag:
            self._resident = None

    def _resolve_tag(self, model_id: str) -> str:
        """Resolve model_id to an installed tag, falling back via resolver."""
        raw_tag = ollama_tag(model_id)
        # Only invoke the full resolver when model_id is empty/auto/local
        # For any other name, trust ollama_tag (which appends :latest for bare names)
        if not model_id or model_id in ("auto", "local"):
            from harbor_backend.providers.resolver import ModelNotInstalledError, resolve_model

            try:
                resolved, notice = resolve_model("", "", self.base_url)
                if notice:
                    agent_logger.warning("model resolver: %s", notice)
                return resolved
            except ModelNotInstalledError as exc:
                raise HttpClientError(str(exc)) from exc
        return raw_tag

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult:
        tag = self._resolve_tag(model_id)
        url = f"{self.base_url}/api/generate"
        agent_logger.info("ollama generate | model=%s url=%s num_predict=%s", tag, url, num_predict)
        if self._resident and self._resident != tag:
            self.unload(self._resident)
        self._resident = tag
        num_ctx = self._resolve_ctx(tag)
        # FIX 5: use per-stage num_predict; default 1200
        effective_num_predict = num_predict if num_predict is not None else 1200
        req_body = {
            "model": tag,
            "system": system,
            "prompt": prompt,
            "stream": False,
            "think": False,
            "format": "json",
            "keep_alive": "30m",
            "options": {
                "temperature": 0.1,
                "num_predict": effective_num_predict,
                "num_ctx": num_ctx,
                "num_gpu": 99,  # auto-use all available GPU layers
            },
        }
        t0 = time.perf_counter()
        try:
            # FIX 6: use httpx with separate connect/read timeouts and retry
            body = _request_json_with_retry(
                "POST",
                url,
                req_body,
                connect_timeout=10.0,
                read_timeout=600.0,
                _model_hint=tag,
            )
        except HttpClientError as exc:
            agent_logger.error(
                "ollama generate FAILED | model=%s url=%s status=%s error=%s",
                tag,
                url,
                exc.status,
                exc,
            )
            raise
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        load_ms = int(body.get("load_duration", 0) / 1e6)
        prompt_ms = int(body.get("prompt_eval_duration", 0) / 1e6)
        eval_ms = int(body.get("eval_duration", 0) / 1e6)
        agent_logger.info(
            "ollama generate OK | model=%s prompt_tokens=%s completion_tokens=%s "
            "load_ms=%s prompt_ms=%s eval_ms=%s total_ms=%s",
            tag,
            body.get("prompt_eval_count", 0),
            body.get("eval_count", 0),
            load_ms,
            prompt_ms,
            eval_ms,
            elapsed_ms,
        )
        return GenerateResult(
            text=strip_think(str(body.get("response", ""))),
            prompt_tokens=int(body.get("prompt_eval_count") or 0),
            completion_tokens=int(body.get("eval_count") or 0),
        )


class LlamaCppEngine:
    engine = "llama.cpp"

    def __init__(self, base_url: str, allow_remote: bool = False) -> None:
        self.base_url = assert_loopback(base_url, allow_remote)

    def health(self) -> dict[str, Any]:
        body = request_json("GET", f"{self.base_url}/health")
        return {
            "ok": body.get("status") == "ok",
            "detail": "llama.cpp",
            "memory": body.get("memory"),
        }

    def load(self, model_id: str) -> None:
        request_json("POST", f"{self.base_url}/load", {"model": model_id})

    def unload(self, model_id: str) -> None:
        request_json("POST", f"{self.base_url}/unload", {"model": model_id})

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult:
        body = request_json(
            "POST",
            f"{self.base_url}/completion",
            {"prompt": f"{system}\n{prompt}", "n_predict": num_predict or 256},
        )
        raw_timings = body.get("timings")
        timings = cast(dict[str, Any], raw_timings) if isinstance(raw_timings, dict) else {}
        prompt_n = timings.get("prompt_n")
        predicted_n = timings.get("predicted_n")
        return GenerateResult(
            text=strip_think(str(body.get("content", ""))),
            prompt_tokens=int(prompt_n or 0),
            completion_tokens=int(predicted_n or 0),
        )


class EngineSession:
    """Switch models in-process. The IDE is not restarted."""

    def __init__(self) -> None:
        self.engine: Engine | None = None
        self.model_id: str | None = None
        self.last_load_ms: int | None = None

    def switch(self, engine: Engine, model_id: str) -> dict[str, str | None]:
        if (
            self.engine is not None
            and self.model_id
            and (self.engine.engine != engine.engine or self.model_id != model_id)
        ):
            self.engine.unload(self.model_id)
        started = time.perf_counter()
        engine.load(model_id)
        self.last_load_ms = int((time.perf_counter() - started) * 1000)
        self.engine = engine
        self.model_id = model_id
        return {"engine": engine.engine, "modelId": model_id, "loadMs": str(self.last_load_ms)}


def open_engine(
    kind: str, base_url: str, allow_remote: bool = False, num_ctx: int | None = None
) -> Engine:
    if kind == "ollama":
        return OllamaEngine(base_url, allow_remote, num_ctx)
    if kind == "llama.cpp":
        return LlamaCppEngine(base_url, allow_remote)
    raise ProviderError("That engine is not implemented.")
