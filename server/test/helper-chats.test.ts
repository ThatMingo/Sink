// Any agent asks any agent, part 1 (docs/WORK/ASK-ANY-AGENT-PLAN.md): the door, the three tools and helper chats, with
// fake harnesses that call the tools over MCP as real ones do.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  type AskingSettings,
  DEFAULT_SETTINGS,
  type HarnessId,
  type Project,
  type Session,
} from '@sink/shared';
import type { AgentDoorPass } from '../src/agent-door.js';
import { buildClaudeApprovalRequest } from '../src/connectors/claude/approvals.js';
import { CLAUDE_FREEDOM, CLAUDE_PERMISSION_MODE_GROUPS } from '../src/connectors/claude/types.js';
import { buildCodexPermissionModeGroups, CODEX_FREEDOM } from '../src/connectors/codex/types.js';
import { buildUserInputApprovalRequest } from '../src/connectors/codex-mapper.js';
import { buildPiPermissionModeGroups, piFreedom } from '../src/connectors/pi/permissions.js';
import { piRulesFilePath } from '../src/connectors/pi/install.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
import { refreshLimitHolds } from '../src/sessions/limits.js';
import { mergeAsking } from '../src/settings-validation.js';
import { SinkStore } from '../src/store.js';
import { callTool, helperName, rpc, type ToolAnswer } from './fake-agent-client.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
  waitFor,
} from './test-helpers.js';

/** A running fake turn the test ends when it wants. */
interface Running {
  ctx: SendTurnContext;
  answer(text: string): void;
  fail(message: string): void;
  end(): void;
}

let ws: TestWorkspace;
let sm: SessionManager;
let project: Project;
let running: Running[];
const doors: AgentDoorPass[] = [];

/** Every turn runs until the test ends it or Sink stops it. */
function heldConnector(id: HarnessId): HarnessConnector {
  const stops = new Map<string, () => void>();
  return createMockConnector(id, {
    async interruptTurn(sessionId) {
      stops.get(sessionId)?.();
    },
    sendTurn(ctx) {
      return new Promise<void>((resolve) => {
        stops.set(ctx.sessionId, resolve);
        const done = (event: Parameters<SendTurnContext['onEvent']>[0]) => {
          ctx.onEvent(event);
          resolve();
        };
        running.push({
          ctx,
          answer: (answerText) => done({ type: 'completed', status: 'completed', answerText }),
          fail: (message) => done({ type: 'error', message, fatal: true }),
          end: resolve,
        });
      });
    },
  });
}

/** The running turn of a chat, once it reached its harness. */
const runOf = (sessionId: string) =>
  running.find((r) => r.ctx.turnId === sm.activeTurns.get(sessionId)?.turnId);

async function startChat(
  harnessId: HarnessId = 'claude',
  projectId = project.id,
  permissionModes?: Record<string, string>,
) {
  const text = 'be the boss';
  const { session } = await sm.createSessionAndSend({
    projectId,
    harnessId,
    text,
    permissionModes,
  });
  await waitFor(() => Boolean(runOf(session.id)), 'the boss to run');
  return session;
}

/** A pass to the door as the chat's harness gets it. `waitMs` 0: every call answers at once. */
async function doorOf(session: Session, waitMs = 0): Promise<AgentDoorPass> {
  const open = runOf(session.id)!.ctx.openAgentDoor;
  assert.ok(open, 'the chat may ask');
  const door = await open(waitMs);
  doors.push(door);
  return door;
}

