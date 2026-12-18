import { useState } from "react";
import { cn } from "../../lib/format";
import type { AgentRun, AgentPlanStep, AgentToolCall, ChangedFile } from "../../store/chat-store";

const STAGE_LABELS: Record<string, string> = {
  classify: "Classifying",
  understand: "Understanding",
  gather: "Gathering context",
  clarify: "Clarifying",
  plan: "Planning",
  act: "Working",
  verify: "Verifying",
  report: "Reporting",
  remember: "Remembering",
  done: "Done",
};

const STAGE_ORDER = ["classify", "understand", "gather", "clarify", "plan", "act", "verify", "report", "done"];

function StageIndicator({ stage, activeStepText, stageOutputs, stageDurationsMs, stageErrors, runFailed, runPartial, hasPendingSteps }: {
  stage: string;
  activeStepText: string | null;
  stageOutputs: Record<string, string>;
  stageDurationsMs: Record<string, number>;
  stageErrors: Record<string, { errorType: string; message: string; fix: string }>;
  runFailed?: boolean;
  runPartial?: boolean;
  hasPendingSteps?: boolean;
}) {
  const idx = STAGE_ORDER.indexOf(stage);
  const visible = STAGE_ORDER.slice(0, idx + 1);
  return (
    <div data-testid="agent-stage-indicator" className="flex flex-col gap-0.5 text-[11px]">
      {visible.map((s, i) => {
        const isDone    = i < idx;
        const isActive  = i === idx && stage !== "done";
        // "done" stage: show failed/partial instead of ✓ when steps failed
        const isFinal   = stage === "done" && s === "done";
        const isFinalFailed = isFinal && runFailed;
        const isFinalPartial = isFinal && runPartial;
        const output    = stageOutputs[s];
        const ms        = stageDurationsMs[s];
        const err       = stageErrors[s];
        const hasFailed = Boolean(err);
        // Working/Verifying/Reporting/Done must not show ✓ if steps are still pending
        const blockedByPending = hasPendingSteps && (s === "act" || s === "verify" || s === "report" || s === "done");
        return (
          <div key={s} className="flex flex-col gap-0">
            <div className="flex items-center gap-1.5">
              <span className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold",
                hasFailed ? "bg-red-500/20 text-red-600" :
                isFinalFailed ? "bg-red-500/20 text-red-600" :
                isFinalPartial ? "bg-yellow-500/20 text-yellow-700" :
                blockedByPending ? "bg-accent/20 text-accent" :
                isDone   ? "bg-green-600/20 text-green-700" :
                isFinal  ? "bg-green-600/20 text-green-700" :
                isActive ? "bg-accent/20 text-accent" :
                "bg-line text-faint",
              )}>
                {hasFailed ? "✗" :
                 isFinalFailed ? "✗" :
                 isFinalPartial ? "~" :
                 blockedByPending ? <span className="inline-block animate-spin">◌</span> :
                 isDone || isFinal ? "✓" :
                 isActive ? <span className="inline-block animate-spin">◌</span> :
                 "○"}
              </span>
              <span className={cn(
                hasFailed         ? "text-danger" :
                isFinalFailed     ? "text-danger" :
                isFinalPartial    ? "text-warning" :
                isDone || isFinal ? "text-faint" :
                isActive          ? "font-semibold text-ink" :
                "text-faint",
              )}>
                {STAGE_LABELS[s] ?? s}
                {isFinalFailed && <span className="ml-1 text-[9px] text-danger">(failed)</span>}
                {isFinalPartial && <span className="ml-1 text-[9px] text-warning">(partial)</span>}
                {isActive && s === "act" && activeStepText && (
                  <span className="ml-1.5 font-normal text-muted">— {activeStepText}</span>
                )}
                {ms !== undefined && (isDone || isFinal) && !isFinalFailed && (
                  <span className="ml-1.5 text-[9px] text-faint">{ms < 1000 ? `${ms}ms` : `${(ms/1000).toFixed(1)}s`}</span>
                )}
              </span>
            </div>
            {(isDone || isFinal) && output && !hasFailed && (
              <div className="pl-[22px] text-[10px] text-muted leading-4 truncate" title={output}>
                {output}
              </div>
            )}
            {hasFailed && err && (
              <div className="pl-[22px] flex flex-col gap-0.5">
                <span className="text-[10px] text-danger">{err.message}</span>
                {err.fix && <span className="text-[10px] text-muted italic">{err.fix}</span>}
                <button
                  type="button"
                  data-testid="agent-copy-error"
                  className="mt-0.5 w-fit rounded border border-line px-1.5 py-0.5 text-[9px] text-faint hover:text-ink"
                  onClick={() => void navigator.clipboard.writeText(`Stage: ${s}\nType: ${err.errorType}\nMessage: ${err.message}\nFix: ${err.fix}`)}
                >
                  Copy error details
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PlanChecklist({ steps }: { steps: AgentPlanStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div data-testid="agent-plan-checklist" className="rounded border border-line bg-canvas/60 p-2 text-[11px]">
      <div className="mb-1 font-semibold text-muted">Plan</div>
      <ol className="space-y-0.5">
        {steps.map((step) => (
          <li key={step.id} className="flex items-start gap-1.5">
            <span
              className={cn(
                "mt-0.5 shrink-0 rounded px-1 text-[9px] font-bold uppercase",
                step.status === "done" ? "bg-green-600/20 text-green-700" :
                step.status === "running" ? "bg-accent/20 text-accent" :
                step.status === "failed" ? "bg-red-500/20 text-red-600" :
                step.status === "unverified" ? "bg-yellow-500/20 text-yellow-700" :
                step.status === "skipped" ? "bg-line text-faint" :
                step.status === "denied" ? "bg-orange-500/20 text-orange-600" :
                step.status === "not_executed" ? "bg-red-500/20 text-red-600" :
                "bg-line text-faint",
              )}
            >
              {step.status === "done" ? "✓" :
               step.status === "running" ? "▶" :
               step.status === "failed" ? "✗" :
               step.status === "unverified" ? "?" :
               step.status === "skipped" ? "—" :
               step.status === "denied" ? "✕" :
               step.status === "not_executed" ? "✗" : "○"}
            </span>
            <span className={cn("leading-4 flex-1",
              step.status === "done" ? "text-faint line-through" :
              step.status === "skipped" ? "text-faint italic" :
              step.status === "denied" ? "text-orange-600" :
              step.status === "not_executed" ? "text-red-600" : ""
            )}>
              {step.text}
              {step.mergeNote && step.status === "pending" && (
                <span className="ml-1.5 rounded bg-blue-500/15 px-1 text-[9px] text-blue-600">{step.mergeNote}</span>
              )}
              {/* FIX B: show tool call count badge */}
              {step.status === "done" && step.toolCallCount !== undefined && (
                <span className="ml-1.5 rounded bg-green-600/15 px-1 text-[9px] text-green-700">{step.toolCallCount} call{step.toolCallCount !== 1 ? "s" : ""}</span>
              )}
              {step.status === "not_executed" && (
                <span className="ml-1 text-[10px] text-red-600 italic">not executed — no tool call</span>
              )}
              {step.error && (step.status === "failed" || step.status === "not_executed") && (
                <span className="ml-1 block text-[10px] text-danger font-mono whitespace-pre-wrap">
                  {step.error.startsWith("Large deletion detected")
                    ? <span className="text-warning">{step.error.slice(0, 200)}</span>
                    : step.error.slice(0, 200)}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ToolCallList({ calls }: { calls: AgentToolCall[] }) {
  const [open, setOpen] = useState(false);
  if (calls.length === 0) return null;
  return (
    <div className="rounded border border-line text-[11px]">
      <button
        type="button"
        className="flex w-full items-center justify-between px-2 py-1 text-muted hover:text-ink"
        onClick={() => setOpen((v) => !v)}
      >
        <span>Tool calls ({calls.length})</span>
        <span>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="max-h-48 overflow-auto px-2 pb-2 space-y-1">
          {calls.map((tc, i) => (
            <div key={i} className="rounded bg-canvas/60 p-1.5">
              <div className="flex items-center gap-1">
                <span className="font-mono font-semibold text-accent">{tc.name}</span>
                {tc.error && <span className="text-red-500 text-[10px]">✗ {tc.error}</span>}
              </div>
              {tc.result && (
                <pre className="mt-0.5 max-h-20 overflow-auto text-[10px] text-faint leading-3">{tc.result}</pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ClarifyCard({
  question,
  options,
  onAnswer,
}: {
  question: string;
  options: string[];
  onAnswer: (answer: string) => void;
}) {
  const [custom, setCustom] = useState("");
  return (
    <div data-testid="agent-clarify-card" className="rounded border border-accent/40 bg-accent/5 p-2 text-[11px]">
      <div className="mb-1.5 font-semibold text-accent">Clarification needed</div>
      <p className="mb-2 leading-4">{question}</p>
      <div className="flex flex-wrap gap-1">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            data-testid="agent-clarify-option"
            className="rounded border border-accent/40 px-2 py-0.5 hover:bg-accent/10"
            onClick={() => onAnswer(opt)}
          >
            {opt}
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1">
        <input
          className="h-6 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-[11px]"
          placeholder="Or type your answer…"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && custom.trim()) { onAnswer(custom.trim()); setCustom(""); }
          }}
        />
        <button
          type="button"
          className="rounded bg-accent px-2 py-0.5 text-[10px] text-accent-ink disabled:opacity-40"
          disabled={!custom.trim()}
          onClick={() => { onAnswer(custom.trim()); setCustom(""); }}
        >
          Continue
        </button>
      </div>
    </div>
  );
}

// FIX 2: ApprovalCard owns its own submitting state and inline error display.
// Buttons are never disabled by an outer "isRunning" flag — the card manages its own state.
function ApprovalCard({
  tool,
  args,
  step,
  onAllow,
  onAllowAlways,
  onDeny,
}: {
  tool: string;
  args: Record<string, unknown>;
  step: string;
  onAllow: () => void;
  onAllowAlways: () => void;
  onDeny: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [decision, setDecision] = useState<"allowed" | "denied" | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  async function handleDecision(action: "allow" | "allow_always" | "deny"): Promise<void> {
    if (submitting || decision) return;
    setSubmitting(true);
    setApiError(null);
    try {
      if (action === "allow") {
        onAllow();
      } else if (action === "allow_always") {
        onAllowAlways();
      } else {
        onDeny();
      }
      setDecision(action === "deny" ? "denied" : "allowed");
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  }

  if (decision) {
    return (
      <div data-testid="agent-approval-card" className="rounded border border-line bg-canvas/60 p-2 text-[11px]">
        <span className={cn("font-semibold", decision === "allowed" ? "text-green-700" : "text-orange-600")}>
          {decision === "allowed" ? "✓ Allowed" : "✕ Denied"}
        </span>
        <span className="ml-2 text-faint font-mono">{tool}</span>
      </div>
    );
  }

  return (
    <div data-testid="agent-approval-card" className="rounded border border-warning/40 bg-warning/5 p-2 text-[11px]">
      <div className="mb-1 font-semibold text-warning">Approval required</div>
      <p className="mb-1 text-muted">Step: {step}</p>
      <p className="mb-1">
        Tool: <span className="font-mono text-accent">{tool}</span>
      </p>
      {Object.keys(args).length > 0 && (
        <pre className="mb-1.5 max-h-20 overflow-auto rounded bg-canvas p-1 text-[10px]">
          {JSON.stringify(args, null, 2)}
        </pre>
      )}
      {apiError && (
        <p className="mb-1 text-[10px] text-danger">{apiError}</p>
      )}
      <div className="flex gap-1">
        <button
          type="button"
          data-testid="agent-approve"
          disabled={submitting}
          className="rounded bg-accent px-2 py-0.5 text-[10px] text-accent-ink disabled:opacity-50"
          onClick={() => void handleDecision("allow")}
        >
          {submitting ? "Submitting…" : "Allow"}
        </button>
        <button
          type="button"
          data-testid="agent-approve-always"
          disabled={submitting}
          className="rounded border border-accent/40 px-2 py-0.5 text-[10px] text-accent hover:bg-accent/10 disabled:opacity-50"
          onClick={() => void handleDecision("allow_always")}
          title="Allow this command type always for this project"
        >
          Allow always
        </button>
        <button
          type="button"
          data-testid="agent-deny"
          disabled={submitting}
          className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-danger disabled:opacity-50"
          onClick={() => void handleDecision("deny")}
        >
          Deny
        </button>
      </div>
    </div>
  );
}

function SummaryCard({
  summary,
  answer,
  changedFiles,
  verifyPassed,
  verifySkipped,
  nextSteps,
  unfinished,
  onReview,
}: {
  summary: string;
  answer: string;
  changedFiles: ChangedFile[];
  verifyPassed: boolean | null;
  verifySkipped: boolean;
  nextSteps: string[];
  unfinished: string[];
  onReview: () => void;
}) {
  const text = answer || summary;
  return (
    <div data-testid="agent-summary-card" className="flex flex-col gap-2 rounded border border-line bg-canvas/60 p-2.5 text-[11px]">
      {text && (
        <p className="leading-5 text-ink whitespace-pre-wrap">{text}</p>
      )}

      {changedFiles.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-muted">Changed files</div>
          <ul className="space-y-0.5">
            {changedFiles.map((f) => (
              <li key={f.path} className="flex items-center gap-1.5 font-mono">
                <span className={cn(
                  "shrink-0 rounded px-1 text-[9px] font-bold",
                  f.op === "created" ? "bg-green-600/20 text-green-700" :
                  f.op === "deleted" ? "bg-red-500/20 text-red-600" :
                  "bg-yellow-500/20 text-yellow-700",
                )}>
                  {f.op === "created" ? "A" : f.op === "deleted" ? "D" : "M"}
                </span>
                <span className="truncate text-faint">{f.path}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {nextSteps.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-muted">Next steps</div>
          <ol className="list-decimal pl-4 space-y-0.5 text-muted">
            {nextSteps.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </div>
      )}

      {unfinished.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-warning">Not completed</div>
          <ul className="list-disc pl-4 space-y-0.5 text-warning">
            {unfinished.map((s, i) => <li key={i}>{s}</li>)}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-line pt-1.5">
        <span className={cn(
          "text-[10px]",
          verifySkipped ? "text-faint" :
          verifyPassed === true ? "text-green-700" :
          verifyPassed === false ? "text-red-500" :
          "text-faint",
        )}>
          {verifySkipped ? "Verification skipped" :
           verifyPassed === true ? "✓ Tests passed" :
           verifyPassed === false ? "✗ Tests failed" :
           ""}
        </span>
        {changedFiles.length > 0 && (
          <button
            type="button"
            data-testid="agent-review-link"
            className="text-[10px] text-accent hover:underline"
            onClick={onReview}
          >
            Review changes →
          </button>
        )}
      </div>
    </div>
  );
}

export function AgentRunView({
  run,
  onStop,
  onClarifyAnswer,
  onApprove,
  onApproveAlways = () => undefined,
  onDeny,
  onReview,
  onRetry,
}: {
  run: AgentRun;
  onStop?: () => void;
  onClarifyAnswer: (answer: string) => void;
  onApprove: () => void;
  onApproveAlways?: () => void;
  onDeny: () => void;
  onReview: () => void;
  onRetry?: () => void;
}) {
  const activeStep = run.stage === "act"
    ? run.plan.find((s) => s.status === "running")
    : null;
  const hasStageErrors = Object.keys(run.stageErrors).length > 0;
  // Honest run status: failed if any step failed and run is done
  const hasFailedSteps = run.plan.some((s) => s.status === "failed");
  const hasPendingSteps = run.plan.some((s) => s.status === "pending" || s.status === "running");
  const runFailed = run.stage === "done" && hasFailedSteps;
  const runPartial = run.stage === "done" && hasFailedSteps && run.plan.some((s) => s.status === "done");

  return (
    <div data-testid="agent-run-view" className="flex flex-col gap-2">
      <StageIndicator
        stage={run.stage}
        activeStepText={activeStep?.text ?? null}
        stageOutputs={run.stageOutputs}
        stageDurationsMs={run.stageDurationsMs}
        stageErrors={run.stageErrors}
        runFailed={runFailed}
        runPartial={runPartial}
        hasPendingSteps={hasPendingSteps}
      />

      {/* Stop button — visible while running, hidden when done or stopped */}
      {onStop && run.stage !== "done" && !run.stopped && (
        <button
          type="button"
          data-testid="agent-stop"
          className="w-fit rounded bg-danger px-2 py-0.5 text-[10px] font-medium text-white"
          onClick={onStop}
        >
          Stop
        </button>
      )}

      {run.stopped && run.stage !== "done" && (
        <div className="text-[10px] italic text-warning">Stopped by user</div>
      )}

      {run.plan.length > 0 && <PlanChecklist steps={run.plan} />}
      {run.toolCalls.length > 0 && <ToolCallList calls={run.toolCalls} />}

      {run.clarifyQuestion && run.stage === "clarify" && (
        <ClarifyCard
          question={run.clarifyQuestion}
          options={run.clarifyOptions}
          onAnswer={onClarifyAnswer}
        />
      )}

      {/* FIX 2: ApprovalCard receives runId and manages its own state.
          It is always rendered when approvalRequest is set, regardless of run.stage,
          so it survives after the SSE stream ends (waiting_approval). */}
      {run.approvalRequest && (
        <ApprovalCard
          tool={run.approvalRequest.tool}
          args={run.approvalRequest.args}
          step={run.approvalRequest.step}
          onAllow={onApprove}
          onAllowAlways={onApproveAlways}
          onDeny={onDeny}
        />
      )}

      {run.error && (
        <div className="rounded border border-danger/30 bg-danger/5 p-2 text-[11px]">
          <div className="mb-1 font-semibold text-danger">Error: {run.error}</div>
          {onRetry && (
            <div className="flex gap-1.5">
              <button
                type="button"
                data-testid="agent-retry-run"
                className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink"
                onClick={onRetry}
              >
                Retry run
              </button>
              <button
                type="button"
                className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink"
                onClick={() => void navigator.clipboard.writeText(run.error ?? "")}
              >
                Copy error
              </button>
            </div>
          )}
        </div>
      )}

      {hasStageErrors && run.stage === "done" && onRetry && (
        <div className="flex gap-1.5">
          <button
            type="button"
            data-testid="agent-retry-run"
            className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink"
            onClick={onRetry}
          >
            Retry run
          </button>
        </div>
      )}

      {run.stage === "done" && (run.summary || run.answer) && (
        <SummaryCard
          summary={run.summary}
          answer={run.answer}
          changedFiles={run.changedFiles}
          verifyPassed={run.verifyPassed}
          verifySkipped={run.verifySkipped}
          nextSteps={run.nextSteps}
          unfinished={run.unfinished}
          onReview={onReview}
        />
      )}
    </div>
  );
}
