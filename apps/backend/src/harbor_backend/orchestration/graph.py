"""LangGraph workflow runner. Models are reached only through the provider object."""

# LangGraph publishes no type stubs. The graph object is treated as Any.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

import json
import time
from typing import Any, Protocol, TypedDict
from uuid import uuid4

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from harbor_backend.orchestration.registry import AgentRecord
from harbor_backend.providers.engines import GenerateResult


class LocalModel(Protocol):
    engine: str

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult: ...


class WorkflowError(Exception):
    pass


class GraphState(TypedDict, total=False):
    context: dict[str, Any]
    completed: list[str]
    prompt_tokens: int
    completion_tokens: int
    runtime_ms: int
    status: str
    error: str | None
    decision: bool | None
    approval_prompt: str | None


class FakeModel:
    """Deterministic stand-in. Tests and the review script use this, not a network model."""

    engine = "fake"

    def __init__(self) -> None:
        self.calls: list[str] = []

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult:
        del system, model_id, num_predict
        self.calls.append(prompt)
        if "FAIL_ONCE" in prompt and prompt not in self.calls[:-1]:
            raise TimeoutError("simulated timeout")
        text = json.dumps(_fake_body(prompt))
        return GenerateResult(text=text, prompt_tokens=4, completion_tokens=6)


