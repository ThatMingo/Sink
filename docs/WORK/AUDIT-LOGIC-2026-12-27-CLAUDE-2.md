# Logic and architecture audit, Claude reviewer 2 (2026-12-27)

Commit checked: `dc00c45a2d57fba2c53d8f651999ec2a2896e12b` ("Merge pull request #434"), on branch `claude/project-thread-xwxzou`. Read-only: nothing in Sink was changed. The one test I wrote is copied in part 7 and was removed again.

Build, typecheck and `npm test` ran once on this commit: 1,959 tests, 1,900 passed, 57 skipped, 2 failed. The 2 failures are the known ones that only fail as root ("A Pi conversation that can not be read…", "never writes over a layout it could not read").

## 1. Summary

Sink is built sensibly. The big lines hold: agents reach files and programs only through the workspace service, providers only through the gateway, and harness differences mostly sit in one folder per harness. The server and the screen agree on every message they send each other, every server address is used, and there is very little dead code. The hardest parts (the queue, usage limits, saving a chat while it streams, stopping programs, saving files) were clearly rebuilt at their cause after earlier reviews; they read as one rule each now, not a pile of patches.

What matters most:

1. **"Is this chat working?" has several answers.** The server and about ten places in the screen each decide it their own way, and some forget the subagents that still work after a reply ends. Undo turn then works when it shouldn't, and the reply later forgets that it was undone (finding 1, tried).
2. **Sink matches the person's messages by their words, not by an id.** After Stop in a Pi chat, that can put the wrong steered message back in the queue and lose the right one (finding 2, tried).
3. **The LiteLLM set on the server is a second road for one brand,** spread over about 15 files, with a key question the owner dropped on 2026-12-16 but the spec still asks for (finding 3).

Also: the fence that should keep harness names out of the rest of Sink misses dsh in about 25 files (finding 4).

These findings do have to change before Sink goes public: 1, 2 and 3 (for 3, at least the owner's decision).

## 2. Findings

### 1. Undo turn works while the reply's subagents still work, and once the agent goes on, the reply forgets it was undone

- **Kind:** A (and B: three rules for "is this chat working")
- **When:** Before public (wrong results: the reply shows changes that are gone, and offers Undo for them)
- **Harm:** Claude Code (and Pi) can end a reply while a subagent keeps working in the background; the Sidebar shows the chat as working. Undo turn is still offered and goes through. When the subagent is done and the agent goes on by itself, the reply comes back without its "undone" mark, lists the files as changed again and offers **Undo turn** again, though the files were already put back. What the subagent changes after the Undo is not in the turn's list either: the reply's files are worked out only when it first ends (`server/src/sessions/turns.ts:347-354`, skipped for a reply that goes on). `CHAT.md` says: "**Undo turn** is grayed out while the session is working" and "After **Undo turn** … the turn's reply shows that the turn was undone."
- **Where:** the server's check, `server/src/sessions/turns.ts:16-28` (`undoableTurn` looks only at `sm.activeTurns`, not at `sm.background`); the screen's, `web/src/components/FilesChanged.tsx:10-16` (`activeTurnId || signs.working`, not `signs.agentsWorking`); `undoTurn` (`turns.ts:30-68`) marks only the saved list, and when the agent goes on, `applyFollowup` (`turns.ts:191-232`) carries on with the turn and saves it again; I didn't follow exactly which copy wins, only that the mark is lost (proof below). The same narrower rule ("working" without the background agents) is used for the Stop keyboard shortcut (`web/src/App.tsx:320-324`, while the Composer's Stop button counts them, `web/src/components/Composer.tsx:435-445, 745`) and for Git's **Write message** (`web/src/components/GitPanel.tsx:497-509`). The wider rule is `works()` in `web/src/lib/session-works.ts:5-6`, used by the Sidebar and the Panel tabs. About ten places write their own version (`grep -rn "signs.working ||" web/src`).
- **Proof:** [tried], certain. Fake Sink (`SINK_FAKE_RESUME_MS=60000`), a Claude Code chat with the message "files resumes" (the fake edits four files, ends its reply, keeps a background subagent, and goes on by itself after 60 s). While the session said `agentsWorking: true`, `POST /api/sessions/<id>/turns/<turn>/undo` answered with the undone turn and the created files were gone from disk. After the agent went on, `GET /api/sessions/<id>` showed the same turn with `undone` unset, `canUndo: true` and all four files listed without `undone`; the Undo preview then listed all four as "already undone".
- **Smallest fix at the cause:** one rule for "the chat works" in `shared/` (its reply runs, or its background agents do), used by the server's Undo check and every screen place, and Undo refused while it is true. Small (one pull request). Making the resumed turn keep `undone`/`canUndo` from the saved copy is then not needed for this path, but worth a test.
- **What the fix could break:** Git's Write message and the Stop shortcut would wait for background subagents too; for Stop that matches the Composer's button. Local models: Pi also goes on after its subagents (`continuesAfterTurn`, `shared/src/harnesses.ts:97`), so the same rule covers it; nothing is taken away.

