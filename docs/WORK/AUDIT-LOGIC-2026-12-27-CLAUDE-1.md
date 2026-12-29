# Logic and architecture audit, Claude 1

Commit checked: `dc00c45a2d57fba2c53d8f651999ec2a2896e12b`. Date: 2026-12-27. Read-only: nothing in Sink was changed.

## 1. Summary

Sink is built sensibly. The big parts fit together: one place runs the turns, one place holds the queue, one road leads to the models, and the layout has one record with one set of rules.
Good: saved files are never written over when they can't be read. The queue and the approvals are careful about order. The layout stayed whole in 18,000 random edits. There is very little copied code.
The server side is clearly stronger than the screen side. Most repairs so far went into the server, and the faults that are left sit mostly where the screen meets it.

The three things that matter most:

1. **The Code Editor can throw away an agent's work without a word.** It can miss that a file changed, and Save then writes over it (finding 1).
2. **After a lost connection the screen only half recovers.** The Terminal stays frozen, and files stay old, until the page is reloaded (finding 2).
3. **A local model that needs over 5 minutes before its first word is cut off** by Sink itself (finding 3).

These findings have to change before public: 1, 2, 3, 4 and 5. The other five can wait.

Marks used below: **[tried]** means a test or a run in the fake Sink showed it. **[read]** means only the code was followed.

## 2. Findings

### 1. Saving in the Code Editor can silently delete what an agent just wrote

- **Kind:** A (wrong logic) and B (two Panels share one place). **When:** Before public.
- **Harm:** You have a file open in the Code Editor and another document open in Preview. An agent changes the file. The Code Editor keeps showing the old text and says nothing. You type one word and press Save: the agent's work is gone, with no question and no warning.
- **Where:**
  - Save always forces: `web/src/state/code-editor-store.ts:445` (`force: opts.force || !opts.autoSave`). The date the editor knows is sent next to it, and `server/src/code-editor.ts` (`writeProjectFile`) skips its check when `force` is set. Only Auto save is checked.
  - The warning is lost: a page has one list of watched files on the server (`server/src/code-editor.ts:468`, `setClientFiles` replaces the whole list; `web/src/state/ws.ts:70`). The Code Editor sets it (`web/src/components/CodeEditorPanel.tsx:151-155`) and Preview sets it too, with only its own file (`web/src/components/PreviewPanel.tsx:327`), again each time the app's state changes. Preview wins.
  - The same is true for files in another project than the open one, or while the Code Editor isn't drawn: nothing watches them, and nothing reads them again when they come back [read].
- **Proof:** [tried], certain. Steps in the fake Sink, script `editor2.mjs` in section 7. The last line shows the file on disk: `"second\nmine"`. The agent's line `the work of the agent` is gone. `SINK-STATUS.md:2041` says a Code Editor save never overwrites a newer edit. The server can do that, but the screen's Save button never asks for it. `CODE-EDITOR.md` promises the warning, and promises "never overwrites" only for Auto save, so the button leans fully on the warning.
- **Smallest fix:** Save sends the date without `force`. If the server says the file changed, show the warning that exists already. `force` is sent only after **Keep my changes**. And the page keeps one list of watched files that Panels add to and take from, as `watchProjectGit` (`web/src/state/store.tsx`) already does for Git. Size: small to medium.
- **What the fix could break:** After **Keep my changes** the next Save must go through, so that choice has to be remembered. Saving a file that was deleted outside must still work. Doesn't touch local models.

### 2. After a lost connection, the Terminal stays frozen and files stay old until the page is reloaded

- **Kind:** A. **When:** Before public.
- **Harm:** A laptop wakes from sleep, or Sink restarts. The page connects again by itself and looks fine. But the Terminal shows nothing any more, while everything you type still runs, unseen. The Code Editor and File Explorer keep showing the old files, which leads straight to finding 1.
- **Where:**
  - The Terminal asks for its output once, when it is drawn (`web/src/components/TerminalPanel.tsx:412`). When a connection ends, the server forgets who was watching (`server/src/app.ts`, `cleanup`; `server/src/terminal.ts:473`). On a new connection `web/src/state/ws.ts` (`onopen`) sends the chat and the watched folders again, but not the Terminal.
  - What changed meanwhile is never read again: `resyncBootstrap` (`web/src/state/store.tsx:816-843`) loads projects, sessions and the open chat only. File Explorer, Code Editor, Git, Run and Test wait for the next change.
  - Only the phone's read-only views do it right: `web/src/components/PhoneReadOnlyViews.tsx:247` looks at `wsState`.
  - Run and Test [read]: a command that ended meanwhile still shows as running, and output from that time is missing (`RunPanel.tsx:116-145`, `TestPanel.tsx:95-137`).
- **Proof:** [tried] for the Terminal, Code Editor and File Explorer, certain. Scripts `term.mjs` and `editor.mjs` in section 7. The Terminal showed the output before the drop, not after it, and again after a page reload, while the typed command had really run. [read] for Git, Run and Test, likely.
- The server already has the right rule for its own link to the workspace service: "After a lost connection the service can't say what changed, so every open file of that folder is looked at again" (`server/src/code-editor.ts`, above `OpenFilesWatchManager`). The same rule was forgotten between the server and the screen.
- **Smallest fix:** One "connected again" signal in the screen's state. Each Panel that lives on news loads again when it comes, and the Terminal clears itself and asks for its shell again. Size: medium.
- **What the fix could break:** The Terminal gets its kept output again, so it must be cleared first or lines show twice. A file with unsaved changes must not be reloaded, only warned about. Doesn't touch local models.

### 3. Sink cuts off a model that is silent for 5 minutes

