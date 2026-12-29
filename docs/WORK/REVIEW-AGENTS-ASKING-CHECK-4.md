# Agents asking agents — fourth check of #337

## Summary

On 2026-12-24 I compared merge `20c9214` with `b9b69a8`. All seven examples from the third check pass. The fixes help, but I could still run the same phone message twice, get “done” for work already continuing, and get past Stop in a later reply. The duplicate send happened in the browser too. Most faults are older. The new ones concern recovery of attachments and Open chat.

**M5 can't start yet because work can run twice, continue after Stop or be reported as finished too early.**

## The four findings from check 3

1. **First phone message — partly fixed.** Retry after a crash between writes now creates a listed chat. Two simultaneous retries with the original attachment started one reply with the right file. An answered conversation left on disk is protected. Actually deleting the chat removes that protection. A different attachment can also replace the first one.
2. **Late subagents, Stop and restart — partly fixed.** A first report during the save now counts immediately. Stop closed the helper program even before that report. A first report after the save made a fresh Sink show the reply as cut off. The gaps below occur across replies or when the harness starts again. I found no case of closing another chat's program or losing the owner's separate reply, conversation or queued message in the tested handovers.
3. **Missing Open chat — partly fixed.** The added-agent connector sets `toolTitle: true` in `server/src/connectors/acp.ts:149–161`. The connector test checks the emitted step. Delegate passed with that field. A colon still changes the outcome.
4. **Open chat on another tool — partly fixed.** All three unrelated names from check 3 were rejected. Similar server names and an added tool with the same input still got a button.

**The shared cause remains.** I found just one place setting `waitsForAgents`, at `server/src/sessions/background.ts:27–30`, plus the restart cleanup at `server/src/store.ts:727–738`. The mark follows the list it is given. That list can omit a resumed reply already announced or a child still working. Stop infers permission to return from the original asking reply. Notifications infer completion from one answer. A missing chat or matching words stand in for the history of a send. The screen still infers the tool from spellings, titles and input. For running asks without a returned name it also matches the reply, task and agent, refusing ties (`web/src/lib/helper-links.ts:96–126`). The locations and effects follow.

## Fix before M5

### 1. High · Older · Retry send brings back a deleted chat and runs the task again

Uncommon. The phone must miss the first confirmation and the chat must be deleted before Retry send. I let the first reply finish, deleted the chat, checked it was gone and tapped Retry send. Chrome showed the same chat ID with a different start time. The server test counted two starts. This matters even if only one answer is visible afterward.

`server/src/store.ts:1451–1463` removes both records. `server/src/sessions/send.ts:175–177,204–215` treats no records as a new send. The deleted-chat test in #337 only removed the list entry. The phone keeps the pending request at `web/src/components/PhoneShell.tsx:270–319`. Later messages require their chat. Deletion with helpers also uses the same session deletion path.

Keep the accepted first phone message ID when deleting its chat, without keeping the contents. Check it before starting a missing chat and return the existing cannot-confirm answer. Save that fact with deletion so a restart cannot reopen the gap.

### 2. High · Older · Check can give the boss a preliminary answer as final

Rare. The harness must go on while Sink is still saving, before a child was known. I held the save, sent the restart report followed by a child report, and had Check wait. It got “done” and “Started” even though the helper went on to say “final words”. A fresh Sink reading during the hold also said completed.

`server/src/sessions/turns.ts:89–104,147–153,313–348` queues the restart and everything after it. It frees the chat and wakes Check before applying the restart. `server/src/sessions/helper-chats.ts:489–506,529–535` sees a gap. Ask uses that same wait. Both Pi and Claude Code can announce a restart (`connectors/pi/rpc-events.ts:29–38` and `connectors/claude/turn-state.ts:341–352` under `server/src`).

Record the pending restart immediately in BackgroundWork and save the mark. Keep later events in order. Hand directly to the resumed reply before telling waiters the chat is free. Clear the pending restart on Stop or Delete.

### 3. High · Older · One returning child can hide another

Possible with parallel subagents. I did not measure how often real harnesses use this order. Two children started. One ended, the reply resumed, then ended before the other child reported anything more. In both stand-ins Sink lost track of the second, Check stopped saying working and restart showed completed. Reversing just the first child's end and the resume passed. The later child event rebuilt the list.

`server/src/sessions/turns.ts:188–209,241–254` calls `background.forget` on resume. `server/src/sessions/background.ts:33–55` removes both the short wait and all live children. Without another event, the next save has no reason to mark the reply. Stop also looks in this list.

