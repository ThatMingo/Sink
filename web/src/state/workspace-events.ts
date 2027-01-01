// ============================================================================
// Sink Web — Lightweight Cross-Panel Workspace Event Bus
// ============================================================================
// Connects File Explorer, Code Editor, Preview, Changed Files, Git, and Composer
// without coupling Modules to each other (MODULES.md: "A Module never needs
// another Module to be On").

import type {
  Attachment,
  FileDiff,
  RunExecutionInfo,
  TerminalReplayStep,
  TerminalShellInfo,
  TestExecutionInfo,
} from '@sink/shared';

export interface OpenFileRequest {
  projectId: string;
  path: string;
  line?: number;
  /** Puts the cursor into the file, so that typing goes there. */
  focus?: boolean;
  column?: number;
  highlightDiff?: boolean;
  target?: 'auto' | 'code-editor' | 'preview';
  readOnlyContent?: {
    content: string;
    label: string;
    diff?: FileDiff | null;
  };
}

export interface RevealFileRequest {
  projectId: string;
  path: string;
}

export interface FilesMovedEvent {
  projectId: string;
  moves: Array<{ from: string; to: string }>;
}

export interface FsChangedEvent {
  projectId: string;
  paths: string[];
}

export interface OpenFileChangedEvent {
  projectId: string;
  path: string;
  exists: boolean;
  mtimeMs?: number;
}

export interface AskAgentSnippetEvent {
  text: string;
}

export interface PreviewTargetRequest {
  projectId?: string;
  path?: string;
  url?: string;
}

type Listener<T> = (payload: T) => void;

class Topic<T> {
  private readonly listeners = new Set<Listener<T>>();

  subscribe(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  emit(payload: T): void {
    for (const fn of this.listeners) {
      fn(payload);
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}

export const fsChangedTopic = new Topic<FsChangedEvent>();
export const openFileChangedTopic = new Topic<OpenFileChangedEvent>();
export const openFileTopic = new Topic<OpenFileRequest>();
/** Quick open, asked for by its shortcut or the Code Editor's own buttons. */
export const quickOpenTopic = new Topic<void>();
export const revealFileTopic = new Topic<RevealFileRequest>();
export const filesMovedTopic = new Topic<FilesMovedEvent>();
export const composerInsertRefTopic = new Topic<{ relativePath: string }>();
export const askAgentSnippetTopic = new Topic<AskAgentSnippetEvent>();
/**
 * **Edit** under a sent message: its words and files go into the message box of its chat. **Fork from here** under a
 * reply: an empty box for the first message of the new chat.
 */
export const editMessageTopic = new Topic<{
  sessionId: string;
  turnId: string;
  fork?: boolean;
  text: string;
  attachments: Attachment[];
}>();
export const openPreviewTopic = new Topic<PreviewTargetRequest>();
export const gitChangedTopic = new Topic<{ projectId: string }>();
export const terminalShellsTopic = new Topic<TerminalShellInfo[]>();
export const terminalOutputTopic = new Topic<{ shellId: string; data: string }>();
export const terminalReplayTopic = new Topic<{ shellId: string; steps: TerminalReplayStep[] }>();
export const terminalResizedTopic = new Topic<{ shellId: string; cols: number; rows: number }>();
export const terminalExitedTopic = new Topic<{
  shellId: string;
  state: 'exited' | 'closed_idle';
  exitCode?: number | null;
  idleClosedMinutes?: number;
}>();
export const runUpdatedTopic = new Topic<RunExecutionInfo[]>();
export const runOutputTopic = new Topic<{ runId: string; chunk: string }>();
export const testUpdatedTopic = new Topic<TestExecutionInfo>();
export const testOutputTopic = new Topic<{ projectId: string; runId: string; chunk: string }>();

/**
 * Queued open/reveal requests so clicking a file while Code Editor or File Explorer
 * is hidden (unmounted) still opens/reveals it as soon as the Panel mounts.
 */
let pendingOpenFileRequest: OpenFileRequest | null = null;
let pendingRevealFileRequest: RevealFileRequest | null = null;
let pendingOpenPreviewRequest: PreviewTargetRequest | null = null;

export function requestOpenPreview(req: PreviewTargetRequest): void {
  if (openPreviewTopic.listenerCount > 0) {
    openPreviewTopic.emit(req);
  } else {
    pendingOpenPreviewRequest = req;
  }
}

export function consumePendingOpenPreview(): PreviewTargetRequest | null {
  const next = pendingOpenPreviewRequest;
  pendingOpenPreviewRequest = null;
  return next;
}

export function requestOpenFile(req: OpenFileRequest): void {
  if (openFileTopic.listenerCount > 0) {
    openFileTopic.emit(req);
  } else {
    pendingOpenFileRequest = req;
  }
}

export function consumePendingOpenFile(): OpenFileRequest | null {
  const next = pendingOpenFileRequest;
  pendingOpenFileRequest = null;
  return next;
}

export function requestRevealFile(req: RevealFileRequest): void {
  if (revealFileTopic.listenerCount > 0) {
    revealFileTopic.emit(req);
  } else {
    pendingRevealFileRequest = req;
  }
}

export function consumePendingRevealFile(): RevealFileRequest | null {
  const next = pendingRevealFileRequest;
  pendingRevealFileRequest = null;
  return next;
}

// Shared reactive snapshots for panel signs (unsaved dot in Code Editor & File Explorer, Git count)
type VoidListener = () => void;

let unsavedFileKeys = new Set<string>(); // `${projectId}:${relPath}`
const unsavedListeners = new Set<VoidListener>();

export function makeFileKey(projectId: string, relPath: string): string {
  return `${projectId}:${relPath}`;
}

export function setUnsavedFileKeys(next: Set<string>): void {
  unsavedFileKeys = new Set(next);
  for (const fn of unsavedListeners) fn();
}

export function getUnsavedFileKeys(): ReadonlySet<string> {
  return unsavedFileKeys;
}

export function hasAnyUnsavedFiles(): boolean {
  return unsavedFileKeys.size > 0;
}

export function subscribeUnsavedFiles(fn: VoidListener): () => void {
  unsavedListeners.add(fn);
  return () => {
    unsavedListeners.delete(fn);
  };
}

let gitChangedCounts = new Map<string, number>(); // projectId -> changed file count
const gitCountListeners = new Set<VoidListener>();

export function setGitChangedCount(projectId: string, count: number): void {
  const prev = gitChangedCounts.get(projectId) ?? 0;
  if (prev === count) return;
  const next = new Map(gitChangedCounts);
  if (count <= 0) next.delete(projectId);
  else next.set(projectId, count);
  gitChangedCounts = next;
  for (const fn of gitCountListeners) fn();
}

export function getGitChangedCount(projectId: string | null | undefined): number {
  if (!projectId) return 0;
  return gitChangedCounts.get(projectId) ?? 0;
}

export function subscribeGitChangedCount(fn: VoidListener): () => void {
  gitCountListeners.add(fn);
  return () => {
    gitCountListeners.delete(fn);
  };
}
