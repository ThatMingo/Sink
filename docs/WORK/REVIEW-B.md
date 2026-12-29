# Sink review B

Reviewed steps 4–9b on master at `cea63ac`. **I recommend fixing findings 1–5 before public release.** They concern where chats go, who controls a sign-in, and what happens if a program repeats a secret. I found no evidence of an actual leak or lost chat. Only this report was added to the separate local copy. Nothing was committed or pushed.

## 1. Pi can keep using an old provider or key — High

`server/src/connectors/pi/processes.ts:61–83,142–147`, `server/src/connectors/pi/connector.ts:647–684,840–855`, `server/src/index.ts:79`

Pi gets keys when it starts. Editing a provider updates the file and the model list, but Sink can reuse Pi without checking whether its settings changed. Even after removal, Sink asks that running Pi to select the old model. If Pi still knows it, the next message can go to the old server.

**Fix.** Check the saved provider before sending. Start a fresh Pi when its addresses, keys or models change, and resume the chat there.

## 2. A busy Codex chat can leave another chat on old settings — High

`server/src/connectors/codex/processes.ts:71–75,86–105,124–130`

Two chats in one project can share Codex. If one is answering while you change a provider’s address or key, Sink detects the change but gives the second chat the old program anyway. That program still has the old key.

**Fix.** Let the first chat finish. Use a new program for new messages whenever settings differ.

## 3. A repeated provider key can reach Chat or the Git Panel — High

`server/src/connectors/pi/processes.ts:219–231`, `server/src/connectors/pi/rpc-events.ts:300–313`, `server/src/sessions/turn-events.ts:507–516`, `server/src/config.ts:244–268`, `server/src/commit-message-model.ts:62–72`

If a provider repeats a key in plain text, Pi’s error can appear in Chat. Pi also cleans only the LiteLLM key from its diagnostic output. Sink cleans the separate error record more thoroughly, but that does not change the chat. Git also returns a successful model reply as the proposed commit message without removing a repeated key.

**Fix.** Remove the keys given to the program from errors, diagnostics and replies before saving or displaying them. Test with harmless stand-in keys, including one split across two pieces of output.

## 4. Two sign-ins can start and only one gets stopped — High

`server/src/harness-sign-ins.ts:100–124,163–180`, `server/src/routes/harnesses.ts:154–169`, `server/src/sessions/sign-ins.ts:88`

I started two fake sign-ins together. Both started and closing all sign-ins cancelled only one. The second replaced the first on the card. The first can still finish, and its timer can cancel a later attempt. Also, every signed-in browser gets the same pending card. Another Sink user can cancel it or submit a code. The shared harness account is intentional, but the controls do not distinguish attempts or users.

**Fix.** Reserve the harness before starting the program. Tie the code, timer and Cancel to that attempt and the initiating Sink user. Keep the final account status shared.

## 5. Sign-in failures can show private text — High

`server/src/connectors/claude/sign-in.ts:39–47,89–98,125–132`, `server/src/connectors/codex/sign-in.ts:100–114`, `server/src/harness-sign-ins.ts:196–202`, `web/src/components/settings/HarnessSignInPart.tsx:184–194`

Claude Code’s last output line or Codex’s failure text can become the message on everyone’s card. If the program repeats the pasted code or a login secret, Sink displays it. I did not see either real harness return a login token.

**Fix.** Show known safe reasons for refusal and expiry. Use a plain failure message for unexpected output and keep raw sign-in text out of logs.

## 6. Claude Code can hang on Cancel or expiry — Medium

`server/src/connectors/claude/sign-in.ts:117–128`, `server/src/harness-sign-ins.ts:168–180`

Sink asks Claude Code to stop once and waits without a deadline. If the program ignores that request, Cancel can keep spinning. If no link arrives, Sink reports failure after 30 seconds without confirming that the program stopped.

**Fix.** Give the program a short time to close, then force it to stop and confirm it has ended. Use the same cleanup for all endings.

## 7. A late account check can undo Log out on screen — Medium

`server/src/harness-sign-ins.ts:87–96,154–160`, `server/src/sessions/harnesses.ts:263–269`

A Refresh started before Log out can finish afterwards. Its old “signed in” answer can restore the account and models while the card still says “Logged out.” This does not prove that the real login was restored.

**Fix.** Ignore account checks started before a newer login or logout. Confirm the final account state before announcing success.

## 8. Direct providers can exceed the context size — Medium

`server/src/provider-models.ts:154–161`, `server/src/connectors/pi-models-config.ts:35–39`, `server/src/connectors/dsh.ts:88–91`, `server/src/connectors/claude/models.ts:160–169`

LiteLLM limits are capped, but direct providers skip that step. I reproduced dsh settings with an 8,192-token context and a 99,999-token output limit. These paths can also set an output limit with no known context.

**Fix.** Apply the shared limit check to every provider before preparing harness settings. Leave limits unset when the context is unknown.

## 9. Codex shares limits between models with the same name — Medium

`server/src/connectors/codex-rpc.ts:700–736,770–775`

I gave two providers the same model name with contexts of 65,536 and 8,192. Codex got one entry with 65,536. The smaller model can run out of room before Codex expects it. A matching subscription model can also lose Codex’s own description.