- **Kind:** A. **When:** Before public.
- **Harm:** A local model on a normal computer can need more than 5 minutes to read a long chat. Sink then answers "could not reach" for a server that is working fine. The harness tries again, the model starts reading from the beginning, and the chat may never get an answer. A pause of 5 minutes inside an answer cuts the answer off.
- **Where:** `server/src/model-gateway.ts:870` (`this.fetchImpl(a.target, …)`, plain `fetch`, no limits given). The comment in `start()` says "A model may think for minutes before its first byte: no time limit on a request under way", but only the incoming side is set. `docs/WORK/SINK-ARCHITECTURE.md:671` also says that the gateway has no time limit. `server/src/agent-door.ts:20` knows the rule ("Node's own fetch give up on an answer that hasn't begun by then"), so it was known in one place and forgotten in the other.
- **Proof:** [tried], certain: `zz-audit-slow-model.test.ts` in section 7, with real waits of 5:20. First case: 502 `Sink could not reach My Mac: Headers Timeout Error` after 300.7 seconds. Second case: the answer stops after its first part. Looked up on 2026-12-27: Node's `fetch` is built on undici. In undici, `headersTimeout` and `bodyTimeout` are both 300 seconds unless changed (documentation of 6.29.2, the version inside the Node 22.24 used here; source code of 7.16.0 and of the newest main branch, both `300e3`).
- Some model servers send a sign of life while they read, and then this doesn't happen. A harness may also have a limit of its own; I didn't test the real ones.
- **Smallest fix:** Send this one request with Node's own `http`/`https` client, which has no such limit and needs no new package. Stop and a hung-up harness already end the request. Size: medium, because the answer is passed on in a stream.
- **What the fix could break:** Redirects must stay refused, packed answers must still be unpacked or passed on properly, and a server that never answers would wait until Stop. **Touches local models:** yes, only for the better.

### 4. Files that an agent changes after it goes on by itself are missing from Changed files and Undo turn

- **Kind:** A. **When:** Before public.
- **Harm:** Claude Code and Pi can end a reply while subagents still work, and then go on in the same reply. Whatever they change from then on isn't in **Files changed**, and **Undo turn** leaves it in place. You believe the turn was undone, but only half of it was.
- **Where:**
  - `server/src/change-tracker.ts:401-417`: `finishTurn` ends the record of the turn. `stepChanged` (261) ignores every step after that.
  - `server/src/sessions/turns.ts:151` is the only place that starts a record. `applyFollowup` (about 203-238), which opens the reply again, doesn't. At `turns.ts:348` the end of the second part skips the list of changes on purpose (`if (!continuation)`).
  - It starts at `server/src/connectors/claude/turn-state.ts:362` and `server/src/connectors/pi/rpc-events.ts:39` (`turn_resumed`).
  - Also: **Undo turn** isn't grayed out while only subagents work. `web/src/components/FilesChanged.tsx:13` and `server/src/sessions/turns.ts:25` look at the running reply only. The one rule for "this chat works" (`web/src/lib/session-works.ts`, `works`) counts subagents too [read].
- **Proof:** [tried], certain: `zz-audit-resume-changes.test.ts` in section 7. Expected `first.txt` and `second.txt`, got only `first.txt`. `CHAT.md` says that Undo turn reverses the turn, and is grayed out while the session is working.
- **Smallest fix:** Keep the record of a turn open while it can still go on, or open it again in `applyFollowup` and add to the same list at the end. Use the one "works" rule for Undo turn, on both sides. Size: medium.
- **What the fix could break:** Another chat may work in the same folder between the two parts. The careful rule about whose change it is must hold for that time too. Doesn't touch local models' answers.

### 5. Umlauts, emoji and drawn lines break now and then in Terminal, Run and Test

- **Kind:** A and B. **When:** Before public.
- **Harm:** In longer output a letter such as ö, an emoji or a line of a table turns into `��`. It looks as if the program or the file were broken.
- **Where:** `server/src/terminal.ts:402`, `server/src/process-runner.ts:415` (Run) and `:585` (Test): each piece of output is turned into text on its own, and a piece can end in the middle of a letter. `server/src/connectors/acp-rpc.ts:105` already does it right with Node's `StringDecoder`. The same slip, with little effect today: `connectors/dsh.ts:329,339`, `connectors/claude/sign-in.ts:130`, `git-clone.ts:109`, `agent-git.ts:312`.
- **Proof:** [tried], certain: `zz-audit-split-characters.test.ts` in section 7. Of 100,000 letters, 12 broke in Run and 7 in the Terminal.
- **Smallest fix:** One small helper with a `StringDecoder` for each stream (normal output and errors apart), used in all these places. Size: small.
- **What the fix could break:** Hardly anything. The last half letter must be written out when the program ends. Doesn't touch local models.

### 6. Preview's Auto reload only works while the File Explorer is open

- **Kind:** A. **When:** After public.
- **Harm:** You turn on **Auto reload** and the page doesn't reload when the agent changes a file. It looks random, because it starts working whenever the File Explorer happens to be shown.
- **Where:** `web/src/components/PreviewPanel.tsx:347` waits for news about changed files. The server sends that news only to a page that asked for it (`watch_fs`), and only the File Explorer asks, while it is shown in full (`web/src/components/FileExplorerPanel.tsx:304-308`). Changes made through Sink itself are told to everyone, which hides the fault a little.
- **Proof:** [tried], certain: script `auto.mjs` in section 7. Loads after a file changed: 0 with Projects in the Sidebar, 1 with the File Explorer shown, 0 with Projects again.
- **Smallest fix:** The shared list of watchers from finding 1, for folders too, and Preview adds itself to it while Auto reload is On. It is the same wrong shape as in finding 1: one slot for each kind of news, where the last Panel wins. Size: small, once finding 1 is fixed that way.
- **What the fix could break:** A folder is watched for longer, which costs a little work on big projects. Doesn't touch local models.

### 7. Worktrees are only half built

