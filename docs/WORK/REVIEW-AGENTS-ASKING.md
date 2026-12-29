# Sink review before M5

## Summary

I checked `d0e62e5` on `agents-check` against `e62febc`. Ordinary asks, approvals and navigation worked in the main browser checks. The serious failures happened when a helper was starting or waiting for its own subagent. In one test Sink said the helper was still working, accepted another helper despite a limit of one, and in a separate test accepted a return to work after Stop.

**M5 can't start yet. Stop, deletion and the owner's limits need to hold throughout a helper's work.**

## Fix before M5

### 1. High · New since e62febc · A helper can come back after Stop and stop counting toward both limits

A Claude Code helper started a background subagent and ended its first reply. Sink still told the asking chat it was working. I stopped the asking chat, stopped the helper directly, or deleted the asking chat while keeping the helper. In each separate run Sink accepted the next “resume” event and showed the helper working again. The test uses the same event sequence as the existing helper test. It proves Sink accepts the return, not how often a real agent does it.

With either Claude Code or Pi in that gap, Sink also accepted another helper with the chat limit set to one, another chat's helper with the project limit set to one, and another task for the very same busy helper. A new task replaces the mark used to track the earlier one.

**Where** — `server/src/sessions/helper-chats.ts:150–153,368–379,416–449,467–469` calls the background reply working in one place but counts and stops only active replies. See also `queue.ts:12–22`, `session-ops.ts:170–174`, `turns.ts:178–191` and `send.ts:472–480` in that folder.

**Smallest fix** — Use the same test for unfinished work in counting, continuing and stopping. Count each helper reply once. Stop its background work too, keep Stop attached to that reply and ignore its late return. Leave a separate message started by the owner alone. Retest the short gap between the last background event and the return.

### 2. High · New since e62febc · An ask can outlive Delete or a switch change, and normal completion can look like Stop

I held the project folder check open while an ask was starting. Deleting the asking chat **and** its helpers left a new helper behind. Stop also left a new row and the first answer said “still working”. The later interrupt can stop that reply. I did not establish that a real command ran after Stop. Turning off either “can ask” or “can be asked” during the wait still let the task start.

The reverse happened when the asking chat finished normally during the wait. The helper was stopped and the next check said “stopped by the owner”. Nobody pressed Stop. The plan says an accepted helper continues in this case.

**Where** — `server/src/sessions/helper-chats.ts:317–365` checks before waiting, then treats a missing or different reply as Stop. `send.ts:169–186,310–319,388–394,459–502` checks the folder before saving the new or continued reply. `session-ops.ts:224–237` lists only helpers already saved. Settings saves, imports and resets call the same change handler in `server/src/routes/settings.ts:36,87,104`.

**Smallest fix** — Mark pending asks cancelled on Stop or deletion. Just after the folder check, before saving anything, check that mark, both switches and that the asking chat still exists. Do this for new and continued tasks. Keep an already accepted ask through an ordinary finish. Release the reserved place on every exit. The tests below exercise new tasks. I did not reproduce every order on continued tasks or via Import and Reset.

### 3. Medium · New since e62febc · Open chat can point to the wrong helper

When Codex already has “review” and a Pi request for “review” is starting in the same reply, the Pi step can open Codex until Pi's row arrives. The comparison also uses only the first 200 characters. Even an ordinary file read containing an earlier helper result can acquire that helper's button. The tests prove the wrong choice in the shared screen code. They do not show a message automatically sent to that chat.

**Where** — `web/src/lib/helper-links.ts:16–38`, used for every step at `web/src/components/WorkBlock.tsx:587–591,711`, on desktop and phone. The existing test covers two helpers already present.

**Smallest fix** — Only offer this button on an actual ask or check. Use its explicit helper or returned name. For a live task, exclude a different harness and withhold the button when the match is uncertain, including another pending request with the same text.

## Can wait

### 4. Medium · New since e62febc · A kept helper looks like a normal chat but cannot ask

After I deleted the asking chat and kept its finished helper, the owner's next message there had no tools to ask other agents. The list treats it as an ordinary chat. The server still treats it as a helper forever. This conflicts with “Off, they stay as normal chats” in PROJECTS-SESSIONS. The one-level rule still applies while the parent exists.

**Where** — `server/src/sessions/session-ops.ts:202–208,226–237`, `helper-chats.ts:182–184,199–203`, `turns.ts:117–119` and `web/src/lib/helper-rows.ts:13–21`. This also concerns helpers kept because their harness cannot delete them.

**Smallest fix** — On successful parent deletion clear the surviving chats' helper mark and use normal chat setup on the next owner message. Keep the author on past messages. Apply the same rule to old marks whose parent is gone.

### 5. Medium · New since e62febc · Sink calls the agent's task the user's own words

I exported a helper with one task from the asking agent and one later message from the owner. Both headings said “User”. Chat also draws both in the same sent-message style. “Asked by” identifies the chat, not which individual messages came from the owner. This matters when the owner joins in or the original chat is gone. I found no automatic send from the owner's draft.

