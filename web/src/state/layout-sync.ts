import {
  CONTAINER_IDS,
  findPanelLocation,
  listAllTiles,
  normalizeLayoutState,
  panelsOpenedSince,
  removePanelFromLayout,
  revealPanel,
  type LayoutState,
} from '@sink/shared';

/** Keeps one device's layout and the server's saved layout together. */
export interface LayoutSyncDeps {
  /** Rejects with `{ status: 409, layout }` when another device saved since. */
  save(
    layout: LayoutState,
    opts: { baseRevision: number; saveId: string; keepalive?: boolean },
  ): Promise<LayoutState>;
  reset(): Promise<LayoutState>;
  onChange(layout: LayoutState): void;
  /** Called once when saving starts to fail, until it works again. */
  onSaveFailed(error: unknown): void;
  newId?(): string;
  delayMs?: number;
  retryMs?: number;
}

type Updater = (prev: LayoutState) => LayoutState;

/** One change made here that the server hasn't confirmed yet. */
interface Change {
  run: Updater;
}

export class LayoutConflict extends Error {
  readonly status = 409;
  constructor(readonly layout: LayoutState) {
    super('The layout was changed on another device.');
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, i) => same(value, b[i]));
  if (!record(a) || !record(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}

function editConflict(): never {
  throw new Error(
    'The same part of the layout changed on another device. Your Edit Layout changes are still open.',
  );
}

function hasId(value: unknown): value is Record<string, unknown> & { id: string } {
  return record(value) && typeof value.id === 'string';
}

/** Keep unrelated changes that another device saved while this draft was open. */
function mergeEdit(before: unknown, draft: unknown, current: unknown): unknown {
  if (same(draft, before) || same(draft, current)) return current;
  if (same(current, before)) return draft;

  if (
    Array.isArray(before) &&
    Array.isArray(draft) &&
    Array.isArray(current) &&
    before.every(hasId) &&
    draft.every(hasId) &&
    current.every(hasId)
  ) {
    const order = mergeEdit(
      before.map((item) => item.id),
      draft.map((item) => item.id),
      current.map((item) => item.id),
    ) as string[];
    const toMap = (items: typeof before) => new Map(items.map((item) => [item.id, item]));
    const [original, local, remote] = [toMap(before), toMap(draft), toMap(current)];
    const merged = new Map<string, unknown>();
    for (const id of new Set([...original.keys(), ...local.keys(), ...remote.keys()])) {
      merged.set(id, mergeEdit(original.get(id), local.get(id), remote.get(id)));
    }
    return order.map((id) => merged.get(id));
  }

  if (record(before) && record(draft) && record(current)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(draft), ...Object.keys(current)]);
    return Object.fromEntries(
      [...keys].flatMap((key) => {
        const value = mergeEdit(before[key], draft[key], current[key]);
        return value === undefined ? [] : [[key, value]];
      }),
    );
  }

  return editConflict();
}

function mergeLayoutDraft(base: LayoutState, draft: LayoutState, saved: LayoutState): LayoutState {
  // A Panel that merely opened since is taken out here and put back at the end: it's no edit of the layout.
  const opened = panelsOpenedSince(base, saved);
  const current = opened.length
    ? { ...opened.reduce(removePanelFromLayout, saved), lastPlace: base.lastPlace }
    : saved;
  const merged: LayoutState = {
    ...current,
    containers: mergeEdit(
      base.containers,
      draft.containers,
      current.containers,
    ) as LayoutState['containers'],
    mainTiles: mergeEdit(
      base.mainTiles,
      draft.mainTiles,
      current.mainTiles,
    ) as LayoutState['mainTiles'],
    floatings: mergeEdit(
      base.floatings,
      draft.floatings,
      current.floatings,
    ) as LayoutState['floatings'],
    popupSizes: mergeEdit(
      base.popupSizes,
      draft.popupSizes,
      current.popupSizes,
    ) as LayoutState['popupSizes'],
    lastPlace: mergeEdit(
      base.lastPlace,
      draft.lastPlace,
      current.lastPlace,
    ) as LayoutState['lastPlace'],
    hideContainerToggleButtons: mergeEdit(
      base.hideContainerToggleButtons,
      draft.hideContainerToggleButtons,
      current.hideContainerToggleButtons,
    ) as boolean,
  };
  const sections = [
    ...CONTAINER_IDS.flatMap((id) => merged.containers[id].sections),
    ...listAllTiles(merged.mainTiles).map((tile) => tile.section),
    ...merged.floatings.flatMap((floating) => floating.sections),
  ];
  const items = sections.flatMap((section) => section.items);
  if (new Set(items).size !== items.length) return editConflict();
  return opened.reduce(
    (layout, id) => (findPanelLocation(layout, id) ? layout : revealPanel(layout, id)),
    normalizeLayoutState(merged),
  );
}

/**
 * What's on screen is the server's layout with this device's unsaved changes on
 * top. A save from another device replaces what's underneath, so neither
 * device's changes are lost. Which session is open belongs to the device.
 */
export class LayoutSync {
  private server: LayoutState;
  private shown: LayoutState;
  private pending: Change[] = [];
  /** Saves that were sent and not answered, and the changes each one held. */
  private unanswered: Array<{ saveId: string; held: Set<Change> }> = [];
  private inFlightSaveId: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private failing = false;
  private generation = 0;

  constructor(
    private readonly deps: LayoutSyncDeps,
    initial: LayoutState,
  ) {
    this.server = initial;
    this.shown = initial;
  }

  get current(): LayoutState {
    return this.shown;
  }

  get hasUnsaved(): boolean {
    return this.pending.length > 0;
  }

