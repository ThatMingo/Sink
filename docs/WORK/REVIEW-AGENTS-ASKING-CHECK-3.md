# Agents asking agents — third check of #336

## Summary

I checked merge `b9b69a8` against `0c901f4` on 2026-12-24. All 13 earlier cases passed, including the replacement check for empty chats. Two fixes held throughout my checks. Four held for the old examples but missed other cases.

I killed a test Sink between its two writes for a new phone chat. After restart, Retry send got a success answer for a chat that Sink could not open. I also found two ways a late first report of a Pi subagent can escape the fixes in the server tests. I did not see that timing with real Pi.

**M5 can't start yet because a phone message can disappear after Sink confirms it, and the server can miss a late subagent on Stop or restart.**

## The six fixes

1. **Partly fixed — Stop on the asking chat.** With two known subagents, Stop during the final save closed the program. With a separate owner reply it cancelled the helper's approval and kept the owner's. I stopped twice, checked another chat, let the reply finish and checked that the queued message went once. Pi closed at the handover. Deleting either chat and stopping in the helper also worked. The first report of a child can still arrive during the save and miss Stop. See 2 below.
2. **Partly fixed — unfinished work after restart.** Both harnesses kept the text and showed a cut-off reply for known children, including just after the last one ended during the agreed five-second wait. Once that wait expired or the resumed reply finished, the answer stayed complete. A program exit with a known child gave a failed reply. A child first reported after the reply ended missed the saved mark. See 2.
3. **Fixed — children left on screen.** Both immediate and delayed Pi exit tests sent an empty list to the screen. Desktop and phone Stop checks cleared Stop and the delayed answer stayed away. Those browser checks used the fake Claude Code return. The Pi checks inspected the updates sent to both screens.
4. **Fixed — working sign.** Known background work counted in helper and owner chats, cleared on Stop, completion or program exit, and stayed off after restart. I found no separate case where the sign stayed on forever. In finding 2 the work really was still registered.
5. **Partly fixed — Open chat.** Both earlier ticket examples now have no button. Normal asking, checking and navigation passed. Similar tool names still fool the check and an added agent can lose a genuine button. See 3 and 4.
6. **Partly fixed — first message.** No listed chat was empty in the saved copies I checked. An empty send was refused, an attachment-only phone message survived a retry and a failed start retained its message. The reverse gap now matters. A saved message can have no listed chat. See 1.

## New findings

### Fix before M5

#### 1. High · New since 0c901f4 · Retry send can confirm a missing phone chat

I stopped a fresh fake Sink immediately after it wrote the first phone message, before it wrote the session list. I restarted on the same data and repeated the same request. Sink answered 201 and called the reply running. Opening the returned chat gave 404. The phone takes this answer as confirmation, clears the sent draft and selects the missing chat. The message remains on disk but the owner cannot reach it in Sink. This is a narrow crash window. Losing the network answer after both writes worked correctly.

`server/src/sessions/send.ts:176–186,340–345,467–491` looks for an existing chat first, then accepts a saved message on its own. For a new phone chat both have the same ID. The second check returns before saving the chat or starting work. See also `server/src/data-files.ts:132–143`, `server/src/routes/sessions.ts:92–106` and `web/src/components/PhoneShell.tsx:287–310`. New desktop and helper chats use the same writes but have no matching phone retry ID. Later phone messages already have a chat.

**Smallest fix.** Confirm a retry only against a listed chat. When a new phone request finds only its own matching first message, finish the missing chat save and start that unsent message once. Check the saved message belongs to this request. Keep the existing protection against sending twice when the chat exists.

#### 2. High · Older · The first child can arrive too late for Stop and the restart mark

I tested two event orders with a Pi stand-in. In one, the reply said “Started”. While Sink checked changed files, Pi reported a child and I stopped the asking chat. Sink never asked the program to close and still counted the child after Stop. In the other, the first report came just after the save. Check said the helper was still working. A fresh Sink read the same answer as completed. Both tests failed on both commits. The earlier tests start the children before “Started” and pass now.

