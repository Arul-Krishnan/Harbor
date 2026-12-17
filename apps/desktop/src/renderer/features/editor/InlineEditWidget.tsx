import { useEffect, useRef, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useEditorStore } from "../../store/editor-store";
import { monacoEditor } from "./monaco-env";

interface InlineEditProps {
  onClose: () => void;
}

export function InlineEditWidget({ onClose }: InlineEditProps) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const session = useWorkspaceStore((state) => state.session);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function apply(): Promise<void> {
    if (!prompt.trim() || !session) return;
    const editor = monacoEditor();
    if (!editor) return;

    const selection = editor.getSelection();
    const model = editor.getModel();
    if (!model || !selection) return;

    const selectedText = model.getValueInRange(selection);
    const fullText = model.getValue();
    const active = useEditorStore.getState().active;
    if (!active) return;

    setBusy(true);
    setError(null);
    try {
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/chat",
        body: {
          root: session.rootPath,
          mode: "edit",
          prompt: `${prompt}\n\nSelected code:\n${selectedText || fullText.slice(0, 2000)}`,
          modelId: "",
        },
      });
      const body = result.body as {
        diff?: string;
        originals?: Record<string, string>;
        error?: { message?: string };
      };
      if (!result.ok) {
        setError(body.error?.message ?? "Edit failed.");
        return;
      }
      if (body.diff) {
        useEditorStore.getState().setDiff(
          Object.values(body.originals ?? {})[0] ?? "",
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Edit failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="absolute left-1/2 top-12 z-30 w-[min(480px,90vw)] -translate-x-1/2 rounded-md border border-line bg-editor p-3 shadow-[var(--hb-shadow)]"
      data-testid="inline-edit-widget"
    >
      <p className="mb-1.5 text-[11px] font-semibold text-muted">Inline Edit (Ctrl+K)</p>
      <div className="flex gap-2">
        <input
          ref={inputRef}
          aria-label="Inline edit prompt"
          className="h-8 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-xs"
          placeholder="Describe the change…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void apply();
            if (e.key === "Escape") onClose();
          }}
          disabled={busy}
        />
        <button
          type="button"
          className="rounded bg-accent px-3 py-1 text-xs text-accent-ink disabled:opacity-40"
          onClick={() => void apply()}
          disabled={busy || !prompt.trim()}
        >
          {busy ? "…" : "Edit"}
        </button>
        <button
          type="button"
          className="rounded border border-line px-2 py-1 text-xs"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      {error && <p className="mt-1 text-[11px] text-danger">{error}</p>}
    </div>
  );
}
