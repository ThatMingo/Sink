# Spillage cleanup plan (batch C)

Written 2026-12-07; **approved by the owner 2026-12-07**, built step by step. Written against `master` at f0a5853, with the two open pull requests in mind: PR 60 (batch A: checks on GitHub, images, safer deploy) and PR 61 (batch B: real logout, Sign out other devices, slower guessing, no framing). Sources: `SINK-STATUS.md` plan item 5, the audit `docs/WORK/AUDIT-2026-12-07.md` (findings 1, 3, 8, 17, 20) and a fresh read of the code.

**Nothing here starts without the owner's OK.** Batches D and E are named only where this plan prepares them.

## Summary for the owner

"Spillage" means code sitting in places it doesn't belong. Sink works, but some parts reach into each other, which makes bugs hard to find and fixes risky. I found four kinds:

1. **Layout sizes are worked out in three places.** Dockview draws the Tiles and sections, but Sink's own older sizing code still runs next to it, and part of the Containers is still drawn the old way, with its own resize handles.
2. **The layout code knows two Panels by name.** Settings and Edit Layout get special treatment inside the code that should treat every Panel the same. That breaks your rule "every Panel behaves the same".
3. **Harness names are checked all over the place.** About 70 lines outside the harness code ask "is this dsh?", "is this Pi?", "is this Claude Code?". Adding or changing a harness means hunting for all of them.
4. **Huge files.** The Pi connection is 4,600 lines in one file, the Settings window 3,400, and five more files are over 2,400.

There is also a fifth thing that matters for **batch D**: Sink starts agent programs from **more than 20 spots in 10 files** (chat harnesses, Terminal, Run, Test, installs, updates, version checks). To wall the agents off from Sink's secrets, every one of those starts has to go through one door. So one step of this plan builds that door, without changing what anything does.

**The plan: 16 small pull requests in 6 steps.** Each one keeps Sink working exactly as before (no new features, no visible changes), runs the tests, and updates `SINK-STATUS.md`. No new packages.

1. A **fence check**: an automatic test that writes down today's spillage and fails if anyone adds more. Each later step shrinks the list.
2. **One door for starting agent programs.** This is the step that **sets up batch D.**
3. **One table of what each harness is like** ("has its own page", "can take images"…), replacing the scattered name checks.
4. **Layout:** one place for sizes, no Panel names in the layout code, the old drawing path removed.
5. **Split the huge server files** into one file per job.
6. **Split the Settings window** into one file per section.

My recommendation: do them in this order, and **let batch D start as soon as step 2 is merged**, because steps 3 to 6 don't touch the same code as D. That saves weeks. If you'd rather keep "D after all of C", nothing in the plan changes except the waiting.

One thing I found that you'll need to decide **before D** (not now): Sink loads part of Claude Code (its "SDK" library) **into Sink itself**, from the folder the agents can change. Once agents run as a separate user, that would still let an agent slip code into Sink. The fix is small (Sink uses its own copy of that library; agents can still install and update the Claude Code program itself), but it means that library updates come with Sink updates instead of with **Update** in Settings → Harnesses. Details under "Notes for batch D".

---

## What I found, with places

Line numbers are on `master` f0a5853.

### A. Layout: three sizing engines and two drawing paths

