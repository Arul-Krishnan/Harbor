"""Unit tests for Steps 1-5: resolver, error mapping, preflight, retry, status, reviewer loop."""

from __future__ import annotations

import json
import urllib.error
from io import BytesIO
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from conftest import auth_header

# ── Helpers ───────────────────────────────────────────────────────────────────


def _make_http_error(code: int, body: str) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url="http://localhost/api/generate",
        code=code,
        msg="",
        hdrs=None,  # type: ignore[arg-type]
        fp=BytesIO(body.encode()),
    )


# ── http.py error mapping ─────────────────────────────────────────────────────


class TestHttpErrorMapping:
    def test_404_model_not_found(self) -> None:
        from harbor_backend.providers.http import _map_error

        exc = _map_error(
            "http://localhost/api/generate", 404, '{"error":"model \'foo\' not found"}', "foo"
        )
        assert "isn't installed" in str(exc)
        assert exc.status == 404

    def test_404_wrong_path(self) -> None:
        from harbor_backend.providers.http import _map_error

        exc = _map_error("http://localhost/bad/path", 404, "Not Found", "")
        assert "Wrong endpoint" in str(exc)

    def test_connection_refused(self) -> None:
        import urllib.error

        from harbor_backend.providers.http import request_json

        url_err = urllib.error.URLError("Connection refused")
        with patch("urllib.request.urlopen", side_effect=url_err):
            with pytest.raises(Exception, match="isn't running"):
                request_json("GET", "http://127.0.0.1:11434/api/tags")

    def test_500_server_error(self) -> None:
        from harbor_backend.providers.http import _map_error

        exc = _map_error("http://localhost/api/generate", 500, "internal error", "")
        assert "500" in str(exc)


# ── URL normalization ─────────────────────────────────────────────────────────


class TestUrlNormalization:
    def test_trailing_slash_stripped(self) -> None:
        from harbor_backend.providers.guard import assert_loopback

        result = assert_loopback("http://127.0.0.1:11434/", False)
        assert not result.endswith("/")

    def test_loopback_accepted(self) -> None:
        from harbor_backend.providers.guard import assert_loopback

        assert assert_loopback("http://127.0.0.1:11434", False) == "http://127.0.0.1:11434"

    def test_remote_blocked(self) -> None:
        from harbor_backend.providers.guard import ProviderError, assert_loopback

        with pytest.raises(ProviderError):
            assert_loopback("http://192.168.1.1:11434", False)


# ── ollama_tag: bare name becomes :latest ─────────────────────────────────────


class TestOllamaTag:
    def test_bare_name_becomes_latest(self) -> None:
        from harbor_backend.providers.engines import ollama_tag

        # "qwen2.5-coder" is not in catalog, so it should become "qwen2.5-coder:latest"
        result = ollama_tag("qwen2.5-coder")
        assert result == "qwen2.5-coder:latest"

    def test_tagged_name_passes_through(self) -> None:
        from harbor_backend.providers.engines import ollama_tag

        result = ollama_tag("qwen2.5-coder:7b")
        assert result == "qwen2.5-coder:7b"

    def test_catalog_id_resolves_to_ollama_tag(self) -> None:
        from harbor_backend.providers.engines import ollama_tag

        # qwen2.5-coder-7b-instruct is in catalog with ollamaTag = "qwen2.5-coder:7b"
        result = ollama_tag("qwen2.5-coder-7b-instruct")
        assert result == "qwen2.5-coder:7b"

    def test_empty_string_becomes_latest(self) -> None:
        from harbor_backend.providers.engines import ollama_tag

        result = ollama_tag("")
        # empty string has no colon, so becomes ":latest" — the resolver handles this
        assert result == ":latest" or result == ""


# ── Resolver ──────────────────────────────────────────────────────────────────

INSTALLED_TAGS = ["qwen2.5-coder:7b", "qwen2.5-coder:1.5b", "qwen3:4b", "deepseek-r1:1.5b"]


def _mock_installed(tags: list[str]):
    return patch(
        "harbor_backend.providers.resolver._fetch_installed_tags",
        return_value=tags,
    )


