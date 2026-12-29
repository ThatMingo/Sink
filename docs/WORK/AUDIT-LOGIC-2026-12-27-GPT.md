# Sink logic and architecture review · GPT · 2026-12-27

Reviewed commit `dc00c45a2d57fba2c53d8f651999ec2a2896e12b` on `audit-logic-gpt`.

## Summary

Sink is sensibly divided. The Workspace handles files and programs, and Core keeps the chat record. The queue and layout both have useful checks for changes made while someone waits.
I would first protect typing during a reload, make the two Panels share file updates, and check which file goes into a commit. These are ordinary actions that work alone and can go wrong together.
Fix findings 1–5 before going public.

## Findings

### 1. An agent’s edit can erase what you just typed

- Kind — A
- When — Before public
- Harm — Start typing just after an agent saves the same file. Your words can disappear and the unsaved dot goes away too.
- Where — `web/src/state/store.tsx:1077–1084`, `web/src/state/code-editor-store.ts:109–140,347–379,395–402`, `web/src/components/CodeEditorPanel.tsx:568–576`. See “Reload changed files” in CODE-EDITOR.md.
- Proof — [tried] certain. Test 1 uses the real file-change listener. It checks for unsaved text before asking for the file. The editor stays editable. The answer replaces both the text and the saved copy without checking again. A second read can also finish ahead of the first.
- Smallest fix — Small. Track edits and read order per open file. Ignore superseded reads. If someone typed during a reload, keep their text and show the existing choice of which copy to keep.
- Risk — Check initial opening, deliberate Load from disk and Auto save. No local model change.

### 2. Opening Preview can silence the Code Editor’s warning

- Kind — B
- When — Before public
- Harm — With both Panels open, a file can change without warning. Someone working from the old copy can then save over the agent’s work.
- Where — `web/src/components/CodeEditorPanel.tsx:143–155`, `web/src/components/PreviewPanel.tsx:324–344`, `web/src/state/store.tsx:1960`, `web/src/state/ws.ts:70–71,146–150`, `server/src/app.ts:613–621`, `server/src/code-editor.ts:468–495`. Manual save goes through `web/src/state/code-editor-store.ts:438–446` and `server/src/code-editor.ts:242–266`.
- Proof — [read] certain. On one screen open A in the editor, then B in Preview. Each supplies its entire list. The second replaces the first under the same connection number. Reconnection remembers only B. Closing Preview unsubscribes its listeners without restoring A. Preview also listens to general changes, but the editor’s warning at `code-editor-store.ts:109–140` needs the specific event. Use one browser and different folders so nobody else watches A. Manual Save overrides the time check. Auto save has a separate guard. The single-list test at `server/test/step5-code-editor.test.ts:233` cannot catch this.
- Smallest fix — Small. Keep one list per subscriber in the browser. Send their union and remove only the departing subscriber’s share. Test both opening orders and reconnect.
- Risk — Avoid keeping old project watches alive. No local model change.

### 3. Resolving a conflict can put a different file into the commit

- Kind — A
- When — Before public
- Harm — If the project is inside a larger repository, resolving a file can stage unrelated work of the same name higher up. The original conflict stays open.
- Where — `web/src/state/code-editor-store.ts:436–466`, `web/src/state/api.ts:1005–1012`, `server/src/routes/git.ts:125–136`, `server/src/git-panel.ts:143–176,617–626`. Compare `web/src/components/GitPanel.tsx:332–338,995–1011,1147` and GIT.md lines 9 and 129.
- Proof — [read] certain about the wrong request. For project `app` inside a repository, open `app/f` as `f` in the editor. Save after removing the last conflict. The editor sends `f` for both writing and staging. The stage route passes that name unchanged to a command run at the repository root. The Git Panel sends the repository name `app/f`. If no root file matches, staging can fail instead.
- Smallest fix — Small. Use the existing mapping from the conflict list to stage the matching repository path. Require a real listed conflict too. Today even an ordinary file containing example conflict markers qualifies when the example is removed.
- Risk — Test a project at the root, a nested one, duplicate names and edits outside the conflict list. Preserve manual staging. No local model change.


### 4. Restart can launch a second copy after Stop fails