`server/src/sessions/turns.ts:88–98,142–145,245,294–303` queues later reports until the save ends. `server/src/sessions/queue.ts:14–26` sees an ended reply with no known child and refuses the stop for that reply. `server/src/sessions/helper-chats.ts:156–164` lets that refusal pass. Then `server/src/sessions/turn-events.ts:522–554` registers the child and changes the working sign without saving that the reply owes an answer. `server/src/store.ts:727–738` has no mark to recover. Ask and Check use the same result at `server/src/sessions/helper-chats.ts:487–508`. Pi can send activity to its last reply at `server/src/connectors/pi/subagents.ts:19–20,61–79`. Claude Code normally reopens the reply first.

**Smallest fix.** Record a Stop against the matching helper reply while it is being saved, even before a child is known. Apply it when queued activity arrives, ending that work and protecting any separate owner reply. When an ended reply first acquires background work, save the waiting mark immediately, before announcing that work. Keep the existing rules for clearing it.

#### 3. Medium · New since 0c901f4 · A one-word title can hide Open chat

An added agent can call the step “Delegate”. I gave that step the task, agent and a returned helper ID matching the chat. The earlier screen found it. The new one did not. The same rule can reject a check titled “Check”. The helper is still available from the session list, but the owner loses a shortcut that worked before.

`server/src/connectors/acp.ts:142–159` puts the agent's title in the tool name. `web/src/lib/helper-links.ts:66–79` treats one word as a definite tool name and returns before reading the answer. Both screens use it.

**Smallest fix.** Keep an added agent's display title separate from a known tool name. For a title alone use the existing input and helper checks, including the returned helper ID. Keep rejecting a different known tool.

### Can wait

#### 4. Medium · Older · Another tool can still get Open chat

A tool on a different server called `mcp__tickets__check_helper`, and tools called `pre_check_helper` and `check_helper2`, all linked to an existing helper when given its name. This is a wrong button. It sent no message. The same match covers both asking and checking.

`web/src/lib/helper-links.ts:49,66–70,88–98` accepts part of a name in any of three fields. Even a bare target can outweigh the full name, as in `server/src/connectors/codex-mapper.ts:421–432`. Desktop and phone share this check.

**Smallest fix.** Match the whole known tool name and Sink server where supplied. Give the full name priority over the display text and target.

## Existing features and local models

The confirmed losses since the earlier commit are phone recovery in finding 1 and the shortcut in finding 3. I found no loss specific to local models in discovery, thinking controls, context or output limits, compaction, tools, subagents, streaming, switching or use without cloud sign-in. The general findings can affect a local model too. I compared the changed tests. The background setup moved and its checks remain. I found no undisclosed removal or weakening.

## Unproven and tests run

- The two late-child tests prove the server's response to those events. I did not reproduce that first-report timing with a real Pi program or measure a real command continuing in that case. The title test uses the step an added agent can supply. I did not observe a real added agent choosing that title.
- I ran the earlier 13 examples separately, replacing the obsolete second folder wait with the check of saved sessions after each session write. Nine additional checks passed for attachments, refusal, failed start, repeated Stop, another chat, owner approval and queue, deleting either chat and the last child's wait. I reran all seven failing examples below on the earlier commit. The phone and Delegate tests passed there. The other five failed there too.
- I forcibly ended fresh fake Sink runs during a reply, while a child worked, during the resumed reply and after the final answer. The first three reopened interrupted and the last completed. All four working signs cleared. I used fresh reads of saved data for the exact five-second boundary and a forced process exit for the phone gap.
- Chrome passed Background Stop 15/15, Helper chats 14/14 and Open chat and settings 12/12. Phone work-loss checks also passed, including sending the first message and retrying after losing the response. I used Chrome phone emulation in place of WebKit. Screenshots were temporary. I did not repeat every ordering on every screen.
- The repository's real-program checks passed with Claude Code 2.1.358, Codex 0.180.0, Pi 1.11.0 and dsh 0.3.0-rc.4 using stand-in answers. They include stopping a Claude Code subagent alongside another reply. I checked the idle and update guards in code and the busy and idle tests. I did not install a live update during a real reply.
- Node 26.15.0 in a disposable copy passed npm install, build, typecheck, lint, format check and npm test. The suite passed 1,497 with 83 skipped and zero failures. The lockfile stayed unchanged. No Docker work.

## Complete failing tests

Use a disposable copy after installing the repository dependencies and building shared. Run both files from its root.

