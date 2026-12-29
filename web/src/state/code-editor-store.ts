import type { FileDiff, FileEncoding, FileEol } from '@sink/shared';
import { parseMergeConflicts } from '../lib/code-editor-utils';
import { api, ApiError } from './api';
import { registerModuleHooks, type ModuleTurnOffBlocker } from './module-runtime';
import {
  filesMovedTopic,
  gitChangedTopic,
  makeFileKey,
  openFileChangedTopic,
  setUnsavedFileKeys,
  type FilesMovedEvent,
} from './workspace-events';
import { reportError, reportTo } from '../lib/report-error';

export type EditorTabDiskState = 'clean' | 'changed_clean' | 'changed_dirty' | 'deleted';

export interface OpenEditorTab {
  /** Unique key per tab (`projectId:path` or `projectId:path@ref` for read-only history). */
  id: string;
  projectId: string;
  path: string;
  readOnly?: boolean;
  readOnlyLabel?: string;
  loading: boolean;
  error?: string;
  binary: boolean;
  tooLarge: boolean;
  sizeBytes: number;
  maxBytes: number;
  content: string;
  savedContent: string;
  encoding: FileEncoding;
  eol: FileEol;
  mtimeMs: number;
  diskState: EditorTabDiskState;
  /** The date of the version on disk that `diskState` tells about. */
  diskMtimeMs?: number;
  /** Why Auto save could not save it. Gone once it is saved. */
  saveError?: string;
  diff?: FileDiff | null;
  highlightDiff?: boolean;
  jumpLine?: number;
  jumpNonce?: number;
  /** Asked to take the keyboard: the view that shows the file does it once and clears this. */
  wantsFocus?: boolean;
}

export interface EditorHistoryEntry {
  projectId: string;
  path: string;
  /** Without one, the file shows where it was left. */
  line?: number;
}

export interface ProjectEditorWorkspace {
  tabs: OpenEditorTab[];
  activeTabId: string | null;
  splitTabId: string | null;
  splitDirection: 'right' | 'down';
  history: EditorHistoryEntry[];
  historyIndex: number;
}

type Listener = () => void;
type SaveResult = { ok: boolean; conflict?: boolean; error?: string };

/** Auto save: this long after typing stops, and this long after a save that failed. */
const AUTO_SAVE_MS = 1200;
const AUTO_SAVE_AGAIN_MS = 5000;

const isUnsaved = (tab: OpenEditorTab) => !tab.readOnly && tab.content !== tab.savedContent;

class CodeEditorStore {
  private readonly workspaces = new Map<string, ProjectEditorWorkspace>();
  private readonly listeners = new Set<Listener>();
  private version = 0;
  private reloadChangedFilesSetting = true;
  private autoSaveOn = false;
  /** One timer for each file: typing in a second file never takes the first one's away. */
  private readonly autoSaves = new Map<OpenEditorTab, ReturnType<typeof setTimeout>>();
  /** How often each file was read: only the newest answer counts. */
  private readonly reads = new WeakMap<OpenEditorTab, number>();
  private readonly saving = new Map<OpenEditorTab, Promise<SaveResult>>();

  constructor() {
    // Keep open tabs open when renamed or moved in File Explorer (FILE-EXPLORER.md line 41)
    filesMovedTopic.subscribe(({ projectId, moves }) => this.followMoves(projectId, moves));

    // Changed lines are changed compared with the last commit, so a commit changes them without touching the file.
    gitChangedTopic.subscribe(({ projectId }) => this.refreshDiffs(projectId));

    // React to external disk changes for open files (CODE-EDITOR.md lines 34-38)
    openFileChangedTopic.subscribe((ev) => {
      const tab = this.workspaces
        .get(ev.projectId)
        ?.tabs.find((t) => !t.readOnly && t.path === ev.path);
      if (tab) this.onDisk(tab, ev.exists ? (ev.mtimeMs ?? NaN) : null);
    });

    // Register Turn Off Module lifecycle hooks for Code Editor (MODULES.md lines 36-38)
    registerModuleHooks('code-editor', {
      getBlockers: (): ModuleTurnOffBlocker[] => {
        const blockers: ModuleTurnOffBlocker[] = [];
        for (const ws of this.workspaces.values()) {
          for (const tab of ws.tabs) {
            if (isUnsaved(tab)) {
              const slash = tab.path.lastIndexOf('/');
              blockers.push({
                moduleId: 'code-editor',
                kind: 'unsaved_file',
                label: slash >= 0 ? tab.path.slice(slash + 1) : tab.path,
                detail: slash > 0 ? tab.path.slice(0, slash) : undefined,
              });
            }
          }
        }
        return blockers;
      },
      saveAll: async () => this.saveAllAcrossAllProjects(),
      onTurnOff: () => {
        this.clearAll();
      },
    });
  }

