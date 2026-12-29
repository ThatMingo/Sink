import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  canRevealPanel,
  panelHasPlace,
  panelOffNote,
  eventMatches,
  resolveShortcuts,
  type Project,
  type ProjectSearchMatch,
  type SinkSettings,
  type UpdateSettingsRequest,
} from '@sink/shared';
import {
  detectLanguageLabel,
  formatAskAgentSnippet,
  isPreviewableCodeFile,
  resolveMergeConflict,
} from '../lib/code-editor-utils';
import { api } from '../state/api';
import { startDownload } from '../state/transfers';
import { codeEditorStore, type OpenEditorTab } from '../state/code-editor-store';
import { useSink } from '../state/store';
import {
  askAgentSnippetTopic,
  consumePendingOpenFile,
  openFileTopic,
  quickOpenTopic,
  requestOpenPreview,
  requestRevealFile,
} from '../state/workspace-events';
import { CodeMirrorView, type CodeMirrorHandle } from './CodeMirrorView';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  SinkTextField,
  type SinkPopupEntry,
} from './primitives';
import { SplitButton } from './CodeEditorSplitButton';
import { CLOSE_ROOM, PANEL_PAD } from './panelPadding';
import { saveSetting } from '../lib/save-setting';

export interface CodeEditorPanelProps {
  project: Project | null;
  settings: SinkSettings;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
  onOpenProjectAction: () => void;
}

