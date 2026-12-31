import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  ACTIVE_PANEL_IDS,
  createDefaultLayoutState,
  dropPanelOnContainer,
  dropPanelOnTile,
  findPanelLocation,
  findTileById,
  removePanelFromLayout,
  revealPanel,
  updateContainerConfig,
  updateSplitWeightsByIds,
  type LayoutState,
} from '@sink/shared';
import {
  LayoutConflict,
  LayoutSync,
  applyLiveChange,
  type LayoutEdit,
} from '../src/state/layout-sync';

/** Works like the server: one revision at a time, and 409 for a device that is behind. */
class FakeServer {
  layout: LayoutState = { ...createDefaultLayoutState(), revision: 1 };
  fail: Error | null = null;
  loseAnswer = false;
  hold: Promise<void> | null = null;
  saves = 0;
  async save(layout: LayoutState, opts: { baseRevision: number; saveId: string }) {
    this.saves += 1;
    if (this.fail) throw this.fail;
    if (this.hold) await this.hold;
    if (opts.baseRevision !== this.layout.revision) throw new LayoutConflict(this.layout);
    this.layout = { ...layout, revision: opts.baseRevision + 1, saveId: opts.saveId };
    if (this.loseAnswer) {
      this.loseAnswer = false;
      throw new Error('connection lost');
    }
    return this.layout;
  }
  async reset() {
    if (this.fail) throw this.fail;
    this.layout = { ...createDefaultLayoutState(), revision: this.layout.revision! + 1 };
    return this.layout;
  }
}

const open: LayoutSync[] = [];
function device(server: FakeServer, over: { delayMs?: number; retryMs?: number } = {}) {
  const errors: unknown[] = [];
  const sync = new LayoutSync(
    {
      save: (l, o) => server.save(l, o),
      reset: () => server.reset(),
      onChange: () => {},
      onSaveFailed: (e) => errors.push(e),
      delayMs: over.delayMs ?? 100_000,
      retryMs: over.retryMs ?? 100_000,
    },
    server.layout,
  );
  open.push(sync);
  return { sync, errors };
}
afterEach(() => open.splice(0).forEach((s) => s.clear(createDefaultLayoutState())));

const size = (n: number) => (l: LayoutState) => updateContainerConfig(l, 'sidebar', { size: n });
const toggleSide = (l: LayoutState) =>
  updateContainerConfig(l, 'sidebar', { visible: !l.containers.sidebar.visible });