- **Kind:** A and C. **When:** After public, except the first point if someone uses worktrees now.
- **Harm:** Sink offers **Delete** for a worktree while an agent works in it, and the folder then disappears under the agent. A chat that was made in a worktree goes on in the project's main folder when you continue it in Sink, so the agent can change the wrong branch.
- **Where:**
  - "Works in this worktree" is never worked out: `hasActiveWorkInPath` (`server/src/git-panel.ts:339,587`) is passed by no caller (`server/src/storage.ts:241`, `server/src/routes/git.ts:103`), so `hasActiveWork` is always no. The check in `GitPanel.tsx:1308` and `storage.ts:277` can't ever be true, and the address `/git/worktrees/delete` doesn't check at all.
  - A found chat carries no folder (`DiscoveredExternalSession`, `server/src/connectors/types.ts:128`). Chats from every worktree are listed (`connectors/claude/connector.ts:546`), but the harness always starts in the project folder (`sessions/turns.ts:125`, `connectors/claude/processes.ts:318`).
  - What is called `worktreeBranch` is simply the Git branch of any chat (`connectors/claude/connector.ts:555`, `connectors/codex/connector.ts:446`), and `storage.ts:257` uses it to find a worktree's chats.
  - A project that is a folder inside a repository also lists the chats of the repository's top folder, so one chat can show in two projects (`connectors/claude/session-store.ts:281`).
  - When Git can't tell a worktree's state, it counts as having no changes (`git-panel.ts:573`, `git-worktrees.ts:154,180`).
- **Proof:** [read]. The missing check is certain. The wrong folder is likely: I didn't run a real harness. `GIT.md` "Worktrees" says that such sessions keep working in their worktree and that Delete is grayed out while one does. **New session in a worktree** from the same list doesn't exist, and isn't on the "Parked for later" list.
- **Smallest fix:** Now: refuse Delete while the state is unknown or a chat of the project works, and don't let a chat from another folder be continued (show it read-only). Later: give each chat its own folder, one saved fact, and let everything else follow from it. Size: small now, big for the whole.
- **What the fix could break:** Chats that can be continued today, in the wrong folder, would be read-only for a while. Doesn't touch local models.

### 8. One waiting approval can show two notices, also for the chat you are looking at

- **Kind:** A and B. **When:** After public.
- **Harm:** With **Agent needs approval** On, one question from an agent makes two messages in the corner. And with **Also notify for the session in view** Off, the open chat still gets one.
- **Where:** `server/src/sessions/approvals.ts:86-98` sends two messages for the same thing (`approval_requested` and `notification`). The screen answers each with a notice: `web/src/state/store.tsx:943-985` and `:1040-1075`. Only the second one respects "session in view".
- **Proof:** [tried], certain: script `notif.mjs` in section 7, in a browser that hasn't allowed notifications. Two messages for a chat elsewhere, one for the chat in view. `CHAT.md` "Notifications" says that no notification is sent about the session in view.
- **Smallest fix:** `approval_requested` only updates the list of approvals. The notification alone decides about notices. Size: small.
- **What the fix could break:** With the setting Off, a small message shows today for a chat elsewhere. If that is wanted, it must move along. The phone's push messages have a road of their own. Doesn't touch local models.

### 9. The old Ask/Auto choice is still carried through the whole program

- **Kind:** C and D. **When:** After public.
- **Harm:** A chat's permission is written in three ways: `permissionModes` (the real one), `approvalMode` and `extraControls` (the old ones). Every new harness has to fill in all three, and every change to permissions must be thought through three times. Permissions are the worst place for such a mix-up.
- **Where:** 28 files. Mainly `shared/src/types.ts:338-340,361-362,478,482,1082-1119`; `server/src/routes/sessions.ts:103-105,122-124`; `server/src/sessions/session-ops.ts:38-50,93-110,123-145`; `server/src/sessions/send.ts:259,263,294-296,479-492`; `setApprovalMode` and `setExtraControls` in every connector; on the screen `store.tsx`, `api.ts`, `PhoneShell.tsx:473-490`, `PanelRegistry.tsx:486-494`, `ChatPanel.tsx:103-119`, `Composer.tsx:970-974` (that last road puts permission modes into `extraControls`; nothing reaches it today).
- **Proof:** [read], certain for the screen: no button sets either old value, and the lists of extra controls that harnesses report are always empty. The old value is still used in one case: a chat found outside Sink that has no `permissionModes` yet.
- **Smallest fix:** Work the new value out once, when a saved or found chat is read, and then remove the two old ones everywhere. What goes away: two fields, two functions in each connector and the fallback rules. What Sink would lose: nothing a user can see. Size: medium.
- **What the fix could break:** An old saved chat could start with another permission, so that one step needs a test for each harness. Local models use the same picker; their choices stay as they are.

### 10. The screen holds a second set of rules for building a live reply that never runs

- **Kind:** D. **When:** After public.
- **Harm:** Who repairs a chat that shows wrong while it streams can change this file, see the tests pass, and change nothing. The rules for ending a thought or a step stand twice, on the server and here, and only the server's count.
- **Where:** `web/src/state/turn-deltas.ts` (284 lines, all of it) and the four cases `turn_delta`, `step_started`, `step_updated`, `step_output_delta` in `web/src/state/store.tsx:915-941`.
- **Proof:** [read], likely. Every page asks for changes (`web/src/state/ws.ts:104`, `?turns=changes`). For such a page `server/src/live-turns.ts` turns all four messages into `turn_patch`. It lets one through unchanged only when the turn isn't the running one, or when it is the first news of a turn. The first can't happen, because `server/src/sessions/turn-events.ts:49-55` drops these events for an ended turn. The first news is always `turn_started`. Nothing else uses the file, not even a test. The server's road for a page without `?turns=changes` (`server/src/app.ts`, "An already open tab may reconnect across an upgrade") is only for tabs older than 2026-12-18.
- **Smallest fix:** Remove the file and the four cases, and the server's road for old tabs with them. Size: small.
- **What the fix could break:** A tab left open since before 2026-12-18 would need a reload. Doesn't touch local models.

## 3. Smaller things and unused code