```sh
node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/third.ts web/src/third.ts
```

### server/test/third.ts

The retry returned the requested turn but the listed chat ID was undefined. Restart gave completed instead of interrupted. Stop gave an empty close list and true for remaining work instead of closing p and leaving no work.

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
it('phone retry has a listed chat after a crash between writes', async () => {
  const id = 'phone-' + 'd'.repeat(32);
  const req = {projectId:project.id,harnessId:'pi' as const,phoneMessageId:id,text:'hello'};
  const save = ws.store.saveLiveTurn.bind(ws.store);
  ws.store.saveLiveTurn = turn => { save(turn); throw Error('power loss'); };
  ws.store.discardUnsentSession = () => {}; // No cleanup runs on a kill.
  await assert.rejects(sm.createSessionAndSend(req), /power loss/);
  const store = new SinkStore(ws.config);
  const next = createTestSessionManager({...ws,store},{pi:heldConnector('pi')});
  try {
    await next.refreshHarnessStatuses(false);
    const retry = await next.createSessionAndSend(req);
    assert.equal(retry.turn.id,id);
    assert.equal(store.getSession(id)?.id,id);
  } finally { await next.stopAllRunningWork(); await next.helperChats.door.close(); }
});
it('Pi first reports a child just after the reply', async () => {
  const boss = await startChat('codex');
  const door = await doorOf(boss);
  const {helper} = await askCodex(door,{agent:'pi'});
  const r = runOf(helper)!;
  r.answer('Started');
  await idle(helper);
  r.ctx.onEvent({type:'agent_activity',active:true,
    agent:{id:'bg',name:'bg',startedAt:new Date().toISOString()}});
  await waitFor(()=>sm.background.has(r.ctx.turnId),'child');
  assert.match((await callTool(door,'check_helper',{helper})).text,/still working/);
  const store = new SinkStore(ws.config);
  assert.equal(store.getSessionTurns(helper)[0].status,'interrupted');
});
it('Stop while saving sees the first Pi child reported during that save', async () => {
  const boss = await startChat('codex');
  const {helper} = await askCodex(await doorOf(boss),{agent:'pi'});
  const r = runOf(helper)!;
  const closed:string[]=[];
  sm.connectors.pi!.listRunningProcesses=()=>[{processId:'p',activeSessionIds:[helper]}] as never;
  sm.connectors.pi!.closeProcess=async id=>{closed.push(id)};
  const finish=sm.changes.finishTurn.bind(sm.changes);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  let saving=false;
  sm.changes.finishTurn=async id=>{
    if(id===r.ctx.turnId){saving=true;await gate;}
    return finish(id);
  };
  r.answer('Started');
  await waitFor(()=>saving,'save');
  r.ctx.onEvent({type:'agent_activity',active:true,
    agent:{id:'bg',name:'bg',startedAt:new Date().toISOString()}});
  try { await sm.interruptSession(boss.id); } finally { release(); }
  await idle(helper);
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.deepEqual([closed,sm.background.has(r.ctx.turnId)],[['p'],false]);
});
```

### web/src/third.ts

Each unrelated tool returned old instead of undefined. Delegate returned undefined instead of old.

```ts
import {it} from 'node:test';
import assert from 'node:assert/strict';
import {helperOfStep} from './lib/helper-links.ts';
const helper = {id:'old',harnessId:'codex',projectId:'p',
  helperOf:{sessionId:'boss',askedInTurnId:'t',turnId:'h',task:'review'}};
for (const toolName of ['mcp__tickets__check_helper','pre_check_helper','check_helper2']) {
  it(toolName+' is unrelated', () => {
    const step = {id:'s',kind:'mcp',target:toolName,toolName,
      status:'completed',input:{helper:'old'},turnId:'t',sessionId:'boss'};
    assert.equal(helperOfStep(step as any,[helper])?.id,undefined);
  });
}
it('an added agent titles a genuine ask Delegate', () => {
  const step = {id:'s',kind:'tool',toolName:'Delegate',verb:'Delegate',
    status:'completed',input:{agent:'codex',task:'review'},turnId:'t',sessionId:'boss',
    output:'helper: old\nagent: codex'};
  assert.equal(helperOfStep(step as any,[helper])?.id,'old');
});
```