def _fake_body(prompt: str) -> dict[str, Any]:
    raw = prompt.removeprefix("FAIL_ONCE ").strip()
    ask = ""
    try:
        loaded = json.loads(raw)
    except json.JSONDecodeError:
        loaded = None
    if isinstance(loaded, dict):
        ask = str(loaded.get("ask") or "")

    # ── Agent graph stage responses ───────────────────────────────────────────
    # Chat service calls have {"mode": "ask"|"edit"|"agent"|"review"|"plan",
    # "prompt": ..., "context": ...} — skip agent detection for those.
    _is_chat_service = (
        isinstance(loaded, dict) and "mode" in loaded and "prompt" in loaded and "context" in loaded
    )
    if isinstance(loaded, dict) and not _is_chat_service:
        # gather stage: goal + repo_map
        if "goal" in loaded and "repo_map" in loaded:
            return {"reads": [], "searches": []}
        # clarify stage: goal + criteria, no context/step
        if (
            "goal" in loaded
            and "criteria" in loaded
            and "context" not in loaded
            and "step" not in loaded
        ):
            return {"needed": False, "question": "", "options": []}
        # plan stage: goal + context + criteria, no step
        if (
            "goal" in loaded
            and "context" in loaded
            and "criteria" in loaded
            and "step" not in loaded
        ):
            goal_text = str(loaded.get("goal") or "")
            path = "src/layouts/Layout.tsx"
            if "layout" in goal_text.lower():
                path = "src/layouts/Layout.tsx"
            elif "button" in goal_text.lower():
                path = "src/components/Button.tsx"
            elif "hello" in goal_text.lower():
                path = "src/hello.ts"
            elif "subtract" in goal_text.lower():
                path = "src/util.ts"
            elif "backend" in goal_text.lower() or "fastapi" in goal_text.lower():
                path = "backend/app/main.py"
            return {
                "steps": [
                    {
                        "id": "1",
                        "type": "create_file",
                        "path": path,
                        "purpose": f"Create {path} with implementation",
                        "depends_on": [],
                    }
                ]
            }
        # act stage: step + goal
        if "step" in loaded and "goal" in loaded:
            step_text = str(loaded.get("step") or "")
            step_path = str(loaded.get("path") or "")
            layout_hint = str(loaded.get("layout_hint") or "src/layouts/Layout.tsx")
            path = step_path or layout_hint
            if "hello" in step_text.lower():
                path = step_path or "src/hello.ts"
                return {
                    "tool": "create_file",
                    "args": {
                        "path": path,
                        "content": "export function hello() { return 'hello'; }\n",
                    },
                    "reasoning": "creating file",
                }
            if "subtract" in step_text.lower():
                path = step_path or "src/util.ts"
                return {
                    "tool": "edit_file",
                    "args": {
                        "path": path,
                        "find": "",
                        "replace": "export function subtract(a: number, b: number) { return a - b; }\n",
                    },
                    "reasoning": "adding subtract",
                }
            return {
                "tool": "create_file",
                "args": {
                    "path": path,
                    "content": "export default function Layout({ children }: { children: React.ReactNode }) {\n  return <div>{children}</div>;\n}\n",
                },
                "reasoning": "creating layout",
            }
        # verify stage: changed_files
        if "changed_files" in loaded:
            return {"passed": True, "issues": [], "fix": ""}
        # report stage: verify_passed or failed_steps
        if "verify_passed" in loaded or "failed_steps" in loaded:
            return {"summary": "Task completed successfully.", "next_steps": [], "unfinished": []}
        # remember stage: summary + rules
        if "summary" in loaded and "rules" in loaded:
            return {"facts": []}
        # answer stage (non-task): question key, no goal
        if "question" in loaded and "goal" not in loaded:
            return {"answer": "This is a local-only IDE. No data leaves your machine."}
        # understand stage: goal key alone (from _gen called with just the prompt)
        if (
            "goal" in loaded
            and "context" not in loaded
            and "criteria" not in loaded
            and "step" not in loaded
            and "repo_map" not in loaded
        ):
            return {
                "goal": str(loaded.get("goal") or ""),
                "criteria": ["Task is completed", "No errors"],
                "constraints": [],
            }

    # classify/understand stages send raw prompt string (not JSON)
    # Orchestration _call_agent prompts start with "Role: " — don't intercept those.
    if not isinstance(loaded, dict) and not raw.startswith("Role:"):
        action_words = (
            "create",
            "add",
            "implement",
            "fix",
            "build",
            "write",
            "refactor",
            "update",
            "delete",
            "remove",
            "rename",
            "move",
            "generate",
        )
        is_task = any(w in raw.lower() for w in action_words)
        return {
            "is_task": is_task,
            "mode": "agent" if is_task else "ask",
            "goal": raw[:120],
            "criteria": ["Task is completed"],
            "constraints": [],
        }

    # ── Orchestration workflow responses (legacy) ─────────────────────────────
    body: dict[str, Any] = {
        "continue": True,
        "note": "local-fake",
        "patch": "--- a/README.md",
    }
    if ask == "project-manager":
        body["plan"] = "Keep the notes API on this computer."
    if ask == "architect":
        body["design"] = "One FastAPI module and an in-memory list."
    if ask == "security":
        body["findings"] = [_finding("", "scanner")]
    elif ask in {"code-review", "business-logic", "performance"}:
        body["findings"] = [_finding("NOTES is assigned in the sample.", "agent")]
    mode = str(loaded.get("mode") or "") if isinstance(loaded, dict) else ""
    if mode == "ask":
        body["answer"] = "The notes stay on this computer."
        body["writes"] = False
    elif mode == "edit":
        body["path"] = "README.md"
        body["find"] = "old"
        body["replace"] = "Harbor local edit"
    elif mode == "agent":
        body["files"] = [{"path": "AGENT.md", "text": "Approved later.\n"}]
    elif mode == "review":
        body["answer"] = "Read-only review. No files change."
        body["writes"] = False
    if ask == "bug-fix":
        body["files"] = [{"path": "FIX.md", "text": "Restart keeps the notes.\n"}]
    if ask == "re-review":
        body["findings"] = [_finding("The fix note is present.", "agent")]
    if ask == "rca" and isinstance(loaded, dict):
        body["test"] = str(loaded.get("test") or "")
        body["findingIds"] = list(loaded.get("findingIds") or [])
        body["cause"] = "The assertion in the cited test failed."
    if ask == "lead" and isinstance(loaded, dict):
        body["kept"] = list(loaded.get("findings") or [])
    return body


def _finding(evidence: str, kind: str) -> dict[str, Any]:
    return {
        "severity": "Medium",
        "file": "backend/app.py",
        "line": 14,
        "description": "The sample keeps notes in a module list.",
        "evidence": evidence,
        "businessImpact": "Restarting the sample drops the notes.",
        "recommendation": "Say that the list is only a fixture.",
        "confidence": 0.4,
        "method": "list_notes",
        "rootCause": "The sample stores notes in a module list.",
        "suggestedCode": "return list(NOTES)",
        "createdBy": {"kind": kind, "id": "gitleaks"},
        "scannerResultIds": ["not-a-scanner-row"],
    }