- [read] Code Editor: a reload from disk that takes a moment replaces what was typed in that moment. The check for unsaved changes is made before the read, not after it (`web/src/state/code-editor-store.ts`, `reloadTabFromDisk`).
- [read] Find in Chat goes back to the first match each time a running reply grows (`web/src/components/ChatPanel.tsx`, the effect that depends on `turns`).
- [read] A step cut off in the middle can end as `unknown`, `cancelled` or `failed`, depending on whether the turn ended, Sink restarted or Claude Code settled it (`sessions/turns.ts` `endTurnRun`, `store.ts` `recoverInterruptedTurns`, `connectors/claude/turn-state.ts`).
- [read] Copying text to the clipboard is written three times (`web/src/App.tsx:77`, `web/src/components/layout/PanelRegistry.tsx:82`, `web/src/components/Markdown.tsx:17`). The third is the better one.
- [read] The connectors keep a second copy of a chat's model, effort and modes in memory (Codex `sessionOverrides`, Claude `sessionModelOverrides` and others). I found no case where the copies differ.
- [read] The Claude role choices for all providers are still saved under `litellm` (`shared/src/settings.ts:27-41`). The name misleads whoever reads the settings file.
- [read] A saved layout is not quite the same after it is cleaned again: only the order in which the Containers stand in the file changes. No effect found.

**Unused code.** Searched the whole repository with tests, `docs/`, `docker/`, `.github/`, styles and the small agent programs. "Test" means that only its own test uses it.

| What | Where | Used by |
|---|---|---|
| `turn-deltas.ts` and four message cases | finding 10 | nothing |
| `updateHarnessJsonFile` | `server/src/agents/config-files.ts:152` | nothing |
| `loadCodexBaseInstructions` | `server/src/connectors/codex-rpc.ts:563` | test |
| `CodexModel` | `server/src/connectors/codex-rpc.ts:292` | nothing |
| `listedLimits` | `server/src/provider-checks.ts:546` | nothing |
| `getAuthenticatedUser` | `server/src/auth.ts:262` | nothing |
| `listRunningTests` | `server/src/process-runner.ts:521` | nothing |
| `clearSessionDraft` | `server/src/store.ts:1652` | test |
| `fileVersions` | `server/src/change-tracker.ts:499` | test |
| `subagentsLoaded` | `server/src/connectors/pi/processes.ts:184` | nothing |
| `lockedPathCount` | `workspace/src/path-lock.ts:92` | nothing |
| `connector.undoTurn` (the call; no harness has one) | `server/src/connectors/types.ts:442`, `server/src/sessions/turns.ts:41` | nothing |
| Addresses `POST /projects/:id/refresh` and `GET /terminal/shells/:shellId/buffer` | `server/src/routes/git.ts:565`, `server/src/routes/processes.ts:60` | nothing |
| Address `GET /litellm/status` and `getLiteLLMStatus` | `server/src/routes/harnesses.ts:250`, `web/src/state/api.ts:708` | test |
| `listProjects`, `getAttachmentUrl`, `getSettings`, `uploadFsFiles` | `web/src/state/api.ts` | nothing |
| `isModuleId`, `HARNESS_FORMATS`, `ThemeColorRole` | `shared/src/modules.ts:240`, `providers.ts:18`, `themes.ts:70` | nothing |
| `SessionSignType`, `CreateProjectRequest`, `OpenFolderRequest`, `ReorderProjectsRequest`, `RemoveProjectRequest`, `SendTurnRequest` | `shared/src/types.ts:390-1110` | nothing |
| Fields `sendOnRateLimitReset`, `nativeActions`, `canRetry` | `shared/src/types.ts:434,491,777` | nothing |
| `WorkspaceProgramAbandon`, `WorkspaceProgramSignal`, `WorkspaceProgramStop` | `shared/src/workspace-protocol.ts:298,346,352` | nothing |
| `ApprovalCardProps` (the export) | `web/src/components/ApprovalCard.tsx:98` | only its own file |
| `isPhoneViewportWidth` | `web/src/lib/phone-layout.ts:28` | test |
| `currentPlan` | `web/src/lib/plan.ts:4` | test |
| `DEFAULT_HARNESS_SHORT_NAMES`, `getDefaultHarnessColor` | `web/src/lib/theme.ts:51,259` | nothing |
| `getRegisteredModuleHooks` | `web/src/state/module-runtime.ts:37` | nothing |
| `composerInsertRefTopic` | `web/src/state/workspace-events.ts:89` | nothing |
| `getOpenPaths`, `hasUnsavedLocalDraft` | `web/src/state/code-editor-store.ts:254`, `draft-helpers.ts:113` | nothing |
| Styles from before Dockview: `sink-panel-freeze`, `sink-edit-section…`, `sink-tile-crosshair`, `sink-edge-marker`, `sink-insert-marker`, `sink-resize-handle…` | `web/src/styles/global.css:1046-1165` | nothing |
| Style `sink-phone-stats-models` | `web/src/styles/phone-readonly-views.css:127` | nothing |

**Kept only for data an older Sink saved** (not unused):

| What | For data from |
|---|---|
| Moving an old layout (`shared/src/layout/migrate.ts`, "Legacy Step 1 v1") | the first layout, version 1 |
| `claudeRolesOf` and `Provider.claudeRoles` | before M3 |
| The old kind of server numbers (`cleanStats`) | before step 12 of going public |
| Repair of the saved context totals | before 2026-12-07 |
| `freeHelpers` when Sink starts | before 2026-12-24 |
| `resumeQueueWaits` (old answers) and version 1 of the limit holds | before 2026-12-20 |
| Format 2 of the keys file | before the present format |

## 4. Choices I'd look at again

1. **LiteLLM still has a road of its own.** It is written down (`PROVIDERS.md`, `DECISIONS.md:1022,1143`), so it is no fault. But "a provider like any other" isn't quite true: its key can come from the environment, it has its own file of approved addresses (`server/src/litellm-key-address.ts`) beside the one for all providers, and the mark `oldLiteLLMPath` is asked for in about 20 places. Two rules for "may this key go to this address" is one too many. A LiteLLM set by the server could become a normal provider that Sink fills in at start. This touches local models that run through LiteLLM: their models, limits and choices would have to stay exactly the same.
2. **News is sent, but never compared.** Panels show what they were told. Nothing tells them that they missed something. Findings 1, 2 and 6 come from this. The live chat has the answer already: a number on each change, and loading again when one is missing (`web/src/state/use-live-turns.ts`). The same idea, much simpler, would serve all the other Panels. It doesn't touch local models.

