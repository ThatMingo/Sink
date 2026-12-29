import { collectDroppedItems, takeDropEntries } from '../lib/dropped-files';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  canRevealPanel,
  harnessColor,
  moduleTurnOnNote,
  panelOffNote,
  selectionZipNameFor,
  selectionZipTops,
  type FileTreeEntry,
  type Project,
  type Session,
  type SinkSettings,
  type Turn,
} from '@sink/shared';
import {
  FILE_ROW_GAP,
  FILE_ROW_HEIGHT,
  FILE_ROW_STRIDE,
  ancestorFoldersOf,
  buildFindTreeRows,
  computeVirtualWindow,
  flattenFileTree,
  parentDirOf,
  type FlatTreeRow,
} from '../lib/file-tree';
import {
  isPreviewDocument,
  isPreviewPrimaryDocument,
  resolveFileOpenTarget,
} from '../lib/preview-utils';
import { api } from '../state/api';
import { reportLoadError } from '../lib/report-error';
import { startDownload, startUpload } from '../state/transfers';
import { DownloadZipDialog } from './DownloadZipDialog';
import { useProjectChanges } from '../state/use-project-changes';
import { useSink } from '../state/store';
import {
  consumePendingRevealFile,
  filesMovedTopic,
  getUnsavedFileKeys,
  makeFileKey,
  requestOpenFile,
  requestOpenPreview,
  revealFileTopic,
  subscribeUnsavedFiles,
} from '../state/workspace-events';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  SinkTextField,
  SinkTreeRow,
  type SinkPopupEntry,
} from './primitives';
import { PANEL_PAD } from './panelPadding';

const OPEN_DIRS_KEY_PREFIX = 'sink:fe-open:';

function loadRememberedOpenDirs(projectId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${OPEN_DIRS_KEY_PREFIX}${projectId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((s): s is string => typeof s === 'string' && s.length > 0));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function saveRememberedOpenDirs(projectId: string, dirs: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(
      `${OPEN_DIRS_KEY_PREFIX}${projectId}`,
      JSON.stringify(Array.from(dirs)),
    );
  } catch {
    // ignore storage errors
  }
}

const GIT_LETTER_COLOR: Record<string, string> = {
  M: 'var(--git-modified)',
  A: 'var(--git-added)',
  U: 'var(--git-untracked)',
  D: 'var(--git-removed)',
  R: 'var(--git-modified)',
  C: 'var(--git-conflict)',
};

export interface FileExplorerPanelProps {
  project: Project | null;
  session: Session | null;
  turns: Turn[];
  settings: SinkSettings;
  onOpenProjectAction: () => void;
  onCopyText: (text: string, label: string) => void;
}

interface InlineCreateState {
  parentDir: string;
  kind: 'file' | 'folder';
  value: string;
  error?: string;
}

interface InlineRenameState {
  path: string;
  value: string;
  error?: string;
}

interface ClipboardState {
  mode: 'copy' | 'cut';
  projectId: string;
  paths: string[];
}