**Where** — `shared/src/types.ts:715–716` and `server/src/sessions/send.ts:444` already record the author. `server/src/sessions/session-ops.ts:266–270` and `web/src/components/ChatPanel.tsx:312–327` ignore it. `Composer.tsx:485` includes both in the chat's earlier messages, as CHAT allows.

**Smallest fix** — Use that saved mark for a short “Agent task” label on the message and in the export, including after deletion. Keep owner messages unchanged.

### 6. Medium · New since e62febc · An old helper answer changes model when the owner switches

I asked on “first”, waited for the answer, then selected “second” in the helper. Checking the finished answer now named “second”. The answer text was still correct. This concerns the report to the asking agent, separate from the model on the subagent page.

**Where** — `server/src/sessions/helper-chats.ts:529–535` takes the current chat choice. The reply keeps its own model at `send.ts:455` and `turn-events.ts:591`. Both ask and check use the same report.

**Smallest fix** — Name the model recorded on that reply. If it is unknown, leave it out.

### 7. Low · New since e62febc · The Pi test can fail because of the folder name

The Mac suite reported that a helper had the asking extension. The folder name contains “sink-agents”, so the path of a different extension matches too. The actual pass flag was false. A separate test below reproduces the bad match with just the subagent bridge. The original test passed under a neutral folder name in Linux.

**Where** — `server/test/ask-others-connectors.test.ts:398–400`, with paths from `server/src/connectors/pi/install.ts:91–103`. I found no second use of this loose check in the connector tests.

**Smallest fix** — Use the exact extension filename check already just above at line 385. Keep both the pass and extension assertions.

## Previous features and local models

I found no other confirmed loss of an existing feature or of local model capability. The model label in finding 6 can misdescribe a local answer. It did not reroute the model. The Pi failure in finding 7 is in the test. The rename to “Subagent model” keeps the same saved field (`shared/src/settings.ts:41`). An explicit choice by the agent still wins. The move to two boxes includes the agreed network changes.

I compared the changed tests and the status notes. The permission tests moved to shared, the reply order and steering expectations changed with #155, the ACP start test now expects Sink's own tools, and the old role description was superseded by exact model selection. The firewall removals and replacements are recorded in SINK-STATUS. I found no confirmed undisclosed reduction. I did not verify every PR description online.

## Unproven

- The page test twice timed out looking for the model in Work just after Back. A diagnostic run saw the row disappear during scrolling. Waiting 1.2 seconds after returning, before finding Open, passed all 19 checks unchanged. I could not separate a screen timing fault from a test timing fault. No proof of a wrong subagent model.
- I did not establish what a real background process does in every Stop race, or that a task ran after the late cancellation in finding 2. The tests establish the server's decisions. No claim that every harness behaves alike.
- No separate adversarial assessment of the door, credentials, other chats or the two-box boundary. No slow or flood testing. Existing automated checks alone do not establish isolation.

## What I checked

- Reviewed the first-parent history of all 28 merges and the 188-file change set, concentrating on helper startup, saved replies, Stop, settings, deletion and the shared screen code. This was a targeted review, not a line-by-line verification of every change.
- #307, #309–311, #313 and #315 cover the two boxes, plans and model guidance. Both images built locally. Each box was healthy again after restarting Workspace and then Core separately. The web page returned 200 both times. The three one-time M4 procedures are gone from DEPLOY. The update guide says to wait for the image build and identifies both images for rollback. I did not repeat the VPS move, force a crash mid-ask or run the breakout script.
- #312, #314, #317, #323 and #326–327 cover the door, connectors and helper model defaults. Existing tests exercised simultaneous asks, approval waits, pass movement, limits, draft preservation, stopping, deletion and saved restart state. I added the cases below in memory. I did not test every permission mode with a real agent, every queue or steer order, or project deletion during startup.
- #308, #316, #318–322, #324–325 and #328–331 cover model choices, approvals, nightly testing, Preview, pastes and reply order. I checked the relevant automated results including model lists, effort, context and output limits, compaction, tools, subagents, streaming, switching, roles, Auto, provider names, Codex's user reviewer and long commands. No real accounts or real model servers. These results cannot establish quality on a real local model.
- #333–334 cover the subagent page, Back, model labels and icon. The helper browser checks passed 13 and 12, subagent folding 34, Preview close 10, pasted text 19, Auto 17, model fold-outs 30 and reply order 42. Page timing is described above. Chrome desktop and emulated phones only where the suites use them. No physical phone, Safari, complete device and theme grid, or exhaustive cross-device navigation. The icon was checked by the repository test.
- One attempted fake server could not bind port 3111. The browser test sent the fake login and bootstrap request to the existing local listener and failed parsing the reply before any chat checks. I did not identify or change that service. I discarded that run and checked the new server's own startup message before later runs. The fold suite needed the resolved Mac project path.
- Install, build, typecheck, lint and format check passed. The lockfile stayed clean. Mac Node 26.15.0 ran 1,443 passing, 83 skipped and the one Pi failure above. A fresh copy of the commit under Node 24 in Docker ran 1,450 passing, 79 skipped, zero failures. Skipped tests are not counted as passes.
- The repository's nightly runner passed against stand-in models in a disposable container with Claude Code 2.1.358, Codex 0.180.0, Pi 1.11.0 and dsh 0.3.0-rc.4. No real added ACP program or hosted nightly issue creation. I removed the two-box project and both audit image tags.

