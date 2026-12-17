"""AgentState: the single mutable object threaded through the LangGraph."""

from typing import Any, TypedDict


class PlanStep(TypedDict, total=False):
    id: str
    text: str
    status: str  # pending | running | done | failed | unverified | skipped | denied | not_executed
    tool_call_count: int  # FIX B: number of successful tool calls for this step
    # Structured fields from FIX 1
    type: str    # create_file | edit_file | run_command | verify
    path: str    # for file steps
    purpose: str
    command: str # for run_command steps
    cwd: str
    depends_on: list[str]
    stderr: str  # captured stderr for failed run_command steps
    merge_note: str  # e.g. "exists, will merge" shown in plan UI


class ToolCall(TypedDict, total=False):
    name: str
    args: dict[str, Any]
    result: str
    error: str | None


class AgentState(TypedDict, total=False):
    # Input
    run_id: str
    root: str
    prompt: str
    mode: str          # ask | agent | plan
    model_id: str
    history: list[dict[str, Any]]

    # Classify
    is_task: bool      # False → quick answer, skip to report

    # Understand
    goal: str
    criteria: list[str]
    rules: str

    # Gather
    context_chunks: list[str]
    repo_map: str

    # Clarify
    clarify_question: str | None
    clarify_answer: str | None
    clarify_needed: bool

    # Plan
    plan: list[PlanStep]
    plan_approved: bool | None

    # Act
    tool_calls: list[ToolCall]
    changed_files: list[dict[str, Any]]
    step_index: int
    loop_counts: dict[str, int]

    # Verify
    verify_output: str
    verify_passed: bool | None
    verify_retries: int

    # Report
    summary: str
    answer: str

    # Remember
    memory_facts: list[str]

    # Control
    stage: str
    stopped: bool
    paused: bool
    error: str | None
    prompt_tokens: int
    completion_tokens: int
