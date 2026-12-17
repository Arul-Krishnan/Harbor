export interface Command {
  id: string;
  title: string;
  category: string;
  chord?: string;
  keywords?: string;
  when?: () => boolean;
  run: () => void | Promise<void>;
}

export function filterCommands(commands: Command[], query: string): Command[] {
  const available = commands.filter((command) => (command.when ? command.when() : true));
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return available;
  }
  return available.filter((command) => {
    const haystack = `${command.category} ${command.title} ${command.keywords ?? ""}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

export function eventToChord(event: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): string | null {
  const key = event.key.toLowerCase();
  if (["control", "shift", "alt", "meta"].includes(key)) {
    return null;
  }
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push("mod");
  if (event.shiftKey) parts.push("shift");
  if (event.altKey) parts.push("alt");
  parts.push(key === " " ? "space" : key);
  return parts.join("+");
}

let lastRun = { id: "", at: 0 };

export function runCommand(command: Command): void {
  const now = Date.now();
  if (lastRun.id === command.id && now - lastRun.at < 120) {
    return;
  }
  lastRun = { id: command.id, at: now };
  void command.run();
}