  /** A renamed or moved file stays the same open file: the one on the screen, in the split and in Back and Forward. */
  private followMoves(projectId: string, moves: FilesMovedEvent['moves']): void {
    const ws = this.workspaces.get(projectId);
    if (!ws) return;
    const moved = (path: string): string => {
      for (const m of moves) {
        if (path === m.from) return m.to;
        if (path.startsWith(`${m.from}/`)) return `${m.to}${path.slice(m.from.length)}`;
      }
      return path;
    };
    let changed = false;
    for (const tab of ws.tabs) {
      const path = moved(tab.path);
      if (tab.readOnly || path === tab.path) continue;
      const id = makeFileKey(projectId, path);
      if (ws.activeTabId === tab.id) ws.activeTabId = id;
      if (ws.splitTabId === tab.id) ws.splitTabId = id;
      tab.path = path;
      tab.id = id;
      changed = true;
    }
    ws.history = ws.history.map((entry) => ({ ...entry, path: moved(entry.path) }));
    if (changed) this.emit();
  }

  /** What is on disk for an open file now: its date, or null when it is gone. */
  private onDisk(tab: OpenEditorTab, mtimeMs: number | null): void {
    if (tab.loading) return;
    if (mtimeMs === null) {
      // Deleted or renamed outside Sink: keep content as unsaved and warn
      if (tab.diskState === 'deleted') return;
      tab.diskState = 'deleted';
      tab.savedContent = '\0__deleted_sentinel__';
      this.emit();
      return;
    }
    // Ignore self-writes whose mtime already matches
    if (tab.diskState !== 'deleted' && Math.abs(mtimeMs - tab.mtimeMs) <= 5) return;
    if (!isUnsaved(tab) && this.reloadChangedFilesSetting) {
      void this.reloadTabFromDisk(tab.projectId, tab.id);
      return;
    }
    tab.diskMtimeMs = mtimeMs;
    tab.diskState = isUnsaved(tab) ? 'changed_dirty' : 'changed_clean';
    this.emit();
  }

