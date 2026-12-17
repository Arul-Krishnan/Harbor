export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function formatBytes(size: number | null): string {
  if (size === null || Number.isNaN(size)) {
    return "—";
  }
  if (size < 1024) {
    return `${size} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = size / 1024;
  let unit = units[0];
  for (let index = 0; index < units.length; index += 1) {
    unit = units[index] ?? "GB";
    if (value < 1024 || index === units.length - 1) {
      break;
    }
    value /= 1024;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

export function formatOpened(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return "Unknown time";
  }
  const minutes = Math.floor(Math.max(0, now - then) / 60000);
  if (minutes < 1) {
    return "Just now";
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hr ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 14) {
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(then);
}

export function shortcutLabel(chord: string, platform = detectPlatform()): string {
  const mod = platform === "darwin" ? "⌘" : "Ctrl";
  return chord
    .split("+")
    .map((part) => {
      if (part === "mod") return mod;
      if (part === "shift") return platform === "darwin" ? "⇧" : "Shift";
      if (part === "alt") return platform === "darwin" ? "⌥" : "Alt";
      if (part.length === 1) return part.toUpperCase();
      return part;
    })
    .join(platform === "darwin" ? "" : "+");
}

export function detectPlatform(): string {
  if (typeof navigator === "undefined") {
    return "linux";
  }
  const value = navigator.platform.toLowerCase();
  if (value.includes("mac")) return "darwin";
  if (value.includes("win")) return "win32";
  return "linux";
}