def build_model(provider: str, engine_url: str, allow_remote: bool) -> LocalModel:
    if provider == "fake":
        return FakeModel()
    if provider == "ollama":
        from harbor_backend.providers.engines import OllamaEngine

        return OllamaEngine(engine_url, allow_remote)
    if provider == "llama.cpp":
        from harbor_backend.providers.engines import LlamaCppEngine

        return LlamaCppEngine(engine_url, allow_remote)
    # Cloud providers: provider string is "cloud:<provider_id>:<model>"
    if provider.startswith("cloud:"):
        return _build_cloud_model(provider)
    raise WorkflowError("No local model is selected. Use fake, ollama, or llama.cpp.")


def _build_cloud_model(provider_spec: str) -> LocalModel:
    """Build a cloud model adapter from a 'cloud:<provider_id>:<model>' spec."""
    parts = provider_spec.split(":", 2)
    if len(parts) < 3:
        raise WorkflowError(f"Invalid cloud provider spec: {provider_spec}")
    _, provider_id, model_id = parts

    from harbor_backend.config import Settings
    from harbor_backend.providers.ai_provider_store import read_providers

    data_dir = Settings().data_dir
    providers = read_providers(data_dir)
    config = next((p for p in providers if p.get("id") == provider_id), None)
    if config is None:
        raise WorkflowError(f"Provider '{provider_id}' is not configured.")
    api_key = str(config.get("apiKey") or "")
    base_url = str(config.get("baseUrl") or "")
    kind = str(config.get("kind") or "openai-compat")
    return _CloudAdapter(
        kind=kind, provider_id=provider_id, model_id=model_id, api_key=api_key, base_url=base_url
    )


class _CloudAdapter:
    """Thin LocalModel wrapper around cloud provider clients."""

    def __init__(
        self, kind: str, provider_id: str, model_id: str, api_key: str, base_url: str
    ) -> None:
        self.engine = f"cloud:{provider_id}"
        self._kind = kind
        self._model_id = model_id
        self._api_key = api_key
        self._base_url = base_url

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult:
        from harbor_backend.providers.cloud_providers import (
            anthropic_generate,
            cohere_generate,
            gemini_generate,
            openai_generate,
        )

        effective_model = model_id or self._model_id
        if self._kind == "anthropic":
            return anthropic_generate(
                api_key=self._api_key, model=effective_model, system=system, prompt=prompt
            )
        if self._kind == "gemini":
            return gemini_generate(
                api_key=self._api_key, model=effective_model, system=system, prompt=prompt
            )
        if self._kind == "cohere":
            return cohere_generate(
                api_key=self._api_key, model=effective_model, system=system, prompt=prompt
            )
        # openai-compat (default)
        return openai_generate(
            base_url=self._base_url,
            api_key=self._api_key,
            model=effective_model,
            system=system,
            prompt=prompt,
        )


