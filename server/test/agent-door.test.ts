// The door agents ask each other through, attacked: what GPT's check left out (docs/WORK/REVIEW-AGENTS-ASKING.md,
// 2026-12-24). How it works for an agent that means well is in helper-chats.test.ts.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { AgentDoor, type AgentDoorPass, type AgentToolCall } from '../src/agent-door.js';
import { waitFor } from './test-helpers.js';

let door: AgentDoor;
let mine: AgentDoorPass;
let calls: AgentToolCall[];
let errors: string[];
let waiting: number;

beforeEach(async () => {
  calls = [];
  errors = [];
  waiting = 0;
  door = new AgentDoor({
    tools: [
      {
        name: 'ask',
        title: 'Ask',
        description: '',
        inputSchema: { type: 'object' },
        annotations: { readOnlyHint: false, openWorldHint: false },
      },
    ],
    instructions: () => 'x',
    onError: (message) => errors.push(message),
    call: async (call) => {
      calls.push(call);
      if (call.args.fail) throw new Error(`failed: ${String(call.args.fail)}`);
      if (call.args.wait) {
        waiting++;
        await new Promise((r) => call.signal.addEventListener('abort', r));
        waiting--;
      }
      return { text: 'done' };
    },
  });
  mine = await door.issue('mine');
});
afterEach(() => door.close());

const call = (args: unknown = {}, id: unknown = 1) =>
  JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name: 'ask', arguments: args },
  });

/** A request as it is, on a connection of its own. */
function post(
  authorization: string | undefined,
  body: string,
  { path, headers }: { path?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string }> {
  const url = new URL(mine.url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: url.hostname,
        port: url.port,
        path: path ?? url.pathname,
        method: 'POST',
        agent: false,
        headers: { ...(authorization ? { authorization } : {}), ...headers },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode!, text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('The door between agents, attacked', () => {
  it('opens for the exact pass only, and only as long as it holds', async () => {
    const other = await door.issue('other');
    other.revoke();
    const wrong = [
      undefined,
      `Bearer sink-pass-${'A'.repeat(43)}`,
      `Bearer ${mine.pass.slice(0, -1)}`,
      `Bearer ${mine.pass}x`,
      `Basic ${mine.pass}`,
      `Bearer ${crypto.createHash('sha256').update(mine.pass).digest('hex')}`,
      `Bearer ${other.pass}`,
    ];
    for (const pass of wrong) assert.equal((await post(pass, call())).status, 401, String(pass));
    const inAddress = `${new URL(mine.url).pathname}?pass=${mine.pass}`;
    assert.equal((await post(undefined, call(), { path: inAddress })).status, 401);
    assert.equal(calls.length, 0);
  });

  it('knows the chat by its pass, whatever the agent says', async () => {
    const claims = { sessionId: 'other', session_id: 'other' };
    const headers = { 'mcp-session-id': 'other' };
    assert.equal((await post(`Bearer ${mine.pass}`, call(claims), { headers })).status, 200);
    assert.deepEqual(
      calls.map((c) => c.sessionId),
      ['mine'],
    );
  });

  it('refuses what is broken or too big, and works on', async () => {
    const bad: Array<[string, number]> = [
      ['', 400],
      ['{', 400],
      ['null', 400],
      [`[${call()}]`, 400],
      ['['.repeat(900_000), 400],
      [call({}, { a: 1 }), 400],
      ['x'.repeat(2_100_000), 413],
    ];
    for (const [body, status] of bad)
      assert.equal((await post(`Bearer ${mine.pass}`, body)).status, status, body.slice(0, 40));
    // Without a pass nobody reads it at all.
    assert.equal((await post('Bearer x', 'x'.repeat(2_100_000))).status, 401);
    assert.equal(calls.length, 0);
    assert.equal((await post(`Bearer ${mine.pass}`, call())).status, 200);
  });

  it('shows a pass in no error', async () => {
    const answer = await post(`Bearer ${mine.pass}`, call({ fail: mine.pass }));
    assert.equal(answer.status, 500);
    assert.equal(answer.text.includes('failed'), false);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].includes(mine.pass), false);
  });

  it('answers while hundreds of calls wait, and lets go of them all when the pass ends', async () => {
    const held = Array.from({ length: 300 }, () =>
      post(`Bearer ${mine.pass}`, call({ wait: true })),
    );
    await waitFor(() => waiting === 300, 'the calls to wait');
    assert.equal((await post(`Bearer ${mine.pass}`, call())).status, 200);
    mine.revoke();
    await Promise.all(held);
    assert.equal(waiting, 0);
  });
});