## 5. The seven parts

| Part | Depth | Quality |
|---|---|---|
| 1. Chats | Read closely: session manager, turns, queue, background work, change tracker, most of the connectors. Pi's files and Codex's translation only looked through. | Strong and careful, with reasons written down; the reply that goes on by itself is the case that was added late and not everywhere. |
| 2. What Sink saves, and settings | Read closely | The best part: damaged files are kept, nothing unreadable is written over. A new setting has to be added in about six places, but the type check catches most of them. |
| 3. Workspace | Git worktrees, Run, Test, Terminal and the program link read closely; uploads, Preview's server and the workspace service's inside looked through | The split into two boxes is clean, with one way in; worktrees are unfinished. |
| 4. Providers and models | Gateway, store and model lists read closely; checks, usage and sign-ins looked through | One road to every model, and very careful with keys; the time limit is a gap. |
| 5. The screen | State, Composer, Chat, Terminal, Code Editor store read closely; phone shell and files, Preview, Run and Test looked through; Settings only looked through | Phone and computer share the important code. The weakest point is how Panels learn about changes. |
| 6. Layout | Record, sync and Edit Layout read closely; drawing code looked through; plus 18,000 random edits: no Panel lost or doubled | Sound: one record, one set of edits, and changes from two devices are merged properly. |
| 7. Between the parts | Messages, addresses and test style looked through | Clear borders, checked by tests that run. Nearly all tests check behavior, not wording. The screen has fewer automatic tests: its browser tests are not part of `npm test`, and I found none there for a lost connection outside the Chat, or for two Panels watching files. |

**Where the important facts live:**

- **A chat is working:** in the server's `activeTurns` and `background`. The saved signs follow from them. The screen has one rule (`works`), but Undo turn doesn't use it (finding 4).
- **A chat's model and modes:** in the saved chat; the connectors keep a copy (section 3). The permission has two old twins (finding 9).
- **The queue:** one copy, in the saved chat. Good.
- **Running programs:** in the workspace service, with a mirror in Core that connects again by itself. Good. The screen's view is the third copy, and doesn't (finding 2).
- **The layout:** one file for each user, with a number for each change. Good.
- **Is a provider online:** one list of checks for all. Good.

**What it takes to add something:** a Panel is one entry in `PANEL_REGISTRY` plus its drawing. A harness is one connector plus one entry in `shared/src/harnesses.ts`, but it has to fill in the old permission road too. A provider format touches the checks, the gateway and each harness that can use it. A message from server to screen is one type plus one case, and today someone must also remember what happens when it is missed.

**Repaired again and again:** plan limits and the queue behind them (at least six rounds, now one rule in `limit-holds.ts`, which looks right), sign-ins that change while something runs, helper chats that go on by themselves, provider lists, and the chat's scrolling. I found no wrong shape left under the first four. Finding 4 is one more case of "a reply that goes on".

## 6. Unproven, and what I didn't get to

- Not proven with a real harness: that a chat from a worktree is continued in the wrong folder (finding 7), and which harnesses give up by themselves before 5 minutes (finding 3).
- Not tried, only read: Git, Run and Test after a lost connection (finding 2), and Undo turn while subagents write (finding 4).
- Possible, not followed to the end: an ACP agent's text may start with two empty lines, because its messages aren't marked as new ones (`server/src/connectors/acp.ts`). Claude Code's own background commands may not count as work, so its program could be closed after 10 quiet minutes.
- Possible: names that begin with two dots, such as `..notes`, may be taken for a path outside the folder (`server/src/files-roots.ts`).
- Not read, or only skimmed: the inside of the workspace service, uploads, Pi's own files, the Settings pages, the Markdown and step drawing.
- Not run: the browser tests of the repository, Docker, real accounts, real models, a real phone.
- `npm test` on this commit: 1,959 tests, 1,900 passed, 57 skipped, 2 failed. The 2 are the known ones that fail when run as root.

## 7. Failing tests and scripts

The three tests were in `server/test/` and are removed again. Command for each, from the repository's folder after `npm install` and `npm run build`:

`node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/<file>`

The browser scripts need the fake Sink: `node --import tsx server/test/fake-server.ts /tmp/fk 3091`, and a project folder `demo-project` in it, open in Sink, with the default layout and the Code Editor, Preview and Terminal shown. Set `PROJECT` to that project's folder. The line with `createRequire` points at the folder where Playwright is installed.

### Finding 1: `editor2.mjs`

Command: `PROJECT=<folder> node editor2.mjs`

```js
import { createRequire } from 'module';
import fs from 'fs';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const file = process.env.PROJECT + '/zz-audit.js';
const note = process.env.PROJECT + '/zz-audit.md';
fs.writeFileSync(file, 'first\n'); fs.writeFileSync(note, '# Note one\n');
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto(base);
await p.locator('#sink-login-username').fill('admin');
await p.locator('#sink-login-password').fill('test-pass-secret-123');
await p.keyboard.press('Enter');
await p.locator('[data-sink-main-area]').first().waitFor();
await p.locator('[aria-label="File Explorer"]').first().click();
await p.waitForTimeout(1500);
await p.getByText('zz-audit.js').first().dblclick();
await p.waitForTimeout(1500);
const editor = p.locator('.cm-content').first();
const shows = async () => (await editor.innerText()).trim();
console.log('editor:', await shows());
fs.writeFileSync(file, 'second\n'); await p.waitForTimeout(2500);
console.log('file changed, nothing in Preview. Editor:', await shows());
await p.getByText('zz-audit.md').first().click({ button: 'right' });
await p.getByText('Open in Preview').first().click();
await p.waitForTimeout(2000);
fs.writeFileSync(file, 'the work of the agent\n'); await p.waitForTimeout(3000);
console.log('file changed, a note open in Preview. Editor:', await shows());
await p.screenshot({ path: '/tmp/ed2.png' });
await editor.click(); await p.keyboard.press('Control+End'); await p.keyboard.type('mine');
await p.keyboard.press('Control+s'); await p.waitForTimeout(2000);
console.log('typed one word and pressed Save. File on disk:', JSON.stringify(fs.readFileSync(file, 'utf8')));
await p.screenshot({ path: '/tmp/ed3.png' });
await b.close();
fs.rmSync(file); fs.rmSync(note);
```

