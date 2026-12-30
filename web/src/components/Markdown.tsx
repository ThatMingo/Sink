import { MermaidBlock } from './MermaidBlock';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Lexer, Marked, type Links, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import { parseUnifiedDiff, type DiffLine, type FileDiff } from '@sink/shared';
import { SinkIcon, SinkIconButton } from './primitives';
import { useSettingsOptional } from '../state/settings-context';
import { useNamedFileHrefs } from '../lib/named-files';
import { saveSetting } from '../lib/save-setting';

/* ----------------------------------------------------------------------------
 * Safe clipboard helper (works over HTTP WireGuard where navigator.clipboard
 * may be unavailable due to non-secure context)
 * ---------------------------------------------------------------------------- */

/** Text that must be fetched first is given as a promise: Safari only copies when it is asked during the click itself. */
export async function copyToClipboard(words: string | Promise<string>): Promise<boolean> {
  if (typeof words !== 'string' && typeof ClipboardItem !== 'undefined') {
    try {
      const plain = words.then((text) => new Blob([text], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': plain })]);
      return true;
    } catch {
      // Fall through: copy once the text is here
    }
  }
  let text: string;
  try {
    text = await words;
  } catch {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

/* ----------------------------------------------------------------------------
 * Global style injection for Sink Markdown & highlight.js -> --code-* mapping
 * ---------------------------------------------------------------------------- */

const STYLE_ID = 'sink-markdown-styles';

function ensureMarkdownStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.sink-md {
  color: var(--text-1);
  font-family: var(--font-sans);
  font-size: var(--chat-font-size, 14px);
  line-height: 1.55;
  word-break: break-word;
}
.sink-md > *:first-child { margin-top: 0; }
.sink-md > *:last-child { margin-bottom: 0; }
/* The text comes in segments (one wrapper each), so the reply's first and last blocks sit one level down. */
.sink-md > *:first-child > *:first-child { margin-top: 0; }
.sink-md > *:last-child > *:last-child { margin-bottom: 0; }
.sink-md p { margin: 0 0 10px; }
.sink-md h1, .sink-md h2, .sink-md h3, .sink-md h4, .sink-md h5, .sink-md h6 {
  margin: 16px 0 8px;
  font-weight: 700;
  color: var(--text-1);
  line-height: 1.3;
}
.sink-md h1 { font-size: 1.35em; }
.sink-md h2 { font-size: 1.2em; }
.sink-md h3 { font-size: 1.08em; }
.sink-md ul, .sink-md ol {
  margin: 0 0 10px;
  padding-left: var(--space-markdown-indent, 18px);
}
.sink-md li { margin: 3px 0; }
.sink-md li > p { margin: 0 0 6px; }
.sink-md blockquote {
  margin: 10px 0;
  padding: 2px 0 2px 12px;
  border-left: 2px solid var(--surface-5);
  color: var(--text-3);
}
.sink-md hr {
  border: none;
  height: 1px;
  background: var(--line-on-2);
  margin: 14px 0;
}
.sink-md table {
  border-collapse: collapse;
  width: 100%;
  margin: 10px 0;
  font-size: 0.93em;
  background: var(--surface-1);
  border-radius: var(--radius-12);
  overflow: hidden;
}
.sink-md th, .sink-md td {
  padding: 6px 10px;
  text-align: left;
  border-bottom: 1px solid var(--surface-3);
}
.sink-md th {
  font-weight: 600;
  color: var(--text-2);
  background: var(--surface-3);
}
.sink-md tr:last-child td { border-bottom: none; }
.sink-md img {
  max-width: 100%;
  height: auto;
  border-radius: var(--radius-12);
  display: block;
  margin: 8px 0;
}
.sink-md code.sink-inline-code,
.sink-md :not(pre) > code {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: var(--radius-6);
  background: var(--surface-3);
  color: var(--text-1);
  word-break: break-word;
}
.sink-md pre {
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: var(--radius-12);
  background: var(--surface-1);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.75;
  overflow-x: auto;
  color: var(--code-plain);
}
.sink-md-wrap pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.sink-md pre code {
  padding: 0;
  background: transparent;
  border-radius: 0;
  font-size: 12px;
}
/* A link is part of its line: as a box of its own (inline-flex), text selected and copied gets a line break around it. */
.sink-md-link-ext,
.sink-md-link-local {
  position: relative;
  padding-left: 18px;
}
.sink-md-link-ext {
  color: var(--harness);
  text-decoration: none;
  font-family: var(--font-sans);
}
.sink-md-link-ext:hover {
  text-decoration: underline;
}
.sink-md-link-local {
  color: var(--text-4);
  cursor: not-allowed;
  text-decoration: none;
  font-family: var(--font-sans);
}
.sink-md-link-local[data-clickable="true"] {
  color: var(--harness);
  cursor: pointer;
}
.sink-md-link-local[data-clickable="true"]:hover {
  text-decoration: underline;
}
/* A file name in code style keeps its look and takes the link's color. */
.sink-md .sink-md-link-local code {
  color: inherit;
}
/* In the link's own room on the left, so a line never ends between the icon and the link's first word. */
.sink-md-link-icon {
  position: absolute;
  left: 0;
  top: calc(0.6em - 7px);
  display: flex;
}
.sink-find-mark {
  background: var(--surface-4);
  color: var(--text-1);
  border-radius: var(--radius-match, 4px);
  padding: 0 1px;
}
.sink-find-mark[data-current="true"] {
  box-shadow: inset 0 0 0 2px var(--outline-focus);
}

/* highlight.js -> Sink --code-* syntax tokens */
.hljs { color: var(--code-plain); background: transparent; }
.hljs-keyword,
.hljs-selector-tag,
.hljs-literal,
.hljs-section,
.hljs-link,
.hljs-meta .hljs-keyword,
.hljs-built_in,
.hljs-type { color: var(--code-keyword); }
.hljs-string,
.hljs-regexp,
.hljs-addition,
.hljs-symbol,
.hljs-bullet,
.hljs-template-variable,
.hljs-meta .hljs-string { color: var(--code-string); }
.hljs-title,
.hljs-title.function_,
.hljs-title.class_,
.hljs-name,
.hljs-selector-id,
.hljs-selector-class,
.hljs-variable.language_ { color: var(--code-name); }
.hljs-attr,
.hljs-attribute,
.hljs-number,
.hljs-property,
.hljs-params,
.hljs-variable,
.hljs-meta,
.hljs-tag { color: var(--code-attribute); }
.hljs-comment,
.hljs-quote,
.hljs-doctag { color: var(--code-comment); }
.hljs-deletion { color: var(--git-removed); }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: 600; }
`;
  document.head.appendChild(style);
}

/* ----------------------------------------------------------------------------
 * Syntax Highlight Helper
 * ---------------------------------------------------------------------------- */

export function highlightCodeHtml(code: string, lang?: string): string {
  const cleanLang = (lang ?? '').trim().toLowerCase().split(/\s+/)[0];
  try {
    if (cleanLang && hljs.getLanguage(cleanLang)) {
      return hljs.highlight(code, { language: cleanLang, ignoreIllegals: true }).value;
    }
    if (code.length <= 12000) {
      return hljs.highlightAuto(code).value;
    }
  } catch {
    // Fall back to escaped plain text
  }
  return escapeHtml(code);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isExternalHref(href: string): boolean {
  const trimmed = href.trim();
  return /^(https?:\/\/|mailto:)/i.test(trimmed);
}

function isSafeExternalHref(href: string): boolean {
  try {
    const u = new URL(href.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

const EXTERNAL_SVG =
  '<span class="sink-md-link-icon" aria-hidden="true">' +
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M12 9.5v2.5a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1h2.5"/>' +
  '</svg></span>';

const FILE_SVG =
  '<span class="sink-md-link-icon" aria-hidden="true">' +
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 2.5h5.2L12.5 5.8V13a.8.8 0 01-.8.8H4a.8.8 0 01-.8-.8V3.3a.8.8 0 01.8-.8z"/>' +
  '<path d="M9 2.5V6h3.5"/>' +
  '</svg></span>';

function fileLinkHtml(href: string, inner: string): string {
  return `<span class="sink-md-link-local" data-sink-file-href="${escapeHtml(href)}" role="button" tabindex="0">${FILE_SVG}<span>${inner}</span></span>`;
}

/** Words in code style that aren't inside a link: they may name a file. */
const CODE_OPEN = '<code class="sink-inline-code" data-sink-code="">';
const CODE_IN_HTML = new RegExp(`${CODE_OPEN}([^<]*)</code>`, 'g');

const HTML_CHARS: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&nbsp;': '\u00a0',
};

/** The words in code style in a cleaned piece of HTML, as written. */
export function codeWordsIn(html: string): string[] {
  return [...html.matchAll(CODE_IN_HTML)].map((m) =>
    m[1].replace(/&(?:amp|lt|gt|quot|nbsp);/g, (char) => HTML_CHARS[char]),
  );
}

/** The same HTML with links around the words in code style that have one, in the order of `codeWordsIn`. */
export function withFileLinks(html: string, hrefs: Array<string | null>): string {
  let at = 0;
  return html.replace(CODE_IN_HTML, (code) => {
    const href = hrefs[at++];
    return href ? fileLinkHtml(href, code) : code;
  });
}

/**
 * How a piece of Markdown is read. `phone`: the phone page's rules (line
 * breaks kept, only Sink's own images). `userText`: a message the user typed:
 * each line break stays a line break. `documentHtml`: a Markdown document
 * shown in Preview, whose HTML (such as a README's `<details>`) is part of the
 * document and is drawn, cleaned. Everywhere else (every chat message, the
 * user's or an agent's) anything that looks like HTML shows as the characters
 * written: words in a chat are never page code.
 */
interface MarkedFlavor {
  phone: boolean;
  userText: boolean;
  documentHtml: boolean;
}

function createMarkedInstance({ phone, userText, documentHtml }: MarkedFlavor): Marked {
  const m = new Marked({ gfm: true, breaks: phone || userText });
  m.use({
    renderer: {
      html({ text }: Tokens.HTML | Tokens.Tag) {
        if (!documentHtml) return escapeHtml(text);
        return phone ? '' : false;
      },
      image({ href, text }) {
        if (!phone) return false;
        try {
          const url = new URL(href, window.location.href);
          if (url.origin === window.location.origin && /^https?:$/.test(url.protocol)) {
            return `<img src="${escapeHtml(url.href)}" alt="${escapeHtml(text)}">`;
          }
        } catch {
          // A malformed URL has no image to show.
        }
        return escapeHtml(text);
      },
      code({ text, lang }: Tokens.Code) {
        const cleanLang = (lang ?? '').trim();
        const highlighted = highlightCodeHtml(text, cleanLang);
        return `<pre><code class="hljs${cleanLang ? ` language-${escapeHtml(cleanLang)}` : ''}">${highlighted}</code></pre>`;
      },
      codespan({ text }: Tokens.Codespan) {
        return `${CODE_OPEN}${escapeHtml(text)}</code>`;
      },
      link({ href, title, tokens }: Tokens.Link) {
        // A name that is a link already stays the link it is.
        const inner = this.parser
          .parseInline(tokens)
          .replaceAll(CODE_OPEN, '<code class="sink-inline-code">');
        const safeHref = (href ?? '').trim();
        if (isExternalHref(safeHref) && isSafeExternalHref(safeHref)) {
          const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
          return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="sink-md-link-ext"${titleAttr}>${EXTERNAL_SVG}<span>${inner}</span></a>`;
        }
        return fileLinkHtml(safeHref, inner);
      },
    },
  });
  return m;
}

