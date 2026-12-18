import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps) {
  return {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...props,
  };
}

export function ExplorerIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M3.5 7.5h6l1.5 2H20.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 18z" />
      <path d="M3.5 7.5V6A1.5 1.5 0 0 1 5 4.5h4l1.4 1.6" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="11" cy="11" r="6" />
      <path d="M16 16.5 20 20.5" />
    </svg>
  );
}

export function AgentsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="8" cy="9" r="2.2" />
      <circle cx="16" cy="9" r="2.2" />
      <path d="M4.5 17.5c.8-2 2.4-3 3.5-3s2.7 1 3.5 3M12.5 17.5c.8-2 2.4-3 3.5-3s2.7 1 3.5 3" />
    </svg>
  );
}

export function SourceIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="7" cy="7" r="2" />
      <circle cx="7" cy="17" r="2" />
      <circle cx="17" cy="12" r="2" />
      <path d="M7 9v6M9 7h6a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.8 6.8l1.6 1.6M17.6 15.6l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.8 17.2l1.6-1.6M17.6 8.4l1.6-1.6" />
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M3.5 8h6l1.6 1.8H20.5V18a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 18z" />
    </svg>
  );
}

export function FileIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" />
      <path d="M14 3.5V8h4.5" />
    </svg>
  );
}

export function IndexIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M6 5.5h9a3 3 0 0 1 3 3V20H9a3 3 0 0 0-3 3z" />
      <path d="M18 5.5h0a3 3 0 0 1 3 3V20h-6" />
      <path d="M6 5.5A3 3 0 0 1 9 8.5h9" />
    </svg>
  );
}

export function DebugIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M8 9h8v6a4 4 0 0 1-8 0z" />
      <path d="M12 5v3" />
      <path d="M9 5h6" />
      <path d="M6 12H4" />
      <path d="M20 12h-2" />
      <path d="M7 16l-2 2" />
      <path d="M17 16l2 2" />
    </svg>
  );
}

export function ModelsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M17.5 14v7M14 17.5h7" />
    </svg>
  );
}

export function NotepadsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M6 4h12a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </svg>
  );
}

export function AIProvidersIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21" />
      <path d="M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
      <circle cx="12" cy="12" r="7" strokeDasharray="2 2" />
    </svg>
  );
}

export function BotsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="4" y="4" width="16" height="12" rx="2" />
      <path d="M8 10h.01M12 10h.01M16 10h.01" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M12 16v4M9 20h6" />
    </svg>
  );
}

export function McpIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 3L3 8v8l9 5 9-5V8z" />
      <path d="M12 3v13M3 8l9 5M21 8l-9 5" />
    </svg>
  );
}

export function MemoryIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <ellipse cx="12" cy="8" rx="7" ry="4" />
      <path d="M5 8v4c0 2.2 3.1 4 7 4s7-1.8 7-4V8" />
      <path d="M5 12v4c0 2.2 3.1 4 7 4s7-1.8 7-4v-4" />
    </svg>
  );
}

export function HarborMark(props: IconProps) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden {...props}>
      <path d="M8 30c4-8 8-12 16-12s12 4 16 12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M24 18V8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M24 8l6 4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M6 36h36" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10 40h28" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}
