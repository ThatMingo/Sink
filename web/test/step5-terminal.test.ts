import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findTerminalLineLinks } from '../src/lib/terminal-links.js';

describe('Step 5: Terminal visible-line link detection', () => {
  it('finds web URLs and file paths with optional line/col while skipping version numbers and IPs', () => {
    const viteLine =
      '  VITE v6.0.3  Local: http://localhost:5173/  Network: http://192.168.1.24:5173/';
    const links1 = findTerminalLineLinks(viteLine);
    assert.deepEqual(
      links1.map((l) => ({ kind: l.kind, text: l.text })),
      [
        { kind: 'url', text: 'http://localhost:5173/' },
        { kind: 'url', text: 'http://192.168.1.24:5173/' },
      ],
    );

    const errLine = 'Error at src/components/Nav.tsx:42:7 (see https://example.com/docs).';
    const links2 = findTerminalLineLinks(errLine);
    assert.equal(links2.length, 2);
    assert.equal(links2[0].kind, 'file');
    assert.equal(links2[0].filePath, 'src/components/Nav.tsx');
    assert.equal(links2[0].line, 42);
    assert.equal(links2[0].column, 7);
    assert.equal(links2[1].kind, 'url');
    assert.equal(links2[1].text, 'https://example.com/docs');

    const skipLine = 'version v1.2.3 on 192.168.1.50 and ../escape.ts';
    assert.deepEqual(findTerminalLineLinks(skipLine), []);
  });
});
