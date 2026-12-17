import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { AgentRunView } from "./AgentRunView";
import type { AgentRun } from "../../store/chat-store";

// ── helpers ───────────────────────────────────────────────────────────────────

function makeRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    runId: "run-1",
    stage: "classify",
    stageOutputs: {},
    stageDurationsMs: {},
    stageErrors: {},
    plan: [],
    toolCalls: [],
    changedFiles: [],
    summary: "",
    answer: "",
    verifyPassed: null,
    verifySkipped: false,
    nextSteps: [],
    unfinished: [],
    clarifyQuestion: null,
    clarifyOptions: [],
    approvalRequest: null,
    error: null,
    stopped: false,
    promptTokens: 0,
    completionTokens: 0,
    ...overrides,
  };
}

const noop = vi.fn();

function renderRun(run: AgentRun) {
  return render(
    <AgentRunView
      run={run}
      onStop={noop}
      onClarifyAnswer={noop}
      onApprove={noop}
      onDeny={noop}
      onReview={noop}
    />,
  );
}

// ── StageIndicator ────────────────────────────────────────────────────────────

describe("StageIndicator — progressive reveal", () => {
  it("shows only classify when stage=classify", () => {
    renderRun(makeRun({ stage: "classify" }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    expect(indicator.textContent).toContain("Classifying");
    expect(indicator.textContent).not.toContain("Understanding");
    expect(indicator.textContent).not.toContain("Planning");
  });

  it("shows classify+understand when stage=understand", () => {
    renderRun(makeRun({ stage: "understand" }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    expect(indicator.textContent).toContain("Classifying");
    expect(indicator.textContent).toContain("Understanding");
    expect(indicator.textContent).not.toContain("Gathering");
  });

  it("shows all stages up to verify when stage=verify", () => {
    renderRun(makeRun({ stage: "verify" }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    ["Classifying", "Understanding", "Gathering context", "Clarifying", "Planning", "Working", "Verifying"]
      .forEach((label) => expect(indicator.textContent).toContain(label));
    expect(indicator.textContent).not.toContain("Reporting");
  });

  it("shows all stages including Done when stage=done", () => {
    renderRun(makeRun({ stage: "done", summary: "All done." }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    expect(indicator.textContent).toContain("Done");
  });

  it("shows spinning indicator on active stage", () => {
    renderRun(makeRun({ stage: "gather" }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    // The spinning character ◌ should appear once (active stage)
    expect(indicator.innerHTML).toContain("animate-spin");
  });

  it("shows checkmarks on completed stages", () => {
    renderRun(makeRun({ stage: "plan" }));
    const indicator = screen.getByTestId("agent-stage-indicator");
    // classify, understand, gather, clarify are done → 4 checkmarks
    const checkmarks = (indicator.textContent?.match(/✓/g) ?? []).length;
    expect(checkmarks).toBe(4);
  });

  it("shows active step text during act stage", () => {
    const run = makeRun({
      stage: "act",
      plan: [
        { id: "1", text: "Write the tests", status: "running" },
        { id: "2", text: "Update README", status: "pending" },
      ],
    });
    renderRun(run);
    expect(screen.getByTestId("agent-stage-indicator").textContent).toContain("Write the tests");
  });

  it("does not show step text when no step is running", () => {
    const run = makeRun({
      stage: "act",
      plan: [
        { id: "1", text: "Write the tests", status: "pending" },
      ],
    });
    renderRun(run);
    expect(screen.getByTestId("agent-stage-indicator").textContent).not.toContain("Write the tests");
  });
});

// ── Stop button ───────────────────────────────────────────────────────────────

describe("Stop button", () => {
  it("renders Stop button when running", () => {
    renderRun(makeRun({ stage: "gather" }));
    expect(screen.getByTestId("agent-stop")).toBeTruthy();
  });

  it("hides Stop button when done", () => {
    renderRun(makeRun({ stage: "done", summary: "Done." }));
    expect(screen.queryByTestId("agent-stop")).toBeNull();
  });

  it("hides Stop button when stopped", () => {
    renderRun(makeRun({ stage: "verify", stopped: true }));
    expect(screen.queryByTestId("agent-stop")).toBeNull();
  });

  it("calls onStop when Stop is clicked", () => {
    const onStop = vi.fn();
    render(
      <AgentRunView
        run={makeRun({ stage: "gather" })}
        onStop={onStop}
        onClarifyAnswer={noop}
        onApprove={noop}
        onDeny={noop}
        onReview={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("agent-stop"));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("shows 'Stopped by user' when stopped mid-run", () => {
    renderRun(makeRun({ stage: "act", stopped: true }));
    expect(screen.getByText("Stopped by user")).toBeTruthy();
  });
});

// ── PlanChecklist ─────────────────────────────────────────────────────────────

describe("PlanChecklist", () => {
  it("renders nothing when plan is empty", () => {
    renderRun(makeRun({ stage: "act", plan: [] }));
    expect(screen.queryByTestId("agent-plan-checklist")).toBeNull();
  });

  it("renders plan steps", () => {
    const run = makeRun({
      stage: "act",
      plan: [
        { id: "1", text: "Step one", status: "done" },
        { id: "2", text: "Step two", status: "running" },
        { id: "3", text: "Step three", status: "pending" },
      ],
    });
    renderRun(run);
    const checklist = screen.getByTestId("agent-plan-checklist");
    expect(checklist.textContent).toContain("Step one");
    expect(checklist.textContent).toContain("Step two");
    expect(checklist.textContent).toContain("Step three");
  });

  it("strikes through done steps", () => {
    const run = makeRun({
      stage: "act",
      plan: [{ id: "1", text: "Finished step", status: "done" }],
    });
    renderRun(run);
    const item = screen.getByText("Finished step");
    expect(item.className).toContain("line-through");
  });

  it("shows failed step with ✗ badge", () => {
    const run = makeRun({
      stage: "verify",
      plan: [{ id: "1", text: "Bad step", status: "failed" }],
    });
    renderRun(run);
    const checklist = screen.getByTestId("agent-plan-checklist");
    expect(checklist.textContent).toContain("✗");
  });
});

// ── ClarifyCard ───────────────────────────────────────────────────────────────

describe("ClarifyCard", () => {
  it("renders when stage=clarify and question is set", () => {
    const run = makeRun({
      stage: "clarify",
      clarifyQuestion: "Which framework?",
      clarifyOptions: ["React", "Vue"],
    });
    renderRun(run);
    expect(screen.getByTestId("agent-clarify-card")).toBeTruthy();
    expect(screen.getByText("Which framework?")).toBeTruthy();
  });

  it("does not render when stage is not clarify", () => {
    const run = makeRun({
      stage: "plan",
      clarifyQuestion: "Which framework?",
      clarifyOptions: ["React"],
    });
    renderRun(run);
    expect(screen.queryByTestId("agent-clarify-card")).toBeNull();
  });

  it("calls onClarifyAnswer when option button clicked", () => {
    const onClarifyAnswer = vi.fn();
    render(
      <AgentRunView
        run={makeRun({ stage: "clarify", clarifyQuestion: "Q?", clarifyOptions: ["Yes", "No"] })}
        onStop={noop}
        onClarifyAnswer={onClarifyAnswer}
        onApprove={noop}
        onDeny={noop}
        onReview={noop}
      />,
    );
    fireEvent.click(screen.getByText("Yes"));
    expect(onClarifyAnswer).toHaveBeenCalledWith("Yes");
  });

  it("calls onClarifyAnswer with custom text on Enter", () => {
    const onClarifyAnswer = vi.fn();
    render(
      <AgentRunView
        run={makeRun({ stage: "clarify", clarifyQuestion: "Q?", clarifyOptions: [] })}
        onStop={noop}
        onClarifyAnswer={onClarifyAnswer}
        onApprove={noop}
        onDeny={noop}
        onReview={noop}
      />,
    );
    const input = screen.getByPlaceholderText("Or type your answer…");
    fireEvent.change(input, { target: { value: "custom answer" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClarifyAnswer).toHaveBeenCalledWith("custom answer");
  });
});

// ── ApprovalCard ──────────────────────────────────────────────────────────────

describe("ApprovalCard", () => {
  const runWithApproval = makeRun({
    stage: "act",
    approvalRequest: { tool: "delete_file", args: { path: "src/old.ts" }, step: "Clean up" },
  });

  it("renders approval card with tool name", () => {
    renderRun(runWithApproval);
    const card = screen.getByTestId("agent-approval-card");
    expect(card.textContent).toContain("delete_file");
    expect(card.textContent).toContain("Clean up");
  });

  it("calls onApprove when Allow clicked", () => {
    const onApprove = vi.fn();
    render(
      <AgentRunView
        run={runWithApproval}
        onStop={noop}
        onClarifyAnswer={noop}
        onApprove={onApprove}
        onDeny={noop}
        onReview={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("agent-approve"));
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it("calls onDeny when Deny clicked", () => {
    const onDeny = vi.fn();
    render(
      <AgentRunView
        run={runWithApproval}
        onStop={noop}
        onClarifyAnswer={noop}
        onApprove={noop}
        onDeny={onDeny}
        onReview={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("agent-deny"));
    expect(onDeny).toHaveBeenCalledOnce();
  });
});

// ── SummaryCard ───────────────────────────────────────────────────────────────

describe("SummaryCard", () => {
  it("renders summary when done", () => {
    renderRun(makeRun({ stage: "done", summary: "Task complete." }));
    const card = screen.getByTestId("agent-summary-card");
    expect(card.textContent).toContain("Task complete.");
  });

  it("does not render summary card when not done", () => {
    renderRun(makeRun({ stage: "report", summary: "Task complete.", answer: "" }));
    expect(screen.queryByTestId("agent-summary-card")).toBeNull();
  });

  it("renders summary card when answer is set and stage=done", () => {
    renderRun(makeRun({ stage: "done", answer: "The answer is 42.", summary: "" }));
    expect(screen.getByTestId("agent-summary-card").textContent).toContain("The answer is 42.");
  });

  it("shows verify passed status", () => {
    renderRun(makeRun({ stage: "done", summary: "Done.", verifyPassed: true, verifySkipped: false }));
    expect(screen.getByTestId("agent-summary-card").textContent).toContain("✓ Tests passed");
  });

  it("shows verify failed status", () => {
    renderRun(makeRun({ stage: "done", summary: "Done.", verifyPassed: false, verifySkipped: false }));
    expect(screen.getByTestId("agent-summary-card").textContent).toContain("✗ Tests failed");
  });

  it("shows verification skipped when verifySkipped=true", () => {
    renderRun(makeRun({ stage: "done", summary: "Done.", verifySkipped: true }));
    expect(screen.getByTestId("agent-summary-card").textContent).toContain("Verification skipped");
  });

  it("shows next steps when present", () => {
    renderRun(makeRun({ stage: "done", summary: "Done.", nextSteps: ["Deploy to staging", "Run smoke tests"] }));
    const card = screen.getByTestId("agent-summary-card");
    expect(card.textContent).toContain("Deploy to staging");
    expect(card.textContent).toContain("Run smoke tests");
  });

  it("shows unfinished items when present", () => {
    renderRun(makeRun({ stage: "done", summary: "Partial.", unfinished: ["Update docs"] }));
    expect(screen.getByTestId("agent-summary-card").textContent).toContain("Update docs");
  });

  it("shows changed files list", () => {
    const run = makeRun({
      stage: "done",
      summary: "Done.",
      changedFiles: [
        { path: "src/foo.ts", op: "modified", added: 5, removed: 2, status: "pending" },
        { path: "src/bar.ts", op: "created", added: 10, removed: 0, status: "pending" },
      ],
    });
    renderRun(run);
    const card = screen.getByTestId("agent-summary-card");
    expect(card.textContent).toContain("foo.ts");
    expect(card.textContent).toContain("bar.ts");
  });

  it("calls onReview when Review changes clicked", () => {
    const onReview = vi.fn();
    render(
      <AgentRunView
        run={makeRun({
          stage: "done",
          summary: "Done.",
          changedFiles: [{ path: "src/x.ts", op: "modified", added: 1, removed: 0, status: "pending" }],
        })}
        onStop={noop}
        onClarifyAnswer={noop}
        onApprove={noop}
        onDeny={noop}
        onReview={onReview}
      />,
    );
    fireEvent.click(screen.getByTestId("agent-review-link"));
    expect(onReview).toHaveBeenCalledOnce();
  });
});

// ── Error display ─────────────────────────────────────────────────────────────

describe("Error display", () => {
  it("shows error message when error is set", () => {
    renderRun(makeRun({ stage: "done", error: "SSE fetch failed — check backend is running." }));
    expect(screen.getByText(/SSE fetch failed/)).toBeTruthy();
  });

  it("shows no error element when error is null", () => {
    renderRun(makeRun({ stage: "classify" }));
    expect(screen.queryByText(/Error:/)).toBeNull();
  });
});

// ── SSE event parser (pure logic, no fetch) ───────────────────────────────────

describe("SSE event parser logic", () => {
  // Replicate the exact parser from ChatPanel.handleSend so we can unit-test it
  // without mounting the full panel or mocking fetch.

  type AgentRunPatch = Partial<AgentRun>;

  function parseSSEChunk(
    chunk: string,
    currentRun: AgentRun,
  ): { run: AgentRun; content?: string } {
    const lines = chunk.split("\n");
    let event = "";
    let run = { ...currentRun };
    let content: string | undefined;

    for (const line of lines) {
      if (line.startsWith("event: ")) { event = line.slice(7).trim(); continue; }
      if (!line.startsWith("data: ")) continue;
      let data: Record<string, unknown>;
      try { data = JSON.parse(line.slice(6)) as Record<string, unknown>; } catch { continue; }

      let patch: AgentRunPatch = {};
      switch (event) {
        case "stage_output": {
          const s = String(data.stage ?? "");
          const t = String(data.text ?? "");
          const ms = typeof data.ms === "number" ? data.ms : undefined;
          if (s && t) {
            patch = {
              stageOutputs: { ...run.stageOutputs, [s]: t },
              ...(ms !== undefined ? { stageDurationsMs: { ...run.stageDurationsMs, [s]: ms } } : {}),
            };
          }
          break;
        }
        case "stage_error": {
          const s = String(data.stage ?? "");
          if (s) {
            patch = {
              stageErrors: {
                ...run.stageErrors,
                [s]: {
                  errorType: String(data.errorType ?? ""),
                  message: String(data.message ?? ""),
                  fix: String(data.fix ?? ""),
                },
              },
            };
          }
          break;
        }
        case "run_start":
          patch = { runId: String(data.runId ?? "") };
          break;
        case "stage":
          patch = { stage: String(data.stage ?? "classify") as AgentRun["stage"] };
          break;
        case "plan":
          patch = { plan: (data.steps as AgentRun["plan"]) ?? [] };
          break;
        case "step": {
          const idx = Number(data.index ?? 0);
          const status = String(data.status ?? "pending") as AgentRun["plan"][number]["status"];
          patch = { plan: run.plan.map((s, i) => i === idx ? { ...s, status } : s) };
          break;
        }
        case "tool_call":
          patch = { toolCalls: [...run.toolCalls, { name: String(data.name ?? ""), args: (data.args as Record<string, unknown>) ?? {}, result: "", error: null }] };
          break;
        case "tool_result": {
          const calls = [...run.toolCalls];
          if (calls.length > 0) calls[calls.length - 1] = { ...calls[calls.length - 1], result: String(data.result ?? "") };
          patch = { toolCalls: calls };
          break;
        }
        case "clarify":
          patch = { clarifyQuestion: String(data.question ?? ""), clarifyOptions: (data.options as string[]) ?? [], stage: "clarify" };
          break;
        case "approval":
          patch = { approvalRequest: { tool: String(data.tool ?? ""), args: (data.args as Record<string, unknown>) ?? {}, step: String(data.step ?? "") } };
          break;
        case "verify":
          patch = { verifyPassed: Boolean(data.passed) };
          break;
        case "answer":
          patch = { answer: String(data.answer ?? ""), stage: "done" };
          content = String(data.answer ?? "");
          break;
        case "report":
          patch = {
            summary: String(data.summary ?? ""),
            changedFiles: (data.changed_files as AgentRun["changedFiles"]) ?? [],
            verifyPassed: data.verify_passed === true ? true : data.verify_passed === false ? false : null,
          };
          content = String(data.summary ?? "");
          break;
        case "error":
          patch = { error: String(data.message ?? "Unknown error") };
          break;
        case "run_end":
          patch = { stage: "done" };
          break;
      }
      run = { ...run, ...patch };
    }
    return { run, content };
  }

  function base(): AgentRun {
    return makeRun();
  }

  it("run_start sets runId", () => {
    const { run } = parseSSEChunk("event: run_start\ndata: {\"runId\":\"abc123\"}\n", base());
    expect(run.runId).toBe("abc123");
  });

  it("stage event advances stage", () => {
    const { run } = parseSSEChunk("event: stage\ndata: {\"stage\":\"understand\"}\n", base());
    expect(run.stage).toBe("understand");
  });

  it("plan event sets plan steps", () => {
    const chunk = `event: plan\ndata: ${JSON.stringify({ steps: [{ id: "1", text: "Do X", status: "pending" }] })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.plan).toHaveLength(1);
    expect(run.plan[0].text).toBe("Do X");
  });

  it("step event updates step status", () => {
    const withPlan = makeRun({ plan: [{ id: "1", text: "Do X", status: "pending" }] });
    const chunk = `event: step\ndata: ${JSON.stringify({ index: 0, status: "running" })}\n`;
    const { run } = parseSSEChunk(chunk, withPlan);
    expect(run.plan[0].status).toBe("running");
  });

  it("tool_call appends to toolCalls", () => {
    const chunk = `event: tool_call\ndata: ${JSON.stringify({ name: "read_file", args: { path: "x.ts" } })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.toolCalls).toHaveLength(1);
    expect(run.toolCalls[0].name).toBe("read_file");
  });

  it("tool_result fills last tool call result", () => {
    const withCall = makeRun({ toolCalls: [{ name: "read_file", args: {}, result: "", error: null }] });
    const chunk = `event: tool_result\ndata: ${JSON.stringify({ name: "read_file", result: "file contents" })}\n`;
    const { run } = parseSSEChunk(chunk, withCall);
    expect(run.toolCalls[0].result).toBe("file contents");
  });

  it("clarify event sets question and options", () => {
    const chunk = `event: clarify\ndata: ${JSON.stringify({ question: "Which env?", options: ["dev", "prod"] })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.clarifyQuestion).toBe("Which env?");
    expect(run.clarifyOptions).toEqual(["dev", "prod"]);
    expect(run.stage).toBe("clarify");
  });

  it("approval event sets approvalRequest", () => {
    const chunk = `event: approval\ndata: ${JSON.stringify({ tool: "delete_file", args: { path: "x.ts" }, step: "Clean up" })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.approvalRequest?.tool).toBe("delete_file");
    expect(run.approvalRequest?.step).toBe("Clean up");
  });

  it("verify event sets verifyPassed=true", () => {
    const chunk = `event: verify\ndata: ${JSON.stringify({ passed: true })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.verifyPassed).toBe(true);
  });

  it("verify event sets verifyPassed=false", () => {
    const chunk = `event: verify\ndata: ${JSON.stringify({ passed: false })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.verifyPassed).toBe(false);
  });

  it("answer event sets answer and stage=done", () => {
    const chunk = `event: answer\ndata: ${JSON.stringify({ answer: "42" })}\n`;
    const { run, content } = parseSSEChunk(chunk, base());
    expect(run.answer).toBe("42");
    expect(run.stage).toBe("done");
    expect(content).toBe("42");
  });

  it("report event sets summary and changedFiles", () => {
    const chunk = `event: report\ndata: ${JSON.stringify({
      summary: "All done",
      changed_files: [{ path: "a.ts", op: "modified", added: 1, removed: 0, status: "pending" }],
      verify_passed: true,
    })}\n`;
    const { run, content } = parseSSEChunk(chunk, base());
    expect(run.summary).toBe("All done");
    expect(run.changedFiles).toHaveLength(1);
    expect(run.verifyPassed).toBe(true);
    expect(content).toBe("All done");
  });

  it("error event sets error message", () => {
    const chunk = `event: error\ndata: ${JSON.stringify({ message: "model timeout" })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.error).toBe("model timeout");
  });

  it("run_end sets stage=done", () => {
    const chunk = `event: run_end\ndata: ${JSON.stringify({ runId: "abc" })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.stage).toBe("done");
  });

  it("ignores malformed JSON data lines", () => {
    const chunk = "event: stage\ndata: not-json\n";
    const { run } = parseSSEChunk(chunk, base());
    expect(run.stage).toBe("classify"); // unchanged
  });

  it("stage_output stores text and duration", () => {
    const chunk = `event: stage_output\ndata: ${JSON.stringify({ stage: "classify", text: "Mode: ask", ms: 120 })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.stageOutputs["classify"]).toBe("Mode: ask");
    expect(run.stageDurationsMs["classify"]).toBe(120);
  });

  it("stage_error stores structured error", () => {
    const chunk = `event: stage_error\ndata: ${JSON.stringify({ stage: "gather", errorType: "timeout", message: "timed out", fix: "retry" })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.stageErrors["gather"]?.errorType).toBe("timeout");
    expect(run.stageErrors["gather"]?.message).toBe("timed out");
    expect(run.stageErrors["gather"]?.fix).toBe("retry");
  });

  it("unknown event type is ignored without marking run failed", () => {
    const chunk = `event: future_event\ndata: ${JSON.stringify({ foo: "bar" })}\n`;
    const { run } = parseSSEChunk(chunk, base());
    expect(run.error).toBeNull();
    expect(run.stage).toBe("classify");
  });

  it("handles multi-event chunk correctly", () => {
    const chunk = [
      "event: run_start",
      `data: ${JSON.stringify({ runId: "r1" })}`,
      "",
      "event: stage",
      `data: ${JSON.stringify({ stage: "understand" })}`,
      "",
    ].join("\n");
    const { run } = parseSSEChunk(chunk, base());
    expect(run.runId).toBe("r1");
    expect(run.stage).toBe("understand");
  });
});