  /** Looks at every open file of a project: nobody said what changed while they weren't watched, on disk or in Git. */
  async lookAtDisk(projectId: string): Promise<void> {
    for (const tab of [...(this.workspaces.get(projectId)?.tabs ?? [])]) {
      if (tab.readOnly || tab.loading || !this.isOpen(tab)) continue;
      const { path } = tab;
      let mtimeMs: number | null;
      try {
        ({ mtimeMs } = await api.readFsFile(projectId, path));
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) continue; // Can't be said now.
        mtimeMs = null;
      }
      // A save under way brings the new date itself.
      await this.saving.get(tab);
      if (this.isOpen(tab) && tab.path === path) this.onDisk(tab, mtimeMs);
    }
    this.refreshDiffs(projectId);
  }

  /** Names the open files that wait for a choice because they changed on disk; undefined when none does. */
  changedOnDisk(projectId: string): string | undefined {
    const names = (this.workspaces.get(projectId)?.tabs ?? [])
      .filter((tab) => tab.diskState === 'changed_dirty')
      .map((tab) => tab.path);
    if (!names.length) return undefined;
    return `Changed on disk meanwhile: ${names.join(', ')}. Open each one and choose what to keep.`;
  }

  setReloadChangedFilesSetting(val: boolean): void {
    this.reloadChangedFilesSetting = val;
  }

  /** The Auto save setting. Works for every open file, also while its Panel or project isn't on the screen. */
  setAutoSave(on: boolean): void {
    if (this.autoSaveOn === on) return;
    this.autoSaveOn = on;
    for (const timer of this.autoSaves.values()) clearTimeout(timer);
    this.autoSaves.clear();
    for (const ws of this.workspaces.values())
      for (const tab of ws.tabs) {
        tab.saveError = undefined;
        if (isUnsaved(tab)) this.autoSaveSoon(tab, AUTO_SAVE_MS);
      }
    this.emit();
  }

  private autoSaveSoon(tab: OpenEditorTab, ms: number): void {
    clearTimeout(this.autoSaves.get(tab));
    this.autoSaves.delete(tab);
    if (!this.autoSaveOn) return;
    this.autoSaves.set(
      tab,
      setTimeout(() => {
        this.autoSaves.delete(tab);
        void this.autoSaveNow(tab);
      }, ms),
    );
  }

  /** A failed Auto save shows why and is tried again. A file that changed on disk is left to the person. */
  private async autoSaveNow(tab: OpenEditorTab): Promise<void> {
    const res = await this.saveTab(tab.projectId, tab.id, { autoSave: true });
    if (res.ok || res.conflict || !this.autoSaveOn || !this.isOpen(tab)) return;
    if (!tab.saveError) reportError(`Could not save ${tab.path}`, res.error);
    tab.saveError = res.error ?? 'Save failed';
    this.emit();
    if (!this.autoSaves.has(tab)) this.autoSaveSoon(tab, AUTO_SAVE_AGAIN_MS);
  }

  private isOpen(tab: OpenEditorTab): boolean {
    return Boolean(this.workspaces.get(tab.projectId)?.tabs.includes(tab));
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): number => this.version;

  private emit(): void {
    this.version += 1;
    // Sync unsaved keys for Code Editor & File Explorer signs
    const unsaved = new Set<string>();
    for (const ws of this.workspaces.values()) {
      for (const tab of ws.tabs) {
        if (isUnsaved(tab)) {
          unsaved.add(makeFileKey(tab.projectId, tab.path));
        }
      }
    }
    setUnsavedFileKeys(unsaved);
    for (const fn of this.listeners) fn();
  }

  getWorkspace(projectId: string): ProjectEditorWorkspace {
    let ws = this.workspaces.get(projectId);
    if (!ws) {
      ws = {
        tabs: [],
        activeTabId: null,
        splitTabId: null,
        splitDirection: 'right',
        history: [],
        historyIndex: -1,
      };
      this.workspaces.set(projectId, ws);
    }
    return ws;
  }

  getOpenPaths(projectId: string): string[] {
    const ws = this.workspaces.get(projectId);
    if (!ws) return [];
    return ws.tabs.filter((t) => !t.readOnly).map((t) => t.path);
  }

  async openFile(
    projectId: string,
    relPath: string,
    opts: {
      line?: number;
      focus?: boolean;
      highlightDiff?: boolean;
      readOnlyContent?: { content: string; label: string; diff?: FileDiff | null };
    } = {},
  ): Promise<void> {
    const ws = this.getWorkspace(projectId);
    const id = opts.readOnlyContent
      ? `${makeFileKey(projectId, relPath)}@${opts.readOnlyContent.label}`
      : makeFileKey(projectId, relPath);

    let tab = ws.tabs.find((t) => t.id === id);
    if (tab) {
      ws.activeTabId = tab.id;
      if (opts.focus) tab.wantsFocus = true;
      if (opts.line) {
        tab.jumpLine = opts.line;
        tab.jumpNonce = (tab.jumpNonce ?? 0) + 1;
      }
      if (opts.highlightDiff && !tab.diff && !tab.readOnly) {
        tab.highlightDiff = true;
        void this.refreshTabDiff(projectId, tab.id);
      }
      this.pushHistory(ws, { projectId, path: relPath, line: opts.line });
      this.emit();
      return;
    }

    if (opts.readOnlyContent) {
      tab = {
        id,
        projectId,
        path: relPath,
        readOnly: true,
        readOnlyLabel: opts.readOnlyContent.label,
        loading: false,
        binary: false,
        tooLarge: false,
        sizeBytes: opts.readOnlyContent.content.length,
        maxBytes: 5 * 1024 * 1024,
        content: opts.readOnlyContent.content,
        savedContent: opts.readOnlyContent.content,
        encoding: 'UTF-8',
        eol: 'LF',
        mtimeMs: 0,
        diskState: 'clean',
        diff: opts.readOnlyContent.diff ?? null,
        highlightDiff: Boolean(opts.readOnlyContent.diff),
        jumpLine: opts.line,
        jumpNonce: opts.line ? 1 : 0,
      };
      ws.tabs.push(tab);
      ws.activeTabId = tab.id;
      this.pushHistory(ws, { projectId, path: relPath, line: opts.line });
      this.emit();
      return;
    }

    tab = {
      id,
      projectId,
      path: relPath,
      loading: true,
      binary: false,
      tooLarge: false,
      sizeBytes: 0,
      maxBytes: 5 * 1024 * 1024,
      content: '',
      savedContent: '',
      encoding: 'UTF-8',
      eol: 'LF',
      mtimeMs: 0,
      diskState: 'clean',
      highlightDiff: Boolean(opts.highlightDiff),
      wantsFocus: opts.focus,
      jumpLine: opts.line,
      jumpNonce: opts.line ? 1 : 0,
    };
    ws.tabs.push(tab);
    ws.activeTabId = tab.id;
    this.pushHistory(ws, { projectId, path: relPath, line: opts.line });
    this.emit();

    await this.reloadTabFromDisk(projectId, id, { includeDiff: Boolean(opts.highlightDiff) });
  }

  /**
   * Reads an open file from disk again. What was typed or saved while the answer was on its way is newer than the
   * answer, and stays.
   */
  async reloadTabFromDisk(
    projectId: string,
    tabId: string,
    opts: { includeDiff?: boolean } = {},
  ): Promise<void> {
    const ws = this.workspaces.get(projectId);
    const tab = ws?.tabs.find((t) => t.id === tabId);
    if (!tab || tab.readOnly) return;

    const read = (this.reads.get(tab) ?? 0) + 1;
    this.reads.set(tab, read);
    const { content: before } = tab;
    const { mtimeMs: dateBefore } = tab;
    try {
      const res = await api.readFsFile(projectId, tab.path, {
        diff: opts.includeDiff ?? tab.highlightDiff,
      });
      await this.saving.get(tab);
      if (this.reads.get(tab) !== read) return; // A newer look is on its way.
      const text = res.content ?? '';
      if (tab.mtimeMs !== dateBefore) {
        // Saved meanwhile: only another date than that save's says something new.
        this.onDisk(tab, res.mtimeMs);
        return;
      }
      if (tab.content !== before && tab.content !== text) {
        tab.diskMtimeMs = res.mtimeMs;
        tab.diskState = 'changed_dirty';
        this.emit();
        return;
      }
      tab.loading = false;
      tab.error = undefined;
      tab.binary = res.binary;
      tab.tooLarge = res.tooLarge;
      tab.sizeBytes = res.sizeBytes;
      tab.maxBytes = res.maxBytes;
      tab.encoding = res.encoding;
      tab.eol = res.eol;
      tab.mtimeMs = res.mtimeMs;
      tab.content = text;
      tab.savedContent = text;
      tab.diskState = 'clean';
      tab.saveError = undefined;
      tab.diff = res.diff ?? null;
      this.emit();
    } catch (err) {
      if (this.reads.get(tab) !== read) return;
      tab.loading = false;
      tab.error = err instanceof Error ? err.message : 'Could not open file';
      this.emit();
    }
  }

  /** The marks of changed lines, in every file that shows them. */
  private refreshDiffs(projectId: string): void {
    for (const tab of this.workspaces.get(projectId)?.tabs ?? []) {
      if (tab.highlightDiff && !tab.readOnly && !tab.loading)
        void this.refreshTabDiff(projectId, tab.id);
    }
  }

  private async refreshTabDiff(projectId: string, tabId: string): Promise<void> {
    const ws = this.workspaces.get(projectId);
    const tab = ws?.tabs.find((t) => t.id === tabId);
    if (!tab || tab.readOnly) return;
    try {
      const res = await api.readFsFile(projectId, tab.path, { diff: true });
      tab.diff = res.diff ?? null;
      this.emit();
    } catch {
      // ignore
    }
  }

  updateTabContent(projectId: string, tabId: string, content: string): void {
    const ws = this.workspaces.get(projectId);
    const tab = ws?.tabs.find((t) => t.id === tabId);
    if (!tab || tab.readOnly) return;
    if (tab.content === content) return;
    tab.content = content;
    this.emit();
    this.autoSaveSoon(tab, AUTO_SAVE_MS);
  }

  /** The person chose their text over the version on disk they were told about, and over no later one. */
  keepLocalChanges(projectId: string, tabId: string): void {
    const ws = this.workspaces.get(projectId);
    const tab = ws?.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.diskMtimeMs !== undefined) tab.mtimeMs = tab.diskMtimeMs;
    tab.diskState = 'clean';
    this.emit();
    this.autoSaveSoon(tab, AUTO_SAVE_MS);
  }

  /** Saves a file. One that changed on disk since it was read is never saved over: the person chooses first. */
  async saveTab(
    projectId: string,
    tabId: string,
    opts: { autoSave?: boolean } = {},
  ): Promise<SaveResult> {
    const tab = this.workspaces.get(projectId)?.tabs.find((t) => t.id === tabId);
    if (!tab) return { ok: true };
    // One save of a file at a time: a second one must know what the first one wrote.
    const save = (this.saving.get(tab) ?? Promise.resolve()).then(() => this.writeTab(tab, opts));
    this.saving.set(tab, save);
    const res = await save;
    if (this.saving.get(tab) === save) this.saving.delete(tab);
    return res;
  }

  private async writeTab(tab: OpenEditorTab, opts: { autoSave?: boolean }): Promise<SaveResult> {
    const { projectId } = tab;
    if (!this.isOpen(tab) || tab.readOnly || tab.binary || tab.tooLarge) return { ok: true };
    if (tab.content === tab.savedContent && tab.diskState !== 'deleted') return { ok: true };
    if (tab.diskState === 'changed_dirty') return { ok: false, conflict: true };
    // Gone from disk: there is nothing to save over, and only the person's own Save makes it anew.
    const gone = tab.diskState === 'deleted';
    if (opts.autoSave && gone) return { ok: false, conflict: true };
    const content = tab.content;

    try {
      const res = await api.writeFsFile(projectId, {
        path: tab.path,
        content,
        encoding: tab.encoding,
        eol: tab.eol,
        expectedMtimeMs: gone ? undefined : tab.mtimeMs,
      });
      if (res.conflict && res.mtimeMs === 0) {
        this.onDisk(tab, null);
        return { ok: false, conflict: true };
      }
      if (res.conflict) {
        tab.diskState = 'changed_dirty';
        tab.diskMtimeMs = res.mtimeMs;
        tab.saveError = undefined;
        this.emit();
        return { ok: false, conflict: true };
      }
      const hadConflictsBeforeSave = parseMergeConflicts(tab.savedContent).length > 0;
      const hasConflictsAfterSave = parseMergeConflicts(content).length > 0;

      tab.savedContent = content;
      tab.mtimeMs = res.mtimeMs;
      tab.diskState = 'clean';
      tab.saveError = undefined;
      this.emit();

      // GIT.md line 112: when every conflict in a conflicted file is resolved, stage it
      if (hadConflictsBeforeSave && !hasConflictsAfterSave) {
        void api
          .stageGitFiles(projectId, { resolved: tab.path })
          .catch(reportTo('Saved, but Git could not mark the file as resolved'));
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Save failed' };
    }
  }

  async saveAllInProject(projectId: string): Promise<boolean> {
    const ws = this.workspaces.get(projectId);
    if (!ws) return true;
    let allOk = true;
    for (const tab of ws.tabs) {
      if (isUnsaved(tab)) {
        const res = await this.saveTab(projectId, tab.id);
        if (!res.ok) allOk = false;
      }
    }
    return allOk;
  }

  async saveAllAcrossAllProjects(): Promise<boolean> {
    let allOk = true;
    for (const projectId of this.workspaces.keys()) {
      const ok = await this.saveAllInProject(projectId);
      if (!ok) allOk = false;
    }
    return allOk;
  }

  setActiveTab(projectId: string, tabId: string): void {
    const ws = this.getWorkspace(projectId);
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    ws.activeTabId = tabId;
    this.pushHistory(ws, { projectId, path: tab.path });
    this.emit();
  }

  reorderTabs(projectId: string, fromId: string, toId: string): void {
    const ws = this.workspaces.get(projectId);
    if (!ws || fromId === toId) return;
    const fromIdx = ws.tabs.findIndex((t) => t.id === fromId);
    const toIdx = ws.tabs.findIndex((t) => t.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = ws.tabs.splice(fromIdx, 1);
    ws.tabs.splice(toIdx, 0, moved);
    this.emit();
  }

  closeTabForce(projectId: string, tabId: string): void {
    const ws = this.workspaces.get(projectId);
    if (!ws) return;
    const idx = ws.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    ws.tabs.splice(idx, 1);
    if (ws.activeTabId === tabId) {
      ws.activeTabId = ws.tabs[Math.min(idx, ws.tabs.length - 1)]?.id ?? null;
    }
    if (ws.splitTabId === tabId) {
      ws.splitTabId = null;
    }
    this.emit();
  }

  setSplit(projectId: string, direction: 'right' | 'down' | null, secondTabId?: string): void {
    const ws = this.getWorkspace(projectId);
    if (direction === null) {
      ws.splitTabId = null;
      this.emit();
      return;
    }
    ws.splitDirection = direction;
    if (secondTabId && ws.tabs.some((t) => t.id === secondTabId)) {
      ws.splitTabId = secondTabId;
    } else {
      const other =
        ws.tabs.find((t) => t.id !== ws.activeTabId) ??
        ws.tabs.find((t) => t.id === ws.activeTabId);
      ws.splitTabId = other?.id ?? null;
    }
    this.emit();
  }

  private pushHistory(ws: ProjectEditorWorkspace, entry: EditorHistoryEntry): void {
    const current = ws.history[ws.historyIndex];
    if (current && current.path === entry.path && current.line === entry.line) return;
    ws.history = ws.history.slice(0, ws.historyIndex + 1);
    ws.history.push(entry);
    if (ws.history.length > 100) ws.history.shift();
    ws.historyIndex = ws.history.length - 1;
  }

  goHistory(projectId: string, delta: -1 | 1): void {
    const ws = this.workspaces.get(projectId);
    if (!ws) return;
    const nextIdx = ws.historyIndex + delta;
    if (nextIdx < 0 || nextIdx >= ws.history.length) return;
    ws.historyIndex = nextIdx;
    const entry = ws.history[nextIdx];
    const tab = ws.tabs.find((t) => t.path === entry.path && !t.readOnly);
    if (tab) {
      ws.activeTabId = tab.id;
      if (entry.line) {
        tab.jumpLine = entry.line;
        tab.jumpNonce = (tab.jumpNonce ?? 0) + 1;
      }
      this.emit();
    } else {
      void this.openFile(projectId, entry.path, { line: entry.line });
    }
  }

  clearAll(): void {
    for (const timer of this.autoSaves.values()) clearTimeout(timer);
    this.autoSaves.clear();
    this.workspaces.clear();
    this.emit();
  }
}

export const codeEditorStore = new CodeEditorStore();
