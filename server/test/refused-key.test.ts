// A key the server refuses shows as refused, also when the server lists its models to everyone (the stranger's look, 6;
// owner, 2026-12-27): OpenRouter's card was green with a wrong key. And its raw answer in the chat became plain words.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Provider } from '@sink/shared';
import { piErrorWords } from '../src/connectors/pi/error-words.js';
import { parsePiTranscriptFromFile } from '../src/connectors/pi/session-files.js';
import { checkProvider, type ProviderFetch } from '../src/provider-checks.js';
import { testProvider } from './test-helpers.js';

const provider = (type: 'cloud' | 'own') =>
  ({
    id: 'or',
    name: 'OpenRouter',
    type,
    address: 'https://models.example.test/v1',
    formats: ['openai'],
    localModels: false,
  }) as Provider;

/** An open model list, and what the two addresses that take a question answer. */
const server = (responses: number, chat: number, asked: string[] = []): ProviderFetch =>
  (async (url: string, init: { body?: string }) => {
    const path = new URL(url).pathname;
    asked.push(`${path} ${init.body ?? ''}`.trim());
    if (path.endsWith('/models')) return Response.json({ data: [{ id: 'glm' }] });
    const status = path.endsWith('/responses') ? responses : chat;
    return Response.json({ error: { message: 'User not found.' } }, { status });
  }) as unknown as ProviderFetch;

describe('a refused key at a server that lists its models to everyone', () => {
  it('shows as refused, with the server’s words', async () => {
    for (const [type, status] of [
      ['cloud', 'key_not_valid'],
      ['own', 'key_refused'],
    ] as const) {
      const check = await checkProvider(provider(type), 'wrong', { fetchImpl: server(401, 401) });
      assert.equal(check.status, status);
      assert.equal(check.message, 'User not found.');
      const key = check.answers.filter((a) => a.what === 'Key');
      assert.deepEqual(
        key.map((a) => a.result),
        ['refused'],
      );
    }
  });

  it('stays connected when only the Responses API refuses: some servers answer so for what they don’t have', async () => {
    const asked: string[] = [];
    const check = await checkProvider(provider('own'), 'good', {
      fetchImpl: server(401, 400, asked),
    });
    assert.equal(check.status, 'online');
    assert.match(check.message ?? '', /It is checked when a chat starts/);
    assert.ok(asked.includes('/v1/chat/completions {}'), 'an empty question, which runs no model');
  });

  it('asks nothing more when nothing refused (owner, 2026-12-14)', async () => {
    const asked: string[] = [];
    const check = await checkProvider(provider('cloud'), 'key', {
      fetchImpl: server(400, 401, asked),
    });
    assert.equal(check.status, 'connected');
    assert.ok(!asked.some((a) => a.includes('chat/completions')));
  });
});

describe('what a model’s server answered, in Pi’s chat', () => {
  const box = [testProvider()];
  const say = (message: string, provider = 'sink-box-1') => piErrorWords(message, provider, box);

  it('a refused key says what to do, with the server’s words', () => {
    assert.equal(
      say('401: {"message":"Missing Authentication header","code":401}'),
      'Home box refused its key: Missing Authentication header. Check the key in Settings → Providers.',
    );
    assert.equal(
      say('401 {"error":{"message":"User not found."}}'),
      'Home box refused its key: User not found. Check the key in Settings → Providers.',
    );
  });

  it('reads the same after a reload, from Pi’s own file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-refused-'));
    try {
      const file = path.join(dir, 'pi.jsonl');
      const timestamp = '2026-12-27T12:00:00.000Z';
      const message = (id: string, parentId: string | null, message: object) => ({
        type: 'message',
        id,
        parentId,
        timestamp,
        message,
      });
      const errorMessage = '401: {"message":"Missing Authentication header","code":401}';
      const rows = [
        { type: 'session', id: 'pi-1', cwd: '/p', timestamp },
        message('a', null, { role: 'user', content: 'hi' }),
        message('b', 'a', {
          role: 'assistant',
          provider: 'sink-box-1',
          content: [],
          stopReason: 'error',
          errorMessage,
        }),
      ];
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
      const { turns } = await parsePiTranscriptFromFile(file, '/p', 's', box);
      assert.equal(turns[0].error, say(errorMessage));
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('any other raw answer keeps its words and its number', () => {
    assert.equal(say('400: {"error":{"message":"Too long"}}'), 'Home box: Too long (400)');
    assert.equal(say('500 broken'), 'Home box: 500 broken');
    assert.equal(say('Invalid key'), 'Home box: Invalid key');
    assert.equal(say('401: {"message":"no"}', 'elsewhere'), 'no (401)');
  });
});