export function FileExplorerPanel({
  project,
  session,
  turns,
  settings,
  onOpenProjectAction,
  onCopyText,
}: FileExplorerPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();

  const projectId = project?.id ?? null;
  const showHidden = settings.modules.fileExplorer.showHiddenFiles;
  const gitModuleOn = settings.modules.enabled.git;
  const isShownInFull = edit.invariants.isPanelShownInFull('file-explorer');

  const unsavedKeys = useSyncExternalStore(
    subscribeUnsavedFiles,
    getUnsavedFileKeys,
    getUnsavedFileKeys,
  );

  // Lazy-loaded directory contents keyed by POSIX relPath ("" = project root)
  const [childrenByDir, setChildrenByDir] = useState<Map<string, FileTreeEntry[]>>(() => new Map());
  const [openDirs, setOpenDirs] = useState<Set<string>>(() =>
    projectId ? loadRememberedOpenDirs(projectId) : new Set(),
  );
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [lastClickedPath, setLastClickedPath] = useState<string | null>(null);
  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);

  // Find file
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResults, setFindResults] = useState<string[] | null>(null);
  const [findLoading, setFindLoading] = useState(false);

  // Inline create / rename
  const [inlineCreate, setInlineCreate] = useState<InlineCreateState | null>(null);
  const [inlineRename, setInlineRename] = useState<InlineRenameState | null>(null);

  // Clipboard & context menu & delete dialog
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    targetPath: string;
    isDirectory: boolean;
    /** Right-click on the empty part of the tree: the working folder itself. */
    isRoot?: boolean;
  } | null>(null);
  const [zipTarget, setZipTarget] = useState<{
    path: string;
    label: string;
    paths?: string[];
  } | null>(null);
  const [deleteConfirmPaths, setDeleteConfirmPaths] = useState<string[] | null>(null);

  // Drag & drop state
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const [externalDragCount, setExternalDragCount] = useState<number>(0);

  // Visible row marks (computed ONLY for rows on screen)
  const [gitLetters, setGitLetters] = useState<Record<string, string>>({});
  const [gitDirtyDirs, setGitDirtyDirs] = useState<Set<string>>(() => new Set());

  // Virtual scroll state
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);

  // Agent-changed files from active session (works while Git Module is Off!)
  const activeHarnessColor = useMemo(() => {
    if (!session) return 'var(--accent)';
    return harnessColor(session.harnessId, settings.harnesses);
  }, [session, settings.harnesses]);

  const { agentChangedFiles, agentChangedDirs } = useMemo(() => {
    const files = new Set<string>();
    const dirs = new Set<string>();
    for (const t of turns) {
      if (t.undone) continue;
      for (const f of t.filesChanged ?? []) {
        if (f.undone) continue;
        files.add(f.path);
        for (const anc of ancestorFoldersOf(f.path)) {
          dirs.add(anc);
        }
      }
    }
    return { agentChangedFiles: files, agentChangedDirs: dirs };
  }, [turns]);

  const directoryRequests = useRef(new Map<string, symbol>());
  const directoryScope = useRef({ projectId, showHidden });
  if (
    directoryScope.current.projectId !== projectId ||
    directoryScope.current.showHidden !== showHidden
  ) {
    directoryScope.current = { projectId, showHidden };
    directoryRequests.current.clear();
  }

  // Load a single directory lazily
  const loadDir = useCallback(async (pid: string, relDir: string, hidden: boolean) => {
    const scope = directoryScope.current;
    if (scope.projectId !== pid || scope.showHidden !== hidden) return;
    const request = Symbol();
    directoryRequests.current.set(relDir, request);
    const isCurrent = () =>
      directoryScope.current === scope && directoryRequests.current.get(relDir) === request;
    try {
      const res = await api.listFsTree(pid, relDir, hidden);
      if (!isCurrent()) return;
      setChildrenByDir((prev) => {
        const next = new Map(prev);
        next.set(relDir, res.entries);
        return next;
      });
    } catch (err) {
      if (relDir === '' && isCurrent()) reportLoadError('Could not read project folder', err);
    }
  }, []);

  // Refresh root + currently open directories
  const openDirsRef = useRef(openDirs);
  openDirsRef.current = openDirs;

  const refreshOpenDirs = useCallback(
    async (pid: string, hidden: boolean) => {
      const dirsToLoad = ['', ...Array.from(openDirsRef.current)];
      await Promise.all(dirsToLoad.map((d) => loadDir(pid, d, hidden)));
    },
    [loadDir],
  );

  // Reset state when switching projects
  useEffect(() => {
    setChildrenByDir(new Map());
    setSelectedPaths(new Set());
    setLastClickedPath(null);
    setInlineCreate(null);
    setInlineRename(null);
    setContextMenu(null);
    setFindQuery('');
    setFindResults(null);
    setGitLetters({});
    setGitDirtyDirs(new Set());
    if (projectId) {
      const remembered = loadRememberedOpenDirs(projectId);
      setOpenDirs(remembered);
      openDirsRef.current = remembered;
    } else {
      setOpenDirs(new Set());
      openDirsRef.current = new Set();
    }
  }, [projectId]);

  useEffect(() => {
    if (projectId && isShownInFull) void refreshOpenDirs(projectId, showHidden);
  }, [projectId, isShownInFull, showHidden, refreshOpenDirs]);

  // Watch only while File Explorer is shown in full (no polling!)
  const lookAgain = useCallback(() => {
    if (projectId) void refreshOpenDirs(projectId, showHidden);
  }, [projectId, showHidden, refreshOpenDirs]);
  useProjectChanges(isShownInFull ? projectId : null, gitModuleOn, lookAgain);

  // Measure viewport height for virtualization
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportHeight(Math.max(120, el.clientHeight));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [projectId]);

  // On-demand Find file (no index kept; skips Git-ignored folders)
  useEffect(() => {
    if (!projectId || !findOpen) {
      setFindResults(null);
      setFindLoading(false);
      return;
    }
    const q = findQuery.trim();
    if (!q) {
      setFindResults(null);
      setFindLoading(false);
      return;
    }
    let cancelled = false;
    setFindLoading(true);
    const timer = setTimeout(() => {
      api
        .findFsFiles(projectId, q, showHidden)
        .then((res) => {
          if (!cancelled) {
            setFindResults(res.paths);
            setFindLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setFindResults([]);
            setFindLoading(false);
          }
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [projectId, findOpen, findQuery, showHidden]);

  const rows = useMemo<FlatTreeRow[]>(() => {
    if (findOpen && findQuery.trim() && findResults !== null) {
      return buildFindTreeRows(findResults);
    }
    return flattenFileTree(childrenByDir, openDirs);
  }, [findOpen, findQuery, findResults, childrenByDir, openDirs]);

  const virtual = useMemo(
    () => computeVirtualWindow(rows.length, scrollTop, viewportHeight),
    [rows.length, scrollTop, viewportHeight],
  );

  const visibleRows = useMemo(
    () => rows.slice(virtual.startIndex, virtual.endIndex),
    [rows, virtual.startIndex, virtual.endIndex],
  );

  // Compute Git marks ONLY for rows currently on screen (when Git Module is On)
  const visiblePathKey = useMemo(() => visibleRows.map((r) => r.path).join('\0'), [visibleRows]);

  useEffect(() => {
    if (!projectId || !gitModuleOn || !isShownInFull || visibleRows.length === 0) {
      if (!gitModuleOn) {
        setGitLetters({});
        setGitDirtyDirs(new Set());
      }
      return;
    }
    let cancelled = false;
    const paths = visibleRows.map((r) => r.path);
    api
      .getFsMarks(projectId, paths)
      .then((res) => {
        if (cancelled) return;
        setGitLetters(res.git);
        setGitDirtyDirs(new Set(res.dirtyDirs));
      })
      .catch(() => {
        // Ignore transient git status errors
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visiblePathKey stands for visibleRows (new array each render)
  }, [projectId, gitModuleOn, isShownInFull, visiblePathKey, childrenByDir]);

  // Listen for Reveal in File Explorer requests from Code Editor / Changed Files
  useEffect(() => {
    if (!projectId) return;
    const handleReveal = async (req: { projectId: string; path: string }) => {
      if (req.projectId !== projectId) return;
      const ancestors = ancestorFoldersOf(req.path);
      const nextOpen = new Set(openDirsRef.current);
      for (const anc of ancestors) nextOpen.add(anc);
      setOpenDirs(nextOpen);
      openDirsRef.current = nextOpen;
      saveRememberedOpenDirs(projectId, nextOpen);
      await Promise.all(['', ...ancestors].map((d) => loadDir(projectId, d, showHidden)));
      setSelectedPaths(new Set([req.path]));
      setHighlightedPath(req.path);
      setTimeout(() => {
        setHighlightedPath((cur) => (cur === req.path ? null : cur));
      }, 2200);
    };
    const pending = consumePendingRevealFile();
    if (pending) void handleReveal(pending);
    return revealFileTopic.subscribe((req) => {
      void handleReveal(req);
    });
  }, [projectId, showHidden, loadDir]);

  // Scroll highlighted revealed row into view once flattened
  useEffect(() => {
    if (!highlightedPath || !scrollRef.current) return;
    const idx = rows.findIndex((r) => r.path === highlightedPath);
    if (idx >= 0) {
      const top = idx * FILE_ROW_STRIDE;
      const el = scrollRef.current;
      if (top < el.scrollTop || top + FILE_ROW_HEIGHT > el.scrollTop + el.clientHeight) {
        el.scrollTop = Math.max(0, top - Math.floor(el.clientHeight / 3));
      }
    }
  }, [highlightedPath, rows]);

  const toggleFolder = useCallback(
    (relPath: string) => {
      if (!projectId) return;
      setOpenDirs((prev) => {
        const next = new Set(prev);
        if (next.has(relPath)) {
          next.delete(relPath);
        } else {
          next.add(relPath);
          void loadDir(projectId, relPath, showHidden);
        }
        saveRememberedOpenDirs(projectId, next);
        return next;
      });
    },
    [projectId, showHidden, loadDir],
  );

  const handleCollapseAll = () => {
    if (!projectId) return;
    const empty = new Set<string>();
    setOpenDirs(empty);
    saveRememberedOpenDirs(projectId, empty);
  };

  const getTargetDirForCreate = (): string => {
    const firstSelected = Array.from(selectedPaths)[0];
    if (!firstSelected) return '';
    const row = rows.find((r) => r.path === firstSelected);
    if (row?.isDirectory) return row.path;
    return parentDirOf(firstSelected);
  };

  const startInlineCreate = (kind: 'file' | 'folder', explicitDir?: string) => {
    if (!projectId) return;
    const parentDir = explicitDir !== undefined ? explicitDir : getTargetDirForCreate();
    if (parentDir && !openDirs.has(parentDir)) {
      const next = new Set(openDirs);
      next.add(parentDir);
      setOpenDirs(next);
      saveRememberedOpenDirs(projectId, next);
      void loadDir(projectId, parentDir, showHidden);
    }
    setInlineRename(null);
    setInlineCreate({ parentDir, kind, value: '' });
  };

  const openInCodeEditor = useCallback(
    (relPath: string) => {
      if (!projectId) return;
      // PDF, Word (.docx), and images open directly in Preview when Preview is On (`PREVIEW.md` line 11)
      if (isPreviewPrimaryDocument(relPath)) {
        if (!settings.modules.enabled.preview) {
          sink.pushToast({ tone: 'info', title: moduleTurnOnNote('preview') });
          return;
        }
        if (!canRevealPanel(edit.storedLayout, 'preview', settings.modules.enabled)) {
          sink.pushToast({ tone: 'info', title: panelOffNote(edit.storedLayout, 'preview') });
          return;
        }
        requestOpenPreview({ projectId, path: relPath });
        edit.revealPanelById('preview');
        return;
      }
      if (!settings.modules.enabled['code-editor']) {
        sink.pushToast({ tone: 'info', title: moduleTurnOnNote('code-editor') });
        return;
      }
      if (!canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled)) {
        sink.pushToast({ tone: 'info', title: panelOffNote(edit.storedLayout, 'code-editor') });
        return;
      }
      requestOpenFile({ projectId, path: relPath, target: 'auto' });
      edit.revealPanelById('code-editor');
    },
    [projectId, settings.modules.enabled, edit, sink],
  );

  // Double-click and right-click > Open: documents in Preview, code files in the Code
  // Editor, using the other Module when the preferred one is Off or sits in a bar that is Off.
  const openFile = useCallback(
    (relPath: string) => {
      if (!projectId) return;
      const usable = (id: 'preview' | 'code-editor') =>
        Boolean(settings.modules.enabled[id]) &&
        canRevealPanel(edit.storedLayout, id, settings.modules.enabled);
      const target = resolveFileOpenTarget(relPath, {
        preview: usable('preview'),
        codeEditor: usable('code-editor'),
      });
      if (target === 'preview') {
        requestOpenPreview({ projectId, path: relPath });
        edit.revealPanelById('preview');
        return;
      }
      if (target === 'code-editor') {
        requestOpenFile({ projectId, path: relPath, target: 'auto' });
        edit.revealPanelById('code-editor');
        return;
      }
      const preferred = isPreviewDocument(relPath) ? 'preview' : 'code-editor';
      sink.pushToast({
        tone: 'info',
        title: !settings.modules.enabled[preferred]
          ? moduleTurnOnNote(preferred)
          : panelOffNote(edit.storedLayout, preferred),
      });
    },
    [projectId, settings.modules.enabled, edit, sink],
  );

  // Right-click > Open in Code Editor / Open in Preview: the user picks, whatever the open rule says
  // (an HTML page can be read as code or seen as a page). Null when it can be used; otherwise why not.
  const openInBlocked = useCallback(
    (id: 'preview' | 'code-editor'): string | null => {
      if (!settings.modules.enabled[id]) return moduleTurnOnNote(id);
      if (!canRevealPanel(edit.storedLayout, id, settings.modules.enabled))
        return panelOffNote(edit.storedLayout, id);
      return null;
    },
    [settings.modules.enabled, edit],
  );
  const openIn = useCallback(
    (relPath: string, id: 'preview' | 'code-editor') => {
      if (!projectId) return;
      const blocked = openInBlocked(id);
      if (blocked) {
        sink.pushToast({ tone: 'info', title: blocked });
        return;
      }
      if (id === 'preview') requestOpenPreview({ projectId, path: relPath });
      else requestOpenFile({ projectId, path: relPath, target: 'auto' });
      edit.revealPanelById(id);
    },
    [projectId, openInBlocked, edit, sink],
  );

  const commitInlineCreate = async () => {
    if (!projectId || !inlineCreate) return;
    const name = inlineCreate.value.trim();
    if (!name) {
      setInlineCreate(null);
      return;
    }
    try {
      const created = await api.createFsEntry(
        projectId,
        inlineCreate.parentDir,
        name,
        inlineCreate.kind,
      );
      setInlineCreate(null);
      await loadDir(projectId, inlineCreate.parentDir, showHidden);
      setSelectedPaths(new Set([created.path]));
      if (!created.isDirectory) {
        openInCodeEditor(created.path);
      }
    } catch (err) {
      setInlineCreate((prev) =>
        prev
          ? { ...prev, error: err instanceof Error ? err.message : 'Could not create item' }
          : null,
      );
    }
  };

  const commitInlineRename = async () => {
    if (!projectId || !inlineRename) return;
    const nextName = inlineRename.value.trim();
    const oldName = inlineRename.path.split('/').pop() ?? '';
    if (!nextName || nextName === oldName) {
      setInlineRename(null);
      return;
    }
    try {
      const res = await api.renameFsEntry(projectId, inlineRename.path, nextName);
      setInlineRename(null);
      filesMovedTopic.emit({ projectId, moves: [{ from: res.oldPath, to: res.newPath }] });
      await loadDir(projectId, parentDirOf(res.oldPath), showHidden);
      setSelectedPaths(new Set([res.newPath]));
    } catch (err) {
      setInlineRename((prev) =>
        prev
          ? { ...prev, error: err instanceof Error ? err.message : 'Could not rename item' }
          : null,
      );
    }
  };

  const handleRowClick = (row: FlatTreeRow, e: MouseEvent | KeyboardEvent) => {
    const isMeta = 'metaKey' in e && (e.metaKey || e.ctrlKey);
    const isShift = 'shiftKey' in e && e.shiftKey;

    if (isShift && lastClickedPath) {
      const idxA = rows.findIndex((r) => r.path === lastClickedPath);
      const idxB = rows.findIndex((r) => r.path === row.path);
      if (idxA !== -1 && idxB !== -1) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const next = new Set(selectedPaths);
        for (let i = lo; i <= hi; i += 1) next.add(rows[i].path);
        setSelectedPaths(next);
        return;
      }
    }

    if (isMeta) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(row.path)) next.delete(row.path);
        else next.add(row.path);
        return next;
      });
      setLastClickedPath(row.path);
      return;
    }

    setSelectedPaths(new Set([row.path]));
    setLastClickedPath(row.path);
    if (row.isDirectory) {
      toggleFolder(row.path);
    }
  };

  const handleRowDoubleClick = (row: FlatTreeRow) => {
    if (!projectId) return;
    if (row.isDirectory) return;
    openFile(row.path);
  };

  const getEffectiveActionPaths = (targetPath: string): string[] => {
    if (selectedPaths.has(targetPath) && selectedPaths.size > 1) {
      return Array.from(selectedPaths);
    }
    return [targetPath];
  };

  const handleDuplicate = async (paths: string[]) => {
    if (!projectId || paths.length === 0) return;
    try {
      for (const p of paths) {
        await api.copyFsEntries(projectId, [p], parentDirOf(p));
      }
      await refreshOpenDirs(projectId, showHidden);
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not duplicate',
        body: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handlePaste = async (targetDir: string) => {
    if (!projectId || !clipboard || clipboard.projectId !== projectId) return;
    try {
      if (clipboard.mode === 'cut') {
        const res = await api.moveFsEntries(projectId, clipboard.paths, targetDir);
        if (res.moves.length > 0) {
          filesMovedTopic.emit({ projectId, moves: res.moves });
        }
        setClipboard(null);
      } else {
        await api.copyFsEntries(projectId, clipboard.paths, targetDir);
      }
      await refreshOpenDirs(projectId, showHidden);
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not paste',
        body: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const confirmDelete = async () => {
    if (!projectId || !deleteConfirmPaths || deleteConfirmPaths.length === 0) return;
    const targets = deleteConfirmPaths;
    setDeleteConfirmPaths(null);
    try {
      await api.deleteFsEntries(projectId, targets);
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        for (const p of targets) next.delete(p);
        return next;
      });
      await refreshOpenDirs(projectId, showHidden);
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not delete',
        body: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleDragStartRow = (row: FlatTreeRow, e: DragEvent) => {
    const dragList = selectedPaths.has(row.path) ? Array.from(selectedPaths) : [row.path];
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('application/x-sink-fs-paths', JSON.stringify(dragList));
    e.dataTransfer.setData('application/x-sink-file', JSON.stringify(dragList));
    e.dataTransfer.setData('text/plain', dragList.map((p) => `@${p}`).join(' '));
  };

  const handleDropOnDir = async (targetDir: string, e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetDir(null);
    setExternalDragCount(0);
    if (!projectId) return;

    const internalRaw = e.dataTransfer.getData('application/x-sink-fs-paths');
    // Taken now: the browser empties the drop once this handler awaits.
    const dropped = internalRaw ? null : takeDropEntries(e.dataTransfer);
    if (internalRaw) {
      try {
        const dragPaths = JSON.parse(internalRaw) as string[];
        if (Array.isArray(dragPaths) && dragPaths.length > 0) {
          const res = await api.moveFsEntries(projectId, dragPaths, targetDir);
          if (res.moves.length > 0) {
            filesMovedTopic.emit({ projectId, moves: res.moves });
          }
          await refreshOpenDirs(projectId, showHidden);
        }
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: 'Could not move items',
          body: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (dropped && (dropped.entries.length > 0 || dropped.files.length > 0)) {
      try {
        const items = await collectDroppedItems(dropped);
        if (items.files.length === 0 && items.emptyDirs.length === 0) return;
        // SINK-WEB.md section 9: resumable, shown in the Transfers Panel; the tree updates as files land.
        void startUpload({
          projectId,
          targetDir,
          files: items.files,
          emptyDirs: items.emptyDirs,
        }).then(() => loadDir(projectId, targetDir, showHidden));
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: 'Could not upload files',
          body: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  const deleteUnsavedWarning = useMemo(() => {
    if (!projectId || !deleteConfirmPaths) return undefined;
    const unsaved = deleteConfirmPaths.filter((p) => unsavedKeys.has(makeFileKey(projectId, p)));
    if (unsaved.length === 0) return undefined;
    if (unsaved.length === 1) {
      return `${unsaved[0].split('/').pop()} has unsaved changes.`;
    }
    return `${unsaved.length} files have unsaved changes.`;
  }, [projectId, deleteConfirmPaths, unsavedKeys]);

  if (!project) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: PANEL_PAD,
        }}
      >
        <SinkPanelHeader title="File Explorer" />
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No project open"
            line="Panels that work on a project show its working folder."
            action="New project"
            onAction={onOpenProjectAction}
          />
        </div>
      </div>
    );
  }

  const contextMenuItems: SinkPopupEntry[] = contextMenu
    ? (() => {
        const targets = getEffectiveActionPaths(contextMenu.targetPath);
        const multi = targets.length > 1;
        const targetDirForPaste = contextMenu.isDirectory
          ? contextMenu.targetPath
          : parentDirOf(contextMenu.targetPath);
        const canPaste = Boolean(clipboard && clipboard.projectId === project.id);

        const entries: SinkPopupEntry[] = [];
        if (contextMenu.isRoot) {
          entries.push(
            {
              id: 'new-file',
              icon: 'filePlus',
              label: 'New File',
              onClick: () => {
                setContextMenu(null);
                startInlineCreate('file');
              },
            },
            {
              id: 'new-folder',
              icon: 'folderPlus',
              label: 'New Folder',
              onClick: () => {
                setContextMenu(null);
                startInlineCreate('folder');
              },
            },
          );
          if (canPaste) {
            entries.push({
              id: 'paste',
              icon: 'copy',
              label: 'Paste',
              onClick: () => {
                setContextMenu(null);
                void handlePaste('');
              },
            });
          }
          entries.push({
            id: 'download-zip',
            icon: 'download',
            label: 'Download project as zip',
            onClick: () => {
              setContextMenu(null);
              setZipTarget({ path: '', label: project.name });
            },
          });
          return entries;
        }
        if (!multi && !contextMenu.isDirectory) {
          entries.push({
            id: 'open',
            icon: 'file',
            label: 'Open',
            onClick: () => {
              setContextMenu(null);
              openFile(contextMenu.targetPath);
            },
          });
          // PDF, Word and images have no text to edit, so only Preview shows them.
          if (!isPreviewPrimaryDocument(contextMenu.targetPath)) {
            const blocked = openInBlocked('code-editor');
            entries.push({
              id: 'open-in-code-editor',
              icon: 'code',
              label: 'Open in Code Editor',
              second: blocked ?? undefined,
              disabled: Boolean(blocked),
              onClick: () => {
                setContextMenu(null);
                openIn(contextMenu.targetPath, 'code-editor');
              },
            });
          }
          {
            const blocked = openInBlocked('preview');
            entries.push({
              id: 'open-in-preview',
              icon: 'eye',
              label: 'Open in Preview',
              second: blocked ?? undefined,
              disabled: Boolean(blocked),
              onClick: () => {
                setContextMenu(null);
                openIn(contextMenu.targetPath, 'preview');
              },
            });
          }
          entries.push({
            id: 'download',
            icon: 'download',
            label: 'Download',
            onClick: () => {
              setContextMenu(null);
              const p = contextMenu.targetPath;
              startDownload({
                projectId: project.id,
                path: p,
                name: p.split('/').pop() ?? p,
                zip: false,
              });
            },
          });
        }
        if (!multi && contextMenu.isDirectory) {
          entries.push({
            id: 'new-file',
            icon: 'filePlus',
            label: 'New File',
            onClick: () => {
              setContextMenu(null);
              startInlineCreate('file', contextMenu.targetPath);
            },
          });
          entries.push({
            id: 'new-folder',
            icon: 'folderPlus',
            label: 'New Folder',
            onClick: () => {
              setContextMenu(null);
              startInlineCreate('folder', contextMenu.targetPath);
            },
          });
          entries.push({
            id: 'download-zip',
            icon: 'download',
            label: 'Download as zip',
            onClick: () => {
              setContextMenu(null);
              const p = contextMenu.targetPath;
              setZipTarget({ path: p, label: p.split('/').pop() ?? p });
            },
          });
        }
        if (multi) {
          entries.push({
            id: 'download-zip',
            icon: 'download',
            label: 'Download as zip',
            onClick: () => {
              setContextMenu(null);
              const { tops, shared } = selectionZipTops(targets);
              const label = `${tops.length} ${tops.length === 1 ? 'item' : 'items'}`;
              // Skipped folders only matter when a folder is in the zip: plain files download right away.
              const anyFolder = tops.some(
                (p) => rows.find((r) => r.path === p)?.isDirectory ?? true,
              );
              if (anyFolder) setZipTarget({ path: shared, label, paths: tops });
              else
                startDownload({
                  projectId: project.id,
                  path: shared,
                  paths: tops,
                  name: selectionZipNameFor(project.name, shared, tops.length),
                  zip: true,
                  include: [],
                });
            },
          });
        }
        if (!multi) {
          entries.push({
            id: 'rename',
            icon: 'pencil',
            label: 'Rename',
            onClick: () => {
              const p = contextMenu.targetPath;
              setContextMenu(null);
              setInlineCreate(null);
              setInlineRename({ path: p, value: p.split('/').pop() ?? '' });
            },
          });
        }
        entries.push({
          id: 'copy',
          icon: 'copy',
          label: 'Copy',
          onClick: () => {
            setClipboard({ mode: 'copy', projectId: project.id, paths: targets });
            setContextMenu(null);
          },
        });
        entries.push({
          id: 'cut',
          icon: 'copy',
          label: 'Cut',
          onClick: () => {
            setClipboard({ mode: 'cut', projectId: project.id, paths: targets });
            setContextMenu(null);
          },
        });
        if (canPaste) {
          entries.push({
            id: 'paste',
            icon: 'copy',
            label: 'Paste',
            onClick: () => {
              setContextMenu(null);
              void handlePaste(targetDirForPaste);
            },
          });
        }
        entries.push({
          id: 'duplicate',
          icon: 'copy',
          label: 'Duplicate',
          onClick: () => {
            setContextMenu(null);
            void handleDuplicate(targets);
          },
        });
        if (!multi) {
          entries.push({
            id: 'copy-path',
            icon: 'copy',
            label: 'Copy Path',
            onClick: () => {
              setContextMenu(null);
              const full = `${project.path.replace(/\/+$/, '')}/${contextMenu.targetPath}`;
              onCopyText(full, 'path');
            },
          });
          entries.push({
            id: 'copy-rel-path',
            icon: 'copy',
            label: 'Copy Relative Path',
            onClick: () => {
              setContextMenu(null);
              onCopyText(contextMenu.targetPath, 'relative path');
            },
          });
        }
        entries.push({
          id: 'delete',
          icon: 'trash',
          label: multi ? `Delete (${targets.length})` : 'Delete',
          danger: true,
          onClick: () => {
            setContextMenu(null);
            setDeleteConfirmPaths(targets);
          },
        });
        return entries;
      })()
    : [];

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: PANEL_PAD,
        minHeight: 0,
        minWidth: 0,
        overflow: 'hidden',
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (dropTargetDir === null) setDropTargetDir('');
        if (
          e.dataTransfer.items?.length &&
          !e.dataTransfer.types.includes('application/x-sink-fs-paths')
        ) {
          setExternalDragCount(e.dataTransfer.items.length);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTargetDir(null);
          setExternalDragCount(0);
        }
      }}
      onDrop={(e) => void handleDropOnDir('', e)}
    >
      <SinkPanelHeader
        title={project.name}
        buttons={[
          {
            icon: 'search',
            label: 'Find file',
            active: findOpen,
            onClick: () => {
              setFindOpen((prev) => {
                if (prev) {
                  setFindQuery('');
                  setFindResults(null);
                }
                return !prev;
              });
            },
          },
          {
            icon: 'filePlus',
            label: 'New File',
            onClick: () => startInlineCreate('file'),
          },
          {
            icon: 'folderPlus',
            label: 'New Folder',
            onClick: () => startInlineCreate('folder'),
          },
          {
            icon: 'collapse',
            label: 'Collapse all',
            onClick: handleCollapseAll,
          },
        ]}
      />

      {findOpen ? (
        <SinkTextField
          kind="field"
          icon="search"
          value={findQuery}
          onChange={setFindQuery}
          placeholder="Find file"
          label="Find file"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setFindOpen(false);
              setFindQuery('');
              setFindResults(null);
            }
          }}
        />
      ) : null}

      {inlineCreate && inlineCreate.parentDir === '' ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '0 6px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 29 }}>
            <span style={{ width: 10 }} />
            <SinkIcon
              icon={inlineCreate.kind === 'folder' ? 'folder' : 'file'}
              size={15}
              color="var(--text-3)"
            />
            <SinkTextField
              kind="inline"
              value={inlineCreate.value}
              onChange={(v) =>
                setInlineCreate((p) => (p ? { ...p, value: v, error: undefined } : null))
              }
              placeholder={inlineCreate.kind === 'folder' ? 'Folder name' : 'File name'}
              error={inlineCreate.error}
              clearable={false}
              autoFocus
              onBlur={() => void commitInlineCreate()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitInlineCreate();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setInlineCreate(null);
                }
              }}
            />
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        data-sink-file-tree=""
        onClick={(e) => {
          // A click on the empty part of the tree clears the selection (like Finder); rows and fields keep theirs.
          if ((e.target as HTMLElement).closest('[role="button"], button, input, textarea, a'))
            return;
          if (selectedPaths.size > 0) setSelectedPaths(new Set());
          setLastClickedPath(null);
        }}
        onContextMenu={(e) => {
          // Rows stop the event; this is the empty part of the tree.
          e.preventDefault();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            targetPath: '',
            isDirectory: true,
            isRoot: true,
          });
        }}
        // The frame of a drop target stays whole.
        className={dropTargetDir === '' ? undefined : 'sink-soft-edges'}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          position: 'relative',
          borderRadius: 'var(--radius-10)',
          boxShadow: dropTargetDir === '' ? 'inset 0 0 0 2px var(--text-1)' : undefined,
        }}
      >
        {rows.length === 0 ? (
          <SinkEmptyState
            title={
              findOpen && findQuery.trim()
                ? findLoading
                  ? 'Searching…'
                  : 'No matching files'
                : childrenByDir.has('')
                  ? 'Empty folder'
                  : 'Loading files…'
            }
            line={
              findOpen && findQuery.trim()
                ? 'Try a different file name.'
                : 'Create a file or folder to get started.'
            }
          />
        ) : (
          <div
            style={{
              position: 'relative',
              height: virtual.totalHeight,
              width: '100%',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: virtual.offsetTop,
                left: 0,
                right: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: FILE_ROW_GAP,
              }}
            >
              {visibleRows.map((row) => {
                const isSelected = selectedPaths.has(row.path);
                const isHighlighted = highlightedPath === row.path;
                const isUnsaved =
                  !row.isDirectory && unsavedKeys.has(makeFileKey(project.id, row.path));
                const isAgentChanged = !row.isDirectory && agentChangedFiles.has(row.path);
                const gitLetter = gitModuleOn ? gitLetters[row.path] : undefined;
                const folderHasMark =
                  row.isDirectory &&
                  (agentChangedDirs.has(row.path) || (gitModuleOn && gitDirtyDirs.has(row.path)));
                const isDropOverThis = row.isDirectory && dropTargetDir === row.path;
                const isRenamingThis = inlineRename?.path === row.path;
                const showCreateUnderThis =
                  inlineCreate &&
                  row.isDirectory &&
                  row.isOpen &&
                  inlineCreate.parentDir === row.path;

                const markNode = (() => {
                  if (row.isDirectory) {
                    return folderHasMark ? (
                      <span
                        aria-label="Contains changes"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: 'var(--text-3)',
                          flexShrink: 0,
                        }}
                      />
                    ) : null;
                  }
                  if (!isUnsaved && !gitLetter) return null;
                  return (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 0,
                      }}
                    >
                      {isUnsaved ? (
                        <span
                          aria-label="Unsaved changes"
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: 'var(--accent)',
                          }}
                        />
                      ) : null}
                      {gitLetter ? (
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12,
                            fontWeight: 700,
                            color: GIT_LETTER_COLOR[gitLetter] ?? 'var(--text-3)',
                          }}
                        >
                          {gitLetter}
                        </span>
                      ) : null}
                    </span>
                  );
                })();

                return (
                  <div
                    key={row.path}
                    style={{ display: 'flex', flexDirection: 'column', gap: FILE_ROW_GAP }}
                  >
                    {isRenamingThis ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          height: FILE_ROW_HEIGHT,
                          padding: `0 10px 0 ${8 + 16 * row.depth}px`,
                        }}
                      >
                        <span style={{ width: 10, flexShrink: 0 }} />
                        <SinkIcon
                          icon={row.isDirectory ? (row.isOpen ? 'folderOpen' : 'folder') : 'file'}
                          size={15}
                          color="var(--text-3)"
                        />
                        <SinkTextField
                          kind="inline"
                          value={inlineRename.value}
                          onChange={(v) =>
                            setInlineRename((p) =>
                              p ? { ...p, value: v, error: undefined } : null,
                            )
                          }
                          error={inlineRename.error}
                          clearable={false}
                          autoFocus
                          onBlur={() => void commitInlineRename()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitInlineRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setInlineRename(null);
                            }
                          }}
                        />
                      </div>
                    ) : (
                      <div
                        style={{
                          position: 'relative',
                          borderRadius: 'var(--radius-10)',
                          boxShadow: isDropOverThis ? 'inset 0 0 0 2px var(--text-1)' : undefined,
                        }}
                        onDragOver={(e) => {
                          if (!row.isDirectory) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (dropTargetDir !== row.path) setDropTargetDir(row.path);
                          if (
                            e.dataTransfer.items?.length &&
                            !e.dataTransfer.types.includes('application/x-sink-fs-paths')
                          ) {
                            setExternalDragCount(e.dataTransfer.items.length);
                          }
                        }}
                        onDrop={(e) => {
                          if (!row.isDirectory) return;
                          void handleDropOnDir(row.path, e);
                        }}
                      >
                        <SinkTreeRow
                          label={row.name}
                          depth={row.depth}
                          icon={row.isDirectory ? (row.isOpen ? 'folderOpen' : 'folder') : 'file'}
                          chevron={row.isDirectory ? (row.isOpen ? 'open' : 'closed') : 'none'}
                          selected={isSelected}
                          target={isHighlighted}
                          dimmed={row.isIgnored}
                          barColor={isAgentChanged ? activeHarnessColor : undefined}
                          mark={markNode}
                          title={row.path}
                          onClick={(e) => handleRowClick(row, e)}
                          onDoubleClick={() => handleRowDoubleClick(row)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!selectedPaths.has(row.path)) {
                              setSelectedPaths(new Set([row.path]));
                            }
                            setContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              targetPath: row.path,
                              isDirectory: row.isDirectory,
                            });
                          }}
                          rowProps={{
                            draggable: true,
                            onDragStart: (e: DragEvent) => handleDragStartRow(row, e),
                          }}
                        />
                        {isDropOverThis && externalDragCount > 0 ? (
                          <span
                            style={{
                              position: 'absolute',
                              right: 8,
                              top: '50%',
                              transform: 'translateY(-50%)',
                              pointerEvents: 'none',
                              zIndex: 3,
                            }}
                          >
                            <SinkPill
                              kind="status"
                              label={
                                externalDragCount === 1 ? '1 file' : `${externalDragCount} files`
                              }
                            />
                          </span>
                        ) : null}
                      </div>
                    )}

                    {showCreateUnderThis ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          height: FILE_ROW_HEIGHT,
                          padding: `0 10px 0 ${8 + 16 * (row.depth + 1)}px`,
                        }}
                      >
                        <span style={{ width: 10, flexShrink: 0 }} />
                        <SinkIcon
                          icon={inlineCreate.kind === 'folder' ? 'folder' : 'file'}
                          size={15}
                          color="var(--text-3)"
                        />
                        <SinkTextField
                          kind="inline"
                          value={inlineCreate.value}
                          onChange={(v) =>
                            setInlineCreate((p) =>
                              p ? { ...p, value: v, error: undefined } : null,
                            )
                          }
                          placeholder={inlineCreate.kind === 'folder' ? 'Folder name' : 'File name'}
                          error={inlineCreate.error}
                          clearable={false}
                          autoFocus
                          onBlur={() => void commitInlineCreate()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitInlineCreate();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setInlineCreate(null);
                            }
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {contextMenu ? (
        <div
          style={{
            position: 'fixed',
            left: Math.min(contextMenu.x, window.innerWidth - 240),
            top: Math.min(contextMenu.y, window.innerHeight - 320),
            zIndex: 450,
          }}
        >
          <SinkPopup
            width={224}
            ariaLabel="File actions"
            onClose={() => setContextMenu(null)}
            items={contextMenuItems}
          />
        </div>
      ) : null}

      {zipTarget ? (
        <DownloadZipDialog
          folderLabel={zipTarget.label}
          onCancel={() => setZipTarget(null)}
          onDownload={(include) => {
            const t = zipTarget;
            setZipTarget(null);
            startDownload({
              projectId: project.id,
              path: t.path,
              ...(t.paths ? { paths: t.paths } : {}),
              name: t.paths
                ? selectionZipNameFor(project.name, t.path, t.paths.length)
                : `${t.label}.zip`,
              zip: true,
              include,
            });
          }}
        />
      ) : null}

      <SinkDialog
        open={Boolean(deleteConfirmPaths && deleteConfirmPaths.length > 0)}
        kind="delete"
        danger
        width={380}
        title={
          deleteConfirmPaths && deleteConfirmPaths.length === 1
            ? `Delete ${deleteConfirmPaths[0].split('/').pop()}?`
            : `Delete ${deleteConfirmPaths?.length ?? 0} items?`
        }
        body="This permanently removes the selected items from the working folder."
        rows={(deleteConfirmPaths ?? []).map((p) => ({
          label: p.split('/').pop() ?? p,
          detail: parentDirOf(p) || undefined,
          icon: rows.find((r) => r.path === p)?.isDirectory ? 'folder' : 'file',
        }))}
        warning={deleteUnsavedWarning}
        okLabel="Delete"
        onCancel={() => setDeleteConfirmPaths(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
