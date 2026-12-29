import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSettingsFile, planImport, type LayoutSettingsPart } from '../src/settings-file.js';
import type { ProviderView } from '../src/providers.js';
import { DEFAULT_SETTINGS, type SinkSettings } from '../src/settings.js';

// SETTINGS.md "Export and import".

const layout: LayoutSettingsPart = {
  containers: { sidebar: { enabled: true, canHide: true, autoHide: false } },
  hideContainerToggleButtons: false,
};
const view = (p: Partial<ProviderView> & { id: string; name: string; address: string }) =>
  ({
    type: 'own',
    formats: ['openai'],
    localModels: true,
    hasKey: true,
    keyVersion: `v-${p.id}`,
    ...p,
  }) as ProviderView;
const providers = (): ProviderView[] => [
  view({ id: 'a', name: 'Mac', address: 'http://mac:8000' }),
  view({ id: 'b', name: 'PC', address: 'http://pc:8040' }),
  view({ id: 'c', name: 'LiteLLM', address: 'http://gw:4000' }),
];
const base = (): SinkSettings => {
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as SinkSettings;
  s.providers = providers().map(({ hasKey: _h, keyVersion: _v, ...p }) => p);
  return s;
};

describe('settings file', () => {
  it('holds every section except Storage, providers without keys or ids, and the theme names only', () => {
    const s = base();
    s.harnesses.added = [{ id: 'acp:x', name: 'X', command: 'x' } as never];
    const file = buildSettingsFile(s, layout);
    const text = JSON.stringify(file);
    assert.equal(file.kind, 'sink-settings');
    for (const k of [
      'harnesses',
      'litellm',
      'chat',
      'notifications',
      'modules',
      'general',
      'appearance',
      'keyboard',
      'providers',
      'layout',
    ]) {
      assert.ok(k in file.settings, k);
    }
    assert.ok(!('storage' in file.settings));
    assert.ok(
      !text.includes('hasKey') && !text.includes('"id":"a"'),
      'no keys and no provider ids',
    );
    assert.ok(!('inference' in file.settings), 'the old Server Stats servers are providers now');
    assert.ok(!('serverStats' in file.settings), 'Server Stats rows go with their server');
    assert.deepEqual(
      (file.settings.providers as Array<{ name: string }>).map((p) => p.name),
      ['Mac', 'PC', 'LiteLLM'],
    );
    assert.ok(
      !('added' in (file.settings.harnesses as object)),
      'added harnesses are not settings',
    );
  });

  it('imports only what the file holds, lists every change, and skips what it does not know', () => {
    const s = base();
    const file = buildSettingsFile(s, layout) as { settings: Record<string, any> };
    file.settings = {
      chat: { ...s.chat, textSize: 18 },
      future: { x: 1 },
      notifications: { agentFailed: !s.notifications.agentFailed, newThing: true },
    };
    const plan = planImport({ text: JSON.stringify({ ...file }), settings: s, layout, themes: [] });
    assert.ok(!('error' in plan));
    if ('error' in plan) return;
    assert.deepEqual(Object.keys(plan.patch).sort(), ['chat', 'notifications']);
    assert.equal(plan.patch.chat?.textSize, 18);
    assert.ok(
      plan.changes.some(
        (c) => c.section === 'Chat' && c.setting === 'Text size' && c.next === '18',
      ),
    );
    assert.deepEqual(plan.skipped.sort(), ['future', 'notifications.newThing']);
  });

  it('never carries the LiteLLM address, in either direction (audit finding 24)', () => {
    const s = base();
    const file = buildSettingsFile(s, layout) as { settings: Record<string, any> };
    assert.ok(!('baseUrl' in file.settings.litellm), 'Export leaves the address out');
    assert.ok(
      'defaultCodexModel' in file.settings.litellm,
      'the rest of the section is still there',
    );
    // A file from an older version (or someone else) with an address: not imported.
    const text = JSON.stringify({
      kind: 'sink-settings',
      version: 1,
      settings: { litellm: { ...s.litellm, baseUrl: 'http://evil.example:4000' } },
    });
    const plan = planImport({ text, settings: s, layout, themes: [] });
    if ('error' in plan) throw new Error(plan.error);
    assert.equal((plan.patch.litellm as { baseUrl?: string } | undefined)?.baseUrl, undefined);
    assert.ok(!JSON.stringify(plan.changes).includes('evil.example'));
  });

  it('uses the built-in theme for a theme Sink does not have, and says so', () => {
    const s = base();
    const text = JSON.stringify({
      kind: 'sink-settings',
      version: 1,
      settings: { appearance: { ...s.appearance, darkTheme: 'Harbor' } },
    });
    const plan = planImport({ text, settings: s, layout, themes: [] });
    if ('error' in plan) throw new Error(plan.error);
    assert.equal(plan.patch.appearance, undefined, 'Default is already chosen, so nothing changes');
    assert.ok(
      plan.changes.some(
        (c) => c.setting === 'Dark theme' && /doesn't have the theme "Harbor"/.test(c.note ?? ''),
      ),
    );
  });

  it('adds providers, replaces one with the same name, keeps its key for the same address and asks for another', () => {
    const s = base();
    const own = { type: 'own', formats: ['openai'], localModels: true };
    const text = JSON.stringify({
      kind: 'sink-settings',
      version: 1,
      settings: {
        providers: [
          { ...own, name: 'mac', address: 'http://mac:8000/', manualModels: ['qwen'] },
          { ...own, name: 'PC', address: 'http://pc2:8040' },
          { ...own, name: 'Laptop', address: 'http://laptop:8000' },
          { ...own, name: 'LiteLLM', address: 'http://other:4000' },
          { name: 'Broken' },
        ],
      },
    });
    const plan = planImport({ text, settings: s, layout, themes: [], providers: providers() });
    if ('error' in plan) throw new Error(plan.error);
    const [mac, pc, laptop, lite, ...rest] = plan.providers;
    assert.equal(rest.length, 0, 'the broken one is not imported');
    assert.equal(lite.replacesId, 'c');
    assert.equal(
      lite.askKeepKey,
      true,
      'LiteLLM asks for its key at another address, like any other',
    );
    assert.equal(mac.replacesId, 'a');
    assert.equal(mac.keepsKey, true);
    assert.equal(mac.askKeepKey, false);
    assert.equal(pc.replacesId, 'b');
    assert.equal(pc.askKeepKey, true);
    assert.equal(laptop.replacesId, undefined);
    assert.ok(!JSON.stringify(plan.providers).includes('"id"'), 'no ids from the file');
    assert.ok(
      plan.changes.some((c) => c.setting === 'Laptop' && /key is missing/.test(c.note ?? '')),
    );
    assert.ok(plan.changes.some((c) => c.setting === 'PC' && /Keep the key/.test(c.note ?? '')));
    assert.ok(plan.skipped.some((k) => /a provider Sink can't read/.test(k)));
  });

  it('a provider or Stats row the same as now is no change', () => {
    const s = base();
    const file = buildSettingsFile(s, layout);
    const plan = planImport({
      text: JSON.stringify(file),
      settings: s,
      layout,
      themes: [],
      providers: providers(),
    });
    if ('error' in plan) throw new Error(plan.error);
    assert.equal(plan.providers.length, 0);
    // The Stats rows too: a file Sink just exported changes nothing.
    assert.deepEqual(plan.changes, []);
  });

  it('a file from before providers says where its servers go', () => {
    const plan = planImport({
      text: JSON.stringify({
        kind: 'sink-settings',
        version: 1,
        settings: { inference: { servers: [{ name: 'Mac', address: 'http://mac:8000' }] } },
      }),
      settings: base(),
      layout,
      themes: [],
      providers: providers(),
    });
    if ('error' in plan) throw new Error(plan.error);
    assert.ok(plan.skipped.some((k) => /Settings → Providers/.test(k)));
  });

  it("carries each server's Server Stats rows with it; adds rows and replaces a row with the same name", () => {
    const s = base();
    const row = (id: string, name: string, field: string) => ({
      id,
      name,
      value: { field },
      extras: [],
      format: 'num' as const,
      style: 'number' as const,
      scale: {},
    });
    s.providers[0].stats = {};
    s.serverStats.rows = { a: [row('mem', 'Memory', 'mem'), row('req', 'Requests', 'req')] };
    const exported = buildSettingsFile(s, layout);
    const mac = (exported.settings.providers as Array<{ name: string; statsRows?: unknown[] }>)[0];
    assert.equal(mac.statsRows?.length, 2, 'the rows travel with Mac');

    const text = JSON.stringify({
      kind: 'sink-settings',
      version: 1,
      settings: {
        providers: [
          {
            type: 'own',
            formats: ['openai'],
            localModels: true,
            name: 'Mac',
            address: 'http://mac:8000',
            stats: {},
            statsRows: [
              { ...row('other-id', 'memory', 'mem'), style: 'graph' },
              row('mine', 'Speed', 'tps'),
              { name: 'broken' },
            ],
          },
          {
            type: 'own',
            formats: [],
            localModels: true,
            name: 'Box',
            address: 'http://box:9000',
            stats: {},
            statsRows: [row('up', 'Up', 'up')],
          },
        ],
        // A file from before step 12: rows by server type, which can't be told apart by server.
        serverStats: { rows: { omlx: [row('x', 'X', 'x')] } },
      },
    });
    const plan = planImport({ text, settings: s, layout, themes: [], providers: providers() });
    if ('error' in plan) throw new Error(plan.error);
    const macRows = plan.statsRows.find((r) => r.providerName === 'Mac')?.rows ?? [];
    assert.deepEqual(
      macRows.map((r) => [r.id, r.style]),
      [
        ['mem', 'graph'],
        ['req', 'number'],
        ['mine', 'number'],
      ],
      'the same name replaces in place and keeps the id; nothing is removed',
    );
    assert.deepEqual(
      plan.statsRows.find((r) => r.providerName === 'Box')?.rows.map((r) => r.id),
      ['up'],
      'a new server brings its rows',
    );
    assert.ok(plan.changes.some((c) => c.setting === 'Mac row "Speed"' && c.next === 'Added'));
    assert.ok(plan.changes.some((c) => c.setting === 'Mac row "memory"' && c.next === 'Replaced'));
    assert.ok(plan.skipped.some((k) => /Server Stats row of Mac/.test(k)));
    assert.ok(plan.skipped.some((k) => /^serverStats/.test(k)));
    assert.equal(plan.patch.serverStats, undefined);
  });

  it('changes the Layout settings it holds', () => {
    const text = JSON.stringify({
      kind: 'sink-settings',
      version: 1,
      settings: {
        layout: {
          containers: { sidebar: { autoHide: true }, floor: {} },
          hideContainerToggleButtons: true,
        },
      },
    });
    const plan = planImport({ text, settings: base(), layout, themes: [] });
    if ('error' in plan) throw new Error(plan.error);
    assert.deepEqual(plan.layout, {
      containers: { sidebar: { autoHide: true } },
      hideContainerToggleButtons: true,
    });
    assert.deepEqual(plan.skipped, ['layout.containers.floor']);
  });

  it('refuses a file that is not a settings file', () => {
    assert.ok('error' in planImport({ text: 'nope', settings: base(), layout, themes: [] }));
    assert.ok('error' in planImport({ text: '{"a":1}', settings: base(), layout, themes: [] }));
  });
});