describe('Group 5: layout changes are not lost', () => {
  it('two devices changing different things both keep their change', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    a.sync.update(size(300));
    b.sync.update(toggleSide);
    await a.sync.flush();
    await b.sync.flush();
    assert.equal(server.layout.containers.sidebar.size, 300);
    assert.equal(server.layout.containers.sidebar.visible, false);
    assert.equal(b.sync.current.containers.sidebar.size, 300);
  });

  it('a change from another device keeps unsaved changes here, and what is open here', () => {
    const server = new FakeServer();
    const a = device(server);
    a.sync.update((l) => ({ ...l, activeSessionId: 'mine' }));
    a.sync.update(size(310));
    a.sync.remote({ ...toggleSide(server.layout), activeSessionId: 'theirs', revision: 2 });
    assert.equal(a.sync.current.containers.sidebar.size, 310);
    assert.equal(a.sync.current.containers.sidebar.visible, false);
    assert.equal(a.sync.current.activeSessionId, 'mine');
    assert.equal(a.sync.hasUnsaved, true);
  });

  it('a save that arrived but was not answered is not done twice', async () => {
    const server = new FakeServer();
    const a = device(server);
    a.sync.update(toggleSide);
    server.loseAnswer = true;
    await a.sync.flush();
    assert.equal(server.layout.containers.sidebar.visible, false);
    a.sync.update(size(290));
    await a.sync.flush();
    assert.equal(server.layout.containers.sidebar.visible, false);
    assert.equal(server.layout.containers.sidebar.size, 290);
    // The same after a reconnect, which brings the server's layout first
    server.loseAnswer = true;
    a.sync.update(toggleSide);
    await a.sync.flush();
    a.sync.load(server.layout, { keepOpen: true });
    assert.equal(a.sync.current.containers.sidebar.visible, true);
    assert.equal(a.sync.hasUnsaved, false);
  });

  it('a failed save is said once, kept, and tried again', async () => {
    const server = new FakeServer();
    const a = device(server, { delayMs: 1, retryMs: 5 });
    server.fail = new Error('down');
    a.sync.update(size(301));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(server.saves >= 2);
    assert.equal(a.errors.length, 1);
    server.fail = null;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(server.layout.containers.sidebar.size, 301);
    assert.equal(a.sync.hasUnsaved, false);
  });

  it('changes made while a save is under way are kept', async () => {
    const server = new FakeServer();
    const a = device(server);
    let go = () => {};
    server.hold = new Promise((r) => (go = r));
    a.sync.update(size(300));
    const saving = a.sync.flush();
    await Promise.resolve();
    await Promise.resolve();
    a.sync.update(toggleSide);
    server.hold = null;
    go();
    await saving;
    assert.equal(a.sync.current.containers.sidebar.visible, false);
    await a.sync.flush();
    assert.equal(server.layout.containers.sidebar.visible, false);
    assert.equal(server.layout.containers.sidebar.size, 300);
  });

  it('a failed Save or Reset loses nothing that was waiting', async () => {
    const server = new FakeServer();
    const a = device(server);
    a.sync.update(size(305));
    server.fail = new Error('down');
    await assert.rejects(a.sync.replace(createDefaultLayoutState()));
    await assert.rejects(a.sync.reset());
    assert.equal(a.sync.current.containers.sidebar.size, 305);
    server.fail = null;
    await a.sync.flush();
    assert.equal(server.layout.containers.sidebar.size, 305);
  });

  it('Save keeps what was opened during Edit Layout, and replaces the rest', async () => {
    const server = new FakeServer();
    const a = device(server);
    const draft = size(350)(a.sync.current);
    a.sync.update((l) => ({ ...l, activeSessionId: 'opened-meanwhile' }));
    server.layout = { ...server.layout, revision: 7 };
    await a.sync.replace(draft);
    assert.equal(server.layout.containers.sidebar.size, 350);
    assert.equal(server.layout.activeSessionId, 'opened-meanwhile');
    assert.equal(a.sync.hasUnsaved, false);
  });

  it('Save in Edit Layout keeps a different change made on another device', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    const base = a.sync.current;
    const draft = dropPanelOnContainer(base, 'plan', 'sidebar', {
      kind: 'insert-section',
      sectionId: 'sec-sidebar-projects',
      side: 'right',
    });
    b.sync.update(toggleSide);
    await b.sync.flush();
    await a.sync.replace(draft, base);
    assert.deepEqual(
      server.layout.containers.sidebar.sectionTree,
      draft.containers.sidebar.sectionTree,
    );
    assert.equal(server.layout.containers.sidebar.visible, false);
  });

  const placesOf = (layout: LayoutState) =>
    Object.fromEntries(
      ACTIVE_PANEL_IDS.map((id) => [id, JSON.stringify(findPanelLocation(layout, id))]),
    );

  it('Save in Edit Layout wins when both devices placed the same Panel, and the other device follows', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    const base = a.sync.current;
    const draft = dropPanelOnTile(base, 'plan', 'tile-chat', 'center');
    b.sync.update((layout) =>
      dropPanelOnContainer(layout, 'plan', 'sidebar', {
        kind: 'section-tab',
        sectionId: 'sec-sidebar-projects',
      }),
    );
    await b.sync.flush();
    await a.sync.replace(draft, base);
    assert.deepEqual(placesOf(server.layout), placesOf(draft));
    assert.deepEqual(a.sync.current, server.layout);
    b.sync.remote(server.layout);
    assert.deepEqual(placesOf(b.sync.current), placesOf(draft));
    // Nothing is left that would clash again.
    const again = dropPanelOnTile(a.sync.current, 'usage', 'tile-chat', 'left');
    await a.sync.replace(again, a.sync.current);
    assert.deepEqual(placesOf(server.layout), placesOf(again));
  });

  it('a divider dragged after a Tile was added is no clash with itself, and keeps what another device changed', async () => {
    const server = new FakeServer();
    const a = device(server);
    const b = device(server);
    const row = a.sync.current.mainTiles;
    assert.ok(row?.kind === 'split');
    const start = a.sync.current;
    let edit: LayoutEdit = {
      base: start,
      draft: dropPanelOnTile(start, 'plan', 'tile-preview', 'right'),
    };
    const live = (updater: (layout: LayoutState) => LayoutState) => {
      a.sync.update(updater);
      edit = applyLiveChange(edit, updater);
    };
    const wide = Object.fromEntries(row.children.map((child, i) => [child.id, 100 * (i + 1)]));
    live((layout) => updateSplitWeightsByIds(layout, row.id, wide));
    // The saved layout and what the edit started from stay the same thing, so only the draft counts as edited.
    assert.deepEqual(edit.base, a.sync.current);
    b.sync.update(toggleSide);
    await b.sync.flush();
    await a.sync.replace(edit.draft, edit.base);
    assert.deepEqual(server.layout.mainTiles, edit.draft.mainTiles);
    assert.equal(findPanelLocation(server.layout, 'plan')?.host, 'tile');
    assert.equal(server.layout.containers.sidebar.visible, false);
  });

  it('a Panel that goes back to its last place gets the same section in every copy of the layout', () => {
    const layout: LayoutState = {
      ...removePanelFromLayout(createDefaultLayoutState(), 'plan'),
      lastPlace: { plan: { host: 'container', hostId: 'sidebar', sectionId: 'gone' } },
    };
    assert.deepEqual(revealPanel(layout, 'plan'), revealPanel(layout, 'plan'));
    assert.equal(findPanelLocation(revealPanel(layout, 'plan'), 'plan')?.host, 'container');
  });

  it('a late answer to Reset does not bring back an older layout', async () => {
    const server = new FakeServer();
    const a = device(server);
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    const reset = server.reset.bind(server);
    server.reset = async () => {
      const layout = await reset();
      await waiting;
      return layout;
    };
    const done = a.sync.reset();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const newer = { ...size(300)(server.layout), revision: server.layout.revision! + 1 };
    a.sync.remote(newer);
    answer();
    await done;
    assert.deepEqual(a.sync.current, newer);
  });

  for (const where of ['here', 'on another device'] as const) {
    it(`Save in Edit Layout is no clash with a Panel without a place that opened meanwhile ${where}`, async () => {
      const server = new FakeServer();
      server.layout = {
        ...['preview', 'files'].reduce(
          (layout, id) => removePanelFromLayout(layout, id as 'preview'),
          server.layout,
        ),
        lastPlace: {},
      };
      const a = device(server);
      const b = device(server);
      const base = a.sync.current;
      const open = (layout: LayoutState) => revealPanel(revealPanel(layout, 'preview'), 'files');
      let draft = dropPanelOnTile(base, 'plan', 'tile-chat', 'right');
      if (where === 'here') {
        a.sync.update(open);
        draft = open(draft);
      } else {
        b.sync.update(open);
        await b.sync.flush();
      }
      await a.sync.replace(draft, base);
      assert.equal(findPanelLocation(server.layout, 'plan')?.host, 'tile');
      assert.equal(findTileById(server.layout.mainTiles, 'tile-preview')?.visible, true);
      assert.equal(findPanelLocation(server.layout, 'files')?.host, 'floating');
    });
  }

  it('closing the page sends what is waiting at once', () => {
    const server = new FakeServer();
    let keepalive = false;
    const sync = new LayoutSync(
      {
        save: async (l, o) => {
          keepalive = Boolean(o.keepalive);
          return { ...l, revision: 2 };
        },
        reset: () => server.reset(),
        onChange: () => {},
        onSaveFailed: () => {},
        delayMs: 100_000,
      },
      server.layout,
    );
    sync.flushOnClose();
    assert.equal(keepalive, false);
    sync.update(size(300));
    sync.flushOnClose();
    assert.equal(keepalive, true);
  });

  it('signing out leaves nothing for the next user', async () => {
    const server = new FakeServer();
    const a = device(server);
    a.sync.update(size(300));
    a.sync.clear(createDefaultLayoutState());
    await a.sync.flush();
    assert.equal(server.saves, 0);
  });
});