async function toolsOf(door: AgentDoorPass): Promise<string[]> {
  const { body } = await rpc(door, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  return body.result.tools.map((t: { name: string }) => t.name);
}

async function askCodex(door: AgentDoorPass, args: Record<string, unknown> = {}) {
  const answer = await callTool(door, 'ask_agent', { agent: 'codex', task: 'help me', ...args });
  const helper = helperName(answer);
  if (helper) await waitFor(() => Boolean(runOf(helper)), 'the helper to run');
  return { answer, helper };
}

const idle = (id: string) => waitFor(() => !sm.activeTurns.has(id), 'the turn to end');
const refused = (answer: ToolAnswer, words: RegExp) => {
  assert.equal(answer.isError, true, answer.text);
  assert.match(answer.text, words);
};

const connectorsNow = () => ({
  claude: heldConnector('claude'),
  codex: heldConnector('codex'),
  pi: heldConnector('pi'),
});

beforeEach(async () => {
  ws = createTestWorkspace();
  running = [];
  project = await ws.store.createNewProject('demo');
  sm = createTestSessionManager(ws, connectorsNow());
  await sm.refreshHarnessStatuses(false);
});

afterEach(async () => {
  for (const door of doors.splice(0)) door.revoke();
  await sm.stopAllRunningWork();
  await waitFor(() => sm.activeTurns.size === 0, 'everything to stop');
  await sm.helperChats.door.close();
  ws.cleanup();
});

describe('the door agents ask through', () => {
  it('speaks the MCP that tools need', async () => {
    const door = await doorOf(await startChat());
    const hello = await rpc(door, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x' } },
    });
    assert.equal(hello.body.result.protocolVersion, '2025-06-18');
    assert.deepEqual(hello.body.result.capabilities, { tools: {} });
    assert.match(hello.body.result.instructions, /for one owner: Pi, Codex, Claude Code\. /);
    assert.match(hello.body.result.instructions, /help pages are in \/.+\/docs\/help, starting/);
    const newer = await rpc(door, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2030-01-01' },
    });
    assert.equal(newer.body.result.protocolVersion, '2025-11-25');
    const ready = await rpc(door, { jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.deepEqual(ready, { status: 202, body: null });
    const { body } = await rpc(door, { jsonrpc: '2.0', id: 'a', method: 'tools/list' });
    assert.equal(body.id, 'a');
    assert.deepEqual(
      body.result.tools.map((t: any) => [t.name, t.annotations.readOnlyHint]),
      [
        ['list_agents', true],
        ['ask_agent', false],
        ['check_helper', true],
        ['answer_helper', false],
      ],
      'asking is not read-only, so a harness set to ask the owner asks first',
    );
    const ping = await rpc(door, { jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.deepEqual(ping.body.result, {});
    const unknown = await rpc(door, { jsonrpc: '2.0', id: 2, method: 'resources/list' });
    assert.equal(unknown.body.error.code, -32601);
  });

  it('answers a client of the version without a handshake so that it falls back', async () => {
    const door = await doorOf(await startChat());
    const res = await rpc(
      door,
      { jsonrpc: '2.0', id: 1, method: 'server/discover' },
      { headers: { 'mcp-protocol-version': '2026-07-28' } },
    );
    assert.equal(res.status, 400);
    assert.ok(![-32020, -32021, -32022].includes(res.body.error.code));
  });

  it('lets nobody in without a working pass, and no web page', async () => {
    const door = await doorOf(await startChat());
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    assert.equal((await rpc({ url: door.url, pass: 'sink-pass-wrong' }, list)).status, 401);
    const page = await rpc(door, list, { headers: { origin: 'http://evil.example' } });
    assert.equal(page.status, 403);
    assert.equal((await rpc(door, null, { method: 'GET' })).status, 405);
    assert.equal((await rpc(door, '{')).status, 400);
    assert.equal((await rpc(door, [list])).status, 400);
    assert.equal((await rpc(door, 'x'.repeat(3 * 1024 * 1024))).status, 413);
    // A pass of the model gateway doesn't open this door, nor the other way round.
    const gatewayPass = ws.litellm.gateway.issue({ label: 'x' });
    assert.equal((await rpc({ url: door.url, pass: gatewayPass.pass }, list)).status, 401);
    gatewayPass.revoke();
    door.revoke();
    assert.equal((await rpc(door, list)).status, 401);
    assert.equal(sm.helperChats.door.passCount, 0);
  });

  it('answers a wrong tool or wrong arguments in words', async () => {
    const door = await doorOf(await startChat());
    await assert.rejects(callTool(door, 'rm_rf'), /no such tool/);
    refused(await callTool(door, 'ask_agent', { agent: 'codex' }), /Write the task/);
    refused(await callTool(door, 'ask_agent', { task: 'x' }), /which agent/);
    refused(await callTool(door, 'ask_agent', { task: 'x', agent: 5 }), /must be text/);
    refused(
      await callTool(door, 'ask_agent', { task: 'x', agent: 'gemini' }),
      /can't be asked now.*codex/,
    );
    refused(
      await callTool(door, 'ask_agent', { task: 'x', agent: 'codex', model: 'no' }),
      /no model/,
    );
  });
});

describe('asking an agent', () => {
  it('opens a helper chat with only the task, and hands its answer back', async () => {
    const boss = await startChat();
    const door = await doorOf(boss, 5_000);
    const asking = callTool(door, 'ask_agent', { agent: 'Codex', task: ' Count the files. ' });
    await waitFor(() => running.length === 2, 'the helper to run');
    const helper = ws.store.getSession(running[1].ctx.sessionId)!;
    assert.equal(helper.harnessId, 'codex');
    assert.equal(helper.projectId, project.id);
    assert.equal(running[1].ctx.text, ' Count the files. ');
    assert.deepEqual(helper.helperOf, {
      sessionId: boss.id,
      askedInTurnId: ws.store.getSession(boss.id)!.activeTurnId,
      turnId: helper.activeTurnId,
      owed: true,
      task: 'Count the files.',
    });
    assert.equal(ws.store.getSessionTurns(helper.id)[0].userMessage.fromSessionId, boss.id);
    running[1].answer('There are 3.');
    const answer = await asking;
    assert.equal(answer.isError, false);
    assert.match(answer.text, /state: done\n\nThere are 3\.$/);
    assert.equal(helperName(answer), helper.id);
  });

  it('starts it with the model and permissions of a new chat, or the model the boss names', async () => {
    const caps = {
      ...ws.store.getCapabilities('codex'),
      updatedAt: new Date().toISOString(),
      models: [
        { id: 'sink-1/a', label: 'a' },
        { id: 'sink-1/b', label: 'b', effortLevels: [{ id: 'low', label: 'Low' }] },
        { id: 'sink-2/b', label: 'b' },
      ],
      defaultModel: 'sink-1/a',
      permissionModeGroups: [
        {
          id: 'policy',
          defaultValue: 'ask',
          options: [
            { id: 'never', label: 'Never' },
            { id: 'ask', label: 'Ask' },
          ],
        },
      ],
    };
    ws.store.mergeCapabilities('codex', caps);
    ws.store.updateSettings({ litellm: { defaultCodexModel: 'sink-2/b' } });
    const door = await doorOf(await startChat());
    const usual = ws.store.getSession((await askCodex(door)).helper)!;
    assert.equal(usual.model, 'sink-2/b', "the owner's default model");
    assert.deepEqual(usual.permissionModes, { policy: 'ask' });
    const named = await askCodex(door, { model: 'sink-1/b', effort: 'low' });
    const chosen = ws.store.getSession(named.helper)!;
    assert.deepEqual([chosen.model, chosen.effort], ['sink-1/b', 'low']);
    const agent = 'codex';
    const task = 'x';
    refused(await callTool(door, 'ask_agent', { agent, task, model: 'b' }), /Several models/);
    refused(
      await callTool(door, 'ask_agent', { agent, task, model: 'sink-1/b', effort: 'max' }),
      /It has: low/,
    );
    const all = (await callTool(door, 'list_agents')).text;
    assert.match(all, /^codex: Codex$/m);
    assert.match(all, /sink-2\/b \(used when you name none\)/);
    assert.match(all, /^claude: Claude Code \(the same program as you/m);
    const one = (await callTool(door, 'list_agents', { agent: 'codex' })).text;
    assert.match(one, /sink-1\/b \(effort: low\)/);
    assert.doesNotMatch(one, /claude/);
  });

  it("names models as people see them, the usual one and the own sign-in's first", async () => {
    const provider = (name: string) =>
      ws.store.providers.add({
        name,
        type: 'own',
        address: `http://${name.toLowerCase()}.test:8000`,
        formats: ['openai'],
      }).id;
    const [mac, pc] = [`sink-${provider('Mac')}`, `sink-${provider('PC')}`];
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `${mac}/m${i}`, label: `m${i}` }));
    ws.store.mergeCapabilities('codex', {
      ...ws.store.getCapabilities('codex'),
      updatedAt: new Date().toISOString(),
      models: [
        ...many,
        { id: `${mac}/qwen`, label: 'qwen' },
        { id: `${pc}/qwen`, label: 'qwen' },
        { id: 'sink-signin/luna', label: 'Luna', provider: 'sink-signin', group: 'Codex' },
        { id: 'sink-signin/astra', label: 'Astra', provider: 'sink-signin', group: 'Codex' },
      ],
      defaultModel: 'sink-signin/astra',
    });
    const door = await doorOf(await startChat());
    const all = (await callTool(door, 'list_agents')).text;
    assert.match(
      all,
      /Models:\n {2}- Astra · own sign-in \(used when you name none\)\n {2}- Luna · own sign-in\n {2}- m0 · Mac\n/,
    );
    assert.doesNotMatch(all, /sink-/);
    const usual = await askCodex(door);
    assert.equal(ws.store.getSession(usual.helper)!.model, 'sink-signin/astra');
    assert.match(usual.answer.text, /^agent: codex, Astra · own sign-in$/m);
    const named = await askCodex(door, { model: 'qwen · PC' });
    assert.equal(ws.store.getSession(named.helper)!.model, `${pc}/qwen`);
    refused(
      await callTool(door, 'ask_agent', { agent: 'codex', task: 'x', model: 'qwen' }),
      /^No helper was started\. Several models are called "qwen"\. Call ask_agent again with .*: "qwen · Mac", "qwen · PC"\.$/,
    );
  });

  it('says "still working" in time, and check_helper goes on waiting', async () => {
    const boss = await startChat();
    const { answer, helper } = await askCodex(await doorOf(boss, 50));
    assert.match(answer.text, /state: still working/);
    assert.equal(answer.isError, false);
    const patient = await doorOf(boss, 5_000);
    const checking = callTool(patient, 'check_helper', { helper });
    runOf(helper)!.answer('Done now.');
    assert.match((await checking).text, /state: done\n\nDone now\./);
    assert.match(
      (await callTool(patient, 'check_helper')).text,
      new RegExp(`^${helper}: codex, done, "help me"$`),
    );
  });

  it('goes on with an earlier helper in the same chat, and never touches what the owner types', async () => {
    const boss = await startChat();
    const door = await doorOf(boss);
    ws.store.saveBlankDraft(project.id, 'my new chat', []);
    const { helper } = await askCodex(door);
    assert.equal(ws.store.getBlankDrafts()[project.id]?.text, 'my new chat');
    refused(await callTool(door, 'ask_agent', { helper, task: 'more' }), /still working/);
    runOf(helper)!.answer('First.');
    await idle(helper);
    ws.store.saveSessionDraft(helper, 'my words', []);
    refused(await callTool(door, 'ask_agent', { helper, agent: 'pi', task: 'x' }), /is codex/);
    const again = await askCodex(door, { helper, agent: undefined, task: 'And now?' });
    assert.equal(again.helper, helper);
    assert.equal(ws.store.getSession(helper)!.draft.text, 'my words');
    assert.equal(ws.store.getSession(helper)!.queuedMessages.length, 0);
    runOf(helper)!.answer('Second.');
    await idle(helper);
    assert.match((await callTool(door, 'check_helper', { helper })).text, /Second\.$/);
    assert.equal(ws.store.getSessionTurns(helper).length, 2);
  });

  describe('by the name the boss gives it', () => {
    const done = async (helper: string, text = 'Built.') => {
      runOf(helper)!.answer(text);
      await idle(helper);
    };

    it('goes on with it by that name, also after a restart and when the owner renamed it', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const first = await askCodex(door, { name: ' Level  design ' });
      const { helper } = first;
      assert.match(first.answer.text, /^helper: \S+\nagent: codex.*\nname: Level design$/m);
      const chat = () => ws.store.getSession(helper)!;
      assert.deepEqual([chat().customLabel, chat().title], ['Level design', 'help me']);
      await done(helper);
      const ask = { helper: 'level design', agent: undefined };
      assert.equal((await askCodex(door, { ...ask, task: 'more' })).helper, helper);
      assert.equal(chat().helperOf?.name, 'Level design', 'a further task keeps the name');
      await done(helper);
      await sm.updateSession(helper, { customLabel: 'Skate parks' });
      assert.equal((await askCodex(door, { ...ask, name: 'Level design' })).helper, helper);
      assert.equal(chat().customLabel, 'Skate parks', "the owner's name stays");
      await done(helper);
      assert.match(
        (await callTool(door, 'check_helper')).text,
        /: codex, done, "Level design" \(the owner calls it "Skate parks"\)$/,
      );
      for (const name of ['LEVEL DESIGN', 'Skate parks', helper])
        assert.match((await callTool(door, 'check_helper', { helper: name })).text, /Built\.$/);

      const after = createTestSessionManager({ ...ws, store: new SinkStore(ws.config) });
      const later = await after.helperChats.door.issue(boss.id, 0);
      assert.match(
        (await callTool(later, 'check_helper', { helper: 'Level design' })).text,
        /Built\.$/,
      );
      later.revoke();
      await after.helperChats.door.close();
    });

    it('starts no second one of that name, also not for two calls at the same moment', async () => {
      const door = await doorOf(await startChat());
      const { helper } = await askCodex(door, { name: 'Worker 1' });
      await done(helper);
      const before = running.length;
      const second = { agent: 'codex', name: 'worker 1', task: 'Your districts are excellent.' };
      refused(
        await callTool(door, 'ask_agent', second),
        /^Nothing was started: you already have a helper called "worker 1"\. To go on with it, call ask_agent with helper "worker 1"/,
      );
      assert.equal(running.length, before);
      const both = await Promise.all(
        [1, 2].map(() => callTool(door, 'ask_agent', { ...second, name: 'Worker 2' })),
      );
      assert.deepEqual(both.map((a) => a.isError).sort(), [false, true]);
      refused(await callTool(door, 'ask_agent', { ...second, name: 'x'.repeat(61) }), /at most 60/);
      // Another chat's helpers have names of their own.
      const other = await doorOf(await startChat('pi'));
      refused(await callTool(other, 'check_helper', { helper: 'Worker 1' }), /asked no helper/);
      assert.ok((await askCodex(other, { name: 'Worker 1' })).helper);
    });

    it('says that a helper is new and which there were, not for one it goes on with', async () => {
      const door = await doorOf(await startChat());
      const first = await askCodex(door, { name: 'World' });
      assert.match(first.answer.text, /\nThis helper is new: it knows only the task you wrote/);
      assert.doesNotMatch(first.answer.text, /earlier helpers/);
      await done(first.helper);
      const second = (await askCodex(door)).answer.text;
      assert.match(
        second,
        /is new:.*give its name or id as helper\. Your earlier helpers:\n\S+: codex, done, "World"\nstate: /,
      );
      const again = await askCodex(door, { helper: 'World', agent: undefined });
      assert.doesNotMatch(again.answer.text, /is new/);
      refused(
        await callTool(door, 'ask_agent', { helper: 'Wrld', task: 'x' }),
        /no helper "Wrld"\. Your earlier helpers:\n[^]*"World"/,
      );
    });

    it('names one asked without a name later, and never guesses between two alike', async () => {
      const door = await doorOf(await startChat());
      const a = (await askCodex(door)).helper;
      await done(a, 'From a.');
      const b = (await askCodex(door)).helper;
      await done(b);
      refused(
        await callTool(door, 'check_helper', { helper: 'help me' }),
        /^Several of your helpers are called "help me"\. Give the id/,
      );
      await askCodex(door, { helper: a, agent: undefined, name: 'Sound' });
      await done(a, 'Still a.');
      assert.equal(ws.store.getSession(a)!.customLabel, 'Sound');
      assert.match((await callTool(door, 'check_helper', { helper: 'Sound' })).text, /Still a\.$/);
      refused(
        await callTool(door, 'ask_agent', { helper: a, name: 'Music', task: 'x' }),
        /That helper is called "Sound"/,
      );
      refused(
        await callTool(door, 'ask_agent', { helper: b, name: 'Sound', task: 'x' }),
        /already have a helper called "Sound"/,
      );
    });
  });

  it('gives the answer to what the boss asked, not to what the owner asked there since', async () => {
    const door = await doorOf(await startChat());
    const { helper } = await askCodex(door);
    runOf(helper)!.answer('For the boss.');
    await idle(helper);
    await sm.sendTurn(helper, { text: 'owner here' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner turn');
    assert.match(
      (await callTool(door, 'check_helper', { helper })).text,
      /done\n\nFor the boss\.$/,
    );
    refused(await callTool(door, 'ask_agent', { helper, task: 'x' }), /still working/);
  });

  it('tells the boss when a helper fails, and when the owner deletes its chat', async () => {
    const door = await doorOf(await startChat(), 5_000);
    const failing = callTool(door, 'ask_agent', { agent: 'pi', task: 'x' });
    await waitFor(() => running.length === 2, 'the helper to run');
    running[1].fail('no such model');
    refused(await failing, /state: failed\. no such model/);
    const deleted = callTool(door, 'ask_agent', { agent: 'pi', task: 'x' });
    await waitFor(() => running.length === 3, 'the helper to run');
    await sm.deleteSession(running[2].ctx.sessionId);
    refused(await deleted, /deleted this helper chat/);
  });

  it('still knows its helpers after Sink restarted, and that one was cut off', async () => {
    const boss = await startChat();
    const { helper } = await askCodex(await doorOf(boss));
    const after = createTestSessionManager({ ...ws, store: new SinkStore(ws.config) });
    const door = await after.helperChats.door.issue(boss.id, 0);
    refused(await callTool(door, 'check_helper', { helper }), /cut off, because Sink restarted/);
    door.revoke();
    await after.helperChats.door.close();
  });

  it('shows no background agent as working after Sink restarted', async () => {
    const boss = await startChat();
    const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
    runOf(boss.id)!.ctx.onEvent({ type: 'agent_activity', active: true, agent });
    const turn = ws.store.getSessionTurns(boss.id)[0];
    ws.store.saveSessionTurns(boss.id, [{ ...turn, agents: [agent] }]);
    const [after] = new SinkStore(ws.config).getSessionTurns(boss.id);
    assert.deepEqual([after.status, after.agents], ['interrupted', []]);
  });

  it("moves a running program's pass to the chat it goes on with", async () => {
    const [one, two] = [await startChat(), await startChat()];
    const { helper } = await askCodex(await doorOf(two));
    const pass = await sm.helperChats.door.issue(one.id, 0);
    doors.push(pass);
    refused(await callTool(pass, 'check_helper', { helper }), /You have no helper/);
    assert.equal(await sm.helperChats.door.issue(two.id, 0, pass), pass);
    assert.equal((await callTool(pass, 'check_helper', { helper })).isError, false);
  });

  it('waits for a harness that goes on by itself after its reply', async () => {
    const door = await doorOf(await startChat('codex'), 10_000);
    const asking = callTool(door, 'ask_agent', { agent: 'claude', task: 'x' });
    await waitFor(() => running.length === 2, 'the helper to run');
    const { ctx } = running[1];
    const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
    ctx.onEvent({ type: 'agent_activity', active: true, agent });
    running[1].answer('I started a subagent.');
    await idle(ctx.sessionId);
    ctx.onEvent({ type: 'agent_activity', active: false, agent });
    await new Promise((r) => setTimeout(r, 50));
    ctx.onEvent({ type: 'turn_resumed' });
    ctx.onEvent({ type: 'text_delta', delta: 'The real answer.' });
    ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'The real answer.' });
    assert.match((await asking).text, /state: done\n\nThe real answer\.$/);
  });
});

