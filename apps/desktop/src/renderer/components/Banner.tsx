import { cn } from "../lib/format";

export function Banner({
  tone,
  children,
}: {
  tone: "warning" | "info" | "danger";
  children: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        tone === "warning" && "border-warning/40 bg-warning/10 text-ink",
        tone === "danger" && "border-danger/40 bg-danger/10 text-ink",
        tone === "info" && "border-line bg-hover text-muted",
      )}
      style={{ background: tone === "info" ? "var(--hb-hover)" : undefined }}
    >
      {children}
    </div>
  );
}
