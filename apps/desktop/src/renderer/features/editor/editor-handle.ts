export interface EditorHandle {
  getAction(id: string): { run: () => Promise<void> } | null;
  getPosition(): { lineNumber: number; column: number } | null;
  setPosition?(position: { lineNumber: number; column: number }): void;
  revealLine?(line: number): void;
  setValue(text: string): void;
}

let bound: EditorHandle | null = null;

export function bindEditor(editor: EditorHandle | null): void {
  bound = editor;
}

export function activeEditor(): EditorHandle | null {
  return bound;
}
