# Sink local models — working investigation

## Investigation reset

For each lost local-model function, answer only these two questions.

1. **Was it removed on purpose?**
2. **Did a real technical blocker force its removal?**

Verify each answer independently. If the evidence is insufficient, say so.

---

## Earlier investigation — preserved as evidence

**Owner’s priority — 21 December 2026.** Local models are the primary reason for Sink. The owner estimates that roughly a third of the functions they relied on disappeared almost overnight. Treat this as a loss of core functionality. The fraction describes the owner’s experience. A count of model entries or checklist items cannot measure it. Keep M3 and Providers. Development stays paused. Judge recovery by what the owner can select, send, see and use with the local models.

**Question**  Which local-model functions did Sink lose, which still work, and what is the least Sink must do to restore them while keeping M3 and Providers?

**Status**  Read-only investigation. No fix approved or applied. This is separate from the product specification. [GitHub build reviewed](https://github.com/ThatMingo/Sink/commit/4729f9304fbdbac9ecd99e81847e15aebca9e33c) · [Before Providers](https://github.com/ThatMingo/Sink/commit/83a1b76fd19521746b6b1ec7478c067b63569924)

## Phase 5 — what disappeared together, 21 December 2026

**Correction to the original Phase 5 finding.** I incorrectly identified #180 as the switch. My first comparison supplied #179’s picker directly with a list its normal settings no longer supplied. That proved what the old code could do under artificial conditions. It overstated what a user could select. The corrected test below locates the change for the old LiteLLM picker at **#179**. Direct Provider entries already lacked effort choices. The first-message failure is separate. This does not date the VPS rollout or establish a cause for every reported loss.

### How much this affected actual use

I counted saved entries on the running VPS, matching each entry to its Provider and checking the Local models switch. This is a snapshot of Sink’s saved lists, not a count of physical models, successful generations or live browser selections. A single model can appear several times.

| Saved list | Local entries | With effort choices | With a context size | Other evidence |
|---|---:|---:|---:|---|
| Pi | 23 | **0** | 7 | Zero choices across all 636 entries |
| Codex | 23 | **0** | 7 | Zero choices across all 579 entries. Use own sign-in was Off when checked |
| Claude Code | 23 | **0** | 8 | 12 of 13 separate sign-in entries offered effort |

All three had 19 local entries with Qwen in the name, and one local entry marked offline. Four Providers had Local models on. Pi and Codex lists were saved on 21 December and Claude’s on 20 December. A missing size here means the saved picker entry lacks it. It does not show the actual working context. The Codex snapshot cannot diagnose a separate complaint about the signed-in picker.

**The old controls were heavily used.** I counted saved Qwen turns with the old Mac and PC route names in the base records of the VPS chats, without reading message text for this count. From 4–13 December, 202 of 206 Claude Code turns recorded an effort value. All 18 Pi and 10 Codex turns on those routes recorded one, counting Off. In the 39 Claude Code turns with Provider names on 17–20 December, four recorded a value. Those four were all Medium in one chat on 19 December, between signed-in turns that also recorded Medium. I did not apply later incremental history updates. The samples differ in date, model and session and exclude other naming schemes. They show what was recorded, not what the model applied or when a particular version was deployed.

### Corrected comparison through the settings each build hands to the harnesses

I read the current LiteLLM list with the historical reader. It found 22 entries. For the two loaded models, both formats reported thinking and images, with no context, output size or parallel tool details in these four entries. I gave the same four discovered records to the settings code in isolated copies of #178, #179 and #180. The test included a migrated LiteLLM Provider and a separate direct Provider as a control. I used temporary settings, no sign-in, no running harness report and no saved size overrides. Each build produced its own settings for the three pickers.

[#178](https://github.com/ThatMingo/Sink/blob/b4f525d/server/src/litellm.ts#L475-L506) passed four legacy entries and the address. [#179](https://github.com/ThatMingo/Sink/blob/fd81ee9/server/src/litellm.ts#L475-L508) passed zero and a blank address. #180 removed the legacy fields. These results cover the server handoff and picker construction. They do not reproduce the original installation or browser.

| Harness | #178 old LiteLLM group | #178 separate direct Provider | #179 and #180 both Providers |
|---|---|---|---|
| Pi | Off, Minimal, Low, Medium, High, XHigh | None | None |
| Codex | Low, Medium, High, XHigh | None | None |
| Claude Code | Low, Medium, High, XHigh, Max | None | None |

All three old groups supplied Medium as the default. #181 and #293 also showed zero choices in the separate Provider picker checks. The older code turned a yes/no answer into these different lists. A wholesale rollback would restore choices that have never been verified on the servers.

### Which changes mattered

| Date | What changed | Consequence |
|---|---|---|
| 10 Dec | [Pi #140](https://github.com/ThatMingo/Sink/pull/140), [Codex #141](https://github.com/ThatMingo/Sink/pull/141), [Claude Code #145](https://github.com/ThatMingo/Sink/pull/145) | Each added Provider entries with effort disabled. The older path still existed. |
| 15 Dec | [#179](https://github.com/ThatMingo/Sink/compare/b4f525d...fd81ee9) | Stopped supplying the old list and address to harnesses. The migrated LiteLLM entries now used the Provider path without effort choices. |
| 15 Dec | [#180](https://github.com/ThatMingo/Sink/commit/05e3228) | Removed the already disconnected group, running Pi and Codex list handling for it, Pi’s image and reasoning declarations, and [the model-specific image refusal](https://github.com/ThatMingo/Sink/blob/fd81ee9/server/src/sessions/send.ts#L25-L50). The latter had protected known text-only models. |
| 15 Dec | [#181](https://github.com/ThatMingo/Sink/commit/581582f) | Removed the old list reader, its 20-second allowance and saved-list handling. The replacement already used five seconds. Phase 1 documents how the new fallback differs. |
| 16–18 Dec | [#195](https://github.com/ThatMingo/Sink/pull/195), [#196](https://github.com/ThatMingo/Sink/pull/196), [#231](https://github.com/ThatMingo/Sink/pull/231) | The Workspace introduced the waiting limit, then Claude used that path. The [large-input test](https://github.com/ThatMingo/Sink/blob/8f7a838/server/test/workspace-client.test.ts#L186-L210) waits for an open connection. It misses precisely the startup case in Phase 4. |
| 19 Dec | [#257](https://github.com/ThatMingo/Sink/pull/257) and [#258](https://github.com/ThatMingo/Sink/pull/258) | Harnesses moved through M3. The missing choices were already reproducible in earlier builds. |

These dates are repository merges. They do not establish which day the VPS switched. The two faults can appear overnight if several changes reach a machine together.

### Pi really loses the picture

I tested the installed Pi with Sink’s [attachment builder](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/pi/events.ts#L212-L255), [generated Provider settings](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/pi-models-config.ts#L52-L68), its [Pi add-on](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/pi-extensions/sink-providers.ts#L19-L53), M3 and LiteLLM. Fresh temporary profiles, tools disabled, synthetic two-color images. The test capped output at 128 tokens after observing Pi’s request.

| Pi model details | What left M3 | What happened on both models |
|---|---|---|
| Current #293 | Text, zero images, no effort | Both servers returned success. Both models answered that the image was missing. |
| Same settings with only image input enabled | Text and one image, no effort | Both identified both colors in order on two different test pictures. Pi still showed Off. |
| Old model details manually supplied to today’s Pi add-on | Text and one image, Medium | Both identified the first pair correctly. |

In the first pass the test receiver deliberately blocked requests missing the image. I repeated with a different color pair, allowing those text-only requests through. That second pass produced the real missing-image answers. The omission happened inside Pi after it received the attachment and the text-only definition. This is independent of the large first-message failure. **For these two models the smallest verified change in the test was one image declaration.** No special image handling by M3 was needed. This says nothing about untested models.

### Codex kept more than its picker shows

For a controlled comparison I manually supplied the old model details to the historical list builder. I generated the old and current Codex lists using the same two local models and ran Codex 0.177.3 in temporary homes. I used [Sink’s image input](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/codex-mapper.ts#L49-L70) and the same automatic summary request as Sink. No signed-in account. I stopped the requests at M3, then separately forwarded the two current request bodies with a 220-token output cap through LiteLLM. No model actions ran.

- Old list, four effort choices, Medium by default. Current list, zero choices, default reported as None and no effort sent. Codex still reported image input and sent the image with **both** lists. Both models correctly identified the colors with the current request.
- Both lists produced an automatic summary request and allowed parallel calls in the outgoing request. The old generated list also had parallel calls set to false for these models. Their LiteLLM entries did not report support. There is no demonstrated loss of parallel execution here.
- The Mac stream included nonempty summary text. I found no summary text event on the PC in this pass. Both streams completed. This establishes a difference in returned events on this test, not whether Sink displays them or how consistently they appear.

### A hidden effort choice can survive a model switch

I checked the four exceptions above. All four completed on a Provider with Local models enabled. The chat started on a signed-in model at Medium and returned to a signed-in model at Medium. The saved sequence alone does not establish how Medium was chosen.

I reproduced a mechanism on **both #279 and #293**. I used the real Claude connector, Workspace, Claude Code and M3 with fixed test replies. In separate sessions I set a signed-in model name, applied an effort preference, switched to the local model and sent with no effort specified. This tests the connector’s memory. No account was used, no signed-in turn ran and no request went to a real model.

| Previous effort set in the connector | Main local request at M3 | Effort reported by Sink on completion |
|---|---|---|
| None | High | Empty |
| Medium | Medium | Medium |
| Low | Low | Low |

The smaller background request asked for High every time. Inspecting only that request would have missed the difference. [Switching the model](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/claude/connector.ts#L850-L885) leaves the previous choice in the connector. [Sending with no choice](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/connectors/claude/connector.ts#L561-L571) can pick it back up. The same local picker with no effort control can therefore lead to three different main requests. This establishes what left M3, not what the server honored. Verify a real switch through the screen and after restarting Sink before deciding what should persist.

### What recovery means

Keep M3 for routing, keys and access. Keep Providers as the source of approved models. Check the smallest fact each harness needs before adding anything to Sink. The first priorities are reliable delivery, including a large attachment on a fresh chat, and preventing a successful text-only answer from silently replacing an image question. Then verify effort choices against what each harness sends, the server applies and the chat records. Keep results separate for Pi, Claude Code and Codex.

No Sink files, deployments, saved settings or existing chats changed. The historical comparison used current server answers. The live harness checks used installed versions on the Mac. No browser, fresh subscription login, live dsh or ACP check. Still open are actual thinking display, context and compaction under load, the exact screen actions behind the four saved Claude exceptions and stability across model switches, reconnects and restarts.

## Phase 4 — the missing first message, 21 December 2026

**Reproduced before M3.** A large first message can fail while Sink is still connecting to Claude Code. Sink accepts the message into the chat, but its connection to the Workspace rejects the input. Claude keeps running without that message. The chat can look busy until Stop. This explains the two reported cases well. The original logs lack the input error needed to prove their exact cause.

### What the two saved chats had in common

I checked the saved turns again and compared them with LiteLLM’s request start records for 20 December (UTC). **Both first sends included large images. Both second sends had different text and no attachments.** They were separate turns after Stop. The second answer is no evidence that the first message got through.

| Route | First Send | Second Send | First matching LiteLLM Messages start |
|---|---|---|---|
| PC | 10:12:15.365 · JPEG 1,973,675 bytes plus 807 bytes of text attached | 10:17:27.511 | 10:17:28.502 (+0.991 s) |
| Mac | 19:23:28.834 · PNG 4,897,279 bytes | 19:25:31.321 | 19:25:32.187 (+0.866 s) |

No Anthropic Messages start was recorded during either first wait. The Mac chat’s third turn included a PNG of the same size and a text attachment. It completed. I checked metadata and compared text for equality in place. I did not copy the owner’s images or replay the prompts. LiteLLM’s database can miss unfinished requests. The timing supports the diagnosis without proving delivery or absence on its own.

### Why timing matters

1. [Sink prepares the image](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/connectors/claude/types.ts#L387-L415) as text for Claude. That makes it about a third larger. [Sink hands the message to the SDK](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/connectors/claude/connector.ts#L697-L732) before it knows the Workspace connection is ready.
2. [The program can already be running](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/workspace/child.ts#L175-L203) while the connection is still opening. Until [the Workspace greeting](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/workspace/live.ts#L249-L254), only 1,048,576 bytes **in total** can wait. That includes setup messages. This is not a file size limit.
3. [Once connected, Sink sends large inputs in pieces](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/workspace/live.ts#L363-L399). Before then, the entire waiting message must fit. When it does not, [the write fails](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/workspace/child.ts#L109-L125) after the initial handoff. In the failed tests Claude still produced startup output, but there was no matching user history or M3 request. Stop then reported “ProcessTransport is not ready for writing”. The Stop error is a consequence.

### Independent checks

- **Deployed build #279, Claude Code 2.1.337, SDK 0.3.334.** Separate offline container from the running image, with the installed Claude executable mounted read-only. Empty temporary homes. Real Workspace, Claude launcher and M3. Four short first messages reached M3 in 0.58–0.72 s. With replies deliberately held, all four appeared in Claude history and Stop succeeded. An initial test receiver misread the request bytes and triggered retries. Those runs were discarded and repeated with the corrected receiver.
- **Change only when input is supplied.** Synthetic PNGs matched the two original image byte counts. The smaller original was a JPEG. Immediate sends failed at the Workspace input in 191 and 57 ms respectively. The same sizes supplied after Claude’s first output reached M3 at 0.742 and 0.863 s. Stop worked. Large plain text also reproduced the failure. No model or LiteLLM was needed to trigger it.
- **PR #293, Mac, Claude Code 2.1.334, SDK 0.3.334.** The relevant Workspace connection, launcher, image preparation and M3 files are unchanged between the builds. Immediate image sends failed on all four routes. In separate fresh runs, waiting for Claude’s first output let the first prompt through. Both loaded models returned the requested answer directly through M3 and through M3 plus LiteLLM. PC took 1.13 and 1.00 s, Mac 2.86 and 3.31 s from test start. Tools disabled, 128-token cap. This checks delivery, not image understanding or relative speed.
- **Size control on #293.** A 1,048,115-byte first text message plus setup fit. A 1,048,691-byte one failed twice before the greeting and was accepted after connection. This checks the input path, not whether Claude would send that much text to a model.

- **Stop, send again, then attach.** I also ran #279’s actual Claude connector in the offline container without the input observer. M3 returned a fixed test answer. A fresh chat with the larger PNG stayed open until I stopped it after four seconds. The next text-only turn in that chat completed. Its main request contained zero images. The third turn with the PNG completed and carried one image. Neither later turn carried the first prompt’s unique marker. A second fresh chat with the image stalled again. This rules out a second prompt releasing the first one in this test.

### Recommendation while development stays paused

**For now, start a fresh Claude Code chat with a short text-only message. Wait for the reply, then attach the image with the actual instructions.** A restart can put the chat back in the same position.

Keep M3 and Providers. The smallest responsibility for Sink is reliable delivery to the program it starts. When development resumes, test waiting for the Workspace connection before writing, using the existing pieces for large inputs and reporting a failed write immediately. Keep memory bounded. Avoid a fixed sleep, automatic resend, image conversion in Sink or model-specific handling. Claude Code can handle the image once it receives it.

**Limits and next check.** No production prompt, deployment, code or settings change. No browser test. The tests started at the connector or SDK, and the two builds ran different Claude versions. I did not test a real reconnect, a model switch or a long unattended wait. Recheck those cases and a fresh large attachment through the browser before accepting a fix. A silent small text-only first send remains unexplained if it occurs. Track it separately from long model generation after delivery.

## Phase 3 — deployed first turns, 20 December 2026

**Confirmed on the VPS.** Sink saved two fresh Qwen chats with silent first turns. Both were interrupted before a second send. This is different from the Phase 2 queue test. There is no evidence here that adding a queued prompt wakes the first one.

The running container reported [3df7924, PR #279](https://github.com/ThatMingo/Sink/commit/3df79249a5046623b11efbaaace779f4c05ee447), Claude Code 2.1.337 and SDK 0.3.334. The local Phase 2 copy was PR #293. The VPS container started at 14:26 UTC. Only the later case can be placed on that running container. The reviewed changes to login handling, limits and queues do not establish that #293 fixes this.

| Route indicated by saved model | First turn (UTC) | Second turn | Claude history |
|---|---|---|---|
| Mac via LiteLLM | 19:23:28, interrupted after 109 s | Started 13 s later, completed in 66 s | First saved user event at 19:25:32, under a second after send two |
| PC via LiteLLM | 10:12:15, interrupted after 248 s | Started 64 s later, completed in 1,045 s | First saved user event at 10:17:28, under a second after send two |

Neither first turn recorded work items, answer, preliminary text, a rate limit or a server restart. For the Mac, Sink logged SDK activity about 0.11 s after the first send. At interruption, [Claude’s interrupt call failed and Sink closed the process](https://github.com/ThatMingo/Sink/blob/3df7924/server/src/connectors/claude/connector.ts#L780-L810). SDK activity resumed on the next send. The failure occurred at the end of the wait. It does not explain why the wait started. The Mac server log shows a matching model completion at the end of turn two, with no matching completion found during turn one. Completion logs cannot establish arrival.

**Limits of this check.** Reviewed timing and status only. The first user event in each linked Claude history belongs to the second send window. A bounded check of the beginning of other history files in each project found no separate matching first attempt. An interrupted process might never save its history. We cannot conclude that Claude or the model server never received the first prompt. No new live chat, deployment, settings change or code change.

**Next focused test.** Reproduce a fresh send followed by Stop and resend using the deployed versions in isolation. Record when Claude reads the input and when M3, LiteLLM and the model server first receive it. Compare with #293 using the same Claude version. Keep this separate from capability discovery.

## Phase 2 — tracing the first send

**Owner report.** A fresh Claude Code chat in Sink can sit idle for minutes or hours. The local model appears to see nothing until a second prompt. Track this separately from a slow reply and a missing effort control.

**Still open.** No second prompt was necessary on the PC. On the Mac I reproduced a long wait after delivery. I have yet to reproduce a message held back until the second Send. These are separate failure modes.

### Fresh Claude Code chats

I ran the blank-chat entry point in an isolated copy of 4729f93 with the real Session Manager, Workspace, Claude connector, bundled SDK 0.3.334 and M3. Temporary provider records used a 128-token output cap. A local receiver timed marked messages after M3 and forwarded them only to the loaded models. Times below measure arrival there, before the final network hop. No browser, deployed VPS, saved account or existing chat was involved. Docker was unavailable locally.

| Route | What happened on the first Send |
|---|---|
| PC directly | Main request at 0.37 s. Both requests returned 200. Sink completed at 8.46 s. The first run allowed two requests total, so the receiver refused the follow-up. Retested below. |
| PC through LiteLLM | Main request at 0.49 s. Sink completed at 7.41 s. The next prompt also completed, with two successful responses per turn. |
| PC with a deliberate hold | I held both first requests three seconds and queued a second prompt at 1.4 s. The first answer finished at 10.15 s. The second prompt left M3 at 10.27 s. Sink saved both correct answers in order. The queue did not release the first message. |
| Mac directly | Main request at 0.31 s. The smaller request finished at 3.92 s. The main one returned HTTP 200 headers but did not finish within the receiver’s 45 s deadline. Claude Code then retried without streaming at 45.38 s. The receiver deliberately refused this retry. Its final 400 was a test limit. |

**Two requests for one prompt.** The smaller request had no tools and was roughly 4 KB. The main request had 25 tools and was about 93 KB even in an empty project. Both included the prompt. Count the main request separately. A quick response to the small one does not prove a chat reply arrived. No effort was selected. Both requested High, while the two saved PC turns in the hold test recorded no effort. That establishes what Claude Code requested, not what the model applied.

**Send and Queue matter.** The desktop starts a blank chat and sends its first message together. For an existing chat, working or waiting on a limit can turn Send into Queue. See [the screen](https://github.com/ThatMingo/Sink/blob/4729f93/web/src/state/store.tsx#L1483-L1554) and [the server](https://github.com/ThatMingo/Sink/blob/4729f93/server/src/sessions/send.ts#L201-L230). Trace the actual button, first turn status, Claude startup, M3 arrival, server headers, first text and end of stream in the affected build. Check whether a second message starts a new turn, queues or follows a stop.

### Mac repeat with the same small prompt

With a 96-token cap and Low, direct and M3 both returned READY. Without streaming, direct took 2.84 s and M3 took 0.88 s (22 and 34 output tokens). Streaming took 8.42 s and 0.76 s (22 and 24 tokens). This was one pass with other traffic present. It cannot establish a speed difference. The next non-streaming request through LiteLLM without Sink exceeded 16 s. I stopped that batch. The direct Mac responses included request identifiers. M3 did not pass those identifiers back. The local usage database aggregates by hour. Nearby long generations cannot be attributed to these tests by timestamp alone.

### PC — what Pi can actually handle

**Confirmed mismatch.** Pi 1.10.0 showed Off with Sink’s current definition. No effort value went over M3. The server returned thinking and Pi received it. A temporary definition that only enabled reasoning and images still had this problem when set to Off.

The loaded PC model’s own template names Off, Low, High and XHigh. Its fallback is High. The server accepted Medium in both tested Chat Completions forms despite its absence from that list. A successful response does not prove a distinct Medium setting. The separate template preview endpoint returned 404. The ordinary model list still omits these details. The running model’s own properties reported 524,288 context, vision and parallel tool calls.

I used Pi's existing model settings in a disposable copy to list only those four choices and explicitly send Off. Pi started on High in that profile. No gateway changes were needed.

| Pi showed | Observed after M3 | PC returned thinking | Expected answer |
|---|---|---|---|
| Off, current Sink | Omitted | Yes | Yes |
| Off, temporary mapping | Off | No | Yes |
| Low | Low | Yes | Yes |
| High | High | Yes | Yes |
| XHigh | XHigh | Yes | Yes |

This proves Pi can carry these values for this model. It does not measure a difference in reasoning strength. It also does not tell us how other servers handle Off. Keep this as evidence for Pi only. No global setting or architecture decision follows.

**Direct PC capability checks.** The model identified red on the left and blue on the right in a generated test image. It requested both independent dummy tools correctly in one response. No tool was executed. When asked for an automatic reasoning summary it returned the final answer and a reasoning item without a nonempty summary. Summary support remains unverified. The Mac image check exceeded 24 seconds, so I stopped before its tool and summary checks.

### Remaining work after Phase 2

1. Prioritize a trace on the affected installation with the same provider, Claude version and Send or Queue action. Local tests started at the server’s blank-chat entry point. They cannot rule out a browser, deployment or intermittent startup problem. Compare a fresh chat, reload and model switch. Do not retry automatically while a first request could still be running.
2. Repeat the Mac checks when idle. Trace each request individually through LiteLLM and confirm whether cancellation reaches the model. The observed 45-second cutoff belonged to the test receiver. No minutes-long or hours-long run was attempted.
3. Check images and tools through each harness and the real picker, plus refresh failures and recovery. Confirm Codex effort and summaries independently. No deployed sign-in, dsh or ACP test in this phase.

## Phase 1 — live evidence, 20 December 2026

**Decision still open.** Keep M3, Providers and the development pause. The comparison already rules out two shortcuts. Asking Pi for levels after supplying incomplete model details gives an incomplete answer. Forcing the same list of levels on all models would also be wrong.

**The clearest result**  On both loaded models, Pi accepted a change to High, reported success, then said its actual level was Off. Supplying the model details in a disposable copy changed the answer to High. M3 carried High without any gateway change. The normal Sink picker currently hides that choice, so the test deliberately asked Pi directly.

**Scope**  Current Sink source at PR #293, the actual M3 gateway running locally, isolated harness profiles and the two already-loaded models. This tested the components separately. It did not use the deployed VPS, your saved conversations, the full browser interface or a live subscription. No tools were given to a live model. Recorded results exclude credentials, private addresses and messages.

### 1. What the servers tell us

| Source | Observation | Meaning |
|---|---|---|
| Mac · oMLX 0.8.7 · Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS | The normal list reported a vision-language model and 262,144 context. The separate status page listed Off, Low, Medium, High and XHigh with thinking enabled by default. | The ordinary list alone is incomplete. Other Mac models on this server offered different choices. We have no numeric default for the loaded model. |
| PC · Strata through llama-swap · qwen4-35b-a3b-gsq-rco-q4_k_s | The model was loaded. The regular list gave Sink no effort levels or usable context or output sizes. | The PC’s full set of supported levels remains unknown. The Pi template tested below belongs to a different variant. |
| LiteLLM · both routes | The ordinary list contained names. Its extended list marked both models as supporting thinking and vision without enumerating levels. It also marked Whisper and MarkItDown the same way. | Those broad flags cannot establish a particular model’s capabilities. A server returning a successful response also cannot prove that it honored the selected effort. |
| Sink’s actual Provider reader | It picked up the Mac context but no output limit. It found neither limit on the PC or via LiteLLM. It also admitted Whisper and MarkItDown in the unfiltered Mac list. | The filtering issue occurs with real data too. Check the type fields each server supplies. No guessing from model names. |

### 2. Standalone Pi compared with Sink

Installed Pi 1.10.0. Each comparison kept the loaded model fixed. Direct controls reused only the relevant capability fields from local settings with a substituted model name. They were not exact replicas of the everyday saved configurations.

| Configuration | Pi offered | After requesting High | Image in outgoing request |
|---|---|---|---|
| Plain custom model | Off | Off | Text only in model definition |
| Saved oMLX settings applied to test model | Off | Off | Yes |
| Saved Strata settings applied to test models | Off, Low, High, XHigh | High | Yes |
| Sink’s generated settings, both machines | Off | Off, no effort sent | No |
| Same M3 plus temporary model details, Mac | Off, Low, Medium, High, XHigh | High sent | Yes |
| Same M3 plus temporary Strata choices, PC | Off, Low, High, XHigh | High sent | Not separately tested |

All six Pi generation checks returned HTTP 200 on the two machines. The temporary Mac experiment supplied both thinking and image information. The image comparison used Sink’s tiny test image and stopped at a local stand-in. It proves whether Pi included the attachment, not whether the model understood it.

**Why standalone can feel different**  The saved Pi profiles already supply different information for different servers. The Mac entry pointed to a different Qwen and disabled thinking. Strata and Basalt entries defined their own levels. The installed Pi LiteLLM add-on 5.0.0 also supplies information. Replaying a cached Mac entry offline offered Minimal but omitted XHigh. Asking for XHigh succeeded yet Pi read back High. That cache differs from the live oMLX status. It is not evidence that every standalone session has the correct choices.

### 3. Claude Code and Codex — corrections

**Claude Code 2.1.334 and Agent SDK 0.3.334**  My earlier claim that disabling experimental features necessarily blocks effort was too strong. [Anthropic documents that restriction](https://code.claude.com/docs/en/llm-gateway-protocol), but this installation sent Low and High through M3 with the restriction on. With no explicit selection the captured request carried High. The Mac returned the requested answer in all four CLI checks. The SDK also sent the requested values, but some runs had shutdown timeouts or a follow-up request blocked by the test limit. Its model report did not identify this exact local model. Removing that restriction is not a demonstrated fix for the missing slider.

**Codex 0.177.3**  Its built-in list did not contain this local model. With Sink’s generated list, the local entry had no selectable effort levels. An isolated list declaring Low and High exposed both. Yet the actual app-server sent High when explicitly requested even with the original list. With no selection it omitted effort. It requested automatic summaries and allowed parallel calls in the captured requests. This corrects the earlier claim that those functions were demonstrably lost. The capture ended at a stand-in. Actual parallel execution and returned summaries remain unverified.

**dsh and ACP**  Existing tests passed with stand-ins. No installed dsh or configured live ACP agent was identified for an equivalent live test. No package was installed.

### 4. What reached the servers

Small requests used Low and a requested output limit of 96. Each cell below shows the requested answer received without M3, then through M3. The four routes used both loaded machines directly and via LiteLLM. These are format checks, separate from the harness runs above.

| Request format | Mac | PC | LiteLLM to Mac | LiteLLM to PC |
|---|---|---|---|---|
| Chat Completions | Yes / Yes | Yes / Yes | Yes / Yes | Yes / Yes |
| Anthropic Messages | Yes / Incomplete body | Yes / Yes | Yes / Timed out | Yes / Yes |
| Responses | Yes / Yes | Yes / Yes | Yes / Yes | Yes / Yes |

**Timing issue remains open.** All 12 baseline requests returned the expected answer and 10 of 12 did through M3. The two Mac Messages checks were inconclusive. The Mac log showed unusually long generations, including 4,750 tokens in about 115 seconds and 3,366 in about 86 seconds near the test windows. These log entries lack a matching test identifier. A separate capture confirmed M3 forwarded the 96-token limit, Low and the request content unchanged apart from the expected model name translation. I stopped the repeat batch. Do not assign blame to M3, LiteLLM or oMLX without matching request records.

**Automated checks**  113 passed, zero failed or skipped in 14 focused test files from a disposable copy of the reviewed commit. These covered Providers, M3, model limits, model switching and harness integrations. No full suite, UI or VPS test ran.

### Next evidence needed at the end of Phase 1 (see Phase 2 above for progress)

1. **Repeat the two Mac Messages cases first.** Compare identical direct and M3 requests one at a time, with a matching request identifier, a verified output cap, cancellation and server-side token counts. Stop if a request outlives its cap. Check streaming separately.
2. **Verify the actual installed Sink experience.** Record the running build and harness versions. Compare the same model in a fresh chat, after switching and after reload. Check the selected and actual effort separately. Include Codex sign-in only where already available.
3. **Establish the PC’s real options.** Compare the exact loaded variant with its native server settings. Verify Off as well as Low and High. An omitted setting can leave thinking enabled on the server even when Pi displays Off.
4. **Test actual image understanding, tool use and summaries.** Use a controlled image with a unique answer and harmless independent tasks. Compare dsh and ACP when available. Run the refresh and recovery cases below through a real picker.
5. **Decide responsibilities only after those checks.** Keep model selection, credentials and routing in M3. Evaluate the minimum missing information per harness. No change to the architecture, model list or settings has been approved.

## Restoration checklist

All 15 items from the original list are here. The last two groups are conditional. The tests below decide which changes are necessary. Nothing here authorizes implementation.

### Bring back — confirmed regressions

| Feature | Who handles it | What to restore and verify |
|---|---|---|
| 1. Slow server support | Sink | Give model lists the previous 20-second allowance. A nine-second reply should succeed without delaying other Providers. |
| 2. Last working model list | Sink | Keep the last list visibly marked as stale during temporary failures. Test empty lists, refused keys, changed accounts and later outages separately so old names do not reappear incorrectly. |
| 3. Non-chat model filtering | Sink | Exclude explicitly reported OCR, vector store, search, batch, file and video generation models. Keep models of unknown type visible. |
| 4. Image compatibility warnings | Sink | Before sending, explain when the selected model is known to reject images. Missing information alone is insufficient to block an attachment. |
| 5. Regression tests | Sink | Restore tests for supported features alongside the existing tests for unknown capabilities. Cover slow replies, recovery and both newly found cases below. |

### Bring back — requires proper implementation

| Feature | Who handles it | What to do next |
|---|---|---|
| 6. Model capability discovery | Harness first, then Sink | Check the running harness’s report against the server. Pass along only missing facts through the existing Provider settings or M3, whichever the harness actually reads. |
| 7. Thinking slider | Harness chooses, Sink displays | Show only the choices the harness can use with that model. Test On/Off, multiple levels and a model switch. Verify what reached the server. |
| 8. Image understanding | Harness | Check if Pi, Codex and dsh deliver a test image. Supply missing image support information where verified. A visible attachment preview alone proves nothing about delivery. |
| 9. Parallel tool calls | Codex | Check whether Sink’s custom model list disables supported parallel calls. Let Codex decide when to use them and verify with two independent, read-only tasks. |
| 10. Reasoning summaries | Codex | Sink already requests automatic summaries. Check whether Codex sends the request and whether the model supplies one before proposing a change. |
| 11. Default thinking level | Harness | Use the reported default when the user has made no choice. Otherwise leave the default to the harness. Verify it after switching models. |
| 12. Claude Code roles | Claude Code, with Sink routing | Test a local model assigned to a role in a sign-in chat. Check which effort and thinking options actually reach it. [Anthropic’s gateway guide](https://code.claude.com/docs/en/llm-gateway-protocol) rules out the per-role switches suggested in the first audit for M3’s connection type. |

### Real limitations — investigate before committing

| Feature | Who handles it | What remains uncertain |
|---|---|---|
| 13. Automatic context and output limits | Sink passes known limits, harness applies them | Direct discovery already works for recognized fields. Compare the server’s numbers with what each harness actually uses. Preserve user overrides. |
| 14. Automatic compaction point | Harness by default | Check whether the server reports a point and whether a typed override survives a same-name Codex sign-in entry. Keep automatic compaction separate from discovering a suggested threshold. |
| 15. Harness model discovery | Running harness | Ask Pi and Codex what they know independently. If they only repeat Sink’s list, fix the missing information at its source. Opening the picker must never start a harness. |

## Recheck after PR #293

**The original slider problem remains.** [The changes since the first review](https://github.com/ThatMingo/Sink/compare/9d7314bc8111695c835ba0d8a52dd4fbbd8af485...4729f9304fbdbac9ecd99e81847e15aebca9e33c) covered the queue, generated files, Pi permissions, usage limits and login. They did not restore effort choices for Provider models. New login behavior makes a fresh sign-in worth retesting. No cause has been established for the missing slider on Codex’s own sign-in.

**What changed in our evidence**  We reproduced the model-list problems after starting with a working list. We also found two cases to check on a running Sink — a stale list returning after an outage, and a local model sharing a name with a Codex sign-in model. Both were reproduced in isolated tests of this build. Neither has been traced to a particular PR.

## Earlier code review — read alongside Phase 1

| Finding | Evidence | What remains open |
|---|---|---|
| The missing slider starts in Sink | [Pi](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/pi/models.ts#L67-L68), [Codex](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/codex/capabilities.ts#L54-L55) and [Claude Code](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/claude/models.ts#L405-L406) mark Provider entries as having no effort choices. The [Composer](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/web/src/components/Composer.tsx#L393-L399) honors that. | Which choices each local model actually accepts. Codex’s own sign-in uses a separate list and needs a separate check. |
| Sink changes Claude Code’s behavior | [Local models turns off experimental features](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/claude/types.ts#L135-L174). [Anthropic’s gateway guide](https://code.claude.com/docs/en/llm-gateway-protocol) says that suppresses the top-level effort setting. | The installed version still sent effort. Check other versions before changing the setting. |
| The restriction predates M3 | The [original brief](https://github.com/ThatMingo/Sink/blob/97c830f/SINK-WEB.md#L58) made it conditional on rejection, but the [initial implementation](https://github.com/ThatMingo/Sink/blob/97c830f/server/src/config.ts#L189-L192) defaulted it on. Later it followed Local models. | No explicit disable setting was found in the Mac files checked. The effective settings of a running Mac session have not been verified. |
| Model details get lost | With simulated input, [Sink’s reader](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/provider-checks.ts#L472-L512) kept sizes but discarded thinking, image, parallel tool and compaction details. [M3](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/model-gateway.ts#L516-L546) supplies a filtered model list without those details. | Which details the actual servers provide, and which harnesses read them. Adding fields to M3 alone may change nothing. |
| Slow refreshes can empty the picker | A simulated nine-second reply exceeded the [five-second limit](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/provider-checks.ts#L802-L806). With another check answering, Sink reported online with zero models. Server errors 500 and 503 gave the same result. | Test a previously populated picker through failure, restart and recovery. The [saved list](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/provider-models.ts#L319-L342) is used for unreachable servers. See the stale-list case below. |
| Non-chat filtering lost coverage | The reader admitted six explicitly non-chat types in a simulated check — OCR, search, files, batch, vector stores and video generation. [The spec](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/docs/NEW%20DOCS/PROVIDERS.md#L68) excludes them. | Confirm which types actual servers report. Do not guess from names. |

## What the current build did in isolated tests

These checks used the current source, simulated Provider responses and disposable in-memory settings. No model was called. Model lists were read from the same service that supplies the harnesses. Saving to disk was disabled, so restart behavior remains untested.

| Scenario | Observed result |
|---|---|
| One model advertises thinking, images, parallel tools, context, output and auto-compact | The harness list retained only its name, 32,768 context and 4,096 output. See Phase 1 for the actual server replies. |
| A working list, then a nine-second reply or error 500 or 503, while a second check answers | Sink reported online with zero models. The slow reply timed out after five seconds. A subsequent successful list restored the model. |
| Same Provider goes completely offline | The saved model returned and was marked offline. A different key did not get the old list. |
| **New** — server returns a valid empty list or rejects the same key, then goes offline | The list cleared at first. The earlier model reappeared as offline on the next failed check. This demonstrates stale names, not successful access. [How lists are retained](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/provider-models.ts#L320-L342) |
| **New** — a local model and an enabled Codex sign-in model share the same name | The local picker still had no effort options. The [shared catalogue](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/codex-rpc.ts#L615-L676) inherited the sign-in entry’s High effort and parallel tools. The local 24,576 auto-compact point disappeared while the smaller context was kept. This says nothing yet about which server received a request. |
| Claude Code, Local models On versus Off at 32,768 context | On set three restrictions together — experimental features, large context and the automatic mode server. Off omitted all three. Test one at a time to identify the cause. |
| Pi and dsh using a custom model | Pi defaulted to text only and thinking off. [dsh’s generated list](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/dsh.ts#L73-L97) included the name and sizes only. Neither result proves what a running model accepts. |

The filter test included 12 non-chat types and a chat control. Six non-chat types were excluded, six passed through as listed above, and the chat control stayed visible.

## Keep Sink’s job small

Keep M3 responsible for access, keys, routing and the approved list of models. Let each harness handle the request and its controls. Use the last report from a running harness. [Opening the picker must not launch one](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/docs/NEW%20DOCS/CHAT.md#L126-L133).

| Harness | What to leave to it | Limit to verify |
|---|---|---|
| Pi | Ask running Pi for [available thinking levels and current state](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc-commands.md). Read back the level after a change. [Sink currently records the requested value after success](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/pi/connector.ts#L875-L887). | [Sink registers custom models](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/pi-extensions/sink-providers.ts#L19-L53) as text only with reasoning off by default. Pi may simply repeat that assumption. |
| Codex | Use [Codex’s reported effort choices, default and image support](https://developers.openai.com/codex/app-server/#list-models-modellist) where reliable. | [Sink supplies the catalogue](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/codex-rpc.ts#L613-L673). Compare a local model with sign-in disabled and enabled, especially if names overlap. |
| Claude Code | Let Claude Code handle its own sign-in and request format. | [The gateway guide](https://code.claude.com/docs/en/llm-gateway-protocol) says the per-role capability switches suggested earlier have no effect with this gateway type. [Claude Code role compatibility is still parked](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/SINK-STATUS.md#L1091). A discovered name does not prove effort works. |
| dsh | Keep its own picker and controls. | [Custom routes](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-pi-ai/README.md) may still need model details. Check images and effort separately. |
| ACP | Keep using the [agent’s settings](https://agentclientprotocol.com/protocol/session-config-options), refreshed after model changes. | No confirmed regression. Check that old choices disappear on a switch. |

## Corrections to the first audit

- The old implementation sometimes translated a single “supports thinking” answer into a fixed list and Medium. That did not prove the model accepted all those levels. Some models support only On and Off.
- Codex still [requests automatic summaries](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/connectors/codex/connector.ts#L860-L861). Its custom catalogue lost the declaration. Whether summaries disappeared in practice is unverified. The custom entry declares parallel calls off, yet the installed Codex still requested them.
- Pi’s text-only default and the loss of image declarations are confirmed. We have not proved that every harness drops images. The missing advance warning for known text-only models was [documented](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/SINK-STATUS.md#L1029).
- Direct context and output discovery still work for recognized fields. The [auto-compact point](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/src/provider-models.ts#L484-L497) comes from typed settings. No universal server-reported value has been established.
- Usage now follows subscriptions. LiteLLM is an ordinary Provider. Keep both decisions. No proposal here to restore old Server Stats, fixed machine limits, or a separate LiteLLM integration.

## Test record for the next investigation

**Remaining checks**  Phase 1 above covers the initial Mac and PC comparison. Use this table for the full deployed workflow. Record the build actually running on each machine. Use a disposable session and record only the relevant settings and results. Leave keys, prompts, addresses and raw traffic out of the notes.

| Order | Check | Evidence to record |
|---|---|---|
| 1 | Same local model on the Mac and in Sink with current settings | Build and harness versions, exact model, server version, offered levels, selected level, effort received, accepted or rejected. |
| 2 | Repeat the isolated experimental-feature comparison on the deployed version if it differs | Same observations. Turning off Local models changes other settings too and would confuse the result. |
| 3 | Compare the server’s list, M3’s list and the running harness’s report | First place each detail disappears. [oMLX upstream](https://github.com/jundot/omlx/blob/main/omlx/server.py#L3829-L3852) exposes levels on a separate status page. The tested Mac version provides this information. Check what access each installation requires. |
| 4 | Try a model with levels, an On/Off model and a text-only model, then switch back | Which controls appear, what is sent and whether the harness silently changes the choice. Use a harmless test image to check delivery. |
| 5 | Compare Codex’s own sign-in with a local model using a unique name and then the same name | After fresh login, record available levels, default, destination, actual auto-compact point, image handling, reasoning summaries and parallel tool requests. Repeat with sign-in off. |
| 6 | Check Claude Code roles, Pi, dsh and ACP | In a sign-in chat route one Claude Code role to a local model. Verify the destination and request options. For Pi compare the selected level with the level read back. For dsh and ACP check that the choices follow the model after a switch. |
| 7 | Repeat the refresh cases through the real picker, including a restart | Start with a known good list. Compare a timeout, temporary error, empty reply, refused key and changed key. Check what returns on outage, restart and recovery. Confirm a removed model stays gone and repeat the six non-chat cases. |

**Decision after testing**  If a harness reports accurate choices, use them. If only the server knows, pass along the minimum information the harness needs. If neither knows, leave it unknown and record the gap. No universal model database or new settings have been agreed.

## Regression tests to revisit

The [latest test changes](https://github.com/ThatMingo/Sink/compare/9d7314bc...4729f93) strengthen file protection and cover login and queue behavior. The earlier gaps remain. Add cases for the same-name auto-compact point and for empty or rejected lists followed by an outage. Existing [shared-name checks](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/test/review-b-recheck2-lists.test.ts#L147-L186) check that limits fit the context, which is a different question.

The [harness migration](https://github.com/ThatMingo/Sink/commit/2486911180716aa58edf54230f920fc576e7fa0b) removed positive checks for capable models. Revisit the [model tests](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/test/group2-rules.test.ts), [image refusal](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/test/group4-harness-truth.test.ts#L810-L820), [dsh input](https://github.com/ThatMingo/Sink/blob/4729f9304fbdbac9ecd99e81847e15aebca9e33c/server/test/step3-dsh.test.ts) and [old slow-server cases](https://github.com/ThatMingo/Sink/blob/83a1b76/server/test/litellm-machine-off.test.ts#L56-L109). Preserve the newer tests for unknown capabilities, key isolation and offline recovery. Test the behavior through M3 without restoring the old LiteLLM dependency.