On resume cancel only the short wait. Keep the remaining children registered until they end or are stopped. Let the usual mark follow the new running and ended states.

### 4. High · Older · Stop in a later boss reply misses a late helper

Rare. The first boss reply ended, the next started, then the helper saved its answer. I stopped the boss and sent the first child report for that helper. Sink kept the child working and requested no program close. Stopping the original boss reply instead passed on this merge.

`server/src/sessions/helper-chats.ts:158–181,476–479` finds only current work. A saved helper with no known child drops out. Later both `sessions/turn-events.ts:552–555` and `sessions/turns.ts:188–191` under `server/src` ask whether the **original** boss reply was interrupted. It finished normally. Deleting the boss is different because the chat is gone.

Remember which helper requests a boss Stop covers, including already saved ones still able to return. Check that fact for both late activity and a restart. End the matching helper work through the existing owner-safe stop path. Leave later requests alone.

### 5. Medium · Older · Finished can arrive while a known child works

Likely in this situation with finish notices enabled. They are off by default. After the boss ended I let a helper answer with a registered child. The desktop notification said Finished while Sink still counted the child. This happens even with the waiting mark correct.

`server/src/sessions/turns.ts:338–366` uses the answer status alone for an eligible chat. The phone's local notice and push use the same test at `web/src/state/store.tsx:800–823` and `server/src/phone-push.ts:164–177`. Those two paths were checked in code. The desktop test captures the actual server notice.

Use the same finished decision as Check for notices. Send one when work really ends, including expiry of the short wait in `server/src/sessions/background.ts:37–44,101–105`. Keep the first answer visible.

### 6. High · New · A retry can replace or discard the saved first message

Very unlikely from the normal phone, which reuses its saved request. This needs a cut-off start and a mismatched retry. With no words and file A, a retry under the same ID with file B replaced A in the message. With a missing attachment the retry left zero saved messages. This proves loss of the server copy. It does not show the phone lost its draft or that the original file itself was erased.

`server/src/sessions/send.ts:175–190,204–231` compares words and signs of activity, then discards the original before checking the folder and attachments. A listed chat also returns its first reply after checking project and harness only. Later sends at lines 366–370 use IDs to prevent repeats but do not discard the original.

Compare the saved first message ID, words and ordered attachment IDs. Validate before replacing anything. Keep the saved copy until the matching chat is safely listed. Refuse mismatches without touching it.

### 7. Medium · Mixed · Open chat disappears on a genuine added-agent step

Uncommon and dependent on the agent's wording. A genuine ask titled `ask_agent:` with matching input and returned helper ID opened before #337 and now has no button. `Delegate:` fails on both. The chat is still in the list.

`web/src/lib/helper-links.ts:49–55,72–87` rejects a title with punctuation before using the returned answer. Ask and Check share this test on desktop and phone. For a known display title, allow a trailing label colon and use the matching input and returned Sink answer before rejecting it as a different tool. Keep exact checks on actual tool names.

## Can wait

### 8. Medium · Mixed · Open chat on an unrelated tool

Uncommon. A second server needs a similar name or another tool needs a matching helper field. No message was sent. The two Codex-style names below and Assign ticket linked on both commits. Assign alone began linking in #337.

`web/src/lib/helper-links.ts:49–55,72–87,99–105` accepts combinations of prefixes, dashes and separators. Codex supplies the actual server and tool at `server/src/connectors/codex-mapper.ts:421–432`. Sink registers `sink_agents` at `server/src/connectors/ask-others.ts:7–16`. A slash after `mcp__sink_agents` or `sink-agents` names a different Codex server. One existing screen test explicitly accepts a dashed Claude-style spelling. The tests below use the slash form.

Match the exact server for each supplied name format. For a completed added-agent step with only a title, check the returned Sink answer when output is available. A ticket confirmation is no such answer. Keep the live shortcut for a matching running ask.

## Existing features, tests and local models

The confirmed new losses are the previous saved copy in finding 6 and the shortcut in finding 7. Finding 8 also gained a false match. I found no other loss or local-model-specific change to discovery, thinking, limits, compaction, tools, subagents, streaming, switching or use without cloud sign-in. These general faults can affect local models too.

I found no undisclosed test removal or weakening. The screen examples now supply a full name or the title flag as described. The real Claude Code test waits for the command to begin before the first answer ends and also checks the program stayed the same.

## Unproven and checks run

