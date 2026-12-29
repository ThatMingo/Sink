import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  canRevealPanel,
  type Project,
  type SinkSettings,
  type UpdateSettingsRequest,
} from '@sink/shared';
import {
  canOpenInCodeEditorFromPreview,
  classifyPreviewFile,
  computePreviewViewportScale,
  extractRtfPlainText,
  isSinkMachineAddress,
  normalizeLocalPreviewUrl,
  parseCsvRows,
  PREVIEW_PRESET_WIDTHS,
  type PreviewDocumentKind,
  type PreviewViewportPreset,
} from '../lib/preview-utils';
import { api } from '../state/api';
import { useSink } from '../state/store';
import {
  askAgentSnippetTopic,
  consumePendingOpenPreview,
  fsChangedTopic,
  openFileChangedTopic,
  openPreviewTopic,
  requestOpenFile,
  type PreviewTargetRequest,
} from '../state/workspace-events';
import { useEditLayout } from './layout/EditLayoutContext';
import { Markdown } from './Markdown';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPill,
  SinkPopup,
  SinkTextField,
  SinkTooltip,
  type SinkPopupEntry,
} from './primitives';
import { CLOSE_ROOM, PANEL_PAD } from './panelPadding';
import { saveSetting } from '../lib/save-setting';

export interface PreviewPanelProps {
  project: Project | null;
  settings: SinkSettings;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
}

type PreviewTarget =
  | { kind: 'empty' }
  | { kind: 'web'; url: string }
  | {
      kind: 'file';
      projectId: string;
      path: string;
      docKind: PreviewDocumentKind;
      /** The web page shown before the document: closing the document shows it again. */
      pageBefore: string | null;
    };

/**
 * What Preview shows lives outside the Panel: a Panel that turns into an icon, goes behind a tab or is moved draws
 * nothing and is mounted again later (LAYOUT.md), and it must come back showing the same page or document, at the
 * size remembered for the project (PREVIEW.md).
 */
const remembered: {
  target: PreviewTarget;
  address: string;
  viewportByProject: Record<string, { preset: PreviewViewportPreset; customWidth: number }>;
} = { target: { kind: 'empty' }, address: '', viewportByProject: {} };

const CSV_ROW_HEIGHT = 32;
const CSV_OVERSCAN = 12;
const ZOOM_STEPS = [50, 75, 90, 100, 110, 125, 150, 175, 200];

