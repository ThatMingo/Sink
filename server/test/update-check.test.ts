import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { SinkStore } from '../src/store.js';
import { UpdateCheck, LATEST_RELEASE } from '../src/update-check.js';
import { createTestWorkspace } from './test-helpers.js';

const HOUR = 60 * 60_000;

/** An UpdateCheck of version 1.4.0 with GitHub's answers in `reply`, a clock, and the setting. */
function setUp(over: { build?: string; version?: string } = { build: 'abc' }) {
  const asked: Array<{ url: string; init?: RequestInit }> = [];
  const world = {
    asked,
    now: 1_000_000,
    allowed: true,
    reply: (): Response | Promise<Response> => Response.json({ tag_name: 'v1.5.0' }),
  };
  const check = new UpdateCheck({
    version: over.version ?? '1.4.0',
    build: over.build,
    allowed: () => world.allowed,
    now: () => world.now,
    fetch: async (input, init) => {
      asked.push({ url: String(input), init });
      return world.reply();
    },
  });
  return { world, check };
}

describe('Whether a newer Sink is released', () => {
  it('says so, and asks GitHub once a day however many screens look', async () => {
    const { world, check } = setUp();
    const [a, b] = await Promise.all([check.status(), check.status()]);
    assert.deepEqual(a, { version: '1.4.0', canCheck: true, newer: '1.5.0' });
    assert.deepEqual(b, a);
    world.now += 23 * HOUR;
    await check.status();
    assert.equal(world.asked.length, 1);
    world.now += 2 * HOUR;
    world.reply = () => Response.json({ tag_name: 'v1.6.0' });
    assert.equal((await check.status()).newer, '1.6.0');
    assert.equal(world.asked.length, 2);
  });

  it('tells GitHub nothing about this Sink', async () => {
    const { world, check } = setUp();
    await check.status();
    const { url, init } = world.asked[0]!;
    assert.equal(url, LATEST_RELEASE);
    assert.deepEqual(init?.headers, {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Sink',
    });
    assert.equal(init?.body, undefined);
  });

  it('is quiet at the newest version, at a later one, and at a tag that is no version', async () => {
    for (const tag of ['v1.4.0', 'v1.3.9', 'v1.5.0-beta.1', 'nightly', '<b>9.9.9</b>', 7]) {
      const { world, check } = setUp();
      world.reply = () => Response.json({ tag_name: tag });
      assert.equal((await check.status()).newer, null, String(tag));
    }
  });

  it('counts right before 1.0.0 too', async () => {
    for (const [version, tag, newer] of [
      ['0.1.0', 'v0.1.0', null],
      ['0.1.0', 'v0.1.1', '0.1.1'],
      ['0.9.0', 'v0.10.0', '0.10.0'],
      ['0.10.0', 'v0.9.0', null],
      ['0.10.0', 'v1.0.0', '1.0.0'],
    ] as const) {
      const { world, check } = setUp({ build: 'abc', version });
      world.reply = () => Response.json({ tag_name: tag });
      assert.equal((await check.status()).newer, newer, `${version} and ${tag}`);
    }
  });

  it('is on for settings saved before it existed, and off stays off after a restart', (t) => {
    const ws = createTestWorkspace();
    t.after(ws.cleanup);
    const { config } = ws;
    const file = path.join(config.dataDir, 'settings.json');
    new SinkStore(config).updateSettings({ general: { detailedLog: true } });
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { general: object };
    fs.writeFileSync(file, JSON.stringify({ ...saved, general: { detailedLog: false } }));
    const store = new SinkStore(config);
    assert.equal(store.getSettings().general.newVersions, true);
    store.updateSettings({ general: { newVersions: false, detailedLog: true } });
    // Another change doesn't touch it.
    store.updateSettings({ general: { detailedLog: false } });
    assert.deepEqual(new SinkStore(config).getSettings().general, {
      detailedLog: false,
      newVersions: false,
      whatsNew: true,
    });
  });

  it('never asks when the setting is off or Sink is a development copy', async () => {
    const off = setUp();
    off.world.allowed = false;
    assert.equal((await off.check.status()).newer, null);
    assert.equal(off.world.asked.length, 0);
    // Turned on: asked right away. Turned off again: quiet at once.
    off.world.allowed = true;
    assert.equal((await off.check.status()).newer, '1.5.0');
    off.world.allowed = false;
    assert.equal((await off.check.status()).newer, null);

    const copy = setUp({});
    assert.deepEqual(await copy.check.status(), {
      version: '1.4.0',
      canCheck: false,
      newer: null,
    });
    assert.equal(copy.world.asked.length, 0);
  });

  it('is quiet when GitHub has no release or no answer, tries again after an hour, and keeps what it knew', async () => {
    const { world, check } = setUp();
    world.reply = () => new Response('{}', { status: 404 });
    assert.equal((await check.status()).newer, null);
    await check.status();
    assert.equal(world.asked.length, 1);
    world.now += HOUR;
    world.reply = () => Response.json({ tag_name: 'v1.5.0' });
    assert.equal((await check.status()).newer, '1.5.0');
    world.now += 25 * HOUR;
    world.reply = () => Promise.reject(new TypeError('fetch failed'));
    assert.equal((await check.status()).newer, '1.5.0');
    assert.equal(world.asked.length, 3);
  });
});