export function CodeEditorPanel({
  project,
  settings,
  onUpdateSettings,
  onOpenProjectAction,
}: CodeEditorPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;
  const ceOptions = settings.modules.codeEditor;
  const editorKeys = useMemo(
    () => resolveShortcuts(settings.keyboard?.shortcuts),
    [settings.keyboard?.shortcuts],
  );
  const cmShortcuts = useMemo(
    () => ({
      save: editorKeys.save,
      find: editorKeys.find,
      goToLine: editorKeys['go-to-line'],
      commentLines: editorKeys['comment-lines'],
    }),
    [editorKeys],
  );

  // Subscribe to persistent CodeEditorStore
  useSyncExternalStore(
    codeEditorStore.subscribe,
    codeEditorStore.getSnapshot,
    codeEditorStore.getSnapshot,
  );

  // Sync reloadChangedFiles preference into store
  useEffect(() => {
    codeEditorStore.setReloadChangedFilesSetting(ceOptions.reloadChangedFiles);
  }, [ceOptions.reloadChangedFiles]);
  useEffect(() => codeEditorStore.setAutoSave(ceOptions.autoSave), [ceOptions.autoSave]);

  const workspace = projectId ? codeEditorStore.getWorkspace(projectId) : null;
  const primaryTab = workspace?.tabs.find((tab) => tab.id === workspace.activeTabId) ?? null;
  const splitTab = workspace?.tabs.find((tab) => tab.id === workspace.splitTabId) ?? null;

  const cmRef = useRef<CodeMirrorHandle>(null);
  const shownTabRef = useRef<HTMLDivElement>(null);
  // The shown file's name stays in view, also in a narrow Panel with many files.
  useEffect(() => {
    const tab = shownTabRef.current;
    if (!tab?.parentElement) return;
    const watch = new ResizeObserver(() => {
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    watch.observe(tab.parentElement);
    return () => watch.disconnect();
  }, [primaryTab?.id]);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [optionsMenuOpen, setOptionsMenuOpen] = useState(false);

  // Find & Replace bar
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [findStats, setFindStats] = useState<{ count: number; current: number }>({
    count: 0,
    current: 0,
  });

  // Go to line bar
  const [goToLineOpen, setGoToLineOpen] = useState(false);
  const [goToLineValue, setGoToLineValue] = useState('');

  // Search in all files
  const [searchAllOpen, setSearchAllOpen] = useState(false);
  const [searchAllQuery, setSearchAllQuery] = useState('');
  const [searchAllMatches, setSearchAllMatches] = useState<ProjectSearchMatch[]>([]);
  const [searchAllLoading, setSearchAllLoading] = useState(false);
  const [searchAllTruncated, setSearchAllTruncated] = useState(false);

  // Close unsaved confirmation dialog
  const [closingUnsavedTab, setClosingUnsavedTab] = useState<OpenEditorTab | null>(null);

  // Drag reorder tab state
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);

  // Ask Agent right-click menu on selection
  const [selectionMenu, setSelectionMenu] = useState<{
    x: number;
    y: number;
    startLine: number;
    endLine: number;
    selectedText: string;
    filePath: string;
  } | null>(null);

  // Watch ONLY open files in the active project (CODE-EDITOR.md line 34)
  const { watchProjectFiles, connectedAgain } = sink;
  const openPathsKey =
    workspace?.tabs
      .filter((tab) => !tab.readOnly)
      .map((tab) => tab.path)
      .join('\0') ?? '';

  useEffect(() => {
    if (!projectId || !openPathsKey) return;
    return watchProjectFiles(projectId, openPathsKey.split('\0'));
  }, [projectId, openPathsKey, watchProjectFiles]);

  // Nobody said what changed while nothing was watched: another project was on the screen, or the connection was lost.
  useEffect(() => {
    if (projectId) void codeEditorStore.lookAtDisk(projectId);
  }, [projectId, connectedAgain]);

  // Listen for openFileTopic & consume any queued open request from when Panel was hidden
  useEffect(() => {
    const handleOpen = (req: {
      projectId: string;
      path: string;
      line?: number;
      focus?: boolean;
      highlightDiff?: boolean;
      target?: 'auto' | 'code-editor' | 'preview';
      readOnlyContent?: {
        content: string;
        label: string;
        diff?: import('@sink/shared').FileDiff | null;
      };
    }) => {
      if (req.target === 'preview') return;
      void codeEditorStore.openFile(req.projectId, req.path, {
        line: req.line,
        focus: req.focus,
        highlightDiff: req.highlightDiff,
        readOnlyContent: req.readOnlyContent,
      });
    };

    const pending = consumePendingOpenFile();
    if (pending) handleOpen(pending);
    return openFileTopic.subscribe(handleOpen);
  }, []);

  // Sync Find query to CodeMirror
  useEffect(() => {
    if (!findOpen) {
      cmRef.current?.applyFind({
        search: '',
        replace: '',
        caseSensitive: false,
        wholeWord: false,
        regexp: false,
      });
      setFindStats({ count: 0, current: 0 });
      return;
    }
    const stats = cmRef.current?.applyFind({
      search: findText,
      replace: replaceText,
      caseSensitive: matchCase,
      wholeWord,
      regexp: useRegex,
    });
    if (stats) setFindStats(stats);
  }, [
    findOpen,
    findText,
    replaceText,
    matchCase,
    wholeWord,
    useRegex,
    primaryTab?.content,
    primaryTab?.id,
  ]);

  // Keyboard shortcuts when Code Editor has focus or global Quick Open / Search All
  const handlePanelKeyDown = (e: React.KeyboardEvent) => {
    // CodeMirror already ran its own shortcut for this key press.
    if (e.defaultPrevented) return;
    const is = (combos: string[]) => eventMatches(e, combos);
    if (is(editorKeys['save-all'])) {
      e.preventDefault();
      if (projectId) void handleSaveAll();
      return;
    }
    if (is(editorKeys.save)) {
      e.preventDefault();
      if (projectId && primaryTab) void handleSaveTab(primaryTab);
      return;
    }
    if (is(editorKeys['quick-open'])) {
      e.preventDefault();
      quickOpenTopic.emit();
      return;
    }
    if (is(editorKeys['search-all'])) {
      e.preventDefault();
      setSearchAllOpen(true);
      return;
    }
    if (is(editorKeys.find)) {
      e.preventDefault();
      setFindOpen(true);
    }
  };

  const handleSaveTab = async (tab: OpenEditorTab) => {
    if (!projectId) return;
    const res = await codeEditorStore.saveTab(projectId, tab.id);
    if (!res.ok) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not save file',
        body: res.error ?? 'It changed on disk meanwhile. Choose above the text what to keep.',
      });
    }
  };

  const handleSaveAll = async () => {
    if (!projectId) return;
    const ok = await codeEditorStore.saveAllInProject(projectId);
    if (!ok) {
      sink.pushToast({
        tone: 'error',
        title: 'Some files could not be saved',
        body: codeEditorStore.changedOnDisk(projectId),
      });
    }
  };

  const requestCloseTab = (tab: OpenEditorTab) => {
    if (!projectId) return;
    const dirty = !tab.readOnly && tab.content !== tab.savedContent;
    if (!dirty) {
      codeEditorStore.closeTabForce(projectId, tab.id);
      return;
    }
    setClosingUnsavedTab(tab);
  };

  const runSearchAll = async () => {
    if (!projectId || !searchAllQuery.trim()) return;
    setSearchAllLoading(true);
    try {
      const res = await api.searchFsContent(projectId, searchAllQuery, {
        matchCase,
        wholeWord,
        regex: useRegex,
        showHidden: settings.modules.fileExplorer.showHiddenFiles,
      });
      setSearchAllMatches(res.matches);
      setSearchAllTruncated(res.truncated);
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Search failed',
        body: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSearchAllLoading(false);
    }
  };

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
        <SinkPanelHeader title="Code Editor" />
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

  const tabs = workspace?.tabs ?? [];
  const canBack = Boolean(workspace && workspace.historyIndex > 0);
  const canForward = Boolean(
    workspace &&
    workspace.historyIndex >= 0 &&
    workspace.historyIndex < workspace.history.length - 1,
  );
  const isSplit = Boolean(splitTab);
  const splitDir = workspace?.splitDirection ?? 'right';
  const showPreviewAction = Boolean(primaryTab && isPreviewableCodeFile(primaryTab.path));
  const previewModuleOn = settings.modules.enabled.preview;
  const canRevealPreview = canRevealPanel(edit.storedLayout, 'preview', settings.modules.enabled);
  const fileExplorerOn = settings.modules.enabled['file-explorer'];

  const renderTabPane = (tab: OpenEditorTab, isPrimary: boolean) => {
    const fileName = tab.path.split('/').pop() ?? tab.path;

    if (tab.loading) {
      return (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--surface-1)',
          }}
        >
          <SinkIcon icon="spin" size={18} color="var(--text-3)" spin />
        </div>
      );
    }

    if (tab.error) {
      return (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--surface-1)',
          }}
        >
          <SinkEmptyState title="Could not open file" line={tab.error} />
        </div>
      );
    }

    if (tab.binary || tab.tooLarge) {
      return (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--surface-1)',
          }}
        >
          <SinkEmptyState
            title="This file can’t be shown"
            line={
              tab.binary
                ? `${fileName} is a binary file.`
                : `${fileName} is larger than ${Math.round(tab.maxBytes / (1024 * 1024))} MB.`
            }
            action="Download"
            onAction={() =>
              startDownload({
                projectId: project.id,
                path: tab.path,
                name: tab.path.split('/').pop() ?? tab.path,
                zip: false,
              })
            }
          />
        </div>
      );
    }

    return (
      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Disk change / conflict / deleted banners (CODE-EDITOR.md lines 35-38, codeeditor.py lines 183-189) */}
        {tab.diskState === 'changed_dirty' ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: 12,
              margin: '0 10px 8px',
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-16)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                fontSize: 13,
                lineHeight: '20px',
              }}
            >
              <span style={{ display: 'inline-flex', marginTop: 2 }}>
                <SinkIcon icon="warning" size={16} color="var(--warning)" />
              </span>
              <span>{fileName} changed on disk. Your unsaved changes are still here.</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <SinkButton
                kind="secondary"
                size="S"
                surface="popup"
                label="Load from disk"
                onClick={() => void codeEditorStore.reloadTabFromDisk(project.id, tab.id)}
              />
              <SinkButton
                kind="main"
                size="S"
                label="Keep my changes"
                onClick={() => codeEditorStore.keepLocalChanges(project.id, tab.id)}
              />
            </div>
          </div>
        ) : tab.diskState === 'changed_clean' ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              margin: '0 10px 8px',
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-12)',
              fontSize: 13,
            }}
          >
            <span>{fileName} changed on disk.</span>
            <SinkButton
              kind="secondary"
              size="S"
              surface="popup"
              label="Reload"
              onClick={() => void codeEditorStore.reloadTabFromDisk(project.id, tab.id)}
            />
          </div>
        ) : tab.diskState === 'deleted' ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              margin: '0 10px 8px',
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-12)',
              fontSize: 13,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <SinkIcon icon="warning" size={15} color="var(--warning)" />
              <span>
                {fileName} was deleted or renamed outside Sink. Your copy is kept as unsaved.
              </span>
            </span>
            <SinkButton
              kind="main"
              size="S"
              label="Save copy"
              onClick={() => void handleSaveTab(tab)}
            />
          </div>
        ) : tab.saveError ? (
          <div
            data-sink-editor-save-error=""
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              margin: '0 10px 8px',
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-12)',
              fontSize: 13,
            }}
          >
            <SinkIcon icon="warning" size={15} color="var(--warning)" />
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {fileName} is not saved: {tab.saveError.replace(/[.\s]*$/, '.')} Auto save keeps
              trying.
            </span>
          </div>
        ) : null}

        <CodeMirrorView
          key={tab.id}
          file={tab}
          ref={isPrimary ? cmRef : undefined}
          content={tab.content}
          readOnly={tab.readOnly}
          diff={tab.diff}
          highlightDiff={tab.highlightDiff}
          options={ceOptions}
          onChange={(nextText) => {
            codeEditorStore.updateTabContent(project.id, tab.id, nextText);
          }}
          onCursorChange={(line, col) => {
            if (isPrimary) setCursor({ line, col });
          }}
          onResolveConflict={(idx, choice) => {
            const next = resolveMergeConflict(tab.content, idx, choice);
            codeEditorStore.updateTabContent(project.id, tab.id, next);
          }}
          onSaveShortcut={() => void handleSaveTab(tab)}
          onFindShortcut={() => setFindOpen(true)}
          onGoToLineShortcut={() => {
            setGoToLineValue(String(cursor.line));
            setGoToLineOpen(true);
          }}
          shortcuts={cmShortcuts}
          onContextMenuSelection={(info) => setSelectionMenu({ ...info, filePath: tab.path })}
        />
      </div>
    );
  };

  const optionsMenuItems: SinkPopupEntry[] = [
    {
      id: 'line-numbers',
      label: 'Line numbers',
      chosen: ceOptions.lineNumbers,
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { lineNumbers: !ceOptions.lineNumbers } },
        }),
    },
    {
      id: 'word-wrap',
      label: 'Word wrap',
      chosen: ceOptions.wordWrap,
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { wordWrap: !ceOptions.wordWrap } },
        }),
    },
    {
      id: 'indent-guides',
      label: 'Indent guides',
      chosen: ceOptions.indentGuides,
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { indentGuides: !ceOptions.indentGuides } },
        }),
    },
    {
      id: 'visible-whitespace',
      label: 'Visible whitespace',
      chosen: ceOptions.visibleWhitespace,
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { visibleWhitespace: !ceOptions.visibleWhitespace } },
        }),
    },
    { type: 'section', label: 'Text size' },
    {
      id: 'bigger',
      label: 'Bigger',
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { textSize: Math.min(32, ceOptions.textSize + 1) } },
        }),
    },
    {
      id: 'smaller',
      label: 'Smaller',
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { textSize: Math.max(9, ceOptions.textSize - 1) } },
        }),
    },
    {
      id: 'default-size',
      label: 'Default Size',
      onClick: () =>
        saveSetting(onUpdateSettings, {
          modules: { codeEditor: { textSize: 12 } },
        }),
    },
    { type: 'section', label: 'Actions' },
    {
      id: 'save',
      icon: 'save',
      label: 'Save',
      shortcut: '⌘S',
      disabled:
        !primaryTab || primaryTab.readOnly || primaryTab.content === primaryTab.savedContent,
      onClick: () => {
        setOptionsMenuOpen(false);
        if (primaryTab) void handleSaveTab(primaryTab);
      },
    },
    {
      id: 'save-all',
      icon: 'save',
      label: 'Save All',
      onClick: () => {
        setOptionsMenuOpen(false);
        void handleSaveAll();
      },
    },
    {
      id: 'find',
      icon: 'search',
      label: 'Find and Replace',
      shortcut: '⌘F',
      onClick: () => {
        setOptionsMenuOpen(false);
        setFindOpen(true);
      },
    },
    {
      id: 'goto-line',
      label: 'Go to line',
      shortcut: '⌃G',
      onClick: () => {
        setOptionsMenuOpen(false);
        setGoToLineValue(String(cursor.line));
        setGoToLineOpen(true);
      },
    },
    {
      id: 'quick-open',
      icon: 'file',
      label: 'Quick open',
      shortcut: '⌘P',
      onClick: () => {
        setOptionsMenuOpen(false);
        quickOpenTopic.emit();
      },
    },
    {
      id: 'search-all',
      icon: 'search',
      label: 'Search in all files',
      shortcut: '⇧⌘F',
      onClick: () => {
        setOptionsMenuOpen(false);
        setSearchAllOpen(true);
      },
    },
    ...(primaryTab
      ? [
          {
            id: 'reveal-fe',
            icon: 'reveal' as const,
            label: 'Reveal in File Explorer',
            disabled: !fileExplorerOn,
            onClick: () => {
              setOptionsMenuOpen(false);
              edit.revealPanelById('file-explorer');
              requestRevealFile({ projectId: project.id, path: primaryTab.path });
            },
          },
        ]
      : []),
    ...(showPreviewAction && primaryTab
      ? [
          {
            id: 'open-preview',
            icon: 'eye' as const,
            label: 'Open in Preview',
            disabled: !previewModuleOn || !canRevealPreview,
            onClick: () => {
              setOptionsMenuOpen(false);
              edit.revealPanelById('preview');
              requestOpenPreview({ projectId: project.id, path: primaryTab.path });
            },
          },
        ]
      : []),
  ];

  return (
    <div
      tabIndex={-1}
      onKeyDown={handlePanelKeyDown}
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
        outline: 'none',
      }}
    >
      {/* Top File Strip & Toolbar (codeeditor.py lines 46-54) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          minWidth: 0,
          flexShrink: 0,
          paddingRight: CLOSE_ROOM,
        }}
      >
        <div
          role="tablist"
          aria-label="Open files"
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            overflowX: 'auto',
            padding: '2px 0',
          }}
        >
          {tabs.length === 0 ? (
            <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-1)', paddingLeft: 6 }}>
              Code Editor
            </span>
          ) : (
            tabs.map((tab) => {
              const fileName = tab.path.split('/').pop() ?? tab.path;
              const isSelected = tab.id === primaryTab?.id || tab.id === splitTab?.id;
              const isDirty = !tab.readOnly && tab.content !== tab.savedContent;

              return (
                <div
                  key={tab.id}
                  ref={tab.id === primaryTab?.id ? shownTabRef : undefined}
                  role="tab"
                  aria-selected={isSelected}
                  title={tab.path}
                  draggable
                  onDragStart={() => setDraggingTabId(tab.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (draggingTabId && draggingTabId !== tab.id) {
                      codeEditorStore.reorderTabs(project.id, draggingTabId, tab.id);
                    }
                  }}
                  onDragEnd={() => setDraggingTabId(null)}
                  onClick={() => codeEditorStore.setActiveTab(project.id, tab.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    height: 30,
                    padding: '0 6px 0 10px',
                    borderRadius: 'var(--radius-pill)',
                    background: isSelected ? 'var(--surface-4)' : 'transparent',
                    color: isSelected ? 'var(--text-1)' : 'var(--text-3)',
                    fontSize: 13,
                    fontWeight: isSelected ? 600 : 400,
                    cursor: 'pointer',
                    flexShrink: 0,
                    maxWidth: '100%',
                    boxSizing: 'border-box',
                    userSelect: 'none',
                  }}
                >
                  <span
                    style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {fileName}
                    {tab.readOnlyLabel ? ` (${tab.readOnlyLabel})` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={
                      isDirty ? `${fileName} has unsaved changes — close` : `Close ${fileName}`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      requestCloseTab(tab);
                    }}
                    style={{
                      width: 18,
                      flexShrink: 0,
                      height: 18,
                      borderRadius: '50%',
                      border: 'none',
                      background: 'transparent',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 0,
                      cursor: 'pointer',
                      color: 'inherit',
                    }}
                  >
                    {isDirty ? (
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: 'var(--accent)',
                        }}
                      />
                    ) : (
                      <SinkIcon icon="x" size={11} color="currentColor" />
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <SinkIconButton
          icon="chevL"
          size="M"
          tone="quiet"
          label="Back"
          disabled={!canBack}
          onClick={() => codeEditorStore.goHistory(project.id, -1)}
        />
        <SinkIconButton
          icon="chevR"
          size="M"
          tone="quiet"
          label="Forward"
          disabled={!canForward}
          onClick={() => codeEditorStore.goHistory(project.id, 1)}
        />
        {showPreviewAction && primaryTab ? (
          <SinkIconButton
            icon="eye"
            size="M"
            tone="quiet"
            label={
              !previewModuleOn
                ? 'Turn on Preview in Settings → Modules'
                : !canRevealPreview
                  ? panelOffNote(edit.storedLayout, 'preview')
                  : 'Open in Preview'
            }
            disabled={!previewModuleOn || !canRevealPreview}
            onClick={() => {
              edit.revealPanelById('preview');
              requestOpenPreview({ projectId: project.id, path: primaryTab.path });
            }}
          />
        ) : null}
        <SplitButton
          projectId={project.id}
          canSplit={tabs.length > 0}
          isSplit={isSplit}
          direction={splitDir}
        />
      </div>

      {/* Find and Replace bar (codeeditor.py lines 103-117) */}
      {findOpen && primaryTab && !primaryTab.binary && !primaryTab.tooLarge ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            <SinkTextField
              kind="field"
              icon="search"
              width={210}
              value={findText}
              onChange={setFindText}
              placeholder="Find"
              label="Find in file"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.shiftKey) cmRef.current?.prevMatch();
                  else cmRef.current?.nextMatch();
                } else if (e.key === 'Escape') {
                  setFindOpen(false);
                }
              }}
            />
            <span
              style={{
                fontSize: 12,
                color: 'var(--text-3)',
                padding: '0 6px',
                whiteSpace: 'nowrap',
              }}
            >
              {findText
                ? findStats.count > 0
                  ? `${findStats.current} of ${findStats.count}`
                  : '0 results'
                : ''}
            </span>
            {[
              {
                id: 'case',
                label: 'Aa',
                title: 'Match case',
                on: matchCase,
                toggle: () => setMatchCase((v) => !v),
              },
              {
                id: 'word',
                label: 'W',
                title: 'Whole word',
                on: wholeWord,
                toggle: () => setWholeWord((v) => !v),
              },
              {
                id: 'regex',
                label: '.*',
                title: 'Regular expression',
                on: useRegex,
                toggle: () => setUseRegex((v) => !v),
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.on}
                title={t.title}
                onClick={t.toggle}
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 'var(--radius-10)',
                  border: 'none',
                  background: t.on ? 'var(--surface-4)' : 'transparent',
                  color: t.on ? 'var(--text-1)' : 'var(--text-3)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t.label}
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <SinkIconButton
              icon="chevU"
              size="S"
              tone="quiet"
              label="Previous match"
              onClick={() => cmRef.current?.prevMatch()}
            />
            <SinkIconButton
              icon="chevD"
              size="S"
              tone="quiet"
              label="Next match"
              onClick={() => cmRef.current?.nextMatch()}
            />
            <SinkIconButton
              icon="x"
              size="S"
              tone="quiet"
              label="Close Find"
              onClick={() => setFindOpen(false)}
            />
          </div>

          {!primaryTab.readOnly ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <SinkTextField
                kind="field"
                width={210}
                value={replaceText}
                onChange={setReplaceText}
                placeholder="Replace"
                label="Replace text"
              />
              <SinkButton
                kind="secondary"
                size="S"
                surface="panel"
                label="Replace"
                disabled={!findText}
                onClick={() => cmRef.current?.replaceOne()}
              />
              <SinkButton
                kind="secondary"
                size="S"
                surface="panel"
                label="Replace all"
                disabled={!findText}
                onClick={() => cmRef.current?.replaceAllMatches()}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Go to line inline bar */}
      {goToLineOpen && primaryTab ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <SinkTextField
            kind="field"
            width={160}
            value={goToLineValue}
            onChange={setGoToLineValue}
            placeholder="Line number"
            label="Go to line"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const ln = Number.parseInt(goToLineValue, 10);
                if (Number.isFinite(ln) && ln > 0) cmRef.current?.goToLine(ln);
                setGoToLineOpen(false);
              } else if (e.key === 'Escape') {
                setGoToLineOpen(false);
              }
            }}
          />
          <SinkButton
            kind="secondary"
            size="S"
            surface="panel"
            label="Go"
            onClick={() => {
              const ln = Number.parseInt(goToLineValue, 10);
              if (Number.isFinite(ln) && ln > 0) cmRef.current?.goToLine(ln);
              setGoToLineOpen(false);
            }}
          />
          <SinkIconButton
            icon="x"
            size="S"
            tone="quiet"
            label="Close"
            onClick={() => setGoToLineOpen(false)}
          />
        </div>
      ) : null}

      {/* Main Editor Inset (edge-to-edge under toolbar, matching codeeditor.py) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          margin: '0 -10px',
          display: 'flex',
          flexDirection: isSplit && splitDir === 'down' ? 'column' : 'row',
          gap: 2,
          background: 'var(--surface-2)',
          overflow: 'hidden',
        }}
      >
        {!primaryTab ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--surface-1)',
            }}
          >
            <SinkEmptyState
              title="No file open"
              line="Open a file from File Explorer, Changed Files, or Quick open."
              action="Quick open"
              onAction={() => quickOpenTopic.emit()}
            />
          </div>
        ) : (
          <>
            {renderTabPane(primaryTab, true)}
            {splitTab ? renderTabPane(splitTab, false) : null}
          </>
        )}
      </div>

      {/* Bottom status bar (codeeditor.py lines 55-58) */}
      <div
        style={{
          height: 30,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          // Tucks 4px into the Panel's padding below; with no padding (Sidebar, Right Bar) it stays inside.
          margin: '-4px 0 max(-4px, calc(-1 * var(--sink-panel-pad, 10px)))',
          paddingLeft: 8,
          fontSize: 12,
          whiteSpace: 'nowrap',
          color: 'var(--text-3)',
          position: 'relative',
        }}
      >
        {primaryTab && !primaryTab.binary && !primaryTab.tooLarge ? (
          <>
            <span style={{ flexShrink: 0 }}>
              Ln {cursor.line}, Col {cursor.col}
            </span>
            {primaryTab.readOnly ? <SinkPill kind="status" label="Read-only" /> : null}
            <span style={{ flex: 1 }} />
            <span>{primaryTab.encoding}</span>
            <span>{primaryTab.eol}</span>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {detectLanguageLabel(primaryTab.path)}
            </span>
          </>
        ) : (
          <span style={{ flex: 1 }} />
        )}

        <div style={{ position: 'relative' }}>
          <SinkIconButton
            icon="more"
            size="M"
            tone="quiet"
            active={optionsMenuOpen}
            label="Code Editor options"
            onClick={() => setOptionsMenuOpen((v) => !v)}
          />
          {optionsMenuOpen ? (
            <div style={{ position: 'absolute', bottom: 36, right: 0, zIndex: 350 }}>
              <SinkPopup
                width={248}
                maxHeight={420}
                ariaLabel="Code Editor options"
                onClose={() => setOptionsMenuOpen(false)}
                items={optionsMenuItems}
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Right-click Ask Agent popup on text selection (CODE-EDITOR.md line 70) */}
      {selectionMenu ? (
        <div
          style={{
            position: 'fixed',
            left: Math.min(selectionMenu.x, window.innerWidth - 220),
            top: Math.min(selectionMenu.y, window.innerHeight - 100),
            zIndex: 450,
          }}
        >
          <SinkPopup
            width={200}
            ariaLabel="Selection actions"
            onClose={() => setSelectionMenu(null)}
            items={[
              {
                id: 'ask-agent',
                icon: 'chat',
                label: 'Ask Agent',
                onClick: () => {
                  const snippet = formatAskAgentSnippet(
                    selectionMenu.filePath,
                    selectionMenu.startLine,
                    selectionMenu.endLine,
                    selectionMenu.selectedText,
                  );
                  setSelectionMenu(null);
                  askAgentSnippetTopic.emit({ text: snippet });
                  if (
                    panelHasPlace(edit.storedLayout, 'composer') &&
                    canRevealPanel(edit.storedLayout, 'composer', settings.modules.enabled)
                  ) {
                    edit.revealPanelById('composer');
                  } else if (canRevealPanel(edit.storedLayout, 'chat', settings.modules.enabled)) {
                    edit.revealPanelById('chat');
                  }
                },
              },
            ]}
          />
        </div>
      ) : null}

      {/* Search in all files dialog (CODE-EDITOR.md lines 64-65) */}
      <SinkDialog
        open={searchAllOpen}
        kind="confirm"
        width={560}
        title="Search in all files"
        hideCancel
        okLabel="Close"
        onCancel={() => setSearchAllOpen(false)}
        onConfirm={() => setSearchAllOpen(false)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <SinkTextField
                kind="field"
                surface="popup"
                icon="search"
                value={searchAllQuery}
                onChange={setSearchAllQuery}
                placeholder="Search across working folder…"
                label="Search in all files"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void runSearchAll();
                  }
                }}
              />
            </div>
            <SinkButton
              kind="main"
              size="S"
              label={searchAllLoading ? 'Searching…' : 'Search'}
              disabled={searchAllLoading || !searchAllQuery.trim()}
              onClick={() => void runSearchAll()}
            />
          </div>
          <div
            className="sink-soft-edges"
            style={{
              maxHeight: 320,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {searchAllMatches.map((m, idx) => (
              <button
                key={`${m.path}:${m.line}:${idx}`}
                type="button"
                onClick={() => {
                  setSearchAllOpen(false);
                  void codeEditorStore.openFile(project.id, m.path, { line: m.line, focus: true });
                }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  borderRadius: 'var(--radius-10)',
                  padding: '6px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  color: 'var(--text-1)',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{ fontSize: 12, color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}
                >
                  {m.path}:{m.line}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--text-2)',
                    fontFamily: 'var(--font-mono)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {m.text.trim()}
                </span>
              </button>
            ))}
            {searchAllTruncated ? (
              <span style={{ fontSize: 12, color: 'var(--text-3)', padding: '6px 10px' }}>
                Showing first {searchAllMatches.length} matches.
              </span>
            ) : null}
          </div>
        </div>
      </SinkDialog>

      {/* Close unsaved file confirmation (CODE-EDITOR.md line 26: Save, Discard, Cancel) */}
      <SinkDialog
        open={closingUnsavedTab !== null}
        kind="confirm"
        width={420}
        title={
          closingUnsavedTab
            ? `Save changes to ${closingUnsavedTab.path.split('/').pop()}?`
            : 'Save changes?'
        }
        body="Your changes will be lost if you close without saving."
        cancelLabel="Cancel"
        secondaryAction={{
          label: 'Discard',
          kind: 'destructive',
          onClick: () => {
            if (closingUnsavedTab) {
              codeEditorStore.closeTabForce(project.id, closingUnsavedTab.id);
            }
            setClosingUnsavedTab(null);
          },
        }}
        okLabel="Save"
        onCancel={() => setClosingUnsavedTab(null)}
        onConfirm={() => {
          if (!closingUnsavedTab) return;
          const tabId = closingUnsavedTab.id;
          // `saveTab` never throws: a failed save comes back as `ok: false`, shown here.
          void codeEditorStore.saveTab(project.id, tabId).then((res) => {
            if (res.ok) {
              codeEditorStore.closeTabForce(project.id, tabId);
              setClosingUnsavedTab(null);
            } else {
              // The choice between the two versions is above the text of that file.
              if (res.conflict) {
                setClosingUnsavedTab(null);
                codeEditorStore.setActiveTab(project.id, tabId);
              }
              sink.pushToast({
                tone: 'error',
                title: 'Could not save file',
                body:
                  res.error ?? 'It changed on disk meanwhile. Choose above the text what to keep.',
              });
            }
          });
        }}
      />
    </div>
  );
}