- Kind — A
- When — Before public
- Harm — Two copies of a command can work on the same files at once. The old copy disappears from the Run strip, so its Stop button is gone.
- Where — `web/src/components/RunPanel.tsx:453,498`, `server/src/routes/processes.ts:178,187`, `server/src/process-runner.ts:196–206,290–300,436–440,469–498,775–783`, `server/src/workspace/child.ts:300–306,337–350`. RUN.md lines 19 and 22.
- Proof — [tried] certain for the manager with a refused stop. Test 2 substitutes the process and launch call. The warning is reported, but three seconds without confirmation counts the same as an exit. Restart deletes the old entry before checking for another running copy. Close also drops a running entry immediately. REVIEW-M3 finding 1 concerned losing track when a shell exits. Here the shell need never exit. No real command was launched by this test.
- Smallest fix — Small. Keep the entry until the Workspace confirms the whole command ended. On timeout report that Restart did not start a copy. Apply the same rule to closing a live entry.
- Risk — Slow stops may need a retry. Check reconnect and commands with children. No local model change.

### 5. Remove can succeed while the same message is going to the agent

- Kind — A
- When — Before public
- Harm — Someone presses Steer, sees the message still waiting and removes it. Sink accepts both actions. The agent can act on instructions that looked withdrawn.
- Where — `web/src/components/Composer.tsx:1006–1016,1854–1876`, `web/src/components/PhoneShell.tsx:732–734`, `web/src/state/store.tsx:1680–1695`, `server/src/routes/sessions.ts:189–211,313–322`, `server/src/sessions/queue.ts:100–134,249–255,277–293`.
- Proof — [tried] certain. Test 3 holds the connector’s answer. Edit and another Steer check the claim. Remove ignores it. An actual wait exists e.g. at `server/src/connectors/claude/connector.ts:815–829`. The one-copy decision in DECISIONS.md:1792–1797 and `server/test/queue-one-copy.test.ts:191–213,310–348` cover deletion before automatic sending and editing during Steer. They leave this combination open.
- Smallest fix — Small. Refuse Remove with the same busy check as Edit until Steer settles. Explain that delivery is already under way.
- Risk — Leave Remove available after a refusal and before an automatic send claims the message. Affects queues with local models equally. No change to requests or model features.

### 6. A saved change can leave agents with the old model list

- Kind — B
- When — After public
- Harm — Add a model by name or remove one. Until a new check finishes, an agent can still be offered the removed name and miss the new one. Changing which names to show has the same gap.
- Where — `server/src/routes/providers.ts:14–19,37–46`, `server/src/routes/settings.ts:71–87`, `server/src/provider-models.ts:211–247,376–385,396–422,518–528`, `server/src/provider-checks.ts:1388–1415`, `server/src/app.ts:150`, `server/src/index.ts:164`, `web/src/components/settings/ProvidersSettingsSection.tsx:89–114`.
- Proof — [tried] certain for the list handed to harnesses. Test 4 changes only the manually added name. The complete settings check notices that change. The harness list compares only address, formats and account, then reuses names already filtered under old settings. The card requests a fresh check, so the gap can be short. The offline test at `server/test/provider-models.test.ts:169–185` creates a fresh service, losing the stale answer before testing. See PROVIDERS.md lines 38 and 66–67.
- Smallest fix — Small. Keep the unfiltered answer by address, format and account. Apply current filters and manual names through the same list builder whenever either view needs them. Keep availability information separate.
- Risk — Directly touches local model discovery. Preserve offline lists, manual entries, per-format abilities, limits and account separation. Never discard the last usable list just because a filter changed.

### 7. A late Reset answer can undo a newer layout on screen

- Kind — A
- When — After public
- Harm — Another screen saves a layout just after Reset. The first screen briefly sees the newer layout and then goes back to the reset one. The newer saved layout still exists.
- Where — `server/src/routes/settings.ts:201–212`, `web/src/state/store.tsx:420,524,1030–1031`, `web/src/state/layout-sync.ts:200–204,227–235,284–306,359–377`.
- Proof — [tried] certain. Test 5 delivers two live updates before the first reply. Ordinary Save chooses the newer revision. Reset takes its answer unconditionally. The same issue is possible on a late conflict answer at lines 371–377. The failed-reset case at `web/test/group5-layout-sync.test.ts:150` is different.
- Smallest fix — Small. Use the same newer-revision rule for successful saves, reset answers and conflict retries within a signed-in session.
- Risk — Test pending local changes and signing in again with an older layout. No local model change.


