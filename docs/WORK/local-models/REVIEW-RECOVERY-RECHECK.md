# Local model recovery recheck · PR 305

## Summary

I checked `7acfc88` against `ced6dff` and repeated the eight cases from PR 304. Codex kept pictures, levels and separate chat histories. Pi itself makes Low and High identical for some Google-format models. Claude Code itself chose High for the Haiku helper.

The main chat can still lose Low or High after a restart. The deciding factor is whether the provider has finished listing its models. I also found two regressions in model lists.

**Not safe to merge pull request 305 because sending while the list loads can permanently clear the chat’s saved level, and a temporary page failure can erase a saved list.**

## Eight verdicts

1. **Partly fixed · Claude Code after restart.** I picked Low, changed from qwen3-30b to qwen-small, sent, stopped fake Sink and started it again with the same data. With the model listed but its levels still unknown, the first message and a queued message both carried Low. The chat still held Low after Stop. A fresh chat started with no saved choice and learned five levels. With the list itself still missing, both Low and High failed in separate runs. See A below. Evidence in `web/src/lib/effort-levels.ts:33–40` and `server/src/sessions/turns.ts:109,484–488`.

2. **Fixed · Codex and two providers sharing a model name.** I gave both providers `reviewbox`. A refused pictures, B allowed them and offered Off, Low, High and Max. B received the picture and High both alone and with A listed first. I then ran two chats in one project, alternating providers. I held A’s third reply until B finished, then closed all Codex programs and continued both chats. Each receiver saw only its own chat’s messages. B’s fourth request contained all four pictures. Off arrived as `none`, and Low, High and Max arrived as selected. Reversing the order and leaving B’s abilities at Not set also preserved pictures. See `server/src/connectors/codex-rpc.ts:598–613` and `server/src/connectors/codex/processes.ts:69–99`.

3. **Fixed · Pi on Google’s format.** Tick Off, Low, High and Max. The picker offers the first three and the settings Pi reads exclude Max. For `reviewbox`, Off sent a budget of zero. Low and High each sent −1, meaning automatic. I repeated this with Pi alone, without Sink’s settings, with the same results. For `gemini-3-flash` the same receiver got distinct LOW and HIGH in both runs. The owner’s choices therefore have different effects depending on the name Pi sees. See `server/src/connectors/pi/models.ts:28–39`, `server/src/connectors/pi-models-config.ts:72–90,112–120` and Pi 1.8.0’s `dist/api/google-generative-ai.js:245–266` and `dist/api/google-shared.js:39–100`.

4. **Partly fixed · Refused key, empty or missing list.** Start with two OpenAI-compatible models and one Anthropic model at one address. Keep the key unchanged. Return 401, 403, an empty list, 404 or a reply without a list on the first page. Follow with 500, 503 or a lost connection. I restarted the list service from the same folder between checks. Only the unaffected Anthropic model survived. A refusal on page two still leaves page one saved. See C and `server/src/provider-checks.ts:981–984`.

5. **Partly fixed · Page two breaks.** Start with one and two. Return one, then 503 on page two. Both remained available, with a kept date. Both survived a later 500 and a stopped server. With no previous list, Sink showed one, warned about the incomplete list and kept one offline. After a complete replacement listing only one, two stayed gone offline. A first page with no chat models still causes loss. See B and C. Evidence in `server/src/provider-models.ts:356–395`.

6. **Left on purpose · First check.** I added two unchecked providers and delayed one list by 19 seconds. The fast check finished in 22 milliseconds. At 6.1 seconds its model was available and Sink accepted a new chat. By 8 seconds the chat had reported five levels. Settings got both lists at 19.04 seconds. A separate direct check took 19.00 seconds. The fast provider and chat could work during the wait. See `server/src/provider-models.ts:158–185` and `server/src/routes/providers.ts:131–136`.

7. **Partly fixed · Non-chat models.** All 12 specified kinds stayed hidden. All five original examples appeared, including `video_chat`, `chat_with_images` and `audio_chat`. An actual image-making kind now gets through too. See D and `server/test/non-chat-models.test.ts:11–24,43–60`.

8. **Fixed · dsh warning.** The note appears under Levels when Thinks is Yes. It says dsh needs a choice besides Off and that Google’s format gets no Max and dsh also gets no Off there. This matches the generated settings. Off alone gave no explicit level on the OpenAI-compatible format. Off, High and Max on Google’s format left only High. The warning explains the limitation. The limitation remains. See `web/src/components/settings/ModelAbilities.tsx:84–85,146–148`, `server/src/connectors/dsh.ts:104–129` and `server/test/dsh-model-abilities.test.ts:38–61`.

## Findings from the additional checks

### A · High · Left over from the first review · A slow list clears the level

