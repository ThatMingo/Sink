import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createDefaultLayoutState, updateContainerConfig } from '@sink/shared';
import { createTestWorkspace, type TestWorkspace } from './test-helpers.js';

function withWorkspace(run: (ws: TestWorkspace, dir: string) => void): void {
  const ws = createTestWorkspace();
  try {
    run(ws, path.join(ws.dataDir, 'layouts'));
  } finally {
    ws.cleanup();
  }
}
const files = (dir: string) => fs.readdirSync(dir).sort();

describe('Group 5: the saved layout', () => {
  it('keeps a copy of a layout that cannot be read, and says so once', () =>
    withWorkspace((ws, dir) => {
      ws.store.saveLayout('admin', createDefaultLayoutState());
      const [file] = files(dir);
      for (const text of [
        '{"version":2,',
        '{"version":3,"future":true}',
        '{"version":2,"containers":{}}',
      ]) {
        for (const f of files(dir)) if (f.includes('.damaged-')) fs.rmSync(path.join(dir, f));
        fs.writeFileSync(path.join(dir, file), text);
        const first = ws.store.getLayoutForBootstrap('admin');
        assert.equal(first.layoutWasCorrupt, true);
        const copy = files(dir).find((f) => f.includes('.damaged-'));
        assert.ok(copy, 'a copy is kept');
        assert.equal(fs.readFileSync(path.join(dir, copy), 'utf8'), text);
        assert.equal(ws.store.getLayoutForBootstrap('admin').layoutWasCorrupt, false);
      }
    }));

  it('never writes over a layout it could not read', () =>
    withWorkspace((ws, dir) => {
      ws.store.saveLayout('admin', createDefaultLayoutState());
      const [file] = files(dir);
      const full = path.join(dir, file);
      const text = fs.readFileSync(full, 'utf8');
      fs.chmodSync(full, 0o000);
      try {
        assert.equal(ws.store.getLayoutForBootstrap('admin').layoutWasCorrupt, true);
        assert.throws(() => ws.store.saveLayout('admin', createDefaultLayoutState()), /saved over/);
        assert.throws(() => ws.store.resetLayout('admin'), /saved over/);
      } finally {
        fs.chmodSync(full, 0o600);
      }
      assert.equal(fs.readFileSync(full, 'utf8'), text);
      assert.equal(ws.store.saveLayout('admin', createDefaultLayoutState()).saved, true);
    }));

  it('refuses a layout with missing parts and keeps the saved one', () =>
    withWorkspace((ws) => {
      const saved = ws.store.saveLayout('admin', createDefaultLayoutState()).layout;
      for (const bad of [
        undefined,
        [],
        {},
        { ...saved, containers: {} },
        { ...saved, floatings: 'x' },
      ]) {
        assert.throws(
          () => ws.store.saveLayout('admin', bad),
          (err: { statusCode?: number; status?: number }) => (err.statusCode ?? err.status) === 400,
        );
      }
      assert.deepEqual(ws.store.getLayout('admin'), saved);
    }));

  it('does not let a device that is behind save over a newer layout', () =>
    withWorkspace((ws) => {
      const start = ws.store.saveLayout('admin', createDefaultLayoutState()).layout;
      const newer = ws.store.saveLayout(
        'admin',
        updateContainerConfig(start, 'sidebar', { size: 333 }),
        { baseRevision: start.revision },
      );
      assert.equal(newer.saved, true);
      const late = ws.store.saveLayout(
        'admin',
        updateContainerConfig(start, 'topBar', { visible: false }),
        { baseRevision: start.revision },
      );
      assert.equal(late.saved, false);
      assert.equal(late.layout.containers.sidebar.size, 333);
      assert.deepEqual(ws.store.getLayout('admin'), newer.layout);
    }));

  it("keeps each user's layout apart", () =>
    withWorkspace((ws, dir) => {
      for (const name of ['a/b', 'a_b', 'A/b', '../x'])
        ws.store.saveLayout(name, createDefaultLayoutState());
      assert.equal(new Set(files(dir).map((f) => f.toLowerCase())).size, 4);
    }));
});