### 8. Renaming the file you are editing switches you to another file

- Kind — A
- When — After public
- Harm — Rename the second open file in File Explorer and the editor shows the first one instead. A renamed file in a split can disappear from that side. The text is still in the open files.
- Where — `web/src/components/FileExplorerPanel.tsx:641,722,783`, `web/src/state/code-editor-store.ts:78–105,551–569`, `web/src/components/CodeEditorPanel.tsx:92–93`.
- Proof — [tried] certain for selection. Test 6 renames the active second file. Moving a folder uses the same logic. The tab gets a new identity while the selection and split still refer to the old one. The fallback selects the first file or clears the split.
- Smallest fix — Small. Translate all references with the same move, including navigation history. Keep selections pointing at the same tabs.
- Risk — Check folder moves, read-only history and already open destinations. No local model change.

## Smaller things

- [read] Certain. Phone users following PHONE-REMOTE.md:51 and FEATURES.md:686 cannot swipe left to delete. `web/src/components/PhoneShell.tsx:732–734` passes removal to the same click-only X at `web/src/components/Composer.tsx:1783–1798,1854–1863`. After public, add the gesture while keeping an accessible button. Small. Check scrolling and accidental deletion. No local model change.

### Unused code

| Kind | Where | Evidence, cost and action |
| --- | --- | --- |
| D [read] | `web/src/state/code-editor-store.ts:254–258` | High confidence. The only tracked occurrence of `getOpenPaths` is the definition. Checked the full commit including tests, docs, add-ons, commands, styles, Docker and workflows for the name and word fragments, and the screen for computed store calls. The actual list is rebuilt at `web/src/components/CodeEditorPanel.tsx:145–150`. Changing which files qualify in the method would have no effect. Use one implementation when fixing 2. Small, no expected feature loss or local model change. |

Older records, separate from unused code — `shared/src/layout/migrate.ts:991–1194` still reads version 1 layouts and produces version 2. `server/src/provider-models.ts:30–31,431–451,477–517` reads version 2 of the saved model lists. These readers have a data source even without a current writer for older records.

## Choices I would look at again

None of the deliberate choices needs reversing on this evidence. The biggest gains here come from checking what is still true when an answer arrives. The earlier queue repairs and the ordinary layout save already show how to do it.

## Coverage

| Part | Depth | Assessment |
| --- | --- | --- |
| 1. Chats | Read closely for sending, queuing, steering and stopping. Looked through the rest. | Core owns waiting messages. A connector confirms delivery. Live events update the current turn and the saved transcript feeds resumed chats. Approval counts and helper wake-ups have dedicated owners. I compared the Pi, Claude Code and Codex steering paths, sampled ACP resume and looked at dsh’s separate page. Streaming, compaction and helper recovery received less scrutiny. |
| 2. Saved data and Settings | Looked through | Keeping damaged originals, validating settings and reading old layouts are useful safeguards. I followed draft saves, transcript reading and provider import into the stores. I did not simulate an upgrade. |
| 3. Workspace and Modules | Read closely for file updates, staging and Run. Looked through the rest. | The Workspace knows when a program and its children finish. Core can give up waiting too early. I sampled program launch, reconnects, file watching, Terminal, Test, uploads and Preview forwarding. |
| 4. Providers and models | Read closely for list selection. Looked through the rest. | Core holds keys and routes by provider and model. Live checks, retained lists and the list supplied to agents have different lifetimes. I sampled roles, limits, usage events, model routing and Server Stats. |
| 5. Computer and phone | Read closely for editor and queue actions. Looked through the rest. | Sharing the Composer prevents many differences. The phone separately stores pending requests and retries them by message identity. I compared those paths, Settings, Chat and selected large Panels. |
| 6. Layout | Read closely for saving and conflicts. Looked through the rest. | The shared layout record separates saved choices from rendering. I traced revisions and reset, sampled migration, Panel lookup and Dockview size handling. I did not test dragging or pixels. |
| 7. Connections and tests | Looked through, with selected end-to-end code traces | Routes often retain the caller’s assumptions about names and ownership. The queue tests exercise real ordering. The source checks in `server/test/boundaries.test.ts:280–348` help keep responsibilities separate but cannot show whether two Panels replace each other’s watches. |

