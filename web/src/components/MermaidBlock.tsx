import { useCallback, useEffect, useRef, useState } from 'react';
import { useCurrentTheme } from '../lib/theme';
import { useSettingsOptional } from '../state/settings-context';
import { CodeBlock, copyToClipboard } from './Markdown';
import { SinkButton, SinkIconButton, SinkTabs } from './primitives';

// CHAT.md "Diagrams": while the Diagrams Module is On, Mermaid code blocks show as diagrams, in the Chat and in
// Preview. Mermaid loads only while a diagram is on screen, and is drawn only while on screen. Each diagram can switch
// to its code and back. A diagram Sink can't draw shows as plain code. When the Module fails (Mermaid can't load),
// diagrams show as plain code with the error and Restart. Look: DESIGN.md "Mermaid block".

type MermaidApi = typeof import('mermaid').default;

let loading: Promise<MermaidApi> | null = null;
/** Loads Mermaid once; a failed load can be tried again with Restart. */
function loadMermaid(): Promise<MermaidApi> {
  loading ??= import('mermaid').then(
    (m) => m.default,
    (err: unknown) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

let diagramCount = 0;

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

type Drawn =
  | { kind: 'waiting' }
  | { kind: 'svg'; svg: string }
  | { kind: 'code' } // A diagram type Mermaid can't draw, or a diagram with errors.
  | { kind: 'failed'; message: string }; // The Module failed.

async function draw(code: string): Promise<Drawn> {
  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
  } catch (err) {
    return { kind: 'failed', message: err instanceof Error ? err.message : String(err) };
  }
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: cssVar('--font-sans', 'sans-serif'),
    // DESIGN.md: nodes radius-10 on surface-3, lines 2-wide.
    themeCSS:
      '.node rect, .node polygon { rx: 10px; ry: 10px; filter: none; } .flowchart-link, .edgePath path { stroke-width: 2px; }',
    themeVariables: {
      fontSize: '12px',
      background: cssVar('--surface-1', '#141414'),
      primaryColor: cssVar('--surface-3', '#2A2A2A'),
      primaryBorderColor: cssVar('--surface-3', '#2A2A2A'),
      primaryTextColor: cssVar('--text-1', '#F2F2F2'),
      secondaryColor: cssVar('--surface-3', '#2A2A2A'),
      tertiaryColor: cssVar('--surface-3', '#2A2A2A'),
      lineColor: cssVar('--text-4', '#5C5C5C'),
      textColor: cssVar('--text-1', '#F2F2F2'),
    },
  });
  try {
    if (!(await mermaid.parse(code, { suppressErrors: true }))) return { kind: 'code' };
    diagramCount += 1;
    const { svg } = await mermaid.render(`sink-mermaid-${diagramCount}`, code);
    return { kind: 'svg', svg };
  } catch {
    return { kind: 'code' };
  }
}

export function MermaidBlock({
  code,
  complete = true,
  buttonMinSize,
}: {
  code: string;
  /** False while the block is still being written (no closing fence yet): it shows as code and isn't drawn, so a
   * streaming reply doesn't flip between half-drawn diagrams and code with every new word. */
  complete?: boolean;
  buttonMinSize?: 'B';
}) {
  const saved = useSettingsOptional();
  const mode = useCurrentTheme();
  const enabled = saved?.settings.modules.enabled.diagrams ?? true;
  const [view, setView] = useState<'diagram' | 'code'>('diagram');
  const [drawn, setDrawn] = useState<Drawn>({ kind: 'waiting' });
  const [onScreen, setOnScreen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  // The outer box is always on the page, whatever the block shows (diagram, plain code, or the failed note), so
  // "on screen" keeps being measured. It used to watch only the diagram's own box: when that box gave way to plain
  // code (a diagram still being written in a streaming reply, or a failed load), the watcher kept watching the
  // removed box, said "off screen" for good, and the finished diagram was never drawn until a reload.
  const outerRef = useRef<HTMLDivElement>(null);

  // Drawn only while on screen.
  useEffect(() => {
    const el = outerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setOnScreen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries.some((e) => e.isIntersecting)),
      {
        rootMargin: '200px',
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!enabled || !complete || view !== 'diagram' || !onScreen) return;
    let active = true;
    void draw(code).then((result) => {
      if (active) setDrawn(result);
    });
    return () => {
      active = false;
    };
    // The colors are part of the drawing, so another theme draws it again.
  }, [code, enabled, complete, view, onScreen, attempt, mode, saved?.activeTheme]);

  const handleCopy = useCallback(async () => {
    if (await copyToClipboard(code)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }, [code]);

  return <div ref={outerRef}>{body()}</div>;

  function body() {
    if (!enabled || !complete || drawn.kind === 'code')
      return <CodeBlock code={code} lang="mermaid" plain buttonMinSize={buttonMinSize} />;
    if (drawn.kind === 'failed') {
      return (
        <div data-sink-diagram-failed="true">
          <CodeBlock code={code} lang="mermaid" plain buttonMinSize={buttonMinSize} />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              margin: '-4px 0 10px',
              fontSize: 13,
              color: 'var(--text-2)',
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>Diagrams failed: {drawn.message}</span>
            <SinkButton
              size="S"
              minSize={buttonMinSize}
              kind="secondary"
              onClick={() => {
                setDrawn({ kind: 'waiting' });
                setAttempt((n) => n + 1);
              }}
            >
              Restart
            </SinkButton>
          </div>
        </div>
      );
    }

    return (
      <div
        data-sink-diagram="true"
        style={{
          margin: '10px 0',
          background: 'var(--surface-1)',
          borderRadius: 'var(--radius-12)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            height: 40,
            padding: '0 6px 0 12px',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              color: 'var(--text-3)',
              flex: 1,
            }}
          >
            mermaid
          </span>
          <SinkTabs
            kind="view"
            surface="panel"
            ariaLabel="Diagram or code"
            items={[
              { id: 'diagram', label: 'Diagram', text: 'Diagram', selected: view === 'diagram' },
              { id: 'code', label: 'Code', text: 'Code', selected: view === 'code' },
            ]}
            onSelect={(id) => setView(id === 'code' ? 'code' : 'diagram')}
          />
          <SinkIconButton
            icon={copied ? 'check' : 'copy'}
            size="S"
            minSize={buttonMinSize}
            tone="quiet"
            label={copied ? 'Copied' : 'Copy code'}
            onClick={() => void handleCopy()}
          />
        </div>
        {view === 'code' ? (
          <CodeBlock code={code} lang="mermaid" plain bare />
        ) : drawn.kind === 'svg' ? (
          <div
            className="sink-mermaid"
            style={{
              padding: '4px 12px 12px',
              overflowX: 'auto',
              display: 'flex',
              justifyContent: 'center',
            }}
            // Mermaid's strict security level sanitizes the drawing.
            dangerouslySetInnerHTML={{ __html: drawn.svg }}
          />
        ) : (
          <div style={{ height: 80 }} aria-busy="true" />
        )}
      </div>
    );
  }
}
