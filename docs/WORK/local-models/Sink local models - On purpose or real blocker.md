# Sink local models — On purpose or real blocker?

## Work plan

**Investigate Sink. Start with the missing Qwen thinking slider (#7).** Local models are the owner’s primary reason for using Sink. The owner reports that the harnesses work standalone on the Mac and that roughly a third of the functions they relied on disappeared from Sink. The owner does not have a complete inventory. Finding the differences is the investigator’s job.

- [ ] **Stage 1 — Establish what Sink lost and why.** Resume from the existing evidence. Test the original 15 items below, beginning with #7 and the related #6 and #11. Record additional gaps separately. For each confirmed loss, answer the two questions below. Development stays paused. No fixes or implementation plans during Stage 1.
- [ ] **Stage 2 — Understand the architecture.** Establish what each harness and server already handles. Keep M3 and Providers. Identify the minimum Sink must do to preserve the verified functions.
- [ ] **Stage 3 — Prepare the recovery plan.** Identify dependencies, risks and tests for each confirmed loss. Present the plan to the owner for approval.
- [ ] **Stage 4 — Develop and verify.** Only after approval, implement the agreed changes and repeat the same comparisons in Sink.
- [ ] **Remove this work plan after all four stages are complete.** Remove only this section, including this instruction. Preserve the rules, comparisons, evidence and verdicts.

**Owner's priority (21 December 2026, in the owner's words):** "I just want it to work. Defaults are not so important to me... I just want it to do high when I set high and low when I set low." So the level the owner picks must be the level that is sent, and the level the model works at. Which level is the default matters little. Weigh findings, and later the recovery plan, by this: a chosen level that is shown, sent and applied comes first; #11 (default level) is minor.

## How to establish a Sink loss

Compare **each harness with itself**. A feature qualifies if it works standalone on the owner’s Mac **or** worked in an earlier Sink build, and fails in current Sink. Either baseline is sufficient. Keep a gap against standalone separate from a regression in Sink.

| Comparison | Evidence to record |
|---|---|
| Standalone on the owner’s Mac | Use the actual installed harness and its usual settings first. Record the version, available controls and result. The setup may be incomplete. A temporary profile is a separate experiment. |
| Current Sink | Identify the build actually in use and its harness version. Repeat the same task through Sink’s screen. Record what the owner can select, what reaches the harness and model, and what Sink shows or saves. Label isolated tests separately. |
| Earlier Sink | Where relevant, verify the last working behavior with the same task. Distinguish an old control being visible from its setting actually working. For Sink-only features, use earlier Sink as the baseline. |

Keep the exact model, server, route and task fixed within each comparison. Record differences in versions, settings and add-ons before changing any test conditions. Use the two loaded models, direct connections and LiteLLM only to isolate a specific difference. Comparing Mac and PC servers alone cannot establish a Sink loss.

**First comparison to complete.** For Pi, Claude Code, Codex and dsh where applicable, compare the Qwen effort choices standalone and inside Sink. Record the default, whether a chosen level sticks, what is sent and what can be verified about the result. Check earlier Sink where it provided effort choices. An empty picker, a missing request setting and a server ignoring a setting are different findings.

For every applicable feature, record one result per harness with the item number, standalone Mac result, earlier Sink result, current Sink result, first observed difference and evidence. Mark untested cases explicitly. Keep working controls and unconfirmed reports separate from confirmed losses. Reuse earlier checks only for what they establish. Test missing comparisons before repeating work. Update this document, preserve the [long investigation](Sink%20local%20models%20-%20investigation.md) and use at most one subagent.

## Rules for every verdict

New verdicts start **OPEN**. Inclusion here does not establish that a function was lost. Verify the loss first, then judge each question independently.

1. **On purpose?** Require evidence that the loss of the function itself was deliberate. Intentionally changing or removing code alone does not establish that intent.
2. **Real blocker?** Require independent evidence that a technical limitation forced the loss. Verify the limitation and whether the function could have been preserved under the agreed constraints. Missing documentation proves neither answer.

Treat Claude’s explanations as testimony and previous investigation findings as leads. Verify both independently. Keep each verdict **OPEN** until the evidence supports a conclusion.

Where a loss has not been established, record that result and leave the verdicts open. Preserve existing verdicts within the scope of their evidence. Record any correction and its basis.

## Original 15-item restoration checklist