/** A short fingerprint of a page's text, so a frame is made anew when its content changes. */
function contentKey(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}-${(h >>> 0).toString(36)}`;
}

export function PreviewPanel({ project, settings, onUpdateSettings }: PreviewPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;

  const [target, setTarget] = useState<PreviewTarget>(() => remembered.target);
  const [addressInput, setAddressInput] = useState(() => remembered.address);
  useEffect(() => {
    remembered.target = target;
  }, [target]);
  useEffect(() => {
    remembered.address = addressInput;
  }, [addressInput]);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Per-project remembered web/HTML viewport size (`PREVIEW.md` lines 28–31)
  const [viewportByProject, setViewportByProject] = useState<
    Record<string, { preset: PreviewViewportPreset; customWidth: number }>
  >(() => remembered.viewportByProject);
  useEffect(() => {
    remembered.viewportByProject = viewportByProject;
  }, [viewportByProject]);
  const projectKey = projectId ?? '__global__';
  const viewport = viewportByProject[projectKey] ?? { preset: 'fit' as const, customWidth: 1024 };

  const [sizeMenuOpen, setSizeMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [customWidthDialogOpen, setCustomWidthDialogOpen] = useState(false);
  const [customWidthDraft, setCustomWidthDraft] = useState('1024');

  // Document content state
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string>('');
  const [docxHtml, setDocxHtml] = useState<string>('');
  const [svgBlobUrl, setSvgBlobUrl] = useState<string | null>(null);

  // CSV virtualization state (`PREVIEW.md` line 12)
  const [csvScrollTop, setCsvScrollTop] = useState(0);
  const [csvViewportHeight, setCsvViewportHeight] = useState(400);

  // Web viewport container width measurement for scaling (`PREVIEW.md` line 30)
  const webContainerRef = useRef<HTMLDivElement | null>(null);
  const [webContainerWidth, setWebContainerWidth] = useState(520);

  // Right-click Ask Agent selection menu (`PREVIEW.md` line 18)
  const [askMenu, setAskMenu] = useState<{ x: number; y: number; text: string } | null>(null);

  const zoom = settings.modules.preview.zoom || 100;
  const autoReload = settings.modules.preview.autoReload;

  const setViewport = useCallback(
    (next: { preset: PreviewViewportPreset; customWidth?: number }) => {
      setViewportByProject((prev) => ({
        ...prev,
        [projectKey]: {
          preset: next.preset,
          customWidth: next.customWidth ?? prev[projectKey]?.customWidth ?? 1024,
        },
      }));
    },
    [projectKey],
  );

  // Handle incoming Open in Preview requests (and queued request if panel just mounted)
  const handlePreviewRequest = useCallback(
    (req: PreviewTargetRequest) => {
      if (req.url) {
        const norm = normalizeLocalPreviewUrl(req.url);
        if ('error' in norm) {
          setAddressError(norm.error);
          return;
        }
        if (!norm.isLocal) {
          window.open(norm.url, '_blank', 'noopener,noreferrer');
          return;
        }
        setAddressInput(norm.display);
        setAddressError(null);
        setTarget({ kind: 'web', url: norm.url });
        setReloadNonce((n) => n + 1);
        return;
      }

      if (req.path) {
        const pid = req.projectId ?? projectId;
        if (!pid) return;
        const docKind = classifyPreviewFile(req.path);
        const { path } = req;
        setTarget((shown) => ({
          kind: 'file',
          projectId: pid,
          path,
          docKind,
          pageBefore:
            shown.kind === 'web' ? shown.url : shown.kind === 'file' ? shown.pageBefore : null,
        }));
        setReloadNonce((n) => n + 1);
      }
    },
    [projectId],
  );

  useEffect(() => {
    const pending = consumePendingOpenPreview();
    if (pending) handlePreviewRequest(pending);
    return openPreviewTopic.subscribe(handlePreviewRequest);
  }, [handlePreviewRequest]);

  // Measure web preview container width for scale-to-fit
  useEffect(() => {
    const el = webContainerRef.current;
    if (!el) return;
    const measure = () => setWebContainerWidth(el.clientWidth || 520);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [target.kind]);

  // A page on Sink's own machine ("localhost") comes through Sink, so it shows the server's page, not one on the
  // browser's computer (PREVIEW.md "Web pages"). Home network addresses load as they are.
  const [frameSrc, setFrameSrc] = useState<{
    url: string;
    src: string | null;
    error: string | null;
  } | null>(null);
  const webUrl = target.kind === 'web' ? target.url : null;
  useEffect(() => {
    if (!webUrl) {
      setFrameSrc(null);
      return;
    }
    if (!isSinkMachineAddress(webUrl)) {
      setFrameSrc({ url: webUrl, src: webUrl, error: null });
      return;
    }
    let active = true;
    setFrameSrc({ url: webUrl, src: null, error: null });
    api.openPreview(webUrl).then(
      (r) => {
        if (active) setFrameSrc({ url: webUrl, src: r.url, error: null });
      },
      (err: unknown) => {
        if (active)
          setFrameSrc({
            url: webUrl,
            src: null,
            error: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      active = false;
    };
  }, [webUrl]);

  // Load document content when target is a file
  useEffect(() => {
    if (target.kind !== 'file') {
      setDocLoading(false);
      setDocError(null);
      return;
    }
    let cancelled = false;
    setDocLoading(true);
    setDocError(null);

    const load = async () => {
      try {
        if (target.docKind === 'docx') {
          const rawUrl = api.getFsRawUrl(target.projectId, target.path);
          const resp = await fetch(rawUrl, { credentials: 'same-origin' });
          if (!resp.ok) throw new Error(`Could not load document (${resp.status})`);
          const arrayBuffer = await resp.arrayBuffer();
          const mammothMod = await import('mammoth');
          const mammoth = mammothMod.default ?? mammothMod;
          const result = await mammoth.convertToHtml({ arrayBuffer });
          if (cancelled) return;
          setDocxHtml(DOMPurify.sanitize(result.value));
          setDocLoading(false);
          return;
        }

        if (target.docKind === 'pdf' || target.docKind === 'image') {
          if (target.path.toLowerCase().endsWith('.svg')) {
            const file = await api.readFsFile(target.projectId, target.path);
            if (cancelled) return;
            const blob = new Blob([file.content ?? ''], { type: 'image/svg+xml' });
            const url = URL.createObjectURL(blob);
            setSvgBlobUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return url;
            });
          }
          setDocLoading(false);
          return;
        }

        // Markdown, HTML, CSV, plain text / RTF
        const file = await api.readFsFile(target.projectId, target.path);
        if (cancelled) return;
        if (file.binary) {
          setDocError('This binary file cannot be shown in Preview.');
        } else if (file.tooLarge) {
          setDocError('This file is too large to preview.');
        } else {
          const raw = file.content ?? '';
          const isRtf = target.path.toLowerCase().endsWith('.rtf');
          setTextContent(isRtf ? extractRtfPlainText(raw) : raw);
        }
        setDocLoading(false);
      } catch (err) {
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : 'Could not load preview.');
          setDocLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [target, reloadNonce]);

  // Revoke SVG blob URL on unmount
  useEffect(() => {
    return () => {
      if (svgBlobUrl) URL.revokeObjectURL(svgBlobUrl);
    };
  }, [svgBlobUrl]);

  const { watchProjectFiles, watchProjectFs } = sink;

  // Watch ONLY the shown document for live updates (`PREVIEW.md` line 13)
  useEffect(() => {
    if (target.kind !== 'file') return;
    const unwatch = watchProjectFiles(target.projectId, [target.path]);

    const unsubOpen = openFileChangedTopic.subscribe((ev) => {
      if (ev.projectId === target.projectId && ev.path === target.path) {
        setReloadNonce((n) => n + 1);
      }
    });
    const unsubFs = fsChangedTopic.subscribe((ev) => {
      if (ev.projectId === target.projectId && ev.paths.includes(target.path)) {
        setReloadNonce((n) => n + 1);
      }
    });
    return () => {
      unwatch();
      unsubOpen();
      unsubFs();
    };
  }, [target, watchProjectFiles]);

  // Auto-reload web page on non-ignored workspace changes (`PREVIEW.md` line 34)
  useEffect(() => {
    if (!autoReload || target.kind !== 'web' || !projectId) return;
    const unwatch = watchProjectFs(projectId);
    const unsub = fsChangedTopic.subscribe((ev) => {
      if (ev.projectId === projectId) {
        setReloadNonce((n) => n + 1);
      }
    });
    return () => {
      unwatch();
      unsub();
    };
  }, [autoReload, target.kind, projectId, watchProjectFs]);

  // After a lost connection nobody says what changed meanwhile: what reloads by itself is loaded once more.
  const connectedBefore = useRef(sink.connectedAgain);
  useEffect(() => {
    if (connectedBefore.current === sink.connectedAgain) return;
    connectedBefore.current = sink.connectedAgain;
    if (target.kind === 'file' || (target.kind === 'web' && autoReload))
      setReloadNonce((n) => n + 1);
  }, [sink.connectedAgain, target.kind, autoReload]);

  // Close Ask Agent context menu on click outside
  useEffect(() => {
    if (!askMenu) return;
    const close = () => setAskMenu(null);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [askMenu]);

  const closeDocument = () => {
    if (target.kind !== 'file') return;
    setZoomMenuOpen(false);
    setTarget(target.pageBefore ? { kind: 'web', url: target.pageBefore } : { kind: 'empty' });
  };

  const handleLoadAddress = useCallback(() => {
    const norm = normalizeLocalPreviewUrl(addressInput);
    if ('error' in norm) {
      setAddressError(norm.error);
      return;
    }
    if (!norm.isLocal) {
      window.open(norm.url, '_blank', 'noopener,noreferrer');
      setAddressError('External web pages open in your browser. Preview shows local addresses.');
      return;
    }
    setAddressError(null);
    setAddressInput(norm.display);
    setTarget({ kind: 'web', url: norm.url });
    setReloadNonce((n) => n + 1);
  }, [addressInput]);

  const changeZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(50, Math.min(200, Math.round(nextZoom)));
      saveSetting(onUpdateSettings, { modules: { preview: { zoom: clamped } } });
    },
    [onUpdateSettings],
  );

  const stepZoom = useCallback(
    (dir: 1 | -1) => {
      if (dir === 1) {
        const higher = ZOOM_STEPS.find((z) => z > zoom);
        changeZoom(higher ?? 200);
      } else {
        const lower = [...ZOOM_STEPS].reverse().find((z) => z < zoom);
        changeZoom(lower ?? 50);
      }
    },
    [zoom, changeZoom],
  );

  const handleDocumentContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (target.kind !== 'file') return;
      const sel = window.getSelection()?.toString().trim() ?? '';
      if (!sel) return;
      e.preventDefault();
      setAskMenu({ x: e.clientX, y: e.clientY, text: sel });
    },
    [target],
  );

  const handleAskAgentSelection = useCallback(() => {
    if (!askMenu || target.kind !== 'file') return;
    const snippet = `From \`${target.path}\`:\n\`\`\`\n${askMenu.text}\n\`\`\``;
    askAgentSnippetTopic.emit({ text: snippet });
    setAskMenu(null);
    edit.revealPanelById('chat');
  }, [askMenu, target, edit]);

  const csvRows = useMemo(() => {
    if (target.kind !== 'file' || target.docKind !== 'csv') return [];
    const delim = target.path.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    return parseCsvRows(textContent, delim);
  }, [target, textContent]);

  const codeEditorEnabled = settings.modules.enabled['code-editor'] !== false;
  const canOpenCodeEditor =
    codeEditorEnabled && canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled);

  const isWebLike = target.kind === 'web' || (target.kind === 'file' && target.docKind === 'html');

  const sizeLabel =
    viewport.preset === 'fit'
      ? 'Fit'
      : viewport.preset === 'phone'
        ? 'Phone'
        : viewport.preset === 'tablet'
          ? 'Tablet'
          : viewport.preset === 'desktop'
            ? 'Desktop'
            : `${viewport.customWidth}px`;

  const sizeMenuItems: SinkPopupEntry[] = [
    {
      id: 'fit',
      label: 'Fit',
      chosen: viewport.preset === 'fit',
      onClick: () => {
        setSizeMenuOpen(false);
        setViewport({ preset: 'fit' });
      },
    },
    {
      id: 'phone',
      label: 'Phone',
      shortcut: '390',
      chosen: viewport.preset === 'phone',
      onClick: () => {
        setSizeMenuOpen(false);
        setViewport({ preset: 'phone' });
      },
    },
    {
      id: 'tablet',
      label: 'Tablet',
      shortcut: '820',
      chosen: viewport.preset === 'tablet',
      onClick: () => {
        setSizeMenuOpen(false);
        setViewport({ preset: 'tablet' });
      },
    },
    {
      id: 'desktop',
      label: 'Desktop',
      shortcut: '1440',
      chosen: viewport.preset === 'desktop',
      onClick: () => {
        setSizeMenuOpen(false);
        setViewport({ preset: 'desktop' });
      },
    },
    {
      id: 'custom',
      label: 'Custom…',
      chosen: viewport.preset === 'custom',
      onClick: () => {
        setSizeMenuOpen(false);
        setCustomWidthDraft(String(viewport.customWidth));
        setCustomWidthDialogOpen(true);
      },
    },
  ];

  const zoomMenuItems: SinkPopupEntry[] = [
    {
      id: 'bigger',
      label: 'Bigger',
      shortcut: '⌘+',
      onClick: () => {
        setZoomMenuOpen(false);
        stepZoom(1);
      },
    },
    {
      id: 'smaller',
      label: 'Smaller',
      shortcut: '⌘−',
      onClick: () => {
        setZoomMenuOpen(false);
        stepZoom(-1);
      },
    },
    {
      id: 'reset',
      label: 'Default Size',
      shortcut: '⌘0',
      onClick: () => {
        setZoomMenuOpen(false);
        changeZoom(100);
      },
    },
  ];

  // Compute scaled frame geometry for Web / HTML preview (`PREVIEW.md` lines 28–30)
  const desiredWidth =
    viewport.preset === 'fit'
      ? null
      : viewport.preset === 'custom'
        ? viewport.customWidth
        : PREVIEW_PRESET_WIDTHS[viewport.preset];
  const viewportScale =
    desiredWidth !== null ? computePreviewViewportScale(desiredWidth, webContainerWidth) : 1;

  const renderWebOrHtmlCanvas = () => {
    const frameKey = `${target.kind === 'web' ? target.url : target.kind === 'file' ? target.path : 'empty'}:${reloadNonce}`;
    const iframe =
      target.kind === 'web' ? (
        frameSrc?.url === target.url && frameSrc.src ? (
          <iframe
            key={frameKey}
            src={frameSrc.src}
            // Audit finding 9: the page can't move Sink's own tab to another page. It is always
            // another origin than Sink, so allow-same-origin only lets it keep its own cookies.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
            title="Web preview"
            style={{ width: '100%', height: '100%', border: 'none', background: '#FFFFFF' }}
          />
        ) : frameSrc?.url === target.url && frameSrc.error ? (
          <SinkEmptyState title="Preview can't show this page" line={frameSrc.error} />
        ) : null
      ) : target.kind === 'file' ? (
        <iframe
          // A new frame for new content: changing srcdoc on a frame that Dockview is moving at the same
          // moment (revealing Preview's place) sometimes left the page blank.
          key={`${frameKey}:${contentKey(textContent)}`}
          srcDoc={textContent}
          sandbox="allow-scripts"
          title={target.path}
          style={{ width: '100%', height: '100%', border: 'none', background: '#FFFFFF' }}
        />
      ) : null;

    if (desiredWidth === null) {
      return (
        <div
          ref={webContainerRef}
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: '#FFFFFF',
            overflow: 'hidden',
          }}
        >
          {iframe}
        </div>
      );
    }

    return (
      <div
        ref={webContainerRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          margin: '0 -10px -10px',
          background: 'var(--surface-1)',
          overflow: 'hidden',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: desiredWidth,
            height: `${100 / viewportScale}%`,
            transform: viewportScale < 1 ? `scale(${viewportScale})` : undefined,
            transformOrigin: 'top center',
            background: '#FFFFFF',
            flexShrink: 0,
          }}
        >
          {iframe}
        </div>
      </div>
    );
  };

  const renderDocumentCanvas = () => {
    if (target.kind !== 'file') return null;

    if (docLoading) {
      return (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-3)',
            fontSize: 13,
          }}
        >
          Loading preview…
        </div>
      );
    }

    if (docError) {
      return (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState title="Unable to preview" line={docError} />
        </div>
      );
    }

    const scale = zoom / 100;

    if (target.docKind === 'pdf') {
      const pdfUrl = `${api.getFsRawUrl(target.projectId, target.path)}&v=${reloadNonce}`;
      return (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            overflow: 'hidden',
          }}
        >
          <iframe
            src={pdfUrl}
            title={target.path}
            style={{ width: '100%', height: '100%', border: 'none' }}
          />
        </div>
      );
    }

    if (target.docKind === 'image') {
      const imgUrl = target.path.toLowerCase().endsWith('.svg')
        ? (svgBlobUrl ?? '')
        : `${api.getFsRawUrl(target.projectId, target.path)}&v=${reloadNonce}`;
      return (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            overflow: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          {imgUrl ? (
            <img
              src={imgUrl}
              alt={target.path}
              style={{
                maxWidth: scale <= 1 ? '100%' : undefined,
                maxHeight: scale <= 1 ? '100%' : undefined,
                transform: scale !== 1 ? `scale(${scale})` : undefined,
                transformOrigin: 'center center',
                borderRadius: 6,
              }}
            />
          ) : null}
        </div>
      );
    }

    if (target.docKind === 'csv') {
      const headerRow = csvRows[0] ?? [];
      const bodyRows = csvRows.slice(1);
      const colCount = Math.max(1, headerRow.length, ...bodyRows.slice(0, 50).map((r) => r.length));
      const totalHeight = bodyRows.length * CSV_ROW_HEIGHT;
      const startIdx = Math.max(0, Math.floor(csvScrollTop / CSV_ROW_HEIGHT) - CSV_OVERSCAN);
      const visibleCount = Math.ceil(csvViewportHeight / CSV_ROW_HEIGHT) + CSV_OVERSCAN * 2;
      const endIdx = Math.min(bodyRows.length, startIdx + visibleCount);
      const colTemplate = `repeat(${colCount}, minmax(100px, 1fr))`;

      return (
        <div
          onContextMenu={handleDocumentContextMenu}
          onScroll={(e) => {
            const el = e.currentTarget;
            setCsvScrollTop(el.scrollTop);
            setCsvViewportHeight(el.clientHeight || 400);
          }}
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            overflow: 'auto',
            fontVariantNumeric: 'tabular-nums',
            fontSize: Math.round(13 * scale),
          }}
        >
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              display: 'grid',
              gridTemplateColumns: colTemplate,
              alignItems: 'center',
              height: CSV_ROW_HEIGHT,
              background: 'var(--surface-3)',
              borderBottom: '1px solid var(--surface-4)',
              fontWeight: 700,
              color: 'var(--text-1)',
            }}
          >
            {Array.from({ length: colCount }, (_, ci) => (
              <span
                key={ci}
                style={{
                  padding: '0 12px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {headerRow[ci] ?? ''}
              </span>
            ))}
          </div>
          <div style={{ position: 'relative', height: totalHeight }}>
            {bodyRows.slice(startIdx, endIdx).map((row, offset) => {
              const rIdx = startIdx + offset;
              return (
                <div
                  key={rIdx}
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: rIdx * CSV_ROW_HEIGHT,
                    height: CSV_ROW_HEIGHT,
                    display: 'grid',
                    gridTemplateColumns: colTemplate,
                    alignItems: 'center',
                    borderBottom: '1px solid var(--surface-3)',
                    color: 'var(--text-2)',
                  }}
                >
                  {Array.from({ length: colCount }, (_, ci) => (
                    <span
                      key={ci}
                      style={{
                        padding: '0 12px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {row[ci] ?? ''}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (target.docKind === 'docx') {
      return (
        <div
          onContextMenu={handleDocumentContextMenu}
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            overflow: 'auto',
            padding: 20,
          }}
        >
          <div
            style={{
              maxWidth: 740,
              margin: '0 auto',
              padding: '28px 32px',
              borderRadius: 'var(--radius-12)',
              background: '#FFFFFF',
              color: '#181818',
              fontSize: `${Math.round(14 * scale)}px`,
              lineHeight: 1.65,
            }}
            dangerouslySetInnerHTML={{ __html: docxHtml }}
          />
        </div>
      );
    }

    if (target.docKind === 'markdown') {
      return (
        <div
          onContextMenu={handleDocumentContextMenu}
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            overflow: 'auto',
            padding: '20px 24px',
            fontSize: `${Math.round(14 * scale)}px`,
          }}
        >
          <Markdown content={textContent} documentHtml />
        </div>
      );
    }

    // Plain text / code / RTF
    return (
      <div
        onContextMenu={handleDocumentContextMenu}
        style={{
          flex: 1,
          minHeight: 0,
          margin: '0 -10px -10px',
          background: 'var(--surface-1)',
          overflow: 'auto',
          padding: '16px 20px',
          fontFamily: 'var(--font-mono)',
          fontSize: `${Math.round(12 * scale)}px`,
          lineHeight: 1.65,
          color: 'var(--text-2)',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {textContent}
      </div>
    );
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {/* Toolbar: Web/HTML mode (`web_bar`) vs Document mode (`doc_bar`) */}
      {target.kind === 'empty' || isWebLike ? (
        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flexShrink: 0,
            paddingRight: CLOSE_ROOM,
          }}
        >
          <SinkTooltip label="Reload">
            <SinkIconButton
              icon="retry"
              size="M"
              label="Reload"
              disabled={target.kind === 'empty'}
              onClick={() => setReloadNonce((n) => n + 1)}
            />
          </SinkTooltip>

          <span style={{ flex: 1, minWidth: 0, display: 'flex' }}>
            <SinkTextField
              value={target.kind === 'file' ? target.path : addressInput}
              onChange={(v) => {
                setAddressInput(v);
                setAddressError(null);
                if (target.kind === 'file') {
                  setTarget({ kind: 'empty' });
                }
              }}
              placeholder="localhost:5173"
              mono
              clearable={false}
              error={addressError ?? undefined}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleLoadAddress();
                }
              }}
            />
          </span>

          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              label={sizeLabel}
              open={sizeMenuOpen}
              onClick={() => setSizeMenuOpen((v) => !v)}
            />
            {sizeMenuOpen ? (
              <div style={{ position: 'absolute', right: 0, top: 36, zIndex: 40 }}>
                <SinkPopup
                  items={sizeMenuItems}
                  width={200}
                  onClose={() => setSizeMenuOpen(false)}
                />
              </div>
            ) : null}
          </div>

          {target.kind === 'file' && canOpenCodeEditor ? (
            <SinkTooltip label="Open in Code Editor">
              <SinkIconButton
                icon="code"
                size="M"
                label="Open in Code Editor"
                onClick={() => {
                  edit.revealPanelById('code-editor');
                  requestOpenFile({
                    projectId: target.projectId,
                    path: target.path,
                    target: 'code-editor',
                  });
                }}
              />
            </SinkTooltip>
          ) : null}
        </div>
      ) : (
        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            height: 30,
            paddingLeft: 8,
            paddingRight: CLOSE_ROOM,
            flexShrink: 0,
          }}
        >
          <SinkIcon icon="file" size={16} color="var(--text-2)" />
          <span
            style={{
              flex: '0 1 auto',
              minWidth: 0,
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-1)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={target.path}
          >
            {target.path.split('/').pop()}
          </span>
          {/* Right after the name, like a file in the Code Editor: the Tile's own x is at the right end. */}
          <SinkTooltip label="Close document">
            <SinkIconButton
              icon="x"
              size="S"
              tone="quiet"
              label="Close document"
              onClick={closeDocument}
            />
          </SinkTooltip>
          <span style={{ flex: 1 }} />

          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              label={`${zoom}%`}
              open={zoomMenuOpen}
              onClick={() => setZoomMenuOpen((v) => !v)}
            />
            {zoomMenuOpen ? (
              <div style={{ position: 'absolute', right: 0, top: 36, zIndex: 40 }}>
                <SinkPopup
                  items={zoomMenuItems}
                  width={200}
                  onClose={() => setZoomMenuOpen(false)}
                />
              </div>
            ) : null}
          </div>

          {canOpenInCodeEditorFromPreview(target.docKind) && canOpenCodeEditor ? (
            <SinkTooltip label="Open in Code Editor">
              <SinkIconButton
                icon="code"
                size="M"
                label="Open in Code Editor"
                onClick={() => {
                  edit.revealPanelById('code-editor');
                  requestOpenFile({
                    projectId: target.projectId,
                    path: target.path,
                    target: 'code-editor',
                  });
                }}
              />
            </SinkTooltip>
          ) : null}
        </div>
      )}

      {/* Main Preview Canvas */}
      {target.kind === 'empty' ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            margin: '0 -10px -10px',
            background: 'var(--surface-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkEmptyState
            title="Preview"
            line="Type a local address above or open a document from File Explorer or Code Editor."
          />
        </div>
      ) : isWebLike ? (
        renderWebOrHtmlCanvas()
      ) : (
        renderDocumentCanvas()
      )}

      {/* Right-click Ask Agent floating menu (`PREVIEW.md` line 18) */}
      {askMenu ? (
        <div
          style={{
            position: 'fixed',
            left: askMenu.x,
            top: askMenu.y,
            zIndex: 999,
            background: 'var(--surface-3)',
            borderRadius: 'var(--radius-12)',
            padding: 4,
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <SinkButton
            kind="secondary"
            size="S"
            surface="popup"
            icon="sparkle"
            label="Ask Agent"
            onClick={handleAskAgentSelection}
          />
        </div>
      ) : null}

      {/* Custom Width Dialog */}
      <SinkDialog
        open={customWidthDialogOpen}
        kind="confirm"
        title="Custom preview width"
        okLabel="Apply"
        okDisabled={
          !Number.isFinite(Number.parseInt(customWidthDraft, 10)) ||
          Number.parseInt(customWidthDraft, 10) < 200
        }
        onCancel={() => setCustomWidthDialogOpen(false)}
        onConfirm={() => {
          const w = Math.max(200, Math.min(3840, Number.parseInt(customWidthDraft, 10) || 1024));
          setCustomWidthDialogOpen(false);
          setViewport({ preset: 'custom', customWidth: w });
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Width in pixels (200–3840)</span>
          <SinkTextField
            value={customWidthDraft}
            onChange={setCustomWidthDraft}
            placeholder="1024"
            mono
            surface="popup"
            autoFocus
          />
        </div>
      </SinkDialog>
    </div>
  );
}
