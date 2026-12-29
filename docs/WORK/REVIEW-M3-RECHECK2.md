| Re-check item | Status on master 1f4d245 | What I observed |
|---|---|---|
| Critical · Pi removes personal providers | **Partly fixed** | The original three survived unchanged. Cleanup still deleted my own provider in a fresh folder. |
| High · Queue missing after refusal | **Fixed** | Once the reply ended I typed and pressed Queue. One turn, one waiting message on desktop and phone. |
| Medium · Claude news between turns | **Partly fixed** | The program clears its refusal and an existing idle queue goes. A message added just afterwards can still wait two days. |
| Medium · Wrong account in Usage | **Partly fixed** | Unknown to named and different labels passed. Two successful sign-ins with the same plan and no identity can share a late answer. |
| Medium · Frozen Workspace stays green | **Fixed differently** | Authenticated hello is a sound choice. The playground went from 200 to 503 in 3.008 seconds and back to 200 after resume. |
| Medium · Old Compose hides failure | **Fixed for current deployments** | Inspected the running command. Only the image supplies it. Old pasted files still need replacement as DEPLOY.md explains. The old address returned 200 during suspension. |
| Low · Broken provider list rewritten | **Fixed** | Null, array and missing field each stayed byte-for-byte unchanged. |
| Mac Run helper assertion | **Fixed** | Passed on Mac and Linux. The Mac check now reads process state with ps. |
| Linux idle Terminal Stop timeout | **Fixed** | Passed with required control groups in about 1.29 seconds. The test checks family membership and then the process itself. |
| Linux family list missing one sleep | **Fixed** | Passed with required control groups. The wait now requires both names. |

# Sink M3 second re-check

Reviewed 20fa321 through 1f4d245, including merges #268–272. **Keep automatic cleanup away from owner files.** The new Pi add-on works on its own. The remaining migration can remove personal settings even on a machine where an older Sink never ran.

## Critical · Pi removes personal settings on first use

**Reproduced** with the real Workspace and tidy function on Mac. In a new Pi folder create models.json with this content and run a Pi check or the tidy directly.

```json
{"providers":{"litellm":{"baseUrl":"https://example.invalid/v1","api":"openai-completions","apiKey":"$LITELLM_API_KEY","models":[{"id":"mine","name":"mine","contextWindow":45678}]}}}
```

My provider disappeared from the active file. A copy was available. In a combined run I also added a provider called `__proto__` and one called `mine`. Only mine survived, although the removal list named only litellm. For comparison, the original three names with model id my-model, name My model and no key all survived.

**Finding 4, design and one copying error.** server/src/connectors/pi-models-config.ts:176–196, 241–249. The check accepts any address and arbitrary values for allowed model fields, even an absent models list. No history proves who wrote it. Copying names into an ordinary object also loses the special name above. More fingerprint rules cannot establish authorship. Leave this migration to an explicit owner decision. The separate add-on already gives Sink priority.

## Critical · A backup can overwrite an earlier copy

**Reproduced.** Take the exact text of a file eligible for cleanup. Create `models.json.before-sink-tidy-<first 12 hex digits of SHA-256 of that text>` with different notes in it. Run the tidy. My notes were replaced with the input file. This can also happen after editing a backup and retrying an unfinished migration.

**Finding 4, wrong save operation.** server/src/connectors/pi-models-config.ts:252–260 and server/src/agents/config-files.ts:68–81. The helper replaces different content and even attempts replacement after a read error. A backup should be created exclusively. Only an identical verified copy is reusable.

## Critical · Cleanup deletes files by name alone

**Reproduced** in the dedicated Pi subfolder. Before the first provider write, put personal notes in `sink-providers/providers-0123456789abcdef.json`. Start with an empty provider list. My file disappeared without a backup. This requires putting a matching name inside Sink's own folder.

**Finding 4, design.** server/src/connectors/pi-models-config.ts:101–142. The filename pattern is the only evidence. The list of files in use belongs to one running Sink. A second Sink sharing the folder can also remove the first one's file before Pi reads it. That ordering is inferred. Keep temporary files private to the run that owns their lifetime. The add-on reads once at startup, so removal after registration does not undo that registration.

## Critical · A Codex profile can disappear on the next start

**Reproduced** with the real configuration writer, a temporary isolated Codex home and the repository's fake Codex binary. Put `[profiles.personal]` followed by `model="my-model"` on the next line in config.toml. Run ensureCodexConfigToml with a successful native model lookup. The entire profile disappeared. This concerns Sink's managed Codex home, which the generated file labels as managed. I saw no write to the Mac's normal Codex home.

**Finding 4, pre-existing design.** server/src/connectors/codex/processes.ts:69–75, server/src/connectors/codex-rpc.ts:683–686, 731–759. Sink regenerates the whole standard settings file, even if it already contains personal settings. Separate the generated launch settings from any persistent editable home. The new ownership rule has not reached this path.

## High · Claude says work can resume but the next message waits

**Reproduced at the handler level.** Finish a weekly refusal with a future reset and an empty queue. Deliver allowed while idle, then type a message. The program's refusal became null. The shared Composer rule still returned Queue. Following the server path, the first message arms the old reset again. Steer remains available to send immediately. I did not wait out the reset.