Result:

```text
editor: first
file changed, nothing in Preview. Editor: second
file changed, a note open in Preview. Editor: second
typed one word and pressed Save. File on disk: "second\nmine"

Expected: the third line shows "the work of the agent", and Save warns instead of writing over it.
```

### Finding 2: `term.mjs`

Command: `node term.mjs`

```js
import { createRequire } from 'module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
// Keep the page's live connections, so that one can be dropped the way a sleeping laptop drops it.
await p.addInitScript(() => {
  const Real = window.WebSocket;
  window.__open = [];
  window.WebSocket = class extends Real {
    constructor(...a) { super(...a); window.__open.push(this); }
  };
});
await p.goto(base);
await p.locator('#sink-login-username').fill('admin');
await p.locator('#sink-login-password').fill('test-pass-secret-123');
await p.keyboard.press('Enter');
await p.locator('[data-sink-main-area]').first().waitFor();
await p.locator('[aria-label="Terminal"]').first().click();
const fresh = p.getByRole('button', { name: /new shell/i });
if (await fresh.count()) await fresh.first().click();
await p.locator('.xterm-screen').first().waitFor();
await p.waitForTimeout(1500);
const type = async (t) => { await p.locator('.xterm-screen').first().click(); await p.keyboard.type(t, { delay: 20 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); };
const screen = () => p.locator('.xterm-rows').first().innerText();
await type('echo before-$((40+2))');
console.log('before the drop, output shows:', (await screen()).includes('before-42'));
await p.evaluate(() => window.__open.filter((s) => s.url.includes('/ws')).forEach((s) => s.close()));
await p.waitForTimeout(5000);
console.log('connected again:', await p.evaluate(() => window.__open.at(-1).readyState === 1 && window.__open.length));
await type('echo after-$((40+2)); touch /tmp/zz-audit-ran');
console.log('after the drop, output shows:', (await screen()).includes('after-42'));
await p.screenshot({ path: '/tmp/term.png' });
await p.reload();
await p.locator('.xterm-screen').first().waitFor();
await p.waitForTimeout(2000);
console.log('after a page reload, output shows:', (await screen()).includes('after-42'));
await b.close();
```

Result:

```text
before the drop, output shows: true
connected again: 2
after the drop, output shows: false
after a page reload, output shows: true
(/tmp/zz-audit-ran exists: the command did run)

Expected: true after the drop.
```

### Finding 2: `editor.mjs`

Command: `PROJECT=<folder> node editor.mjs`

```js
import { createRequire } from 'module';
import fs from 'fs';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const file = process.env.PROJECT + '/zz-audit.txt';
fs.writeFileSync(file, 'version one\n');
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.addInitScript(() => {
  const Real = window.WebSocket;
  window.__open = []; window.__down = false;
  window.WebSocket = class extends Real {
    constructor(...a) { if (window.__down) throw new Error('offline'); super(...a); window.__open.push(this); }
  };
});
await p.goto(base);
await p.locator('#sink-login-username').fill('admin');
await p.locator('#sink-login-password').fill('test-pass-secret-123');
await p.keyboard.press('Enter');
await p.locator('[data-sink-main-area]').first().waitFor();
await p.locator('[aria-label="File Explorer"]').first().click();
await p.waitForTimeout(1500);
await p.getByText('zz-audit.txt').first().dblclick();
await p.waitForTimeout(1500);
const shows = async () => (await p.locator('.cm-content').first().innerText()).trim();
console.log('opened:', await shows());
fs.writeFileSync(file, 'version two\n'); await p.waitForTimeout(2500);
console.log('changed while connected:', await shows());
await p.evaluate(() => { window.__down = true; window.__open.forEach((s) => s.close()); });
await p.waitForTimeout(1000);
fs.writeFileSync(file, 'version three\n');
fs.writeFileSync(process.env.PROJECT + '/zz-audit-new.txt', 'x');
await p.waitForTimeout(1000);
await p.evaluate(() => { window.__down = false; });
for (let i = 0; i < 40 && (await p.evaluate(() => window.__open.at(-1).readyState)) !== 1; i++) await p.waitForTimeout(500);
await p.waitForTimeout(5000);
console.log('changed while the connection was away:', await shows(), '| new file listed:', await p.getByText('zz-audit-new.txt').count() > 0);
console.log('live connection open again:', await p.evaluate(() => window.__open.length === 2 && window.__open[1].readyState === 1));
fs.writeFileSync(file, 'version four\n'); await p.waitForTimeout(2500);
console.log('changed after that:', await shows());
await b.close();
fs.rmSync(file); fs.rmSync(process.env.PROJECT + '/zz-audit-new.txt');
```

Result:

```text
opened: version one
changed while connected: version two
changed while the connection was away: version two | new file listed: false
live connection open again: true
changed after that: version four

Expected: "version three" and "new file listed: true" once the connection is back.
```

### Finding 3: `zz-audit-slow-model.test.ts` (takes 11 minutes)

Command: `node --import tsx --import ./server/test/workspace-for-tests.ts --test --test-timeout=800000 server/test/zz-audit-slow-model.test.ts`

