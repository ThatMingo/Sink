import { openWebLink } from '../lib/web-links';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import type { Terminal as XTerm } from '@xterm/xterm';
import {
  canRevealPanel,
  terminalSize,
  type Project,
  type SinkSettings,
  type TerminalShellInfo,
} from '@sink/shared';
import { findTerminalLineLinks } from '../lib/terminal-links';
import { getCurrentTheme } from '../lib/theme';
import { api } from '../state/api';
import { registerModuleHooks } from '../state/module-runtime';
import { useSink } from '../state/store';
import {
  requestOpenFile,
  terminalExitedTopic,
  terminalOutputTopic,
  terminalReplayTopic,
  terminalResizedTopic,
  terminalShellsTopic,
} from '../state/workspace-events';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIconButton,
  SinkPanelHeader,
  SinkTabs,
  SinkTextField,
  SinkTooltip,
} from './primitives';
import { CLOSE_ROOM, PANEL_PAD } from './panelPadding';
import { reportError } from '../lib/report-error';

// Module-level shell snapshot so Turn Off blockers work even when Terminal Panel is closed
let cachedShells: TerminalShellInfo[] = [];

registerModuleHooks('terminal', {
  getBlockers: () =>
    cachedShells
      .filter((s) => s.state === 'running')
      .map((s) => ({
        kind: 'running_work',
        moduleId: 'terminal',
        label: s.runningCommand ? `${s.runningCommand} (${s.shellName})` : s.shellName,
        detail: s.cwd,
      })),
  onTurnOff: async () => {
    await api.stopAllTerminalShells();
    cachedShells = [];
  },
});

/** A resize counts as ended when nothing changed for this long (FEATURES.md: the Terminal redraws once then). */
const RESIZE_ENDED_MS = 150;

export interface TerminalPanelProps {
  project: Project | null;
  settings: SinkSettings;
}

function getXtermTheme(mode: 'dark' | 'light') {
  const base = builtInXtermTheme(mode);
  // A loaded theme sets the code colors: the shell's page, text and cursor follow it (APP-BASICS.md "Themes").
  if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-sink-theme')) {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string) => css.getPropertyValue(name).trim();
    return {
      ...base,
      background: v('--surface-1') || base.background,
      foreground: v('--code-plain') || base.foreground,
      cursor: v('--code-plain') || base.cursor,
    };
  }
  return base;
}

function builtInXtermTheme(mode: 'dark' | 'light') {
  if (mode === 'light') {
    return {
      background: '#F4F4F4',
      foreground: '#1E1E1E',
      cursor: '#1E1E1E',
      selectionBackground: 'rgba(11, 102, 230, 0.22)',
      black: '#1E1E1E',
      red: '#C93434',
      green: '#1D7A45',
      yellow: '#A16800',
      blue: '#0B66E6',
      magenta: '#9333EA',
      cyan: '#0E7490',
      white: '#D4D4D4',
    };
  }
  return {
    background: '#141414',
    foreground: '#CACACA',
    cursor: '#CACACA',
    selectionBackground: 'rgba(127, 180, 255, 0.25)',
    black: '#181818',
    red: '#FF9A9A',
    green: '#7CDCA4',
    yellow: '#F0B44C',
    blue: '#7FB4FF',
    magenta: '#C8A2FF',
    cyan: '#6CD4E0',
    white: '#EDEDED',
  };
}

