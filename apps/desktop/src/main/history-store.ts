import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SnapshotReason, SnapshotRecord } from "@harbor/contracts";

interface StoredSnapshot extends SnapshotRecord {
  file: string;
}

const MAX_PER_PATH = 30;

export class HistoryStore {
  constructor(private readonly dataDir: string) {}

  async record(root: string, relativePath: string, text: string, reason: SnapshotReason): Promise<SnapshotRecord> {
    const dir = this.directory(root);
    await mkdir(dir, { recursive: true });
    const id = randomUUID();
    const file = `${id}.txt`;
    await writeFile(path.join(dir, file), text, "utf8");
    const record: StoredSnapshot = {
      id,
      relativePath,
      savedAt: new Date().toISOString(),
      bytes: Buffer.byteLength(text),
      reason,
      file,
    };
    const all = await this.readAll(dir);
    all.push(record);
    const kept = trim(all);
    await this.writeAll(dir, kept);
    for (const stale of all) {
      if (!kept.some((item) => item.id === stale.id)) {
        await writeFile(path.join(dir, stale.file), "", "utf8").catch(() => undefined);
      }
    }
    return publicRecord(record);
  }

  async list(root: string, relativePath: string): Promise<SnapshotRecord[]> {
    const all = await this.readAll(this.directory(root));
    return all.filter((item) => item.relativePath === relativePath).map(publicRecord).reverse();
  }

  async read(root: string, snapshotId: string): Promise<{ record: SnapshotRecord; text: string }> {
    const all = await this.readAll(this.directory(root));
    const record = all.find((item) => item.id === snapshotId);
    if (!record) {
      throw new Error("That snapshot is gone.");
    }
    const text = await readFile(path.join(this.directory(root), record.file), "utf8");
    return { record: publicRecord(record), text };
  }

  private directory(root: string): string {
    const key = createHash("sha256").update(root).digest("hex").slice(0, 24);
    return path.join(this.dataDir, "history", key);
  }

  private async readAll(dir: string): Promise<StoredSnapshot[]> {
    try {
      const raw = await readFile(path.join(dir, "manifest.json"), "utf8");
      const parsed = JSON.parse(raw) as StoredSnapshot[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async writeAll(dir: string, records: StoredSnapshot[]): Promise<void> {
    const target = path.join(dir, "manifest.json");
    const temporary = `${target}.tmp`;
    await writeFile(temporary, JSON.stringify(records), "utf8");
    await rename(temporary, target);
  }
}

function trim(records: StoredSnapshot[]): StoredSnapshot[] {
  const counts = new Map<string, number>();
  const kept: StoredSnapshot[] = [];
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    const count = counts.get(record.relativePath) ?? 0;
    if (count >= MAX_PER_PATH) {
      continue;
    }
    counts.set(record.relativePath, count + 1);
    kept.push(record);
  }
  return kept.reverse();
}

function publicRecord(record: StoredSnapshot): SnapshotRecord {
  return {
    id: record.id,
    relativePath: record.relativePath,
    savedAt: record.savedAt,
    bytes: record.bytes,
    reason: record.reason,
  };
}
