| Previous finding | Status at 20fa321 | Evidence and limits |
|---|---|---|
| 1 · Stop all | Fixed for the original case | Linux tests stopped a detached helper after the command ended, including one Core had forgotten. See the separate Terminal observation below. |
| 2 · Returned key | Unverified independently | Existing header and stream regression checks passed. |
| 3 · Changed address | Unverified independently | Existing final contact check passed. |
| 4 · Pi file erased | Partly fixed | Unreadable files, syntax errors, concurrent changes and a missing file passed. Two other ways to overwrite user settings remain below. |
| 5 · Shared program user | By design | Documented in DECISIONS.md and DEPLOY.md. No independent isolation assessment. |
| 6 · Pass after exit | Fixed for the tested lifecycle | Exit before output closes and failure to start both ended the pass in tests. Reconnect replayed the three events in order. No independent credential testing. |
| 7 · Shared live passes | By design | DECISIONS.md explicitly includes this in the shared-user decision. |
| 8 · Weekly queue | Fixed differently | Two days, a month, restart and overdue reset passed. Rebuilding the wait from the saved turn avoids another saved clock. The screen still has a separate gap below. |
| 9 · Claude verdict | Partly fixed | A newer overall verdict wins during work. The same verdict can be ignored between turns. |
| 10 · Same model name | Fixed for tested names | Claude route names distinguish providers. Tests covered a name shared with a sign-in model and ambiguous reply labels. |
| 11 · Stop during start | Fixed | Linux cancellation, timeout and abandoned start tests passed with the two-step start. |
| 12 · Startup cleanup | Fixed differently | Linux held-lock and released-lock tests passed. SINK-WEB.md line 74 documents automatic cleanup. Failure to clear remains log-only as agreed. |
| 13 · Pass location | Unverified independently | Existing format and forwarding tests passed. |
| 14 · Model spelling | Fixed for tested formats | Exact outgoing name, Google prefix and local list checks passed. |
| 15 · Upload and error size | Fixed for exercised cases | Large error and interrupted upload tests passed. No sustained load test. |
| 16 · Account mix-up | Partly fixed | Different known labels work. Unknown and indistinguishable labels still mix reports. |
| 17 · Health | Partly fixed | A missing Workspace gives 503. A frozen one still gave 200. Old Compose files override the new check. |

# Sink M3 recheck

Compared 526902a through 20fa321 on master, including the Usage Panel change. “Fixed” refers to the closest case run. The existing suite provides regression evidence only. This is a functional review. It excludes hostile-agent vulnerability discovery, credential extraction and attempts to bypass access controls.

## Critical · Pi can delete a provider you added yourself

**Reproduced with the real Pi writer and Workspace on Mac.** In a fresh models.json I added the same personal provider under three names, `mine`, `litellm` and `sink-personal`. Each had baseUrl `https://example.invalid/v1`, api `openai-completions` and one model with id `my-model` and name `My model`. I ran ensurePiModelsJson with no Sink providers. Only `mine` survived. A Pi check can run this writer without the owner editing any provider.

**Cause — finding 4, design.** server/src/connectors/pi-models-config.ts:84–103 and pi/connector.ts:100. Sink assumes it owns every entry with the old name or prefix. A perfectly current file passes the new save check. There is no record that Sink created either entry. Keep generated settings separate or track which entries Sink actually wrote, including during upgrades. An ambiguous old entry belongs to the owner until identified.

## High · After a refusal there is no way to queue the next message from the Composer

**Traced on desktop and phone, no browser run.** Let a turn finish refused with two days left. Wait until work has stopped, then type a new message. The button says Send. Pressing it starts another attempt immediately. A message already queued during work can wait correctly. CHAT.md:86 also allows a new message to be queued while limited.

**Cause — finding 8, missing screen behavior.** server/src/sessions/turns.ts:299, web/src/components/Composer.tsx:447–451 and 1371–1384, web/src/state/store.tsx:1520–1533, web/src/components/PhoneShell.tsx:264 and server/src/sessions/send.ts:293–308. Both screens decide whether to queue from active work. Only the queue title uses the reset rule. Make the same wait state available when choosing Queue, preserving deliberate manual sends.

## Medium · Claude can change its answer between turns and Sink misses it

**Reproduced in the actual message handler with simulated events.** With an active turn send a rate_limit_event with status rejected, rateLimitType seven_day and resetsAt two days ahead in seconds. Clear activeTurn, then send allowed. The weekly refusal remained. Sending allowed during a turn cleared it. Sending rejected while idle then left it empty. A later plain refusal can therefore inherit the wrong time or have no time for the queue. I did not establish how frequently live Claude delivers this ordering.