1. Use a Claude Code chat on a provider model. Save Low and check the saved chat. Restart fake Sink with the same data folder. Have the provider wait 18 seconds before answering the model list.
2. Reopen the chat and send while the provider model is still absent from the list. Repeat with High. I set Low with the slider and seeded High through a normal send to the session before restarting.
3. In Chrome the model name was correct both times. The send contained an empty level and the saved value became empty. After the delayed list arrived in the High run, all five levels were available and the saved choice was still empty.

The fix needs a model entry saying its levels are pending. While the list loads there is no entry to say that. The browser sends a reset and the server saves it. See `web/src/components/Composer.tsx:389–401,772`, `web/src/lib/effort-levels.ts:39–40`, `web/src/state/store.tsx:1537–1542` and `server/src/sessions/send.ts:367`. Preserve the saved choice until Sink knows what this model offers.

### B · Medium · New in PR 305 · A temporary failure erases the last complete list

1. Save a complete list with two chat models. On the next check return only an embedding model on page one, with a marker for page two. Return 503 on page two.
2. The two saved models still appear as kept. Stop the provider, restart the list service on the same data and check again.
3. On `7acfc88` both disappear. On `ced6dff` both return offline. An empty first page with a next-page marker caused the same loss on this branch.

After filtering, page one contains zero chat models. Sink treats the same check as both a temporary failure and an empty answer. It shows the old list once while deleting the saved copy. See `server/src/provider-checks.ts:550,653,721–728,788–793` and `server/src/provider-models.ts:351–369,384–395`.

### C · Medium · Left over from the first review · A refusal on page two saves a partial list

Save one and two, then return one with a next-page marker. Return 401 on page two. Stop the server and reopen the saved lists. One comes back offline. Repeating with 404 or a successful reply missing the list also kept one. The old two-model list is gone, but the refusal did not end the kept list for that format. This proves stale visibility only. It gives no evidence that a refused key can run a model.

Page one makes the overall result “found”. The later refusal never reaches the rule for ending the saved list. See `server/src/provider-checks.ts:649–670,714–728,788–793,982–984` and `server/src/provider-models.ts:359–369`.

### D · Medium · New in PR 305 · An image generator appears as a chat choice

[0G’s image generation guide](https://pc.0g.ai/docs/capabilities/image-generation) lists `minimax-image-01` under the type `text-to-image` on its standard model list. I replayed that name and type in a local OpenAI-compatible list. It was hidden on `ced6dff` and offered on `7acfc88`. Sink converts the type to `text_to_image`, which is missing from its exact matches. Recognize this explicit image-making kind while keeping unfamiliar chat kinds visible. See `server/src/provider-checks.ts:482–492,504–530,550` and `docs/NEW DOCS/PROVIDERS.md:68`.

### E · Low · New in PR 305 · The description of Pi includes Off by mistake

The statement that every level lets an unfamiliar Google-format model choose for itself includes Off. Repeat verdict 3 with Off and inspect the thinking budget. It is zero both ways. The distinction matters for someone trying to disable thinking. See `docs/NEW DOCS/PROVIDERS.md:93` and Pi’s `dist/api/google-generative-ai.js:245–251`.

## What I tested

- **Item 27 confirmed for the tested setup.** I ran Claude Code 2.1.334 without Sink in a fresh home and clean environment for each level. A local receiver answered the first Sonnet 4.6 request with an Agent call for a general-purpose helper using Haiku. I assigned the Haiku role to `reviewbox`. The main requests kept Low, Medium, High and Max respectively. All four helper requests asked for High. This independently reproduces the behavior described in `docs/WORK/local-models/Sink local models - On purpose or real blocker.md:483`.
- In a temporary clone, npm install, build, typecheck, lint, format, format:check and test passed. **1,220 passed, 77 skipped, zero failed.** Neither known root failure occurred. I found no deleted, weakened or newly skipped tests in the changes.
- In Chrome, the Claude provider test passed 9 checks and Settings → Models passed 11, including saving, reloading and Reset. I used separate fresh fake servers, then reused the Claude data for restarts. I checked browser sends and saved sessions separately.
- Real Codex 0.177.3 ran through Sink’s connector and gateway against two local receivers. Pi 1.8.0’s OpenAI-compatible requests carried pictures and distinct Off, Low, High and Max values. I found no change to the gateway that rewrites request contents. Finding A happens before the harness builds its request. I found no other changes to tools, streaming, compaction, sign-in or saved settings in this diff.

## Unproven

I could not find dsh installed, so I could not check its own page, outgoing requests or picture handling. I tested Pi’s project library, not a complete Pi chat. Claude restart tests used fake Claude Code. The standalone helper test used the installed version, not 2.1.355 from the decision, and does not establish every possible helper or model combination. Local receivers prove what was requested, not how much a model actually thinks. I did not run live provider accounts, the owner’s servers, the phone layout, Docker or the VPS.