export function TerminalPanel({ project, settings }: TerminalPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;

  const [allShells, setAllShells] = useState<TerminalShellInfo[]>(cachedShells);
  const [activeByProject, setActiveByProject] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);

  // Find bar (`terminal.py` lines 75–81)
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState<{ index: number; count: number } | null>(null);

  // Close-shell confirmation when running a command (`terminal.py` line 92)
  const [closingShell, setClosingShell] = useState<TerminalShellInfo | null>(null);

  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  /** Asks for the size that fits the Panel; `again` also when it was the last one asked for. */
  const askSizeRef = useRef<((again?: boolean) => void) | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const attachedShellIdRef = useRef<string | null>(null);

  const projectKey = projectId ?? '__none__';

  // Filter shells belonging to the active project (plus any projectId === null login shells)
  const projectShells = useMemo(
    () => allShells.filter((s) => s.projectId === projectId || s.projectId === null),
    [allShells, projectId],
  );

  const activeShellId = useMemo(() => {
    const preferred = activeByProject[projectKey];
    if (preferred && projectShells.some((s) => s.id === preferred)) return preferred;
    return projectShells[0]?.id ?? null;
  }, [activeByProject, projectKey, projectShells]);

  const activeShell = useMemo(
    () => projectShells.find((s) => s.id === activeShellId) ?? null,
    [projectShells, activeShellId],
  );

  // Sync shell list from server
  useEffect(() => {
    let cancelled = false;
    void api
      .listTerminalShells()
      .then((res) => {
        if (!cancelled) {
          cachedShells = res.shells;
          setAllShells(res.shells);
        }
      })
      .catch((err) => {
        if (!cancelled) reportError('Could not load the list of shells', err);
      });

    const unsubShells = terminalShellsTopic.subscribe((shells) => {
      cachedShells = shells;
      setAllShells(shells);
    });
    const unsubExited = terminalExitedTopic.subscribe((ev) => {
      setAllShells((prev) => {
        const next = prev.map((s) =>
          s.id === ev.shellId
            ? {
                ...s,
                state: ev.state,
                exitCode: ev.exitCode,
                idleClosedMinutes: ev.idleClosedMinutes,
                runningCommand: null,
              }
            : s,
        );
        cachedShells = next;
        return next;
      });
    });

    return () => {
      cancelled = true;
      unsubShells();
      unsubExited();
    };
  }, [sink.connectedAgain]);

  // The server knows a new connection as somebody new: the shell on the screen is asked for again. It sends all it kept
  // of the shell's output, and the screen starts over with it.
  const connectedBefore = useRef(sink.connectedAgain);
  useEffect(() => {
    if (connectedBefore.current === sink.connectedAgain) return;
    connectedBefore.current = sink.connectedAgain;
    const shellId = attachedShellIdRef.current;
    if (!shellId) return;
    liveRef.current.sink.sendTerminalEvent({ type: 'terminal_attach', shellId });
    askSizeRef.current?.(true);
  }, [sink.connectedAgain]);

  const handleNewShell = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const cols = xtermRef.current?.cols ?? 80;
      const rows = xtermRef.current?.rows ?? 24;
      const res = await api.createTerminalShell({ projectId, cols, rows });
      setAllShells((prev) => {
        const next = prev.some((s) => s.id === res.shell.id) ? prev : [...prev, res.shell];
        cachedShells = next;
        return next;
      });
      setActiveByProject((prev) => ({ ...prev, [projectKey]: res.shell.id }));
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not start shell',
        body: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  }, [creating, projectId, projectKey, sink]);

  const performCloseShell = useCallback(
    async (shellId: string) => {
      try {
        await api.closeTerminalShell(shellId);
        setAllShells((prev) => {
          const next = prev.filter((s) => s.id !== shellId);
          cachedShells = next;
          return next;
        });
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: 'Could not close shell',
          body: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [sink],
  );

  const requestCloseShell = useCallback(
    (sh: TerminalShellInfo) => {
      if (sh.state === 'running' && sh.runningCommand) {
        setClosingShell(sh);
        return;
      }
      void performCloseShell(sh.id);
    },
    [performCloseShell],
  );

  const codeEditorEnabled = settings.modules.enabled['code-editor'] !== false;
  const canOpenCodeEditor =
    codeEditorEnabled && canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled);

  // Latest values for the xterm callbacks. Kept in a ref so that unrelated app
  // updates (e.g. every keystroke in the Chat composer saves a draft and changes
  // `sink`) don't tear down and re-create the terminal, which also re-focused it
  // and pulled the user's typing out of the composer.
  const liveRef = useRef({ edit, sink, canOpenCodeEditor });
  liveRef.current = { edit, sink, canOpenCodeEditor };

  // Mount / attach xterm instance whenever activeShellId changes
  useEffect(() => {
    const container = termContainerRef.current;
    if (!container || !activeShellId) return;

    let cancelled = false;
    let cleanupInner: (() => void) | null = null;

    void Promise.all([
      import('@xterm/xterm'),
      import('@xterm/addon-fit'),
      import('@xterm/addon-search'),
      // xterm measures a letter once, when it opens. With the font still on its way it measured another font's, and
      // the lines grew later, past the bottom. Without the font (a failed load) it opens with the other one.
      document.fonts.load("12px 'JetBrains Mono'").catch(() => {}),
    ]).then(([xtermMod, fitMod, searchMod]) => {
      if (cancelled || !termContainerRef.current) return;
      const XTermCtor =
        xtermMod.Terminal ??
        (xtermMod as unknown as { default?: { Terminal?: typeof XTerm } }).default?.Terminal;
      const FitCtor =
        fitMod.FitAddon ??
        (fitMod as unknown as { default?: { FitAddon?: typeof FitAddon } }).default?.FitAddon;
      const SearchCtor =
        searchMod.SearchAddon ??
        (searchMod as unknown as { default?: { SearchAddon?: typeof SearchAddon } }).default
          ?.SearchAddon;
      if (!XTermCtor || !FitCtor || !SearchCtor) return;

      const themeMode = getCurrentTheme();
      const term = new XTermCtor({
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: settings.modules.terminal.textSize || 12,
        lineHeight: 1.55,
        scrollback: settings.modules.terminal.outputLimitLines || 5000,
        cursorBlink: true,
        // A thin bar instead of a full-cell block (which, with lineHeight 1.55, looked huge).
        cursorStyle: 'bar',
        cursorWidth: 2,
        allowProposedApi: true,
        theme: getXtermTheme(themeMode),
      });

      const fitAddon = new FitCtor();
      const searchAddon = new SearchCtor();
      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);
      term.open(container);

      try {
        fitAddon.fit();
      } catch {
        // ignore initial fit if container is zero-sized
      }

      // Search match result tracking
      searchAddon.onDidChangeResults((ev) => {
        if (!ev || ev.resultCount === 0) {
          setFindResult({ index: 0, count: 0 });
        } else {
          setFindResult({ index: ev.resultIndex + 1, count: ev.resultCount });
        }
      });

      // Link provider on visible lines only (`TERMINAL.md` lines 34–36)
      term.registerLinkProvider({
        provideLinks(bufferLineNumber, callback) {
          const line = term.buffer.active.getLine(bufferLineNumber - 1);
          if (!line) {
            callback(undefined);
            return;
          }
          const text = line.translateToString(true);
          const detected = findTerminalLineLinks(text);
          if (detected.length === 0) {
            callback(undefined);
            return;
          }
          callback(
            detected.map((d) => ({
              text: d.text,
              range: {
                start: { x: d.startIndex + 1, y: bufferLineNumber },
                end: { x: d.endIndex, y: bufferLineNumber },
              },
              activate: () => {
                if (d.kind === 'url') {
                  openWebLink(d.text);
                } else if (
                  d.kind === 'file' &&
                  d.filePath &&
                  projectId &&
                  liveRef.current.canOpenCodeEditor
                ) {
                  liveRef.current.edit.revealPanelById('code-editor');
                  requestOpenFile({
                    projectId,
                    path: d.filePath,
                    line: d.line,
                    column: d.column,
                    target: 'code-editor',
                  });
                }
              },
            })),
          );
        },
      });

      // Cmd/Ctrl+F opens Find bar inside terminal; Cmd/Ctrl+C copies selection when selected
      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type === 'keydown' && (ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'f') {
          ev.preventDefault();
          setFindOpen(true);
          return false;
        }
        if (
          ev.type === 'keydown' &&
          (ev.metaKey || ev.ctrlKey) &&
          ev.key.toLowerCase() === 'c' &&
          term.hasSelection()
        ) {
          const sel = term.getSelection();
          if (sel && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(sel);
          }
          return false;
        }
        return true;
      });

      xtermRef.current = term;
      searchAddonRef.current = searchAddon;
      attachedShellIdRef.current = activeShellId;

      // Wire keyboard input -> server PTY
      const dataDisp = term.onData((data) => {
        liveRef.current.sink.sendTerminalEvent({
          type: 'terminal_input',
          shellId: activeShellId,
          data,
        });
      });

      // Subscribe to live output stream for this shell
      const unsubOut = terminalOutputTopic.subscribe((ev) => {
        if (ev.shellId === activeShellId) {
          term.write(ev.data);
        }
      });

      // The shell redraws its prompt by moving up the lines it took at the old size, and wipes them. So the screen may
      // only change size where the shell does: between the same two pieces of output. Changing it ahead of the shell
      // left old prompts behind and wiped lines of output. Callbacks of `write` run in between.
      const asked: string[] = [];
      let lastAsked = '';
      const askSize = (again = false) => {
        // Not on the screen (its Tile is folded or hidden): no size to go by.
        if (!container.clientWidth || !container.clientHeight) return;
        const fits = fitAddon.proposeDimensions();
        if (!fits || !Number.isFinite(fits.cols) || !Number.isFinite(fits.rows)) return;
        const size = terminalSize(fits.cols, fits.rows);
        const name = `${size.cols}x${size.rows}`;
        if (name === lastAsked && !again) return;
        lastAsked = name;
        asked.push(name);
        liveRef.current.sink.sendTerminalEvent({
          type: 'terminal_resize',
          shellId: activeShellId,
          ...size,
        });
      };
      askSizeRef.current = askSize;
      // Whoever goes on here gets the size that fits here again.
      const takeSizeBack = () => {
        const fits = fitAddon.proposeDimensions();
        if (!fits || !Number.isFinite(fits.cols) || !Number.isFinite(fits.rows)) return;
        const size = terminalSize(fits.cols, fits.rows);
        if (size.cols !== term.cols || size.rows !== term.rows) askSize(true);
      };
      const typingIn = term.textarea;
      typingIn?.addEventListener('focus', takeSizeBack);
      const unsubResized = terminalResizedTopic.subscribe((ev) => {
        if (ev.shellId !== activeShellId) return;
        // Also a size another window asked for: the shell draws for that one now, and it would be garbled at any other.
        const at = asked.indexOf(`${ev.cols}x${ev.rows}`);
        asked.splice(0, at + 1);
        term.write('', () => term.resize(ev.cols, ev.rows));
      });
      // What was kept is drawn the way it came: each part in the size the shell had then.
      const unsubReplay = terminalReplayTopic.subscribe((ev) => {
        if (ev.shellId !== activeShellId) return;
        term.write('', () => term.reset());
        for (const step of ev.steps) {
          term.write('', () => term.resize(step.cols, step.rows));
          term.write(step.data);
        }
      });

      // Attach to server (replays what was kept) and ask for the size that fits here
      liveRef.current.sink.sendTerminalEvent({ type: 'terminal_attach', shellId: activeShellId });
      askSize(true);

      // Fit on container resize
      let resizeTimer: number | undefined;
      const ro = new ResizeObserver(() => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => askSize(), RESIZE_ENDED_MS);
      });
      ro.observe(container);

      term.focus();

      cleanupInner = () => {
        window.clearTimeout(resizeTimer);
        ro.disconnect();
        typingIn?.removeEventListener('focus', takeSizeBack);
        unsubOut();
        unsubResized();
        unsubReplay();
        dataDisp.dispose();
        liveRef.current.sink.sendTerminalEvent({ type: 'terminal_detach', shellId: activeShellId });
        attachedShellIdRef.current = null;
        xtermRef.current = null;
        askSizeRef.current = null;
        searchAddonRef.current = null;
        term.dispose();
      };
    });

    return () => {
      cancelled = true;
      cleanupInner?.();
    };
    // Text size and output limit only set the new terminal's start; the effect below applies later changes without
    // closing the shell's screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeShellId, projectId]);

  // Apply live Terminal settings (text size, scrollback, theme) without restarting shell
  useEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    term.options.fontSize = settings.modules.terminal.textSize || 12;
    term.options.scrollback = settings.modules.terminal.outputLimitLines || 5000;
    // The page's theme is applied by Sink's own effect, which runs after this one: read it on the next frame.
    requestAnimationFrame(() => {
      if (xtermRef.current) xtermRef.current.options.theme = getXtermTheme(getCurrentTheme());
    });
    askSizeRef.current?.();
  }, [
    settings.modules.terminal.textSize,
    settings.modules.terminal.outputLimitLines,
    sink.theme,
    sink.activeTheme,
  ]);

  // Trigger Find search on query change
  useEffect(() => {
    const sa = searchAddonRef.current;
    if (!sa) return;
    if (!findOpen || !findQuery) {
      sa.clearDecorations();
      setFindResult(null);
      return;
    }
    sa.findNext(findQuery, {
      decorations: {
        matchOverviewRuler: '#9A9A9A',
        activeMatchColorOverviewRuler: '#EDEDED',
      },
    });
  }, [findOpen, findQuery]);

  // No shell yet (`terminal.py` lines 104–108)
  if (projectShells.length === 0) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: PANEL_PAD,
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <SinkPanelHeader title="Terminal" />
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkEmptyState
            title="No shell open"
            line="A shell starts in the working folder when you ask."
            action={creating ? 'Starting…' : 'New shell'}
            onAction={() => void handleNewShell()}
          />
        </div>
      </div>
    );
  }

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
      {/* Toolbar (`terminal.py` lines 43–48) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          flexShrink: 0,
          minWidth: 0,
          paddingRight: CLOSE_ROOM,
        }}
      >
        {projectShells.length > 1 ? (
          <div style={{ minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none' }}>
            <SinkTabs
              kind="file"
              items={projectShells.map((sh) => ({
                id: sh.id,
                label: sh.runningCommand || sh.shellName,
                text: sh.runningCommand || sh.shellName,
                selected: sh.id === activeShellId,
                dot: sh.state === 'running' && Boolean(sh.runningCommand),
                closeable: true,
              }))}
              onSelect={(id) => setActiveByProject((prev) => ({ ...prev, [projectKey]: id }))}
              onClose={(id) => {
                const target = projectShells.find((s) => s.id === id);
                if (target) requestCloseShell(target);
              }}
            />
          </div>
        ) : null}

        <SinkTooltip label="New shell">
          <SinkIconButton
            icon="plus"
            size="M"
            label="New shell"
            disabled={creating}
            onClick={() => void handleNewShell()}
          />
        </SinkTooltip>

        <span style={{ flex: 1 }} />

        <SinkTooltip label="Find in terminal (Cmd/Ctrl+F)">
          <SinkIconButton
            icon="search"
            size="M"
            label="Find"
            active={findOpen}
            onClick={() => setFindOpen((v) => !v)}
          />
        </SinkTooltip>

        {activeShell && projectShells.length === 1 ? (
          <SinkTooltip label="Close shell">
            {/* Not an x: the Tile's own x sits right next to it, and that one leaves the shell running. */}
            <SinkIconButton
              icon="trash"
              size="M"
              label="Close shell"
              onClick={() => requestCloseShell(activeShell)}
            />
          </SinkTooltip>
        ) : null}
      </div>

      {/* Find Bar (`terminal.py` lines 75–81) */}
      {findOpen ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <SinkTextField
            value={findQuery}
            onChange={setFindQuery}
            placeholder="Find in shell"
            icon="search"
            clearable={false}
            width={220}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) searchAddonRef.current?.findPrevious(findQuery);
                else searchAddonRef.current?.findNext(findQuery);
              } else if (e.key === 'Escape') {
                setFindOpen(false);
              }
            }}
          />
          {findResult && findQuery ? (
            <span
              style={{
                fontSize: 12,
                color: 'var(--text-3)',
                whiteSpace: 'nowrap',
                padding: '0 6px',
              }}
            >
              {findResult.count > 0 ? `${findResult.index} of ${findResult.count}` : 'No matches'}
            </span>
          ) : null}
          <span style={{ flex: 1 }} />
          <SinkIconButton
            icon="chevU"
            size="S"
            label="Previous match"
            onClick={() => {
              if (findQuery) searchAddonRef.current?.findPrevious(findQuery);
            }}
          />
          <SinkIconButton
            icon="chevD"
            size="S"
            label="Next match"
            onClick={() => {
              if (findQuery) searchAddonRef.current?.findNext(findQuery);
            }}
          />
          <SinkIconButton icon="x" size="S" label="Close Find" onClick={() => setFindOpen(false)} />
        </div>
      ) : null}

      {/* Edge-to-edge Terminal Output Area (`terminal.py` lines 25–28) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          margin: '0 -10px -10px',
          background: 'var(--surface-1)',
          overflow: 'hidden',
        }}
      >
        {/* The room at the edges is outside the box that xterm measures: its fit counts the box's own padding as room
            for lines, and the last line was cut off. */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            // DESIGN.md spacing: space-10 top, space-12 bottom so output doesn't sit on the edge.
            padding: 'var(--space-10) 14px var(--space-12)',
            boxSizing: 'border-box',
            overflow: 'hidden',
          }}
        >
          <div ref={termContainerRef} style={{ flex: 1, minWidth: 0, overflow: 'hidden' }} />
        </div>

        {/* Ended / Idle bottom note (`terminal.py` lines 50–54, 99, 102) */}
        {activeShell && activeShell.state !== 'running' ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '10px 20px 14px',
              fontSize: 13,
              color: 'var(--text-1)',
              flexShrink: 0,
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              {activeShell.state === 'closed_idle'
                ? `The shell closed after ${activeShell.idleClosedMinutes ?? settings.modules.terminal.shellIdleMinutes} minutes with no command running.`
                : 'The shell ended.'}
            </span>
            <SinkButton
              kind="secondary"
              size="S"
              surface="panel"
              label="New shell"
              onClick={() => void handleNewShell()}
            />
          </div>
        ) : null}
      </div>

      {/* Close Shell Running Command Confirmation (`terminal.py` line 92) */}
      <SinkDialog
        open={Boolean(closingShell)}
        kind="confirm"
        danger
        title={
          closingShell
            ? `Close the shell running ${closingShell.runningCommand ?? closingShell.shellName}?`
            : ''
        }
        body="The command stops."
        cancelLabel="Cancel"
        okLabel="Close shell"
        onCancel={() => setClosingShell(null)}
        onConfirm={() => {
          const target = closingShell;
          setClosingShell(null);
          if (target) void performCloseShell(target.id);
        }}
      />
    </div>
  );
}
