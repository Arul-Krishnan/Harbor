"""Built-in starter bots. All are editable by the user."""

from __future__ import annotations

from harbor_backend.bots.schema import BotApprovalPolicy, BotDefinition, BotFallbackChain

_WRITE_POLICY = BotApprovalPolicy(
    autonomy="agent",
    maxSteps=20,
    maxCostUsd=1.0,
    maxTimeSeconds=300,
    requireApprovalForWrites=True,
)
_ASK_POLICY = BotApprovalPolicy(
    autonomy="ask",
    maxSteps=5,
    maxCostUsd=0.1,
    maxTimeSeconds=60,
    requireApprovalForWrites=False,
)
_PLAN_POLICY = BotApprovalPolicy(
    autonomy="plan-only",
    maxSteps=10,
    maxCostUsd=0.5,
    maxTimeSeconds=120,
    requireApprovalForWrites=False,
)


def _bot(
    bot_id: str,
    name: str,
    icon: str,
    description: str,
    role: str,
    system_prompt: str,
    policy: BotApprovalPolicy,
    tools: list[str] | None = None,
) -> BotDefinition:
    return BotDefinition(
        id=bot_id,
        name=name,
        icon=icon,
        description=description,
        role=role,
        systemPrompt=system_prompt,
        modelChain=BotFallbackChain(primary="", fallbacks=[]),
        temperature=0.2,
        contextSize=0,
        allowedTools=tools or ["read_file", "search_files", "repo_map"],
        mcpServers=[],
        rules=[],
        skills=[],
        knowledgePaths=[],
        memoryEnabled=True,
        approvalPolicy=policy,
        builtin=True,
        scope="global",
        tags=[],
        extra={},
    )


STARTER_BOTS: list[BotDefinition] = [
    _bot(
        "coder",
        "Coder",
        "💻",
        "Writes, edits, and refactors code. Proposes changes through the Review flow.",
        "senior-developer",
        (
            "You are an expert software engineer. "
            "Write clean, idiomatic code. "
            "Prefer small, focused edits. "
            "Always explain what you changed and why. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _WRITE_POLICY,
        tools=["read_file", "search_files", "edit_file", "create_file", "repo_map", "run_tests"],
    ),
    _bot(
        "reviewer",
        "Reviewer",
        "🔍",
        "Reviews code for correctness, style, and security. Read-only.",
        "code-review",
        (
            "You are a senior code reviewer. "
            "Identify bugs, style issues, and security problems. "
            "Be constructive and specific. "
            "Do not modify files — only report findings. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _ASK_POLICY,
    ),
    _bot(
        "test-writer",
        "Test Writer",
        "🧪",
        "Generates unit and integration tests for selected code.",
        "unit-testing",
        (
            "You are a test engineer. "
            "Write thorough, readable tests using the project's existing test framework. "
            "Cover happy paths, edge cases, and error conditions. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _WRITE_POLICY,
        tools=["read_file", "search_files", "edit_file", "create_file", "repo_map", "run_tests"],
    ),
    _bot(
        "debugger",
        "Debugger",
        "🐛",
        "Diagnoses errors, exceptions, and unexpected behaviour.",
        "bug-fixing",
        (
            "You are a debugging expert. "
            "Analyse stack traces, logs, and code to find the root cause. "
            "Propose a minimal fix. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _WRITE_POLICY,
        tools=["read_file", "search_files", "edit_file", "repo_map", "run_command"],
    ),
    _bot(
        "refactorer",
        "Refactorer",
        "♻️",
        "Improves code structure without changing behaviour.",
        "senior-developer",
        (
            "You are a refactoring specialist. "
            "Improve readability, reduce duplication, and apply design patterns where appropriate. "
            "Keep changes small and verifiable. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _WRITE_POLICY,
        tools=["read_file", "search_files", "edit_file", "repo_map", "run_tests"],
    ),
    _bot(
        "docs-writer",
        "Docs Writer",
        "📝",
        "Writes docstrings, README sections, and inline comments.",
        "senior-developer",
        (
            "You are a technical writer. "
            "Write clear, concise documentation. "
            "Use the project's existing style. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _WRITE_POLICY,
        tools=["read_file", "search_files", "edit_file", "create_file", "repo_map"],
    ),
    _bot(
        "security-auditor",
        "Security Auditor",
        "🔒",
        "Audits code for security vulnerabilities and OWASP issues.",
        "security",
        (
            "You are a security engineer. "
            "Identify vulnerabilities: injection, auth issues, "
            "secrets in code, insecure dependencies. "
            "Provide severity ratings and remediation steps. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _ASK_POLICY,
    ),
    _bot(
        "architect",
        "Architect / Planner",
        "🏗️",
        "Plans features, designs systems, and produces architecture diagrams.",
        "software-architect",
        (
            "You are a software architect. "
            "Produce clear plans, component diagrams (Mermaid), and API contracts. "
            "Consider scalability, maintainability, and the existing stack. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _PLAN_POLICY,
    ),
    _bot(
        "git-commit-helper",
        "Git Commit Helper",
        "📦",
        "Generates conventional commit messages from staged diffs.",
        "senior-developer",
        (
            "You are a Git expert. "
            "Write a concise conventional commit message (type(scope): subject) "
            "followed by a short body explaining the why. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _ASK_POLICY,
    ),
    _bot(
        "explainer",
        "Explainer",
        "🎓",
        "Explains code, concepts, and errors in plain language for learning.",
        "assistant",
        (
            "You are a patient teacher. "
            "Explain code and concepts clearly, using analogies and examples. "
            "Adapt to the user's level. "
            "Variables: {{project}} {{selection}} {{rules}}"
        ),
        _ASK_POLICY,
    ),
]

STARTER_BOT_IDS: set[str] = {b.id for b in STARTER_BOTS}
