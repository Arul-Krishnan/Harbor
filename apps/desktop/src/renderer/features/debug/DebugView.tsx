import { useEffect, useState } from "react";
import type { DebugBreakpoint } from "@harbor/contracts";
import { getDesktop } from "../../desktop/bridge";
import { useDebugStore } from "../../store/debug-store";
import { useWorkspaceStore } from "../../store/workspace-store";

interface LaunchConfig {
  name: string;
  type: "python" | "node";
  program: string;
  breakpoints?: DebugBreakpoint[];
}

const defaults: LaunchConfig[] = [
  { name: "Python notes", type: "python", program: "app.py", breakpoints: [{ path: "app.py", line: 3 }] },
  { name: "Node notes", type: "node", program: "app.js", breakpoints: [{ path: "app.js", line: 3 }] },
];

export function DebugView() {
  const session = useWorkspaceStore((state) => state.session);
  const gutter = useDebugStore((state) => state.breakpoints);
  const snapshot = useDebugStore((state) => state.snapshot);
  const [configs, setConfigs] = useState<LaunchConfig[]>(defaults);
  const [selected, setSelected] = useState(0);
  const [watch, setWatch] = useState("total");
  const [expression, setExpression] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    void getDesktop()
      .readFile(session.rootId, ".harbor/launch.json")
      .then((file) => {
        const parsed = JSON.parse(file.text) as { configurations?: LaunchConfig[] };
        if (parsed.configurations?.length) setConfigs(parsed.configurations);
      })
      .catch(() => undefined);
  }, [session]);

  async function start(): Promise<void> {
    if (!session) {
      setError("Open a folder first.");
      return;
    }
    const config = configs[selected] ?? defaults[0];
    const breakpoints = mergeBreakpoints(config.breakpoints ?? [], gutter);
    try {
      const next = await getDesktop().debugStart({
        rootId: session.rootId,
        type: config.type,
        program: config.program,
        breakpoints,
      });
      useDebugStore.getState().setSnapshot(next);
      if (watch.trim()) {
        const watched = await getDesktop().debugWatch([watch.trim()]);
        useDebugStore.getState().setSnapshot(watched);
      }
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The debugger did not start.");
    }
  }

  async function act(action: "continue" | "next" | "stepIn" | "stepOut" | "stop"): Promise<void> {
    const next = await getDesktop().debugAction(action);
    useDebugStore.getState().setSnapshot(next);
  }

  async function runConsole(): Promise<void> {
    if (!expression.trim()) return;
    const next = await getDesktop().debugEvaluate(expression.trim());
    useDebugStore.getState().setSnapshot(next);
    setExpression("");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-3 text-sm" data-testid="debug-view">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Debug</h2>
      <p className="mt-2 text-xs leading-5 text-muted">
        Python uses debugpy. Node uses the inspector. Both speak to Harbor over the Debug Adapter Protocol.
      </p>
      <label className="mt-3 text-xs text-muted" htmlFor="launch-config">
        Launch
      </label>
      <select
        id="launch-config"
        className="mt-1 rounded border border-line bg-editor px-2 py-1 text-xs"
        value={selected}
        onChange={(event) => setSelected(Number(event.target.value))}
      >
        {configs.map((config, index) => (
          <option key={config.name} value={index}>
            {config.name}
          </option>
        ))}
      </select>
      <button type="button" className="mt-2 rounded border border-line px-2 py-1 text-xs" data-testid="debug-start" onClick={() => void start()}>
        Start debugging
      </button>
      <div className="mt-2 flex flex-wrap gap-1">
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void act("continue")}>Continue</button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void act("next")}>Step over</button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void act("stepIn")}>Step in</button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void act("stepOut")}>Step out</button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void act("stop")}>Stop</button>
      </div>
      <p className="mt-3 text-xs" data-testid="debug-status">{snapshot ? `${snapshot.status} ${snapshot.message}` : "Not debugging."}</p>
      <h3 className="mt-3 text-[11px] uppercase tracking-[0.14em] text-muted">Call stack</h3>
      <ul className="mt-1 text-xs" data-testid="debug-stack">
        {(snapshot?.stack ?? []).map((frame) => (
          <li key={`${frame.id}-${frame.line}`}>{frame.name} {frame.path}:{frame.line}</li>
        ))}
      </ul>
      <h3 className="mt-3 text-[11px] uppercase tracking-[0.14em] text-muted">Variables</h3>
      <ul className="mt-1 text-xs" data-testid="debug-variables">
        {(snapshot?.variables ?? []).map((item) => (
          <li key={item.name}>{item.name} = {item.value}</li>
        ))}
      </ul>
      <label className="mt-3 text-xs text-muted" htmlFor="debug-watch-input">Watch</label>
      <input
        id="debug-watch-input"
        className="mt-1 rounded border border-line bg-editor px-2 py-1 text-xs"
        value={watch}
        onChange={(event) => setWatch(event.target.value)}
      />
      <p className="mt-1 text-xs" data-testid="debug-watch">{snapshot?.watch.map((item) => `${item.expression} = ${item.result}`).join("\n")}</p>
      <label className="mt-3 text-xs text-muted" htmlFor="debug-console-input">Debug console</label>
      <input
        id="debug-console-input"
        className="mt-1 rounded border border-line bg-editor px-2 py-1 text-xs"
        value={expression}
        onChange={(event) => setExpression(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void runConsole();
        }}
      />
      <pre className="mt-1 overflow-auto text-xs" data-testid="debug-console">{(snapshot?.console ?? []).join("")}</pre>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

function mergeBreakpoints(config: DebugBreakpoint[], gutter: DebugBreakpoint[]): DebugBreakpoint[] {
  const merged = [...config];
  for (const point of gutter) {
    if (!merged.some((item) => item.path === point.path && item.line === point.line)) merged.push(point);
  }
  return merged;
}