const markedInstances = new Map<string, Marked>();

function markedFor(flavor: MarkedFlavor): Marked {
  const key = `${flavor.phone ? 'phone' : 'desktop'}:${flavor.userText ? 'user' : 'reply'}:${flavor.documentHtml ? 'document' : 'chat'}`;
  let m = markedInstances.get(key);
  if (!m) {
    m = createMarkedInstance(flavor);
    markedInstances.set(key, m);
  }
  return m;
}

/** The HTML of a piece of text. `links`: the addresses that stand elsewhere in the whole text. */
export function markdownPieceHtml(text: string, flavor: MarkedFlavor, links: Links = {}): string {
  const marked = markedFor(flavor);
  const lexer = new Lexer(marked.defaults);
  Object.assign(lexer.tokens.links, links);
  return marked.parser(lexer.lex(text));
}

function renderSanitizedHtml(rawMarkdown: string, flavor: MarkedFlavor, links: Links): string {
  const html = markdownPieceHtml(rawMarkdown, flavor, links);
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: false },
    ADD_ATTR: ['target', 'rel', 'title', 'aria-hidden', 'data-sink-file-href', 'role', 'tabindex'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  });
}

/* ----------------------------------------------------------------------------
 * Reusable DiffView (used in CodeBlock, WorkBlock, StepsPanel, ApprovalCard)
 * ---------------------------------------------------------------------------- */

