import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Session, SessionDraft } from '@sink/shared';
import { isPlainObject, readDrafts, readJsonKeepingDamaged } from './data-files.js';
import { writeJsonAtomic } from './fs-utils.js';

/**
 * The chats and the draft of projects that were removed from Sink with their data kept, by the project's folder.
 *
 * A project's data moves between here and Sink's own lists, which are other files, so a move can be cut off half way.
 * The rule (reliability audit, finding 10): first write it where it goes, then change the list of projects, then take
 * it away from where it was. A move that is cut off leaves the data in two places, never in none, and `settle` puts
 * that right when Sink starts.
 */
export class KeptProjects {
  private readonly sessionsFile: string;
  private readonly draftsFile: string;
  private sessions: Record<string, Session[]>;
  private drafts: Record<string, SessionDraft>;

  constructor(dataDir: string, onDamaged: (message: string) => void) {
    this.sessionsFile = path.join(dataDir, 'archived-sessions.json');
    this.draftsFile = path.join(dataDir, 'drafts', 'archived-projects.json');
    this.sessions = readJsonKeepingDamaged<Record<string, Session[]>>(
      this.sessionsFile,
      {},
      isPlainObject,
      onDamaged,
    );
    this.drafts = readDrafts(this.draftsFile, onDamaged);
  }

  folders(): string[] {
    return [...new Set([...Object.keys(this.sessions), ...Object.keys(this.drafts)])].sort();
  }

  sessionsOf(folder: string): Session[] {
    const saved = this.sessions[folder];
    return Array.isArray(saved) ? saved : [];
  }

  draftOf(folder: string): SessionDraft | null {
    return this.drafts[folder] ?? null;
  }

  /** Everything here that can name an attachment. */
  everything(): unknown[] {
    return [this.sessions, this.drafts];
  }

  /** Adds a project's chats and draft to what is kept for its folder. Throws, with nothing kept, when it can't be saved. */
  keep(folder: string, sessions: Session[], draft: SessionDraft | null): () => void {
    const before = { sessions: this.sessions, drafts: this.drafts };
    const ids = new Set(sessions.map((s) => s.id));
    const earlier = this.sessionsOf(folder).filter((s) => !ids.has(s.id));
    const undo = () => {
      this.sessions = before.sessions;
      this.drafts = before.drafts;
      try {
        this.save();
      } catch {
        // What is on the disk is then also in Sink's own lists: `settle` sees to it at the next start.
      }
    };
    if (sessions.length > 0)
      this.sessions = { ...this.sessions, [folder]: [...earlier, ...sessions] };
    if (draft) this.drafts = { ...this.drafts, [folder]: draft };
    try {
      if (this.sessions !== before.sessions) writeJsonAtomic(this.sessionsFile, this.sessions);
      if (this.drafts !== before.drafts) writeJsonAtomic(this.draftsFile, this.drafts);
    } catch (err) {
      undo();
      throw err;
    }
    return undo;
  }

  /** Forgets what is kept for a folder. Not saved yet: that is `save`. */
  forget(folder: string): void {
    const { [folder]: _sessions, ...sessions } = this.sessions;
    const { [folder]: _draft, ...drafts } = this.drafts;
    this.sessions = sessions;
    this.drafts = drafts;
  }

  save(): void {
    writeJsonAtomic(this.sessionsFile, this.sessions);
    writeJsonAtomic(this.draftsFile, this.drafts);
  }

  /**
   * Finishes a move that was cut off. A chat that is here and in Sink's own list belongs where its project is: in
   * Sink's list when the project is in Sink, here when it is not. Goes by the chats' own ids and never touches a chat
   * that is in one place only. True: something changed, so all of it has to be saved.
   */
  settle(
    projects: Array<{ id: string; path: string }>,
    chats: Map<string, Session>,
    blankDrafts: Record<string, SessionDraft>,
  ): boolean {
    const inSink = new Set(projects.map((p) => p.id));
    let changed = false;
    for (const folder of Object.keys(this.sessions)) {
      const kept = this.sessionsOf(folder);
      const stay = kept.filter((s) => {
        const chat = chats.get(s?.id);
        if (!chat) return true;
        changed = true;
        if (inSink.has(chat.projectId)) return false;
        chats.delete(s.id);
        return true;
      });
      if (stay.length === kept.length) continue;
      const { [folder]: _all, ...others } = this.sessions;
      this.sessions = stay.length > 0 ? { ...others, [folder]: stay } : others;
    }
    const folderOf = new Map(projects.map((p) => [p.id, p.path]));
    for (const [projectId, draft] of Object.entries(blankDrafts)) {
      const same = (folder: string) => isDeepStrictEqual(this.drafts[folder], draft);
      const folder = folderOf.get(projectId);
      if (folder !== undefined && same(folder)) {
        const { [folder]: _draft, ...others } = this.drafts;
        this.drafts = others;
        changed = true;
      } else if (folder === undefined && Object.keys(this.drafts).some(same)) {
        delete blankDrafts[projectId];
        changed = true;
      }
    }
    return changed;
  }
}
