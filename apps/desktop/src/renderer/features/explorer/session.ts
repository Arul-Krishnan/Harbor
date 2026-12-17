import type { ProjectSession } from "@harbor/contracts";
import { registerProject } from "../../api/client";
import { useEditorSettings } from "../../store/editor-settings-store";
import { useWorkspaceStore } from "../../store/workspace-store";

export async function enterProject(session: ProjectSession): Promise<void> {
  let persisted = false;
  let message: string | null = null;
  try {
    await registerProject(session.rootPath);
    persisted = true;
  } catch (error) {
    message = error instanceof Error ? error.message : "Recent projects could not be updated.";
  }
  const store = useWorkspaceStore.getState();
  store.attach(session, persisted);
  if (message) {
    store.setNotice({
      tone: "warning",
      message: `${message} The folder is open locally and will be saved when the service is back.`,
    });
  }
  await store.load("");
  await useEditorSettings.getState().hydrate();
}