export interface DiffViewProps {
  diff: FileDiff;
  surface?: 'panel' | 'tint';
  showHeader?: boolean;
  maxLines?: number;
  style?: CSSProperties;
}

export function DiffView({
  diff,
  surface = 'panel',
  showHeader = true,
  maxLines,
  style,
}: DiffViewProps) {
  const [expanded, setExpanded] = useState(false);

  const lines = useMemo<DiffLine[]>(() => {
    if (diff.lines && diff.lines.length > 0) return diff.lines;
    if (diff.unifiedDiff) return parseUnifiedDiff(diff.unifiedDiff).lines;
    return [];
  }, [diff.lines, diff.unifiedDiff]);

  const shouldTruncate = maxLines !== undefined && !expanded && lines.length > maxLines;
  const visibleLines = shouldTruncate ? lines.slice(0, maxLines) : lines;

  return (
    <div
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: 12,
        lineHeight: '20px',
        background: surface === 'tint' ? 'var(--on-tint-code)' : 'var(--surface-1)',
        borderRadius: 'var(--radius-12)',
        overflow: 'hidden',
        padding: '6px 0',
        ...style,
      }}
    >
      {showHeader && diff.path ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '0 12px 4px',
            color: 'var(--text-3)',
          }}
        >
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {diff.path}
          </span>
          {diff.additions > 0 || diff.deletions > 0 ? (
            <span
              style={{
                display: 'inline-flex',
                gap: 6,
                marginLeft: 'auto',
                flexShrink: 0,
                fontWeight: 600,
              }}
            >
              {diff.additions > 0 ? (
                <span style={{ color: 'var(--git-added)' }}>+{diff.additions}</span>
              ) : null}
              {diff.deletions > 0 ? (
                <span style={{ color: 'var(--git-removed)' }}>−{diff.deletions}</span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}

      <div style={{ overflowX: 'auto' }}>
        {visibleLines.map((line, idx) => {
          const isAdd = line.type === 'add';
          const isRem = line.type === 'remove';
          const isHunk = line.type === 'hunk';
          const lineNum = isRem
            ? line.oldLineNumber
            : isAdd
              ? line.newLineNumber
              : (line.newLineNumber ?? line.oldLineNumber);
          const sign = isAdd ? '+' : isRem ? '−' : isHunk ? '' : ' ';

          return (
            <div
              key={idx}
              style={{
                display: 'flex',
                padding: '0 12px',
                whiteSpace: 'pre',
                minWidth: 'max-content',
                background: isAdd
                  ? 'var(--code-added-line)'
                  : isRem
                    ? 'var(--code-removed-line)'
                    : undefined,
                color: isAdd
                  ? 'var(--git-added)'
                  : isRem
                    ? 'var(--git-removed)'
                    : isHunk
                      ? 'var(--text-4)'
                      : 'var(--text-3)',
              }}
            >
              {lineNum !== undefined && lineNum !== null ? (
                <span
                  style={{
                    width: 28,
                    flexShrink: 0,
                    color: isAdd || isRem ? undefined : 'var(--code-line-number)',
                    userSelect: 'none',
                  }}
                >
                  {lineNum}
                </span>
              ) : null}
              {sign ? (
                <span style={{ width: 16, flexShrink: 0, userSelect: 'none' }}>{sign}</span>
              ) : null}
              <span>{line.content}</span>
            </div>
          );
        })}
      </div>

      {shouldTruncate ? (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--text-3)',
            fontFamily: 'var(--font-sans)',
            fontSize: 12,
            fontWeight: 600,
            padding: '6px 12px 2px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          Show {lines.length - maxLines!} more lines
          <SinkIcon icon="chevD" size={12} color="var(--text-3)" />
        </button>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Fenced CodeBlock Component (surface-1, radius-12, header + Copy button)
 * ---------------------------------------------------------------------------- */

export interface CodeBlockProps {
  code: string;
  buttonMinSize?: 'B';
  lang?: string;
  /** Plain code even for a Mermaid block (Diagrams Off, or a diagram Sink can't draw). */
  plain?: boolean;
  /** Only the code, without its own box and header (inside a Mermaid block's Code view). */
  bare?: boolean;
  /** False while the block's closing fence hasn't arrived yet (a reply still being written). Default true. */
  complete?: boolean;
}

export const CodeBlock = memo(function CodeBlock({
  code,
  lang,
  plain = false,
  bare = false,
  complete = true,
  buttonMinSize,
}: CodeBlockProps) {
  if (!plain && (lang ?? '').trim().toLowerCase() === 'mermaid')
    return <MermaidBlock code={code} complete={complete} buttonMinSize={buttonMinSize} />;
  return <PlainCodeBlock code={code} lang={lang} bare={bare} buttonMinSize={buttonMinSize} />;
});

function PlainCodeBlock({
  code,
  lang,
  bare,
  buttonMinSize,
}: Pick<CodeBlockProps, 'code' | 'lang' | 'bare' | 'buttonMinSize'>) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  // Wrap code (CHAT.md) is one saved setting: the button on any block flips it for every code block.
  const saved = useSettingsOptional();
  const wrap = saved?.settings.chat.codeWrap ?? false;

  useEffect(() => {
    ensureMarkdownStyles();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    }
  }, [code]);

  const cleanLang = (lang ?? '').trim().toLowerCase();

  // Render fenced ```diff blocks using Sink diff line tokens
  // Hooks run on every render in the same order, so this comes before the diff return (a diff skips the work).
  const highlighted = useMemo(
    () => (cleanLang === 'diff' ? '' : highlightCodeHtml(code, cleanLang)),
    [code, cleanLang],
  );

  if (cleanLang === 'diff') {
    const diffLines = parseUnifiedDiff(code).lines;
    return (
      <div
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
            justifyContent: 'space-between',
            height: 34,
            padding: '0 6px 0 12px',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              color: 'var(--text-3)',
            }}
          >
            diff
          </span>
          <SinkIconButton
            icon={copied ? 'check' : 'copy'}
            size="S"
            minSize={buttonMinSize}
            tone="quiet"
            label={copied ? 'Copied' : 'Copy diff'}
            onClick={() => void handleCopy()}
          />
        </div>
        <DiffView
          diff={{ path: '', additions: 0, deletions: 0, lines: diffLines }}
          showHeader={false}
          style={{ borderRadius: 0, paddingTop: 2 }}
        />
      </div>
    );
  }

  const pre = (
    <pre
      style={{
        margin: 0,
        padding: '2px 12px 10px',
        fontFamily: 'var(--font-mono)',
        fontSize: 12,
        lineHeight: 1.75,
        overflowX: 'auto',
        color: 'var(--code-plain)',
        background: 'transparent',
      }}
    >
      <code
        className={`hljs${cleanLang ? ` language-${cleanLang}` : ''}`}
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />
    </pre>
  );
  if (bare) return pre;

  return (
    <div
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
          justifyContent: 'space-between',
          height: 34,
          padding: '0 6px 0 12px',
        }}
      >
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            color: 'var(--text-3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {cleanLang || 'code'}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          {saved ? (
            <SinkIconButton
              icon="wrap"
              size="S"
              minSize={buttonMinSize}
              tone="quiet"
              active={wrap}
              label={wrap ? 'Stop wrapping code' : 'Wrap code'}
              onClick={() => saveSetting(saved.updateSettings, { chat: { codeWrap: !wrap } })}
            />
          ) : null}
          <SinkIconButton
            icon={copied ? 'check' : 'copy'}
            size="S"
            minSize={buttonMinSize}
            tone="quiet"
            label={copied ? 'Copied' : 'Copy code'}
            onClick={() => void handleCopy()}
          />
        </div>
      </div>
      {pre}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Markdown Component
 * ---------------------------------------------------------------------------- */