Adding a harness involves the shared capability list, connector and registration. Adding a provider format reaches list checks, gateway routing and accepting connectors. A Panel needs a shared registration and a screen renderer. A setting needs defaults, validation, storage and controls. A live message needs a shared definition, sender and receiver. I would test the crossing between those parts first, particularly where both ends accept a plain file name or a list.

## Unproven and limits

- This was a targeted source review and in-memory testing. I searched the status sections, decisions and tracked earlier reviews for overlap. I did not read every long historical entry in full. I did not compare independent logic reviews.
- I did not run a browser, fake Sink, the Panel matrix, Docker, real agents, accounts or model servers. No finding assumes a particular external release behaves a certain way. The staging finding stops at the exact name and working folder Sink supplies. I did not run a real merge.
- I did not establish how often the timing windows occur. I did not prove a separate simplification worth reporting under C. The unused-code search was targeted, not exhaustive.
- Install and build passed on Node 26.15.0. The full unit run reported 1,957 tests, 1,870 passed and three failed. The remaining 84 were not counted as passes. My first output filter did not retain the skipped versus cancelled counts or the first failure details. Two failures repeated on a focused rerun. I did not establish the underlying causes. No code, tests, local model features or settings were changed.

- The repository’s format, format:check and lint commands passed in a temporary export of the reviewed commit so the formatter could not rewrite the working folder.

## Failing tests

### Six focused reproductions

These are complete in-memory scripts, named here for reference. No test files were added. From the repository root, use the command shown in each block. Each fails on the reviewed commit.

#### Test 1 · ed.mjs

Expected mine, got disk.

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {codeEditorStore as s} from "./web/src/state/code-editor-store.ts";
import {api} from "./web/src/state/api.ts";
import {openFileChangedTopic as topic} from "./web/src/state/workspace-events.ts";
api.readFsFile = async () => ({content:"old",mtimeMs:100});
await s.openFile("p","f");
const t = s.getWorkspace("p").tabs[0];
api.readFsFile = async () => ({content:"disk",mtimeMs:200});
topic.emit({projectId:"p",path:"f",exists:true,mtimeMs:200});
s.updateTabContent("p",t.id,"mine");
await new Promise(r=>setImmediate(r));
assert.equal(t.content,"mine");'
```

#### Test 2 · restart.mjs

Expected zero new launches and one retained run. Got one launch and zero retained runs.

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {ProcessRunnerManager} from "./server/src/process-runner.ts";
const m=Object.create(ProcessRunnerManager.prototype);
m.opts={onRunOutput(){},onStopProblem(){}};
const proc=Object.assign(new EventEmitter(),{stopAll:async()=>"still running"});
const info={id:"r",projectId:"p",label:"job",command:"job",cwd:".",state:"running"};
m.runs=new Map([["r",{info,proc,output:""}]]);
let launches=0;
m.startRun=async()=>{launches++;return {execution:info}};
await m.restartRun("r").catch(()=>{});
assert.deepEqual([launches,m.listRuns().length],[0,1]);'
```

#### Test 3 · queue.mjs

Expected false, got true.

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {steerSession,removeQueuedMessage} from "./server/src/sessions/queue.ts";
const session={queuedMessages:[{id:"q",text:"do it",attachments:[]}]};
let accept;
const sm={
  store:{getSession:()=>session,saveSessionEdit:s=>s},
  activeTurns:new Map([["s",{}]]),steeringItems:new Set(),steeringSessions:new Set(),
  connector:()=>({steerTurn:()=>new Promise(r=>{accept=r})}),
  hydrateAttachments:a=>a,assertAttachmentsAccepted(){},broadcast(){},recordSteeredMessage(){}
};
const sending=steerSession(sm,"s","",[],"q");
let deleted=false;
try { removeQueuedMessage(sm,"s","q"); deleted=true; } catch {}
accept(true);
assert.equal(deleted && await sending,false);'
```

#### Test 4 · prov.mjs

Expected [b], got [a].

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {ProviderModels} from "./server/src/provider-models.ts";
import {chatModels} from "./server/src/provider-checks.ts";
let p={id:"p",name:"P",type:"own",formats:["openai"],
  address:"https://example.invalid",manualModels:["a"]};
const s=new ProviderModels({dataDir:"unused-test-directory",
  providers:()=>[p],keyFor:()=>null,waitingFor:()=>null,
  check:async()=>({listed:{},check:{providerId:"p",status:"online",
    answers:[],models:chatModels(p,[],null),checkedAt:new Date().toISOString()}})});
await s.check(p);
p={...p,manualModels:["b"]};
s.providersChanged();
assert.deepEqual(s.harnessProviders()[0].models.openai.map(x=>x.name),["b"]);'
```

