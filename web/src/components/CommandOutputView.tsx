import { useMemo, useRef, type ReactNode } from 'react';
import { useFollowEnd } from '../lib/chat-follow';
import { findTerminalLineLinks } from '../lib/terminal-links';
import { SinkIconButton, SinkTooltip } from './primitives';

// Strip basic ANSI color/control codes for clean monospace line rendering.
// The escape and bell characters are what these codes are made of, so the pattern must name them.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]|\x1B\][^\x07]*\x07/g;
const LOCAL_URL_RE =
  /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?(?:\/|$)/i;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function isLocalAddressUrl(url: string): boolean {
  return LOCAL_URL_RE.test(url);
}

export interface CommandOutputViewProps {
  output: string;
  fontSize?: number;
  banner?: ReactNode;
  onOpenFile?: (path: string, line?: number, column?: number) => void;
  onOpenPreviewUrl?: (url: string) => void;
}

export function CommandOutputView({
  output,
  fontSize = 12,
  banner,
  onOpenFile,
  onOpenPreviewUrl,
}: CommandOutputViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { onScroll } = useFollowEnd(scrollRef, contentRef, []);

  const lines = useMemo(() => {
    const clean = stripAnsi(output);
    return clean.split(/\r?\n/);
  }, [output]);

  const renderLine = (line: string, idx: number) => {
    const links = findTerminalLineLinks(line);
    if (links.length === 0) {
      return (
        <div key={idx} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', minHeight: 20 }}>
          {line || ' '}
        </div>
      );
    }

    const parts: ReactNode[] = [];
    let cursor = 0;
    let localUrlOnLine: string | null = null;

    links.forEach((lk, li) => {
      if (lk.startIndex > cursor) {
        parts.push(<span key={`t-${li}`}>{line.slice(cursor, lk.startIndex)}</span>);
      }
      if (lk.kind === 'url') {
        if (isLocalAddressUrl(lk.text) && !localUrlOnLine) {
          localUrlOnLine = lk.text;
        }
        parts.push(
          <a
            key={`l-${li}`}
            href={lk.text}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--code-name, #7FB4FF)', textDecoration: 'underline' }}
          >
            {lk.text}
          </a>,
        );
      } else if (lk.kind === 'file' && lk.filePath && onOpenFile) {
        parts.push(
          <button
            key={`f-${li}`}
            type="button"
            onClick={() => onOpenFile(lk.filePath!, lk.line, lk.column)}
            style={{
              background: 'transparent',
              border: 'none',
              padding: 0,
              margin: 0,
              font: 'inherit',
              color: 'var(--code-name, #7FB4FF)',
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
          >
            {lk.text}
          </button>,
        );
      } else {
        parts.push(<span key={`p-${li}`}>{lk.text}</span>);
      }
      cursor = lk.endIndex;
    });

    if (cursor < line.length) {
      parts.push(<span key="tail">{line.slice(cursor)}</span>);
    }

    return (
      <div
        key={idx}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          minHeight: 20,
        }}
      >
        <span>{parts}</span>
        {localUrlOnLine && onOpenPreviewUrl ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 6 }}>
            <SinkTooltip label="Open in Preview">
              <SinkIconButton
                icon="eye"
                size="S"
                label="Open in Preview"
                onClick={() => onOpenPreviewUrl(localUrlOnLine!)}
              />
            </SinkTooltip>
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      style={{
        flex: 1,
        minHeight: 0,
        boxSizing: 'border-box',
        margin: '0 -10px -10px',
        padding: '12px 14px',
        background: 'var(--surface-1)',
        overflowY: 'auto',
        fontFamily: 'var(--font-mono)',
        fontSize,
        lineHeight: 1.65,
        color: 'var(--text-2)',
      }}
    >
      <div ref={contentRef}>
        {banner}
        {lines.map(renderLine)}
      </div>
    </div>
  );
}
