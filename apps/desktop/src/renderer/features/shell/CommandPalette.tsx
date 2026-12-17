import { useEffect, useMemo, useRef, useState } from "react";
import { filterCommands, runCommand, type Command } from "../../lib/commands";
import { shortcutLabel } from "../../lib/format";
import { useUiStore } from "../../store/ui-store";

export function CommandPalette({ commands }: { commands: Command[] }) {
  const open = useUiStore((state) => state.paletteOpen);
  const setOpen = useUiStore((state) => state.setPaletteOpen);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setIndex(0);
      return;
    }
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  if (!open) return null;

  const choose = (command: Command | undefined) => {
    if (!command) return;
    setOpen(false);
    runCommand(command);
  };

  return (
    <div className="fixed inset-0 z-40 grid place-items-start justify-center bg-black/45 pt-[12vh]" onMouseDown={() => setOpen(false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-testid="command-palette"
        className="w-[min(640px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-editor shadow-[var(--hb-shadow)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          data-testid="command-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-list"
          aria-activedescendant={results[index] ? `command-${results[index].id}` : undefined}
          value={query}
          placeholder="Type a command"
          className="w-full border-b border-line bg-transparent px-4 py-3 text-base text-ink outline-none placeholder:text-faint"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((current) => Math.min(current + 1, Math.max(results.length - 1, 0)));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((current) => Math.max(current - 1, 0));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(results[index]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
          }}
        />
        <ul id="command-list" role="listbox" className="max-h-80 overflow-auto py-1">
          {results.length === 0 ? (
            <li className="px-4 py-6 text-sm text-muted">No commands match that.</li>
          ) : (
            results.map((command, resultIndex) => (
              <li key={command.id} id={`command-${command.id}`} role="option" aria-selected={resultIndex === index}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-4 px-4 py-2 text-left text-sm"
                  style={{ background: resultIndex === index ? "var(--hb-active)" : undefined }}
                  onMouseEnter={() => setIndex(resultIndex)}
                  onClick={() => choose(command)}
                >
                  <span>
                    <span className="mr-2 text-faint">{command.category}</span>
                    {command.title}
                  </span>
                  {command.chord ? <span className="font-mono text-xs text-faint">{shortcutLabel(command.chord)}</span> : null}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