#### Test 5 · lay.mjs

Expected 2, got 1.

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {createDefaultLayoutState} from "@sink/shared";
import {LayoutSync} from "./web/src/state/layout-sync.ts";
const base = createDefaultLayoutState();
let reply;
const sync = new LayoutSync({
  reset:()=>new Promise(r=>{reply=r}),
  onChange:()=>{}
}, base);
const pending = sync.reset();
await new Promise(r=>setImmediate(r));
sync.remote({...base,revision:1});
sync.remote({...base,revision:2,expandedProjectIds:["p"]});
reply({...base,revision:1});
await pending;
assert.equal(sync.current.revision,2);'
```

#### Test 6 · rename.mjs

Expected c, got a.

```sh
node --import tsx --input-type=module -e 'import assert from "node:assert/strict";
import {codeEditorStore as s} from "./web/src/state/code-editor-store.ts";
import {api} from "./web/src/state/api.ts";
import {filesMovedTopic as topic} from "./web/src/state/workspace-events.ts";
api.readFsFile = async () => ({content:"old",mtimeMs:100});
await s.openFile("p","a");
await s.openFile("p","b");
const w=s.getWorkspace("p");
topic.emit({projectId:"p",moves:[{from:"b",to:"c"}]});
assert.equal(w.tabs.find(t=>t.id===w.activeTabId).path,"c");'
```

### Existing suite failures

The blocks below are the complete test cases inside their original suites. Run them in those files with their existing fixtures. The initial command was `npm test`. The focused rerun was

```sh
node --import tsx --import ./server/test/workspace-for-tests.ts --test --test-timeout=60000 --test-name-pattern='refuses what is broken or too big|reports nothing, and still|never renames, moves' server/test/agent-door.test.ts server/test/harness-sign-in.test.ts workspace/test/files.test.ts
```

#### server/test/agent-door.test.ts line 112

Failed in the full run. Passed on rerun. The original assertion detail was not captured.

```ts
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
```

#### server/test/harness-sign-in.test.ts line 53

Line 66 expected null and received { signedIn: false }.

```ts
  it('reports nothing, and still reports every other failure', async () => {
    const ws = createTestWorkspace();
    const codex = createCodexConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
    });
    try {
      const { s, errors } = signIns(ws.dataDir);
      await withEnv({ SINK_CODEX_BIN: undefined, PATH: ws.dataDir }, () =>
        s.read('codex', codex.signIn!, ws.dataDir),
      );
      assert.deepEqual(errors, []);
      assert.equal(s.account('codex'), null);
      const broken = {
        ...fakeSignIn('codex', 'device-code'),
        read: () => Promise.reject(new Error('it broke')),
      };
      await s.read('codex', broken, ws.dataDir);
      assert.deepEqual(errors, ["Couldn't ask whether it is signed in: it broke"]);
    } finally {
      await codex.closeAllProcesses();
      ws.cleanup();
    }
  });
```

#### workspace/test/files.test.ts line 824

Line 835, rename folder, expected already_exists and received bad_request.

```ts
  it('never renames, moves or copies over a file made at the new name in the last instant', async () => {
    fs.mkdirSync(p('late'));
    fs.mkdirSync(p('late', 'folder'));
    fs.writeFileSync(p('late', 'folder', 'in.txt'), 'in');
    fs.writeFileSync(p('late', 'mine.txt'), 'mine');
    const to = p('late', 'new.txt');
    for (const from of ['mine.txt', 'folder'])
      for (const how of ['rename', 'copy']) {
        const res = await inTheLastInstant({ file: to, text: 'theirs' }, () =>
          ws.json(`/v1/fs/${how}`, { from: p('late', from), to }),
        );
        assert.equal(await kindOf(res), 'already_exists', `${how} ${from}`);
        assert.equal(fs.readFileSync(to, 'utf8'), 'theirs', `${how} ${from}`);
        assert.deepEqual(fs.readdirSync(p('late')).sort(), ['folder', 'mine.txt', 'new.txt']);
        fs.rmSync(to);
      }
  });
```