- `shared/src/layout.ts` (3,220 lines) is two things in one: the **saved layout record** and the edits on it (drop a Panel, hide a Tile, reveal a Panel: good, and it belongs in `shared`), plus **pixel rules** (`CONTAINER_CONSTRAINTS`, `MIN_FLOATING_SIZE`, `PANEL_COLLAPSE_HYSTERESIS_PX`, `clampFloatingRect`, split-weight math).
- `web/src/lib/layout-sizing.ts` has a second set of pixel rules (`sectionMinimum`, `containerMinimum`, `fitWorkspace`, `sectionFlex`, `ICON_FOOTPRINT`, `EDIT_LAYOUT_CONTROLS_WIDTH`).
- `web/src/components/layout/dockview/DockGrid.tsx` has the third (`expand`, `shareOut`, `buildLayout`, `applySizes`, `readSizes`): the one that really decides Tile and section sizes now.
- `SectionLayout.tsx` draws a Container or a Floating **either** through Dockview (line 453) **or** with its own flexbox and three hand-built resize handles (`startResize`, `resizeSpacerPair`, `resizeBarPanel`, lines 260–440). Two code paths for the same job, each with its own size rules.
- ~~Dead weight~~ **Corrected in step 4a:** this line was wrong. `findTileById`, `reclaimSplitWeights`, `FLOATING_Z_BASE`, `FLOATING_Z_MAX`, `MAX_TILE_DEPTH` and `isPlaceableItemId` are used inside `shared/src/layout.ts` itself (my first check only looked at other files). `reclaimSplitWeights` is real app math (used by `updateSplitWeightsByIds`, which the Tiles use). Only `getSplitDisplayWeights` is used by tests alone, and it tests that same math, so it stays. `ROADMAP_PANEL_IDS` is an empty list that `PANEL_IDS` is built from.
- Floatings are drawn by Sink (`FloatingsLayer.tsx`), not as Dockview floating groups. That is fine and stays (the owner accepted Dockview's way for the 9 differences in `LAYOUT-DOCKVIEW.md`, none of which needs this changed); it only needs its size rules in the same one place.

### B. Layout code that knows Panels by name

The `PANEL_REGISTRY` already describes each Panel (`iconOnly`, `chromePanel`, minimum sizes…). These places skip it and ask for a Panel by name instead:

- `SectionFrame.tsx:199` (Settings icon size 20), `:206-211` (clicking Settings opens Settings, clicking Edit Layout enters Edit Layout), `:442-444` (`isEditLayoutSolo`, `isSettingsSolo`), `:451`, `:658-671`, `:682-711` (a whole separate drawing branch for "Settings alone in the Sidebar or Right Bar"), `:139` (Sidebar and Right Bar remove Panel padding, a Container rule written inside the Panel frame).
- `SectionLayout.tsx:73, 83, 363`, `PanelIconPopup.tsx:160` (Edit Layout counts as "one size" and is 44 wide).
- Found by the fence test (step 1): `SectionFrame.tsx:329, 399, 409, 554` (more Edit Layout cases) and `shared/src/layout.ts:1131` (the View Panel's compact size, kept only for View). Step 4b covers these too.
- `layout-sizing.ts:44` (room for Edit Layout's controls), `:122` (Settings gets a fixed 57 px in Edit Layout).
- `EditLayoutContext.tsx:742` (Settings and Edit Layout don't get a popup anchor).
- `PanelRegistry.tsx:635-880` picks each Panel's content by name. That is its job (it *is* the list of Panels), so it stays.

### C. Harness names checked outside the harness code

The harness code (`server/src/connectors/`) is where harness differences belong. Outside it:

- **"Is this dsh?"** (dsh has its own page instead of chat sessions): `web/src/state/store.tsx:551, 570-574, 1407-1412, 1557-1583` (34 mentions in all), `Sidebar.tsx:258, 280, 747-759`, `ChatPanel.tsx:922, 1275`, `Composer.tsx:485`, `App.tsx:559-562`, `BreadcrumbPanel.tsx:34`, `SettingsModal.tsx:3338-3370`, `PhoneShell.tsx`, `PhoneProjectRows.tsx`, `server/src/session-manager.ts:549-553, 634-637, 1156`.
- **Other harness names:** `Composer.tsx:394-399` (which saved default model belongs to which harness), `shared/src/attachment-rules.ts:28-38` (which file types Claude Code and Pi accept), `session-manager.ts:93, 167` (`HARNESSES_THAT_CONTINUE = pi, claude`), `:434, 926, 1172, 2218`, `server/src/store.ts:897` (Codex title rule), `transcript-merge.ts:109-137` (Pi), `storage.ts:294` (Codex install folder), `litellm.ts:18-31` (where Codex's and Pi's config folders are).
- What's already right: `HarnessCapabilitiesCache` (Steer, Queue, images…) is a list of what each harness can do, reported by its connector. The checks above are mostly things that list doesn't have yet.

### D. Huge files

| File | Lines | What's inside |
|---|---:|---|
| `server/src/connectors/pi.ts` | 4,623 | install/update, finding the program, permissions add-on, reading Pi's session files, live events, approvals: one 3,000-line function from line 1583 |
| `server/src/connectors/claude.ts` | 3,426 | same mix for Claude Code (`claude-utils.ts` already took 2,000 lines out) |
| `web/src/components/SettingsModal.tsx` | 3,417 | every Settings section; Harnesses alone is ~900 lines (1423-2325). Appearance, Inference, Keyboard, Server Stats, Storage, Export/Import already have their own files in `settings/` |
| `server/src/session-manager.ts` | 3,310 | one class with 68 methods: sessions, turns, queue/Steer, approvals, importing harness transcripts, dsh |
| `shared/src/layout.ts` | 3,220 | see A |
| `server/src/connectors/codex.ts` | 2,607 | same mix for Codex (mapper and RPC already split out) |
| `server/src/routes.ts` | 2,591 | all 147 web addresses: projects (57), sessions (16), Run, Terminal, harnesses, Settings, Inference, files, auth… |
| `server/src/store.ts` | 2,415 | everything Sink saves |
| `web/src/state/store.tsx` | 2,237 | all screen state |
| `web/src/components/Composer.tsx` | 2,040 | the Composer |

### E. Where agent programs are started (for batch D)

Every place Sink starts a program that an agent can change or that runs agent-written code:

| What | Where |
|---|---|
| Pi | `connectors/pi.ts:3131` (spawn), `:701` (version check of a program in the agents' folder) |
| Codex | `connectors/codex-rpc.ts:1007`, version check `codex.ts:1543` |
| Claude Code | started by the Claude Agent SDK (`claude.ts:2486` `pathToClaudeCodeExecutable`), version check `claude.ts:866-874` |
| ACP harnesses | `connectors/acp-rpc.ts:93` |
| dsh | `connectors/dsh.ts:189` |
| Installs and updates (`npm install … @latest`, runs install scripts) | `claude.ts:2707, 2821, 2903`, `codex.ts:1815, 1916, 1975`, `pi.ts:3742, 3829, 3900`, `dsh.ts:148` |
| Terminal | `terminal.ts:353` (Python PTY helper starting the shell) |
| Run and Test | `process-runner.ts:395, 548` |
| Git Panel | `git.ts:43` (hooks are already turned off at `:41`) |
| Sink-only helpers (not agent code) | `storage.ts:42` (`du`), `process-runner.ts:150, 202` and `terminal.ts:251` (`ps`/`lsof` style listings) |

The environment each start gets is built in three different places (`connectors/env-allowlist.ts`, `terminal.ts:172-185`, `git.ts:109-121`). Harness config files are written into Sink's own data folder (`litellm.ts:18` `harness-home`: Codex's `config.toml`, Pi's `models.json`, dsh's overlay).

---

## Target structure

Where things should live when this plan is done. Only folders that change are shown.

```
shared/src/
  layout/            the saved layout record and the edits on it; no pixel rules
    types.ts           ids, LayoutState, sections, Tiles, Floatings
    panels.ts          PANEL_REGISTRY: every Panel and how it behaves (incl. the new fields below)
    edits.ts           drop, remove, hide/show, reveal, reorder, resize (writes weights only)
    migrate.ts         migrate, normalize, find problems, reset
    invariants.ts      computeLayoutInvariants (tests use it)
  harnesses.ts       ONE table of what each harness is like (see step 3);
                     the only place outside the connectors that may name a harness
web/src/
  layout/            (today components/layout/ + lib/layout-sizing.ts)
    sizing.ts          every pixel rule: minimums, icon footprints, Container and Floating limits
    DockGrid.tsx       the only code that turns weights into pixels for Tiles and sections
    …                  SectionFrame, SectionLayout, TileTree, FloatingsLayer: no Panel names
  components/settings/  one file per Settings section (Harnesses, Models, Chat, Notifications,
                        Modules, Layout, General join the ones already there)
server/src/
  agents/            THE door for every agent program (step 2)
    launch.ts          start a program: environment, folder, and (in batch D) which user
    install.ts         one install/update helper for all harnesses (npm, flags, output)
    paths.ts           where harness programs, harness config and the agents' home live
    env.ts             one environment allowlist (today's three merged)
  connectors/
    pi/  claude/  codex/   one folder per harness: install, program, transcript, events, approvals
  routes/            one file per area: projects, sessions, harnesses, run-test-terminal,
                     settings-inference, files-transfers, auth-phone, github
  sessions/          session-manager split: turns, queue-steer, approvals, transcript import
```

Rules that keep it that way (checked by the fence test from step 1):

- Outside `server/src/connectors/` and `shared/src/harnesses.ts`, no code compares against a harness name.
- `web/src/layout/` and `shared/src/layout/` never name a specific Panel; behaviour comes from `PANEL_REGISTRY`.
- Pixel rules live only in `web/src/layout/sizing.ts` and DockGrid.
- Only `server/src/agents/` may start a program (imports `node:child_process`), plus one small `server/src/sink-tools.ts` for Sink's own helpers (`du`, `ps`).
- No new file over 1,500 lines; the listed big files may only shrink.

---

## Rules for every step

- One pull request per step letter, into `master`, small. Moves first, then changes; never both in one PR.
- **Nothing visible changes.** If a step turns up a real bug, it goes on "Parked for later" or to the owner, not into the step.
- Each PR: `npm run build`, `npm run typecheck`, `npm test`, the browser tests named in the step, `SINK-STATUS.md` updated, `DECISIONS.md` where a choice was made, and the fence list shrunk.
- Layout steps also run the Panel matrix (split over 3 fake servers), `layout-browser`, the Edit Layout repeat cycles (enter, exit, re-enter, Save, reload, Reset; sizes and positions must stay the same) and the **Desktop unchanged** pixel check against `master`.
- Anything touching shared code that the phone uses gets the phone check (iPhone SE, 15, Pro Max; light and dark). Phone files (`Phone*.tsx`) only get the same mechanical replacement as the desktop, nothing else; Codex owns phone UI.

### Waiting on PR 60 and PR 61

- PR 60 adds the checks on GitHub. Step 1's fence test runs inside `npm test`, so once PR 60 is merged it runs on every pull request automatically. Step 1 can be written before that.
- PR 61 changes `routes.ts`, `app.ts`, `auth.ts`, `SettingsModal.tsx` and `shared/src/types.ts`. Steps 5a (split `routes.ts`) and 6 (split Settings) **wait until PR 61 is merged**, otherwise both PRs fight over the same lines. Step 3 touches `types.ts` lightly and only needs a normal update from `master`.
- Nothing else here touches what PR 60 or 61 change.

---

## The steps

Sizes are rough: S under 300 lines changed, M under 1,000, L more (mostly moved lines).

### Step 1. Fence check (S)

**1. Fence test.** A new unit test, `server/test/boundaries.test.ts`, in plain Node (no new packages), in the style of the existing `no-hardcoded-config.test.ts`. It reads the source files and checks the five rules above. Today's breaks go into a written "known list" at the top of the test, each with its file and the step that removes it. The test fails on anything **new**, and also when a known item is gone but still listed (so the list really shrinks). Also adds a short **code map** to `AGENTS.md` (which folder holds what, the five rules), per status item 5.
*Keeps working because:* no app code changes.
*Tests:* the new test, `npm test`.

### Step 2. One door for agent programs (sets up batch D)

**2a. The launcher, used by Terminal, Run and Test (M).** New `server/src/agents/launch.ts`, `env.ts`, `paths.ts`. `env.ts` merges the three environment allowlists into one, with the same results as today for each kind of start (the test compares them key by key). Terminal (`terminal.ts:353`) and Run/Test (`process-runner.ts:395, 548`) start through it. `paths.ts` takes over `getHarnessHomeRoot` and the harness folders from `litellm.ts`, unchanged.
*Tests:* `step5-terminal`, `step5-run-test-processes`, `terminal-browser.js`, Run and Test click-through.

**2b. Harness programs and version checks (M).** Pi, Codex, ACP and dsh spawn through the launcher. Claude Code too: the SDK takes a `spawnClaudeCodeProcess` option (checked in the SDK's own type file, version 0.3.337), so Sink can hand it the launcher instead of letting the SDK start the program itself. The `--version` checks of programs in the agents' folder go through the launcher as well.
*Tests:* `group4-harness-truth`, `step3-acp`, `step3-dsh`, `claude-plan`, `context-usage`, fake-server chats with each harness ("approve", "delegate", "usage"), `context-meter-browser`.

**2c. Installs, updates and Git (M).** *(Built: the npm runs already moved through the launcher in 2b, together with the version checks that share their helper; 2c merged the copies into `install.ts`.)* One `install.ts` replaces the ten copies of `npm install --prefix … @latest` in the four connectors, with the same arguments and messages. Git Panel commands (`git.ts`) start through the launcher too. After this the fence rule "only `server/src/agents/` starts programs" has no known breaks left.
*Tests:* install/update tests in `group4-*` and `step5-git`, Settings → Harnesses Update click-through on the fake server, Git Panel click-through.

**Batch D builds on 2c**: it changes only `launch.ts` (start as the agents' user), `paths.ts` (move harness config out of Sink's data folder) and the Docker setup, instead of more than 20 places.

### Step 3. One table of what each harness is like

**3a. The table and the server side (M).** New `shared/src/harnesses.ts` with one entry per built-in harness and a default for added ACP harnesses. Fields, named after what they mean, not after a harness:
- `hasChatSessions` (false for dsh: its own page) and `ownPage`;
- `continuesAfterTurn` (today `HARNESSES_THAT_CONTINUE`);
- `defaultModelSetting` (which saved default model it uses, today `Composer.tsx:394-399`);
- `attachmentTypes` (today `attachment-rules.ts`);
- anything else the replaced checks need (title rule, transcript merge rule, install folder).
The display names and colours (`DEFAULT_HARNESS_COLORS`, `harnessInfo`) move into the same file. Server side switches over: `session-manager.ts`, `store.ts:897`, `transcript-merge.ts`, `storage.ts:294`, `attachment-rules.ts`.
*Tests:* all unit tests, especially `group4-*`, `step3-dsh`, `slash-commands-kept`, `small-batch`.

**3b. The screen side (M).** `store.tsx`, `Sidebar.tsx`, `ChatPanel.tsx`, `Composer.tsx`, `App.tsx`, `BreadcrumbPanel.tsx`, `SettingsModal.tsx` (only the dsh lines; wait for PR 61 if it isn't merged yet) and the phone files read the table instead of names.
*Tests:* dsh page, blank chat with each harness, the default-model choice per harness, attachments (an image to Claude Code and to Pi), the phone check, **Desktop unchanged**.

### Step 4. Layout

**4a. One place for pixel rules (S, smaller than planned).** *Built 2026-12-07.* Checking the code showed that most size numbers in `shared/src/layout.ts` are the saved layout's **own limits**: Sink uses them when it checks and repairs a saved layout, on the server too (a Container's saved size between its minimum and maximum, a Floating's smallest size and keeping it on screen, how deep Tiles may nest). They stay in `shared`; moving them to the screen code would make the server depend on the screen. The one screen-only rule there (`PANEL_COLLAPSE_HYSTERESIS_PX`, when a Panel shown as an icon opens again) moved to `web/src/lib/layout-sizing.ts`. The fence test now lists the record's limits with a reason each, and flags any new pixel rule in `shared`. Nothing was deleted (see the correction in A). The move of `lib/layout-sizing.ts` into a `web/src/layout/` folder is left out: renaming folders gives no gain for the fences.
*Tests:* `layout-spec`, `group5-layout`, layout-browser 26/26, `tile-sizes-reload`, Panel matrix, **Desktop unchanged**.

**4b. Panel behaviour from the Panel list, not from names (M).** New `PANEL_REGISTRY` fields, for example `iconClick: 'popup' | 'open-settings' | 'enter-edit-layout'`, `iconSize`, `iconFootprint` and `editControlsWidth`; and a Container field `padsSections` for the Sidebar/Right Bar padding rule. Then `SectionFrame`, `SectionLayout`, `PanelIconPopup`, `EditLayoutContext` and `sizing.ts` read those fields, and the separate "Settings alone in a side Container" branch (`SectionFrame.tsx:682-711`) becomes the normal icon path with those fields. The numbers stay exactly what they are today.
*Tests:* `icon-layout` (499 checks), `panel-padding`, Panel matrix, Edit Layout repeat cycles, **Desktop unchanged** with Settings and Edit Layout in every Container and in a Tile.

**4c. One drawing path for Containers and Floatings (L, the riskiest step).** Find out which sections still use the flexbox path in `SectionLayout.tsx` and its three resize handles (most likely the Top and Bottom Bar rule "a section only grows into free room: a Spacer that fills, or empty space"). Then either move them onto DockGrid, or, if Dockview can't follow that rule, keep the flexbox path but move it into its own small file with its rules in `sizing.ts`, so there is still only one place for each rule. The step starts with a short written check (in the PR) of which of the two it is; if it's the second, that's said plainly.
*Tests:* everything from 4a and 4b, plus Spacer resizing in each Container, Top and Bottom Bar resizing, and a Floating with several sections.
*Done (2026-12-07), the second way.* The check: the Sidebar and Right Bar already use Dockview. The Top and Bottom Bars can't: their sections are as wide as their content (View grows with its Tiles) up to a limit, shrink from the left when room runs out, and only grow into free room; Dockview's grid needs a set size for every pane. Floatings could move onto Dockview, but their resizing would then feel different, which is a change of behaviour and not a cleanup; that stays an owner choice for later. So the flexbox path stays, with its three resize rules in their own file (`web/src/components/layout/section-resize.ts`), the Dockview conversion in `dockview/section-dock.ts`, and every size rule of a section tree in `web/src/lib/layout-sizing.ts`. The icon size (37), gap (4) and margin (4) were written in two files; now one.

**4d. Split `shared/src/layout.ts` (L, pure move).** Into the `shared/src/layout/` files in the target structure. `shared/src/index.ts` keeps exporting the same names, so no other file changes.
*Tests:* `npm test`, typecheck, layout-browser.
*Done (2026-12-07).* Six files: `types.ts`, `panels.ts`, `migrate.ts` (also the new default layout and the small copy helpers), `queries.ts` (finding things, labels; not in the plan's list, split off so `edits.ts` stays under 1,500 lines), `edits.ts`, `invariants.ts`. `layout.ts` stays as a short list of the public names, so every import keeps working; the same 154 names are exported. A few helpers that two files share are exported between the files but not from `shared`.

### Step 5. Split the huge server files (pure moves, one file each)

**5a. `routes.ts` (L).** After PR 61 is merged. One file per area under `server/src/routes/`, each starting with its login and path checks in plain view (audit finding 20 asks for exactly this). Same addresses, same order of checks.
*Tests:* `group4-http`, `group1-safety`, `logins-and-headers` (from PR 61), all unit tests, a click-through.
*Done (2026-12-07).* Eleven files in `server/src/routes/` (auth, bootstrap, projects, files, code-editor, git, sessions, harnesses, settings, processes, system) plus `context.ts` (the server's parts and the helpers made once per router). `routes.ts` keeps the sign-in check, the upload addresses, the 404 and the error handler, and calls the groups in the original order. Checked: the router has the same 150 addresses, in the same order, with the same handlers, before and after. Each file says at the top that every address in it is behind the sign-in check, and where the few open ones are.

**5b. `connectors/pi.ts` (L).** Into `connectors/pi/`: install and program, permissions add-on, session files, live events, approvals, the connector itself. No behaviour change; the long function becomes several small ones that share a state object.
*Tests:* `group4-harness-truth` (Pi parts), Pi on the fake server ("approve", "delegate", "question", "compacting"), `subagent-fold-browser`.
*Part 1 done (2026-12-07), split in two PRs to keep each small.* Part 1 moved the helpers outside the connector into `connectors/pi/` (types, permissions, install, events, session-files); `pi.ts` went from 4,623 to 3,126 lines and exports the same names. One real fix needed by the move: the files that find Pi and its add-ons look for them from the connectors folder, as before (they moved one folder down). Part 2 splits the connector itself (about 3,000 lines in one function) into parts that share one state object.
*Part 2 done (2026-12-08).* The connector function is now seven files in `connectors/pi/` that share one object (`runtime.ts`): models, rpc, subagents, approvals, rpc-events, processes, and `connector.ts` (what the rest of Sink calls). Each part's functions are listed in a typed interface, so the parts can call each other through the shared object. `pi.ts` is 47 lines. Cut by a script; calls between parts became `pi.name(...)`, nothing else was retyped.

*5c part 1 done (2026-12-08).* `claude.ts` is 32 lines; its parts are in `connectors/claude/` (types, runtime, sdk-loader, models, probes, turn-state, sdk-messages, processes, connector), sharing one object as Pi's do. Part 2 splits `claude-utils.ts` (2,020 lines of helpers) the same way as 5b part 1.
*5c part 2 done (2026-12-08).* `claude-utils.ts` only lists names; its helpers are in `connectors/claude/` (sdk-types, format, diffs, tools, approvals, usage, session-files, plan).

*5d done (2026-12-08).* `codex.ts` is 23 lines; its parts are in `connectors/codex/` (types, runtime, capabilities, notifications, server-requests, processes, probes, connector), sharing one object as Pi's and Claude Code's do. `codex-rpc.ts` (1,343 lines) and `codex-mapper.ts` (1,482 lines) stay where they are; both are under the limit.

*5e done (2026-12-08).* `session-manager.ts` is 555 lines; the work is in `server/sessions/` (harnesses, transcripts, send, turn-events, turns, approvals, queue, session-ops, helpers). The class's members are no longer marked private, because the files in `sessions/` use them.

*Step 6 done (2026-12-08).* `SettingsModal.tsx` keeps the window, the section list, search and the shared state (`useSettingsModalState`, passed to each section as `s`); Harnesses, Models, Chat, Notifications, Layout and General are in `settings/` (HarnessesSettings, ModelsSettings, ChatSettings, NotificationsSettings, LayoutSettings, GeneralSettings). Modules already had its own file.

**5c. `connectors/claude.ts` (L)** and **5d. `connectors/codex.ts` (L)**, the same way, each with its harness's tests.

**5e. `session-manager.ts` (L).** Into `server/src/sessions/`: turns, queue and Steer, approvals, transcript import. The dsh lines are gone after step 3.
*Tests:* all unit tests, `group3-losing-work`, phone send/retry/Stop checks, `chat-scroll-switch-browser`.

### Step 6. Split the Settings window (M, pure move)

After PR 61 is merged. Harnesses, Models, Chat, Notifications, Modules, Layout and General each get their own file in `web/src/components/settings/`, like the sections already there. `SettingsModal.tsx` keeps the window, the list of sections and Save.
*Tests:* every Settings browser test (`appearance`, `keyboard`, `inference`, `server-stats`, `storage`, `export-import`), a click through each section, **Desktop unchanged** of each section.

### Not in this plan

- `web/src/state/store.tsx`, `server/src/store.ts` and `Composer.tsx` are big too, but after step 3 they lose their harness checks, and splitting them is not needed for D or E. Put on "Parked for later" for after D and E.
- Swallowed errors (audit 19) are batch E.
- Browser tests in `npm test` and a code style checker (audit 17) are separate; the style checker needs new packages and the owner's OK.

---

## Notes for batch D

Not decisions, just what this plan found that D will need. D gets its own plan and the owner's OK.

1. **Claude Code's SDK runs inside Sink.** `claude.ts:560-590` loads `@anthropic-ai/claude-agent-sdk` from the harnesses folder (which agents can change) into Sink's own program; only if that fails does it use Sink's own copy. With agents as a separate user, an agent could still change that file and have it run inside Sink, as Sink. Recommendation for D: always load Sink's own copy (read-only after PR 60), and keep only the Claude Code program in the agents' folder, started through the launcher (2b). Cost: SDK updates arrive with Sink updates, not with **Update** in Settings → Harnesses. The owner decides this in D.
2. **Version checks and Git run agent-changeable things.** After 2b and 2c they go through the launcher, so in D they can run as the agents' user too. Git hooks are already off (`git.ts:41`), but a project's own Git settings can still name other programs, so running Git as the agents' user is safer.
3. **Harness config files** (`harness-home`: Codex `config.toml`, Pi `models.json`, dsh overlay) live in Sink's data folder today. Your rule says any agent may set up any harness, so D moves them to the agents' side; after 2a that's one line in `paths.ts`.
4. **Harness sign-ins.** You plan 2 Claude Code logins and 1 ChatGPT/Codex login. With all agents as one user (needed for your "any agent sets up any harness" rule), every agent can read every harness's login files. Where a harness lets its login live somewhere else or be passed in at start (to check per harness in D), the launcher from step 2 is where that would go.
5. **Audit finding 8** (installs run community code): after 2c every install goes through `install.ts`, so `--ignore-scripts` where safe, and installing as the agents' user, are one change each.