## Reproduction tests

These are the complete additional tests. I ran them from standard input with the repository's TypeScript loader. The filenames below are for repeating them on a test copy. The first file includes the unchanged setup from the first 115 lines of `server/test/helper-chats.test.ts`. All 20 additional cases failed on this checkout. The Pi case depends on the folder name.

### Findings 1, 2, 4, 5 and 6

Save as `server/test/agents-review.test.ts`. Run `node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/agents-review.test.ts`.

The first six cases get success instead of refusal. Three late returns show true instead of false. The kept helper gets undefined instead of a function. Delete, Stop and both switch changes leave one row instead of zero. Normal finish reports “stopped by the owner”. The model is “second” instead of “first” and the first export heading says “User”.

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
    await new Promise(resolve => setTimeout(resolve, 50));
    const resumed = sm.activeTurns.has(helper);
    r.ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'late' });
    assert.equal(resumed, false);
  });
}
it('a kept helper becomes a normal chat', async () => {
  const boss = await startChat();
  const { helper } = await askCodex(await doorOf(boss));
  runOf(helper)!.answer('done');
  await idle(helper);
  await sm.deleteSession(boss.id);
  await sm.sendTurn(helper, { text: 'owner' });
  await waitFor(() => Boolean(runOf(helper)), 'next message');
  assert.equal(typeof runOf(helper)!.ctx.openAgentDoor, 'function');
});
for (const action of ['delete both', 'finish', 'stop', 'turn off asking', 'turn off receiving']) {
  it('folder check pending: ' + action, async () => {
    sm.connectors.codex!.deleteSession = async () => {};
    const boss = await startChat();
    const door = await doorOf(boss);
    const real = ws.store.assertValidProjectPath.bind(ws.store);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let checking = false;
    ws.store.assertValidProjectPath = async p => {
      checking = true;
      await held;
      return real(p);
    };
    const asking = callTool(door, 'ask_agent', { agent: 'codex', task: 'x' });
    await waitFor(() => checking, 'folder check');
    if (action === 'delete both') await sm.deleteSessionWithHelpers(boss.id);
    if (action === 'finish') runOf(boss.id)!.answer('done');
    if (action === 'stop') await sm.interruptSession(boss.id);
    if (action.startsWith('turn off')) {
      const before = ws.store.getSettings().harnesses.asking;
      ws.store.updateSettings({ harnesses: { asking: action.endsWith('asking') ? { mayNotAsk: ['claude'] } : { mayNotBeAsked: ['codex'] } } });
      sm.helperChats.settingsChanged(before);
    } else await idle(boss.id);
    release();
    const answer = await asking;
    await new Promise(resolve => setTimeout(resolve, 100));
    const helpers = ws.store.listSessions(project.id).filter(s => s.helperOf);
    if (action === 'finish') assert.match((await callTool(door, 'check_helper', { helper: helperName(answer) })).text, /still working/);
    else assert.equal(helpers.length, 0, answer.text);
  });
}
it('the reply keeps the answering model', async () => {
  const models = ['first', 'second'].map(id => ({ id, label: id }));
  ws.store.mergeCapabilities('codex', {
    ...ws.store.getCapabilities('codex'), models, defaultModel: 'first',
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
```

### Finding 3

Save as `web/src/agents-review.test.ts`. Run `node --import tsx --test web/src/agents-review.test.ts`. Both cases return the old chat instead of null.

```ts
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { helperOfStep } from './lib/helper-links.ts';
const helper = { id: 'old', projectId: 'p',
  helperOf: { sessionId: 'boss', askedInTurnId: 't', turnId: 'a', task: 'review' } };
for (const step of [
  { kind: 'read', status: 'completed', output: 'helper: old\nagent: codex\nstate: done' },
  { kind: 'mcp', status: 'running', target: 'ask_agent', input: { agent: 'pi', task: 'review' } },
]) {
  it('no wrong link on ' + step.kind, () => {
    // The existing helper is Codex. The new Pi chat has not appeared yet.
    const chat = { ...helper, harnessId: 'codex' };
    assert.equal(helperOfStep({ ...step, turnId: 't', sessionId: 'boss' } as any, [chat]), null);
  });
}
```

### Finding 7

Save as `server/test/pi-path-review.test.ts` in a clone named `sink-agents-check`. Run `node --import tsx --test server/test/pi-path-review.test.ts`. The match is true instead of false. The full existing case is in `server/test/ask-others-connectors.test.ts:391–406` and runs with `npm test`.

```ts
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolveSinkPiExtensionPath } from '../src/connectors/pi/install.ts';

it('the Pi test must not count a different extension', () => {
  const args = ['-e', resolveSinkPiExtensionPath('sink-subagent-bridge')];
  assert.equal(args.some(a => a.includes('sink-agents')), false);
});
```
