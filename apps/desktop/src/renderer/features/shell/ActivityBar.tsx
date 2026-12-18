import { useUiStore, type Activity } from "../../store/ui-store";
import { useChatStore } from "../../store/chat-store";
import { AgentsIcon, AIProvidersIcon, BotsIcon, DebugIcon, ExplorerIcon, IndexIcon, McpIcon, MemoryIcon, ModelsIcon, NotepadsIcon, SearchIcon, SettingsIcon, SourceIcon } from "../../components/icons";
import { cn, shortcutLabel } from "../../lib/format";

const items: Array<{ id: Activity; label: string; chord: string; icon: typeof ExplorerIcon }> = [
  { id: "explorer", label: "Explorer", chord: "mod+shift+e", icon: ExplorerIcon },
  { id: "search", label: "Search", chord: "mod+shift+f", icon: SearchIcon },
  { id: "source", label: "Source Control", chord: "mod+shift+g", icon: SourceIcon },
  { id: "bots", label: "Bots", chord: "mod+shift+b", icon: BotsIcon },
  { id: "agents", label: "Agents", chord: "mod+shift+a", icon: AgentsIcon },
  { id: "memory", label: "Project Memory", chord: "mod+shift+y", icon: MemoryIcon },
  { id: "models", label: "Models", chord: "mod+shift+m", icon: ModelsIcon },
  { id: "ai-providers", label: "AI Providers", chord: "mod+shift+k", icon: AIProvidersIcon },
  { id: "mcp", label: "MCP Servers", chord: "mod+shift+u", icon: McpIcon },
  { id: "notepads", label: "Notepads", chord: "mod+shift+n", icon: NotepadsIcon },
  { id: "index", label: "Index", chord: "mod+shift+i", icon: IndexIcon },
  { id: "debug", label: "Debug", chord: "mod+shift+d", icon: DebugIcon },
  { id: "settings", label: "Settings", chord: "mod+,", icon: SettingsIcon },
];

export function ActivityBar() {
  const active = useUiStore((state) => state.activeActivity);
  const setActivity = useUiStore((state) => state.setActivity);
  const chatPanelOpen = useChatStore((state) => state.chatPanelOpen);
  const setChatPanelOpen = useChatStore((state) => state.setChatPanelOpen);
  return (
    <nav aria-label="Activity bar" className="flex w-12 shrink-0 flex-col border-r border-line bg-activity">
      <div className="flex flex-1 flex-col py-1">
        {items.slice(0, -1).map((item) => (
          <ActivityButton key={item.id} item={item} pressed={active === item.id} onClick={() => setActivity(item.id)} />
        ))}
        {/* Chat toggle */}
        <button
          type="button"
          aria-label="AI Chat"
          aria-pressed={chatPanelOpen}
          title="AI Chat (Ctrl+Shift+L)"
          data-testid="activity-chat"
          className={cn(
            "grid h-11 w-12 place-items-center text-muted hover:text-ink",
            chatPanelOpen && "text-ink",
          )}
          style={chatPanelOpen ? { boxShadow: "inset 2px 0 0 var(--hb-accent)" } : undefined}
          onClick={() => setChatPanelOpen(!chatPanelOpen)}
        >
          <span className="text-base">✦</span>
        </button>
      </div>
      <ActivityButton
        item={items[items.length - 1]}
        pressed={active === "settings"}
        onClick={() => setActivity("settings")}
      />
    </nav>
  );
}

function ActivityButton({
  item,
  pressed,
  onClick,
}: {
  item: (typeof items)[number];
  pressed: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      aria-label={item.label}
      aria-pressed={pressed}
      title={`${item.label} (${shortcutLabel(item.chord)})`}
      data-testid={`activity-${item.id}`}
      className={cn(
        "grid h-11 w-12 place-items-center text-muted hover:text-ink",
        pressed && "text-ink",
      )}
      style={pressed ? { boxShadow: "inset 2px 0 0 var(--hb-accent)" } : undefined}
      onClick={onClick}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