```ts
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { ModelGateway } from '../src/model-gateway.js';

// A local model that reads a long chat for 5 minutes and 20 seconds before its first word. Takes that long to run.
const SLOW_MS = 320_000;

async function ask(answer: (res: http.ServerResponse) => void): Promise<{ status: number; text: string }> {
  const server = http.createServer((req, res) => {
    req.resume();
    answer(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const gateway = new ModelGateway({
    providers: () => [
      {
        id: 'mine',
        name: 'My Mac',
        address: `http://127.0.0.1:${port}/v1`,
        key: null,
        models: { openai: [{ name: 'qwen' }] },
      },
    ],
  });
  const { pass } = gateway.issue({ label: 'test', providers: 'all', formats: ['openai'] });
  const base = new URL(await gateway.providerAddress('mine', 'openai'));
  try {
    // Node's plain http client: it has no time limit of its own, so only Sink's limits show.
    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host: base.hostname, port: base.port, path: `${base.pathname}/chat/completions`, method: 'POST',
          headers: { authorization: `Bearer ${pass}`, 'content-type': 'application/json' } },
        (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
          res.on('error', () => resolve({ status: res.statusCode ?? 0, text: `${text}[cut off]` }));
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify({ model: 'qwen', stream: true, messages: [] }));
    });
  } finally {
    await gateway.close();
    server.closeAllConnections();
    server.close();
  }
}

void it('a model that needs 5:20 before its first byte still answers', { timeout: 400_000 }, async () => {
  const got = await ask((res) => void setTimeout(() => res.end('data: hello\n\n'), SLOW_MS));
  assert.deepEqual(got, { status: 200, text: 'data: hello\n\n' });
});

void it('a model that is silent for 5:20 in the middle still goes on', { timeout: 400_000 }, async () => {
  const got = await ask((res) => {
    res.write('data: one\n\n');
    setTimeout(() => res.end('data: two\n\n'), SLOW_MS);
  });
  assert.deepEqual(got, { status: 200, text: 'data: one\n\ndata: two\n\n' });
});
```

Result:

```text
not ok 1 - a model that needs 5:20 before its first byte still answers (300.7 s)
  actual:   status 502, {"error":{"message":"Sink could not reach My Mac: Headers Timeout Error","type":"api_error","code":null}}
  expected: status 200, data: hello
not ok 2 - a model that is silent for 5:20 in the middle still goes on
  actual:   status 200, "data: one\n\n[cut off]"
  expected: status 200, "data: one\n\ndata: two\n\n"
```

### Finding 4: `zz-audit-resume-changes.test.ts`

Command: `node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/zz-audit-resume-changes.test.ts`

```ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import type { SendTurnContext } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
import { createMockConnector, createTestSessionManager, createTestWorkspace } from './test-helpers.js';

// A harness edits first.txt, ends its reply, goes on by itself (`turn_resumed`, what Claude Code and Pi do when a
// background subagent works on or comes back) and edits second.txt.
it('files changed after the harness goes on by itself are in Files changed and Undo turn', async () => {
  const ws = createTestWorkspace();
  let mgr: SessionManager | null = null;
  let ctx!: SendTurnContext;
  const edit = async (id: string, rel: string) => {
    ctx.onEvent({
      type: 'step_start',
      step: { id, kind: 'edit', verb: 'Edit', target: rel, status: 'running', startedAt: new Date().toISOString() },
    });
    await mgr!.changes.filesSoFar(ctx.turnId);
    fs.writeFileSync(path.join(ctx.projectPath, rel), 'by the agent\n');
    ctx.onEvent({ type: 'step_complete', stepId: id, patch: { status: 'completed' } });
    await mgr!.changes.filesSoFar(ctx.turnId);
  };
  const connector = createMockConnector('claude', {
    async sendTurn(c: SendTurnContext) {
      ctx = c;
      await edit('s1', 'first.txt');
      ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'part one' });
    },
  });
  mgr = createTestSessionManager(ws, { claude: connector });
  try {
    const project = await ws.store.createNewProject('demo');
    execFileSync('git', ['init', '-q'], { cwd: project.path });
    fs.writeFileSync(path.join(project.path, 'first.txt'), 'mine\n');
    fs.writeFileSync(path.join(project.path, 'second.txt'), 'mine\n');
    const { session } = await mgr.createSessionAndSend({
      projectId: project.id,
      harnessId: 'claude',
      text: 'go',
    });
    const turn = () => ws.store.getSessionTurns(session.id).at(-1);
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
      assert.ok(ok(), 'timed out');
    };
    await until(() => !!turn()?.filesChanged);
    assert.deepEqual(turn()!.filesChanged!.map((f) => f.path), ['first.txt']);

    ctx.onEvent({ type: 'turn_resumed' });
    await until(() => turn()?.status === 'running');
    await edit('s2', 'second.txt');
    ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'part two' });
    await until(() => turn()?.status === 'completed');
    await new Promise((r) => setTimeout(r, 300));

    assert.equal(fs.readFileSync(path.join(project.path, 'second.txt'), 'utf8'), 'by the agent\n');
    assert.deepEqual(turn()!.workItems.filter((w) => w.type === 'step').length, 2); // the edit is shown as a step
    assert.deepEqual(turn()!.filesChanged!.map((f) => f.path).sort(), ['first.txt', 'second.txt']);
  } finally {
    await mgr.stopAllRunningWork();
    ws.cleanup();
  }
});
```

Result:

```text
not ok 1
  expected: [ 'first.txt', 'second.txt' ]
  actual:   [ 'first.txt' ]
```

### Finding 5: `zz-audit-split-characters.test.ts`

Command: `node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/zz-audit-split-characters.test.ts`

```ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { ProcessRunnerManager } from '../src/process-runner.js';
import { TerminalManager } from '../src/terminal.js';

// 100,000 times the line-drawing character "─" (3 bytes each): what tables, progress bars and agents' own screens draw.
const DRAW = `node -e "process.stdout.write('\\u2500'.repeat(100000)+'\\nEND\\n')"`;
const wait = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};
const broken = (text: string) => [...text].filter((c) => c === '\uFFFD').length;

it('Run shows every character whole', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-split-'));
  let shown = '';
  const mgr = new ProcessRunnerManager({
    dataDir: dir,
    onRunUpdated: () => undefined,
    onRunOutput: (_id, chunk) => (shown += chunk),
    onTestUpdated: () => undefined,
    onTestOutput: () => undefined,
  });
  await mgr.startRun({ projectId: 'p', cwd: dir, command: DRAW });
  await wait(() => shown.includes('END'));
  assert.ok(shown.includes('END'));
  assert.equal(broken(shown), 0);
});

