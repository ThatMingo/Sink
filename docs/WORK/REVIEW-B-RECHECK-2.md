| Finding | Fixed | Why |
|---|---|---|
| 4 | Partly | Cancel blocks another Log in until Codex answers, but its program can still be closing. |
| 5 | Partly | The card hides the device code. Codex diagnostic errors can still record it. |
| 8 | Yes | Direct providers give harnesses no limits when the context size is unknown. |
| 9 | Partly | Codex keeps its description and the smaller size, but can keep an auto-compact point above that size. |
| 10 | Partly | The target model now counts, except when removing the last own server skips the check. |
| 11 | Partly | Changing the key hides the old list until an offline check brings it back. |
| 12 | Partly | Removed providers stay gone. A saved `sink-` name without a slash can still go to LiteLLM. |
| 18 | Yes | Sink hid both a removed key during a reply and a replaced key in an error. |
| 19 | Yes | A refused key no longer makes a manually added model count as a working connection. |
| 20 | Partly | A signed-in answer blocks success. A failed account check still produces “Logged out.” |
| 21 | Partly | Fast cards update independently once sign-in checks finish. One slow sign-in can still delay all cards. |

**Keep checkpoint B open.** I reviewed local master `fcfe517` against `806d816`. Fix the device code in logs first. I found no evidence that a real code or chat was exposed.

### 22. Codex can leave a device code in logs

**High · Finding 5** — `server/src/connectors/codex/processes.ts:232–238`, `server/src/connectors/codex-rpc.ts:1331–1347,1450–1454`, `server/src/index.ts:34–42`

I passed a fake error containing a short device code through Codex’s diagnostic reader. The whole code reached the logger. Sink saves error lines and prints them to the server console. Cleaning the card misses this separate copy.

**Fix** — Keep raw sign-in diagnostics out of saved errors and console logs. Test both destinations with a fake code, including output before Sink receives the code.

### 23. Codex can still be closing when Log in starts again

**Medium · Finding 4** — `server/src/connectors/codex/sign-in.ts:83–99`, `server/src/connectors/codex/processes.ts:242–246`, `server/src/harness-sign-ins.ts:215–224`

I let Codex acknowledge Cancel and held its shutdown open. A second Log in started, leaving two clients open. This shows an overlap in programs. It does not show two valid codes.

**Fix** — Keep the sign-in place taken until the Codex program has closed, including when Cancel fails or times out. Test a quick acknowledgement followed by a slow shutdown.

### 24. Log out reports success when confirmation fails

**Medium · Finding 20** — `server/src/harness-sign-ins.ts:97–109,182–194`

I started signed in and made the account check time out after Log out. Sink had already marked the account signed out. The card said “Logged out.” even though the harness never confirmed it.

**Fix** — Show success only after an explicit signed-out answer. If the check fails, say that Sink could not confirm Log out and let the user retry.

### 25. An offline check restores another account’s models

**Medium · Finding 11** — `server/src/provider-models.ts:165–178,240–269`

Account A listed a model called alpha. I changed to key B at the same address and made the next check return Offline. Sink gave the harness alpha alongside key B, marked offline. The saved list only checks the address and format. Even a late answer from A can update that list before Sink checks whether the account changed.

**Fix** — Tie saved lists to the account that supplied them and discard outdated answers before saving. Keep offline lists for the same account, including after a restart.

### 26. Codex can compact too late

**Medium · Finding 9** — `server/src/connectors/codex-rpc.ts:738–761,792–798`

LiteLLM offered 65,536 tokens and an auto-compact point of 50,000. A direct provider offered the same name with 8,192 tokens. Codex got 8,192 for context and 50,000 for auto-compact. The chat can run out of room before it is due to shorten its history.

**Fix** — Cap the auto-compact point at the final shared context size, including when Codex supplies the description. Test both kinds of entry.

### 27. Removing the last own server can leave the old model’s size

**Medium · Finding 10** — `server/src/litellm.ts:696–701,710–726`

I simulated a saved size of 65,536 for a large model, changed the route to a small model and left no direct own servers. The refresh returned early and Sink still applied 65,536. The new test compares two source names without checking the number Sink actually uses.

**Fix** — Check the saved number against the current route whenever Sink uses it. Clear obsolete numbers even when there are no servers left to ask.

### 28. A saved reserved name can still reach LiteLLM

**Medium · Finding 12** — `server/src/connectors/harness-providers.ts:50–54,75–81`, `server/src/connectors/pi-models-config.ts:94–101`, `server/src/connectors/pi/models.ts:17–27,162–163`, `server/src/connectors/codex/connector.ts:1053–1056`

With an empty list, Pi put the saved default `sink-legacy` back into LiteLLM’s settings. Both Pi and Codex chose LiteLLM for that name. They only recognise the reserved prefix when a slash follows. The original removed-provider example with a slash is fixed. I checked the destination without sending a chat.

**Fix** — Reject any reserved name that cannot identify a current provider and model. Apply that rule to saved defaults as well as picker choices.

### 29. One slow sign-in still delays every card

**Low · Finding 21** — `server/src/sessions/harnesses.ts:282–296`, `server/src/sessions/sign-ins.ts:53–59`

I held Codex’s account check open. Pi’s own check had not even started after 100 milliseconds. A warning on an unrelated added harness has to wait at the same point. The new test delays the later health checks only.

**Fix** — Let each harness wait only for its own account check. Test that an unrelated card arrives while Codex is still waiting.

### 30. A late check can put an old model list back

**Medium · New** — `server/src/sessions/harnesses.ts:301–302,324–338`, `server/src/store.ts:1963–1983`

I paused Pi’s first model check and let a second refresh finish. Sink saved list 2. When I released the first check, Sink saved list 1 over it and sent that older list to the screen. The card itself stayed current.

**Fix** — Check again that the refresh is still current after the model list arrives, before saving or sending it. Test the final saved list and the updates sent to the screen.

### Choices and tests

Reserving `sink-` is a sound way to keep chats with the chosen provider. Using the smallest known Codex size is reasonable once related limits fit it. Keeping old keys in memory for cleaning is reasonable, though someone who can read server memory could recover them until restart.

Showing agent replies as written is unsafe for secrets. An agent can put a key into saved Chat. I treated that as the owner’s accepted risk and excluded it from the findings.

All **49 tests** in the Review B and harness sign-in files passed on Node 26.15. All 12 new tests failed against the old behaviour. Five failed unchanged. The seven provider and size tests could not start on `806d816` because it used the earlier name for the route helper. In a disposable copy I changed only that import to use the old name. All seven then failed their assertions. The changed Codex description and Pi and Claude Code routing checks also failed on the old version.

The tests cover real examples. The test for 10 checks only the helper. The test for 21 fails on the old version before it reaches its final check for an older answer. The extra checks above used simulated replies, delayed checks and isolated parts of Sink.

### What I could not check

I did not use real accounts, keys, live providers or a deployed server. I did not verify whether real Codex prints a device code in diagnostics, how long its shutdown takes, or how it handles the oversized auto-compact point. I did not run the full project suite, build, typecheck, lint, browser, phone or Docker checks. I left the old LiteLLM behaviour under finding 8 outside this review.