  /** The layout at sign-in or after a reconnect. */
  load(layout: LayoutState, opts: { keepOpen: boolean }): void {
    this.adopt(layout, opts.keepOpen);
    if (this.pending.length > 0) this.schedule();
  }

  /** Another device (or an earlier save of this one) changed the saved layout. */
  remote(layout: LayoutState): void {
    if ((layout.revision ?? 0) <= (this.server.revision ?? 0)) return;
    if (layout.saveId && layout.saveId === this.inFlightSaveId) return;
    this.adopt(layout, true);
  }

  update(updater: Updater): void {
    const next = normalizeLayoutState(updater(this.shown));
    this.pending.push({ run: updater });
    this.show(next);
    this.schedule();
  }

  /** Saves a whole layout now (Save in Edit Layout mode). */
  replace(next: LayoutState, editBase?: LayoutState): Promise<LayoutState> {
    return this.enqueue(async (generation) => {
      const held = new Set(this.pending);
      await this.send(() => {
        const layout = editBase
          ? mergeLayoutDraft(editBase, next, this.shown)
          : normalizeLayoutState(next);
        return { layout: this.withOpen(layout), held };
      }, generation);
      return this.shown;
    });
  }

  reset(): Promise<LayoutState> {
    return this.enqueue(async (generation) => {
      const held = new Set(this.pending);
      const saved = await this.deps.reset();
      if (generation !== this.generation) return this.shown;
      this.pending = this.pending.filter((change) => !held.has(change));
      this.adopt(saved, true);
      return this.shown;
    });
  }

  /** Saves what's waiting without waiting for the delay. */
  flush(): Promise<void> {
    this.cancelTimer();
    return this.enqueue((generation) => this.savePending(generation));
  }

  /** The page is going away: send what's waiting in a request that outlives it. */
  flushOnClose(): void {
    if (this.pending.length === 0) return;
    this.cancelTimer();
    void this.deps
      .save(this.shown, {
        // A save that's under way lands first.
        baseRevision: (this.server.revision ?? 0) + (this.inFlightSaveId ? 1 : 0),
        saveId: this.newId(),
        keepalive: true,
      })
      // The page is closing: there is nowhere left to show an error. The next load shows the last saved layout.
      .catch(() => {});
  }

  /** Signed out: nothing of this user stays behind for the next one. */
  clear(layout: LayoutState): void {
    this.generation += 1;
    this.cancelTimer();
    this.pending = [];
    this.unanswered = [];
    this.failing = false;
    this.server = layout;
    this.show(layout);
  }

  private newId(): string {
    return this.deps.newId?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  private withOpen(layout: LayoutState): LayoutState {
    return {
      ...layout,
      activeProjectId: this.shown.activeProjectId,
      activeSessionId: this.shown.activeSessionId,
      expandedProjectIds: [...this.shown.expandedProjectIds],
      expandedHarnessGroups: [...this.shown.expandedHarnessGroups],
    };
  }

  private adopt(layout: LayoutState, keepOpen: boolean): void {
    const arrived = this.unanswered.find((sent) => sent.saveId === layout.saveId);
    if (arrived) {
      // This is our own save, whose answer may have been lost.
      this.pending = this.pending.filter((change) => !arrived.held.has(change));
      this.unanswered = [];
    }
    this.server = layout;
    const replayed = this.pending.reduce<LayoutState>(
      (prev, change) => normalizeLayoutState(change.run(prev)),
      layout,
    );
    this.show(
      keepOpen
        ? {
            ...replayed,
            activeProjectId: this.shown.activeProjectId,
            activeSessionId: this.shown.activeSessionId,
          }
        : replayed,
    );
  }

  private show(layout: LayoutState): void {
    this.shown = layout;
    this.deps.onChange(layout);
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay = this.deps.delayMs ?? 350): void {
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.enqueue((generation) => this.savePending(generation));
    }, delay);
  }

  private enqueue<T>(work: (generation: number) => Promise<T>): Promise<T> {
    const generation = this.generation;
    const run = this.chain.then(() => work(generation));
    // The caller gets the error through `run`; the queue itself just goes on with the next save.
    this.chain = run.catch(() => {});
    return run;
  }

  private async savePending(generation: number): Promise<void> {
    if (generation !== this.generation || this.pending.length === 0) return;
    try {
      await this.send(() => ({ layout: this.shown, held: new Set(this.pending) }), generation);
      this.failing = false;
    } catch (err) {
      if (generation !== this.generation) return;
      if (!this.failing) {
        this.failing = true;
        this.deps.onSaveFailed(err);
      }
      this.schedule(this.deps.retryMs ?? 5000);
    }
  }

  /** Sends a layout; on a conflict puts this device's changes on the newer one. */
  private async send(
    prepare: () => { layout: LayoutState; held: Set<Change> },
    generation: number,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      const { layout, held } = prepare();
      const saveId = this.newId();
      this.unanswered.push({ saveId, held });
      this.inFlightSaveId = saveId;
      try {
        const saved = await this.deps.save(layout, {
          baseRevision: this.server.revision ?? 0,
          saveId,
        });
        if (generation !== this.generation) return;
        this.pending = this.pending.filter((change) => !held.has(change));
        this.unanswered = [];
        // Another device may have saved again before this answer came.
        const newest = (saved.revision ?? 0) >= (this.server.revision ?? 0) ? saved : this.server;
        this.adopt(newest, true);
        return;
      } catch (err) {
        if (generation !== this.generation) return;
        if (!(err instanceof LayoutConflict)) throw err;
        this.unanswered = this.unanswered.filter((sent) => sent.saveId !== saveId);
        this.adopt(err.layout, true);
        if (attempt >= 5) throw err;
      } finally {
        this.inFlightSaveId = null;
      }
    }
  }
}
