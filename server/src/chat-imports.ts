// Chats on their way in: files someone uploads from their own computer to import (PROJECTS-SESSIONS.md, "Sessions").
// They wait in Sink's own data folder until all files of the import are here, because a chat can be several files
// (its subagents, its large tool outputs) and must reach the harness whole. Which files belong to a chat, and whether
// they are one, is for the harness code to say.
import fs from 'node:fs';
import path from 'node:path';
import { isTransferId } from '@sink/shared';
import type { ChatImportFile } from './connectors/types.js';
import { validateSingleName } from './file-explorer.js';
import { StoreError } from './store-error.js';
import { WORKSPACE_HISTORY_MAX_BYTES } from './workspace/client.js';

/** An import nobody finished is kept this long, like an unfinished upload. */
const KEEP_MS = 24 * 60 * 60 * 1000;

export class ChatImports {
  /** Imports being taken in now: the same one asked for twice must not be read and removed at the same time. */
  private readonly busy = new Set<string>();

  constructor(private readonly directory: string) {}

  /** Throws when a file can't be part of an import. */
  check(importId: string, relativePath: string, size: number): void {
    this.target(importId, relativePath);
    if (this.busy.has(importId)) throw new StoreError('This import is already running', 409);
    if (size > WORKSPACE_HISTORY_MAX_BYTES)
      throw new StoreError(
        `This chat is bigger than Sink can show (${WORKSPACE_HISTORY_MAX_BYTES / 1024 / 1024} MB)`,
        413,
      );
  }

  /** Takes over an uploaded file. A file sent again replaces the one before. */
  async take(importId: string, relativePath: string, tempPath: string): Promise<void> {
    const target = this.target(importId, relativePath);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.rename(tempPath, target);
  }

  /** Hands the import's files to `run`, and forgets them when it ends well. After a failure it can be tried again. */
  async use<T>(importId: string, run: (files: ChatImportFile[]) => Promise<T>): Promise<T> {
    const root = this.root(importId);
    if (this.busy.has(importId)) throw new StoreError('This import is already running', 409);
    this.busy.add(importId);
    try {
      const files = await this.files(root);
      if (files.length === 0) throw new StoreError('No chats were uploaded for this import', 400);
      const result = await run(files);
      await fs.promises.rm(root, { recursive: true, force: true });
      return result;
    } finally {
      this.busy.delete(importId);
    }
  }

  async cleanUp(): Promise<void> {
    const names = await fs.promises.readdir(this.directory).catch(() => [] as string[]);
    for (const name of names) {
      if (this.busy.has(name)) continue;
      const root = path.join(this.directory, name);
      const st = await fs.promises.stat(root).catch(() => null);
      if (st && Date.now() - st.mtimeMs > KEEP_MS)
        await fs.promises.rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private root(importId: string): string {
    if (!isTransferId(importId)) throw new StoreError('Invalid import', 400);
    return path.join(this.directory, importId);
  }

  private target(importId: string, relativePath: string): string {
    const parts = relativePath.split('/');
    for (const part of parts) validateSingleName(part);
    return path.join(this.root(importId), ...parts);
  }

  private async files(root: string): Promise<ChatImportFile[]> {
    const entries = await fs.promises
      .readdir(root, { recursive: true, withFileTypes: true })
      .catch(() => []);
    const out: ChatImportFile[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(entry.parentPath, entry.name);
      out.push({
        relativePath: path.relative(root, full).split(path.sep).join('/'),
        open: () => fs.createReadStream(full),
      });
    }
    return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }
}
