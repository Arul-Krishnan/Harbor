import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { SearchResponse } from "@harbor/contracts";
import { getDesktop } from "../../desktop/bridge";
import { useEditorStore } from "../../store/editor-store";
import { useWorkspaceStore } from "../../store/workspace-store";

export function SearchView() {
  const session = useWorkspaceStore((state) => state.session);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);

  async function runSearch(): Promise<void> {
    if (!session) return;
    setError(null);
    try {
      setResult(await getDesktop().searchProject(session.rootId, { query, regex, matchCase, wholeWord }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Search failed.");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Search</h2>
      <input
        data-testid="search-query"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void runSearch();
        }}
        placeholder="Find in files"
        className="mt-3 h-8 rounded border border-line bg-editor px-2 text-sm"
      />
      <input
        data-testid="search-replace"
        value={replacement}
        onChange={(event) => setReplacement(event.target.value)}
        placeholder="Replace with"
        className="mt-2 h-8 rounded border border-line bg-editor px-2 text-sm"
      />
      <div className="mt-2 flex gap-3 text-xs">
        <label><input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} /> Match case</label>
        <label><input type="checkbox" checked={wholeWord} onChange={(event) => setWholeWord(event.target.checked)} /> Whole word</label>
        <label><input type="checkbox" checked={regex} onChange={(event) => setRegex(event.target.checked)} /> Regex</label>
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void runSearch()}>
          Find
        </button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setConfirming(true)}>
          Replace all
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
      {result ? (
        <p className="mt-2 text-xs text-muted">
          {result.matches.length} matches in {result.filesScanned} files{result.truncated ? " (truncated)" : ""}
        </p>
      ) : null}
      <ul className="mt-2 min-h-0 flex-1 overflow-auto">
        {result?.matches.map((match) => (
          <li key={`${match.relativePath}:${match.line}:${match.column}`}>
            <button
              type="button"
              className="block w-full truncate px-1 py-1 text-left text-xs hover:bg-black/5"
              onClick={() => {
                if (!session) return;
                void useEditorStore.getState().openFile(session.rootId, match.relativePath);
                navigate("/workspace");
              }}
            >
              <span className="text-accent">{match.relativePath}:{match.line}</span> {match.preview}
            </button>
          </li>
        ))}
      </ul>
      {confirming ? (
        <dialog open className="mt-3 rounded border border-line bg-editor p-3 text-sm">
          <p>Replace “{query}” with “{replacement}” in the open folder?</p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)}>Cancel</button>
            <button
              type="button"
              onClick={() => {
                if (!session) return;
                void getDesktop()
                  .replaceInProject(session.rootId, { query, regex, matchCase, wholeWord }, replacement, true)
                  .then((response) => {
                    setConfirming(false);
                    setError(null);
                    setResult(null);
                    useEditorStore.getState().setNotice(`Replaced ${response.replaced} occurrence${response.replaced === 1 ? "" : "s"}.`);
                  })
                  .catch((caught: unknown) => {
                    setConfirming(false);
                    setError(caught instanceof Error ? caught.message : "Replace failed.");
                  });
              }}
            >
              Replace
            </button>
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