class TestResolver:
    def test_exact_tag_installed(self) -> None:
        from harbor_backend.providers.resolver import resolve_model

        with _mock_installed(INSTALLED_TAGS):
            tag, notice = resolve_model(
                "qwen2.5-coder:7b", "senior-developer", "http://127.0.0.1:11434"
            )
        assert tag == "qwen2.5-coder:7b"
        assert notice is None

    def test_untagged_name_becomes_latest_and_falls_back(self) -> None:
        from harbor_backend.providers.resolver import resolve_model

        # "qwen2.5-coder" → "qwen2.5-coder:latest" not installed → falls back to best coding tag
        with _mock_installed(INSTALLED_TAGS):
            tag, notice = resolve_model(
                "qwen2.5-coder", "senior-developer", "http://127.0.0.1:11434"
            )
        assert tag in INSTALLED_TAGS
        assert notice is not None
        assert "not installed" in notice

    def test_missing_model_falls_back_to_best_coding(self) -> None:
        from harbor_backend.providers.resolver import resolve_model

        with _mock_installed(INSTALLED_TAGS):
            tag, notice = resolve_model(
                "nonexistent:7b", "senior-developer", "http://127.0.0.1:11434"
            )
        assert "qwen2.5-coder" in tag
        assert notice is not None

    def test_empty_model_id_resolves_to_coding_default(self) -> None:
        from harbor_backend.providers.resolver import resolve_model

        with _mock_installed(INSTALLED_TAGS):
            tag, notice = resolve_model("", "senior-developer", "http://127.0.0.1:11434")
        assert "qwen2.5-coder:7b" == tag

    def test_no_models_installed_raises(self) -> None:
        from harbor_backend.providers.resolver import ModelNotInstalledError, resolve_model

        with _mock_installed([]):
            with pytest.raises(ModelNotInstalledError):
                resolve_model("", "senior-developer", "http://127.0.0.1:11434")

    def test_settings_default_used_when_no_explicit(self) -> None:
        from harbor_backend.providers.resolver import resolve_model

        with _mock_installed(["qwen2.5-coder:7b"]):
            tag, _ = resolve_model("", "coder", "http://127.0.0.1:11434")
        assert tag == "qwen2.5-coder:7b"


# ── Preflight ─────────────────────────────────────────────────────────────────


class TestPreflight:
    def test_preflight_ok_when_model_installed(self) -> None:
        from harbor_backend.providers.resolver import preflight_check

        steps = [{"botIds": ["coder"], "agentIds": []}]
        bot_roles = {"coder": "senior-developer"}
        with _mock_installed(["qwen2.5-coder:7b"]):
            checks = preflight_check(steps, bot_roles, "http://127.0.0.1:11434", "", "low")
        assert len(checks) == 1
        assert checks[0]["ok"] is True
        assert checks[0]["resolvedTag"] == "qwen2.5-coder:7b"

    def test_preflight_fails_when_no_models(self) -> None:
        from harbor_backend.providers.resolver import preflight_check

        steps = [{"botIds": ["coder"], "agentIds": []}]
        bot_roles = {"coder": "senior-developer"}
        with _mock_installed([]):
            checks = preflight_check(steps, bot_roles, "http://127.0.0.1:11434", "", "low")
        assert checks[0]["ok"] is False

    def test_preflight_endpoint_returns_ok(self, client: TestClient) -> None:
        steps = [
            {
                "botIds": ["coder"],
                "agentIds": [],
                "id": "s1",
                "kind": "sequential",
                "maxRounds": 1,
                "description": "",
            }
        ]
        with _mock_installed(["qwen2.5-coder:7b"]):
            r = client.post(
                "/api/v1/supervisor/preflight",
                json={"steps": steps, "modelId": ""},
                headers=auth_header(),
            )
        assert r.status_code == 200
        body = r.json()
        assert "ok" in body
        assert "checks" in body


# ── No retry on 404 ───────────────────────────────────────────────────────────