### 2. After Stop in a Pi chat, the wrong steered message can go back to the queue, and the right one is lost

- **Kind:** A
- **When:** Before public (small: it loses the person's own words, without a sign)
- **Harm:** You steer two messages into a working Pi chat and press Stop before Pi has read the first one. Sink puts a message back in the queue, but it can pick the wrong one: the one Pi already took goes back (and is sent a second time with the next message), and the one Pi never got disappears. Its bubble stays in the chat as if Pi had read it. It happens when the later steered message has a picture or file and its words are the start of the earlier one's words (or it has no words at all, such as a picture alone).
- **Where:** `server/src/sessions/queue.ts:146-182` (`requeueUndelivered`), the match on line 161: `item.text === message || (item.attachments.length > 0 && message.startsWith(item.text))`. The messages come from Pi's `clear_queue` answer in `server/src/connectors/pi/connector.ts:1081-1092`. Pi gets a steered message as the text that `buildUserPromptPayload` builds (`server/src/connectors/pi/events.ts:212-253`): the words, then any file's content; a picture adds nothing to the text.
- **Proof:** [tried], certain. The test in part 7 steers "fix the bug", then "fix" with a file; Pi gives back only "fix the bug". The queue gets "fix" instead. The loop goes from the newest steered message backwards and takes the first one whose words are the start of what Pi gave back, and every text starts with "" (a picture alone). Nothing in the tests covered `steer_undelivered` before (searched `server/test` and `web/test`).
- **Smallest fix at the cause:** remember on each steered item the exact text the connector sent (Pi's `message`), and match only on that, exactly. Small (one pull request).
- **What the fix could break:** nothing else uses this match. It doesn't touch local models beyond Pi's Stop.

### 3. LiteLLM set on the server is a second road for one brand of server, kept alive through about 15 files after the owner dropped its key question

- **Kind:** C (and B: two saved copies of one address)
- **When:** Before public (once others set `LITELLM_BASE_URL`, taking it out breaks their setups)
- **Harm:** Every provider in Sink works one way, except the LiteLLM that the server's settings name. That one has its own key (from the server, not Settings), its own "is this address allowed" file, its own **Waiting for your OK** state that the gateway, the provider checks, the plan usage and Write message each have to respect, its own address that is also kept as a second copy in `settings.litellm.baseUrl`, and its own rules for Reset and Import. Each new provider feature must think of it again, and it already needed its own fixes several times: review A finding 2 (Reset), review A re-check 2 (asked before the OK), review M3 finding 3 (chat text sent before the OK). The docs disagree about whether it should exist: `docs/WORK/HANDOVER.md:87` says the owner dropped the key-address question on 2026-12-16, but `docs/NEW DOCS/PROVIDERS.md:50` still requires it, and review M3 finding 3 was fixed in it on 2026-12-19. The owner's own rule is "no code for one brand of model server".
- **Where:** `server/src/config.ts:229-230`; `server/src/litellm.ts` (whole file; the class that also holds the model gateway and every harness's provider list is called `LiteLLMManager`); `server/src/litellm-key-address.ts`; `server/src/provider-settings.ts:137-160` (`withOldView` copies the provider's address into `settings.litellm.baseUrl`); `shared/src/providers.ts:94, 105, 221-275` (`oldLiteLLMPath`, `setByServer`, `withOldLiteLLMAddress`, `oldSettingsFromProviders`); `server/src/provider-store.ts:139, 209, 285-292, 314, 386, 429-432, 593, 668`; `server/src/store.ts:159, 288-290, 385, 465, 2141, 2159-2160, 2250`; `server/src/app.ts:142-158`; `server/src/routes/harnesses.ts:262`; `server/src/routes/settings.ts:42`; `server/src/settings-validation.ts:94` (`litellm.baseUrl`, which no screen sends any more); `server/src/model-gateway.ts:36-40, 549`; `shared/src/settings-file.ts:34-41, 291-301`; `shared/src/litellm-status.ts`; `web/src/components/settings/ProviderCard.tsx:373-433, 610-621`; `web/src/components/settings/ProvidersSettingsSection.tsx:167`; `web/src/components/SettingsModal.tsx:1314`. The settings group named `litellm` also holds Codex's and Pi's default models and Claude Code's roles (`shared/src/settings.ts`), which have nothing to do with LiteLLM.
- **Proof:** [read], certain about the shape; the earlier fixes are named in `SINK-STATUS.md` (lines 1898, 2209) and `DECISIONS.md` (1020-1027, 1143, 1155, 1456).
- **Smallest fix at the cause:** first the owner decides (the docs disagree). If the road goes: a LiteLLM is added in Settings → Providers like any own server, with its key typed there; `LITELLM_BASE_URL`/`LITELLM_API_KEY` go from the compose file and `DEPLOY.md`; the key-address file, `oldLiteLLMPath`, `setByServer`, `settings.litellm.baseUrl` and `withOldView` go; the class gets a name for what it does (the harnesses' providers and the gateway); the settings group gets another name, with a reader for old files. Medium (two or three pull requests). If it stays, at least `HANDOVER.md` must stop saying it was dropped.
- **What the fix could break:** the owner's own VPS uses `LITELLM_BASE_URL` today, so the owner re-adds LiteLLM by hand once (the owner prefers that to transition code, per the project notes). Local models: LiteLLM is how the owner reaches them, so their models must be checked again after the move; nothing about them is taken away, LiteLLM stays a normal own server.

### 4. The check "only harness code knows harness names" passes, while dsh is built into about 25 other files

- **Kind:** A (a check that doesn't do what its name says) and B
- **When:** Only if someone works there anyway (a second harness with its own page, or a change to dsh)
- **Harm:** `AGENTS.md` fence 1 says that outside the harness code Sink asks what a harness can do, never which one it is, and `server/test/boundaries.test.ts` reports zero exceptions. But the test only finds `=== 'dsh'` and `case 'dsh':`. The screen and the server name dsh in other ways: a `dsh` row in the Sidebar, a `dshOpened` field on every saved project, a dsh port, proxy and page, dsh keyboard shortcuts, and a separate "active dsh project" in the screen's state. A harness trait for exactly this exists (`ownPage`, `shared/src/harnesses.ts:17, 107, 155`) but the Sidebar doesn't use it. Facts about what dsh and Pi send are also copied into the screen's words (`ModelAbilities.tsx:103-106`), next to the real rule in `server/src/connectors/dsh.ts:120-143`; if dsh changes, the note goes wrong without any test noticing. Two old tables in `web/src/lib/theme.ts` name a harness `claude-code`, which no harness is called.
- **Where:** `server/test/boundaries.test.ts:64-67` (the pattern); `web/src/components/Sidebar.tsx:259-261, 649-675`; `web/src/components/ChatPanel.tsx:1345`; `web/src/state/store.tsx:342, 350` (and 35 more dsh names there); `web/src/components/settings/ModelAbilities.tsx:103-106`; `web/src/components/settings/model-roles.ts:4-7`; `shared/src/types.ts` (`dshOpened`); `server/src/app.ts` (30 dsh names), `server/src/dsh-proxy.ts`, `server/src/config.ts`; `web/src/lib/theme.ts:13, 37-55, 259-263` (unused tables with `claude-code`). Counted with `grep -oiE "\bdsh[A-Za-z]*\b|[A-Za-z]+Dsh[A-Za-z]*"` outside `server/src/connectors/` and `shared/src/harnesses.ts`: 25 files.
- **Proof:** [read], certain. The test's pattern is on line 66; `Sidebar.tsx:259` (`shownIds.includes('dsh')`) and `ModelAbilities.tsx:103` (`shown.includes('dsh')`) don't match it.
- **Smallest fix at the cause:** widen the test to any quoted harness name outside the harness code (with a known list for what is there today, as the other fences do), let the Sidebar row and the Chat place ask `ownPage`, and let the levels note come from the harness table. Small for the test and the note; the rest shrinks the known list over time.
- **What the fix could break:** nothing for the person. Local models: no.

## 3. Smaller things

- **"An approval mode" is saved twice per chat:** `Session.approvalMode` (Ask or Auto) and `Session.permissionModes` (the harness's own groups). A change of the permission modes updates the first (`server/src/sessions/send.ts:687-702`), a change of `approvalMode` alone doesn't update the second (`server/src/sessions/session-ops.ts:38-49, 123-125`). The screen only ever sends permission modes, so today only the API can make them disagree; connectors read both (`server/src/connectors/claude/connector.ts:642-650`). [read]
- **The four background-agent records:** `Turn.agents`, `Turn.waitsForAgents`, `Session.signs.agentsWorking` and `sm.background` all say "its subagents still work", and are cleared in different places (`server/src/store.ts:725-735`, `server/src/sessions/turns.ts:366`, `server/src/sessions/background.ts`). Finding 1 is what comes of the screen and the server each picking a different one. [read]
- **Each setting's rules are written four times on the server:** the default (`shared/src/settings.ts`), the check of a change (`server/src/settings-validation.ts:86-176`), the change itself (`server/src/store.ts:2049-2145`) and the reading of the saved file (`server/src/store.ts:346-467`), plus the labels of Export and Import (`shared/src/settings-file.ts`). They agree today: a test I wrote (changed twelve settings, started a second store on the same folder, compared) passed, so I removed it. A setting added to three of the four and forgotten in the file reader would be lost at every restart; no test would say so. [tried]
- **Git's Write message is a second door to the providers,** beside the gateway, with its own copies of the "waiting for OK" and "offline" checks (`server/src/git-panel.ts:1160-1215`, `server/src/commit-message-model.ts`). It is Core's own use, so that is allowed; its function is still called `generateCommitMessageViaLiteLLM`. [read]
- **dsh's light color is not the one in the harness table:** `shared/src/types.ts:66-71` says dsh is `#0F766E` in light, but the screen works light colors out with its own table, which only knows Pi, Codex and Claude Code (`web/src/lib/theme.ts:43-47, 204-207`), so dsh shows `#2E7369` and an added harness `#5E687B` instead of `#5B6472`. The `light` values in the shared table are read by nothing. [tried: ran `darkenForLightMode` on both colors]
- **Token counts are kept in whole UTC hours** (`server/src/token-usage.ts:56-58`), and the Usage Panel adds up "today" from local midnight (`web/src/components/UsagePanel.tsx:80-95`). In a time zone with a half hour (India, parts of Australia, Newfoundland), up to half an hour of tokens lands on the wrong day. [read, possible]
- **The settings group named `litellm`** holds Codex's and Pi's default models and Claude Code's roles (`shared/src/settings.ts`; `SECTION_LABELS.litellm` is 'Models' in `shared/src/settings-file.ts:68`). Part of finding 3. [read]
- **One test checks how the code is written, not what it does:** `server/test/group2-rules.test.ts:374-379` looks for the line `const textToSend = draft.text;` in `Composer.tsx`. The same file tests `loadCodexBaseInstructions` (`codex-rpc.ts:563`), which Sink itself never calls; the path Sink runs is `ensureCodexConfigToml` (`codex-rpc.ts:722-748`). [read]
- **The protocol file describes requests nobody uses as types:** `WorkspaceProgramAbandon`, `WorkspaceProgramSignal`, `WorkspaceProgramStop` (`shared/src/workspace-protocol.ts:298, 346, 352`); both sides build those bodies by hand (`server/src/workspace/client.ts:591-617`, `workspace/src/program-routes.ts`). The same for `CreateProjectRequest`, `OpenFolderRequest`, `RemoveProjectRequest`, `ReorderProjectsRequest`, `SendTurnRequest` in `shared/src/types.ts`. The signal's comment still says "process group", though Stop uses control groups now. [read]

**Code nobody uses.** Searched the whole repository (tests, `docs/`, `docker/`, `.github/`, styles, the Pi add-ons, the agents' commands) for each name; "only its test" counts as unused. Every server address and every message between server and screen is used: I listed the 167 addresses in `server/src/routes/` and the 34 kinds of server messages, and each is called or handled by the screen, the agents' commands or GitHub.

| Where | What | Used by |
| --- | --- | --- |
| `server/src/agents/config-files.ts:152` | `updateHarnessJsonFile` | nothing |
| `server/src/provider-checks.ts:546` | `listedLimits` | nothing |
| `server/src/connectors/codex-rpc.ts:563` | `loadCodexBaseInstructions` | only `group2-rules.test.ts` |
| `server/src/connectors/codex-rpc.ts` | type `CodexModel` | nothing |
| `shared/src/modules.ts:240` | `isModuleId` | nothing |
| `shared/src/providers.ts:18` | `HARNESS_FORMATS` | nothing |
| `shared/src/themes.ts` | type `ThemeColorRole` | nothing |
| `shared/src/types.ts` | `CreateProjectRequest`, `OpenFolderRequest`, `RemoveProjectRequest`, `ReorderProjectsRequest`, `SendTurnRequest`, `SessionSignType` | nothing |
| `shared/src/workspace-protocol.ts:298, 346, 352` | three request types | nothing |
| `web/src/lib/theme.ts:13, 37, 51, 259` | `BuiltinHarnessId` with `claude-code`, `DEFAULT_HARNESS_COLORS`, `DEFAULT_HARNESS_SHORT_NAMES`, `getDefaultHarnessColor` | nothing (the real table is in `shared/src/types.ts`) |
| `web/src/state/module-runtime.ts:37` | `getRegisteredModuleHooks` | nothing |
| `web/src/state/workspace-events.ts:89` | `composerInsertRefTopic` (a message channel nobody sends on or listens to) | nothing |
| `web/src/lib/plan.ts:4` | `currentPlan` | only `step4-panels.test.ts` (the Panel uses `currentPlanState`) |
| `web/src/lib/phone-layout.ts:28` | `isPhoneViewportWidth` | only `step6-phone.test.ts` |
| `workspace/src/path-lock.ts:92` | `lockedPathCount` | nothing |
| `web/src/components/ApprovalCard.tsx:98` | type `ApprovalCardProps` (a second name for `SinkApprovalCardProps`) | nothing |

No whole file is unused. About 350 more names are exported but only used inside their own file; that is harmless and I didn't list them.

**Code that reads what an older Sink saved** (not unused; for the owner to decide when it can go, since there is one install today):

| Where | Reads | Written by |
| --- | --- | --- |
| `server/src/limit-holds.ts:101-103, 200+` | `limit-holds.json` version 1 | the Sink of 2026-12-20 |
| `server/src/sessions/turns.ts:494-530` | `limitVerdict` on a chat | the Sink of 2026-12-20, before `limit-holds.ts` |
| `server/src/store.ts:317-345` | Claude Code roles kept per provider | before M3 (2026-12-19) |
| `shared/src/layout/migrate.ts:991+` | layout version 1 | before batch C (2026-12-07) |
| `web/src/state/phone-preferences.ts:30-34` | one phone model for one harness | the first phone Settings |
| `server/src/connectors/pi/permissions.ts` | `PI_OLD_RULE_MODES` | an older Pi rules file |
| `server/src/store.ts:461`, `oldStatsTypes` | Server Stats types on providers | before step 12 (2026-12-15) |

## 4. Choices I would look at again

None. I looked at "always the newest harness versions" (`latest` in `package.json:35, 38` and `server/package.json:14`), but the image is built with `npm ci` from `package-lock.json` (`Dockerfile:19, 31, 34`), so one commit always gives the same Sink library versions, and the harness programs themselves follow the Install and Update buttons, as `DECISIONS.md` (line 1031) explains. I found no harm today in the other choices made on purpose.

## 5. How deep I went

| Part | Depth | How well it is built |
| --- | --- | --- |
| 1. Chats (send, queue, steer, stream, approvals, stop, compact, resume, helpers) | Read closely: `session-manager.ts`, `sessions/turns.ts`, `queue.ts`, parts of `send.ts`, `helper-chats.ts`, `limit-holds.ts`, `transcript-merge.ts`, the connector event types; tried Undo with a background subagent in the fake Sink. Connectors only looked through. | Careful, with every edge written down; the weak spot is that "the chat works" and "the person's message" have several records, joined by hand (findings 1 and 2). |
| 2. What Sink saves, settings | Looked through: `store.ts` (settings reading and changing, start repair), `settings-validation.ts`, `provider-settings.ts`, `token-usage.ts`, `limit-holds.ts`; one round-trip test. | Sound and defensive; each setting is written in four places (part 3). |
| 3. Workspace | Looked through: `workspace/src/server.ts`, `files.ts` (saves, renames), `program-routes.ts`, `server/src/workspace/client.ts`, `cgroup.ts`, the protocol file. | Good: one clear door, every answer checked, saves and renames done the standard way. Nothing found beyond unused types. |
| 4. Providers and models | Read closely: `litellm.ts`, `litellm-key-address.ts`, `model-gateway.ts` (routing and the model-name rewrite), the LiteLLM parts of `provider-store.ts` and `store.ts`, Write message; looked through `provider-checks.ts`. | The gateway and the key rules are well made and in one place; the server-set LiteLLM is a second road (finding 3). |
| 5. The screen and the phone | Looked through: `web/src/state/` (store, drafts, layout sync, phone preferences), Composer, Sidebar, Settings next to Phone Settings, theme. | The phone shares the Chat, the Composer and the settings parts with the computer, and keeps only what the spec gives it; "is working" is worked out about ten times (finding 1). |
| 6. Layout | Looked through only: file sizes, the saved record's versions, `layout-sync.ts` (save with revisions, conflicts). | The parts I saw are sound; I didn't read `edits.ts`, `EditLayoutContext.tsx` or `SectionFrame.tsx`. |
| 7. Between the parts | Read closely by script: every server address against its callers, every kind of server message against the screen, every export against its users, the fences against the code. | Clean: no address or message is unused; the only gap is the harness-name fence (finding 4). |

## 6. Unproven, and what I didn't get to

- **The same text matching as finding 2 in how chats are joined.** Sink keeps its own copy of each chat and joins it with the harness's own copy, first by ids, and where one side has none, by the person's words; with an attachment, "starts with" or "ends with" is enough (`server/src/transcript-merge.ts:10-24, 151-171`). I tried it with a throwaway test on `mergeImportedTurns`: a Pi chat where "fix" with a file never reached Pi, then "fix the bug" did. With Pi's turn ids on both sides (what Sink keeps today, `pi/rpc-events.ts:247-255`) it joins right. Without them (a copy where the id never came) Pi's answer to "fix the bug" lands under "fix". I couldn't settle how often a Pi turn lacks its id today, so it isn't a finding; the fix in finding 2 (match exactly) would suit this place too.
- **Approval mode twice** (part 3): I didn't find a path from the screen that makes the two disagree.
- **Half-hour time zones** in the token counts: read only.
- **The connectors themselves** (Claude Code, Codex, Pi, dsh, ACP) I only looked through; earlier reviews and the nightly real-agent check cover them more closely.
- **Layout code** (`shared/src/layout/edits.ts`, `migrate.ts`, `web/src/components/layout/`): not read closely, and the Panel matrix wasn't run.
- **No browser test was run**; the fake Sink was used through its addresses only.
- **What I didn't look up online:** none of the findings depends on how an outside tool behaves, except finding 2, which uses Pi's `clear_queue` answer as Sink's own code reads it (`pi/connector.ts:1081-1090`); I didn't check Pi's newest documentation for it.

## 7. Failing tests

### `server/test/audit2-steer-requeue.test.ts` (finding 2)

Command: `node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/audit2-steer-requeue.test.ts`

```ts
// Audit (Claude 2): a Stop that hands back a steered message Pi never took puts the right one back in the queue.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueuedMessage, Session, Turn } from '@sink/shared';
import { requeueUndelivered } from '../src/sessions/queue.js';

test('a steer Pi never took goes back to the queue, not another one that starts the same', () => {
  const session = { id: 's1', queuedMessages: [] as QueuedMessage[] } as unknown as Session;
  const file = { id: 'a1', name: 'notes.txt', kind: 'file' } as never;
  const turn = {
    id: 't1',
    workItems: [
      { id: 'w1', type: 'steer', text: 'fix the bug', attachments: [], createdAt: '1' },
      { id: 'w2', type: 'steer', text: 'fix', attachments: [file], createdAt: '2' },
    ],
  } as unknown as Turn;
  const sm = {
    store: { getSession: () => session, upsertSession: (s: Session) => s },
    broadcast: () => {},
    persistTurn: () => {},
  } as never;
  // Pi's clear_queue gave back only the first steer: Pi had already taken the second one.
  requeueUndelivered(sm, { sessionId: 's1', turn } as never, ['fix the bug']);
  assert.deepEqual(
    session.queuedMessages.map((q) => q.text),
    ['fix the bug'],
    'the message Pi never got is back in the queue',
  );
});
```

Failure:

```text
not ok 1 - a steer Pi never took goes back to the queue, not another one that starts the same
  error: |-
    the message Pi never got is back in the queue
    + actual - expected
      [
    +   'fix'
    -   'fix the bug'
      ]
```

### Steps in the fake Sink (finding 1)

1. `SINK_FAKE_RESUME_MS=60000 node --import tsx server/test/fake-server.ts /tmp/sinkcheck-fake 3191`, sign in as the fake's admin.
2. `POST /api/sessions` with the project `demo-project`, harness `claude`, text `files resumes`. The fake edits four files, ends its reply, keeps a background subagent and goes on after 60 s.
3. About 10 s later, `GET /api/sessions/<id>`: `activeTurnId` is null and `signs.agentsWorking` is `true` (the Sidebar shows it working). The turn has 4 changed files and `canUndo: true`.
4. `POST /api/sessions/<id>/turns/<turn>/undo`: accepted; the files the turn made are gone from disk.
5. After the agent went on (60 s), `GET /api/sessions/<id>`: the same turn now has `undone` unset, `canUndo: true`, and lists the 4 files without `undone`. `GET …/undo` (the preview) lists all 4 as "already undone".

What happened, as expected by the spec: step 4 should be refused ("grayed out while the session is working"), and after step 5 the reply should still say it was undone.