interface MarkdownSegment {
  kind: 'text' | 'code';
  /** The Markdown of a text, the code of a code block. */
  content: string;
  lang?: string;
  /** Text only: the addresses it uses that stand further down or up (`[text][1]` with `[1]: https://…`), as JSON. */
  links?: string;
  /** Code only: whether its closing fence is there yet. */
  complete?: boolean;
}

/** Whether a fenced code block has its closing fence (CommonMark: same character, at least as long). A reply still
 * being written has an open block at its end until the closing fence streams in. Indented code blocks are whole. */
export function codeBlockClosed(raw: string): boolean {
  const lines = raw.replace(/\n+$/, '').split('\n');
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0] ?? '');
  if (!open) return true;
  if (lines.length < 2) return false;
  const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines.at(-1) ?? '');
  return !!close && close[1][0] === open[1][0] && close[1].length >= open[1].length;
}

/** Of all addresses in the whole text, those that a piece of it may use. */
function linksUsedIn(text: string, links: Links): string | undefined {
  const names = Object.keys(links);
  if (names.length === 0) return undefined;
  const words = text.toLowerCase().replace(/\s+/g, ' ');
  const used = names.filter((name) => words.includes(`[${name}]`));
  return used.length > 0
    ? JSON.stringify(Object.fromEntries(used.map((name) => [name, links[name]])))
    : undefined;
}

