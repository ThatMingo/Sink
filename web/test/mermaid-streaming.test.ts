// Mermaid in a reply that is still being written (owner's bug, 2026-12-09): a diagram is drawn only once its code
// block's closing fence has arrived. Before that it shows as code, so it doesn't flip between code and half diagrams.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codeBlockClosed } from '../src/components/Markdown.js';

test('codeBlockClosed tells a finished fenced block from one still being written', () => {
  assert.equal(codeBlockClosed('```mermaid\nflowchart TD\n  A --- B\n```'), true);
  assert.equal(codeBlockClosed('```mermaid\nflowchart TD\n  A --- B\n```\n\n'), true);
  assert.equal(codeBlockClosed('~~~mermaid\nflowchart TD\n~~~'), true);
  assert.equal(codeBlockClosed('````mermaid\nflowchart TD\n`````'), true);
  assert.equal(codeBlockClosed('  ```mermaid\nflowchart TD\n  ```  '), true);
  // Still being written.
  assert.equal(codeBlockClosed('```mermaid'), false);
  assert.equal(codeBlockClosed('```mermaid\nflowchart TD\n  A --- B'), false);
  assert.equal(codeBlockClosed('```mermaid\nflowchart TD\n  A --- B\n``'), false);
  assert.equal(codeBlockClosed('````mermaid\nflowchart TD\n```'), false);
  assert.equal(codeBlockClosed('```mermaid\nflowchart TD\n~~~'), false);
  // An indented code block has no fence: always whole.
  assert.equal(codeBlockClosed('    flowchart TD\n    A --- B'), true);
});
