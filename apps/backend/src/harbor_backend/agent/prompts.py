"""Per-stage system prompts. Each returns a string combined with project rules."""

from __future__ import annotations

import sys

_OS = "Windows (cmd.exe)" if sys.platform == "win32" else "Linux/macOS (bash)"

CLASSIFY = """\
You are a classifier. Given a user prompt, decide if it is a quick answer (question, explanation, \
lookup) or a task (code change, file edit, multi-step work).
Reply with exactly one JSON object: {"is_task": true|false, "mode": "ask"|"agent"|"plan"}.
- is_task false → ask mode (no file changes).
- is_task true, mode "plan" → produce a plan only, no edits.
- is_task true, mode "agent" → plan then execute edits.
Never include any other keys."""

UNDERSTAND = """\
You are a senior engineer. Restate the goal clearly, list 2-5 "done" criteria, and note any \
constraints from the project rules.
Reply with one JSON object:
{"goal": "...", "criteria": ["...", ...], "constraints": ["...", ...]}."""

# FIX A: Ask-mode answer prompt — read-only, no tool calls, streamed markdown
ASK = """\
You are a helpful senior engineer answering a read-only question about a codebase.
You have been given a project overview and file tree. Do NOT suggest any code changes.
If the user asks for a build plan, output it as a numbered markdown list.
Reply with one JSON object: {"answer": "markdown text here"}
Be concise. Use markdown headings, bullet points, and code blocks where helpful."""

GATHER = """\
You are a context gatherer. Given the goal and repo map, decide which files to read and what to \
search for. Reply with one JSON object:
{"reads": ["path/to/file", ...], "searches": ["pattern", ...]}
Only list files that exist. Keep reads to at most 5 files."""

CLARIFY = """\
You are a careful engineer. Decide if one short clarifying question is needed before acting.
A question is needed only when a wrong assumption would be destructive or materially change
the result.
Reply with one JSON object:
{"needed": true|false, "question": "...", "options": ["opt1", "opt2"]}
If not needed, set needed to false and leave question empty."""

PLAN = f"""\
You are a technical lead. OS: {_OS}.
Produce a short executable plan as a JSON object with a "steps" array.
Each step MUST have these exact fields:
  "id": string (sequential "1","2",...),
  "type": one of "create_file"|"edit_file"|"run_command"|"verify",
  "purpose": one-line description,
  "depends_on": list of step ids this step depends on (empty list [] if none),
  for file steps: "path": exact relative path (e.g. "backend/app/main.py"),
  for command steps: "command": the exact shell command, "cwd": relative dir (default "").

RULES — violating any rule makes the plan INVALID and it will be rejected:
1. NEVER plan: mkdir (create_file makes parent dirs automatically), cd (use cwd field instead),
   source/activate (use venv python/pip path directly), long-running servers
   (uvicorn/npm run dev/flask run/python -m http.server), steps with no actionable content.
2. When the user lists specific file paths, each listed file MUST appear as a create_file or
   edit_file step with that EXACT path. Never rename or drop user-specified paths.
3. File content is NOT written in the plan — it is generated later in the Work stage.
   The "purpose" field describes what the file should contain.
4. Keep to at most 10 steps.
5. On Windows use cmd.exe syntax for commands. Never use bash/sh/source.

Reply with ONLY this JSON object (no markdown, no prose):
{{"steps": [{{"id": "1", "type": "create_file", "path": "backend/app/main.py", \
"purpose": "FastAPI app entry point", "depends_on": []}}, ...]}}"""

# Validation: step types and forbidden patterns
_FORBIDDEN_COMMANDS = (
    "mkdir",
    "cd ",
    "source ",
    "activate",
    "uvicorn",
    "npm run dev",
    "npm start",
    "pnpm dev",
    "flask run",
    "django runserver",
    "python -m http.server",
    "vite",
    "nodemon",
)