/** A piece of text ends at the first block (paragraph, list, table…) that brings it to this many characters. */
const PIECE = 1500;

/**
 * The code blocks and the text between them. Long text comes in pieces, so that while a reply is written only its last
 * piece is drawn again; the ones before it stay the same whatever follows. A document whose HTML is drawn isn't cut: a
 * tag may open in one block and close in another.
 */
export function splitMarkdownSegments(markdown: string, flavor: MarkedFlavor): MarkdownSegment[] {
  const tokens = markedFor(flavor).lexer(markdown);
  const segments: MarkdownSegment[] = [];
  let text = '';

  const flushText = () => {
    if (text.trim().length > 0) {
      const links = linksUsedIn(text, tokens.links);
      segments.push({ kind: 'text', content: text, ...(links ? { links } : {}) });
    }
    text = '';
  };

  for (const tok of tokens) {
    if (tok.type === 'code') {
      flushText();
      const codeTok = tok as Tokens.Code;
      segments.push({
        kind: 'code',
        content: codeTok.text,
        lang: codeTok.lang,
        complete: codeBlockClosed(codeTok.raw),
      });
    } else {
      if (!flavor.documentHtml && text.length >= PIECE) flushText();
      text += tok.raw;
    }
  }
  flushText();
  return segments;
}