These names and numbers come from the [preserved checklist](Sink%20local%20models%20-%20investigation.md#restoration-checklist), lines 277–309. The original chat has not been independently matched to that list. Line references in both tables point to the long document. Item 8 covers Pi, Codex and dsh. See also 23 and 25.

| Function | On purpose? | Real blocker? | Earlier evidence and its limits | Lines |
|---|---|---|---|---|
| 1. Slow server support | OPEN | NO | In a simulation, a nine-second reply exceeded Sink’s five-second limit. The older reader allowed 20 seconds. The next successful refresh restored the model. | 54–65, 328–342 |
| 2. Last working model list | OPEN | NO | When one check succeeded but the list timed out or returned 500 or 503, Sink showed online with zero models. A full outage brought back the saved model marked offline. Restart was untested. | 328–342 |
| 3. Non-chat model filtering | OPEN | NO | Six of 12 explicitly non-chat types passed the simulated filter. The chat control remained visible. Sink also listed Whisper and MarkItDown in the unfiltered Mac results. | 221–228, 317–342 |
| 4. Image compatibility warnings | YES | OPEN | Code review found that #180 removed the check that refused images for known text-only models. No browser test established what warning, if any, the owner saw afterward. | 54–65, 356–362 |
| 5. Regression tests | OPEN | OPEN | The review found that tests for models with supported features were removed. All 113 remaining checks in the focused run passed. That run did not cover the browser. | 265–267, 380–384 |
| 6. Model capability discovery | OPEN | OPEN | Sink retained the name and sizes in a simulated list but dropped thinking, image, parallel tool and compaction details. LiteLLM’s extended list flagged thinking and images even for Whisper and MarkItDown. | 221–228, 328–335 |
| 7. Thinking slider | OPEN | NO for Claude Code, Pi and Codex (no technical limit; see part 2 reading) | In the corrected comparison, #178’s old group offered levels. Direct Providers already offered none. #179 stopped passing the old list. Each harness’s saved VPS list had zero choices across 23 local entries. | 26–65 |
| 8. Image understanding | OPEN | OPEN | Pi sent only text with #293 settings. Both models reported a missing image. Enabling only image input let both identify both color pairs through M3 and LiteLLM. This verifies delivery for those models. | 67–77 |
| 9. Parallel tool calls | No loss established | No loss established | Codex allowed parallel calls in requests with both lists. In a separate direct test the PC requested two dummy tools in one reply. No tools ran, so parallel execution remains unverified. | 79–85, 205 |
| 10. Reasoning summaries | No loss established | No loss established | Codex requested automatic summaries with both lists. In the forwarded requests, the Mac returned summary text and the PC returned no summary text event. Sink’s display was untested. | 79–85 |
| 11. Default thinking level | OPEN | OPEN | All three old pickers defaulted to Medium. With no choice in fresh tests, Claude requested High, Codex omitted effort and Pi showed Off. The server’s applied level cannot be inferred from these alone. | 40–52, 79–99, 187–203 |
| 12. Claude Code roles | No loss established | No loss established | No independent live role test. The signed-in model name used in the switching test did not involve an account or a role request. The role test appears only as planned work. | 87–99, 301, 364–378 |
| 13. Automatic context and output limits | YES (owner told) | NO | Sink read the Mac context of 262,144 but no output limit. It found neither size in the PC or LiteLLM lists. The PC separately reported 524,288 context. Actual working limits remain unverified. | 187–193, 221–228 |
| 14. Automatic compaction point | YES (go-public plan) | NO | The simulated Provider list lost a supplied compaction point. Code review traced the configured point to manually entered settings. No live automatic compaction threshold was established. | 328–339, 356–362 |
| 15. Harness model discovery | YES (implementer) | OPEN | #180 removed handling of the running harnesses’ old lists. In isolated checks Pi’s reported choices changed with its model details. Codex’s built-in list lacked the tested model, and a temporary list exposed Low and High. | 54–65, 230–251 |

## Additional findings and leads

Items 16–26 were added later. Keep these numbers for cross-references. Some are controls or symptoms of an original item. Count a confirmed loss only once. Add newly discovered differences here.

| Function | On purpose? | Real blocker? | Earlier evidence and its limits | Lines |
|---|---|---|---|---|
| 16. Claude Code receiving large first messages | NO | NO | On #279 and #293, large first messages failed before M3 during startup. The same test inputs passed once connected. The original two chats fit this pattern, but their logs lack the decisive error. | 107–135, 145–160 |
| 17. Keeping cleared models out of the picker | OPEN | OPEN | In simulation, an empty reply or rejection of the same key cleared the list. An outage then brought old names back as offline. A different key did not receive them. Access was never demonstrated. | 328–339 |
| 18. Separate Codex settings for identically named models | OPEN | OPEN | With matching names, the test catalogue inherited the sign-in model’s High effort and parallel tools. The smaller context stayed, but the local 24,576 compaction point disappeared. The destination was untested. | 328–339 |
| 19. Claude effort after a model switch | OPEN | OPEN | On #279 and #293, Claude’s main request retained a previous Medium or Low after a switch. Without a prior setting it requested High. Tests used fixed replies, so the applied level is unknown. | 87–99 |
| 20. Pi Off actually stopping thinking | OPEN | OPEN | With Pi showing Off, no effort was sent and the PC returned thinking. Explicit Off stopped the returned thinking. Both runs gave the expected answer. This comparison covered only the PC. | 187–203 |
| 21. Separate Claude experimental features switch | YES (implementer) | NO | Local models switched three restrictions together. Claude Code 2.1.334 still sent Low and High with experimental features disabled. The test did not establish why the separate switch disappeared. | 247–249, 317–324, 328–340 |
| 22. Carrying saved LiteLLM roles and limits into Providers | YES (owner told) | NO | No independent settings migration test. The build comparison used no saved size overrides. It verified the model list handoff only. Carryover of saved roles and limits remains unverified. | 40–52, 54–65 |
| 23. Codex sending images | No loss established | No loss established | Codex included the image with both lists. The two current requests were separately forwarded through LiteLLM. Both models identified the colors correctly. No image loss was reproduced in this test. | 79–85 |
| 24. Codex’s own sign-in effort picker | No loss established | No loss established | The VPS snapshot had Codex’s own sign-in turned off. The isolated Codex tests also ran without a signed-in account. Neither could verify the reported signed-in picker problem. | 26–38, 79–85, 311–315 |
| 25. dsh image and thinking support | OPEN | OPEN | The generated dsh list contained names and sizes only. Tests with stand-ins passed. No live dsh session verified whether thinking or images worked. | 247–253, 328–342 |
| 26. Server Stats showing compaction through LiteLLM | YES (implementer) | OPEN | No independent check of the Server Stats compaction indicator through LiteLLM was recorded. The checklist’s compaction point concerns when compaction starts, a separate issue. | 307–309, 356–362 |

## Stage 1 — independent checks

The register’s observations above are historical. The verdicts use the fresh checks below. YES on purpose means the loss itself was explicitly chosen by the implementer. It does not establish owner approval. NO blocker applies only to the stated function and setup.

Reviewed [#178](https://github.com/ThatMingo/Sink/tree/b4f525d), [#179](https://github.com/ThatMingo/Sink/tree/fd81ee9), [#180](https://github.com/ThatMingo/Sink/tree/05e3228), [#181](https://github.com/ThatMingo/Sink/tree/581582f) and [#293](https://github.com/ThatMingo/Sink/tree/4729f93). Tests used an isolated #293 source copy with matching shared source. The Mac project’s existing compiled copy failed to load and supplied no results. No deployment date inferred.

### Discovery and thinking (#6, #7, #11, #13, #14)

- Mac oMLX 0.8.7, Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS. The live list says vision-language and 262,144 context. Separate model status shows Off, Low, Medium, High, XHigh, thinking enabled and **65,536 max tokens**. This additional figure is absent from the ordinary list. It does not establish a working output ceiling.
- PC qwen4-35b-a3b-gsq-rco-q4_k_s. The list identifies it as loaded. Its own properties report 524,288 context, vision and parallel tool calls. The template names Off, Low, High and XHigh and defaults to High. Medium is outside that list. This does not tell us how the server handles each request.
- LiteLLM listed 22 names. Its extended report marked both formats of both models, Whisper and MarkItDown alike as supporting thinking and vision. These flags cannot distinguish them. Replaying all three ordinary lists through #293 returned 7, 4 and 22 entries respectively. Only the Mac supplied a size for the loaded pair. A synthetic chat entry retained 32,768 context and 4,096 output but lost explicit thinking, vision and parallel tool flags and a 24,576 compaction point. No evidence yet that the old reader discovered that point automatically.
- Compared server/src/litellm.ts, getRuntimeConfig, across #178 and #179. The old list and limits became empty in #179. Direct Providers already disabled effort in #178. All three #293 connectors still give Provider models zero levels and the Composer honors that choice. The old path could supply Medium. This dates the handoff change, before M3. No evidence yet that losing the controls was the goal or that every old level worked.

### Refresh and filtering (#1–3, #17)

- **#1** A nine-second simulated list failed at 5.003 seconds. The same #293 reader with its existing timeout option set to the old 20 seconds returned one model in 9.004 seconds. This rules out a required five-second cutoff. No actual slow production incident established.
- **#2 and #17** After success, timeout, 500 and 503 each gave Online with zero models while another check answered. A full outage brought back the saved model offline. #178 explicitly retained the previous list when only listing failed. Separately, a valid empty result and a 401 each cleared the display data. After each I recreated the list service from the same temporary disk folder and simulated an outage. The old name returned offline both times. Changing the key hid it. No access demonstrated. This tested service restart, without restarting the entire app or opening the picker. Prior behavior after key rejection remains unresolved.
- **#3** Replayed the exact twelve modes in #178 shared/src/types.ts plus chat. #293 admitted chat, OCR, search, file, batch, vector store and video generation. The six unwanted modes were explicitly supplied in the same field the reader already checks. No extra access or guessing was required. Separately the Mac labeled Whisper and MarkItDown using a different field, model_type. Both passed. The old filter also needed an explicit mode, so these two names alone do not prove a regression.

### Advance warning (#4)

[Step 10c decisions](https://github.com/ThatMingo/Sink/blob/4729f93/DECISIONS.md#L1127-L1136) explicitly defer refusal before sending. The #180 change to sessions/send.ts removed the model check for both new and existing chats. #179 had already emptied its source. This verifies a deliberate loss of the server check. Neither loaded model is a known text-only control. Other browser warnings and whether the agreed sources could reliably identify unsupported models remain open.

## Corrected comparison — Qwen thinking (#7 with #6 and #11)

**Confirmed loss of the choice in Sink.** The current build in use is [#279](https://github.com/ThatMingo/Sink/tree/3df7924), verified from the running container. #293 above is a separate Mac source check. The installed versions differ. The exact routes below use LiteLLM to the Mac and PC models named in Discovery. Pi and Codex use mac-oai and pc-oai. Claude Code uses mac and pc.

| Harness | Standalone Mac | Earlier Sink | Running Sink #279 | First difference |
|---|---|---|---|---|
| Pi | 1.10.0, usual LiteLLM add-on 5.0.0. Both exact entries offered Off, Minimal, Low, Medium and High. Saved preference XHigh, actual starting and ending level High. Both returned thinking and the correct arithmetic answer. | #178 offered those five plus XHigh and defaulted to Medium. | 1.8.0. Both saved entries have zero levels and no default. In a new Mac Qwen chat I opened the menu before and after sending the same arithmetic task. No slider either time. Sink displayed Thought for 31 seconds and the correct answer. The saved turn completed with no effort field or later effort update. | Confirmed against standalone and earlier Sink. Already absent before the first send. The Mac standalone run did not expose its outgoing effort to the observer. |
| Claude Code | 2.1.334 defaults to Opus. A saved XHigh setting is for a different Qwen variant. No matching standalone run established by that setting. | #178 offered Low, Medium, High, XHigh and Max, default Medium. | 2.1.337. Opened an existing Mac Qwen chat’s model menu. No slider. Both saved entries have zero levels and no default. No change to that chat. | Earlier Sink picker regression. Standalone comparison pending. |
| Codex | 0.177.3 defaults to OpenAI and Medium. A separate oMLX connection is configured. Its ordinary model report listed no Qwen. | #178 offered Low, Medium, High and XHigh, default Medium. | 0.174.0. Both saved entries have zero levels and no default. Screen check pending. | Earlier Sink list regression. No matched standalone result yet. |
| dsh | No Mac executable found on the usual path. | Own screen. No earlier Qwen effort control verified. | 0.2.2-rc.5 installed. Empty shared list gives no evidence about dsh’s own controls. | Unconfirmed. |

**Where the choices went.** Fresh source copies of [#178](https://github.com/ThatMingo/Sink/blob/b4f525d/server/src/litellm.ts#L475-L506) and [#179](https://github.com/ThatMingo/Sink/blob/fd81ee9/server/src/litellm.ts#L475-L508) each read the four live entries as supporting thinking and vision. I passed each reader’s results through that build’s settings and three picker builders with a migrated LiteLLM Provider, no account, no overrides and no running harness report. #178 passed four old entries. #179 passed none and all three Provider lists offered zero levels. The live [Composer](https://github.com/ThatMingo/Sink/blob/3df7924/web/src/components/Composer.tsx#L393-L399) honors the refusal. This is a loss of information between discovery and the picker even while the old reader still had it. These were isolated picker tests, not historical browser sessions or proof of the level applied.

**Separate controls from the interrupted investigation.** Pi 1.10.0 with #293 generated settings accepted High, read back Off and sent no effort on either route. With only reasoning enabled in a disposable profile, it read back High and sent High through M3. Requests stopped at the receiver. The same image test (#8) counted zero images with those original settings and one with only image input enabled. Both models then identified the color pair through M3 and LiteLLM. Separate arithmetic checks on both models directly and through LiteLLM returned thinking with omitted effort, Low and High, and none with explicit Off. All 16 answers were correct. Those checks cannot establish what the deployed chat sent or which strength the server applied.

## Stage 1 — the two questions for #7, #6 and #11 (Claude, 21 December 2026)

Source and history checks only, on the repository at [3b5a27c](https://github.com/ThatMingo/Sink/tree/3b5a27c) and the merge commits named below, plus the go-public plan files in the owner's project folder. No access to the owner's Mac, the VPS or the model servers, so nothing here was run against a live server. Claude Code comments in the code and earlier Claude notes are testimony, recorded as such. **All three verdicts stay OPEN.** What would close each one is listed under it.

### What the record shows for all three

1. **Where the choices are switched off.** Each Provider entry was added with a fixed "no effort": [Pi #140](https://github.com/ThatMingo/Sink/blob/2e3380b/server/src/connectors/pi/models.ts), [Codex #141](https://github.com/ThatMingo/Sink/blob/adfd76a/server/src/connectors/codex/capabilities.ts) and [Claude Code #145](https://github.com/ThatMingo/Sink/blob/10f21d6/server/src/connectors/claude/models.ts) each set `supportsEffort: false, effortLevels: []`. The old LiteLLM entries in the same files set effort from LiteLLM's `supports_reasoning` and defaulted to Medium. None of the three PR descriptions, and none of the `DECISIONS.md` or `SINK-STATUS.md` lines those PRs added, mention effort, thinking or reasoning (checked by diffing each PR's docs).
2. **The rule behind it.** The code cites an earlier GPT audit: "SINK-14 / SINK-31: only declare effort support when reasoning is actually discovered" (present in the first commit of the history, [97c830f](https://github.com/ThatMingo/Sink/blob/97c830f/server/src/connectors/pi.ts#L1662)), SINK-16 for Claude Code ([test](https://github.com/ThatMingo/Sink/blob/3b5a27c/server/test/group2-rules.test.ts#L200)), and SINK-15 in the Codex list builder, added in the step 10c work (commit d18800a): "Declare no capability a provider doesn't report (a provider's model list says nothing of reasoning, pictures or parallel tool calls)" ([codex-rpc.ts](https://github.com/ThatMingo/Sink/blob/3b5a27c/server/src/connectors/codex-rpc.ts#L651-L656)). The audit itself (`SINK-CODE-AUDIT-EXPANDED.md`) is not in the repository or its history, so its exact wording and whether the owner saw it are unknown.
3. **What Sink can learn.** A Provider model in Sink holds only a name, format, context size, output limit and "added by name" ([`ProviderModel`](https://github.com/ThatMingo/Sink/blob/3b5a27c/shared/src/providers.ts#L585-L592)). There is no field for thinking, effort levels, a default level or images, so nothing a server reports about them can reach a harness. The list reader reads seven different size fields from several server brands (oMLX's `max_model_len`, llama.cpp's `meta.n_ctx`, Gemini's `inputTokenLimit` and others) but no capability field at all ([provider-checks.ts](https://github.com/ThatMingo/Sink/blob/3b5a27c/server/src/provider-checks.ts#L422-L434)).
4. **A standard answer exists for one format.** Anthropic's own [List Models](https://platform.claude.com/docs/en/api/models-list.md) answer (checked 21 December 2026) gives each model `capabilities.effort` (low, medium, high, xhigh, max, each yes or no), `capabilities.thinking` (including whether thinking can be turned off) and `capabilities.image_input`, in the same reply from which Sink already reads `max_input_tokens` and `max_tokens`. Sink ignores `capabilities`. The OpenAI-format model list has no such fields. Whether oMLX, LiteLLM or llama-swap fill `capabilities` in their Anthropic-format lists is **untested** (live step 1 below).
5. **What the owner was told.** The step 10 choice put to the owner (`STEP10-PLAN.md` in the owner's project folder, not in the repo, section "The one choice for you") described LiteLLM's `/model/info` as "each model's context size, and which computer it goes to" and listed the costs of dropping it: typed context sizes, the spend card, the size probing. It did not mention thinking, effort or images, although `/model/info` was where `supports_reasoning` and `supports_vision` came from (`DECISIONS.md` line 99). The image loss was written down and parked in #180 (`SINK-STATUS.md` Parked list, "An image the chat's model can't read is no longer refused before sending"). No equivalent line exists for effort. The 20 December handover lists "the effort slider is missing from the model and effort picker (find the cause)" as an unexplained to-do ([HANDOVER.md](../HANDOVER.md), section 7). The coordinator's notes are testimony, but they agree: the slider was being treated as a bug, not as a known cost.

### #7 Thinking slider

- **Loss:** confirmed earlier (see "Corrected comparison"), not repeated here.
- **On purpose? OPEN.** For: the implementer explicitly chose to declare no reasoning for Provider models, and the code comment shows they knew Provider lists said nothing about it (point 2). In the code, no reasoning means no slider, so the consequence followed directly. Against: no record anywhere that the loss of the slider itself was weighed, written down or put to the owner, while the image loss from the same change was (point 5); the handover treats it as an unknown bug. **Closes when:** the original SINK-14/15/16 audit text is found, or the step 7 to 10 conversations (thread "Prepare Sink for public release") show whether the effort picker was discussed. Note: whatever the implementer intended, nothing in the record shows the owner approved this loss, which `AGENTS.md` requires for removing local-model functionality.
- **Real blocker? OPEN.** No technical limitation has been shown that forced the loss. Evidence against a blocker: the harnesses carry effort to these servers when told the model supports it (earlier checks: Pi sent High through M3, Codex sent High when asked, Claude Code sent Low and High); and for Anthropic format a standard field exists that Sink does not read (point 4). Evidence for a partial limit: the OpenAI-format list carries no thinking information, and the old Medium-plus-fixed-levels came from a LiteLLM-only yes/no that also flagged Whisper and MarkItDown, so it was never accurate either. **Closes when:** live step 1 shows what the owner's servers report, and live step 3 shows whether any running harness reports levels for these models by itself.

### #6 Model capability discovery

- **Loss:** confirmed against earlier Sink in the source. The old path read `supports_reasoning` and `supports_vision` from LiteLLM's `/model/info` ([#178 litellm.ts](https://github.com/ThatMingo/Sink/blob/b4f525d/server/src/litellm.ts#L155-L200)) and passed them to every harness. Today's Provider record has no place for any capability (point 3), so the loss is structural, not a matter of one missed field. Whether that old discovery was correct for each model is a separate question: LiteLLM flagged non-chat models too.
- **On purpose? OPEN.** Dropping `/model/info` was the owner's explicit choice (14 December, recorded in `SINK-STATUS.md` step 10c part 2). But the choice text described `/model/info` only as sizes and machines (point 5), so the owner's choice cannot be read as choosing to lose thinking and image discovery. The image half was knowingly parked by the implementer; the thinking half has no record. **Closes when:** as for #7.
- **Real blocker? OPEN.** The "standard only" rule is an agreed constraint, not a technical limit. Under it, Anthropic-format lists can report thinking, effort and images (point 4) and Sink does not read them. For OpenAI format no standard field is known. **Closes when:** live step 1.

### #11 Default thinking level

- **Loss:** confirmed against earlier Sink. All three old pickers defaulted to Medium; today a Provider model has no default, and what is sent with no choice differs by harness (Claude Code asked for High, or for whatever level was set before a model switch, see #19; Codex sends none; Pi shows Off and sends none). Not yet compared with standalone use on the Mac.
- **What the old default was.** Sink invented it: `defaultEffort: supportsEffort ? 'medium'` in the Pi and Claude Code builders, and Codex's own default or else `'medium'` ([#178 Codex](https://github.com/ThatMingo/Sink/blob/b4f525d/server/src/connectors/codex/capabilities.ts#L98-L112), [#178 Claude Code](https://github.com/ThatMingo/Sink/blob/b4f525d/server/src/connectors/claude/models.ts#L386-L387)). No server reported Medium. The PC model's own template defaults to High and does not list Medium (earlier finding).
- **On purpose? OPEN.** It goes with #7: no levels means no default. Nothing records a separate choice about the default.
- **Real blocker? OPEN.** Nothing technical forced it beyond what is open under #7. Anthropic's list does not report a default level either, so a reported default would have to come from a harness or a server's own page (the Mac oMLX status page shows one). **Closes when:** live steps 2 and 3.

### Steps that need the live setup

For the owner, or Codex or GPT on the owner's Mac. Record versions, the exact model and route, and the result of each step. Leave keys, addresses and prompts out of the notes.

1. **What the servers report in the standard Anthropic list.** For each of: Mac oMLX (Anthropic address), LiteLLM (`mac/…` and `pc/…`), the PC's Anthropic address if it has one, run the standard model list request with the key and `anthropic-version: 2023-06-01`, then again with `anthropic-version: 2026-10-21`. Save the whole answer for the two loaded Qwen models. Record whether a `capabilities` object appears, and if so its `effort`, `thinking` and `image_input` parts. Also note `max_input_tokens` and `max_tokens`.
2. **Standalone default on the Mac, per harness.** Same loaded Qwen, same route. Pi 1.10.0, Claude Code and Codex as normally installed, fresh chat, no effort chosen: which level does the screen show, and which effort value leaves the harness (read it in the LiteLLM request log, or with a logging stand-in between harness and LiteLLM). Repeat once after choosing a level and starting a new chat: does the choice stick?
3. **What each running harness reports by itself.** In Sink's live container, with a chat on the local Qwen open: Pi's `get_available_models` / thinking-level answer for that model, Codex's `model/list` answer for it, and Claude Code's supported-models answer. Record whether any of them reports levels or a default without Sink telling it. This decides whether "the harness offers" (CHAT.md) can be answered by the harness alone.
4. **Earlier Sink in the browser (optional).** If a #178 image is still available, run it on a spare port with the same LiteLLM: open the picker for the same Qwen and record the levels and default shown, then send once with each level and read what reached LiteLLM. This separates "the old control was visible" from "the old setting reached the model".

## Live checks on the Mac (Codex, 21 December 2026)

### 1. Standard model lists (#6, #7, #11)

No Sink or harness involved. Mac server oMLX 0.8.7 and LiteLLM 1.114.2 reported their versions in their API descriptions. PC server llama-swap reported v285 at `/api/version`. The Mac server's `/v1/models/status` showed the Mac model loaded. The PC server's list and `/running` showed the PC model loaded. LiteLLM's route information identified the two names per model below.

I requested `GET /v1/models` on each service with its credential and `anthropic-version: 2023-06-01`, then `anthropic-version: 2026-10-21`, then with OpenAI authentication and no Anthropic header. All nine returned HTTP 200. Both Anthropic dates gave identical entries on each service. **None contained a `capabilities` object.** There were no `effort`, `thinking` or `image_input` parts to copy.

| Route | Both Anthropic dates | OpenAI |
|---|---|---|
| Direct to Mac | Both token fields absent. Same entry as OpenAI. | `max_model_len` was 262144. |
| Direct to PC | Both token fields absent. Same entry as OpenAI. | Status was loaded. |
| LiteLLM to Mac | `max_input_tokens` and `max_tokens` both explicitly null on both names. | Neither field present. |
| LiteLLM to PC | `max_input_tokens` and `max_tokens` both explicitly null on both names. | Neither field present. |

Complete direct entries for all three requests, Mac then PC.

```json
[
  {"id":"Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","object":"model","created":1797860228,"owned_by":"omlx","model_type":"vlm","max_model_len":262144},
  {"id":"qwen4-35b-a3b-gsq-rco-q4_k_s","object":"model","created":1797860239,"owned_by":"llama-swap","meta":{"llamaswap":{"type":"model"}},"status":{"value":"loaded"}}
]
```

Complete LiteLLM entries for both Anthropic dates.

```json
[
  {"type":"model","id":"mac/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","display_name":"mac/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","created_at":"2023-02-28T18:56:42Z","max_input_tokens":null,"max_tokens":null},
  {"type":"model","id":"pc/qwen4-35b-a3b-gsq-rco-q4_k_s","display_name":"pc/qwen4-35b-a3b-gsq-rco-q4_k_s","created_at":"2023-02-28T18:56:42Z","max_input_tokens":null,"max_tokens":null},
  {"type":"model","id":"mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","display_name":"mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","created_at":"2023-02-28T18:56:42Z","max_input_tokens":null,"max_tokens":null},
  {"type":"model","id":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","display_name":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","created_at":"2023-02-28T18:56:42Z","max_input_tokens":null,"max_tokens":null}
]
```

Complete LiteLLM OpenAI entries.

```json
[
  {"id":"mac/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","object":"model","created":1677610602,"owned_by":"openai"},
  {"id":"pc/qwen4-35b-a3b-gsq-rco-q4_k_s","object":"model","created":1677610602,"owned_by":"openai"},
  {"id":"mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS","object":"model","created":1677610602,"owned_by":"openai"},
  {"id":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","object":"model","created":1677610602,"owned_by":"openai"}
]
```

### 2. Standalone thinking on the Mac (#7, #11)

No Sink. Same Mac model on the LiteLLM 1.114.2 to Mac server oMLX 0.8.7 route throughout. Each sequence used three fresh sessions with no choice, Low for that launch only, then no choice again. Low did not carry over in these launches. **Saving a preference through an interactive picker was not tested** because that could write settings. PC and direct routes not tested here.

- **Pi 1.10.0, installed LiteLLM add-on 5.0.0**, `mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS`. With normal settings, offline startup and session saving disabled, Pi's own `get_state` reported High → Low → High. Saved preference was XHigh. `get_available_thinking_levels` returned `["off","minimal","low","medium","high"]` each time. Interactive screen and outgoing effort not tested. Pi reported `maxTokens: 16384` and I found no 128-token cap for these chat launches without changing settings or the request. No send.
- **Claude Code 2.1.334**, `mac/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS`. In separate local checks, `/model` showed the model with no effort label → Low → no effort label. `/effort` listed Low, Medium, High, XHigh and Max in its usage text. For the three arithmetic sends, a temporary local listener read the outgoing fields and passed the request bodies unchanged to LiteLLM. `output_config.effort` was `"high"` → `"low"` → `"high"`. All three had `thinking: {"type":"adaptive","display":"updates"}` and `max_tokens: 128`. All returned HTTP 200 and the correct number within 60 seconds. The level applied by the Mac server was not tested.
- **Codex 0.177.3**, `mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS`. Usual home not tested successfully. The app server could not open its memories database read-only and still reported “Operation not permitted” with temporary database and log locations. **Separate check** with a disposable home linked to the usual configuration file and a launch-only LiteLLM route. With external calls blocked, `model/list` returned 15 entries including hidden models, none for Qwen. Both `config/read` and the fresh ephemeral `thread/start` replies reported Medium → Low → Medium for the requested model. Interactive screen and outgoing effort not tested. I could not verify a 128-token output cap for Codex chat, so I did not send.

### 3. Harness reports inside test Sink

not tested: test Sink not running

The test folder was absent, port 3188 refused the connection and the Docker socket was absent. No container versions, generated settings or raw Qwen replies available for Pi, Codex or Claude Code. Neither LiteLLM route in check 1 was exercised inside Sink.

### 4. Earlier Sink

**PR #178 (`b4f525d`) — not tested.** The commit is present locally. Its source lacks the built server and web app. I found no matching runnable build among the local copies checked. Docker was unavailable, so I could not verify cached images. No download or build. The picker, default and Low and High sends for the same LiteLLM to Mac model in check 2 were not tested. No earlier harness versions observed.

## Reading the live checks: #7, #6 and #11 (Claude, 21 December 2026)

Based on the Codex live checks above and the source findings in the Claude section before them. These live results are observations by Codex on the owner's Mac, not repeated here. Their limits are as Codex recorded them: no Pi or Codex send, no interactive picker saving, no test Sink, no #178 build.

**#7 Thinking slider: real blocker NO for Claude Code. Still OPEN for Pi and Codex.** On purpose stays OPEN.
- Claude Code 2.1.334 standalone, with the same Mac Qwen through LiteLLM, offers its own effort choices (`/effort`: Low, Medium, High, XHigh, Max) with no help from any server list, and sends the chosen level (`output_config.effort` was High, Low, High). Earlier checks showed M3 passes Claude Code's effort through unchanged. So nothing technical stops Claude Code from offering and sending a level for this model. In Sink the choice is hidden only because Sink marks every Provider model "no effort" (#145). This is a loss against standalone as well as against earlier Sink. Whether the Mac server applies each level is a separate, untested question.
- Pi 1.10.0 standalone offered Off, Minimal, Low, Medium and High, but these came from Pi's installed LiteLLM add-on 5.0.0, which Sink does not use. Earlier checks showed Pi with Sink's generated settings knows no levels. Pi therefore needs the levels from somewhere outside the standard model list. Whether that could have been kept under the agreed constraints is open.
- Codex 0.177.3 standalone listed no Qwen in its own model list. Its Medium came from the owner's configuration file, not from Codex knowing the model. Codex sent High when asked in earlier checks. Open.

**#6 Model capability discovery: both verdicts stay OPEN, with one new fact.** None of the owner's three servers (Mac oMLX 0.8.7, PC llama-swap v285, LiteLLM 1.114.2) puts a `capabilities` object in its standard model list, in either Anthropic version or the OpenAI format. LiteLLM even sends empty context and output sizes. So with these servers, reading the standard list alone could not have preserved thinking or image discovery. The information exists elsewhere: the Mac server's own status page (levels and default) and LiteLLM's extra model information (a yes/no that also flagged non-chat models). Both are outside the standard lists. Using them or not is the "standard only" choice the owner made for other reasons, and the record shows the owner was not told it would cost thinking and image discovery. That is a cost of an agreed rule, not yet shown to be a technical limit.

**#11 Default thinking level: both verdicts stay OPEN. The loss is now split by harness.**

| Harness | Standalone Mac, no choice | Current Sink, no choice | Earlier Sink |
|---|---|---|---|
| Claude Code | sends High | sends High (or the last level before a model switch, #19) | Medium |
| Pi | High (Pi's state; saved preference XHigh) | shows Off, sends nothing | Medium |
| Codex | Medium, from the owner's config file | sends nothing | Medium |

So for Claude Code the current Sink default matches standalone and differs only from earlier Sink, whose Medium Sink made up. For Pi and Codex the current Sink default differs from both.

**Still not checked live:** what Pi and Codex actually send standalone; the PC route; saving a preferred level; the harness reports inside a running Sink; earlier Sink #178 in the browser.

## Live checks on the Mac, part 2 (Codex, 21 December 2026)

### A. Relay and routes

One plain model-list request through the relay returned HTTP 200 and all four original names. The relay passed the request body and headers through and streamed the reply. It recorded the time, path, model, selected settings and image and tool counts. No headers or message text were logged. For standalone launches it observed what the harness sent. For Sink it observed what left Sink's gateway for LiteLLM. The earlier hop from the harness to the gateway was not measured separately.

The owner confirmed a different loaded Mac model after the first standalone run. I repeated the standalone Mac comparison with that model before testing Sink. I did not switch the servers' loaded models.

| Route | Pi and Codex | Claude Code |
|---|---|---|
| LiteLLM to Mac server, first run | `mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS` | Not repeated for this model in part 2 |
| LiteLLM to Mac server, matched run | `mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` | `mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` |
| LiteLLM to PC server | `pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s` | `pc/qwen4-35b-a3b-gsq-rco-q4_k_s` |

### B. Standalone, no Sink

Each case used a fresh launch and the same arithmetic question. All 24 sends returned 42 within 60 seconds. Each row below applies separately to every route named. The settings shown are the complete thinking and effort fields observed, in launch order. No images.

| Harness and routes | Choice | Harness report | Relay observations |
|---|---|---|---|
| Pi 1.10.0, LiteLLM add-on 5.0.0, both Mac runs and PC | No choice → Low → High | `get_state` High → Low → High. Thinking content in all nine replies. | `/v1/chat/completions`, `reasoning_effort` was `"high"` → `"low"` → `"high"`. 15 tools. |
| Codex 0.177.3, both Mac runs and PC | No choice → Low → High | Launch report Medium → Low → High | `/v1/responses`, `reasoning` was `{"effort":"medium","summary":"auto"}` → `{"effort":"low","summary":"auto"}` → `{"effort":"high","summary":"auto"}`. 8 tools. |
| Claude Code 2.1.334, PC and matched Mac | No choice → Low → no choice | No separate level in print mode. Interactive label not tested in these launches. | `/v1/messages`, `output_config` was `{"effort":"high"}` → `{"effort":"low"}` → `{"effort":"high"}`. Every request had `thinking: {"type":"adaptive","display":"omitted"}`, `max_tokens: 128` and 12 tools. |

Temporary launch details matter here. Pi's first two offline starts lacked the saved model list and stopped before sending. The successful launches used copies of the settings and saved list with the relay substituted, the installed packages and the existing credential supplied through the environment. Codex and Claude Code had no usual LiteLLM address to replace in their settings. Codex used the usual configuration linked into a temporary home, a launch-only Responses provider, ephemeral read-only sessions and disabled external tool servers. It printed load warnings but completed the sends. Claude Code used a temporary settings copy, a launch-only Anthropic route, no saved sessions and the same output cap as the earlier check. Temporary homes removed. Saved picker preferences and the actual strength applied by either server were not tested.

### C. Test Sink on master

Docker client and engine 29.10.1. No previous test stack found. Both containers healthy. The Sink image revision matched local master, `9a03d5638005d5abb4b0b5753cf718ed8854e77e`. The test container could not resolve the relay's computer name. Its numeric route reached the relay and returned HTTP 401 without a credential. The owner completed setup using the numeric route. Both formats and Local models were on. All three harnesses showed Connected.

In Playwright I opened a fresh chat for each row, chose the exact matched name above, inspected the expanded model and effort picker before sending and sent the arithmetic question once. **All six pickers showed the selected model and LiteLLM via relay, with no thinking levels, effort control or default level displayed.** Low and switching away and back after Low were not tested because there was no level to select. All six answered 42 before the cutoff.

| Harness | LiteLLM route | Sink display | Relay fields |
|---|---|---|---|
| Pi 1.10.0 | Mac server | Thought · 13s | No thinking or effort fields |
| Pi 1.10.0 | PC server | Thought · 3s | No thinking or effort fields |
| Codex 0.179.0 | Mac server | Thought · 10s | `reasoning: {"summary":"auto"}`, no effort |
| Codex 0.179.0 | PC server | Thought · 2s | `reasoning: {"summary":"auto"}`, no effort |
| Claude Code 2.1.353 | Mac server | Thought · 25s | One request without tools and one with tools, detailed below |
| Claude Code 2.1.353 | PC server | Ran 1 command · 7s. Expanded view showed Thought for <1s. | One request without tools and two with tools, detailed below |

Pi and Codex used the same paths as standalone, each with eight tools. All five Claude Code requests used `/v1/messages` with `output_config: {"effort":"high"}` and `max_tokens: 32000`. The two requests with zero tools had no `thinking` field. The three with 25 tools had `thinking: {"type":"adaptive"}`. No images in any of the Sink requests. Screenshots are in the test folder's `screens` directory, named by harness, route and picker or answer, plus the expanded Claude Code PC view. The first Mac model was not tested inside Sink because the owner reported a different model loaded.

### D. What the harnesses reported inside the same test Sink

Separate read-only queries as the container's agent user with Sink's generated settings. No chat prompts in these queries. Below are the matching Qwen entries only. The address in Pi's reply is replaced by “relay”.

**Pi 1.10.0** — RPC with Sink's provider add-on and generated provider file, no saved session. `get_available_models` returned these entries.

```json
[
  {"reasoning":false,"input":["text"],"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0},"contextWindow":128000,"maxTokens":16384,"id":"mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","name":"mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","compat":{"supportsStore":false},"api":"openai-completions","provider":"sink-132dfbae-0454-41a6-9155-24f07dba41da","baseUrl":"relay/gw/p/132dfbae-0454-41a6-9155-24f07dba41da/openai"},
  {"reasoning":false,"input":["text"],"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0},"contextWindow":128000,"maxTokens":16384,"id":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","name":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","compat":{"supportsStore":false},"api":"openai-completions","provider":"sink-132dfbae-0454-41a6-9155-24f07dba41da","baseUrl":"relay/gw/p/132dfbae-0454-41a6-9155-24f07dba41da/openai"}
]
```

After selecting each model in the disposable process, `get_available_thinking_levels` returned `{"levels":["off"]}` for each. The `thinkingLevel` field of `get_state` was `"off"` both times. This was the current setting. No separate default appeared in the entries.

**Codex 0.179.0** — `app-server` with the running test process's launch arguments including the generated catalogue. `model/list` including hidden entries, no further page. The two tested routes returned empty effort lists and `"none"` as default. A preliminary launch without the catalogue arguments returned no matches and is excluded here.

```json
[
  {"id":"mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","model":"mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","upgrade":null,"upgradeInfo":null,"availabilityNux":null,"displayName":"mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","description":"","modelSpecialty":null,"hidden":false,"supportedReasoningEfforts":[],"defaultReasoningEffort":"none","inputModalities":["text","image"],"supportsPersonality":false,"multiAgentVersion":null,"additionalSpeedTiers":[],"serviceTiers":[],"defaultServiceTier":null,"availableAccessPrograms":null,"isDefault":false},
  {"id":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","model":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","upgrade":null,"upgradeInfo":null,"availabilityNux":null,"displayName":"pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s","description":"","modelSpecialty":null,"hidden":false,"supportedReasoningEfforts":[],"defaultReasoningEffort":"none","inputModalities":["text","image"],"supportsPersonality":false,"multiAgentVersion":null,"additionalSpeedTiers":[],"serviceTiers":[],"defaultServiceTier":null,"availableAccessPrograms":null,"isDefault":false}
]
```

**Claude Code 2.1.353** — new stream sessions using the respective running harness environments. The initialization answer used for supported models contained five entries per launch. Four per launch resolved to the selected Qwen. Each offered Low, Medium, High, XHigh and Max. No default effort field appeared. “Default” below names the model choice.

LiteLLM to Mac server

```json
[
  {"value":"default","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","displayName":"Default (recommended)","description":"Use the default model (currently sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S)","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"opus","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","description":"Custom Opus model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"sonnet","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","description":"Custom Sonnet model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"haiku","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S","description":"Custom Haiku model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true}
]
```

LiteLLM to PC server

```json
[
  {"value":"default","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","displayName":"Default (recommended)","description":"Use the default model (currently sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s)","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"opus","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","description":"Custom Opus model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"sonnet","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","description":"Custom Sonnet model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true},
  {"value":"haiku","resolvedModel":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","displayName":"sink-132dfbae-0454-41a6-9155-24f07dba41da/pc/qwen4-35b-a3b-gsq-rco-q4_k_s","description":"Custom Haiku model","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":true}
]
```

## Reading part 2: #7, #6 and #11 (Claude, 21 December 2026)

Based on Codex's part 2 above. Measured at the relay between Sink's gateway (or the standalone harness) and LiteLLM, on both the Mac and the PC route, Sink built from master `9a03d56`. The owner's priority (top of this file) is that the chosen level is the level sent. Defaults are minor.

**What part 2 settles for #7 (thinking slider):**

| Harness | Standalone: pick Low, then High | Inside Sink | Where it stops |
|---|---|---|---|
| Pi 1.10.0 | sends `reasoning_effort` low, then high, on both routes. The model thinks. | No levels in the picker. Sends no effort at all. | Sink's generated provider file declares the model `reasoning: false`, so Pi itself offers only "off" (Pi's own answer inside Sink). |
| Codex 0.177.3 / 0.179.0 | sends `reasoning.effort` low, then high, on both routes, although the Qwen is not in Codex's own model list. | No levels. Sends `reasoning` with no effort. | Sink's generated model list gives the Qwen no effort levels and default "none" (Codex's own answer inside Sink). |
| Claude Code 2.1.334 / 2.1.353 | sends `output_config.effort` low, then high. | No levels in the picker. Always sends high. | **Claude Code inside Sink itself reports the Qwen as `supportsEffort: true` with Low, Medium, High, XHigh, Max, and thinking off allowed.** Sink's picker discards this and shows none ("Provider entries: no effort", #145). |

- **Real blocker: NO for all three.** On both servers, through LiteLLM, each harness sends the level the user picks, and the servers answer. Sink's gateway already passes the fields through (Claude Code's effort arrived unchanged). Nothing in the harnesses, the gateway, LiteLLM or the servers stopped it. What stops it is only what Sink tells each harness and picker about the model. For Claude Code the harness already knows and Sink throws it away. For Pi and Codex the levels list has to come from somewhere, because the standard model lists don't carry one (part 1). That is a question of which source the rules allow, not a technical limit.
- **On purpose: still OPEN.** Part 2 adds nothing about intent. See the earlier Claude section.
- **Not shown:** whether each server really thinks harder at High than at Low. Part 2 shows the level is sent and the model thinks, not how much. This is a server question, separate from Sink.

**#6 (capability discovery):** part 2 shows the cost in one place. Inside Sink, Pi and Codex both believe the Qwen is text-only and can't think (Pi: `reasoning: false`, `input: ["text"]`; Codex: no levels, though it lists images). Claude Code works it out by itself. Verdicts stay OPEN, with the part 1 fact that the servers' standard lists say nothing.

**#11 (default level):** minor by the owner's priority. In Sink with no choice: Claude Code high, Pi none, Codex none. Standalone with no choice: Pi high (saved preference), Codex medium (config), Claude Code high. Verdicts stay OPEN.

**New lead, not a loss:** inside the test Sink the container could not resolve Docker Desktop's name for the Mac (`host.docker.internal`); the owner had to type the number. Probably the firewall's fixed DNS servers. Note for M4 and the Mac install docs, not part of this recovery.

## Stage 1 — the remaining items (Claude, 21 December 2026)

Source and history checks on master `756ac44` (same code as the `9a03d56` test Sink; only docs changed since) and the merge commits named, plus the go-public plan files in the owner's project folder (`PUBLIC-PLAN.md`, `STEP10-PLAN.md`), and the live results above. Verdict changes are copied into the two tables at the top. "YES (owner told)" means the owner was shown this cost before choosing. "YES (implementer)" means the implementer recorded the loss, which is not owner approval. Note for every item: the `AGENTS.md` priority rules that require owner approval for reducing local-model functionality were added on 20 December (commit b5aa5c4), after all these changes.

| # | Loss established? | On purpose? | Real blocker? | Evidence |
|---|---|---|---|---|
| 1 Slow servers | Yes (simulated, GPT) | OPEN, leaning no | NO (GPT) | The 20 s wait had a written reason: LiteLLM's model list is slow when a machine behind it is off (`DECISIONS.md`, "Is LiteLLM there?"). The go-public plan listed "the 20 s list wait" as "must become an optional extra" (`PUBLIC-PLAN.md`, part A), not as something to drop. Provider checks used 5 s each from step 3a (19ac610, written in `DECISIONS.md`). #181 removed the 20 s path; its description doesn't mention the wait. No record that dropping it was chosen. |
| 2 Last working list | Yes (simulated, GPT) | OPEN | **NO** | #178 explicitly kept the previous list when only the listing failed (`DECISIONS.md`, same entry). The spec keeps a last list only for a provider "that isn't reachable" (`PROVIDERS.md`, Models) and says nothing of a reachable provider whose list fails. The old code shows it can be done. |
| 3 Non-chat filtering | Yes (simulated, GPT) | OPEN | NO (GPT) | Two separate causes. (a) The old filter read LiteLLM's `mode` from `/model/info`; LiteLLM's standard list has no `mode` (live part 1), so through LiteLLM the filter has no input now: a cost of dropping `/model/info`. (b) The new filter (`provider-checks.ts`, `notChat`) matches 7 words where the old list had 12 modes; ocr, search, file, batch, vector_store and video_generation pass. No record of choosing (b). The Mac server's Whisper and MarkItDown are marked in `model_type`, which neither filter read. |
| 4 Image warning | Yes (code) | YES (implementer, parked) | OPEN | Unchanged. New fact: none of the owner's servers say in their standard list whether a model reads images (live part 1). LiteLLM's extra list said yes for every model. So for these servers no reliable source has been shown yet. |
| 5 Regression tests | Yes (code) | OPEN | OPEN | #180 (2486911) removed the positive capability tests together with the code they tested (for example "Single Codex catalog writer declares only discovered capabilities", "an attachment the harness or model can not take is refused"). Its description says the removed-list tests were "replaced by one check"; the positive capability tests aren't mentioned. |
| 8 Image understanding (Pi) | Yes (GPT, live) | OPEN | OPEN | Pi's Provider entries never declared images (#140). The old LiteLLM entries did; #179 moved LiteLLM onto the Provider path and #180 deleted the old entries (dsh's too, see #25). Inside the test Sink Pi reports the Qwen as `input: ["text"]` (part 2). The implementer recorded only the image *refusal* loss, not Pi's or dsh's image *delivery*. Enabling image input alone made both models read the image (GPT), so the harness, gateway and servers can do it; the open part is the source of the yes/no, as for #7. |
| 9 Parallel tools | No | – | – | Codex asked for parallel calls with the old and the new list (GPT). The old list also said false for these models. |
| 10 Reasoning summaries | No | – | – | Codex asks for automatic summaries inside Sink today (`reasoning.summary: "auto"`, part 2), as before. |
| 11 Default level | Partly | OPEN | OPEN | Minor by the owner's priority. See part 2 reading. |
| 12 Claude Code roles | No | – | – | The owner's M3 test on the VPS passed: the Haiku role sent subagents to a local Qwen (`HANDOVER.md`, section 1). Effort per role is part of #7/#19, not a separate loss. A real Claude subscription with a local role is still untested. |
| 13 Context and output sizes | Yes, through LiteLLM | **YES (owner told)** | **NO** | The step 10 choice told the owner: "Context sizes for models behind LiteLLM come from the number you type in Settings → Models, or from LiteLLM's standard model list if it reports one … Also removes the step 5 extra that asks the servers behind LiteLLM" (`STEP10-PLAN.md`). Owner chose "drop both" (14 December). The standard way, `max_input_tokens` in LiteLLM's own config, is not set today (LiteLLM sends null, part 1), and inside Sink Pi falls back to 128,000 / 16,384 for both Qwen (part 2). Direct Providers still read sizes (Mac: 262,144). Typed numbers in Settings → Models still work. |
| 14 Compaction point | Yes (the PC's built-in 131,072) | **YES (go-public plan)** | **NO** | The only automatic point was Sink's built-in "PC (Strata)" default. The go-public plan lists the built-in Mac and PC limits for removal (`PUBLIC-PLAN.md`, part B). No server has been shown to report a compaction point. Typed points still work, except the same-name case (#18). |
| 15 Harness model lists | Yes (code) | **YES (implementer)** | OPEN | #180's commit message names "the kept harness model lists (Pi get_available_models, Codex model/list)" as removed, and a test now checks that "a harness's own report of its models never adds a choice" (`review-b-recheck5.test.ts`). Part 2 shows the cost: Claude Code's own report inside Sink knows the Qwen's levels and Sink doesn't use it (#7). |
| 16 Large first message | Yes (GPT) | **NO** | **NO** | The 1 MB waiting limit was designed for input typed while a connection reconnects (`SINK-STATUS.md`, M2a), not to drop a first message. The same input goes through once connected, in pieces (GPT). A bug, not a choice. |
| 17 Cleared models coming back | Yes (simulated) | OPEN | OPEN | The spec only covers a key change. Minor. |
| 18 Same name, Codex settings | Yes (simulated) | OPEN | OPEN | Review B part 4 chose the smaller size for a shared name (`SINK-STATUS.md`); taking over the sign-in entry's effort and dropping the local compaction point were not recorded. |
| 19 Claude effort after a switch | Yes (GPT, stand-ins) | OPEN | OPEN | Matters for the owner's priority: the level sent can be one the user never chose for this model. Needs a live switch test. |
| 20 Pi Off but thinking | Yes (live) | OPEN | OPEN | Inside Sink, Pi says Off and sends nothing, and the Mac model still thought for 13 s (part 2). A wrong display, against the owner's priority. Explicit Off did stop thinking on the PC (GPT). |
| 21 Experimental features switch | Yes (code) | **YES (implementer)** | **NO** | #180 and #181 both say it in their descriptions: the switch now follows the provider's Local models setting, and the separate switch is gone. Claude Code still sent effort with the restriction on (GPT), so it doesn't explain #7. |
| 22 Carrying LiteLLM numbers and roles | Yes | **YES (owner told)** | **NO** | `STEP10-PLAN.md`: "Numbers typed in Settings → Models for LiteLLM models are not carried over. You type them again", under "as you chose for keys" (no transition code). |
| 23 Codex sending images | No | – | – | Codex sent the image with both lists (GPT). Inside the test Sink Codex lists the Qwen with image input (part 2). |
| 24 Codex sign-in effort picker | Not tested | OPEN | OPEN | Needs a signed-in Codex. |
| 25 dsh images and thinking | Yes for images (code) | OPEN | OPEN | #180 removed dsh's LiteLLM entry, which carried `input`; its Provider entries carry names and sizes only (`dsh.ts`). Not tested live. |
| 26 Server Stats compacting through LiteLLM | Yes (code) | **YES (implementer)** | OPEN | Parked in #181 and `DECISIONS.md` (step 12, part 2): where LiteLLM sends a model came only from `/model/info`. The step 10 choice described `/model/info` as "which computer it goes to", so the owner was told the machine half, not this sign. No standard answer says where LiteLLM sends a model. |

**What stands out for the owner's priority (the chosen level is the level used):** #7 (no levels in Sink for all three harnesses, no technical limit), #19 (Claude Code can send a level carried over from another model) and #20 (Pi says Off while the model thinks). #8 and #25 (images for Pi and dsh) have the same shape as #7: the harness can do it, and Sink tells it the model can't.

### Still needs the live setup

1. **#19** In the test Sink with the relay: Claude Code chat on a signed-in model or a second local model, change the level, switch to the Qwen, send; switch back and forth once more; then restart the test stack and send again. Record `output_config` at the relay each time.
2. **#24** Codex signed in with the owner's own account, in the test Sink: open the picker for a signed-in model, pick Low and High, send, record at the relay or in Codex's own log.
3. **#25** dsh in the test Sink: picker, a send with a test image, and the fields at the relay.
4. **#8** Pi in the test Sink: attach a small test image to a Qwen chat and record the image count at the relay.
5. **#12** With a real Claude subscription in the test Sink: set the Haiku role to the local Qwen, run a task that starts a subagent, and record which model and effort reach the relay.

## Live checks on the Mac, part 3 (Codex, 21 December 2026)

Read-only investigation. No code or changes to the owner's real setup. Only the isolated test Sink, its test folder and this appended section were in scope. No keys, passwords, addresses or message text in the evidence. Screenshots in the test folder's `screens` directory are cropped to controls, attachments, work summaries and reply footers. Each send had a 60-second cutoff. The relay measures requests leaving Sink's gateway for LiteLLM. It cannot show the thinking strength a server applied.

Docker client and engine 29.10.1. Both test containers were healthy. The part 2 relay was down. I restarted its existing script. Its model list returned HTTP 401 without a credential. The saved LiteLLM via relay Provider worked. Sink started on `9a03d56`. The requested Compose restart pulled `df6bcf9`. The Git comparison showed only this investigation document changed. Settings after restart showed Claude Code 2.1.353, Pi 1.10.0 and Codex 0.179.0 (`p3-version-*`). I did not independently read the pre-restart harness versions.

### #19 — Claude Code before and after restart

I selected each of the 22 entries in a new Claude Code chat. No level appeared. I followed the Mac-only fallback with `mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S`. Low, High and switching between models after choosing a level were **not tested** because there was no level to select. High below was observed at the relay. I did not choose it.

| Arithmetic send | Screen | Relay in UTC, in arrival order |
|---|---|---|
| Before restart | Thought · 1s, correct number | 17:35:26.556, 0 tools, no thinking field. 17:35:26.557, 25 tools, `thinking: {"type":"adaptive"}`. |
| After Compose down and up -d, volumes kept | Reopened the same chat, verified the first turn was still there, then saw Thought · 1s and the correct number again | 17:36:27.238, 25 tools, `thinking: {"type":"adaptive"}`. |

All three requests used `/v1/messages`, `output_config: {"effort":"high"}`, `max_tokens: 32000`, zero images and no other logged effort or reasoning fields. Screenshots `p3-19-picker`, `p3-19-before-*` and `p3-19-after-*`.

### #8 — Pi image

I made a 64×64 PNG, red on the left and blue on the right, and attached it in a fresh Pi chat for each route. Both showed the thumbnail before sending. Both replies indicated the image was missing and gave neither colour.

| LiteLLM model | Screen | Relay UTC | Images | Screenshots |
|---|---|---|---|---|
| `mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` | Thought · 4s | 17:37:08.619 | 0 | `p3-8-mac-*` |
| `pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s` | Thought · 3s | 17:37:22.639 | 0 | `p3-8-pc-*` |

One `/v1/chat/completions` request each, eight tools each. Neither had any of the logged thinking, effort, reasoning, output configuration or token limit fields.

### #25 — dsh

Settings → Harnesses initially showed Install. When I returned after the owner's installation it showed Connected, v0.3.0-rc.4. I opened the Qwen checks workspace in dsh, chose `mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` under LiteLLM via relay and reopened the model menu. It showed Model and Agent teamwork. Off belonged to Agent teamwork. I saw no thinking control or level in that menu or the composer.

| Action in the same chat | Screen | Relay |
|---|---|---|
| Arithmetic | Completed in 12s, correct number | Two `/v1/chat/completions` requests for the selected Mac model. At 17:48:18.814 UTC, 0 tools. At 17:48:18.815 UTC, 32 tools. Both had 0 images and none of the logged thinking, effort, reasoning, output configuration or token limit fields. |
| Attached the same PNG and asked for the colours | 64×64 thumbnail. The draft stayed in place. I repeated Send twice to read and capture the brief warning that this model does not support images and to switch models. No answer. I cleared the unsent draft. | No model request on any of the three clicks. No image count or other fields to report. Image understanding **not tested** because dsh stopped the send. |

Screenshots `p3-25-install`, `-connected`, `-version`, `-controls`, `-menu`, `-math`, `-image` and `-warning`.

### #24 — Codex with its own sign-in

After the owner signed in, I used Codex 0.179.0 through its own OpenAI sign-in. I checked the slider positions and read only the model, time and effort data from Codex's own session logs inside the test container. No model request appeared at the relay for any of the four sends.

- GPT-5.5 appeared in the signed-in list. In a fresh chat it initially showed Medium. The choices were Low, Medium, High and Extra High. Codex rejected both attempts as unsupported for a ChatGPT account.
- In another fresh chat I chose GPT-6.3-Astra, the first signed-in entry. It initially showed Low. The choices were Low, Medium, High, Extra High, Max, Ultra and Persistent. I stepped through all seven positions, returned to Low for the first send and selected High for the second. Both answers were correct. Initial values here are what the picker showed on selection.

| Model and choice | Screen after sending | Codex session log, UTC and `turn_context.payload.effort` |
|---|---|---|
| `gpt-5.5` Low | Unsupported account/model combination, 1s, picker still Low | 17:52:23.456, `low` |
| `gpt-5.5` High | Same error, 1s, picker still High | 17:52:50.560, `high` |
| `gpt-6.3-astra` Low | Correct number, 2s, picker still Low | 17:53:37.854, `low` |
| `gpt-6.3-astra` High | Correct number, 1s, picker still High | 17:53:52.615, `high` |

The signed-in picker and Codex's recorded choice agreed on every attempt. The log does not establish how much thinking OpenAI applied. Screenshots `p3-24-default`, `p3-24-low-*`, `p3-24-high-*` and `p3-24-astra-*`.

### #12 — Claude Code with a subscription and local roles

I verified in Settings → Models that Haiku and Helper both showed `mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` from LiteLLM via relay. In a fresh Claude Code 2.1.353 chat I selected Sonnet 5.5 through its own sign-in (`claude-sonnet-5-5`). The picker showed Medium before and after the send. I asked for the arithmetic task to be delegated. Sink showed Ran 1 subagent · 15s, marked it completed and displayed the correct number.

The relay saw only the Mac Qwen above, twice on `/v1/messages`. Both requests had `max_tokens: 32000` and 0 images. No other reasoning or effort fields appeared outside the fields below.

| UTC | Tools | `output_config` | `thinking` |
|---|---|---|---|
| 18:01:33.060 | 0 | `{"effort":"high","format":{"type":"json_schema","schema":{"type":"object","properties":{"title":{"type":"string"}},"required":["title"],"additionalProperties":false}}}` | Absent |
| 18:01:34.981 | 10 | `{"effort":"high"}` | `{"type":"adaptive","display":"summarized"}` |

The first request asked for a title. The relay did not label the roles, so the two requests cannot be assigned to Haiku and Helper independently from that log. The signed-in Sonnet request was outside the relay. Screenshots `p3-12-Haiku`, `p3-12-Helper`, `p3-12-picker`, `p3-12-sonnet-work` and `p3-12-sonnet-footer`.

## Reading part 3 (Claude, 21 December 2026)

Based on Codex's part 3 above, in the test Sink (`9a03d56`, then `df6bcf9` after the restart; only docs differ). Verdicts at the top updated where they changed.

- **#8 Pi image: loss confirmed inside Sink, on both routes.** Pi showed the picture before sending, then sent zero images, and both models said the image was missing. Verdicts unchanged (OPEN / OPEN). Same shape as #7: GPT showed the harness and servers handle the image once Pi is told the model reads images.
- **#25 dsh: image loss confirmed inside Sink; no thinking control.** dsh itself refused to send the picture ("this model does not support images"), because Sink's settings for dsh don't say the model reads images (#180 removed the entry that did). dsh showed no thinking control and sent no effort. Verdicts unchanged (OPEN / OPEN).
- **#24 Codex with its own sign-in: no loss.** The picker offered the account's levels, and the level Codex recorded matched the choice every time (Low and High). The GPT-5.5 refusal came from OpenAI for that account and model, not from Sink.
- **#12 Claude Code roles: routing works.** With a real subscription, a subagent on the Haiku/Helper role went to the local Qwen and answered. New lead for the owner's priority (**#27** below): the main chat was set to Medium, and both local-role requests asked for High.
- **#19 Claude level after a switch: could not be tested** as planned, because no model in the test Sink offered a level to choose (the #7 loss). What was seen: with no choice, every local request asked for High, before and after a full restart. GPT's stand-in test of the carried-over level stays the only evidence; it can be retested once levels are offered again.

### New lead

| Function | On purpose? | Real blocker? | Evidence and limits |
|---|---|---|---|
| 27. Claude Code local roles follow the chat's level | ON PURPOSE (Claude Code's own) | NO | Part 3: main chat on the signed-in Sonnet at Medium; both requests for the local Haiku/Helper role asked for High. Settled 2026-12-22: real Claude Code 2.1.355 run alone, without Sink, with `--effort medium` and the Haiku role on a local model name, sent `effort: medium` for the main model and `effort: high` for the subagent on the Haiku role. Sink passes it on unchanged. |

**Stage 1 is now complete as far as live checks reach.** What remains open is whether the losses with no record (#1, #2, #3b, #5, #7, #8, #25) were chosen, which the repository can't answer further, and the comparisons noted as not tested in each part.

## Stage 2 — what each part already handles (Claude, 21 December 2026)

What each harness, the gateway and each server already do for thinking levels and images, from the live checks above, the harnesses' own documents and Sink's code on master. This says where the facts live and what Sink is left to do. It is not yet a plan: how to fill each gap, and which source to use, is Stage 3 and needs the owner's choice. The owner's priority (top of this file) decides the order: a chosen level that is shown, sent and applied comes first.

### Who knows what

| Part | Thinking levels | Images | Evidence |
|---|---|---|---|
| **Claude Code** | Knows by itself. Inside Sink it reports the local Qwen with Low, Medium, High, XHigh, Max and "thinking off" allowed, and sends the chosen level as `output_config.effort`. Needs nothing from the server. | Sends images itself (GPT, earlier phases). | Part 2, D; part 1, check 2. |
| **Pi** | Knows only what its model entry says. With `reasoning: true` it offers off to high and sends `reasoning_effort`; `thinkingLevelMap` chooses which levels show and what value goes out (Pi's [models document](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/models.md#map-thinking-levels)). Sink's entry gives none of this, so Pi offers only "off" and sends nothing. | Sends images only when the entry says `input: ["text", "image"]`. Sink's entry doesn't, so Pi drops the picture. | Part 2, B and D; part 3, #8; Pi's docs. |
| **Codex** | Sends whatever level it is told, even for a model it doesn't know. Its picker levels and default come from the model list Sink writes (`supported_reasoning_levels`, `default_reasoning_level`), which Sink leaves empty. | Lists the Qwen with image input inside Sink and sends images. | Part 2, B, C and D. |
| **dsh** | Shows no thinking control for the Qwen and sends no effort. dsh uses Pi's library for these routes, so its model entry is likely read like Pi's; not checked against dsh's own docs. | Refuses images, because Sink's entry for dsh doesn't say the model reads them. | Part 3, #25; `dsh.ts`. |
| **Sink's gateway (M3)** | Passes the level through unchanged (`output_config`, `reasoning_effort` and `reasoning` all arrived as sent). | Passes images through. | Parts 2 and 3; GPT phase 1. |
| **LiteLLM** | Its standard list says nothing; its extra list (`/model/info`) says yes or no for thinking, including for non-chat models. Passes the level through. | Same: yes or no in the extra list only, true for every model. | Part 1; GPT phase 5. |
| **Mac server (oMLX)** | Its standard list says nothing; its own status page lists the levels and a default for the loaded model. | Standard list says `model_type: "vlm"`. | Part 1; GPT phase 1. |
| **PC server (llama-swap)** | Standard list says nothing; the loaded model's own template names its levels. | The model's own properties say vision; the standard list doesn't. | Part 1; GPT phase 1. |

### What Sink is left to do

1. **Claude Code: stop hiding what it already reports.** Today the picker throws away the levels Claude Code gives for Provider models. No new source of facts is needed.
2. **Pi, Codex and dsh: give each harness three facts per model, because nobody else gives them: whether it thinks, which levels it takes, and whether it reads images.** The harnesses then do the rest themselves. The gateway needs no change.
3. **Keep the level the user chose.** The level shown must be the level sent. Today Pi shows Off while the model thinks (#20), Claude Code can send a level left over from another model (#19), and a local role asks for High while the chat is on Medium (#27, still to compare with standalone).

### Where the three facts could come from (for Stage 3)

No standard model list from the owner's servers carries them (part 1). The sources that exist:

- **The harness itself.** Works for Claude Code only.
- **The owner, per model, in Settings → Models.** Sink already keeps typed context sizes, output limits and compaction points there, so this would be the same place.
- **A server's own extra page.** For example, oMLX's status page, the model's template on the PC, or LiteLLM's `/model/info`. These are custom, one brand each. The owner's rule is standard first.
- **Anthropic's standard `capabilities` field**, when a server fills it. None of the owner's servers do today.

Each source has a cost. Stage 3 sets them out for the owner to choose.
