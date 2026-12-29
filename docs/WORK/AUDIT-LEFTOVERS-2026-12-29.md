# Leftover code and old docs: what must go before public, and what can wait (2026-12-29)

The cleanup part of review D, on `master` at `2d699e5`. **A report only: no program code was changed.** The owner picks.

**In short:** no leftover code stands in the way of going public. Three things do, and all three are about the move to the new repository, not about code. Two small new things can wait. Everything else that was found is already decided or on a list.

"Must be fixed before public" means only this: something private or a password becomes public, a license or rule forbids it, people could lose work or agents could reach what they shouldn't, or a stranger can't install Sink or get a first answer.

**[tried]** = run or measured here. **[read]** = followed in the code, the docs or GitHub's docs only.

## Must be fixed before public

| Nr. | What | Size |
| --- | --- | --- |
| 1 | **Take GitHub's jobs off the VPS and the home server** [read]. All four workflow files still run there. In a public repository a stranger's pull request can change those files and so run its own code on the machines (`docs/CI-RUNNER.md`, "Safety"). In a new repository without those machines the jobs would wait for ever, and no image would be built. So: GitHub's own machines in the workflow files, and never connect the VPS or the home server to the public repository. Known: it is the first step of "Going public", step 14. | small, 1 pull request (488) |
| 2 | **Strangers must be allowed to download the images** [read in [GitHub's docs](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility), 2026-12-29]. A public repository doesn't make its images public: each of the three (`sink`, `sink-workspace`, `sink-https`) is set to public by hand, and that can't be taken back. A new repository also may not write to images that belong to the old one until it is added under each image's **Manage Actions access** with the role **Write**. Without both, `docker compose up` fails for everyone else. | clicks on GitHub, about 10 minutes |
| 3 | **The install guide and its links must fit the public repository** [read]. `docs/INSTALL.md` still says "Not public yet". The links and image names count on three things: the name `ThatMingo/Sink`, the branch `master` and the file name `compose.playground.yaml`. If all three stay, only the "Not public yet" box goes. If one changes, these change in the same pull request: `compose.playground.yaml`, `docs/INSTALL.md`, `docs/KEEP-RUNNING.md`, the help pages `README`, `agents-box`, `phone` and `problems`, `web/src/lib/guides.ts`, and the tests that name them. | small, goes with the new repository |

**About number 2, are there private things in the old images?** Making an image public also shows its older versions, as far as GitHub's page tells (it knows only one setting for the whole image). What went into them was checked in the full history: only the program and, later, the help pages, never the notes. The home address of LiteLLM left the code on 2026-12-05, two days before the first image. No other private address and no home folder of the Mac was found in what the images are made from. The images themselves could not be opened from here.

**Recommended: keep the name, the branch and the file name today.** Then nobody's address breaks. The nicer file name `compose.yaml` can come later.

## Can wait: new

| Nr. | What | Size |
| --- | --- | --- |
| 4 | **Colors and corners that point to names that don't exist** [tried: the names are empty in the running Sink]. In File Explorer the letter **U** (new file) has no color, though `DESIGN.md` ("Colors") gives it `git-added`, the green; the letter for a conflict has none either (`FileExplorerPanel.tsx:102,105`). In Settings → Models some boxes ask for corners of 8 and 14, which `DESIGN.md` ("Corners") doesn't have, so they are square (`ModelLimitsTable.tsx:186,288,328`, `ModelAbilities.tsx:63`). | small, 1 |
| 5 | **One wrong sentence in `DEPLOY.md`,** "Updating Sink", step 2: the images are built "only for ARM". Both kinds are built since 2026-12-18. | tiny, with number 1 |

## Already decided or already on a list

The first version of this report had these as findings. They were then compared with the design docs, `DECISIONS.md` and the lists in `SINK-STATUS.md` (2026-12-29), and are no findings of this check:

| What | Where it stands |
| --- | --- |
| The spec's words from Mac app to web app | "Going public", step 14 |
| Old notes, and `SINK-STATUS.md` and `DECISIONS.md` getting shorter | "Parked for later", "Long files". The old notes are removed, the list is below |
| Unused code, `turn-deltas.ts` and the old Ask/Auto value | `SINK-STATUS.md`, the list of the logic audit of 2026-12-27. More names for it are below |
| Code that reads what an older Sink saved | On purpose (`DECISIONS.md`: going back to an older Sink keeps working; logic audit, part D) |
| Copying to the clipboard written more than once | Looked at in the logic audit, part D: no harm, left as it is |
| The LiteLLM steps in `DEPLOY.md` | Put there on purpose; `PROVIDERS.md` points to them |
| Dockhand named in a message and a help page | Only an example ("in Docker, in Dockhand for example") |
| Three tests that need Node 24 | Known, `SINK-STATUS.md`, 2026-12-28 |

### Old notes

**Removed on 2026-12-29, the owner's yes.** They are still in the history of the private repository `Sink-private`.

- **In the main folder:** `PROGRESS.md`, `AUDIT-QWEN.md`, `design-qa.md` (its links are broken too).
- **In `docs/WORK`, folders:** `OLD`, `design-gen` with `design-gen.tgz` (the same again, packed), `design-pending`, `phone-title-screenshots`.
- **In `docs/WORK`, files:** all `*-CANDIDATES.md`, all `SANDBOX-*.md`, `DESIGN-HANDOFF.md`, `DESIGN-SYSTEM-AUDIT.md`, `DESIGN-SYSTEM-ROLES.md`, `HANDOFF-2026-11-28.md`, both `HARNESSES-REDESIGN-*.md`, `SPEC-AUDIT-2026-11-22.md`, `STEPS-PROPOSAL.md`, `Sink-product-docs-audit.md`, `TRIM-2026-11-28.md`, `PARKED.md`, `TODO.md`.

**These stay:** the plans M2 to M6, all `REVIEW-*`, `SINK-ARCHITECTURE.md`, `SPILLAGE-PLAN.md`, `STOPPING-PROGRAMS.md`, `WALL-PLAN.md`, `ASK-ANY-AGENT-PLAN.md`, `local-models` and `ds-gen`: comments in the code or other notes point to them.

No program code pointed to the removed notes; they were about 5 MB of the 6.3 MB in `docs/WORK`.

### Unused code, for the list of 2026-12-27

How it was checked: every name declared in `shared`, `server`, `web` and `workspace` was looked up in all program code, then in the tests, and the names below were read one by one. Local models, the phone, each harness and the Pi add-ons are part of that search. Taking them out changes nothing a user can do.

- **Server:** `updateHarnessJsonFile`, `listedLimits`, `CodexModel`, `getAuthenticatedUser`, `listRunningTests`, `hasWarmProcess` in all four connectors, `subagentsLoaded`, `initializeInfo`, the call of `connector.undoTurn` (no harness has one), the address `POST /projects/:id/refresh`, the address `GET /terminal/shells/:shellId/buffer`, and the file `server/src/types/yazl.d.ts` (left behind when zips moved to the workspace service; the type check passes without it [tried]).
- **Screen:** the old `Sidebar` around the Projects Panel (`Sidebar.tsx:1338`, its comment says "Legacy"), `uploadFsFiles`, `getDefaultHarnessColor`, `DEFAULT_HARNESS_SHORT_NAMES`, `getRegisteredModuleHooks`, `composerInsertRefTopic`, `getOpenPaths`, `hasUnsavedLocalDraft`, `NOT_CENTERED_ICONS`, and the styles from before Dockview (`global.css`, from `sink-panel-freeze` to `sink-resize-handle-h`) with `sink-phone-stats-models`.
- **Shared and workspace:** `isModuleId`, `HARNESS_FORMATS`, `ThemeColorRole`, `SessionSignType`, five request types in `types.ts`, three in `workspace-protocol.ts`, the fields `sendOnRateLimitReset`, `nativeActions` and `canRetry`, and `lockedPathCount`.
- **Used only by their own test:** `loadCodexBaseInstructions`, `clearSessionDraft`, `fileVersions`, `currentPlan`, `isPhoneViewportWidth`, `getSplitDisplayWeights`. Removing them means removing or moving those tests, so the owner has to say yes to that apart (`AGENTS.md`, "Protect test coverage").

## Looked at, and fine

- **Nothing built in for one owner** in the program: no home address, no Mac or PC model names, no LiteLLM address. Names such as Strata and oMLX are in a list of known model servers that fits anybody's.
- **The help pages and guides match the screen:** every section of Settings they name exists, and the button names were searched in the code. All links between the docs lead somewhere, except in `design-qa.md`.
- **`latest` in `package.json`** looks loose, but the images are built from `package-lock.json`, so one version of Sink always has the same libraries.

## How it was checked

A search by script for unused names, styles, server addresses and settings; a search for text such as "older Sink" and "legacy"; every link between the docs; the names in the help pages against the code; the full Git history of what goes into the images. All unit tests: on Node 22 as root, only 5 known ones fail: 2 that fail as root, and 3 that need Node 24, where they pass.

**Not checked:** a real install by a stranger from the public repository (it doesn't exist yet), the images on GitHub, and every sentence of the 23 spec pages against the code. Licenses, private details in the notes, ease of use and version numbers are other people's parts today. Security, reliability, logic and speed had their own checks (2026-12-24 to 2026-12-27) and were not repeated.
