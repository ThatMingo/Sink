import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPiConnector } from '../src/connectors/pi.js';
import { turnContext, withEnv, writeFakePi } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

// GPT's second re-check of the recovery: a harness may change the level itself when the model changes. Pi sets it to
// Off for a model without levels and leaves it there. So the chat's level is given again, whatever Sink gave before.

const realPi = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../node_modules/.bin/pi',
);

const PROVIDER = testProvider({
  models: {
    openai: [
      { name: 'thinks', thinks: true, thinkingLevels: ['off', 'low', 'medium', 'high'] },
      { name: 'plain', thinks: false },
      { name: 'medium-only', thinks: true, thinkingLevels: ['medium'] },
    ],
  },
});

describe('the level after switching models', () => {
  for (const level of ['low', 'high'])
    it(`real Pi sends ${level} again after a model without levels, and after one with other levels`, async () => {
      const ws = createTestWorkspace();
      const asked: Array<[string, string | undefined]> = [];
      const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const { model, reasoning_effort } = JSON.parse(body);
          asked.push([model, reasoning_effort]);
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          const chunk = (choice: object) =>
            res.write(
              `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model, choices: [{ index: 0, ...choice }] })}\n\n`,
            );
          chunk({ delta: { role: 'assistant', content: 'ok' } });
          chunk({ delta: {}, finish_reason: 'stop' });
          res.end('data: [DONE]\n\n');
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      const litellm = defaultLiteLLMRuntime({
        providers: [
          {
            ...PROVIDER,
            address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
          },
        ],
      });
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
      });
      try {
        await withEnv({ SINK_PI_BIN: realPi }, async () => {
          const project = await ws.store.createNewProject('p-real-pi');
          const used: Array<string | null | undefined> = [];
          const send = (model: string, effort: string | null) =>
            pi.sendTurn(
              turnContext(ws, project, {
                model: `sink-box-1/${model}`,
                effort,
                litellm,
                permissionModes: { piPermissions: 'allow' },
                onEvent: (e) => {
                  if (e.type === 'completed') used.push(e.effortUsed);
                },
              }),
            );
          await send('thinks', level);
          await send('plain', null);
          await send('thinks', level);
          await send('medium-only', 'medium');
          await send('thinks', level);
          assert.deepEqual(asked, [
            ['thinks', level],
            ['plain', undefined],
            ['thinks', level],
            ['medium-only', 'medium'],
            ['thinks', level],
          ]);
          assert.deepEqual(
            used.map((u) => u ?? null),
            [level, null, level, 'medium', level],
            'and the reply says the level it had',
          );
        });
      } finally {
        await pi.closeAllProcesses();
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
        ws.cleanup();
      }
    });

  it('Pi gets the level again when the model is switched while a reply runs', async () => {
    const ws = createTestWorkspace();
    const fake = writeFakePi(ws, { hold: true });
    const litellm = defaultLiteLLMRuntime({ providers: [PROVIDER] });
    const pi = createPiConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => litellm,
    });
    try {
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const project = await ws.store.createNewProject('p-switch');
        const turn = pi.sendTurn(
          turnContext(ws, project, {
            model: 'sink-box-1/thinks',
            effort: 'low',
            litellm,
            permissionModes: { piPermissions: 'allow' },
          }),
        );
        for (let i = 0; i < 300 && !fake.sent().some((m) => m.type === 'prompt'); i++)
          await new Promise((r) => setTimeout(r, 10));
        await pi.setModel!('sess', 'sink-box-1/plain');
        await pi.setModel!('sess', 'sink-box-1/thinks');
        const after = fake.sent().slice(fake.sent().findIndex((m) => m.type === 'prompt') + 1);
        assert.deepEqual(
          after
            .filter((m) => /^set_(model|thinking_level)$/.test(String(m.type)))
            .map((m) => m.modelId ?? m.level),
          ['plain', 'low', 'thinks', 'low'],
        );
        await pi.interruptTurn('sess');
        await turn;
      });
    } finally {
      await pi.closeAllProcesses();
      ws.cleanup();
    }
  });
});
