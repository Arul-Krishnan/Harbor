import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectRecord } from "@harbor/contracts";
import { deleteProject, listProjects } from "../../api/client";
import { Banner } from "../../components/Banner";
import { HarborMark } from "../../components/icons";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";
import { enterProject } from "../explorer/session";
import { formatOpened, shortcutLabel } from "../../lib/format";
import { useConnectionStore } from "../../store/connection-store";

export function WelcomeScreen() {
  const navigate = useNavigate();
  const epoch = useConnectionStore((state) => state.projectsEpoch);
  const connection = useConnectionStore((state) => state.status.state);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!desktopAvailable()) {
      setLoading(false);
      setError("This window is not running inside Harbor, so folders and recent projects are unavailable.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    listProjects()
      .then((next) => {
        if (!cancelled) {
          setProjects(next);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Recent projects could not be loaded.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [epoch, connection]);

  async function openFolder() {
    setOpening(true);
    setError(null);
    try {
      const session = await getDesktop().openProject();
      if (!session) return;
      await enterProject(session);
      navigate("/workspace");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That folder could not be opened.");
    } finally {
      setOpening(false);
    }
  }

  async function reopen(project: ProjectRecord) {
    if (!project.available) return;
    setError(null);
    try {
      const session = await getDesktop().reopenProject(project.rootPath);
      await enterProject(session);
      navigate("/workspace");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That folder could not be opened.");
    }
  }

  return (
    <div data-testid="welcome-screen" className="flex h-full min-h-0 bg-editor">
      <section className="hidden w-[42%] flex-col justify-between border-r border-line bg-sidebar p-10 lg:flex">
        <div>
          <HarborMark className="h-12 w-12 text-accent" />
          <p className="mt-8 text-xs uppercase tracking-[0.18em] text-accent">Local workspace</p>
          <h1 className="mt-3 text-4xl font-semibold leading-tight">Work on a real folder. Nothing leaves this machine.</h1>
          <p className="mt-4 max-w-sm text-sm leading-6 text-muted">
            Harbor opens a local project and remembers it on this computer. The editor, Git, model providers, and
            agents stay on this machine. No cloud model is called.
          </p>
        </div>
        <ul className="space-y-2 text-sm text-muted">
          <li>No Git repository required.</li>
          <li>No cloud model, and no cloud fallback.</li>
          <li>Recent folders live in a local SQLite database.</li>
        </ul>
      </section>
      <section className="flex min-w-0 flex-1 flex-col p-6 sm:p-10">
        <div className="lg:hidden">
          <HarborMark className="h-8 w-8 text-accent" />
          <h1 className="mt-4 text-2xl font-semibold">Open a local folder</h1>
        </div>
        <div className="mt-2 hidden lg:block">
          <h2 className="text-xl font-semibold">Open a folder</h2>
          <p className="mt-1 text-sm text-muted">Pick any directory on this computer. Harbor does not initialize Git.</p>
        </div>
        <button
          type="button"
          data-testid="open-folder-button"
          className="mt-6 w-fit rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-ink disabled:opacity-60"
          disabled={opening || !desktopAvailable()}
          onClick={() => void openFolder()}
        >
          {opening ? "Opening…" : "Open folder"}
        </button>
        <p className="mt-2 text-xs text-faint">{shortcutLabel("mod+o")}</p>
        {error && (connection !== "connecting" || !desktopAvailable()) ? (
          <div className="mt-4">
            <Banner tone="warning">{error}</Banner>
          </div>
        ) : null}
        <h3 className="mt-8 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Recent projects</h3>
        <div data-testid="recent-list" className="mt-3 min-h-0 flex-1 overflow-auto">
          {loading ? (
            <p className="text-sm text-muted">Loading recent folders…</p>
          ) : projects.length === 0 ? (
            <p className="text-sm text-muted">No folders yet. Open one to pin it here.</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {projects.map((project) => (
                <li key={project.id} className="flex items-center gap-3 py-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left disabled:opacity-50"
                    disabled={!project.available}
                    onClick={() => void reopen(project)}
                  >
                    <span className="block truncate font-medium">{project.name}</span>
                    <span className="block truncate font-mono text-xs text-faint">{project.rootPath}</span>
                    <span className="text-xs text-muted">
                      {project.available ? formatOpened(project.lastOpenedAt) : "Folder missing"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="text-xs text-muted hover:text-danger"
                    onClick={() => void deleteProject(project.id).catch((reason: unknown) => {
                      setError(reason instanceof Error ? reason.message : "Could not remove that project.");
                    })}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