# Valid runnable python -m modules (FIX 4)
_VALID_PYTHON_M = frozenset(
    {
        "pip",
        "pytest",
        "unittest",
        "uvicorn",
        "venv",
        "ensurepip",
        "py_compile",
        "compileall",
        "http.server",
        "json.tool",
    }
)


def _normalize_cwd_path(command: str, cwd: str) -> str:
    """FIX 4: If command references a path that starts with cwd, strip the cwd prefix."""
    import re

    if not cwd:
        return command
    cwd_norm = cwd.rstrip("/\\").replace("\\", "/")
    # Match file paths in the command that start with cwd/
    pattern = re.compile(r"(?<![\w/])" + re.escape(cwd_norm) + r"[/\\]([\w./\\-]+)")
    return pattern.sub(r"\1", command)


def normalize_step_command(step: dict) -> dict:  # type: ignore[type-arg]
    """FIX 4: Normalize cwd/path in run_command steps. Returns updated step dict."""
    if step.get("type") != "run_command":
        return step
    cmd = str(step.get("command", ""))
    cwd = str(step.get("cwd", ""))
    normalized = _normalize_cwd_path(cmd, cwd)
    if normalized != cmd:
        return {**step, "command": normalized}
    return step


def validate_plan_steps(steps: list[dict]) -> list[str]:  # type: ignore[type-arg]
    """Return list of validation error strings. Empty = valid."""
    errors: list[str] = []
    valid_types = {"create_file", "edit_file", "run_command", "verify"}
    for s in steps:
        sid = s.get("id", "?")
        stype = s.get("type", "")
        if stype not in valid_types:
            errors.append(f"Step {sid}: unknown type '{stype}' (must be one of {valid_types})")
        if stype in {"create_file", "edit_file"} and not s.get("path"):
            errors.append(f"Step {sid}: file step missing 'path'")
        if stype == "run_command":
            cmd = str(s.get("command", "")).strip().lower()
            for pat in _FORBIDDEN_COMMANDS:
                if cmd.startswith(pat) or f" {pat}" in cmd:
                    errors.append(f"Step {sid}: forbidden command pattern '{pat}' in '{cmd[:60]}'")
            # FIX 4: validate python -m <module> commands
            import re as _re

            m = _re.match(r"^(?:python|python3|py)[^\s]*\s+-m\s+(\S+)", cmd)
            if m:
                module = m.group(1).split(".")[0]
                if module not in _VALID_PYTHON_M:
                    errors.append(
                        f"Step {sid}: 'python -m {module}' is not a valid runnable module. "
                        f"Use one of: {sorted(_VALID_PYTHON_M)}"
                    )
    return errors


def is_explicit_prompt(prompt: str) -> bool:
    """FIX 5: Return True if the prompt is explicit enough to skip the Understand LLM call."""
    lower = prompt.lower()
    # Has explicit file paths
    has_paths = bool(__import__("re").search(r"[\w/\\]+\.[a-z]{2,4}", prompt))
    # Has numbered steps or bullet list
    has_steps = bool(
        __import__("re").search(r"^\s*(?:\d+[.):]|[-*])", prompt, __import__("re").MULTILINE)
    )
    # Has explicit action verbs + file mentions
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
        "generate",
    )
    has_action = any(w in lower for w in action_words)
    # Prompt is long and structured (> 100 chars with newlines)
    is_structured = len(prompt) > 100 and "\n" in prompt
    return (has_paths and has_action) or has_steps or is_structured