class TestRetryPolicy:
    def test_no_retry_on_404_model_not_found(self) -> None:
        from harbor_backend.providers.http import HttpClientError
        from harbor_backend.supervisor.runner import _is_no_retry

        err = HttpClientError("Model 'foo' isn't installed. Download it or pick another.", 404)
        assert _is_no_retry(err) is True

    def test_retry_on_timeout(self) -> None:
        from harbor_backend.supervisor.runner import _is_no_retry

        assert _is_no_retry(TimeoutError("timed out")) is False

    def test_subagent_fails_fast_on_404(self, tmp_path: Any) -> None:
        from harbor_backend.providers.http import HttpClientError
        from harbor_backend.supervisor.runner import _run_subagent

        class FailModel:
            engine = "ollama"
            calls = 0

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                self.calls += 1
                raise HttpClientError("Model 'x' isn't installed.", 404)

        model = FailModel()
        events: list[dict] = []
        result, _, _ = _run_subagent(
            "coder", {"prompt": "test"}, model, "", {}, lambda e, d: events.append({"e": e, "d": d})
        )
        assert result.status == "failed"
        assert model.calls == 1  # no retry


# ── Failed stage → skipped stages, failed summary ────────────────────────────


class TestStatusPropagation:
    def test_failed_stage_skips_subsequent(self, tmp_path: Any) -> None:
        from harbor_backend.providers.http import HttpClientError
        from harbor_backend.supervisor.runner import run_team
        from harbor_backend.supervisor.schema import TeamRunStep

        class FailFirstModel:
            engine = "ollama"
            call_count = 0

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                self.call_count += 1
                raise HttpClientError("Model 'x' isn't installed.", 404)

        steps = [
            TeamRunStep(
                id="s1",
                kind="sequential",
                agentIds=[],
                botIds=["coder"],
                maxRounds=1,
                description="code",
            ),
            TeamRunStep(
                id="s2",
                kind="sequential",
                agentIds=[],
                botIds=["reviewer"],
                maxRounds=1,
                description="review",
            ),
        ]
        events: list[dict] = []
        result = run_team(
            steps=steps,
            prompt="test",
            root=str(tmp_path),
            model=FailFirstModel(),
            model_id="",
            bot_system_prompts={},
            emit=lambda e, d: events.append({"e": e, "d": d}),
        )
        assert result["status"] == "failed"
        assert "failed" in result["summary"].lower()
        # s2 should be skipped
        step_events = {
            ev["d"]["stepId"]: ev["d"]["status"]
            for ev in events
            if ev["e"] == "team_step" and "stepId" in ev["d"]
        }
        assert step_events.get("s2") == "skipped"

    def test_summary_says_failed_not_complete(self, tmp_path: Any) -> None:
        from harbor_backend.providers.http import HttpClientError
        from harbor_backend.supervisor.runner import run_team
        from harbor_backend.supervisor.schema import TeamRunStep

        class AlwaysFail:
            engine = "ollama"

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                raise HttpClientError("Model 'x' isn't installed.", 404)

        steps = [
            TeamRunStep(
                id="s1",
                kind="sequential",
                agentIds=[],
                botIds=["coder"],
                maxRounds=1,
                description="",
            )
        ]
        result = run_team(
            steps=steps,
            prompt="t",
            root=str(tmp_path),
            model=AlwaysFail(),
            model_id="",
            bot_system_prompts={},
        )
        assert result["status"] == "failed"
        assert "complete" not in result["summary"].lower()


# ── Reviewer loop ─────────────────────────────────────────────────────────────


