import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canOpenInCodeEditorFromPreview,
  classifyPreviewFile,
  computePreviewViewportScale,
  extractRtfPlainText,
  isPreviewPrimaryDocument,
  normalizeLocalPreviewUrl,
  parseCsvRows,
  resolveFileOpenTarget,
} from '../src/lib/preview-utils.js';
import { consumePendingOpenPreview, requestOpenPreview } from '../src/state/workspace-events.js';

describe('Step 5: Preview document & web helpers', () => {
  it('classifies document types and Code Editor eligibility accurately', () => {
    assert.equal(classifyPreviewFile('README.md'), 'markdown');
    assert.equal(classifyPreviewFile('index.html'), 'html');
    assert.equal(classifyPreviewFile('visits.csv'), 'csv');
    assert.equal(classifyPreviewFile('brand.pdf'), 'pdf');
    assert.equal(classifyPreviewFile('spec.docx'), 'docx');
    assert.equal(classifyPreviewFile('logo.png'), 'image');
    assert.equal(classifyPreviewFile('notes.txt'), 'text');

    assert.equal(canOpenInCodeEditorFromPreview('markdown'), true);
    assert.equal(canOpenInCodeEditorFromPreview('html'), true);
    assert.equal(canOpenInCodeEditorFromPreview('csv'), true);
    assert.equal(canOpenInCodeEditorFromPreview('text'), true);
    assert.equal(canOpenInCodeEditorFromPreview('pdf'), false);
    assert.equal(canOpenInCodeEditorFromPreview('docx'), false);
    assert.equal(canOpenInCodeEditorFromPreview('image'), false);

    assert.equal(isPreviewPrimaryDocument('brand.pdf'), true);
    assert.equal(isPreviewPrimaryDocument('spec.docx'), true);
    assert.equal(isPreviewPrimaryDocument('photo.webp'), true);
    assert.equal(isPreviewPrimaryDocument('src/app.ts'), false);
  });

  it('parses RFC-4180 CSV with quoted commas, escaped quotes, and multiline values', () => {
    const csv =
      'date,page,note\n2026-11-14,"/docs","Hello, ""world"""\n2026-11-15,"/blog","line1\nline2"';
    const rows = parseCsvRows(csv);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], ['date', 'page', 'note']);
    assert.deepEqual(rows[1], ['2026-11-14', '/docs', 'Hello, "world"']);
    assert.deepEqual(rows[2], ['2026-11-15', '/blog', 'line1\nline2']);
  });

  it('normalizes local/LAN addresses, identifies external URLs, and computes viewport scale', () => {
    const local = normalizeLocalPreviewUrl('localhost:5173');
    assert.ok(!('error' in local));
    assert.equal(local.url, 'http://localhost:5173/');
    assert.equal(local.isLocal, true);

    const lan = normalizeLocalPreviewUrl('http://192.168.1.50:3088/');
    assert.ok(!('error' in lan));
    assert.equal(lan.isLocal, true);

    const ext = normalizeLocalPreviewUrl('https://example.com/page');
    assert.ok(!('error' in ext));
    assert.equal(ext.isLocal, false);

    assert.equal(computePreviewViewportScale(390, 520), 1);
    assert.equal(computePreviewViewportScale(1440, 720), 0.5);

    const plain = extractRtfPlainText('{\\rtf1\\ansi Hello\\par World}');
    assert.ok(plain.includes('Hello') && plain.includes('World'));
  });

  it('queues pending Preview open requests when Preview panel is unmounted', () => {
    requestOpenPreview({ projectId: 'p1', path: 'README.md' });
    const req = consumePendingOpenPreview();
    assert.deepEqual(req, { projectId: 'p1', path: 'README.md' });
    assert.equal(consumePendingOpenPreview(), null);
  });

  it('opens documents in Preview and code files in the Code Editor, with fallbacks', () => {
    const both = { preview: true, codeEditor: true };
    assert.equal(resolveFileOpenTarget('index.html', both), 'preview');
    assert.equal(resolveFileOpenTarget('README.md', both), 'preview');
    assert.equal(resolveFileOpenTarget('photo.png', both), 'preview');
    assert.equal(resolveFileOpenTarget('notes.rtf', both), 'preview');
    assert.equal(resolveFileOpenTarget('src/app.ts', both), 'code-editor');
    // The owner's case: Code Editor not in the layout, Preview is.
    const previewOnly = { preview: true, codeEditor: false };
    assert.equal(resolveFileOpenTarget('index.html', previewOnly), 'preview');
    assert.equal(resolveFileOpenTarget('src/app.ts', previewOnly), 'preview');
    // Preview unavailable: Markdown and HTML fall back to the Code Editor, binary documents can't open.
    const editorOnly = { preview: false, codeEditor: true };
    assert.equal(resolveFileOpenTarget('index.html', editorOnly), 'code-editor');
    assert.equal(resolveFileOpenTarget('report.pdf', editorOnly), null);
    assert.equal(resolveFileOpenTarget('src/app.ts', { preview: false, codeEditor: false }), null);
  });
});