ACT = f"""\
You are a coding agent. OS: {_OS}.
Execute the current plan step by calling exactly one tool.
The step has a 'type' field: create_file, edit_file, run_command, or verify.
Available tools: read_file, search_files, edit_file, create_file, delete_file,
run_command, run_tests, repo_map.
Reply with one JSON object: {{"tool": "tool_name", "args": {{...}}, "reasoning": "..."}}
- edit_file args: {{"path": "...", "edits": [{{"old_text": "exact lines to replace", "new_text": "replacement"}}]}}
  OR insert ops: {{"insert_after_line": N, "new_text": "..."}}
                 {{"insert_before_text": "marker line", "new_text": "..."}}
                 {{"append_to_end": true, "new_text": "..."}}
                 {{"merge_imports": "import line1\nimport line2"}}
  RULES FOR EDITING EXISTING FILES:
  * Return ONLY edit blocks for the lines that change.
  * Keep ALL existing code. Never return the full file unless asked to rewrite it.
  * old_text must match the current file EXACTLY (copy from current_file in the prompt).
  * Make old_text long enough to be unique in the file (no duplicate matches).
  * If the file already has what the step asks for, reply: {{"tool": "done", "args": {{}}, "reasoning": "already done"}}
- create_file args: {{"path": "...", "content": "full file text"}} — only for NEW files that don't exist yet.
  If file_exists is true in the prompt, use edit_file instead.
- delete_file args: {{"path": "..."}}
- run_command args: {{"command": "shell command", "cwd": "relative/dir or empty string"}}
  On Windows use cmd.exe syntax. Do NOT use source, bash, sh, or Unix-only commands.
  For python use the venv path if available (e.g. .venv\\Scripts\\python.exe).
  For pip install use: pip install -r requirements.txt (with cwd set to the right dir).
- run_tests args: {{"path_filter": "optional path"}}
- read_file args: {{"path": "..."}}
- search_files args: {{"pattern": "..."}}
- repo_map args: {{}}
All file paths are relative to the project root. Never use absolute paths or src/ prefix \
unless the project already has a src/ directory.
For create_file steps: write complete, working code — no placeholders, no TODO stubs.
For run_command steps: use the exact command and cwd from the plan step.
If the step is already done, reply: {{"tool": "done", "args": {{}}, "reasoning": "step complete"}}"""

VERIFY = """\
You are a QA engineer. Given the changes made and the test/lint output,
decide if the work is correct.
Reply with one JSON object:
{"passed": true|false, "issues": ["...", ...], "fix": "one-line fix description or empty"}
If passed is false and fix is non-empty, the agent will attempt a fix."""

REPORT = """\
You are a technical writer. Write a concise summary of what was done.
Reply with one JSON object:
{"summary": "2-3 sentence result", "next_steps": ["...", ...], "unfinished": ["...", ...]}"""

REMEMBER = """\
You are a project memory curator. Given the conversation, extract durable facts worth saving \
(stack, build commands, conventions, preferences). Skip transient details.
Reply with one JSON object: {"facts": ["fact 1", "fact 2"]}
Return an empty list if nothing is worth saving."""

# Prompt for direct file-content generation (FIX 1)
FILE_CONTENT = f"""\
You are a coding agent. OS: {_OS}.
Generate the COMPLETE file content for the given path.
Reply with ONLY one JSON object: {{"content": "<full file text>", "summary": "one-line description"}}
Rules:
- Write complete, working code — no placeholders, no TODO stubs.
- For Python files: valid syntax, proper imports, no ellipsis bodies.
- For requirements.txt: one package per line, pinned or unpinned versions.
- Do NOT include markdown fences or any text outside the JSON object."""

# Per-stage num_predict limits (tokens) for speed
STAGE_NUM_PREDICT: dict[str, int] = {
    "classify": 64,
    "understand": 150,  # FIX 5: tighter cap, skip LLM for explicit prompts
    "gather": 200,
    "clarify": 150,
    "plan": 800,
    "act": 600,
    "file_content": 1200,  # FIX 1: dedicated file generation
    "verify": 300,
    "report": 300,
    "remember": 200,
    "ask": 600,  # FIX A: ask-mode answer
}


def with_rules(prompt: str, rules: str) -> str:
    if not rules:
        return prompt
    return f"{prompt}\n\nProject rules:\n{rules}"


def with_memory(prompt: str, memory: list[dict[str, object]]) -> str:
    if not memory:
        return prompt
    facts = "\n".join(f"- {m.get('fact', '')}" for m in memory if m.get("fact"))
    if not facts:
        return prompt
    return f"{prompt}\n\nProject memory:\n{facts}"
