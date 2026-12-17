/**
 * Tab autocomplete: registers a Monaco inline completions provider that calls
 * the /api/v1/autocomplete endpoint and shows ghost text.
 * Tab accepts the full completion; Alt+Right accepts one word at a time.
 */
import type * as Monaco from "monaco-editor";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";

let registered = false;

export function registerTabAutocomplete(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.registerInlineCompletionsProvider("*", {
    provideInlineCompletions: async (
      model,
      position,
      _context,
      token,
    ): Promise<Monaco.languages.InlineCompletions> => {
      const session = useWorkspaceStore.getState().session;
      if (!session) return { items: [] };

      const offset = model.getOffsetAt(position);
      const fullText = model.getValue();
      const prefix = fullText.slice(0, offset);
      const suffix = fullText.slice(offset);
      const language = model.getLanguageId();

      // Debounce: skip very short prefixes
      if (prefix.trimEnd().length < 3) return { items: [] };

      try {
        const result = await getDesktop().backendRequest({
          method: "POST",
          path: "/api/v1/autocomplete",
          body: { prefix, suffix, language },
        });
        if (token.isCancellationRequested) return { items: [] };
        const body = result.body as { completion?: string };
        const completion = body.completion ?? "";
        if (!completion) return { items: [] };

        // Build a partial-accept command: Alt+Right accepts the next word
        const partialCommand: Monaco.languages.Command = {
          id: "harbor.acceptNextWord",
          title: "Accept next word",
          arguments: [completion, position],
        };

        return {
          items: [
            {
              insertText: completion,
              range: new monaco.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column,
              ),
              command: partialCommand,
            },
          ],
          enableForwardStability: true,
        };
      } catch {
        return { items: [] };
      }
    },
    disposeInlineCompletions: () => undefined,
  });

  // Register the partial-accept command (Alt+Right accepts one word)
  // Monaco exposes this via the editor action "editor.action.inlineSuggest.acceptNextWord"
  // We register a keyboard shortcut that triggers it.
  // This is done once after the editor is created; see EditorView for the addCommand call.
}
