// ============================================================================
// Files Panel (SINK-WEB.md "Files Panel"): a big, Finder-like view of the
// projects folder and Sink's storage, with its own places list, Icons / List /
// Columns views, thumbnails, and the File Explorer's actions, drops, zips and
// Transfers. It uses the File Explorer's routes with "files:<root>" ids.
// ============================================================================

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  filesRootProjectId,
  isFilesRootId,
  selectionZipNameFor,
  selectionZipTops,
  type FileTreeEntry,
  type FilesPlace,
  type FilesRootId,
} from '@sink/shared';
import { collectDroppedItems, takeDropEntries } from '../lib/dropped-files';
import {
  extOf,
  formatDate,
  formatSize,
  IMAGE_EXT,
  isImage,
  isPdf,
  isText,
  kindOf,
} from '../lib/file-kinds';
import { useOnScreen } from '../lib/on-screen';
import { pdfThumbnail } from '../lib/pdf-thumb';
import { api } from '../state/api';
import { useSink } from '../state/store';
import { subscribeFilesReveal, takeFilesReveal } from '../state/files-reveal';
import { startDownload, startUpload } from '../state/transfers';
import { fsChangedTopic } from '../state/workspace-events';
import { DownloadZipDialog } from './DownloadZipDialog';
import { CLOSE_ROOM, PANEL_PAD, padAfter } from './panelPadding';
import {
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPopup,
  SinkTabs,
  SinkTextField,
  type SinkIconName,
  type SinkPopupEntry,
} from './primitives';
import { reportError } from '../lib/report-error';

type ViewKind = 'icons' | 'list' | 'columns';
type SortKey = 'name' | 'date' | 'size' | 'kind';

interface Loc {
  root: FilesRootId;
  path: string;
}

interface DirState {
  entries: FileTreeEntry[] | null;
  error: string | null;
}

const PREFS_KEY = 'sink-files-prefs';
const LOC_KEY = 'sink-files-loc';
const INTERNAL_DRAG = 'application/x-sink-files';

interface Prefs {
  view: ViewKind;
  sort: SortKey;
  desc: boolean;
  showHidden: boolean;
}

function loadPrefs(): Prefs {
  const fallback: Prefs = { view: 'icons', sort: 'name', desc: false, showHidden: false };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return {
      view:
        raw.view === 'list' || raw.view === 'columns' || raw.view === 'icons'
          ? raw.view
          : fallback.view,
      sort:
        raw.sort === 'date' || raw.sort === 'size' || raw.sort === 'kind' || raw.sort === 'name'
          ? raw.sort
          : fallback.sort,
      desc: raw.desc === true,
      showHidden: raw.showHidden === true,
    };
  } catch {
    return fallback;
  }
}

function loadLoc(): Loc {
  try {
    const raw = JSON.parse(localStorage.getItem(LOC_KEY) ?? 'null') as Partial<Loc> | null;
    if (raw && isFilesRootId(raw.root) && typeof raw.path === 'string')
      return { root: raw.root, path: raw.path };
  } catch {
    // ignore
  }
  return { root: 'projects', path: '' };
}

const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

function sortEntries(list: FileTreeEntry[], key: SortKey, desc: boolean): FileTreeEntry[] {
  const name = (a: FileTreeEntry, b: FileTreeEntry) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const cmp = (a: FileTreeEntry, b: FileTreeEntry) => {
    // Folders first, like Finder's "Keep folders on top".
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    let r = 0;
    if (key === 'date') r = (a.mtimeMs ?? 0) - (b.mtimeMs ?? 0);
    else if (key === 'size') r = (a.size ?? 0) - (b.size ?? 0);
    else if (key === 'kind') r = kindOf(a).localeCompare(kindOf(b));
    if (r === 0) r = name(a, b);
    return desc ? -r : r;
  };
  return [...list].sort(cmp);
}

function entryIcon(e: FileTreeEntry): SinkIconName {
  if (e.link === 'outside') return 'outside';
  if (e.isDirectory) return 'folder';
  if (IMAGE_EXT.has(extOf(e.name))) return 'image';
  return 'file';
}

// ---------------------------------------------------------------------------
// Thumbnails: images through the browser, PDFs through pdfjs-dist; only when on screen.
// ---------------------------------------------------------------------------