it('the Terminal shows every character whole', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-split-'));
  let shown = '';
  const mgr = new TerminalManager({
    getIdleMinutes: () => 0,
    getOutputLimitLines: () => 5000,
    onShellsUpdated: () => undefined,
    onOutput: (_id, data) => (shown += data),
    onExited: () => undefined,
  });
  try {
    const shell = await mgr.createShell({ projectId: null, cwd: dir, shellBinary: '/bin/sh' });
    mgr.attachClient('me', shell.id);
    mgr.writeInput(shell.id, `${DRAW}\n`);
    await wait(() => shown.includes('\nEND'));
    assert.ok(shown.includes('\nEND'));
    assert.equal(broken(shown), 0);
  } finally {
    mgr.closeAllShells();
    mgr.dispose();
  }
});
```

Result:

```text
not ok 1, not ok 2
  Run: 12 broken letters of 100000, expected 0
  Terminal: 7 broken letters of 100000, expected 0
```

### Finding 6: `auto.mjs`

Command: `PROJECT=<folder> node auto.mjs`

```js
import { createRequire } from 'module';
import fs from 'fs';
import http from 'http';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const base = process.env.SINK_URL ?? 'http://127.0.0.1:3091';
const file = process.env.PROJECT + '/zz-audit.html';
let loads = 0;
const site = http.createServer((q, r) => { if (q.url === '/') loads++; r.setHeader('content-type', 'text/html'); r.end('<h1>page</h1>'); }).listen(5199, '127.0.0.1');
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto(base);
await p.locator('#sink-login-username').fill('admin');
await p.locator('#sink-login-password').fill('test-pass-secret-123');
await p.keyboard.press('Enter');
await p.locator('[data-sink-main-area]').first().waitFor();
await p.request.patch(base + '/api/settings', { headers: { Origin: base, 'X-Sink-Request': '1' }, data: { modules: { preview: { autoReload: true } } } });
await p.waitForTimeout(800);
const tab = async (x) => { await p.mouse.click(x, 65); await p.waitForTimeout(1000); };
await tab(75); // Projects tab of the Sidebar
await p.locator('input[placeholder*="localhost"], input[value*="localhost"]').first().fill('localhost:5199');
await p.keyboard.press('Enter'); await p.waitForTimeout(3000);
const change = async (what) => { const before = loads; fs.writeFileSync(file, String(Math.random())); await p.waitForTimeout(3500); console.log(what, '- page loads after a file changed:', loads - before); };
console.log('first loads:', loads);
await change('Projects shown in the Sidebar');
await tab(156); // File Explorer tab
await change('File Explorer shown');
await tab(75);
await change('Projects shown again');
await p.screenshot({ path: '/tmp/auto.png' });
await b.close(); site.close(); fs.rmSync(file);
```

Result:

```text
first loads: 1
Projects shown in the Sidebar - page loads after a file changed: 0
File Explorer shown - page loads after a file changed: 1
Projects shown again - page loads after a file changed: 0

Expected: 1 each time.
```

### Finding 8: `notif.mjs`

Command: `node notif.mjs`

```js
import { createRequire } from 'module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3091';
const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1440,height:900}});const p=await ctx.newPage();
await p.goto(base);
await p.locator('#sink-login-username').fill('admin');await p.locator('#sink-login-password').fill('test-pass-secret-123');await p.keyboard.press('Enter');
await p.locator('[data-sink-main-area]').first().waitFor();
const h={'Content-Type':'application/json',Origin:base,'X-Sink-Request':'1'};
const boot=await (await p.request.get(base+'/api/bootstrap')).json();
console.log(boot.projects.map(x=>x.name),boot.settings.notifications);
let pid=boot.projects.find(x=>x.name==='demo-project').id;
if(!pid){const r=await p.request.post(base+'/api/projects/open',{data:{path:'/tmp/fk/projects/demo'}});console.log(r.status(),(await r.text()).slice(0,300));pid=(await (await p.request.get(base+'/api/bootstrap')).json()).projects[0]?.id}
const mk=async t=>{const r=await p.request.post(base+'/api/sessions',{data:{projectId:pid,harnessId:'claude',text:t}});const j=await r.json();if(!j.session)console.log(r.status(),JSON.stringify(j).slice(0,300));return j.session};
const toasts=async()=>(await p.locator('.sink-toast-banner').allInnerTexts()).map(x=>x.replace(/\n/g,' / '));
const set=n=>p.request.patch(base+'/api/settings',{data:{notifications:n}}).then(async r=>console.log('set',r.status()));
console.log('Notification.permission', await p.evaluate(()=>Notification.permission));
await set({agentNeedsApproval:true,notifyActiveSession:false});
await p.waitForTimeout(500);
const s=await mk('approve please');await p.waitForTimeout(2500);
console.log('other chat, setting on:',await toasts());
await p.screenshot({path:'/tmp/n1.png'});

await p.reload();await p.locator('[data-sink-main-area]').first().waitFor();await p.waitForTimeout(1500);
const s2=await mk('hello there');await p.waitForTimeout(2500);
await p.getByText('demo-project').first().click();await p.waitForTimeout(700);await p.screenshot({path:'/tmp/n1b.png'});await p.getByText('hello there').first().click({timeout:5000});await p.waitForTimeout(1500);
console.log('before:',await toasts());
const r=await p.request.post(base+`/api/sessions/${s2.id}/turns`,{data:{text:'approve again',attachments:[]}});console.log(r.status());
await p.waitForTimeout(2500);
console.log('chat in view, "also notify for the session in view" off:',await toasts());
await p.screenshot({path:'/tmp/n2.png'});
await b.close();
```

Result:

```text
Chat elsewhere, setting On: two messages, "Approval needed" and "Approval needed" again in other words.
Chat in view, "Also notify for the session in view" Off: one message.

Expected: one, and none.
```