- The timing tests prove Sink's response to the supplied events. I did not reproduce those exact orders with real programs, see a real command run past Stop, or observe a real added agent choose the example titles. A fresh store read the saved data for restart tests. These were simulated interruptions. I found no separate case of a permanent false waiting mark. The short wait after the last child is intentional.
- I ran all seven previous examples separately with the requested Delegate field. All passed. I ran the 15 failing cases below against both versions. Eleven failed on both. The two attachment cases, `ask_agent:` and Assign passed on the earlier version. Its attachment tests only check preservation, not successful delivery.
- The regular tests covered Stop and Delete while starting, running, saving, saved, waiting and about to return, including owner approvals, queued sends, another chat, program exit and the restart mark. I also reversed the child and resume order and tried simultaneous matching attachment-only retries.
- Chrome on fresh fake servers passed Background Stop 15/15, Helper chats 14/14, Open chat and settings 12/12 and Phone work loss. I used Chrome phone emulation because the requested WebKit build was absent. For finding 1 I repeated the first-message lost-response case in `web/test/phone-work-loss-browser.mjs:181–203`, waited for completion, deleted that session through the desktop request, checked it was absent in bootstrap, then tapped Retry send. No real device or push delivery check.
- The repository's stand-in model tests passed with Claude Code 2.1.358, Codex 0.180.0, Pi 1.11.0 and dsh 0.3.0-rc.4. No owner accounts, model servers or Docker were used.
- Node 26.15.0. Install, build, typecheck, lint and format check passed. The lockfile matched. The first formatting run included temporary browser scripts and test settings. I repeated it on a clean export. The first unit run had one connection reset in the existing oversized-request test at `server/test/agent-door.test.ts:112`. The full rerun passed 1,508, skipped 83 and failed zero. I found no reproducible product fault from that reset.

## Complete failing tests

Use a disposable copy with dependencies installed and shared built. Run from the repository root.

```sh
node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/fourth.ts web/src/fourth.ts
```

### server/test/fourth.ts

In file order the failures were two starts instead of one, completed instead of interrupted, B's ID instead of A's, a Finished notice instead of none, “done” with “Started” instead of the final words, no close and work still present, zero saved messages instead of one, then twice no background work, no working answer and completed on restart.