**Fix.** Give each running Codex the model details for its selected provider. Keep separate programs when those details conflict.

## 10. Old model sizes can follow a changed LiteLLM route — Medium

`server/src/litellm.ts:687–720`, `server/src/litellm-backends.ts:73–81`

Sink remembers sizes by LiteLLM model name alone. If that name moves to another server that reports no size, the old number survives. Also, when two saved addresses share a host and port but use different paths, Sink picks the first matching key even if the second path matches exactly.

**Fix.** Remember the server address and target model with each size. Match the configured path first and skip ambiguous key choices.

## 11. Opening the model picker does not refresh providers — Medium

`web/src/components/Composer.tsx:1354–1377`, `web/src/lib/commit-message-models.ts:57–69`, `server/src/provider-models.ts:106–117,149–155,183–186`

The Composer opens the list it already has. Git asks for saved checks without an age limit. A cloud provider that went offline after launch can still look available. Immediately after an address edit, the old list can also appear beside the new address.

**Fix.** Request fresh checks when either picker opens. Use a saved result only while it matches the current settings and key.

## 12. Some model names select the wrong route — Medium

`server/src/connectors/harness-providers.ts:50–54`, `server/src/connectors/pi/connector.ts:795–797,840–849`, `server/src/sessions/send.ts:299`

I checked a plain LiteLLM name, `sink-team/qwen`. Codex treated it as a removed provider. Separately, when a message supplies the model directly, Pi can skip switching back to LiteLLM if its current provider has the same short model name. The usual picker also sends a separate switch request, so this second case depends on how the message is sent.

**Fix.** Save the provider separately from the model name. Compare both before every send and preserve existing LiteLLM names.

## 13. Claude Code can show subscription models under LiteLLM — Medium

`server/src/connectors/claude/turn-state.ts:333–350`, `server/src/connectors/claude/models.ts:322–349`, `server/src/connectors/claude/format.ts:131–153`

After a subscription chat starts, its reported models go into a shared list labelled LiteLLM. Turning off Use own sign-in hides the Claude Code group but can leave those names under LiteLLM, even without a LiteLLM address.

**Fix.** Keep each provider’s reported models separate. Only show LiteLLM entries when LiteLLM is configured.

## 14. A working harness can say it is disconnected — Medium

`server/src/connectors/pi/connector.ts:196–201`, `server/src/connectors/codex/connector.ts:106–107`, `server/src/connectors/claude/connector.ts:164–171`, `server/src/sessions/harnesses.ts:233–249`

With a working direct provider and no LiteLLM, the harness card can still report a connection failure. A failed LiteLLM check can also override a working connection elsewhere.

**Fix.** Base the card on the connections the harness can use. Show a LiteLLM failure against LiteLLM.

## 15. The firewall and the card read lists differently — Medium

`compose.playground.yaml:62–85`, `server/src/firewall.ts:59–66`, `server/src/litellm.ts:701–709`

The firewall accepts entries separated by spaces or commas. The card understands only commas. Two allowed servers separated by a space can both appear blocked. Separately, the check for sizes behind LiteLLM does not consult the firewall before trying a saved server.

**Fix.** Read both lists the same way in both places. Skip blocked addresses when looking up sizes too.

## 16. Chat and the picker omit useful error details — Low

`server/src/provider-models.ts:362–365`, `server/src/connectors/codex/capabilities.ts:98–108`, `server/src/connectors/pi/rpc-events.ts:300–313`

Codex’s picker says a provider did not offer the Responses API but drops what it answered. Pi can show “Invalid key” without saying which provider refused it.

**Fix.** Include the provider name and its actual answer after removing secrets.

## 17. Most earlier versions stop before the tests check behavior — Low

`server/test/model-limits-context.test.ts:5–27`, `server/test/codex-providers.test.ts:165–175`, `server/test/harness-sign-in.test.ts:104–158`, `web/test/git-write-message-browser.mjs:89`

I ran 12 focused test files against the code before their steps. The three dsh tests and one Git test failed on old behavior. The other ten files stopped loading because new code was missing. That leaves individual tests unproven against the old behavior. Git’s browser test also requests a fresh check itself, hiding the missing picker refresh.

**Fix.** Test through the same buttons and requests available before each change. Prioritize simultaneous sign-ins, a stubborn login program, switching a running chat after a key change, and a full Codex move with history and a failed move.

## What checked out

- All 100 selected tests passed on the reviewed version, including 52 focused tests and 48 related checks.
- The settings writers I reviewed use key variable names. Git and the LiteLLM size lookup decline redirects. The size lookup requires a saved own server with the same scheme, host and port.
- The offline list survived restart in tests. Explicit Codex and Claude Code sign-in models were refused when switched off. The added harness test continued a chat after a provider change.
- Compose accepted a configuration with only a test username and password. Its default published addresses were local.

## What I could not verify

- I did not use real accounts, live model services, real harness programs or a running Docker stack. I could not confirm real token handling, redirects inside third-party programs, acceptance of every settings file, or full chat history after a live switch.
- I reviewed browser tests without running them. I did not run the full project suite, phone checks, lint or typecheck. The earlier-version comparison covered the 12 focused server files only.
