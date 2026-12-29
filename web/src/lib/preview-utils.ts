export type PreviewDocumentKind = 'markdown' | 'html' | 'csv' | 'pdf' | 'docx' | 'image' | 'text';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg']);
const MD_EXTS = new Set(['md', 'markdown', 'mdx']);
const HTML_EXTS = new Set(['html', 'htm']);
const CSV_EXTS = new Set(['csv', 'tsv']);

export function classifyPreviewFile(relPath: string): PreviewDocumentKind {
  const base = relPath.split('/').pop()?.toLowerCase() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1) : '';

  if (MD_EXTS.has(ext)) return 'markdown';
  if (HTML_EXTS.has(ext)) return 'html';
  if (CSV_EXTS.has(ext)) return 'csv';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (IMAGE_EXTS.has(ext)) return 'image';
  return 'text';
}

/**
 * `PREVIEW.md` line 14: Open in Code Editor is offered for Markdown, HTML, CSV, and plain text.
 */
export function canOpenInCodeEditorFromPreview(kind: PreviewDocumentKind): boolean {
  return kind === 'markdown' || kind === 'html' || kind === 'csv' || kind === 'text';
}

/**
 * Files that naturally open in Preview on double-click in File Explorer (binary documents).
 */
export function isPreviewPrimaryDocument(relPath: string): boolean {
  const kind = classifyPreviewFile(relPath);
  return kind === 'pdf' || kind === 'docx' || kind === 'image';
}

/**
 * RFC-4180 compliant CSV/TSV parser supporting quoted fields, escaped quotes, and embedded newlines.
 */
export function parseCsvRows(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;

/** An address on Sink's own machine, whose page Preview shows through Sink (PREVIEW.md "Web pages"). */
export function isSinkMachineAddress(url: string): boolean {
  try {
    return /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Normalizes and validates a local/home-network Preview address (`PREVIEW.md` lines 22–24).
 * Returns `{ url, isLocal }` or `{ error }`.
 */
export function normalizeLocalPreviewUrl(
  rawInput: string,
): { url: string; display: string; isLocal: boolean } | { error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) return { error: 'Enter a local address such as localhost:5173.' };

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    return { error: 'Enter a valid local address such as localhost:5173.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Only http:// and https:// addresses are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = LOCAL_HOST_RE.test(host);
  const display = parsed
    .toString()
    .replace(/^http:\/\//i, '')
    .replace(/\/$/, '');
  return { url: parsed.toString(), display, isLocal };
}

export type PreviewViewportPreset = 'fit' | 'phone' | 'tablet' | 'desktop' | 'custom';

export const PREVIEW_PRESET_WIDTHS: Record<
  Exclude<PreviewViewportPreset, 'fit' | 'custom'>,
  number
> = {
  phone: 390,
  tablet: 820,
  desktop: 1440,
};

/**
 * Scales down pages wider than the Preview container so they fit cleanly (`PREVIEW.md` line 30).
 */
export function computePreviewViewportScale(targetWidth: number, containerWidth: number): number {
  if (!Number.isFinite(targetWidth) || targetWidth <= 0) return 1;
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  if (targetWidth <= containerWidth) return 1;
  return Math.max(0.15, containerWidth / targetWidth);
}

/**
 * Strips basic RTF control words so `.rtf` files display readable plain text natively.
 */
export function extractRtfPlainText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'[0-9a-f]{2}/gi, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .trim();
}

/**
 * `TERMS.md`: a document (Markdown, HTML, PDF, Word, rich text or an image) opens in
 * Preview; any other file is a code file and opens in the Code Editor.
 */
export function isPreviewDocument(relPath: string): boolean {
  const kind = classifyPreviewFile(relPath);
  if (
    kind === 'markdown' ||
    kind === 'html' ||
    kind === 'pdf' ||
    kind === 'docx' ||
    kind === 'image'
  ) {
    return true;
  }
  return /\.rtf$/i.test(relPath);
}

export type FileOpenTarget = 'preview' | 'code-editor';

/**
 * Where opening a file goes (`CHAT.md` file links; File Explorer opens files the same way):
 * documents in Preview, code files in the Code Editor, falling back to the other Module
 * when the preferred one can't be used (Off, or its Panel in a Container that is Off):
 * a code file can show in Preview as plain text, and Markdown/HTML can open in the
 * Code Editor. `null` means neither can open it.
 */
export function resolveFileOpenTarget(
  relPath: string,
  available: { preview: boolean; codeEditor: boolean },
): FileOpenTarget | null {
  const kind = classifyPreviewFile(relPath);
  if (isPreviewDocument(relPath)) {
    if (available.preview) return 'preview';
    if ((kind === 'markdown' || kind === 'html') && available.codeEditor) return 'code-editor';
    return null;
  }
  if (available.codeEditor) return 'code-editor';
  if (available.preview) return 'preview';
  return null;
}
