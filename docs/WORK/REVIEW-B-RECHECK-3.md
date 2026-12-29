| Finding | Fixed | Why |
|---|---|---|
| 22 | Partly | Raw Codex diagnostics stay private. An account check can still put a device code in Recent Errors. |
| 23 | Partly | Normal and refused Cancel wait for shutdown. Forced shutdown can still return before Codex exits. |
| 24 | Partly | A timeout now gives an unknown result. An empty answer still produces “Logged out.” |
| 25 | Partly | Changing keys and restarting work correctly. Two different model list addresses can still share an offline list. |
| 26 | Yes | Codex caps auto-compact at the shared context size, including for its own sign-in models. |
| 27 | Partly | Changing the target or removing the last server works. Replacing the provider at the same address can preserve its old size. |
| 28 | Partly | A name like `sink-legacy` is blocked. A missing model under an existing provider still passes the default check. |
| 29 | Yes | Pi’s card reached the screen while Codex’s account check was still waiting. |
| 30 | Partly | Overlapping list requests are handled. Earlier account and health checks can still restore stale models. |

**Keep checkpoint B open.** I reviewed master `f909fb2` against `fcfe517`. I would fix the device code in Recent Errors first. All examples used fake accounts, codes and servers.

### 31. An account error can expose a device code

**High · 22** — `server/src/connectors/codex-rpc.ts:1403–1409`, `server/src/harness-sign-ins.ts:102–115`, `server/src/session-manager.ts:162–166`

While a device code was on the card, I made fake Codex repeat it in an account check error. The full code appeared in Sink’s Recent Errors. The new protection covers diagnostic lines, but this error comes back as the answer to a request.

**Fix** — Record a generic message for failed sign-in account checks. Test Recent Errors as well as console output, including while a code is active.

### 32. Forced shutdown releases the sign-in too soon

**Medium · 23** — `server/src/connectors/codex-rpc.ts:1275–1307`, `server/src/connectors/codex/sign-in.ts:103–112`

I made fake Codex take ten seconds to stop. After three seconds Sink forced it to stop and returned from Cancel. The program was still present at that instant and gone 100 milliseconds later. I did not establish that it could still process a login.

**Fix** — Wait for confirmation that the program exited after forcing it to stop. If that cannot be confirmed, report the failure and keep another login from starting.

### 33. A crashed Codex leaves its code on the card

**Medium · New** — `server/src/connectors/codex/sign-in.ts:103–132`, `server/src/connectors/codex/processes.ts:249–264`, `server/src/connectors/codex-rpc.ts:1432–1446`

Fake Codex exited just after giving Sink a code. Half a second later the program was gone, but the card was still waiting. No one tells the waiting sign-in that Codex exited. It can sit there until Cancel or the 15-minute expiry.

**Fix** — End the pending sign-in with a clear error when its program exits without a result. Remove the code and allow another login.

### 34. An empty account answer counts as signed out

**Medium · 24** — `server/src/connectors/codex/sign-in.ts:19–24,41–56`, `server/src/connectors/claude/sign-in.ts:21–25`, `server/src/harness-sign-ins.ts:195–207`

Fake Codex returned an empty answer with no account field. Sink said “Logged out.” Claude Code’s account reader also treats a missing login status as signed out. A failed request is now handled correctly, but an incomplete answer can give false reassurance.

**Fix** — Require a recognised account answer before confirming Log out. Treat missing or unreadable information as unknown.

### 35. The suggested Log out retry is unavailable

**Low · New** — `server/src/harness-sign-ins.ts:193–204`, `web/src/components/settings/HarnessSignInPart.tsx:88–105`

When confirmation fails, Sink says “Log out again.” The account is now unknown, so the card offers only Log in. I verified the button rule in the screen code.

**Fix** — Keep a Log out retry available after an unconfirmed attempt, or offer a fresh account check directly on the card.

### 36. Different model list addresses can share an offline list

**Medium · 25** — `server/src/provider-models.ts:249–265`, `shared/src/providers.ts:62–69`, `server/src/provider-checks.ts:132–135`

I changed an OpenAI-compatible address from `/team/v1` to `/team` with the same key. The new address was offline. Sink offered the old model alpha. It removes the final `/v1` when comparing saved lists, even though these addresses ask for `/team/v1/models` and `/team/models` respectively.

**Fix** — Match each saved list to the actual list address for its format and the account that supplied it. Test a changed path as well as a changed key.

### 37. A replacement provider inherits the previous size

**Medium · 27** — `server/src/litellm-backends.ts:29–38,47–55`, `server/src/litellm.ts:709–733,740–755`

A fake server reported 65,536 tokens. I removed the provider and added another at the same address with a different key. The server refused the new key. Even after Refresh, Sink still gave the model 65,536. It checks that a server exists there, but has lost which provider and account supplied the number.

**Fix** — Keep the provider identity and account with each size. Drop the number when either changes, even if the address and target model stay the same.

### 38. Saved defaults can still select the wrong model

**Medium · 28** — `server/src/connectors/harness-providers.ts:58–66,94–103`, `server/src/connectors/pi-models-config.ts:94–101`, `server/src/connectors/pi/models.ts:17–27`, `server/src/connectors/codex/connector.ts:568–582`

Provider A offered only alpha. Sink accepted `sink-a/missing` as a default and Pi added it to LiteLLM’s settings when the list was empty. In a separate check, I gave Pi the valid default `sink-a/alpha` and one LiteLLM model named other. Pi chose other. Codex has the same selection rule. These checks covered defaults with no explicit chat choice. I sent no chat.

**Fix** — Check that the selected provider actually lists the default model. Honour a valid provider default independently of LiteLLM’s list. Keep reserved names out of LiteLLM’s settings.

### 39. Older checks can bring back hidden models

**Medium · 30** — `server/src/sessions/harnesses.ts:300–305,332–354`, `server/src/sessions/sign-ins.ts:57–65`, `server/src/harness-sign-ins.ts:102–110`

I paused a health check, turned Use own sign-in Off and saw the saved model list empty. When the old check finished, the sign-in model returned while the switch stayed Off. In a second check, an older signed-in answer arrived after a newer signed-out answer and restored both the active account and its models.

**Fix** — Track which refresh is current from the first account request through the final saved list. Invalidate older work when the sign-in changes and check again before applying account answers or starting model requests.

### Tests and choices

All **64 focused tests passed** on the merged version with Node 26.15. I ran the same 15 new tests unchanged against `fcfe517`. Fourteen failed as expected. The same-account restart test passed on both versions, which is useful protection for behaviour that already worked. I stopped the old sign-in test worker after it reported all results because a failed Cancel test left a fake login waiting.

The tests exercise the reported examples. The sign-in tests run a fake Codex program. The provider tests use controlled answers and local servers. The card tests check updates sent to the screen, and 30 also checks the saved list. The tests for 26 would also pass if the auto-compact point disappeared. The code does cap it, and I recommend checking the exact result of 8,192 in both tests.

Keeping raw sign-in output private is the right choice. Dropping old lists without an account is reasonable. A plain SHA-256 hash in Sink’s private folder is reasonable for random keys. A short, predictable key could be guessed if someone obtained that file. Treating an unconfirmed Log out as unknown is safer. Falling back to the first model for an invalid default can change where a new chat goes without warning. I recommend showing the chosen provider before the first send.

### What I could not check

I did not use real accounts, keys or live providers. I could not establish whether real Codex repeats a device code in an account error, whether any real code was exposed, or whether a real chat went to the wrong provider. I checked the retry button in code only. I did not run the full project suite, build, typecheck, lint, browser, phone, Docker or VPS checks.