/** One piece of text, read and cleaned again only when it changed. */
const MarkdownPiece = memo(function MarkdownPiece({
  text,
  phone,
  userText,
  documentHtml,
  links,
  namesIn,
  canOpenFiles,
  localFileDisabledReason,
}: MarkedFlavor & {
  text: string;
  links?: string;
  namesIn?: string;
  canOpenFiles: boolean;
  localFileDisabledReason: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const plain = useMemo(
    () =>
      renderSanitizedHtml(
        text,
        { phone, userText, documentHtml },
        links ? (JSON.parse(links) as Links) : {},
      ),
    [text, phone, userText, documentHtml, links],
  );
  const words = useMemo(() => (namesIn ? codeWordsIn(plain) : []), [namesIn, plain]);
  const html = withFileLinks(plain, useNamedFileHrefs(namesIn, words));

  // Keep clickable state and tooltip in step on the file links, before they are seen.
  useLayoutEffect(() => {
    for (const node of ref.current?.querySelectorAll('[data-sink-file-href]') ?? []) {
      if (canOpenFiles) {
        const href = node.getAttribute('data-sink-file-href') ?? '';
        node.setAttribute('data-clickable', 'true');
        node.setAttribute('title', `Open ${readableHref(href)}`);
      } else {
        node.removeAttribute('data-clickable');
        node.setAttribute('title', localFileDisabledReason);
      }
    }
  }, [html, canOpenFiles, localFileDisabledReason]);

  return <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
});

function readableHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/**
 * The text of a reply that is still being written, without a last line that says nothing yet: a "-" alone under a line
 * of text would make that line a heading until the rest of the new list line comes.
 */
export function withoutHalfLine(text: string): string {
  return text.replace(/(\S[ \t]*)\n[ \t]*(?:-+|=+)[ \t]*$/, '$1');
}

export interface MarkdownProps {
  content: string;
  /** The text is still being written. */
  growing?: boolean;
  phone?: boolean;
  /** The text is a message the user typed: line breaks kept. */
  userText?: boolean;
  /** A Markdown document (Preview): its HTML is drawn, cleaned. Without it, HTML shows as the characters written. */
  documentHtml?: boolean;
  className?: string;
  style?: CSSProperties;
  /** The project whose files the names in code style may stand for: such a name becomes a link. */
  namesIn?: string;
  /** Opens a local file href (e.g. `src/Nav.tsx:42`). Omit when Code Editor is Off or unplaced. */
  onOpenLocalFile?: (href: string) => void;
  /** Tooltip shown on local file links when `onOpenLocalFile` is omitted. */
  localFileDisabledReason?: string;
}

export function Markdown(props: MarkdownProps) {
  const codeWrap = useSettingsOptional()?.settings.chat.codeWrap ?? false;
  return <MarkdownText {...props} codeWrap={codeWrap} />;
}

/** The text itself: not drawn again when only something else in Sink changed. A long chat holds hundreds of these. */
const MarkdownText = memo(function MarkdownText({
  content: written,
  growing = false,
  phone = false,
  userText = false,
  documentHtml = false,
  namesIn,
  className,
  style,
  onOpenLocalFile,
  localFileDisabledReason = 'Turn on the Code Editor to open files.',
  codeWrap,
}: MarkdownProps & { codeWrap: boolean }) {
  const content = growing ? withoutHalfLine(written) : written;

  useEffect(() => {
    ensureMarkdownStyles();
  }, []);

  const segments = useMemo(() => {
    if (!content) return [];
    return splitMarkdownSegments(content, { phone, userText, documentHtml });
  }, [content, phone, userText, documentHtml]);

  if (!content) return null;

  return (
    <div
      className={['sink-md', codeWrap ? 'sink-md-wrap' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      style={style}
      onClick={(e) => {
        if (!onOpenLocalFile) return;
        const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
          '[data-sink-file-href]',
        );
        if (!target) return;
        const href = target.getAttribute('data-sink-file-href');
        if (href) {
          e.preventDefault();
          onOpenLocalFile(href);
        }
      }}
      onKeyDown={(e) => {
        if (!onOpenLocalFile || (e.key !== 'Enter' && e.key !== ' ')) return;
        const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
          '[data-sink-file-href]',
        );
        if (!target) return;
        const href = target.getAttribute('data-sink-file-href');
        if (href) {
          e.preventDefault();
          onOpenLocalFile(href);
        }
      }}
    >
      {segments.map((seg, idx) =>
        seg.kind === 'code' ? (
          <CodeBlock
            key={`c-${idx}`}
            code={seg.content}
            lang={seg.lang}
            complete={seg.complete}
            buttonMinSize={phone ? 'B' : undefined}
          />
        ) : (
          <MarkdownPiece
            key={`h-${idx}`}
            text={seg.content}
            phone={phone}
            userText={userText}
            documentHtml={documentHtml}
            links={seg.links}
            namesIn={namesIn}
            canOpenFiles={onOpenLocalFile !== undefined}
            localFileDisabledReason={localFileDisabledReason}
          />
        ),
      )}
    </div>
  );
});
