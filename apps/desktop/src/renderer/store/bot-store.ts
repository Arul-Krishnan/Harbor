import { useEffect, useState } from "react";
import { getDesktop } from "../desktop/bridge";
import { useWorkspaceStore } from "./workspace-store";
import { useConnectionStore } from "./connection-store";
import type { BotDefinition } from "../features/bots/BotsView";

export interface BotLoadResult {
  bots: BotDefinition[];
  errors: Array<{ invalid: true; source: string; error: string }>;
}

let _cache: BotDefinition[] = [];
let _errors: BotLoadResult["errors"] = [];
let _listeners: Array<() => void> = [];
let _loading = false;

function notify() {
  _listeners.forEach((fn) => fn());
}

export async function loadBots(rootPath?: string): Promise<BotLoadResult> {
  if (_loading) return { bots: _cache, errors: _errors };
  _loading = true;
  try {
    const r = await getDesktop().backendRequest({
      method: "GET",
      path: `/api/v1/bots${rootPath ? `?root=${encodeURIComponent(rootPath)}` : ""}`,
    });
    if (!r.ok) return { bots: _cache, errors: _errors };
    const body = r.body as { bots?: BotDefinition[]; errors?: BotLoadResult["errors"] };
    _cache = body.bots ?? [];
    _errors = body.errors ?? [];
    notify();
    return { bots: _cache, errors: _errors };
  } catch {
    return { bots: _cache, errors: _errors };
  } finally {
    _loading = false;
  }
}

export function invalidateBots(rootPath?: string): void {
  void loadBots(rootPath);
}

export function useBots(): { bots: BotDefinition[]; errors: BotLoadResult["errors"]; reload: () => void } {
  const session = useWorkspaceStore((s) => s.session);
  const connectionState = useConnectionStore((s) => s.status.state);
  const [bots, setBots] = useState<BotDefinition[]>(_cache);
  const [errors, setErrors] = useState<BotLoadResult["errors"]>(_errors);

  function reload() {
    void loadBots(session?.rootPath).then((r) => {
      setBots([...r.bots]);
      setErrors([...r.errors]);
    });
  }

  useEffect(() => {
    const listener = () => {
      setBots([..._cache]);
      setErrors([..._errors]);
    };
    _listeners.push(listener);
    // Load immediately; if backend isn't ready the check inside loadBots handles it
    void loadBots(session?.rootPath).then((r) => {
      setBots([...r.bots]);
      setErrors([...r.errors]);
    });
    return () => {
      _listeners = _listeners.filter((l) => l !== listener);
    };
  }, [session?.rootPath]);

  // Retry whenever the backend transitions to connected
  useEffect(() => {
    if (connectionState === "connected") {
      void loadBots(session?.rootPath).then((r) => {
        setBots([...r.bots]);
        setErrors([...r.errors]);
      });
    }
  }, [connectionState, session?.rootPath]);

  return { bots, errors, reload };
}

export function getBotById(id: string): BotDefinition | undefined {
  return _cache.find((b) => b.id === id);
}