class TestReviewerLoop:
    def test_loop_stops_on_coder_failure(self, tmp_path: Any) -> None:
        from harbor_backend.providers.http import HttpClientError
        from harbor_backend.supervisor.runner import run_team
        from harbor_backend.supervisor.schema import TeamRunStep

        class CoderFails:
            engine = "ollama"
            calls: list[str] = []

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                data = json.loads(prompt) if prompt.startswith("{") else {}
                agent_id = data.get("agentId", "")
                self.calls.append(agent_id)
                if agent_id == "coder":
                    raise HttpClientError("Model 'x' isn't installed.", 404)
                from harbor_backend.providers.engines import GenerateResult

                return GenerateResult(
                    text='{"summary":"ok","status":"done"}', prompt_tokens=1, completion_tokens=1
                )

        model = CoderFails()
        steps = [
            TeamRunStep(
                id="loop",
                kind="reviewer-loop",
                agentIds=[],
                botIds=["coder", "reviewer"],
                maxRounds=3,
                description="",
            )
        ]
        result = run_team(
            steps=steps,
            prompt="t",
            root=str(tmp_path),
            model=model,
            model_id="",
            bot_system_prompts={},
        )
        assert result["status"] == "failed"
        # reviewer should never have been called
        assert "reviewer" not in model.calls

    def test_loop_stops_on_approval(self, tmp_path: Any) -> None:
        from harbor_backend.providers.engines import GenerateResult
        from harbor_backend.supervisor.runner import run_team
        from harbor_backend.supervisor.schema import TeamRunStep

        call_count = {"n": 0}

        class ApproveSecondRound:
            engine = "ollama"

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                call_count["n"] += 1
                data = json.loads(prompt) if prompt.startswith("{") else {}
                agent_id = data.get("agentId", "")
                if agent_id == "reviewer":
                    return GenerateResult(
                        text='{"summary":"LGTM approved","status":"done"}',
                        prompt_tokens=1,
                        completion_tokens=1,
                    )
                return GenerateResult(
                    text='{"summary":"done","status":"done"}', prompt_tokens=1, completion_tokens=1
                )

        steps = [
            TeamRunStep(
                id="loop",
                kind="reviewer-loop",
                agentIds=[],
                botIds=["coder", "reviewer"],
                maxRounds=3,
                description="",
            )
        ]
        result = run_team(
            steps=steps,
            prompt="t",
            root=str(tmp_path),
            model=ApproveSecondRound(),
            model_id="",
            bot_system_prompts={},
        )
        assert result["status"] == "done"
        # Should stop after first round (approved immediately)
        assert call_count["n"] <= 3  # coder + reviewer + supervisor summary

    def test_loop_max_rounds_configurable(self, tmp_path: Any) -> None:
        from harbor_backend.providers.engines import GenerateResult
        from harbor_backend.supervisor.runner import run_team
        from harbor_backend.supervisor.schema import TeamRunStep

        call_count = {"coder": 0, "reviewer": 0}

        class NeverApprove:
            engine = "ollama"

            def generate(self, *, system: str, prompt: str, model_id: str) -> Any:
                data = json.loads(prompt) if prompt.startswith("{") else {}
                agent_id = data.get("agentId", "")
                if agent_id == "coder":
                    call_count["coder"] += 1
                elif agent_id == "reviewer":
                    call_count["reviewer"] += 1
                return GenerateResult(
                    text='{"summary":"needs work","status":"done"}',
                    prompt_tokens=1,
                    completion_tokens=1,
                )

        steps = [
            TeamRunStep(
                id="loop",
                kind="reviewer-loop",
                agentIds=[],
                botIds=["coder", "reviewer"],
                maxRounds=5,
                description="",
            )
        ]
        run_team(
            steps=steps,
            prompt="t",
            root=str(tmp_path),
            model=NeverApprove(),
            model_id="",
            bot_system_prompts={},
            max_reviewer_rounds=2,
        )
        assert call_count["coder"] == 2
        assert call_count["reviewer"] == 2


# ── Health endpoint ───────────────────────────────────────────────────────────


class TestHealthEndpoint:
    def test_health_includes_ollama_field(self, client: TestClient) -> None:
        r = client.get("/api/v1/health", headers=auth_header())
        assert r.status_code == 200
        body = r.json()
        assert "ollama" in body
        assert "reachable" in body["ollama"]

    def test_health_ping_no_auth(self, client: TestClient) -> None:
        r = client.get("/api/v1/health/ping")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

    def test_health_ok_fields(self, client: TestClient) -> None:
        r = client.get("/api/v1/health", headers=auth_header())
        body = r.json()
        assert body["status"] == "ok"
        assert body["database"] == "ok"
        assert body["version"]