**Findings 8 and 9, design.** server/src/sessions/program-news.ts:22–32 discards the clearance if no message waits or if the turn is still active. The latter window includes waiting for changed files at sessions/turns.ts:280–291. The saved refusal drives web/src/components/Composer.tsx:525–527, server/src/sessions/queue.ts:196–202 and turns.ts:372–402, including after restart. The save race is inferred. Preserve the historical reply and make the current wait end durably when the newer verdict arrives. Both screens and the server need that same decision.

## Medium · An unnamed second login can inherit the first person's Usage

**Reproduced** with HarnessSignIns, PlanLimitsAsker and ReportedLimits and simulated login replies. Read signedIn true, account Pro, no identity. Start Refresh. Complete another successful Log in returning Pro without signing out first. Resolve the old weekly answer at 72%. Generation stayed at 1 and Usage showed 72%. Changing the label from Pro to Max dropped the answer.

**Finding 16, integration error.** server/src/harness-sign-ins.ts:141–143, 331–344 only signals a changed account for different serialized answers. server/src/sessions/sign-ins.ts:59–65 therefore never calls the new identity rule in server/src/usage.ts:43–50 for the second login. A successful new login without confirmed identity must end the previous generation even when its label repeats. Ordinary polling is a separate event.

## Medium · A retired program can release a queue

**Reproduced with simulated program state and the actual Claude and program news handlers.** Give an idle program retired true, oldLogin false and a session with a future refused reset and a waiting message. Deliver allowed. Sink called the queue drain. A program retired for an update can still speak for that chat. I did not establish a live delivery after replacement.

**Finding 9, missing ownership check.** server/src/connectors/claude/connector.ts:959–963, sdk-messages.ts:44–47 and server/src/sessions/program-news.ts:12–32. Login retirement is checked, update retirement is not. Current session ownership should determine which program can release work. Usage news also gets the generation at receipt here.

## Medium · Mac health test fails even though overlapping callers share a check

**Reproduced** on Mac Node 26.15. Run npm test, then just server/test/health.test.ts with the repository's test imports. Line 122 counted four connections in the suite and two in isolation, expecting one. Linux Node 24 passed. In three separate instrumented trials, three simultaneous calls returned false together with one hello and one HTTP request each trial.

**Test design, finding 17.** server/test/health.test.ts:104–122 counts accepted sockets. That does not measure how many hello requests Sink issued. server/src/workspace/host.ts:54–59 shares a pending promise. Count calls and received requests separately. I could not explain the extra connections in the failing process, so this is not evidence that Sink sent four probes.

## Low · Pi can hide the name collision warning

**Reproduced.** Complete a tidy in an empty folder. Add sink-personal to models.json with the same shape as the first example, using `$SINK_PROVIDER_KEY_PERSONAL`. Configure Sink provider id personal. The names helper returned empty names and clashes. Separately, real Pi listed only Sink's model for a shared provider name.

**Finding 4, slip.** server/src/connectors/pi-models-config.ts:288–300 still excludes supposed legacy entries after cleanup is finished. server/src/connectors/pi/connector.ts:106–119 then has no warning to show. The documented precedence is accurate. The card should describe names actually present.

## Low · Run still assumes the shell has finished within 800 ms

**Code inspection only.** Delay reporting shell exit beyond 800 ms after the helper writes its process number. server/test/program-life.test.ts:118–128 reads the exit code after a fixed pause. The helper can be alive while the shell result is still in transit. This is the same timing assumption as the old Terminal test. Wait for the observable exit result with a deadline. Both runs passed.

## Checks that held up and limits of this review

- Mac Node 26.15 and Linux Docker Node 24 used npm ci and npm run build. Linux ran through .github/ci/in-cgroup-box.sh with SINK_WORKSPACE_CONTAINMENT=required. Linux had 1,085 passes, 56 skips and zero failures. Mac had 1,063 passes, 77 skips and the one failure above. Boundary tests, lint and format check passed. The previously intermittent changed-files check also passed. No Linux survivor observed in the exercised Stop and restart cases. No new unguarded server test read of Linux process files found.
- Two simultaneous tidy calls in one Sink preserved an edit injected immediately before the conditional save. An injected failed save returned waiting and left the input unchanged. The separate Pi add-on and per-content files are justified for simultaneous starts. The automatic migration and sweep add avoidable ownership problems.
- Real Pi listed models and chatted through the test gateway to a local stand-in. The generated entries use gateway addresses and variable names. I checked the ordinary test data flow and existing gateway tests only. No live secrets, hostile-agent credential testing or independent security assurance. I found no comparable whole-file rewrite in the Claude or ACP paths inspected. This was not an exhaustive audit of every harness.
- Desktop Chromium passed all eight queue-at-limit browser checks. Chrome phone emulation at 375, 393 and 430 pixels in light and dark modes showed Queue and kept one waiting message with one turn. Screenshots captured locally. Saved queue restart and overdue reset tests passed. I traced manual Steer. No physical phone, live Claude account, real clock change or extended sleep test.
- Built the Sink image locally, reused the unchanged firewall image and ran an isolated playground. Inspected the command, suspended only the Workspace and resumed it. The public failure body gave only a generic state. Authenticated hello checks compatibility as well as responsiveness. It cannot certify every program launch. DEPLOY.md explains the old override and SINK-STATUS.md parks automatic recovery. I did not wait for all Docker retries, run a sustained load test, deploy to the VPS or run two live Sinks against one folder.