class Orchestrator:
    def __init__(self) -> None:
        self._memory: dict[str, MemorySaver] = {}
        self._graphs: dict[str, Any] = {}

    def run(
        self,
        workflow_id: str,
        steps: list[dict[str, Any]],
        agents: dict[str, AgentRecord],
        model: LocalModel,
        context: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        task_id = uuid4().hex
        graph = self._compile(task_id, steps, agents, model)
        state = _blank(context or {})
        started = time.perf_counter()
        result = graph.invoke(state, _config(task_id))
        return self._public(task_id, workflow_id, result, started)

    def resume(
        self,
        task_id: str,
        approved: bool,
        saved: dict[str, Any] | None = None,
        agents: dict[str, AgentRecord] | None = None,
        model: LocalModel | None = None,
    ) -> dict[str, Any]:
        graph = self._graphs.get(task_id)
        started = time.perf_counter()
        workflow_id = str(saved.get("workflowId") if saved else "")
        if graph is None:
            if saved is None or agents is None or model is None:
                raise WorkflowError("That task is not in memory. Reload it before resuming.")
            return self._recover(task_id, approved, saved, agents, model, started)
        result = graph.invoke(Command(resume=approved), _config(task_id))
        return self._public(task_id, workflow_id, result, started)

    def _recover(
        self,
        task_id: str,
        approved: bool,
        saved: dict[str, Any],
        agents: dict[str, AgentRecord],
        model: LocalModel,
        started: float,
    ) -> dict[str, Any]:
        """Rebuild the graph from SQLite and continue. Finished steps are not run again."""
        steps = [step for step in saved.get("steps") or [] if isinstance(step, dict)]
        graph = self._compile(task_id, steps, agents, model)
        raw_values = saved.get("values")
        source: dict[str, Any] = raw_values if isinstance(raw_values, dict) else saved
        state = {key: source[key] for key in _STATE_KEYS if key in source}
        state["decision"] = approved
        result = graph.invoke(state, _config(task_id))
        return self._public(task_id, str(saved.get("workflowId") or ""), result, started)

    def _compile(
        self,
        task_id: str,
        steps: list[dict[str, Any]],
        agents: dict[str, AgentRecord],
        model: LocalModel,
    ) -> Any:
        graph: Any = StateGraph(GraphState)
        ids = [str(step["id"]) for step in steps]
        for step in steps:
            graph.add_node(str(step["id"]), _node(step, agents, model))
        for index, step in enumerate(steps):
            step_id = str(step["id"])
            if index == 0:
                graph.add_edge(START, step_id)
            kind = step.get("kind")
            if kind == "condition":
                graph.add_conditional_edges(step_id, _route(step), _targets(step))
            elif kind == "approval":
                nxt = ids[index + 1] if index + 1 < len(ids) else END
                paths = {"continue": nxt, "stop": END}
                graph.add_conditional_edges(step_id, _after_approval, paths)
            elif index + 1 < len(ids):
                graph.add_edge(step_id, ids[index + 1])
            else:
                graph.add_edge(step_id, END)
        compiled = graph.compile(checkpointer=MemorySaver())
        self._graphs[task_id] = compiled
        self._memory[task_id] = compiled.checkpointer
        return compiled

    def forget(self, task_id: str) -> None:
        self._graphs.pop(task_id, None)

    def _public(
        self,
        task_id: str,
        workflow_id: str,
        result: dict[str, Any],
        started: float,
    ) -> dict[str, Any]:
        interrupted = result.get("__interrupt__")
        status = str(result.get("status") or "succeeded")
        if interrupted:
            status = "waiting-approval"
        elif result.get("error") or status == "failed":
            status = "failed"
        elif status == "running":
            status = "succeeded"
        runtime = int((time.perf_counter() - started) * 1000) + int(result.get("runtime_ms") or 0)
        prompt = None
        if interrupted:
            first = interrupted[0]
            value = getattr(first, "value", {})
            prompt = value.get("prompt") if isinstance(value, dict) else None
            status = "waiting-approval"
        return {
            "id": task_id,
            "workflowId": workflow_id,
            "status": status,
            "promptTokens": int(result.get("prompt_tokens") or 0),
            "completionTokens": int(result.get("completion_tokens") or 0),
            "runtimeMs": runtime,
            "context": result.get("context") or {},
            "completed": result.get("completed") or [],
            "approvalPrompt": prompt,
            "error": result.get("error"),
            "values": {key: value for key, value in result.items() if key != "__interrupt__"},
        }


_STATE_KEYS = (
    "context",
    "completed",
    "prompt_tokens",
    "completion_tokens",
    "runtime_ms",
    "status",
    "error",
    "decision",
    "approval_prompt",
)


def _after_approval(state: dict[str, Any]) -> str:
    return "continue" if state.get("decision") else "stop"


def _route(step: dict[str, Any]):
    def choose(state: dict[str, Any]) -> str:
        key = str(step.get("whenKey") or "")
        return str(step["then"] if state.get("context", {}).get(key) else step["else"])

    return choose


def _targets(step: dict[str, Any]) -> dict[str, str]:
    targets = {}
    for name in (step.get("then"), step.get("else")):
        if name is None:
            continue
        targets[str(name)] = END if name == "end" else str(name)
    return targets


def _config(task_id: str) -> dict[str, Any]:
    return {"configurable": {"thread_id": task_id}}


def _blank(context: dict[str, Any]) -> dict[str, Any]:
    return {
        "context": context,
        "completed": [],
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "runtime_ms": 0,
        "status": "running",
        "error": None,
        "decision": None,
        "approval_prompt": None,
    }


def _node(step: dict[str, Any], agents: dict[str, AgentRecord], model: LocalModel):
    kind = step.get("kind")

    def run(state: dict[str, Any]) -> dict[str, Any]:
        if state.get("status") in {"failed", "cancelled"}:
            return {}
        if step["id"] in state.get("completed", []):
            return {}
        if kind == "approval":
            prompt = str(step.get("prompt") or "Approve this step?")
            if state.get("decision") is None:
                decision = interrupt({"prompt": prompt})
            else:
                decision = state.get("decision")
            approved = bool(decision)
            return {
                "status": "succeeded" if approved else "cancelled",
                "decision": approved,
                "approval_prompt": prompt,
                "completed": [*state.get("completed", []), step["id"]],
            }
        if kind == "condition":
            return {"completed": [*state.get("completed", []), step["id"]]}
        if kind == "parallel":
            selected = [agents[item] for item in step.get("agentIds", [])]
            update = _agents(state, selected, model)
        else:
            update = _agents(state, [agents[str(step.get("agentId"))]], model)
        if update.get("status") == "failed":
            return update
        if kind == "delegate":
            update["context"]["delegatedTo"] = str(step.get("agentId"))
        update["completed"] = [*update.get("completed", []), step["id"]]
        return update

    return run


def _agents(state: dict[str, Any], agents: list[AgentRecord], model: LocalModel) -> dict[str, Any]:
    context = dict(state.get("context") or {})
    prompt_tokens = int(state.get("prompt_tokens") or 0)
    completion_tokens = int(state.get("completion_tokens") or 0)
    completed = list(state.get("completed") or [])
    for agent in agents:
        text, usage = _call_agent(agent, context, model)
        prompt_tokens += usage[0]
        completion_tokens += usage[1]
        if prompt_tokens + completion_tokens > agent.token_budget:
            return {
                "status": "failed",
                "error": f"{agent.id} exceeded its token budget.",
                "context": context,
                "completed": completed,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
            }
        context[agent.id] = text
        from harbor_backend.providers.json_text import parse_model_json

        parsed: dict[str, Any] = parse_model_json(text)
        if not parsed and text.strip():
            parsed = {"note": text}
        missing = _missing_required(agent, parsed)
        if missing:
            model_id = str((agent.model_assignment.get("modelIds") or ["local"])[0])
            repair = model.generate(
                system=(
                    "Reply with one JSON object that includes every required key. "
                    "Do not copy the user message."
                ),
                prompt=json.dumps({"ask": agent.role, "required": missing}),
                model_id=model_id,
            )
            parsed = {**parsed, **parse_model_json(repair.text)}
            missing = _missing_required(agent, parsed)
        if missing:
            listed = ", ".join(missing)
            return {
                "status": "failed",
                "error": f"{agent.id} omitted required output: {listed}.",
                "context": context,
                "completed": completed,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
            }
        context.update({key: value for key, value in parsed.items() if key != "patch"})
        if "patch" in parsed:
            context["patch"] = parsed["patch"]
        completed.append(agent.id)
    return {
        "context": context,
        "completed": completed,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "status": "running",
    }


def _short(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = json.dumps(value)
    return value[:180]


def _required_names(agent: AgentRecord) -> list[str]:
    schema = agent.output_schema or {}
    required = schema.get("required")
    if not isinstance(required, list):
        return []
    return [str(item) for item in required]


def _missing_required(agent: AgentRecord, parsed: Any) -> list[str]:
    schema = agent.output_schema or {}
    required = schema.get("required")
    if not isinstance(required, list):
        return []
    if not isinstance(parsed, dict):
        return [str(item) for item in required]
    return [str(item) for item in required if item not in parsed]


def _call_agent(
    agent: AgentRecord,
    context: dict[str, Any],
    model: LocalModel,
) -> tuple[str, tuple[int, int]]:
    model_id = str((agent.model_assignment.get("modelIds") or ["local"])[0])
    required = _required_names(agent)
    keys = ", ".join(required) or "note"
    prompt = (
        f"Role: {agent.role}. Folder: {_short(context.get('folder')) or 'the open folder'}. "
        f"Plan: {_short(context.get('plan'))}. Design: {_short(context.get('design'))}. "
        f"Return a JSON object with these keys: {keys}."
    )
    if agent.id.endswith("-slow"):
        prompt = f"FAIL_ONCE {prompt}"
    last_error: Exception | None = None
    for _attempt in range(agent.max_retries + 1):
        started = time.perf_counter()
        try:
            result = model.generate(
                system=(
                    f"{agent.system_prompt} Do not copy the user message. "
                    "Do not include the keys ask, context, or required."
                ),
                prompt=prompt,
                model_id=model_id,
            )
        except TimeoutError as exc:
            last_error = exc
            continue
        elapsed_ms = (time.perf_counter() - started) * 1000
        if elapsed_ms > agent.timeout_ms:
            last_error = TimeoutError(f"{agent.id} exceeded {agent.timeout_ms} ms.")
            continue
        return result.text, (result.prompt_tokens, result.completion_tokens)
    raise WorkflowError(str(last_error or "The agent failed."))