```ts
// Any agent asks any agent, part 1 (docs/WORK/ASK-ANY-AGENT-PLAN.md): the door, the three tools and helper chats, with
// fake harnesses that call the tools over MCP as real ones do.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  type AskingSettings,
  DEFAULT_SETTINGS,
  type HarnessId,
  type Project,
  type Session,
} from '@sink/shared';
import type { AgentDoorPass } from '../src/agent-door.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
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

async function startChat(harnessId: HarnessId = 'claude', projectId = project.id) {
  const { session } = await sm.createSessionAndSend({ projectId, harnessId, text: 'be the boss' });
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

beforeEach(async () => {
  ws = createTestWorkspace();
  running = [];
  project = await ws.store.createNewProject('demo');
  sm = createTestSessionManager(ws, {
    claude: heldConnector('claude'),
    codex: heldConnector('codex'),
    pi: heldConnector('pi'),
  });
  await sm.refreshHarnessStatuses(false);
});

afterEach(async () => {
  for (const door of doors.splice(0)) door.revoke();
  await sm.stopAllRunningWork();
  await waitFor(() => sm.activeTurns.size === 0, 'everything to stop');
  await sm.helperChats.door.close();
  ws.cleanup();
});

it('retry after actual Delete never runs twice', async () => {
  const id = 'phone2-' + Date.now().toString(16).padStart(12, '0') + 'b'.repeat(20);
  const req = {
    projectId: project.id,
    harnessId: 'pi' as const,
    phoneMessageId: id,
    text: 'do once',
  };
  await sm.createSessionAndSend(req);
  await waitFor(() => !!runOf(id), 'first');
  runOf(id)!.answer('done');
  await idle(id);
  await sm.deleteSession(id);
  assert.ok(!ws.store.getSession(id));
  await sm.createSessionAndSend(req).catch((e) => assert.match(e.message, /confirm|deleted/));
  if (ws.store.getSession(id)) await waitFor(() => running.length === 2, 'second');
  assert.equal(running.length, 1);
});

it('work already resumed during save is unfinished on restart', async () => {
  const boss = await startChat('codex');
  const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
  const r = runOf(helper)!;
  const finish = sm.changes.finishTurn.bind(sm.changes);
  let release!: () => void,
    saving = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  sm.changes.finishTurn = async (id) => {
    if (id === r.ctx.turnId) {
      saving = true;
      await gate;
    }
    return finish(id);
  };
  r.answer('Started');
  await waitFor(() => saving, 'save');
  r.ctx.onEvent({ type: 'turn_resumed' });
  r.ctx.onEvent({
    type: 'agent_activity',
    active: true,
    agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
  });
  try {
    assert.equal(new SinkStore(ws.config).getSessionTurns(helper)[0].status, 'interrupted');
  } finally {
    release();
    await waitFor(() => sm.activeTurns.get(helper)?.completed === false, 'resume');
    r.answer('done');
    await idle(helper);
  }
});

it('crash retry cannot replace the attachment', async () => {
  const id = 'phone-' + 'a'.repeat(32);
  const file = (name: string) =>
    ws.store.saveAttachmentFile({
      buffer: Buffer.from(name),
      originalName: name,
      mimeType: 'text/plain',
    });
  const a = file('a.txt'),
    b = file('b.txt');
  const req = {
    projectId: project.id,
    harnessId: 'pi' as const,
    phoneMessageId: id,
    text: '',
    attachments: [a],
  };
  const save = ws.store.upsertSession.bind(ws.store);
  const discard = ws.store.discardUnsentSession.bind(ws.store);
  ws.store.upsertSession = () => {
    throw Error('power loss');
  };
  ws.store.discardUnsentSession = () => {};
  await assert.rejects(sm.createSessionAndSend(req), /power loss/);
  ws.store.upsertSession = save;
  ws.store.discardUnsentSession = discard;
  assert.equal(ws.store.getSessionTurns(id)[0].userMessage.attachments[0].id, a.id);
  await sm
    .createSessionAndSend({ ...req, attachments: [b] })
    .catch((e) => assert.match(e.message, /confirm/));
  assert.equal(ws.store.getSessionTurns(id)[0].userMessage.attachments[0].id, a.id);
});
it('no Finished notice while waiting for a helper child', async () => {
  ws.store.updateSettings({ notifications: { agentFinished: true } });
  const boss = await startChat('codex');
  const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
  runOf(boss.id)!.answer('bye');
  await idle(boss.id);
  const r = runOf(helper)!;
  r.ctx.onEvent({
    type: 'agent_activity',
    active: true,
    agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
  });
  r.answer('started');
  await idle(helper);
  assert.ok(sm.background.has(r.ctx.turnId));
  assert.equal(
    ws.events.some(
      (e) => e.type === 'notification' && e.sessionId === helper && e.kind === 'agent_finished',
    ),
    false,
  );
});
it('Check waits for a resume already reported during save', async () => {
  const boss = await startChat('codex');
  const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
  const r = runOf(helper)!;
  const finish = sm.changes.finishTurn.bind(sm.changes);
  let release!: () => void,
    saving = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  sm.changes.finishTurn = async (id) => {
    if (id === r.ctx.turnId) {
      saving = true;
      await gate;
    }
    return finish(id);
  };
  r.answer('Started');
  await waitFor(() => saving, 'save');
  r.ctx.onEvent({ type: 'turn_resumed' });
  r.ctx.onEvent({
    type: 'agent_activity',
    active: true,
    agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
  });
  const checking = callTool(await doorOf(boss, 2000), 'check_helper', { helper });
  await waitFor(() => (sm.helperChats as any).waiters.has(helper), 'check');
  release();
  await waitFor(() => sm.activeTurns.get(helper)?.completed === false, 'resume');
  r.ctx.onEvent({
    type: 'agent_activity',
    active: false,
    agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
  });
  r.answer('final words');
  await idle(helper);
  assert.match((await checking).text, /final words/);
});

it('Stop in the next boss reply still covers the first late child', async () => {
  const boss = await startChat('codex');
  const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
  const r = runOf(helper)!;
  runOf(boss.id)!.answer('I will check later');
  await idle(boss.id);
  await sm.sendTurn(boss.id, { text: 'check progress', mode: 'send' });
  await waitFor(() => !!runOf(boss.id), 'next boss reply');
  r.answer('Started');
  await idle(helper);
  const closed: string[] = [];
  sm.connectors.pi!.listRunningProcesses = () =>
    [{ processId: 'p', activeSessionIds: [helper] }] as never;
  sm.connectors.pi!.closeProcess = async (id) => {
    closed.push(id);
  };
  await sm.interruptSession(boss.id);
  await idle(boss.id);
  r.ctx.onEvent({
    type: 'agent_activity',
    active: true,
    agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([[...closed], sm.background.has(r.ctx.turnId)], [['p'], false]);
});

it('discard only after validating a crash retry', async () => {
  const id = 'phone-' + 'c'.repeat(32);
  const req = { projectId: project.id, harnessId: 'pi' as const, phoneMessageId: id, text: 'keep' };
  const save = ws.store.upsertSession.bind(ws.store);
  const discard = ws.store.discardUnsentSession.bind(ws.store);
  ws.store.upsertSession = () => {
    throw Error('power loss');
  };
  ws.store.discardUnsentSession = () => {};
  await assert.rejects(sm.createSessionAndSend(req), /power loss/);
  ws.store.upsertSession = save;
  ws.store.discardUnsentSession = discard;
  assert.equal(ws.store.getSessionTurns(id).length, 1);
  await sm
    .createSessionAndSend({ ...req, attachments: [{ id: 'missing' } as any] })
    .catch(() => {});
  assert.equal(ws.store.getSessionTurns(id).length, 1);
});

for (const agent of ['pi', 'claude'] as const) {
  it(agent + ' still waits for the second child after the first returns', async () => {
    const boss = await startChat('codex');
    const door = await doorOf(boss);
    const { helper } = await askCodex(door, { agent });
    const r = runOf(helper)!;
    const child = (id: string, active: boolean) =>
      r.ctx.onEvent({
        type: 'agent_activity',
        active,
        agent: { id, name: id, startedAt: new Date().toISOString() },
      });
    child('one', true);
    child('two', true);
    r.answer('Started both');
    await idle(helper);
    assert.ok(sm.background.has(r.ctx.turnId));
    child('one', false);
    r.ctx.onEvent({ type: 'turn_resumed' });
    await waitFor(() => !!runOf(helper), 'resume');
    r.answer('First result');
    await idle(helper);
    const check = await callTool(door, 'check_helper', { helper });
    assert.deepEqual(
      [
        sm.background.has(r.ctx.turnId),
        /still working/.test(check.text),
        new SinkStore(ws.config).getSessionTurns(helper)[0].status,
      ],
      [true, true, 'interrupted'],
    );
  });
}
```

