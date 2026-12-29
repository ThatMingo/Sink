import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { hasUsableProvider, providerModelImages } from '../src/connectors/harness-providers.js';
import { abilitiesFor, reportedAbilities } from '../src/provider-abilities.js';
import { ProviderModels } from '../src/provider-models.js';

// M6 step 3 (PROVIDERS.md "What a model can do"; docs/WORK/PROVIDER-ABILITIES.md): what a provider's own model list says
// a model can do counts where the user left Not set. Missing is never No, and a provider's No reaches no harness.

describe("reading a model list's abilities", () => {
  it("OpenRouter's fields", () => {
    const read = (reasoning: unknown, inputs: string[] = ['text', 'image']) =>
      reportedAbilities({ id: 'm', reasoning, architecture: { input_modalities: inputs } });
    assert.deepEqual(read({ supported_efforts: ['high', 'medium', 'low'], mandatory: true }), {
      thinks: true,
      thinkingLevels: ['low', 'medium', 'high'],
      seesImages: true,
    });
    // Off only where the list names `none`: llama-swap says `mandatory: false` also when it doesn't know.
    const off = ['off', 'high'];
    assert.deepEqual(read({ supported_efforts: ['high', 'none'] }).thinkingLevels, off);
    assert.deepEqual(read({ supported_efforts: ['high'], mandatory: false }).thinkingLevels, [
      'high',
    ]);
    assert.deepEqual(read({ supported_efforts: ['high'] }).thinkingLevels, ['high']);
    assert.deepEqual(
      read({ supported_efforts: ['high', 'none'], mandatory: true }).thinkingLevels,
      ['high'],
    );
    // null: every level.
    assert.deepEqual(read({ supported_efforts: null, mandatory: true }).thinkingLevels, [
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    // No choice of level: it thinks, and Off alone isn't offered as one.
    assert.deepEqual(read({ mandatory: false }, ['text']), { thinks: true, seesImages: false });
    // Only a level Sink has no name for.
    assert.deepEqual(read({ supported_efforts: ['minimal'] }, []), { thinks: true });
    assert.deepEqual(reportedAbilities({ supported_parameters: ['tools', 'reasoning'] }), {
      thinks: true,
    });
  });

  it("Anthropic's capabilities", () => {
    const yes = { supported: true };
    const no = { supported: false };
    assert.deepEqual(
      reportedAbilities({
        capabilities: {
          thinking: { ...yes, types: { disabled: yes } },
          effort: { ...yes, low: yes, medium: yes, high: yes, max: no, xhigh: null },
          image_input: yes,
        },
      }),
      { thinks: true, thinkingLevels: ['off', 'low', 'medium', 'high'], seesImages: true },
    );
    assert.deepEqual(
      reportedAbilities({ capabilities: { thinking: no, effort: no, image_input: no } }),
      { thinks: false, seesImages: false },
    );
  });

  it("Google's thinking, and lists that say nothing or something else", () => {
    assert.deepEqual(reportedAbilities({ thinking: true }), { thinks: true });
    assert.deepEqual(reportedAbilities({ thinking: false }), { thinks: false });
    for (const m of [
      { id: 'm' },
      { capabilities: null, reasoning: null, architecture: null },
      { capabilities: ['completion', 'thinking'], reasoning: [], supported_parameters: ['tools'] },
      {
        capabilities: { thinking: true, image_input: 'yes' },
        architecture: { input_modalities: 'image' },
      },
      { capabilities: { vision: true } },
    ])
      assert.deepEqual(reportedAbilities(m), {}, JSON.stringify(m));
  });
});

describe('what the harnesses are told', () => {
  it("the user's own setting wins, and the provider counts where it is Not set", () => {
    const reported = { thinks: true, thinkingLevels: ['low', 'high'], seesImages: true } as const;
    const says = { ...reported, thinkingLevels: [...reported.thinkingLevels] };
    assert.deepEqual(abilitiesFor(undefined, says), says);
    assert.deepEqual(abilitiesFor({ thinks: false, seesImages: false }, says), {
      thinks: false,
      seesImages: false,
    });
    assert.deepEqual(abilitiesFor({ thinkingLevels: ['max'] }, says), {
      ...says,
      thinkingLevels: ['max'],
    });
    assert.deepEqual(abilitiesFor({ thinks: true }, {}), { thinks: true });
    // Thinks without listed levels: no harness offers levels of its own for it, until the user says so.
    assert.deepEqual(abilitiesFor(undefined, { thinks: true }), {});
    assert.deepEqual(abilitiesFor({ thinks: true }, { thinks: true }), { thinks: true });
    assert.deepEqual(abilitiesFor({ thinkingLevels: ['low'] }, { thinks: true }), {
      thinks: true,
      thinkingLevels: ['low'],
    });
  });

  it("a provider's No reaches no harness", () => {
    assert.deepEqual(abilitiesFor(undefined, { thinks: false, seesImages: false }), {});
  });
});

/** A stand-in server whose model list can be held back. */
async function box() {
  const state = { hold: false, held: [] as Array<() => void> };
  const server = http.createServer((req, res) => {
    const answer = () => {
      res.setHeader('content-type', 'application/json');
      if (req.url !== '/v1/models') {
        res.statusCode = 404;
        return res.end('{}');
      }
      return res.end(
        JSON.stringify({
          data: [
            {
              id: 'thinker',
              reasoning: { supported_efforts: ['low', 'high'], mandatory: true },
              architecture: { input_modalities: ['text', 'image'] },
            },
            { id: 'text-only', architecture: { input_modalities: ['text'] } },
          ],
        }),
      );
    };
    if (state.hold) state.held.push(answer);
    else answer();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  return Object.assign(state, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () => {
      state.held.forEach((go) => go());
      server.closeAllConnections();
      server.close();
    },
  });
}

describe('from the model list to the harnesses, also right after Sink starts', () => {
  it('passes on what the list says, and has the last list before the first check ends', async () => {
    const server = await box();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-abilities-'));
    try {
      const provider: Provider = {
        id: 'p1',
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: server.url,
        localModels: true,
      };
      let key = 'key-a';
      const start = () =>
        new ProviderModels({
          dataDir,
          providers: () => [provider],
          keyFor: () => key,
        });
      const expected = [
        { name: 'thinker', thinks: true, thinkingLevels: ['low', 'high'], seesImages: true },
        { name: 'text-only' },
      ];

      const first = start();
      assert.equal(hasUsableProvider(first.harnessProviders(), 'openai'), false, 'never checked');
      const check = await first.check(provider);
      // Settings → Models gets the No too, to show it.
      assert.equal(check.models.find((m) => m.id === 'text-only')?.seesImages, false);
      assert.deepEqual(first.harnessProviders()[0].models.openai, expected);

      // Sink starts again and its first check hasn't been answered yet.
      server.hold = true;
      const second = start();
      const running = second.check(provider);
      const early = second.harnessProviders();
      assert.deepEqual(early[0].models.openai, expected);
      assert.equal(early[0].offline, false);
      assert.equal(hasUsableProvider(early, 'openai'), true);
      // Only the user's own No refuses a picture before sending.
      const image = providerModelImages(early, 'sink-p1/text-only');
      assert.equal(image?.seesImages, undefined);

      // Another key can be another account.
      key = 'key-b';
      assert.deepEqual(start().harnessProviders()[0].models.openai, []);
      server.held.forEach((go) => go());
      await running;
    } finally {
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