**Cause — finding 9, inconsistent ownership.** server/src/connectors/claude/sdk-messages.ts:27–43, 613–619 and 850–864, turn-state.ts:232–245. A turn filter discards the update before it reaches the program that owns the refusal. Apply the overall verdict at program level even between turns. A second table of verdicts would duplicate Claude's decision.

## Medium · A late Usage answer can follow the wrong account

**Reproduced with PlanLimitsAsker and ReportedLimits.** Start a refresh before an account is known, set the current account to B, then resolve the earlier request with a weekly bar at 92%. B showed 92%. Starting with known A or signed-out instead left B empty, although the check still said “answered”. This was a simulated change during a request, without a live login. Separately, two Claude status replies containing only loggedIn true and plan Pro yielded the same account identifier. Changing Pro to Max changed it.

**Cause — finding 16, design.** server/src/usage.ts:37–45, 80–87, 104 and 183–188, server/src/connectors/claude/sign-in.ts:31–39. Unknown ownership is accepted across changes. A plan alone cannot identify a person. Tie outstanding work to a sign-in generation and only retain history across generations for a confirmed identity.

## Medium · Docker says healthy when the Workspace cannot answer

**Reproduced in the freshly built playground.** Once healthy, suspend only its Workspace process for six seconds. Its process state was stopped. GET /api/health returned 200 with ok true immediately and again after six seconds. I resumed the process and confirmed it was running. No Workspace request can be processed while suspended.

**Cause — finding 17, design.** server/src/workspace/host.ts:34–40 and local.ts:128–130 use the last startup result and presence of a child. A bounded round trip to the existing Workspace health route (workspace/src/server.ts:158–159) would check responsiveness without starting a program.

## Medium · An old deployment can keep the old green light

**Verified by comparing files, no old VPS deployment.** Keep the Compose file from 526902a and update only the image. Its explicit health command still calls /api/auth/status. server/src/routes/auth.ts:24–31 answers even without a Workspace. This overrides Dockerfile:310. docs/DEPLOY.md:34–36 correctly tells owners to replace pasted files, but an old file can hide the very failure the next step tells them to look for.

**Cause — finding 17, duplicate instructions.** Let the image own the command and have Compose set the timing. For existing installs verify which address is actually checked before relying on green.

## Low · A broken provider list can be silently rewritten

**Reproduced** with the same Pi writer and no configured providers. With `{"providers":null}` it saved `{"providers":{}}` without reporting the problem. server/src/connectors/pi-models-config.ts:92–95 treats explicit null as absent before validation. This is a local finding 4 slip. Only a missing field should take the empty default.

## Test failures that need watching

The full Linux run failed server/test/review-m2-stop-everything.test.ts:126. After simulated idle closure the background process number still appeared alive after five seconds. The test cleaned up, so I cannot distinguish live work from an exited process awaiting collection. **Five isolated repeats passed.** I would investigate this before treating Stop as fully verified. server/src/terminal.ts:527–543 starts stopping asynchronously. The test checks a process number rather than the final family state.

workspace/test/programs.test.ts:1068 saw one expected sleep command instead of two. It stops waiting once it counts three processes, potentially before both commands have their final names. Five isolated repeats passed. Neither failure proves a permanent survivor.

## What held up and what remains open

- The shared settings writer serializes changes, checks the content it read and retries conflicts. This addresses concurrent edits. It cannot determine ownership of individual settings.
- The separate exit, output close and final cleanup events are justified. The Linux tests demonstrated both orders of helper output release and replay. No evidence that this is over-built.
- The saved queue rule rechecks the latest turn and live queue at each wake, in steps of at most an hour. A manual validation failure leaves the wait in place. The Usage Panel timer reads cached data. Opening and Refresh ask existing chats. Version 1 limits are discarded on read. The role migration test agreed with DEPLOY.md on LiteLLM priority.
- Mac Node 26.15, npm install and build passed. npm test had 1,042 passes, 2 failures and 77 skips. The Run helper assertion at server/test/program-life.test.ts:136 failed again in isolation before Stop. The changed-files check at step4-changes.test.ts:303 passed on rerun. Lint, formatting check and repository boundary tests passed.
- ARM Linux Docker, Node 24, clean npm ci, build and the CI control-group wrapper with containment required. 1,063 passed, 2 failed and 56 skipped. Both images built. The isolated playground became healthy and logged a control group per program. The public health response contained no project details. Test stack removed.
- No live provider, real accounts, phone or desktop browser session, old VPS, independent forced lock-holder death, repeated concurrent Stop all during starts, physical sleep or clock change. No independent security sign-off. No code changes.