### web/src/fourth.ts

Both other servers returned old instead of undefined. Delegate: and ask_agent: returned undefined instead of old. Assign ticket and Assign returned old instead of undefined.

```ts
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { helperOfStep } from './lib/helper-links.ts';
const helper = {
  id: 'old',
  harnessId: 'codex',
  projectId: 'p',
  helperOf: { sessionId: 'boss', askedInTurnId: 't', turnId: 'h', task: 'review' },
};
const step = {
  id: 's',
  kind: 'mcp',
  status: 'completed',
  input: { helper: 'old' },
  turnId: 't',
  sessionId: 'boss',
};
for (const toolName of ['sink-agents/check_helper', 'mcp__sink_agents/check_helper']) {
  it('different server ' + toolName, () => {
    assert.equal(helperOfStep({ ...step, toolName } as any, [helper])?.id, undefined);
  });
}
it('added agent gives a genuine ask a title with punctuation', () => {
  const ask = {
    ...step,
    kind: 'tool',
    toolTitle: true,
    toolName: 'Delegate:',
    verb: 'Delegate:',
    input: { agent: 'codex', task: 'review' },
    output: 'helper: old\nagent: codex',
  };
  assert.equal(helperOfStep(ask as any, [helper])?.id, 'old');
});
it('another added tool with a helper field', () => {
  const other = {
    ...step,
    kind: 'tool',
    toolTitle: true,
    toolName: 'Assign ticket',
    output: 'ticket updated',
  };
  assert.equal(helperOfStep(other as any, [helper])?.id, undefined);
});
it('a genuine ask titled ask_agent: still opens', () => {
  const ask = {
    ...step,
    kind: 'tool',
    toolTitle: true,
    toolName: 'ask_agent:',
    verb: 'ask_agent:',
    input: { agent: 'codex', task: 'review' },
    output: 'helper: old\nagent: codex',
  };
  assert.equal(helperOfStep(ask as any, [helper])?.id, 'old');
});
it('Assign is another tool', () => {
  const other = {
    ...step,
    kind: 'tool',
    toolTitle: true,
    toolName: 'Assign',
    output: 'ticket updated',
  };
  assert.equal(helperOfStep(other as any, [helper])?.id, undefined);
});
```