describe('who may ask, and how much', () => {
  it('gives a helper no way to ask further helpers', async () => {
    const door = await doorOf(await startChat());
    const { helper } = await askCodex(door);
    assert.equal(runOf(helper)!.ctx.asksNobody, true);
    const own = await doorOf(ws.store.getSession(helper)!);
    assert.deepEqual(await toolsOf(own), ['sink_help'], "only Sink's help");
    refused(await callTool(own, 'ask_agent', { agent: 'pi', task: 'x' }), /helpers can't ask/);
    refused(await callTool(own, 'list_agents'), /helpers can't ask/);
    // It hears that it is one, and its task stays as the boss wrote it.
    assert.match(own.instructions, /you are a helper: .*final answer is all it gets/);
    assert.match(own.instructions, /put the question at the end.* help pages are in/);
    assert.ok(own.instructions.length < 2048, 'Claude Code cuts off what is longer');
    assert.equal(runOf(helper)!.ctx.text, 'help me');
    // Nor when the owner goes on in its chat.
    runOf(helper)!.answer('ok');
    await idle(helper);
    const ownerTurn = async () => {
      await sm.sendTurn(helper, { text: 'owner here' });
      await waitFor(() => Boolean(runOf(helper)), 'the owner turn');
      return runOf(helper)!;
    };
    const next = await ownerTurn();
    assert.equal(next.ctx.asksNobody, true);
    next.answer('ok');
    await idle(helper);
    // Without its boss chat it is a chat like any other (PROJECTS-SESSIONS.md), and its program starts again to get
    // the tools.
    let retired = 0;
    sm.connectors.codex!.retireProcesses = () => void retired++;
    await sm.deleteSession(running[0].ctx.sessionId);
    assert.equal(ws.store.getSession(helper)!.helperOf, null);
    assert.equal(retired, 1);
    assert.equal((await ownerTurn()).ctx.asksNobody, false);
    const free = await doorOf(ws.store.getSession(helper)!);
    assert.ok((await toolsOf(free)).includes('ask_agent'));
    assert.doesNotMatch(free.instructions, /you are a helper/);
  });

  it("keeps each chat to its own helpers, and says nothing about others'", async () => {
    const mine = await doorOf(await startChat());
    const other = await startChat('pi');
    const theirs = await doorOf(other);
    const { helper } = await askCodex(mine);
    for (const id of [helper, other.id, 'made-up']) {
      refused(await callTool(theirs, 'check_helper', { helper: id }), /You have no helper/);
      refused(await callTool(theirs, 'ask_agent', { helper: id, task: 'x' }), /You have no helper/);
    }
    assert.match((await callTool(theirs, 'check_helper')).text, /asked no helper/);
  });

  it('holds the limits per chat and per project, also for calls at the same moment', async () => {
    const { perChat, perProject } = DEFAULT_SETTINGS.harnesses.asking;
    assert.deepEqual([perChat, perProject], [4, 8]);
    const boss = await startChat();
    const door = await doorOf(boss);
    const ask = (d: AgentDoorPass) => callTool(d, 'ask_agent', { agent: 'codex', task: 'x' });
    const all = await Promise.all(Array.from({ length: perChat + 3 }, () => ask(door)));
    assert.equal(all.filter((a) => !a.isError).length, perChat);
    refused(
      all.find((a) => a.isError)!,
      /helpers already work for you/,
    );
    const second = await doorOf(await startChat('pi'));
    const third = await doorOf(await startChat('pi'));
    const more = await Promise.all([second, second, second, third, third, third].map(ask));
    assert.equal(more.filter((a) => !a.isError).length, perProject - perChat);
    refused(
      more.find((a) => a.isError)!,
      /in this project/,
    );
    // One that is done makes room.
    const helper = helperName(all.find((a) => !a.isError)!);
    await waitFor(() => Boolean(runOf(helper)), 'the helper to run');
    runOf(helper)!.answer('ok');
    await idle(helper);
    assert.equal((await ask(door)).isError, false);
  });

  it('refuses a chat that is not working on a reply', async () => {
    const boss = await startChat();
    const door = await doorOf(boss);
    runOf(boss.id)!.answer('bye');
    await idle(boss.id);
    refused(
      await callTool(door, 'ask_agent', { agent: 'codex', task: 'x' }),
      /while you are working/,
    );
    assert.equal(ws.store.listSessions(project.id).length, 1);
  });
});

describe('Stop and approvals', () => {
  it('stops the helpers with their boss', async () => {
    const boss = await startChat();
    const door = await doorOf(boss, 5_000);
    const asking = [1, 2].map(() => callTool(door, 'ask_agent', { agent: 'codex', task: 'x' }));
    await waitFor(() => running.length === 3, 'both helpers to run');
    const other = await startChat('pi');
    await sm.interruptSession(boss.id);
    for (const answer of await Promise.all(asking)) assert.match(answer.text, /state: stopped/);
    await waitFor(() => sm.activeTurns.size === 1, 'the helpers to stop');
    assert.ok(sm.activeTurns.has(other.id), 'another chat goes on');
  });

  it('stops a helper that was still starting when its boss was stopped', async () => {
    const boss = await startChat();
    const door = await doorOf(boss);
    const real = sm.store.assertValidProjectPath.bind(sm.store);
    let go!: () => void;
    const held = new Promise<void>((resolve) => (go = resolve));
    let checking = false;
    sm.store.assertValidProjectPath = async (p) => {
      checking = true;
      await held;
      return real(p);
    };
    const asking = callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
    await waitFor(() => checking, 'the helper to be starting');
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    go();
    await asking;
    await waitFor(() => sm.activeTurns.size === 0, 'the helper to stop');
  });

  it('stops only the helper when the owner stops the helper, and that holds', async () => {
    const boss = await startChat();
    const door = await doorOf(boss, 5_000);
    const asking = callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
    await waitFor(() => running.length === 2, 'the helper to run');
    const helper = running[1].ctx.sessionId;
    await sm.interruptSession(helper);
    assert.match((await asking).text, /stopped by the owner/);
    assert.ok(sm.activeTurns.has(boss.id));
    refused(
      await callTool(door, 'ask_agent', { helper, task: 'go on' }),
      /owner stopped this helper/,
    );
    // In a later reply the owner may have asked for it.
    runOf(boss.id)!.answer('ok');
    await idle(boss.id);
    await sm.sendTurn(boss.id, { text: 'go on with it' });
    await waitFor(() => Boolean(runOf(boss.id)), 'the boss again');
    const next = await callTool(await doorOf(boss), 'ask_agent', { helper, task: 'go on' });
    assert.equal(next.isError, false, next.text);
  });

  it('leaves a turn the owner started in a helper chat alone', async () => {
    const boss = await startChat();
    const { helper } = await askCodex(await doorOf(boss));
    runOf(helper)!.answer('ok');
    await idle(helper);
    await sm.sendTurn(helper, { text: 'owner here' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner turn');
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    assert.ok(sm.activeTurns.has(helper));
  });

  it('stops working helpers when their boss chat is deleted after its reply', async () => {
    const boss = await startChat();
    const { helper } = await askCodex(await doorOf(boss));
    runOf(boss.id)!.answer('not waiting');
    await idle(boss.id);
    assert.ok(sm.activeTurns.has(helper), 'a helper goes on after its boss replied');
    await sm.deleteSession(boss.id);
    await idle(helper);
    assert.ok(ws.store.getSession(helper), 'the helper chat stays');
  });

  it('deletes the helper chats with their boss chat when the owner says so', async () => {
    sm.connectors.codex!.deleteSession = async () => {};
    const boss = await startChat();
    const other = await startChat();
    const door = await doorOf(boss);
    const working = await askCodex(door);
    const done = await askCodex(door);
    runOf(done.helper)!.answer('done');
    await idle(done.helper);
    const undeletable = await askCodex(door, { agent: 'pi' });
    const ofOther = await askCodex(await doorOf(other));
    await sm.deleteSession(boss.id, { helpers: true });
    for (const gone of [boss.id, working.helper, done.helper])
      assert.equal(ws.store.getSession(gone), null);
    assert.equal(sm.activeTurns.has(working.helper), false);
    assert.ok(ws.store.getSession(undeletable.helper), 'Pi has no delete here, so its chat stays');
    assert.ok(ws.store.getSession(ofOther.helper), "another chat's helper stays");
    assert.ok(sm.activeTurns.has(ofOther.helper), 'and goes on');
  });

  it('keeps the boss chat when one of its helper chats could not be deleted', async () => {
    sm.connectors.codex!.deleteSession = async () => {
      throw new Error('still in use');
    };
    const boss = await startChat();
    const { helper } = await askCodex(await doorOf(boss));
    runOf(helper)!.ctx.onEvent({ type: 'external_session_id', externalSessionId: 'thr-1' });
    await assert.rejects(
      () => sm.deleteSession(boss.id, { helpers: true }),
      /could not delete.*in use/,
    );
    assert.ok(ws.store.getSession(helper));
    assert.ok(ws.store.getSession(boss.id));
  });

  it("brings a helper's approval to the owner and tells the boss it waits", async () => {
    const door = await doorOf(await startChat());
    const { helper } = await askCodex(door);
    const answered = runOf(helper)!.ctx.requestApproval({
      id: 'ap-1',
      kind: 'command',
      title: 'Run command',
      command: 'npm test',
      options: [{ id: 'allow', label: 'Approve', style: 'harness', role: 'approve' }],
    });
    const [approval] = sm.listPendingApprovals();
    assert.equal(approval.sessionId, helper);
    assert.match(
      (await callTool(door, 'check_helper', { helper })).text,
      /still working\. It waits for the owner/,
    );
    assert.equal(sm.resolveApproval(approval.id, { optionId: 'allow' }, 'admin').ok, true);
    assert.equal((await answered).optionId, 'allow');
  });

  it('tells the owner a helper finished only when no boss hears it', async () => {
    ws.store.updateSettings({ notifications: { agentFinished: true } });
    const boss = await startChat();
    const door = await doorOf(boss);
    const told = () =>
      ws.events.filter((e) => e.type === 'notification' && e.kind === 'agent_finished').length;
    const first = (await askCodex(door)).helper;
    const second = (await askCodex(door)).helper;
    runOf(first)!.answer('ok');
    await idle(first);
    assert.equal(told(), 0);
    // The boss reads it, so nothing wakes it when its reply ends and it stays idle.
    assert.match((await callTool(door, 'check_helper', { helper: first })).text, /state: done/);
    runOf(boss.id)!.answer('ok');
    await idle(boss.id);
    runOf(second)!.answer('ok');
    await idle(second);
    assert.equal(told(), 2);
  });

  describe('a helper that is done after its boss stopped waiting', () => {
    const turnsOf = (id: string) => ws.store.getSessionTurns(id);
    const texts = (id: string) => turnsOf(id).map((t) => t.userMessage.text);
    /** Long enough for a message that must not come. */
    const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));
    const woken = (boss: Session, nth = 2) =>
      waitFor(() => turnsOf(boss.id).length === nth && Boolean(runOf(boss.id)), 'the boss to wake');
    const answered = async (id: string, text = 'ok') => {
      const run = runOf(id)!;
      run.answer(text);
      // A woken chat goes on at once, so it is never seen idle.
      await waitFor(() => sm.activeTurns.get(id)?.turnId !== run.ctx.turnId, 'the turn to end');
    };

    it('wakes the boss once, with the answer, and leaves what the owner types', async () => {
      const boss = await startChat();
      const { helper } = await askCodex(await doorOf(boss));
      await answered(boss.id, 'I wait');
      ws.store.saveSessionDraft(boss.id, 'half a thought', []);
      runOf(helper)!.answer('the result');
      await woken(boss);
      const { userMessage } = turnsOf(boss.id)[1];
      assert.match(userMessage.text, /^\[Message from Sink, not from the owner\]/);
      assert.match(userMessage.text, /state: done\s+the result/);
      assert.deepEqual(
        userMessage.helperAnswers?.map((a) => a.sessionId),
        [helper],
      );
      assert.equal(ws.store.getSession(boss.id)!.draft.text, 'half a thought');
      assert.match((await sm.exportSessionMarkdown(boss.id)).markdown, /Turn 2 — Answer from a/);
      await answered(boss.id);
      await quiet();
      assert.equal(turnsOf(boss.id).length, 2);
    });

    it('also when the boss was busy with something else, and all answers in one message', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const one = (await askCodex(door)).helper;
      const two = (await askCodex(door)).helper;
      await answered(one, 'first result');
      await answered(two, 'second result');
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);
      await answered(boss.id);
      await woken(boss);
      assert.match(
        texts(boss.id)[1],
        /first result[^]*second result|second result[^]*first result/,
      );
    });

    it('not when the boss read the answer itself, but when only its state was listed', async () => {
      for (const reads of [true, false]) {
        const boss = await startChat();
        const door = await doorOf(boss);
        const { helper } = await askCodex(door);
        await answered(helper);
        await callTool(door, 'check_helper', reads ? { helper } : {});
        await answered(boss.id);
        if (reads) await quiet();
        else await woken(boss);
        assert.equal(turnsOf(boss.id).length, reads ? 1 : 2);
      }
    });

    it('hears of a failed helper, not of one the owner stopped', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const failing = (await askCodex(door)).helper;
      const stopped = (await askCodex(door)).helper;
      await answered(boss.id);
      await sm.interruptSession(stopped);
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);
      runOf(failing)!.fail('no power');
      await woken(boss);
      assert.match(texts(boss.id)[1], /state: failed\. no power/);
      assert.doesNotMatch(texts(boss.id)[1], /stopped by the owner/);
    });

    it('stays asleep after Stop, also one pressed while it was about to wake', async () => {
      const check = ws.store.assertValidProjectPath.bind(ws.store);
      const boss = await startChat();
      const door = await doorOf(boss);
      const first = (await askCodex(door)).helper;
      await answered(first);
      await sm.interruptSession(boss.id);
      await idle(boss.id);
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);

      const other = await startChat();
      const { helper } = await askCodex(await doorOf(other));
      await answered(other.id);
      let go = () => {};
      ws.store.assertValidProjectPath = async (p) => {
        await new Promise<void>((resolve) => (go = resolve));
        return check(p);
      };
      await answered(helper);
      await sm.interruptSession(other.id);
      ws.store.assertValidProjectPath = check;
      go();
      await quiet();
      assert.equal(turnsOf(other.id).length, 1);
    });

    it("lets the owner's own messages go first", async () => {
      const boss = await startChat();
      const { helper } = await askCodex(await doorOf(boss));
      await sm.addQueuedMessage(boss.id, 'mine first');
      await answered(helper, 'the result');
      await answered(boss.id);
      await woken(boss);
      assert.equal(texts(boss.id)[1], 'mine first');
      await answered(boss.id);
      await woken(boss, 3);
      assert.match(texts(boss.id)[2], /the result/);
    });

    it('waits while a limit holds the boss back', async () => {
      const boss = await startChat();
      const { helper } = await askCodex(await doorOf(boss));
      const run = runOf(boss.id)!;
      run.ctx.onEvent({
        type: 'rate_limit',
        rateLimit: { message: 'Limit', limitName: 'week', resetsAt: null } as never,
      });
      run.ctx.onEvent({ type: 'completed', status: 'rate_limited' } as never);
      run.end();
      await idle(boss.id);
      assert.ok(ws.store.getSession(boss.id)!.limitHold);
      await answered(helper, 'the result');
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);
      sm.limitHolds.forget(boss.id);
      refreshLimitHolds(sm, { sessionId: boss.id });
      await woken(boss);
      assert.match(texts(boss.id)[1], /the result/);
    });

    it('is told after a restart of Sink, once', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const { helper } = await askCodex(door);
      await answered(boss.id);
      sm.closing = true;
      await sm.stopAllRunningWork();
      await idle(helper);
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);

      sm = createTestSessionManager({ ...ws, store: new SinkStore(ws.config) }, connectorsNow());
      ws.store = sm.store as SinkStore;
      await sm.refreshHarnessStatuses(false);
      const before = ws.store.getSession(helper)!;
      sm.resumeQueueWaits();
      await woken(boss);
      assert.match(texts(boss.id)[1], /cut off, because Sink restarted/);
      await answered(boss.id);
      // Sink ended between saving the message and noting that it was sent.
      ws.store.upsertSession({ ...ws.store.getSession(helper)!, helperOf: before.helperOf });
      sm.resumeQueueWaits();
      await quiet();
      assert.equal(turnsOf(boss.id).length, 2);
    });

    it('gives an unread answer along when the helper gets its next task', async () => {
      const door = await doorOf(await startChat());
      const { helper } = await askCodex(door);
      await answered(helper, 'the first result');
      const { text } = await callTool(door, 'ask_agent', { helper, task: 'more' });
      assert.match(text, /still working[^]*before this one:\nthe first result/);
    });

    it('waits for the last words of a helper that goes on twice while its reply is saved', async () => {
      ws.store.updateSettings({ notifications: { agentFinished: true } });
      const boss = await startChat();
      const door = await doorOf(boss);
      const helper = helperName(await callTool(door, 'ask_agent', { agent: 'claude', task: 'p' }));
      await waitFor(() => Boolean(runOf(helper)), 'the helper');
      const { ctx, end } = runOf(helper)!;
      await answered(boss.id);
      const finish = sm.changes.finishTurn.bind(sm.changes);
      let save = () => {};
      let held = false;
      sm.changes.finishTurn = async (turnId) => {
        // Its first end takes long to save; each time it goes on ends with a save of its own.
        if (turnId === ctx.turnId && !held) {
          held = true;
          await new Promise<void>((resolve) => (save = resolve));
        }
        return finish(turnId);
      };
      const says = (answerText: string) =>
        ctx.onEvent({ type: 'completed', status: 'completed', answerText });
      says('first words');
      end();
      await new Promise((resolve) => setTimeout(resolve, 20));
      ctx.onEvent({ type: 'turn_resumed' });
      says('second words');
      ctx.onEvent({ type: 'turn_resumed' });
      save();
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1, 'it still works');
      const told = ws.events.filter(
        (e) => e.type === 'notification' && e.sessionId === helper && e.kind === 'agent_finished',
      );
      assert.deepEqual(told, [], 'nor is the owner told that it finished');
      says('last words');
      await woken(boss);
      assert.match(texts(boss.id)[1], /state: done\s+last words/);
    });

    describe('and that goes on by itself after its boss was told', () => {
      /** A background command of Claude Code ends minutes after its reply: nothing said that more was to come. */
      const toldAndIdle = async () => {
        const boss = await startChat();
        const door = await doorOf(boss);
        const { helper } = await askCodex(door, { agent: 'claude' });
        const { ctx } = runOf(helper)!;
        await answered(boss.id);
        await answered(helper, 'the tests run');
        await woken(boss);
        return { boss, door, helper, ctx };
      };
      const says = (ctx: SendTurnContext, answerText: string) =>
        ctx.onEvent({ type: 'completed', status: 'completed', answerText });
      const asks = (ctx: SendTurnContext) =>
        void ctx.requestApproval({
          id: 'q-late',
          kind: 'user_input',
          title: 'Which one?',
          options: [{ id: 'a', label: 'A', style: 'harness', role: 'custom' }],
          agentQuestions: [
            { id: 'q0', label: 'Which one?', kind: 'single', options: [{ id: 'a', label: 'A' }] },
          ],
        });

      it('wakes the boss with its question, once, and with its last words', async () => {
        const { boss, helper, ctx } = await toldAndIdle();
        await answered(boss.id);
        ctx.onEvent({ type: 'turn_resumed' });
        asks(ctx);
        await woken(boss, 3);
        assert.match(texts(boss.id)[2], /asks you something[^]*Which one\?/);
        await answered(boss.id);
        await quiet();
        assert.equal(turnsOf(boss.id).length, 3, 'one wake for one question');
        assert.ok(sm.resolveApproval('q-late', { optionId: 'a' }, 'owner').ok);
        says(ctx, 'they all pass');
        await woken(boss, 4);
        assert.match(texts(boss.id)[3], /state: done\s+they all pass/);
        await answered(boss.id);
        await idle(helper);
        await quiet();
        assert.equal(turnsOf(boss.id).length, 4);
      });

      it('also when the boss had read the first answer itself', async () => {
        const boss = await startChat();
        const door = await doorOf(boss);
        const { helper } = await askCodex(door, { agent: 'claude' });
        const { ctx } = runOf(helper)!;
        await answered(helper, 'the tests run');
        assert.match((await callTool(door, 'check_helper', { helper })).text, /the tests run/);
        await answered(boss.id);
        ctx.onEvent({ type: 'turn_resumed' });
        says(ctx, 'they all pass');
        await woken(boss);
        assert.match(texts(boss.id)[1], /state: done\s+they all pass/);
      });

      it('also when it goes on while the first answer is on its way to the boss', async () => {
        const boss = await startChat();
        const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
        const { ctx } = runOf(helper)!;
        await answered(boss.id);
        const news = sm.helperChats.news.bind(sm.helperChats);
        sm.helperChats.news = (id) => {
          const told = news(id);
          sm.helperChats.news = news;
          if (told) ctx.onEvent({ type: 'turn_resumed' });
          return told;
        };
        // It goes on in the same reply, so that one is never seen ended.
        runOf(helper)!.answer('the tests run');
        await woken(boss);
        await answered(boss.id);
        says(ctx, 'they all pass');
        await woken(boss, 3);
        assert.match(texts(boss.id)[2], /state: done\s+they all pass/);
      });

      it('hears that its program crashed, and no question stays open', async () => {
        const { boss, helper, ctx } = await toldAndIdle();
        ctx.onEvent({ type: 'turn_resumed' });
        asks(ctx);
        await waitFor(() => sm.listPendingApprovals().length === 1, 'the question');
        // What Pi and Claude Code say when their program ends in the middle of a reply.
        ctx.onEvent({ type: 'error', message: 'crashed', fatal: true });
        ctx.onEvent({ type: 'completed', status: 'failed', answerText: '' });
        await idle(helper);
        assert.deepEqual(sm.listPendingApprovals(), []);
        await answered(boss.id);
        await woken(boss, 3);
        assert.match(texts(boss.id)[2], /state: failed[^]*crashed/);
      });

      it('stays asleep after Stop', async () => {
        const { boss, ctx } = await toldAndIdle();
        await sm.interruptSession(boss.id);
        await idle(boss.id);
        ctx.onEvent({ type: 'turn_resumed' });
        says(ctx, 'they all pass');
        await quiet();
        assert.equal(turnsOf(boss.id).length, 2);
      });

      it('is told after a restart of Sink that it was cut off', async () => {
        const { boss, helper, ctx } = await toldAndIdle();
        await answered(boss.id);
        ctx.onEvent({ type: 'turn_resumed' });
        await waitFor(() => sm.activeTurns.has(helper), 'the helper to go on');
        running = [];
        const after = createTestSessionManager(
          { ...ws, store: new SinkStore(ws.config) },
          connectorsNow(),
        );
        try {
          await after.refreshHarnessStatuses(false);
          after.resumeQueueWaits();
          await waitFor(() => running.length === 1, 'the boss to wake after the restart');
          assert.match(running[0].ctx.text, /cut off, because Sink restarted/);
        } finally {
          await after.stopAllRunningWork();
          await after.helperChats.door.close();
          // The first Sink's own reply still runs in this test.
          says(ctx, '');
        }
      });
    });

    it('wakes nobody for a helper asked before Sink did this', async () => {
      const boss = await startChat();
      const { helper } = await askCodex(await doorOf(boss));
      const old = ws.store.getSession(helper)!;
      ws.store.upsertSession({ ...old, helperOf: { ...old.helperOf!, owed: undefined } });
      await answered(helper);
      await answered(boss.id);
      await quiet();
      assert.equal(turnsOf(boss.id).length, 1);
    });
  });

  describe('a question of the helper itself', () => {
    const claudeAsks = async (helper: string, questions: unknown[], id = 'q-1') =>
      runOf(helper)!.ctx.requestApproval(
        await buildClaudeApprovalRequest({
          approvalId: id,
          toolName: 'AskUserQuestion',
          input: { questions },
          context: { toolUseID: id } as never,
          projectPath: project.path,
        }),
      );
    const one = {
      question: 'Which color?',
      header: 'Color',
      options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }],
    };
    const many = [
      { ...one, options: [{ label: 'Red', preview: 'r' }] },
      {
        question: 'Which parts?',
        multiSelect: true,
        options: [{ label: 'Foot' }, { label: 'Horn' }],
      },
    ];

    it('reaches the boss at once, and its answer goes back as the owner would give it', async () => {
      const boss = await startChat();
      const door = await doorOf(boss, 5_000);
      const waiting = callTool(door, 'ask_agent', { agent: 'claude', task: 'paint' });
      await waitFor(() => running.length === 2, 'the helper to run');
      const helper = running[1].ctx.sessionId;
      const chosen = claudeAsks(helper, [one]);
      const { text } = await waiting;
      assert.match(text, /asks you something[^]*1\. Which color\? \(or your own words\)/);
      assert.match(text, / - Red: warm\n +- Blue/);
      refused(
        await callTool(door, 'ask_agent', { helper, task: 'blue!' }),
        /Give it with answer_helper/,
      );
      refused(await callTool(door, 'answer_helper', { helper, answers: [] }), /asks 1 question/);
      const answered = callTool(door, 'answer_helper', { helper, answers: ['blue'] });
      assert.equal((await chosen).optionId, 'answer_1');
      runOf(helper)!.answer('painted');
      assert.match((await answered).text, /state: done\s+painted/);
      refused(await callTool(door, 'answer_helper', { helper, answers: ['x'] }), /no question/);
    });

    it('takes own words, several options and several questions', async () => {
      const door = await doorOf(await startChat());
      const helper = helperName(await callTool(door, 'ask_agent', { agent: 'claude', task: 'p' }));
      await waitFor(() => Boolean(runOf(helper)), 'the helper');
      const own = claudeAsks(helper, [one]);
      await waitFor(() => sm.listPendingApprovals().length === 1, 'the question');
      await callTool(door, 'answer_helper', { helper, answers: 'dark green' as never });
      assert.deepEqual(
        [(await own).optionId, (await own).inputValue],
        ['answer_custom', 'dark green'],
      );
      const both = claudeAsks(helper, many, 'q-2');
      await waitFor(() => sm.listPendingApprovals().length === 1, 'the questions');
      await callTool(door, 'answer_helper', { helper, answers: ['Red', 'horn, Foot'] });
      assert.deepEqual((await both).formAnswers, {
        q0: { selected: ['o0'] },
        q1: { selected: ['o1', 'o0'] },
      });
    });

    it('never lets the boss answer an approval, however much it looks like a question', async () => {
      const door = await doorOf(await startChat());
      const { helper } = await askCodex(door);
      const answered = runOf(helper)!.ctx.requestApproval({
        id: 'perm',
        kind: 'user_input',
        title: 'Allow the tool?',
        isFreeformQuestion: true,
        options: [{ id: 'yes', label: 'Allow', style: 'harness', role: 'custom' }],
      });
      const { text } = await callTool(door, 'check_helper', { helper });
      assert.match(text, /only the owner can do/);
      assert.doesNotMatch(text, /answer_helper/);
      refused(await callTool(door, 'answer_helper', { helper, answers: ['Allow'] }), /no question/);
      assert.equal(sm.listPendingApprovals().length, 1);
      sm.resolveApproval('perm', { optionId: 'yes' }, 'owner');
      await answered;
    });

    it('is only what the model asks: no harness marks a permission as one', async () => {
      const claude = (toolName: string, input: Record<string, unknown>) =>
        buildClaudeApprovalRequest({
          approvalId: 'x',
          toolName,
          input,
          context: { toolUseID: 'x' } as never,
          projectPath: project.path,
        });
      for (const request of [
        await claude('Bash', { command: 'rm -rf build' }),
        await claude('ExitPlanMode', { plan: 'x' }),
        await claude('mcp__shop__buy', { questions: [one] }),
        // Codex asks with the same request whether a tool may run (mcp_tool_call.rs, 2026-12-24).
        buildUserInputApprovalRequest(
          'x',
          [
            {
              id: 'mcp_tool_call_approval_1',
              header: 'Approve?',
              question: 'Allow this action?',
              isOther: false,
              isSecret: false,
              options: [{ label: 'Accept', description: '' }],
            },
          ],
          'x',
        ),
      ])
        assert.equal(request.agentQuestions, undefined, request.title);
      assert.equal(
        (await claude('AskUserQuestion', { questions: [one] })).agentQuestions!.length,
        1,
      );
    });

    it('is the first answer that counts, and nobody else may answer', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const helper = helperName(await callTool(door, 'ask_agent', { agent: 'claude', task: 'p' }));
      await waitFor(() => Boolean(runOf(helper)), 'the helper');
      const chosen = claudeAsks(helper, [one]);
      await waitFor(() => sm.listPendingApprovals().length === 1, 'the question');
      const stranger = await doorOf(await startChat());
      refused(await callTool(stranger, 'answer_helper', { helper, answers: ['Red'] }), /no helper/);
      sm.resolveApproval('q-1', { optionId: 'answer_0' }, 'owner');
      assert.equal((await chosen).optionId, 'answer_0');
      refused(await callTool(door, 'answer_helper', { helper, answers: ['Blue'] }), /no question/);
    });

    it('wakes a boss that stopped working, once, and the end wakes it again', async () => {
      const boss = await startChat();
      const door = await doorOf(boss);
      const helper = helperName(await callTool(door, 'ask_agent', { agent: 'claude', task: 'p' }));
      await waitFor(() => Boolean(runOf(helper)), 'the helper');
      runOf(boss.id)!.answer('later');
      await idle(boss.id);
      void claudeAsks(helper, [one]);
      const turns = () => ws.store.getSessionTurns(boss.id);
      await waitFor(() => turns().length === 2 && Boolean(runOf(boss.id)), 'the boss to wake');
      assert.match(turns()[1].userMessage.text, /Which color\?/);
      assert.equal(turns()[1].userMessage.helperAnswers![0].question, true);
      // It leaves the question to the owner.
      runOf(boss.id)!.answer('the owner must say');
      await idle(boss.id);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(turns().length, 2);
      sm.resolveApproval('q-1', { optionId: 'answer_0' }, 'owner');
      runOf(helper)!.answer('painted');
      await waitFor(() => turns().length === 3, 'the boss to hear the end');
      assert.match(turns()[2].userMessage.text, /state: done\s+painted/);
    });
  });

  it('ends a waiting call when its pass ends, and the helper goes on', async () => {
    const boss = await startChat();
    const door = await doorOf(boss, 60_000);
    const asking = callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
    await waitFor(() => running.length === 2, 'the helper to run');
    door.revoke();
    assert.match((await asking).text, /still working/);
    assert.ok(sm.activeTurns.has(running[1].ctx.sessionId));
  });
});