function Thumb({
  entry,
  projectId,
  size,
}: {
  entry: FileTreeEntry;
  projectId: string;
  size: number;
}) {
  const [ref, seen] = useOnScreen<HTMLDivElement>();
  const [pdf, setPdf] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const raw =
    api.getFsRawUrl(projectId, entry.path) +
    (entry.mtimeMs ? `&v=${Math.round(entry.mtimeMs)}` : '');
  useEffect(() => {
    if (!seen || !isPdf(entry)) return;
    let live = true;
    void pdfThumbnail(raw, size).then((url) => {
      if (!live) return;
      if (url) setPdf(url);
      else setBroken(true);
    });
    return () => {
      live = false;
    };
  }, [seen, raw, size, entry]);
  const box: CSSProperties = {
    width: size,
    height: size,
    display: 'grid',
    placeItems: 'center',
    flex: 'none',
  };
  const imgStyle: CSSProperties = {
    maxWidth: size,
    maxHeight: size,
    objectFit: 'contain',
    borderRadius: 4,
    boxShadow: '0 0 0 1px var(--stroke-1)',
    background: 'var(--surface-1)',
  };
  let body: ReactNode = (
    <SinkIcon icon={entryIcon(entry)} size={Math.round(size * 0.62)} color="var(--text-3)" />
  );
  if (seen && !broken && isImage(entry)) {
    body = (
      <img
        src={raw}
        alt=""
        loading="lazy"
        draggable={false}
        style={imgStyle}
        onError={() => setBroken(true)}
      />
    );
  } else if (pdf) {
    body = <img src={pdf} alt="" draggable={false} style={imgStyle} />;
  }
  return (
    <div
      ref={ref}
      style={box}
      data-sink-files-thumb={isImage(entry) ? 'image' : isPdf(entry) ? 'pdf' : 'icon'}
      data-loaded={pdf ? 'pdf' : undefined}
    >
      {body}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The Panel
// ---------------------------------------------------------------------------

export function FilesPanel() {
  const sink = useSink();
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [places, setPlaces] = useState<FilesPlace[]>([]);
  const [loc, setLoc] = useState<Loc>(loadLoc);
  const [back, setBack] = useState<Loc[]>([]);
  const [forward, setForward] = useState<Loc[]>([]);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; target: FileTreeEntry | null } | null>(
    null,
  );
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [uploadAnchor, setUploadAnchor] = useState<HTMLElement | null>(null);
  const [naming, setNaming] = useState<{
    mode: 'new' | 'rename';
    path: string;
    value: string;
    error?: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    body: string;
    ok: string;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);
  const [zipTarget, setZipTarget] = useState<{
    path: string;
    label: string;
    paths?: string[];
  } | null>(null);
  const [look, setLook] = useState<FileTreeEntry | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const filePickRef = useRef<HTMLInputElement>(null);
  const folderPickRef = useRef<HTMLInputElement>(null);

  const projectId = filesRootProjectId(loc.root);
  const rootPlace = places.find((p) => p.id === loc.root);
  const rootLabel = rootPlace?.label ?? (loc.root === 'projects' ? 'Projects' : 'Storage');

  const setPrefs = (patch: Partial<Prefs>) =>
    setPrefsState((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });

  useEffect(() => {
    try {
      localStorage.setItem(LOC_KEY, JSON.stringify(loc));
    } catch {
      // ignore
    }
  }, [loc]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    void api
      .getFilesPlaces()
      .then((res) => {
        if (live) setPlaces(res.places);
      })
      .catch((err) => {
        if (live) reportError('Could not load the Files places', err);
      });
    return () => {
      live = false;
    };
  }, []);

  const keyOf = (root: FilesRootId, p: string) => `${root}:${p}`;

  const loadDir = useCallback(
    async (root: FilesRootId, p: string) => {
      try {
        const res = await api.listFsTree(filesRootProjectId(root), p, prefs.showHidden);
        setDirs((prev) => ({ ...prev, [keyOf(root, p)]: { entries: res.entries, error: null } }));
      } catch (err) {
        setDirs((prev) => ({
          ...prev,
          [keyOf(root, p)]: {
            entries: null,
            error: err instanceof Error ? err.message : 'Could not open this folder',
          },
        }));
      }
    },
    [prefs.showHidden],
  );

  // The folders on screen: the current one, plus every level above it in Columns.
  const shownPaths = useMemo(() => {
    if (prefs.view !== 'columns') return [loc.path];
    const segs = loc.path.split('/').filter(Boolean);
    return ['', ...segs.map((_, i) => segs.slice(0, i + 1).join('/'))];
  }, [loc.path, prefs.view]);

  useEffect(() => {
    for (const p of shownPaths) void loadDir(loc.root, p);
  }, [shownPaths, loc.root, loadDir, sink.connectedAgain]);

  // Changes made anywhere (this page, another device, a drop) show here.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = fsChangedTopic.subscribe((ev) => {
      if (ev.projectId !== projectId) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        for (const p of shownPaths) void loadDir(loc.root, p);
      }, 150);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [projectId, shownPaths, loc.root, loadDir]);

  const current = dirs[keyOf(loc.root, loc.path)];
  const visible = useMemo(() => {
    const list = current?.entries ?? [];
    const q = filter.trim().toLowerCase();
    const shown = q ? list.filter((e) => e.name.toLowerCase().includes(q)) : list;
    return sortEntries(shown, prefs.sort, prefs.desc);
  }, [current, filter, prefs.sort, prefs.desc]);

  const go = useCallback(
    (next: Loc, opts: { history?: boolean } = {}) => {
      if (next.root === loc.root && next.path === loc.path) return;
      if (opts.history !== false) {
        setBack((b) => [...b, loc].slice(-50));
        setForward([]);
      }
      setLoc(next);
      setSelected([]);
      setAnchor(null);
      setFilter('');
      setFound(null);
    },
    [loc],
  );

  // Reveal (a project's right-click menu): open the folder that holds the path, with the path selected.
  const [pendingReveal, setPendingReveal] = useState<string | null>(() => takeFilesReveal());
  useEffect(() => subscribeFilesReveal(() => setPendingReveal(takeFilesReveal())), []);
  useEffect(() => {
    if (!pendingReveal || places.length === 0) return;
    const target = pendingReveal.replace(/\/+$/, '');
    setPendingReveal(null);
    const root = places
      .filter((pl) => pl.absPath && pl.id === pl.root && pl.path === '')
      .map((pl) => ({ root: pl.root, base: pl.absPath!.replace(/\/+$/, '') }))
      .filter(({ base }) => target === base || target.startsWith(base + '/'))
      .sort((a, b) => b.base.length - a.base.length)[0];
    if (!root) {
      setNotice(`${target} is outside Projects and Storage, so it can't be shown here.`);
      return;
    }
    const rel = target.slice(root.base.length).replace(/^\/+/, '');
    go({ root: root.root, path: parentOf(rel) });
    if (rel) {
      setSelected([rel]);
      setAnchor(rel);
    }
  }, [pendingReveal, places, go]);

  const goBack = () => {
    const prev = back[back.length - 1];
    if (!prev) return;
    setBack((b) => b.slice(0, -1));
    setForward((f) => [loc, ...f]);
    setLoc(prev);
    setSelected([]);
    setFilter('');
    setFound(null);
  };
  const goForward = () => {
    const next = forward[0];
    if (!next) return;
    setForward((f) => f.slice(1));
    setBack((b) => [...b, loc]);
    setLoc(next);
    setSelected([]);
    setFilter('');
    setFound(null);
  };

  // ---- Where things are, and whether Sink asks first ----
  const absOf = (root: FilesRootId, p: string) => {
    const base =
      places.find((pl) => pl.id === root)?.absPath ?? (root === 'projects' ? '/projects' : '/data');
    return p ? `${base}/${p}` : base;
  };
  const insideAProject = (root: FilesRootId, p: string) => {
    const abs = absOf(root, p);
    return (
      sink.projects.some((pr) => abs === pr.path || abs.startsWith(`${pr.path}/`)) &&
      !sink.projects.some((pr) => abs === pr.path)
    );
  };

  const openEntry = (e: FileTreeEntry, dir = loc.path) => {
    if (e.link && e.link !== 'outside') {
      go({ root: e.link.root, path: e.link.path });
      return;
    }
    if (e.link === 'outside') {
      setNotice(`${e.name} leads outside Projects and Storage, so it can't be opened here.`);
      return;
    }
    if (e.isDirectory) {
      go({ root: loc.root, path: e.path || joinPath(dir, e.name) });
      return;
    }
    setLook(e);
  };

  const selectOne = (p: string, ev?: MouseEvent, list: FileTreeEntry[] = visible) => {
    if (ev && (ev.metaKey || ev.ctrlKey)) {
      setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
      setAnchor(p);
      return;
    }
    if (ev?.shiftKey && anchor) {
      const names = list.map((e) => e.path);
      const a = names.indexOf(anchor);
      const b = names.indexOf(p);
      if (a >= 0 && b >= 0) {
        setSelected(names.slice(Math.min(a, b), Math.max(a, b) + 1));
        return;
      }
    }
    setSelected([p]);
    setAnchor(p);
  };

  const byPath = useMemo(() => {
    const m = new Map<string, FileTreeEntry>();
    for (const d of Object.values(dirs)) for (const e of d.entries ?? []) m.set(e.path, e);
    return m;
  }, [dirs]);

  const fail = (err: unknown) =>
    setNotice(err instanceof Error ? err.message : 'That did not work');

  // ---- Actions ----
  const askOrRun = (
    title: string,
    body: string,
    ok: string,
    run: () => Promise<void>,
    ask: boolean,
    danger = false,
  ) => {
    if (ask) setConfirm({ title, body, ok, run, danger });
    else void run().catch(fail);
  };

  const doDelete = (paths: string[]) => {
    if (paths.length === 0) return;
    const one = paths.length === 1;
    const list = paths.map((p) => absOf(loc.root, p)).join('\n');
    setConfirm({
      title: one ? `Delete ${baseName(paths[0]!)}?` : `Delete ${paths.length} items?`,
      body: `This permanently removes:\n${list}`,
      ok: 'Delete',
      danger: true,
      run: async () => {
        await api.deleteFsEntries(projectId, paths);
        setSelected([]);
      },
    });
  };

  const doMove = (paths: string[], targetDir: string) => {
    const moving = paths.filter(
      (p) => p !== targetDir && !targetDir.startsWith(`${p}/`) && parentOf(p) !== targetDir,
    );
    if (moving.length === 0) return;
    const outside =
      moving.some((p) => !insideAProject(loc.root, p)) ||
      !insideAProject(loc.root, joinPath(targetDir, 'x'));
    askOrRun(
      moving.length === 1 ? `Move ${baseName(moving[0]!)}?` : `Move ${moving.length} items?`,
      `To ${absOf(loc.root, targetDir)}\n\nFrom:\n${moving.map((p) => absOf(loc.root, p)).join('\n')}`,
      'Move',
      async () => {
        await api.moveFsEntries(projectId, moving, targetDir);
        setSelected([]);
      },
      outside,
    );
  };

  const commitNaming = async () => {
    if (!naming) return;
    const name = naming.value.trim();
    if (!name || name.includes('/')) {
      setNaming({ ...naming, error: 'Use a name without "/".' });
      return;
    }
    if (naming.mode === 'new') {
      try {
        const made = await api.createFsEntry(projectId, naming.path, name, 'folder');
        setNaming(null);
        setSelected([made.path]);
      } catch (err) {
        setNaming({
          ...naming,
          error: err instanceof Error ? err.message : 'Could not make the folder',
        });
      }
      return;
    }
    const from = naming.path;
    if (name === baseName(from)) {
      setNaming(null);
      return;
    }
    const run = async () => {
      const res = await api.renameFsEntry(projectId, from, name);
      setSelected([res.newPath]);
    };
    setNaming(null);
    askOrRun(
      `Rename ${baseName(from)}?`,
      `${absOf(loc.root, from)}\nbecomes\n${absOf(loc.root, joinPath(parentOf(from), name))}`,
      'Rename',
      run,
      !insideAProject(loc.root, from),
    );
  };

  const uploadFiles = (
    files: Array<{ file: File; relativePath: string }>,
    emptyDirs: string[] = [],
    targetDir = loc.path,
  ) => {
    if (files.length === 0 && emptyDirs.length === 0) return;
    void startUpload({ projectId, targetDir, files, emptyDirs }).then(() =>
      loadDir(loc.root, targetDir),
    );
  };

  const download = (paths: string[]) => {
    if (paths.length > 1) {
      // Several items: one zip, named after the folder they share. Skipped folders only matter with a folder in it.
      const { tops, shared } = selectionZipTops(paths);
      const anyFolder = tops.some((p) => byPath.get(p)?.isDirectory ?? true);
      if (anyFolder) setZipTarget({ path: shared, label: `${tops.length} items`, paths: tops });
      else
        startDownload({
          projectId,
          path: shared,
          paths: tops,
          name: selectionZipNameFor(rootLabel, shared, tops.length),
          zip: true,
          include: [],
        });
      return;
    }
    for (const p of paths) {
      const e = byPath.get(p);
      if (!e) continue;
      if (e.isDirectory) setZipTarget({ path: p, label: e.name });
      else
        startDownload({ projectId, path: p, name: e.name, zip: false, bytesTotal: e.size ?? null });
    }
  };

  const copyPath = (p: string) => {
    void navigator.clipboard?.writeText(absOf(loc.root, p)).catch(() => {});
  };

  // ---- Drag and drop: items onto folders move; files from the computer upload ----
  const onDragStartItem = (ev: DragEvent, e: FileTreeEntry) => {
    const paths = selected.includes(e.path) ? selected : [e.path];
    if (!selected.includes(e.path)) setSelected([e.path]);
    ev.dataTransfer.setData(INTERNAL_DRAG, JSON.stringify({ root: loc.root, paths }));
    ev.dataTransfer.effectAllowed = 'move';
  };
  const dropProps = (targetDir: string, key: string) => ({
    onDragOver: (ev: DragEvent) => {
      const internal = ev.dataTransfer.types.includes(INTERNAL_DRAG);
      const external = ev.dataTransfer.types.includes('Files');
      if (!internal && !external) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.dataTransfer.dropEffect = internal ? 'move' : 'copy';
      if (dropTarget !== key) setDropTarget(key);
    },
    onDragLeave: (ev: DragEvent) => {
      if (!(ev.currentTarget as HTMLElement).contains(ev.relatedTarget as Node))
        setDropTarget((t) => (t === key ? null : t));
    },
    onDrop: (ev: DragEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      setDropTarget(null);
      const internal = ev.dataTransfer.getData(INTERNAL_DRAG);
      if (internal) {
        try {
          const data = JSON.parse(internal) as { root: FilesRootId; paths: string[] };
          if (data.root === loc.root) doMove(data.paths, targetDir);
          else
            setNotice(
              'Moving between Projects and Storage isn’t possible yet: download and upload instead.',
            );
        } catch {
          // ignore
        }
        return;
      }
      const taken = takeDropEntries(ev.dataTransfer);
      void collectDroppedItems(taken).then((items) =>
        uploadFiles(items.files, items.emptyDirs, targetDir),
      );
    },
  });

  // ---- Keyboard ----
  const onKeyDown = (ev: KeyboardEvent) => {
    if (naming || confirm || look) return;
    const target = ev.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
    const list = visible;
    const idx =
      selected.length > 0 ? list.findIndex((e) => e.path === selected[selected.length - 1]) : -1;
    const pick = (i: number) => {
      const e = list[Math.max(0, Math.min(list.length - 1, i))];
      if (e) {
        setSelected([e.path]);
        setAnchor(e.path);
        rootRef.current
          ?.querySelector(`[data-sink-files-item="${CSS.escape(e.path)}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      }
    };
    if (ev.key === 'ArrowDown') pick(idx + (prefs.view === 'icons' ? iconsPerRow : 1));
    else if (ev.key === 'ArrowUp') pick(idx - (prefs.view === 'icons' ? iconsPerRow : 1));
    else if (ev.key === 'ArrowRight' && prefs.view === 'icons') pick(idx + 1);
    else if (ev.key === 'ArrowLeft' && prefs.view === 'icons') pick(idx - 1);
    else if (
      ev.key === 'ArrowRight' &&
      prefs.view === 'columns' &&
      idx >= 0 &&
      list[idx]!.isDirectory
    )
      openEntry(list[idx]!);
    else if (ev.key === 'ArrowLeft' && prefs.view === 'columns' && loc.path)
      go({ root: loc.root, path: parentOf(loc.path) });
    else if (ev.key === 'Enter' && idx >= 0) openEntry(list[idx]!);
    else if (ev.key === ' ' && idx >= 0) setLook(list[idx]!.isDirectory ? null : list[idx]!);
    else if (ev.key === 'F2' && idx >= 0)
      setNaming({ mode: 'rename', path: list[idx]!.path, value: list[idx]!.name });
    else if (
      (ev.key === 'Delete' || (ev.key === 'Backspace' && (ev.metaKey || ev.ctrlKey))) &&
      selected.length > 0
    )
      doDelete(selected);
    else if (ev.key === 'a' && (ev.metaKey || ev.ctrlKey)) setSelected(list.map((e) => e.path));
    else if (ev.key === '[' && (ev.metaKey || ev.ctrlKey)) goBack();
    else if (ev.key === ']' && (ev.metaKey || ev.ctrlKey)) goForward();
    else return;
    ev.preventDefault();
  };

  // ---- Search below the current folder ----
  useEffect(() => {
    const q = filter.trim();
    if (q.length < 2) {
      setFound(null);
      return;
    }
    const t = setTimeout(() => {
      void api
        .findFsFiles(projectId, q, prefs.showHidden)
        .then((res) => {
          const prefix = loc.path ? `${loc.path}/` : '';
          setFound(
            res.paths.filter((p) => p.startsWith(prefix) && parentOf(p) !== loc.path).slice(0, 200),
          );
        })
        .catch(() => setFound(null));
    }, 300);
    return () => clearTimeout(t);
  }, [filter, projectId, loc.path, prefs.showHidden]);

  // ---- Menus ----
  const menuItems: SinkPopupEntry[] = (() => {
    if (!menu) return [];
    const close = (fn: () => void) => () => {
      setMenu(null);
      fn();
    };
    const t = menu.target;
    if (!t) {
      return [
        {
          id: 'new-folder',
          icon: 'folderPlus',
          label: 'New Folder',
          onClick: close(() =>
            setNaming({ mode: 'new', path: loc.path, value: 'untitled folder' }),
          ),
        },
        {
          id: 'upload-files',
          icon: 'upload',
          label: 'Upload Files…',
          onClick: close(() => filePickRef.current?.click()),
        },
        {
          id: 'upload-folder',
          icon: 'upload',
          label: 'Upload Folder…',
          onClick: close(() => folderPickRef.current?.click()),
        },
        {
          id: 'zip-here',
          icon: 'download',
          label: 'Download This Folder as Zip',
          onClick: close(() =>
            setZipTarget({ path: loc.path, label: loc.path ? baseName(loc.path) : rootLabel }),
          ),
        },
        {
          id: 'copy-path',
          icon: 'copy',
          label: 'Copy Path',
          onClick: close(() => copyPath(loc.path)),
        },
        {
          id: 'hidden',
          icon: 'eye',
          label: prefs.showHidden ? 'Hide Hidden Files' : 'Show Hidden Files',
          onClick: close(() => setPrefs({ showHidden: !prefs.showHidden })),
        },
      ];
    }
    const targets = selected.includes(t.path) ? selected : [t.path];
    const multi = targets.length > 1;
    const items: SinkPopupEntry[] = [];
    if (!multi)
      items.push({
        id: 'open',
        icon: t.isDirectory ? 'folder' : 'eye',
        label: t.isDirectory ? 'Open' : 'Quick Look',
        onClick: close(() => openEntry(t)),
      });
    items.push({
      id: 'download',
      icon: 'download',
      label: multi
        ? `Download ${targets.length} Items as Zip`
        : t.isDirectory
          ? 'Download as Zip'
          : 'Download',
      onClick: close(() => download(targets)),
    });
    if (!multi) {
      items.push({
        id: 'rename',
        icon: 'pencil',
        label: 'Rename',
        onClick: close(() => setNaming({ mode: 'rename', path: t.path, value: t.name })),
      });
      items.push({
        id: 'copy-path',
        icon: 'copy',
        label: 'Copy Path',
        onClick: close(() => copyPath(t.path)),
      });
    }
    items.push({
      id: 'delete',
      icon: 'trash',
      label: multi ? `Delete ${targets.length} Items` : 'Delete',
      danger: true,
      onClick: close(() => doDelete(targets)),
    });
    return items;
  })();

  // ---- Layout ----
  const showPlaces = width >= 560;
  const iconTile = 108;
  const contentWidth = Math.max(120, width - (showPlaces ? 176 : 0) - 20);
  const iconsPerRow = Math.max(1, Math.floor(contentWidth / iconTile));

  const crumbs = useMemo(() => {
    const segs = loc.path.split('/').filter(Boolean);
    return [
      { label: rootLabel, path: '' },
      ...segs.map((s, i) => ({ label: s, path: segs.slice(0, i + 1).join('/') })),
    ];
  }, [loc.path, rootLabel]);

  const viewTabs = (['icons', 'list', 'columns'] as const).map((v) => ({
    id: v,
    label: v === 'icons' ? 'Icons' : v === 'list' ? 'List' : 'Columns',
    icon: (v === 'icons' ? 'grid' : v === 'list' ? 'list' : 'columns') as SinkIconName,
    selected: prefs.view === v,
  }));

  const placeActive = (pl: FilesPlace) =>
    pl.root === loc.root &&
    (pl.path === loc.path || (pl.path !== '' && loc.path.startsWith(`${pl.path}/`)));
  const bestPlace = places.filter(placeActive).sort((a, b) => b.path.length - a.path.length)[0];

  const itemCommon = (e: FileTreeEntry, list: FileTreeEntry[]) => ({
    'data-sink-files-item': e.path,
    'data-selected': selected.includes(e.path) ? '' : undefined,
    draggable: e.link !== 'outside',
    onDragStart: (ev: DragEvent) => onDragStartItem(ev, e),
    onClick: (ev: MouseEvent) => {
      ev.stopPropagation();
      selectOne(e.path, ev, list);
    },
    onDoubleClick: () => openEntry(e),
    onContextMenu: (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!selected.includes(e.path)) setSelected([e.path]);
      setMenu({ x: ev.clientX, y: ev.clientY, target: e });
    },
    title: e.link === 'outside' ? `${e.name}: leads outside Projects and Storage` : e.name,
  });

  const selBg = (e: FileTreeEntry, key = e.path) =>
    dropTarget === `dir:${key}`
      ? 'var(--accent)'
      : selected.includes(e.path)
        ? 'var(--surface-4)'
        : 'transparent';

  const renderName = (e: FileTreeEntry, style: CSSProperties) =>
    naming?.mode === 'rename' && naming.path === e.path ? (
      <input
        autoFocus
        data-sink-files-rename=""
        value={naming.value}
        onChange={(ev) => setNaming({ ...naming, value: ev.target.value, error: undefined })}
        onKeyDown={(ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') void commitNaming();
          if (ev.key === 'Escape') setNaming(null);
        }}
        onBlur={() => void commitNaming()}
        onClick={(ev) => ev.stopPropagation()}
        style={{
          ...style,
          font: 'inherit',
          fontSize: 12,
          color: 'var(--text-1)',
          background: 'var(--surface-1)',
          border: '1px solid var(--accent)',
          borderRadius: 4,
          padding: '1px 4px',
          minWidth: 0,
          width: '100%',
        }}
      />
    ) : (
      <span style={style}>{e.name}</span>
    );

  const emptyOrError = (d: DirState | undefined, inColumn = false) => {
    if (!d)
      return <div style={{ padding: 16, color: 'var(--text-3)', fontSize: 12 }}>Loading…</div>;
    if (d.error)
      return <div style={{ padding: 16, color: 'var(--failed)', fontSize: 12 }}>{d.error}</div>;
    if ((d.entries ?? []).length === 0 && !inColumn)
      return (
        <div style={{ flex: 1, display: 'flex', minHeight: 160 }}>
          <SinkEmptyState
            title={filter ? 'Nothing matches' : 'This folder is empty'}
            line={filter ? `No names with “${filter}” here.` : 'Drop files here to upload them.'}
          />
        </div>
      );
    return null;
  };

  // Icons view (virtualized by rows).
  const iconsScrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(400);
  useEffect(() => {
    const el = iconsScrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, [prefs.view]);
  useEffect(() => {
    iconsScrollRef.current?.scrollTo({ top: 0 });
    setScrollTop(0);
  }, [loc.root, loc.path, prefs.view]);
  // Columns: keep the newest column (and a chosen file's preview) in view.
  useEffect(() => {
    if (prefs.view !== 'columns') return;
    const el = iconsScrollRef.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  }, [prefs.view, loc.path, selected, dirs]);

  const ICON_ROW = 112;
  const LIST_ROW = 26;
  const windowOf = (rowH: number, count: number) => {
    const first = Math.max(0, Math.floor(scrollTop / rowH) - 4);
    const last = Math.min(count, Math.ceil((scrollTop + viewH) / rowH) + 4);
    return { first, last };
  };

  const renderIcons = () => {
    const rows = Math.ceil(visible.length / iconsPerRow);
    const { first, last } = windowOf(ICON_ROW, rows);
    const cells: ReactNode[] = [];
    for (let r = first; r < last; r += 1) {
      for (let c = 0; c < iconsPerRow; c += 1) {
        const e = visible[r * iconsPerRow + c];
        if (!e) break;
        const dir = e.isDirectory && e.link === undefined;
        cells.push(
          <div
            key={e.path}
            {...itemCommon(e, visible)}
            {...(dir ? dropProps(e.path, `dir:${e.path}`) : {})}
            style={{
              position: 'absolute',
              top: r * ICON_ROW,
              left: c * iconTile,
              width: iconTile - 8,
              height: ICON_ROW - 8,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 4,
              padding: '6px 4px',
              boxSizing: 'border-box',
              borderRadius: 'var(--radius-10)',
              background: selBg(e),
              cursor: 'default',
              opacity: e.link === 'outside' ? 0.5 : 1,
            }}
          >
            <div style={{ position: 'relative' }}>
              <Thumb entry={e} projectId={projectId} size={60} />
              {e.link && e.link !== 'outside' ? (
                <span
                  style={{
                    position: 'absolute',
                    right: 2,
                    bottom: 4,
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    background: 'var(--surface-1)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <SinkIcon icon="external" size={10} color="var(--text-2)" />
                </span>
              ) : null}
            </div>
            {renderName(e, {
              fontSize: 12,
              lineHeight: '15px',
              color: 'var(--text-1)',
              textAlign: 'center',
              wordBreak: 'break-word',
              overflow: 'hidden',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              maxWidth: '100%',
            })}
          </div>,
        );
      }
    }
    return (
      <div style={{ position: 'relative', height: rows * ICON_ROW, minHeight: '100%' }}>
        {cells}
      </div>
    );
  };

  const sortHeader = (key: SortKey, label: string, style: CSSProperties) => (
    <button
      type="button"
      data-sink-files-sort={key}
      onClick={() =>
        prefs.sort === key
          ? setPrefs({ desc: !prefs.desc })
          : setPrefs({ sort: key, desc: key === 'date' || key === 'size' })
      }
      style={{
        all: 'unset',
        cursor: 'default',
        fontSize: 11,
        fontWeight: 600,
        color: prefs.sort === key ? 'var(--text-1)' : 'var(--text-3)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        ...style,
      }}
    >
      {label}
      {prefs.sort === key ? (prefs.desc ? ' ↓' : ' ↑') : ''}
    </button>
  );

  const listCols =
    contentWidth >= 620
      ? 'minmax(0, 1fr) 170px 80px 120px'
      : contentWidth >= 420
        ? 'minmax(0, 1fr) 150px 70px'
        : 'minmax(0, 1fr) 70px';
  const renderList = () => {
    const { first, last } = windowOf(LIST_ROW, visible.length);
    const rows: ReactNode[] = [];
    for (let i = first; i < last; i += 1) {
      const e = visible[i]!;
      const dir = e.isDirectory && e.link === undefined;
      rows.push(
        <div
          key={e.path}
          {...itemCommon(e, visible)}
          {...(dir ? dropProps(e.path, `dir:${e.path}`) : {})}
          style={{
            position: 'absolute',
            top: i * LIST_ROW,
            left: 0,
            right: 0,
            height: LIST_ROW - 2,
            display: 'grid',
            gridTemplateColumns: listCols,
            alignItems: 'center',
            columnGap: 12,
            padding: '0 8px',
            borderRadius: 6,
            background: selBg(e) === 'transparent' && i % 2 === 1 ? 'var(--surface-2)' : selBg(e),
            fontSize: 12,
            color: 'var(--text-1)',
            opacity: e.link === 'outside' ? 0.5 : 1,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <SinkIcon icon={entryIcon(e)} size={15} color="var(--text-3)" />
            {renderName(e, {
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            })}
            {e.link && e.link !== 'outside' ? (
              <SinkIcon icon="external" size={11} color="var(--text-3)" />
            ) : null}
          </span>
          {contentWidth >= 420 ? (
            <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden' }}>
              {formatDate(e.mtimeMs)}
            </span>
          ) : null}
          <span style={{ color: 'var(--text-3)', textAlign: 'right', whiteSpace: 'nowrap' }}>
            {e.isDirectory ? '—' : formatSize(e.size)}
          </span>
          {contentWidth >= 620 ? (
            <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden' }}>
              {kindOf(e)}
            </span>
          ) : null}
        </div>,
      );
    }
    return (
      <div style={{ position: 'relative', height: visible.length * LIST_ROW, minHeight: '100%' }}>
        {rows}
      </div>
    );
  };

  const renderColumns = () => {
    const cols: ReactNode[] = [];
    shownPaths.forEach((p, level) => {
      const d = dirs[keyOf(loc.root, p)];
      const nextPath = shownPaths[level + 1];
      const isLast = level === shownPaths.length - 1;
      const list = isLast ? visible : sortEntries(d?.entries ?? [], prefs.sort, prefs.desc);
      cols.push(
        <div
          key={p || '/'}
          data-sink-files-column={p}
          {...dropProps(p, `col:${p}`)}
          onClick={() => {
            if (!isLast) go({ root: loc.root, path: p });
            else setSelected([]);
          }}
          onContextMenu={(ev) => {
            ev.preventDefault();
            if (!isLast) go({ root: loc.root, path: p });
            setMenu({ x: ev.clientX, y: ev.clientY, target: null });
          }}
          className={dropTarget === `col:${p}` ? undefined : 'sink-soft-edges'}
          style={{
            width: 220,
            flex: 'none',
            overflowY: 'auto',
            borderRight: '1px solid var(--stroke-1)',
            padding: 4,
            boxSizing: 'border-box',
            background: dropTarget === `col:${p}` ? 'var(--surface-3)' : 'transparent',
          }}
        >
          {emptyOrError(d, true)}
          {list.map((e) => {
            const open = nextPath !== undefined && e.path === nextPath;
            const dir = e.isDirectory && e.link === undefined;
            return (
              <div
                key={e.path}
                {...itemCommon(e, list)}
                {...(dir ? dropProps(e.path, `dir:${e.path}`) : {})}
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (e.isDirectory && !(ev.metaKey || ev.ctrlKey || ev.shiftKey)) {
                    openEntry(e);
                    return;
                  }
                  if (!isLast) go({ root: loc.root, path: p });
                  selectOne(e.path, ev, list);
                }}
                style={{
                  height: 24,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '0 6px',
                  borderRadius: 6,
                  fontSize: 12,
                  color: 'var(--text-1)',
                  background: open ? 'var(--surface-4)' : selBg(e),
                  opacity: e.link === 'outside' ? 0.5 : 1,
                }}
              >
                <SinkIcon icon={entryIcon(e)} size={14} color="var(--text-3)" />
                {renderName(e, {
                  flex: 1,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  minWidth: 0,
                })}
                {e.isDirectory ? <SinkIcon icon="forward" size={11} color="var(--text-3)" /> : null}
              </div>
            );
          })}
        </div>,
      );
    });
    // A chosen file shows in a last column, larger.
    const pickedFile = selected.length === 1 ? byPath.get(selected[0]!) : undefined;
    if (pickedFile && !pickedFile.isDirectory) {
      cols.push(
        <div
          key="preview"
          data-sink-files-preview=""
          style={{
            width: 260,
            flex: 'none',
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <Thumb entry={pickedFile} projectId={projectId} size={200} />
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-1)',
              textAlign: 'center',
              wordBreak: 'break-word',
            }}
          >
            {pickedFile.name}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-3)', textAlign: 'center' }}>
            {kindOf(pickedFile)} · {formatSize(pickedFile.size)}
            <br />
            Modified {formatDate(pickedFile.mtimeMs)}
          </div>
        </div>,
      );
    }
    return cols;
  };

  const foundEntries = found?.map(
    (p) =>
      byPath.get(p) ??
      ({
        name: baseName(p),
        path: p,
        isDirectory: false,
        isHidden: baseName(p).startsWith('.'),
        isIgnored: false,
      } as FileTreeEntry),
  );

  return (
    <div
      ref={rootRef}
      data-sink-files-panel=""
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        minWidth: 0,
        minHeight: 0,
        outline: 'none',
        overflow: 'hidden',
      }}
    >
      {showPlaces ? (
        <nav
          aria-label="Places"
          data-sink-files-places=""
          className="sink-soft-edges"
          style={{
            width: 176,
            flex: 'none',
            padding: `12px 8px 12px ${PANEL_PAD}`,
            boxSizing: 'border-box',
            borderRight: '1px solid var(--stroke-1)',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <div
            style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', padding: '0 8px 6px' }}
          >
            Places
          </div>
          {places.map((pl) => {
            const active = bestPlace?.id === pl.id;
            return (
              <button
                key={pl.id}
                type="button"
                data-sink-files-place={pl.id}
                {...dropProps(pl.path, `place:${pl.id}`)}
                onClick={() => go({ root: pl.root, path: pl.path })}
                style={{
                  all: 'unset',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 'var(--radius-10)',
                  fontSize: 13,
                  color: 'var(--text-1)',
                  background:
                    dropTarget === `place:${pl.id}`
                      ? 'var(--accent)'
                      : active
                        ? 'var(--surface-4)'
                        : 'transparent',
                  cursor: 'default',
                }}
              >
                <SinkIcon
                  icon={pl.icon as SinkIconName}
                  size={15}
                  color={active ? 'var(--accent)' : 'var(--text-3)'}
                />
                <span
                  style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                >
                  {pl.label}
                </span>
              </button>
            );
          })}
        </nav>
      ) : null}

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {/* Toolbar */}
        <div
          data-sink-files-toolbar=""
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: `8px calc(${PANEL_PAD} + ${CLOSE_ROOM}) 6px ${padAfter(showPlaces)}`,
            minWidth: 0,
            flexWrap: 'wrap',
          }}
        >
          <SinkIconButton
            icon="back"
            size="S"
            label="Back"
            disabled={back.length === 0}
            onClick={goBack}
            data-sink-files-back=""
          />
          <SinkIconButton
            icon="forward"
            size="S"
            label="Forward"
            disabled={forward.length === 0}
            onClick={goForward}
            data-sink-files-forward=""
          />
          <div
            data-sink-files-path=""
            style={{
              flex: 1,
              minWidth: 80,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              overflow: 'hidden',
              fontSize: 13,
            }}
          >
            {crumbs.map((c, i) => (
              <span
                key={c.path || '/'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  minWidth: 0,
                  flexShrink: i === crumbs.length - 1 ? 0 : 1,
                }}
              >
                {i > 0 ? <SinkIcon icon="forward" size={10} color="var(--text-3)" /> : null}
                <button
                  type="button"
                  data-sink-files-crumb={c.path}
                  {...dropProps(c.path, `crumb:${c.path}`)}
                  onClick={() => go({ root: loc.root, path: c.path })}
                  title={absOf(loc.root, c.path)}
                  style={{
                    all: 'unset',
                    padding: '2px 6px',
                    borderRadius: 6,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    color: i === crumbs.length - 1 ? 'var(--text-1)' : 'var(--text-3)',
                    fontWeight: i === crumbs.length - 1 ? 600 : 400,
                    background: dropTarget === `crumb:${c.path}` ? 'var(--accent)' : 'transparent',
                    cursor: 'default',
                  }}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </div>
          <div style={{ width: width < 760 ? 120 : width < 1000 ? 150 : 180, flex: 'none' }}>
            <SinkTextField
              kind="field"
              icon="search"
              value={filter}
              onChange={setFilter}
              placeholder="Search"
            />
          </div>
          <SinkTabs
            kind="sidebar"
            items={viewTabs}
            onSelect={(id) => setPrefs({ view: id as ViewKind })}
            ariaLabel="View as"
          />
          <SinkIconButton
            icon="folderPlus"
            size="S"
            label="New Folder"
            onClick={() => setNaming({ mode: 'new', path: loc.path, value: 'untitled folder' })}
            data-sink-files-new-folder=""
          />
          <SinkIconButton
            icon="upload"
            size="S"
            label="Upload"
            onClick={(ev) => setUploadAnchor(ev.currentTarget)}
            data-sink-files-upload=""
          />
          <SinkIconButton
            icon="download"
            size="S"
            label={
              selected.length > 1
                ? `Download ${selected.length} Items as Zip`
                : selected.length > 0
                  ? 'Download'
                  : 'Download This Folder as Zip'
            }
            onClick={() =>
              selected.length > 0
                ? download(selected)
                : setZipTarget({ path: loc.path, label: loc.path ? baseName(loc.path) : rootLabel })
            }
            data-sink-files-download=""
          />
          <SinkIconButton
            icon="more"
            size="S"
            label="More"
            onClick={(ev) => setMoreAnchor(ev.currentTarget)}
            data-sink-files-more=""
          />
        </div>

        {/* List view's column names: outside the scrolling area, so they never move and never cover the first row.
            Same gutter as the list below, so the names stay over their columns when a scroll bar takes room. */}
        {prefs.view === 'list' && !foundEntries ? (
          <div
            data-sink-files-list-header=""
            style={{
              flex: 'none',
              overflow: 'hidden',
              scrollbarGutter: 'stable',
              padding: `4px ${PANEL_PAD} 0 ${padAfter(showPlaces)}`,
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: listCols,
                columnGap: 12,
                padding: '0 8px 6px',
              }}
            >
              {sortHeader('name', 'Name', {})}
              {contentWidth >= 420 ? sortHeader('date', 'Date Modified', {}) : null}
              {sortHeader('size', 'Size', { textAlign: 'right' })}
              {contentWidth >= 620 ? sortHeader('kind', 'Kind', {}) : null}
            </div>
          </div>
        ) : null}

        {/* Content */}
        <div
          ref={iconsScrollRef}
          // Columns scroll one by one; the frame of a drop target stays whole.
          className={
            prefs.view === 'columns' || dropTarget === 'here' ? undefined : 'sink-soft-edges'
          }
          data-sink-files-content={prefs.view}
          {...(prefs.view !== 'columns' ? dropProps(loc.path, `here`) : {})}
          onScroll={(ev) => setScrollTop((ev.target as HTMLDivElement).scrollTop)}
          onClick={() => setSelected([])}
          onContextMenu={(ev) => {
            ev.preventDefault();
            setSelected([]);
            setMenu({ x: ev.clientX, y: ev.clientY, target: null });
          }}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: prefs.view === 'columns' ? 'hidden' : 'auto',
            overflowX: prefs.view === 'columns' ? 'auto' : 'hidden',
            overscrollBehavior: 'contain',
            scrollbarGutter: prefs.view === 'list' && !foundEntries ? 'stable' : undefined,
            display: prefs.view === 'columns' ? 'flex' : 'block',
            padding:
              prefs.view === 'columns'
                ? 0
                : prefs.view === 'list' && !foundEntries
                  ? `2px ${PANEL_PAD} 8px ${padAfter(showPlaces)}`
                  : `4px ${PANEL_PAD} 8px ${padAfter(showPlaces)}`,
            boxSizing: 'border-box',
            outline: dropTarget === 'here' ? '2px solid var(--accent)' : 'none',
            outlineOffset: -2,
            borderTop: prefs.view === 'columns' ? '1px solid var(--stroke-1)' : undefined,
          }}
        >
          {foundEntries ? (
            <div data-sink-files-found="">
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'var(--text-3)',
                  padding: '6px 4px',
                }}
              >
                {visible.length} here · {foundEntries.length}{' '}
                {foundEntries.length === 1 ? 'match' : 'matches'} in folders below
              </div>
              {[...visible, ...foundEntries].map((e) => (
                <div
                  key={`f:${e.path}`}
                  {...itemCommon(e, [...visible, ...foundEntries])}
                  onDoubleClick={() =>
                    byPath.has(e.path)
                      ? openEntry(e)
                      : go({ root: loc.root, path: parentOf(e.path) })
                  }
                  style={{
                    height: 26,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '0 8px',
                    borderRadius: 6,
                    fontSize: 12,
                    color: 'var(--text-1)',
                    background: selBg(e),
                  }}
                >
                  <SinkIcon icon={entryIcon(e)} size={15} color="var(--text-3)" />
                  <span style={{ whiteSpace: 'nowrap' }}>{e.name}</span>
                  <span
                    style={{
                      color: 'var(--text-3)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {parentOf(e.path) || rootLabel}
                  </span>
                </div>
              ))}
            </div>
          ) : prefs.view === 'columns' ? (
            renderColumns()
          ) : (
            <>{emptyOrError(current) ?? (prefs.view === 'icons' ? renderIcons() : renderList())}</>
          )}
        </div>

        {/* Status line */}
        <div
          data-sink-files-status=""
          style={{
            height: 26,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '0 12px',
            fontSize: 11,
            color: notice ? 'var(--warning)' : 'var(--text-3)',
            borderTop: '1px solid var(--stroke-1)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          {notice ? (
            <>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                style={{ all: 'unset', color: 'var(--text-3)', cursor: 'default' }}
              >
                Dismiss
              </button>
            </>
          ) : (
            <span>
              {visible.length} {visible.length === 1 ? 'item' : 'items'}
              {selected.length > 0 ? ` · ${selected.length} selected` : ''}
              {selected.length > 0
                ? ` · ${formatSize(selected.reduce((n, p) => n + (byPath.get(p)?.size ?? 0), 0))}`
                : ''}
            </span>
          )}
        </div>
      </div>

      {/* Pickers for Upload */}
      <input
        ref={filePickRef}
        type="file"
        multiple
        hidden
        data-sink-files-pick-files=""
        onChange={(ev) => {
          const files = Array.from(ev.target.files ?? []).map((file) => ({
            file,
            relativePath: file.name,
          }));
          ev.target.value = '';
          uploadFiles(files);
        }}
      />
      <input
        ref={folderPickRef}
        type="file"
        multiple
        hidden
        data-sink-files-pick-folder=""
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(ev) => {
          const files = Array.from(ev.target.files ?? []).map((file) => ({
            file,
            relativePath: file.webkitRelativePath || file.name,
          }));
          ev.target.value = '';
          uploadFiles(files);
        }}
      />

      {uploadAnchor ? (
        <SinkPopup
          anchor={uploadAnchor}
          width={200}
          ariaLabel="Upload"
          onClose={() => setUploadAnchor(null)}
          items={[
            {
              id: 'files',
              icon: 'file',
              label: 'Upload Files…',
              onClick: () => {
                setUploadAnchor(null);
                filePickRef.current?.click();
              },
            },
            {
              id: 'folder',
              icon: 'folder',
              label: 'Upload Folder…',
              onClick: () => {
                setUploadAnchor(null);
                folderPickRef.current?.click();
              },
            },
          ]}
        />
      ) : null}

      {moreAnchor ? (
        <SinkPopup
          anchor={moreAnchor}
          width={220}
          ariaLabel="More"
          onClose={() => setMoreAnchor(null)}
          items={[
            { type: 'section', label: 'Sort by' },
            ...(['name', 'date', 'size', 'kind'] as const).map((k) => ({
              id: `sort-${k}`,
              label:
                k === 'name'
                  ? 'Name'
                  : k === 'date'
                    ? 'Date Modified'
                    : k === 'size'
                      ? 'Size'
                      : 'Kind',
              chosen: prefs.sort === k,
              role: 'menuitemradio' as const,
              onClick: () => setPrefs({ sort: k }),
            })),
            {
              id: 'desc',
              label: prefs.desc ? 'Descending' : 'Ascending',
              icon: 'collapse' as SinkIconName,
              onClick: () => setPrefs({ desc: !prefs.desc }),
            },
            { type: 'section', label: 'Show' },
            {
              id: 'hidden',
              label: 'Hidden Files',
              chosen: prefs.showHidden,
              role: 'menuitemcheckbox' as const,
              onClick: () => setPrefs({ showHidden: !prefs.showHidden }),
            },
          ]}
        />
      ) : null}

      {menu ? (
        <div
          style={{
            position: 'fixed',
            left: Math.min(menu.x, window.innerWidth - 240),
            top: Math.min(menu.y, window.innerHeight - 300),
            zIndex: 450,
          }}
        >
          <SinkPopup
            width={224}
            ariaLabel="File actions"
            onClose={() => setMenu(null)}
            items={menuItems}
          />
        </div>
      ) : null}

      <SinkDialog
        open={naming?.mode === 'new'}
        kind="field"
        width={360}
        title="New Folder"
        body={`In ${absOf(loc.root, naming?.path ?? loc.path)}`}
        field={
          naming?.mode === 'new'
            ? {
                value: naming.value,
                onChange: (v) => setNaming({ ...naming, value: v, error: undefined }),
                error: naming.error,
                autoFocus: true,
                label: 'Name',
              }
            : undefined
        }
        okLabel="Create"
        onCancel={() => setNaming(null)}
        onConfirm={() => void commitNaming()}
      />

      <SinkDialog
        open={Boolean(confirm)}
        kind={confirm?.danger ? 'delete' : 'confirm'}
        danger={confirm?.danger}
        width={440}
        title={confirm?.title ?? ''}
        body={
          <span
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
            data-sink-files-confirm=""
          >
            {confirm?.body}
          </span>
        }
        okLabel={confirm?.ok}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (c) void c.run().catch(fail);
        }}
      />

      {zipTarget ? (
        <DownloadZipDialog
          folderLabel={zipTarget.label}
          onCancel={() => setZipTarget(null)}
          onDownload={(include) => {
            const t = zipTarget;
            setZipTarget(null);
            startDownload({
              projectId,
              path: t.path,
              ...(t.paths ? { paths: t.paths } : {}),
              name: t.paths
                ? selectionZipNameFor(rootLabel, t.path, t.paths.length)
                : `${t.label}.zip`,
              zip: true,
              include,
            });
          }}
        />
      ) : null}

      {look ? (
        <QuickLook
          entry={look}
          projectId={projectId}
          onClose={() => setLook(null)}
          onDownload={() => download([look.path])}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quick Look: a file shown over the Panel (image, PDF, text), or its details.
// ---------------------------------------------------------------------------

function QuickLook({
  entry,
  projectId,
  onClose,
  onDownload,
}: {
  entry: FileTreeEntry;
  projectId: string;
  onClose: () => void;
  onDownload: () => void;
}) {
  const raw = api.getFsRawUrl(projectId, entry.path);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!isText(entry) || (entry.size ?? 0) > 1024 * 1024) return;
    let live = true;
    void fetch(raw, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        if (live) setText(t);
      })
      .catch((err) => {
        if (live) reportError('Could not show this file', err);
      });
    return () => {
      live = false;
    };
  }, [entry, raw]);
  useEffect(() => {
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape' || ev.key === ' ') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  let body: ReactNode;
  if (isImage(entry))
    body = (
      <img
        src={raw}
        alt={entry.name}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
      />
    );
  else if (extOf(entry.name) === 'pdf')
    body = (
      <iframe
        title={entry.name}
        src={raw}
        style={{ width: '100%', height: '100%', border: 0, background: 'white' }}
      />
    );
  else if (text !== null)
    body = (
      <pre
        style={{
          margin: 0,
          width: '100%',
          height: '100%',
          overflow: 'auto',
          fontFamily: 'var(--font-mono)',
          fontSize: 12,
          color: 'var(--text-1)',
          whiteSpace: 'pre-wrap',
        }}
      >
        {text}
      </pre>
    );
  else
    body = (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          color: 'var(--text-3)',
          fontSize: 13,
        }}
      >
        <SinkIcon icon={entryIcon(entry)} size={64} color="var(--text-3)" />
        {kindOf(entry)} · {formatSize(entry.size)}
      </div>
    );
  return (
    <div
      data-sink-files-quicklook=""
      onClick={onClose}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 20,
        background: 'var(--overlay-dim)',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        boxSizing: 'border-box',
      }}
    >
      <div
        onClick={(ev) => ev.stopPropagation()}
        style={{
          width: '100%',
          height: '100%',
          maxWidth: 1100,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--surface-3)',
          borderRadius: 'var(--radius-16)',
          overflow: 'hidden',
          boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 8px 16px' }}
        >
          <span
            style={{
              flex: 1,
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-1)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {entry.name}
          </span>
          <SinkIconButton icon="download" size="S" label="Download" onClick={onDownload} />
          <SinkIconButton
            icon="x"
            size="S"
            label="Close"
            onClick={onClose}
            data-sink-files-quicklook-close=""
          />
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            placeItems: 'center',
            padding: 12,
            boxSizing: 'border-box',
          }}
        >
          {body}
        </div>
      </div>
    </div>
  );
}
