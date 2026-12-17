import { clipboard, dialog, shell, type BrowserWindow } from "electron";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FSWatcher } from "chokidar";
import type { DirectoryListing, FsEvent, ProjectSession } from "@harbor/contracts";
import { listDirectory } from "./directory-listing";
import { watchProject } from "./watcher";
import { resolveContained } from "../shared/contained-path";
import { PathRejected } from "../shared/path-policy";

interface OpenRoot {
  rootPath: string;
  name: string;
  watcher: FSWatcher;
}

export class ProjectHost {
  private readonly roots = new Map<string, OpenRoot>();

  constructor(private readonly emitFs: (event: FsEvent) => void) {}

  async openFromDialog(window: BrowserWindow | null, e2eRoot: string | null): Promise<ProjectSession | null> {
    if (e2eRoot) {
      return this.adopt(e2eRoot);
    }
    const options = {
      title: "Open folder",
      properties: ["openDirectory"] as Array<"openDirectory">,
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }
    return this.adopt(result.filePaths[0]);
  }

  async reopen(rootPath: string): Promise<ProjectSession> {
    return this.adopt(rootPath);
  }

  async list(rootId: string, relativePath: string): Promise<DirectoryListing> {
    return listDirectory(this.require(rootId).rootPath, relativePath);
  }

  rootPath(rootId: string): string {
    return this.require(rootId).rootPath;
  }

  async showInFolder(rootId: string, relativePath: string): Promise<void> {
    shell.showItemInFolder(await this.resolve(rootId, relativePath));
  }

  async copyPath(rootId: string, relativePath: string, which: "absolute" | "relative"): Promise<void> {
    const root = this.require(rootId);
    const absolute = await this.resolve(rootId, relativePath);
    const value = which === "absolute" ? absolute : path.relative(root.rootPath, absolute).split(path.sep).join("/");
    clipboard.writeText(value);
  }

  async close(rootId: string): Promise<void> {
    const root = this.roots.get(rootId);
    if (!root) {
      return;
    }
    await root.watcher.close();
    this.roots.delete(rootId);
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.roots.keys()].map((rootId) => this.close(rootId)));
  }

  private async adopt(input: string): Promise<ProjectSession> {
    let rootPath: string;
    try {
      rootPath = await realpath(input);
      const info = await stat(rootPath);
      if (!info.isDirectory()) {
        throw new PathRejected("Choose a folder.");
      }
    } catch (error) {
      if (error instanceof PathRejected) {
        throw error;
      }
      throw new PathRejected("That folder could not be opened.");
    }
    const existing = [...this.roots.entries()].find(([, root]) => root.rootPath === rootPath);
    if (existing) {
      return { rootId: existing[0], rootPath, name: existing[1].name };
    }
    const rootId = randomUUID();
    const watcher = watchProject(rootPath, rootId, this.emitFs);
    const name = path.basename(rootPath) || rootPath;
    this.roots.set(rootId, { rootPath, name, watcher });
    return { rootId, rootPath, name };
  }

  private require(rootId: string): OpenRoot {
    const root = this.roots.get(rootId);
    if (!root) {
      throw new PathRejected("Open the folder again before browsing it.");
    }
    return root;
  }

  private resolve(rootId: string, relativePath: string): Promise<string> {
    return resolveContained(this.require(rootId).rootPath, relativePath);
  }
}