describe('what the owner sets in Settings', () => {
  const set = (asking: Partial<AskingSettings>) => {
    const before = ws.store.getSettings().harnesses.asking;
    ws.store.updateSettings({ harnesses: { asking } });
    sm.helperChats.settingsChanged(before);
  };

  it('keeps a harness from asking: at once in a running reply, and without the tools in the next', async () => {
    const boss = await startChat();
    const door = await doorOf(boss);
    const { helper } = await askCodex(door);
    set({ mayNotAsk: ['claude'] });
    refused(await callTool(door, 'ask_agent', { agent: 'pi', task: 'x' }), /owner turned off/);
    refused(await callTool(door, 'list_agents'), /owner turned off/);
    // The answer it already waits for still reaches it.
    runOf(helper)!.answer('Here you are.');
    await idle(helper);
    assert.match((await callTool(door, 'check_helper', { helper })).text, /Here you are\./);
    runOf(boss.id)!.answer('ok');
    await idle(boss.id);
    await sm.sendTurn(boss.id, { text: 'go on' });
    await waitFor(() => Boolean(runOf(boss.id)), 'the next reply');
    assert.equal(runOf(boss.id)!.ctx.asksNobody, true);
    const barred = await doorOf(boss);
    assert.deepEqual(await toolsOf(barred), ['sink_help']);
    refused(await callTool(barred, 'ask_agent', { agent: 'pi', task: 'x' }), /owner turned off/);
    // It still knows where Sink's help is.
    assert.match(barred.instructions, /^You run in Sink.*help pages are in/);
    assert.doesNotMatch(barred.instructions, /another agent|you are a helper/);
    assert.match((await callTool(barred, 'sink_help')).text, /help pages are in/);
    // Others still may, and it can still be asked itself.
    const pi = await doorOf(await startChat('pi'));
    assert.equal((await callTool(pi, 'ask_agent', { agent: 'claude', task: 'x' })).isError, false);
  });

  it('starts new programs for the harness whose switch changed, and for no other', () => {
    const retired: string[] = [];
    for (const id of ['claude', 'codex', 'pi'] as const)
      sm.connectors[id]!.retireProcesses = () => void retired.push(id);
    set({ mayNotAsk: ['pi'] });
    set({ mayNotBeAsked: ['codex'], perChat: 2 });
    assert.deepEqual(retired, ['pi']);
    set({ mayNotAsk: ['claude'] });
    assert.deepEqual(retired.sort(), ['claude', 'pi', 'pi']);
  });

  it('hides a harness nobody may ask, also for a helper asked before', async () => {
    const door = await doorOf(await startChat());
    const { helper } = await askCodex(door);
    runOf(helper)!.answer('ok');
    await idle(helper);
    set({ mayNotBeAsked: ['codex'] });
    assert.doesNotMatch((await callTool(door, 'list_agents')).text, /codex/i);
    refused(await callTool(door, 'ask_agent', { agent: 'codex', task: 'x' }), /can't be asked/);
    refused(await callTool(door, 'ask_agent', { helper, task: 'x' }), /can't be asked/);
  });

  it('starts a helper on the model chosen for helpers, while the harness has it', async () => {
    const models = ['usual', 'small'].map((id) => ({ id, label: id }));
    ws.store.mergeCapabilities('codex', {
      ...ws.store.getCapabilities('codex'),
      updatedAt: new Date().toISOString(),
      models,
      defaultModel: 'usual',
    });
    const door = await doorOf(await startChat());
    const modelOf = (id: string) => ws.store.getSession(id)!.model;
    set({ models: { codex: 'small' } });
    assert.match((await callTool(door, 'list_agents')).text, /small \(.*used when you name none/);
    assert.equal(modelOf((await askCodex(door)).helper), 'small');
    assert.equal(modelOf((await askCodex(door, { model: 'usual' })).helper), 'usual');
    set({ models: { codex: 'gone' } });
    assert.equal(modelOf((await askCodex(door)).helper), 'usual');
  });

  it('starts a helper in the permission mode the owner chose for it, which the boss cannot change', async () => {
    const modes = (...options: object[]) => {
      ws.store.mergeCapabilities('codex', {
        ...ws.store.getCapabilities('codex'),
        updatedAt: new Date().toISOString(),
        models: [
          { id: 'big', label: 'big', permissionModes: { policy: { auto: true } } },
          { id: 'small', label: 'small', permissionModes: { policy: { auto: 'Not on small' } } },
        ],
        defaultModel: 'big',
        permissionModeGroups: [
          { id: 'policy', defaultValue: 'ask', options: [{ id: 'ask', label: 'Ask' }, ...options] },
          {
            id: 'box',
            label: 'Sandbox',
            defaultValue: 'open',
            options: [
              { id: 'open', label: 'Open' },
              { id: 'closed', label: 'Closed' },
            ],
          },
        ],
      } as Parameters<typeof ws.store.mergeCapabilities>[1]);
    };
    const never = { id: 'never', label: 'Never' };
    const auto = { id: 'auto', label: 'Auto', dependsOnModel: true, unavailable: true };
    modes(never, auto);
    const door = await doorOf(await startChat());
    const modesOf = (id: string) => ws.store.getSession(id)!.permissionModes;
    const start = async (more = {}) => {
      const { helper } = await askCodex(door, more);
      const got = modesOf(helper);
      runOf(helper)!.answer('ok');
      await idle(helper);
      return { helper, got };
    };
    set({ permissionModes: { codex: { policy: 'never' }, pi: { policy: 'ask' } } });
    const first = await start({ permissionModes: { policy: 'ask' }, permissionMode: 'ask' });
    assert.deepEqual(first.got, { policy: 'never', box: 'open' });

    // A helper asked again keeps what its own chat has.
    set({ permissionModes: { codex: { box: 'closed' } } });
    await callTool(door, 'ask_agent', { helper: first.helper, task: 'more' });
    await waitFor(() => Boolean(runOf(first.helper)), 'the helper to go on');
    assert.deepEqual(modesOf(first.helper), { policy: 'never', box: 'open' });
    runOf(first.helper)!.answer('ok');
    await idle(first.helper);
    assert.deepEqual((await start()).got, { policy: 'ask', box: 'closed' });

    // Auto depends on the model: one without it gets the default.
    set({ permissionModes: { codex: { policy: 'auto' } } });
    assert.equal((await start()).got!.policy, 'auto');
    assert.equal((await start({ model: 'small' })).got!.policy, 'ask');

    // One that can't be had is never swapped for another, which could be looser.
    const before = ws.store.listSessions(project.id).length;
    set({ permissionModes: { codex: { policy: 'never' } } });
    modes({ ...never, unavailable: true, unavailableReason: 'It cannot start here' });
    const ask = () => callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
    refused(await ask(), /"Never", can't be had \(It cannot start here\)\. Only the owner/);
    modes();
    refused(await ask(), /"never", can't be had\. Only the owner/);
    assert.equal(ws.store.listSessions(project.id).length, before);
    set({ permissionModes: {} });
    assert.equal((await start()).got!.policy, 'ask');
  });

  describe('with the permissions of the main chat', () => {
    /** The harnesses with their real modes and what they allow. `sandbox`: whether Codex's own can start. */
    const realModes = (sandbox = true) => {
      const groups = {
        claude: CLAUDE_PERMISSION_MODE_GROUPS,
        codex: buildCodexPermissionModeGroups(sandbox),
        pi: buildPiPermissionModeGroups(true),
      };
      const freedom = { claude: CLAUDE_FREEDOM, codex: CODEX_FREEDOM, pi: piFreedom(ws.dataDir) };
      for (const id of ['claude', 'codex', 'pi'] as const) {
        ws.store.mergeCapabilities(id, {
          ...ws.store.getCapabilities(id),
          updatedAt: new Date().toISOString(),
          permissionModeGroups: groups[id],
        });
        sm.connectors[id]!.freedom = freedom[id];
      }
    };
    const claude = (permissionMode: string) => ({ permissionMode });
    const pi = (piPermissions: string) => ({ piPermissions });
    const codex = (codexAskPolicy: string, codexSandboxMode: string) => ({
      codexAskPolicy,
      codexSandboxMode,
    });
    const modesOf = (id: string) => ws.store.getSession(id)!.permissionModes;
    /** What a new helper on `to` gets from a chat on `from` with these modes. */
    const given = async (from: HarnessId, modes: Record<string, string>, to: HarnessId) => {
      // Codex takes new modes only with its next reply, so it starts with them.
      const boss = await startChat(from, project.id, from === 'codex' ? modes : undefined);
      const door = await doorOf(boss);
      // Chosen while it works: what counts is the mode at the moment it asks.
      await sm.updateSession(boss.id, { permissionModes: modes });
      const answer = await callTool(door, 'ask_agent', { agent: to, task: 'x' });
      assert.equal(answer.isError, false, answer.text);
      const got = modesOf(helperName(answer));
      await sm.interruptSession(boss.id);
      await idle(boss.id);
      return got;
    };

    it('gives the same modes on the same harness, and never more freedom on another', async () => {
      realModes();
      set({ likeMainChat: ['claude', 'codex', 'pi'], permissionModes: { pi: pi('allow') } });
      const cases: Array<[HarnessId, Record<string, string>, HarnessId, Record<string, string>]> = [
        ['pi', pi('allow'), 'pi', pi('allow')],
        ['pi', pi('rules'), 'pi', pi('rules')],
        ['claude', claude('dontAsk'), 'claude', claude('dontAsk')],
        ['codex', codex('never', 'read-only'), 'codex', codex('never', 'read-only')],
        ['claude', claude('bypassPermissions'), 'pi', pi('allow')],
        ['claude', claude('bypassPermissions'), 'codex', codex('never', 'danger-full-access')],
        ['pi', pi('allow'), 'claude', claude('bypassPermissions')],
        ['codex', codex('never', 'danger-full-access'), 'claude', claude('bypassPermissions')],
        ['claude', claude('default'), 'codex', codex('untrusted', 'workspace-write')],
        ['claude', claude('acceptEdits'), 'codex', codex('untrusted', 'workspace-write')],
        ['claude', claude('acceptEdits'), 'pi', pi('rules')],
        ['claude', claude('plan'), 'codex', codex('untrusted', 'read-only')],
        ['claude', claude('plan'), 'pi', pi('rules')],
        ['codex', codex('never', 'workspace-write'), 'pi', pi('rules')],
        ['codex', codex('on-request', 'workspace-write'), 'claude', claude('acceptEdits')],
        ['codex', codex('on-request', 'danger-full-access'), 'claude', claude('acceptEdits')],
        ['codex', codex('untrusted', 'workspace-write'), 'claude', claude('default')],
        ['codex', codex('never', 'read-only'), 'claude', claude('plan')],
        ['pi', pi('rules'), 'claude', claude('default')],
      ];
      for (const [from, modes, to, wanted] of cases)
        assert.deepEqual(
          await given(from, modes, to),
          wanted,
          `${from} ${JSON.stringify(modes)} asks ${to}`,
        );
    });

    it('asks first where Codex has no sandbox, and refuses rather than give more', async () => {
      realModes(false);
      set({ likeMainChat: ['codex'] });
      for (const mode of ['plan', 'default', 'acceptEdits'])
        assert.deepEqual(
          await given('claude', claude(mode), 'codex'),
          codex('untrusted', 'danger-full-access'),
          mode,
        );
      // A Codex that no longer has the mode that asks: its default would be freer than the main chat.
      const [policy, box] = buildCodexPermissionModeGroups(false);
      ws.store.mergeCapabilities('codex', {
        ...ws.store.getCapabilities('codex'),
        updatedAt: new Date().toISOString(),
        permissionModeGroups: [
          { ...policy, options: policy.options.filter((o) => o.id !== 'untrusted') },
          box,
        ],
      });
      const door = await doorOf(await startChat());
      const chats = ws.store.listSessions(project.id).length;
      refused(
        await callTool(door, 'ask_agent', { agent: 'codex', task: 'x' }),
        /allows no more than yours\. Only the owner/,
      );
      assert.equal(ws.store.listSessions(project.id).length, chats);
    });

    it('gives no more than the running reply may do, when a freer mode waits for the next one', async () => {
      realModes();
      set({ likeMainChat: ['claude', 'codex', 'pi'] });
      const strict = codex('untrusted', 'read-only');
      const all = codex('never', 'danger-full-access');
      const usual = codex('on-request', 'workspace-write');
      const noQuestions = codex('never', 'workspace-write');

      const change = async (from: Record<string, string>, to: Record<string, string>) => {
        const chat = await startChat('codex', project.id, from);
        const door = await doorOf(chat);
        await sm.updateSession(chat.id, { permissionModes: to });
        const got = async (agent: string) => {
          const answer = await callTool(door, 'ask_agent', { agent, task: 'x' });
          assert.equal(answer.isError, false, answer.text);
          const helper = helperName(answer);
          const modes = modesOf(helper);
          await sm.interruptSession(helper);
          await idle(helper);
          return modes;
        };
        return { chat, got };
      };
      const first = await change(strict, all);
      assert.deepEqual(await first.got('claude'), claude('plan'));
      assert.deepEqual(await first.got('pi'), pi('rules'));
      assert.deepEqual(await first.got('codex'), strict);
      // With the next reply it has them, and so have its helpers.
      runOf(first.chat.id)!.answer('ok');
      await idle(first.chat.id);
      await sm.sendTurn(first.chat.id, { text: 'go on' });
      await waitFor(() => Boolean(runOf(first.chat.id)), 'the boss to run again');
      const again = await callTool(await doorOf(first.chat), 'ask_agent', {
        agent: 'claude',
        task: 'x',
      });
      assert.deepEqual(modesOf(helperName(again)), claude('bypassPermissions'));
      await sm.interruptSession(first.chat.id);
      await idle(first.chat.id);
      // Both change the project's files: what the reply runs with counts.
      const second = await change(usual, noQuestions);
      assert.deepEqual(await second.got('codex'), usual);
      await sm.interruptSession(second.chat.id);
      await idle(second.chat.id);
      // A stricter choice of the owner holds for new helpers at once.
      const third = await change(all, strict);
      assert.deepEqual(await third.got('claude'), claude('plan'));
      assert.deepEqual(await third.got('codex'), strict);
    });

    it("starts no helper that Pi's rules file would let do everything for a main chat that asks", async () => {
      realModes();
      const dir = path.join(ws.dataDir, 'pi-of-this-test');
      sm.connectors.pi!.freedom = piFreedom(dir);
      const rules = (text: string) => {
        fs.mkdirSync(path.dirname(piRulesFilePath(dir)), { recursive: true });
        fs.writeFileSync(piRulesFilePath(dir), text);
      };
      set({ likeMainChat: ['claude', 'pi'] });
      const boss = await startChat();
      const door = await doorOf(boss);
      const ask = (name: string) => callTool(door, 'ask_agent', { agent: 'pi', task: 'x', name });
      await sm.updateSession(boss.id, { permissionModes: claude('plan') });
      for (const [nth, text] of ['{"defaultMode":"allow"}', '{"tools":{}}'].entries()) {
        rules(text);
        const chats = ws.store.listSessions(project.id).length;
        refused(await ask(`a${nth}`), /Pi's rules file.*defaultMode.*Only the owner/);
        assert.equal(ws.store.listSessions(project.id).length, chats);
      }
      // A main chat that may do everything, and rules that ask, as before.
      await sm.updateSession(boss.id, { permissionModes: claude('bypassPermissions') });
      assert.equal((await ask('b')).isError, false);
      await sm.updateSession(boss.id, { permissionModes: claude('plan') });
      rules('{"defaultMode":"ask"}');
      assert.equal((await ask('c')).isError, false);
      // Nor does such a file make a Pi chat that follows the rules one that may hand on everything.
      rules('{"defaultMode":"allow"}');
      assert.deepEqual(await given('pi', pi('rules'), 'claude'), claude('default'));
    });

    it('an added harness, which does not say what its modes allow, starts as a new chat and counts as one that asks', async () => {
      realModes();
      set({ likeMainChat: ['claude', 'codex', 'pi'] });
      sm.connectors.codex!.freedom = undefined;
      const usual = codex('on-request', 'workspace-write');
      assert.deepEqual(await given('claude', claude('bypassPermissions'), 'codex'), usual);
      const all = codex('never', 'danger-full-access');
      assert.deepEqual(await given('codex', all, 'claude'), claude('default'));
      assert.deepEqual(await given('codex', all, 'codex'), all);
    });

    it('follows it again with the next task, unless the owner chose others in the helper chat', async () => {
      realModes();
      set({ likeMainChat: ['pi'] });
      const boss = await startChat();
      const door = await doorOf(boss);
      const main = (mode: string) => sm.updateSession(boss.id, { permissionModes: claude(mode) });
      await main('bypassPermissions');
      const helper = helperName(await callTool(door, 'ask_agent', { agent: 'pi', task: 'x' }));
      const next = async () => {
        await waitFor(() => Boolean(runOf(helper)), 'the helper to run');
        runOf(helper)!.answer('ok');
        await idle(helper);
        await callTool(door, 'check_helper', { helper });
        assert.equal((await callTool(door, 'ask_agent', { helper, task: 'y' })).isError, false);
        return modesOf(helper);
      };
      assert.deepEqual(modesOf(helper), pi('allow'));
      await main('default');
      assert.deepEqual(modesOf(helper), pi('allow'), 'not in the middle of its reply');
      assert.deepEqual(await next(), pi('rules'));
      await sm.updateSession(helper, { permissionModes: pi('allow') });
      assert.deepEqual(await next(), pi('allow'), "the owner's own choice stays");
      set({ likeMainChat: [] });
      await main('bypassPermissions');
      assert.deepEqual(await next(), pi('allow'));
    });
  });

  it('counts helpers against the numbers set', async () => {
    set({ perChat: 1, perProject: 2 });
    const door = await doorOf(await startChat());
    const ask = (d: AgentDoorPass) => callTool(d, 'ask_agent', { agent: 'codex', task: 'x' });
    assert.equal((await ask(door)).isError, false);
    refused(await ask(door), /^1 helper already works for you/);
    assert.equal((await ask(await doorOf(await startChat('pi')))).isError, false);
    refused(await ask(await doorOf(await startChat('pi'))), /^2 helpers already work in this/);
  });

  it('refuses values that make no sense, and keeps the rest of a damaged file', () => {
    for (const asking of [
      { perChat: 0 },
      { perProject: 1.5 },
      { perChat: 999 },
      { mayNotAsk: ['nobody'] },
      { models: { codex: 5 } },
      { other: true },
    ])
      assert.throws(() => ws.store.updateSettings({ harnesses: { asking } } as never));
    const usual = DEFAULT_SETTINGS.harnesses.asking;
    assert.deepEqual(ws.store.getSettings().harnesses.asking, usual);
    assert.deepEqual(mergeAsking({ perChat: 'x', perProject: 3 } as never, usual), {
      ...usual,
      perProject: 3,
    });
    assert.deepEqual(mergeAsking(undefined, usual), usual);
  });
});

/** A helper whose reply ended while its background subagent works. */
async function background(agent: 'claude' | 'pi') {
  const boss = await startChat('codex');
  const door = await doorOf(boss);
  const { helper } = await askCodex(door, { agent });
  const r = runOf(helper)!;
  const child = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
  r.ctx.onEvent({ type: 'agent_activity', active: true, agent: child });
  r.answer('Started');
  await idle(helper);
  assert.match((await callTool(door, 'check_helper', { helper })).text, /still working/);
  return { boss, door, helper, r, child };
}

// GPT's check of agents asking agents (docs/WORK/REVIEW-AGENTS-ASKING.md, 2026-12-24), findings 1, 2, 5 and 6, and the
// cases beside them.
describe('what a helper still does after its reply, and an ask still on its way', () => {
  for (const agent of ['claude', 'pi'] as const) {
    for (const limit of ['perChat', 'perProject']) {
      it(agent + ' background counts for ' + limit, async () => {
        ws.store.updateSettings({ harnesses: { asking: { [limit]: 1 } } });
        const { door } = await background(agent);
        const caller = limit === 'perChat' ? door : await doorOf(await startChat());
        const answer = await callTool(caller, 'ask_agent', { agent: 'codex', task: 'next' });
        assert.equal(answer.isError, true, answer.text);
      });
    }
    it(agent + ' cannot be asked again while still working', async () => {
      const { door, helper } = await background(agent);
      const answer = await callTool(door, 'ask_agent', { helper, task: 'next' });
      assert.equal(answer.isError, true, answer.text);
    });
  }
  for (const action of ['boss', 'helper', 'delete boss']) {
    it('no return after stop or delete: ' + action, async () => {
      const { boss, helper, r, child } = await background('claude');
      if (action === 'delete boss') await sm.deleteSession(boss.id);
      else await sm.interruptSession(action === 'boss' ? boss.id : helper);
      r.ctx.onEvent({ type: 'agent_activity', active: false, agent: child });
      r.ctx.onEvent({ type: 'turn_resumed' });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const resumed = sm.activeTurns.has(helper);
      r.ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'late' });
      assert.equal(resumed, false);
    });
  }
  for (const action of ['delete both', 'finish', 'stop', 'turn off asking', 'turn off receiving']) {
    it('folder check pending: ' + action, async () => {
      sm.connectors.codex!.deleteSession = async () => {};
      const boss = await startChat();
      const door = await doorOf(boss);
      const real = ws.store.assertValidProjectPath.bind(ws.store);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let checking = false;
      ws.store.assertValidProjectPath = async (p) => {
        checking = true;
        await held;
        return real(p);
      };
      const asking = callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
      await waitFor(() => checking, 'folder check');
      if (action === 'delete both') await sm.deleteSession(boss.id, { helpers: true });
      if (action === 'finish') runOf(boss.id)!.answer('done');
      if (action === 'stop') await sm.interruptSession(boss.id);
      if (action.startsWith('turn off')) {
        const before = ws.store.getSettings().harnesses.asking;
        ws.store.updateSettings({
          harnesses: {
            asking: action.endsWith('asking')
              ? { mayNotAsk: ['claude'] }
              : { mayNotBeAsked: ['codex'] },
          },
        });
        sm.helperChats.settingsChanged(before);
      } else await idle(boss.id);
      release();
      const answer = await asking;
      await new Promise((resolve) => setTimeout(resolve, 100));
      const helpers = ws.store.listSessions(project.id).filter((s) => s.helperOf);
      if (action === 'finish')
        assert.match(
          (await callTool(door, 'check_helper', { helper: helperName(answer) })).text,
          /still working/,
        );
      else assert.equal(helpers.length, 0, answer.text);
    });
  }
  it('the reply keeps the answering model', async () => {
    const models = ['first', 'second'].map((id) => ({ id, label: id }));
    ws.store.mergeCapabilities('codex', {
      ...ws.store.getCapabilities('codex'),
      models,
      defaultModel: 'first',
      updatedAt: new Date().toISOString(),
    });
    const door = await doorOf(await startChat());
    const { helper } = await askCodex(door, { model: 'first' });
    runOf(helper)!.answer('done');
    await idle(helper);
    await sm.updateSession(helper, { model: 'second' });
    assert.match((await callTool(door, 'check_helper', { helper })).text, /agent: codex, first/);
  });
  it('the helper export distinguishes who wrote each task', async () => {
    const boss = await startChat();
    const { helper } = await askCodex(await doorOf(boss), { task: 'agent task' });
    runOf(helper)!.answer('yes');
    await idle(helper);
    await sm.sendTurn(helper, { text: 'owner words' });
    await waitFor(() => Boolean(runOf(helper)), 'owner message');
    runOf(helper)!.answer('ok');
    await idle(helper);
    const { markdown } = await sm.exportSessionMarkdown(helper);
    assert.match(markdown, /Turn 2 — User\s+owner words/);
    assert.doesNotMatch(markdown, /Turn 1 — User\s+agent task/);
  });

  it('counts and holds in the moment between its last agent and its return', async () => {
    ws.store.updateSettings({ harnesses: { asking: { perChat: 1 } } });
    const { boss, door, helper, r, child } = await background('claude');
    r.ctx.onEvent({ type: 'agent_activity', active: false, agent: child });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match((await callTool(door, 'check_helper', { helper })).text, /still working/);
    refused(await callTool(door, 'ask_agent', { agent: 'codex', task: 'x' }), /already works/);
    await sm.interruptSession(boss.id);
    r.ctx.onEvent({ type: 'turn_resumed' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(sm.activeTurns.has(helper), false);
    assert.match((await callTool(door, 'check_helper', { helper })).text, /stopped by the owner/);
  });

  it('does not come back for a boss stopped before the harness said it goes on', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
    const r = runOf(helper)!;
    r.answer('Started');
    await idle(helper);
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    r.ctx.onEvent({ type: 'turn_resumed' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(sm.activeTurns.has(helper), false);
  });

  it('ends the program of a stopped helper, so nothing in it goes on', async () => {
    for (const agent of ['claude', 'pi'] as const) {
      const closed: string[] = [];
      const connector = sm.connectors[agent]!;
      const { helper } = await background(agent);
      connector.listRunningProcesses = () =>
        [helper, 'other'].map((id) => ({ processId: `p-${id}`, activeSessionIds: [id] })) as never;
      connector.closeProcess = async (id) => void closed.push(id);
      await sm.interruptSession(helper);
      assert.deepEqual(closed, [`p-${helper}`]);
      const turn = ws.store.getSessionTurns(helper)[0];
      assert.deepEqual([turn.status, turn.agents ?? []], ['interrupted', []]);
    }
    // Pi lets its agents go on after Stop on a reply that still runs: the program of a helper ends then too.
    const closed: string[] = [];
    const { helper } = await askCodex(await doorOf(await startChat()), { agent: 'pi' });
    const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
    runOf(helper)!.ctx.onEvent({ type: 'agent_activity', active: true, agent });
    sm.connectors.pi!.listRunningProcesses = () =>
      [{ processId: 'p', activeSessionIds: [helper] }] as never;
    sm.connectors.pi!.closeProcess = async (id) => void closed.push(id);
    await sm.interruptSession(helper);
    assert.deepEqual(closed, ['p']);
  });

  it("leaves the owner's own message in a helper chat alone, and still frees the place", async () => {
    const { boss, door, helper, child } = await background('claude');
    await sm.sendTurn(helper, { text: 'owner here' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner turn');
    await sm.interruptSession(boss.id);
    assert.equal(runOf(helper) !== undefined, true);
    // The harness reports the end of an earlier reply's agent to the reply that runs now.
    runOf(helper)!.ctx.onEvent({ type: 'agent_activity', active: false, agent: child });
    assert.equal(sm.background.get(running[1].ctx.turnId), undefined);
    void door;
  });

  it("stops the background agents of the owner's own chat too, and ends them with the chat", async () => {
    for (const how of ['stop', 'delete']) {
      const own = await startChat('claude');
      const r = runOf(own.id)!;
      const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
      r.ctx.onEvent({ type: 'agent_activity', active: true, agent });
      r.answer('Started');
      await idle(own.id);
      assert.equal(sm.hasActiveWorkInProject(project.id), true);
      const closed: string[] = [];
      sm.connectors.claude!.listRunningProcesses = () =>
        (closed.length ? [] : [{ processId: 'p', activeSessionIds: [own.id] }]) as never;
      sm.connectors.claude!.closeProcess = async (id) => void closed.push(id);
      await (how === 'stop' ? sm.interruptSession(own.id) : sm.deleteSession(own.id));
      assert.deepEqual([closed, sm.background.has(r.ctx.turnId)], [['p'], false], how);
    }
  });

  it('holds back a further task for an earlier helper just the same', async () => {
    const boss = await startChat();
    const door = await doorOf(boss);
    const { helper } = await askCodex(door);
    runOf(helper)!.answer('one');
    await idle(helper);
    const real = ws.store.assertValidProjectPath.bind(ws.store);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let checking = false;
    ws.store.assertValidProjectPath = async (p) => {
      checking = true;
      await held;
      return real(p);
    };
    const asking = callTool(door, 'ask_agent', { helper, task: 'two' });
    await waitFor(() => checking, 'the folder check');
    await sm.interruptSession(boss.id);
    release();
    refused(await asking, /stopped you/);
    assert.equal(ws.store.getSessionTurns(helper).length, 1);
  });
});

// GPT's re-check (docs/WORK/REVIEW-AGENTS-ASKING-RECHECK.md, 2026-12-24), findings 1 to 4 and 6, and what is like them.
describe('a helper at the edges: while it is saved, beside the owner, after a restart or a crash', () => {
  for (const agent of ['claude', 'pi'] as const) {
    it(agent + ' Stop during final save closes the background program', async () => {
      const boss = await startChat('codex');
      const { helper } = await askCodex(await doorOf(boss), { agent });
      const r = runOf(helper)!;
      const closed: string[] = [];
      sm.connectors[agent]!.listRunningProcesses = () =>
        [{ processId: 'p', activeSessionIds: [helper] }] as never;
      sm.connectors[agent]!.closeProcess = async (id) => {
        closed.push(id);
      };
      const finish = sm.changes.finishTurn.bind(sm.changes);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let saving = false;
      sm.changes.finishTurn = async (id) => {
        if (id === r.ctx.turnId) {
          saving = true;
          await gate;
        }
        return finish(id);
      };
      for (const id of ['one', 'two'])
        r.ctx.onEvent({
          type: 'agent_activity',
          active: true,
          agent: { id, name: id, startedAt: new Date().toISOString() },
        });
      r.answer('Started');
      await waitFor(() => saving, 'saving');
      try {
        await sm.interruptSession(boss.id);
      } finally {
        release();
      }
      await idle(helper);
      assert.deepEqual(closed, ['p']);
    });
    it(agent + ' restart during background work reports cut off', async () => {
      const { boss, helper } = await background(agent);
      const after = createTestSessionManager({ ...ws, store: new SinkStore(ws.config) });
      const door = await after.helperChats.door.issue(boss.id, 0);
      try {
        const result = await callTool(door, 'check_helper', { helper });
        assert.match(result.text, /cut off, because Sink restarted/);
      } finally {
        door.revoke();
        await after.helperChats.door.close();
      }
    });
    it(agent + ' Stop on the boss ends the old task while the owner writes', async () => {
      const { boss, helper, r } = await background(agent);
      void r.ctx.requestApproval({
        id: 'bg-approval',
        kind: 'command',
        title: 'child',
        options: [],
      });
      await waitFor(() => sm.listPendingApprovals().length === 1, 'child approval');
      await sm.sendTurn(helper, { text: 'owner' });
      await waitFor(() => Boolean(runOf(helper)), 'owner reply');
      await sm.interruptSession(boss.id);
      await idle(boss.id);
      assert.ok(runOf(helper));
      assert.deepEqual(
        [sm.background.has(r.ctx.turnId), sm.listPendingApprovals().length],
        [false, 0],
      );
    });
  }
  for (const agent of ['claude', 'pi'] as const) {
    it(agent + ' list shows working until the child finishes', async () => {
      const { helper } = await background(agent);
      const { helpersRowLabel } = await import('../../web/src/lib/helper-rows.js');
      assert.match(helpersRowLabel([ws.store.getSession(helper)!]), /1 working/);
    });
  }
  it('Pi process exit after Stop clears its child on the live screen', async () => {
    const { helper } = await askCodex(await doorOf(await startChat()), { agent: 'pi' });
    const r = runOf(helper)!;
    const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
    let shown = -1;
    const broadcast = sm.broadcast.bind(sm);
    sm.broadcast = (event) => {
      if (
        (event.type === 'turn_updated' || event.type === 'turn_completed') &&
        event.sessionId === helper
      )
        shown = event.turn.agents?.length ?? 0;
      broadcast(event);
    };
    r.ctx.onEvent({ type: 'agent_activity', active: true, agent });
    sm.connectors.pi!.listRunningProcesses = () =>
      [{ processId: 'p', activeSessionIds: [helper] }] as never;
    sm.connectors.pi!.interruptTurn = async () => {
      r.ctx.onEvent({ type: 'completed', status: 'interrupted' });
      r.end();
    };
    sm.connectors.pi!.closeProcess = async () => {
      // The program reports its exit separately below.
    };
    await sm.interruptSession(helper);
    await idle(helper);
    r.ctx.onEvent({ type: 'agent_activity', active: false, agent });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(shown, 0);
  });
  it('Pi immediate process exit after Stop clears its child on the live screen', async () => {
    const { helper } = await askCodex(await doorOf(await startChat()), { agent: 'pi' });
    const r = runOf(helper)!;
    const agent = { id: 'bg', name: 'bg', startedAt: new Date().toISOString() };
    let shown = -1;
    const broadcast = sm.broadcast.bind(sm);
    sm.broadcast = (event) => {
      if (
        (event.type === 'turn_updated' || event.type === 'turn_completed') &&
        event.sessionId === helper
      )
        shown = event.turn.agents?.length ?? 0;
      broadcast(event);
    };
    r.ctx.onEvent({ type: 'agent_activity', active: true, agent });
    sm.connectors.pi!.listRunningProcesses = () =>
      [{ processId: 'p', activeSessionIds: [helper] }] as never;
    sm.connectors.pi!.interruptTurn = async () => {
      r.ctx.onEvent({ type: 'completed', status: 'interrupted' });
      r.end();
    };
    sm.connectors.pi!.closeProcess = async () => {
      r.ctx.onEvent({ type: 'agent_activity', active: false, agent });
    };
    await sm.interruptSession(helper);
    await idle(helper);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(shown, 0);
  });

  /** The programs of this harness: each serves the given chat, and closing one is noted. */
  const programs = (agent: HarnessId, chat: string) => {
    const closed: string[] = [];
    const connector = sm.connectors[agent]!;
    connector.listRunningProcesses = () =>
      (closed.length ? [] : [{ processId: 'p', activeSessionIds: [chat] }]) as never;
    connector.closeProcess = async (id) => void closed.push(id);
    return closed;
  };
  const bg = (id = 'bg') => ({ id, name: id, startedAt: new Date().toISOString() });
  const turnOf = (chat: string, id: string) =>
    ws.store.getSessionTurns(chat).find((t) => t.id === id)!;
  const working = (chat: string) => ws.store.getSession(chat)!.signs.agentsWorking;

  it("stops only the subagents beside the owner's own reply, where the harness can", async () => {
    const { boss, helper } = await background('claude');
    const closed = programs('claude', helper);
    const asked: unknown[] = [];
    sm.connectors.claude!.stopSubagents = async (chat, ids) => {
      asked.push([chat, ids]);
      return true;
    };
    await sm.sendTurn(helper, { text: 'owner' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner reply');
    await sm.interruptSession(boss.id);
    assert.deepEqual([asked, closed], [[[helper, ['bg']]], []]);
    runOf(helper)!.answer('for the owner');
    await idle(helper);
    assert.deepEqual(closed, []);
  });

  it("else its program ends right after the owner's reply, before the next message", async () => {
    const { boss, helper, r } = await background('pi');
    const closed = programs('pi', helper);
    await sm.sendTurn(helper, { text: 'owner' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner reply');
    await sm.sendTurn(helper, { text: 'next', mode: 'queue' });
    await sm.interruptSession(boss.id);
    assert.deepEqual(closed, []);
    // What is being stopped asks the owner nothing more.
    const late = await r.ctx.requestApproval({ kind: 'command', title: 'child', options: [] });
    assert.equal(late.cancelled, true);
    assert.equal(sm.listPendingApprovals().length, 0);
    const before = running.length;
    let closedFirst = false;
    sm.connectors.pi!.closeProcess = async (id) => {
      closedFirst = running.length === before;
      closed.push(id);
    };
    runOf(helper)!.answer('for the owner');
    await waitFor(() => running.length > before, 'the queued message');
    assert.deepEqual([closed, closedFirst], [['p'], true]);
    assert.equal(turnOf(helper, r.ctx.turnId).status, 'interrupted');
  });

  it("waits with that for subagents of the owner's own reply too", async () => {
    const { boss, helper } = await background('pi');
    const closed = programs('pi', helper);
    await sm.sendTurn(helper, { text: 'owner' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner reply');
    const own = runOf(helper)!;
    own.ctx.onEvent({ type: 'agent_activity', active: true, agent: bg('own') });
    await sm.interruptSession(boss.id);
    own.answer('for the owner');
    await idle(helper);
    assert.deepEqual([closed, working(helper)], [[], true]);
    // The owner's Stop ends that, and all of it.
    await sm.interruptSession(helper);
    assert.deepEqual([closed, working(helper)], [['p'], false]);
  });

  it('ends all of it with one Stop in the helper chat', async () => {
    const { helper, r } = await background('pi');
    const closed = programs('pi', helper);
    await sm.sendTurn(helper, { text: 'owner' });
    await waitFor(() => Boolean(runOf(helper)), 'the owner reply');
    await sm.interruptSession(helper);
    await idle(helper);
    assert.deepEqual([closed, sm.background.has(r.ctx.turnId)], [['p'], false]);
  });

  it('calls no reply done whose program ended under its subagents', async () => {
    for (const agent of ['claude', 'pi'] as const) {
      const { door, helper, r } = await background(agent);
      const child = bg();
      r.ctx.onEvent({ type: 'agent_activity', active: false, programEnded: true, agent: child });
      await waitFor(() => !sm.background.has(r.ctx.turnId), 'the end');
      const { text } = await callTool(door, 'check_helper', { helper });
      assert.match(text, /state: failed\. .+ ended while its subagents were still working/);
      assert.match(text, /Started/);
      assert.equal(working(helper), false);
      r.ctx.onEvent({ type: 'turn_resumed' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(sm.activeTurns.has(helper), false);
    }
  });

  it("cuts off the owner's own reply the same way, and keeps what it said", async () => {
    const own = await startChat('claude');
    const r = runOf(own.id)!;
    r.ctx.onEvent({ type: 'agent_activity', active: true, agent: bg() });
    r.answer('Started');
    await idle(own.id);
    assert.equal(working(own.id), true);
    const after = new SinkStore(ws.config);
    const [turn] = after.getSessionTurns(own.id);
    assert.deepEqual(
      [turn.status, turn.interruptedByServerRestart, turn.answerText, turn.waitsForAgents],
      ['interrupted', true, 'Started', undefined],
    );
    assert.equal(after.getSession(own.id)!.signs.agentsWorking, false);
  });

  it('is done once it returned, or did not, and a restart then changes nothing', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const soon = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    for (const returns of [true, false]) {
      const boss = await sm.createSessionAndSend({
        projectId: project.id,
        harnessId: 'pi',
        text: 'own',
      });
      const chat = boss.session.id;
      while (!runOf(chat)) await soon();
      const r = runOf(chat)!;
      r.ctx.onEvent({ type: 'agent_activity', active: true, agent: bg() });
      r.answer('Started');
      while (sm.activeTurns.has(chat)) await soon();
      r.ctx.onEvent({ type: 'agent_activity', active: false, agent: bg() });
      await soon();
      assert.equal(ws.store.getSessionTurns(chat)[0].waitsForAgents, true);
      if (returns) {
        r.ctx.onEvent({ type: 'turn_resumed' });
        await soon();
        r.ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'All' });
        while (sm.activeTurns.has(chat)) await soon();
      } else t.mock.timers.tick(5_000);
      await soon();
      assert.equal(working(chat), false);
      assert.equal(new SinkStore(ws.config).getSessionTurns(chat)[0].status, 'completed');
    }
  });

  it('Stop all running work stops it too', async () => {
    const { helper, r } = await background('claude');
    await sm.stopAllRunningWork();
    assert.equal(turnOf(helper, r.ctx.turnId).status, 'interrupted');
    assert.equal(sm.background.has(r.ctx.turnId), false);
  });

  it('never saves a chat without its first message', async () => {
    const door = await doorOf(await startChat());
    const save = ws.store.upsertSession.bind(ws.store);
    const empty: string[] = [];
    ws.store.upsertSession = (session) => {
      const saved = save(session);
      const after = new SinkStore(ws.config);
      for (const s of after.listSessions(project.id))
        if (!after.getSessionTurns(s.id).length) empty.push(s.id);
      return saved;
    };
    const { helper } = await askCodex(door);
    await sm.createSessionAndSend({ projectId: project.id, harnessId: 'pi', text: 'own' });
    assert.deepEqual(empty, []);
    assert.ok(ws.store.getSession(helper)!.helperOf);
  });
});

// GPT's third check (docs/WORK/REVIEW-AGENTS-ASKING-CHECK-3.md, 2026-12-24), findings 1 and 2, and what is like them.
describe('what is known only late, or was saved only by half', () => {
  it('phone retry has a listed chat after a crash between writes', async () => {
    const id = 'phone-' + 'd'.repeat(32);
    const req = {
      projectId: project.id,
      harnessId: 'pi' as const,
      phoneMessageId: id,
      text: 'hello',
    };
    const save = ws.store.saveLiveTurn.bind(ws.store);
    ws.store.saveLiveTurn = (turn) => {
      save(turn);
      throw Error('power loss');
    };
    ws.store.discardUnsentSession = () => {}; // No cleanup runs on a kill.
    await assert.rejects(sm.createSessionAndSend(req), /power loss/);
    const store = new SinkStore(ws.config);
    const next = createTestSessionManager({ ...ws, store }, { pi: heldConnector('pi') });
    try {
      await next.refreshHarnessStatuses(false);
      const retry = await next.createSessionAndSend(req);
      assert.equal(retry.turn.id, id);
      assert.equal(store.getSession(id)?.id, id);
    } finally {
      await next.stopAllRunningWork();
      await next.helperChats.door.close();
    }
  });
  it('Pi first reports a child just after the reply', async () => {
    const boss = await startChat('codex');
    const door = await doorOf(boss);
    const { helper } = await askCodex(door, { agent: 'pi' });
    const r = runOf(helper)!;
    r.answer('Started');
    await idle(helper);
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    await waitFor(() => sm.background.has(r.ctx.turnId), 'child');
    assert.match((await callTool(door, 'check_helper', { helper })).text, /still working/);
    const store = new SinkStore(ws.config);
    assert.equal(store.getSessionTurns(helper)[0].status, 'interrupted');
  });
  it('Stop while saving sees the first Pi child reported during that save', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    const r = runOf(helper)!;
    const closed: string[] = [];
    sm.connectors.pi!.listRunningProcesses = () =>
      [{ processId: 'p', activeSessionIds: [helper] }] as never;
    sm.connectors.pi!.closeProcess = async (id) => {
      closed.push(id);
    };
    const finish = sm.changes.finishTurn.bind(sm.changes);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let saving = false;
    sm.changes.finishTurn = async (id) => {
      if (id === r.ctx.turnId) {
        saving = true;
        await gate;
      }
      return finish(id);
    };
    r.answer('Started');
    await waitFor(() => saving, 'save');
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    try {
      await sm.interruptSession(boss.id);
    } finally {
      release();
    }
    await idle(helper);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual([closed, sm.background.has(r.ctx.turnId)], [['p'], false]);
  });

  const late = (id = 'late') => ({ id, name: id, startedAt: new Date().toISOString() });
  /** The programs of this harness serve the given chat; closing one is noted. */
  const programs = (agent: HarnessId, chat: string) => {
    const closed: string[] = [];
    const connector = sm.connectors[agent]!;
    connector.listRunningProcesses = () => [{ processId: 'p', activeSessionIds: [chat] }] as never;
    connector.closeProcess = async (id) => void closed.push(id);
    return closed;
  };
  /** Holds the save at the end of this reply. */
  const holdSave = (turnId: string) => {
    const finish = sm.changes.finishTurn.bind(sm.changes);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const at = { saving: false, release };
    sm.changes.finishTurn = async (id) => {
      if (id === turnId) {
        at.saving = true;
        await gate;
      }
      return finish(id);
    };
    return at;
  };
  const savedStatus = (chat: string) => new SinkStore(ws.config).getSessionTurns(chat)[0].status;

  it('Stop while saving ends the program also before it told of any subagent', async () => {
    for (const agent of ['claude', 'pi'] as const) {
      const boss = await startChat('codex');
      const door = await doorOf(boss);
      const { helper } = await askCodex(door, { agent });
      const r = runOf(helper)!;
      const closed = programs(agent, helper);
      const save = holdSave(r.ctx.turnId);
      r.answer('Started');
      await waitFor(() => save.saving, 'the save');
      await sm.interruptSession(boss.id);
      assert.deepEqual(closed, ['p']);
      r.ctx.onEvent({ type: 'agent_activity', active: true, agent: late() });
      r.ctx.onEvent({ type: 'turn_resumed' });
      save.release();
      await idle(helper);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(sm.background.has(r.ctx.turnId), false);
      assert.equal(sm.activeTurns.has(helper), false);
      assert.equal(ws.store.getSession(helper)!.signs.agentsWorking, false);
    }
  });

  it('saves that a reply waits as soon as a subagent is known, also during the save', async () => {
    const own = await startChat('pi');
    const r = runOf(own.id)!;
    const save = holdSave(r.ctx.turnId);
    r.answer('Started');
    await waitFor(() => save.saving, 'the save');
    r.ctx.onEvent({ type: 'agent_activity', active: true, agent: late() });
    // Sink is killed here.
    assert.equal(savedStatus(own.id), 'interrupted');
    save.release();
    await idle(own.id);
    assert.equal(savedStatus(own.id), 'interrupted');
  });

  it('ends a subagent first heard of after the chat that asked was stopped', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    const closed = programs('pi', helper);
    const r = runOf(helper)!;
    r.answer('Started');
    await idle(helper);
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    r.ctx.onEvent({ type: 'agent_activity', active: true, agent: late() });
    await waitFor(() => closed.length > 0, 'the program to end');
    assert.equal(sm.background.has(r.ctx.turnId), false);
    assert.equal(ws.store.getSession(helper)!.signs.agentsWorking, false);
  });

  it('Stop on a running helper of Pi ends its program with no subagent known', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    const closed = programs('pi', helper);
    await sm.interruptSession(boss.id);
    await idle(helper);
    assert.deepEqual(closed, ['p']);
  });

  it("leaves the owner's own reply alone when Stop comes while it is saved", async () => {
    const own = await startChat('pi');
    const r = runOf(own.id)!;
    const closed = programs('pi', own.id);
    const save = holdSave(r.ctx.turnId);
    r.answer('Done');
    await waitFor(() => save.saving, 'the save');
    await assert.rejects(sm.interruptSession(own.id, r.ctx.turnId), /already ended/);
    save.release();
    await idle(own.id);
    assert.deepEqual([closed, savedStatus(own.id)], [[], 'completed']);
  });

  it('starts a phone message once after a cut-off start, and never one its chat already answered', async () => {
    const id = 'phone-' + 'e'.repeat(32);
    const req = { projectId: project.id, harnessId: 'pi' as const, phoneMessageId: id, text: 'hi' };
    const save = ws.store.saveSessionEdit.bind(ws.store);
    const takeBack = ws.store.takeBackTurn.bind(ws.store);
    const discard = ws.store.discardUnsentSession.bind(ws.store);
    ws.store.saveSessionEdit = () => {
      throw Error('power loss');
    };
    ws.store.takeBackTurn = () => {};
    ws.store.discardUnsentSession = () => {};
    await assert.rejects(sm.createSessionAndSend(req), /power loss/);
    ws.store.saveSessionEdit = save;
    ws.store.takeBackTurn = takeBack;
    ws.store.discardUnsentSession = discard;
    assert.equal(ws.store.getSessionTurns(id).length, 1);

    // Other words under the same id are not this message.
    await assert.rejects(sm.createSessionAndSend({ ...req, text: 'other' }), /no longer confirm/);
    assert.equal(ws.store.getSessionTurns(id)[0].userMessage.text, 'hi');

    const { session } = await sm.createSessionAndSend(req);
    assert.equal(ws.store.getSession(session.id)?.id, id);
    await waitFor(() => Boolean(runOf(id)), 'the message to be sent');
    await sm.createSessionAndSend(req);
    assert.equal(running.length, 1);
    assert.equal(ws.store.getSessionTurns(id).length, 1);
    runOf(id)!.answer('Hello');
    await idle(id);

    // Its chat is gone from the list, its conversation is still on the disk.
    const list = ws.store as unknown as { sessions: Map<string, Session> };
    list.sessions.delete(id);
    await assert.rejects(sm.createSessionAndSend(req), /no longer confirm/);
    assert.equal(running.length, 1);
    assert.equal(ws.store.getSessionTurns(id)[0].answerText, 'Hello');
  });
});
