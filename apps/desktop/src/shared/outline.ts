export interface OutlineSymbol {
  name: string;
  line: number;
  kind: string;
}

const pattern = /^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|type|const|let)\s+([A-Za-z_][\w]*)/;

export function outlineSymbols(text: string): OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const match = pattern.exec(lines[index] ?? "");
    if (!match?.[1]) continue;
    const keyword = /^\s*(?:export\s+)?(?:async\s+)?(function|class|def|interface|type|const|let)/.exec(lines[index] ?? "");
    symbols.push({ name: match[1], line: index + 1, kind: keyword?.[1] ?? "symbol" });
  }
  return symbols.slice(0, 200);
}
