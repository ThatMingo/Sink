| Finding | Fixed | Why |
|---|---|---|
| 31 | Partly | Sign-in errors hide known codes. The account label can still display one after sign-in ends. |
| 32 | Yes | A genuinely forced Codex shutdown now waits for exit. The separate 20-second warning has a problem described in 41. |
| 33 | Yes | A Codex crash clears the pending code, reports the failure and allows another login. |
| 34 | Partly | Missing answers are rejected, but an empty or unknown Codex account type still confirms Log out. |
| 35 | Yes | An unknown account offers both Log in and Log out. The known states show the correct single button. |
| 36 | Yes | Each saved list checks the provider, account and actual list address for its format. |
| 37 | Yes | Replacing the provider or changing its key invalidates the previously reported size. |
| 38 | Yes | Pi and Codex honour listed provider defaults and reject missing ones. Reserved defaults stay out of the wrong settings. |
| 39 | Partly | The reported refresh races are fixed. A repeated provider edit and Codex’s own remembered list can still restore older models. |

**Keep checkpoint B open.** I reviewed master `e012b55` against `f909fb2`. Six findings are fixed and three are partly fixed. I would close the remaining sign-in code exposure first. All examples used fake data.

### 40. An account label can display a sign-in code

**High · 31** — `server/src/harness-sign-ins.ts:79–88,125–126,282–289`, `server/src/connectors/codex/sign-in.ts:32–38`, `web/src/components/settings/HarnessSignInPart.tsx:59–61`

I made a fake Codex account return its previous device code as part of the email address. After sign-in finished, the card data still contained the full code in “Signed in as”. The screen displays that label directly. The new cleaning works for the error messages I checked. This example requires the harness to repeat a code in an account field. I have no evidence real Codex does that.

**Fix** — Clean the account label before sending it to the screen, including labels from Claude Code. If it contains a secret, show just “Signed in”. Keep showing the current device code in its intended place while login is pending.

### 41. Cancel can wait indefinitely before starting its 20-second timer

**Medium · New** — `server/src/harness-sign-ins.ts:252–275`, `server/src/connectors/codex/sign-in.ts:115–125,153–154`, `server/src/connectors/claude/sign-in.ts:111–119,137–139`

Sink first waits for the harness to finish cancelling. Both harnesses can wait for the program to end there. Only afterwards does Sink start its 20-second timer. I held a fake program open for 20.5 seconds. Cancel was still waiting and the card data said “Sign-in cancelled.” The promised warning had not appeared.

**Fix** — Start the timer when Cancel begins. After 20 seconds, return the warning and keep Log in blocked until the program actually exits. Clear the warning when it does.

### 42. A blank account type can still confirm Log out

**Medium · 34** — `server/src/connectors/codex/sign-in.ts:26–32`, `server/src/harness-sign-ins.ts:222–234`

I returned a Codex account with an empty type. Sink displayed “Logged out.” It accepts any text other than the recognised ChatGPT type as evidence that no own sign-in exists. That includes blank text and unfamiliar account types. Claude Code now requires an explicit yes or no.

**Fix** — Confirm signed out only for a clear no-account answer or a recognised account type that does not count as an own sign-in, such as an API key. Treat blank and unfamiliar types as unknown.

### 43. Switching keys and switching back can restore an older list

**Medium · 39** — `server/src/provider-models.ts:114–122,248–271,283–285`

I started a check with key A, switched to B and then back to A. The newest A check returned a model called new. The first A check finished last and replaced it with old. Both answers match the current provider, address and key. Sink does not check which request is newer before saving. This is a stale list from the same account. I did not see B’s models exposed to A.

**Fix** — Give each new provider check a sequence number. Only the current check may update the live or saved list. Test the order A → B → A and check the offline list after a restart too.

### 44. Codex can restore a removed provider’s model from its own list

**Medium · 39** — `server/src/connectors/codex/processes.ts:23–43`, `server/src/connectors/codex/capabilities.ts:148–175,194`, `server/src/connectors/codex/connector.ts:1006–1008`

I gave Codex a fake program that reported alpha while provider A offered it. After removing the provider and leaving no current models, I asked Codex to build a fresh list. It offered alpha again under its short name and made it the default. The older list survives inside the connector, so even a new refresh can publish it. I did not send a chat.

**Fix** — Tie Codex’s remembered models to the providers and sign-in that supplied them. After a change, ignore replies from older programs and leave the picker empty if there are no current models.

### 45. An account change can cancel a requested update check

**Medium · New** — `server/src/harness-sign-ins.ts:123–126`, `server/src/sessions/sign-ins.ts:58–60`, `server/src/sessions/harnesses.ts:350–365`

I requested a refresh with update checking turned on. The first account answer changed the card from unknown to signed out. That started a replacement refresh with update checking turned off. The harness received only the request without updates. Repeating the refresh with the account unchanged did check for updates.

**Fix** — Carry a pending update request into the replacement refresh, or let the current refresh finish with the account answer it just received.

### Tests and decisions

**All 83 focused tests passed** on the merged version. I ran the 19 new tests unchanged against the old version. Sixteen failed, including the examples for 31, 33–39. Three passed on both versions. Those covered forced shutdown, an API-key account and the buttons for known account states.

The supplied test for 32 finished in under a second, before the three-second forced stop. Its fake program could exit when its input closed. In a separate temporary test I kept the fake program alive until it was killed. That test **failed on the old version and passed on the merged version**. I recommend keeping this stronger test. The tests for 31 cover account errors and the cleaning function. The second calls that function directly, so it does not prove that every screen field uses it.

The other tests check the crash and retry, account answers, rendered buttons, saved lists, reported sizes, default choices and overlapping refreshes. The updated tests for 26 now require exactly 8,192. Both passed.

Keeping Log in blocked until exit is the safe choice. Dropping stale turn models while retaining slash commands is reasonable. A full refresh after sign-in changes is also reasonable if it preserves a requested update check. Returning the newer result to a caller whose check was replaced is sensible. I found no reason to reverse those choices.

### What I could not check

I did not use real accounts, keys or live providers. I could not establish whether a real harness ever repeats a code in an account label, whether a real program would remain stuck after a forced stop, or whether anyone’s chat went to the wrong provider. I checked the sign-in buttons through the rendering tests. I did not run a browser, phone, Docker, VPS, full project suite, build, typecheck or lint check.
