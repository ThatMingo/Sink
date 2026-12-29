# Last check of M3

Checked `6acf9d7` on `m3-last-check`, including the two requested sets of changes.

## 1. Summary

I found two ways to lose a change to Pi’s rules during Save. One happens while the owner is still typing. The other needs a second writer at a very specific moment. Neither requires changing the gateway design. I found no wrong destination for a chat, key or login in the runs below.

**M3 can't close yet, because saving Pi’s rules can silently discard the owner’s edits.**

## 2. Verdicts

The fourth re-check has eleven headings, including Low. All eleven are covered here. The test names below are in `server/test` unless another folder is given.

| Fourth re-check | Verdict | What happened this time |
| --- | --- | --- |
| Critical 1 · Queue | Fixed | In `queue-one-copy.test.ts`, pausing before sending let an edit change the words sent. Delete moved on to the next item. Steer sent once. A new refusal held the queue. A late edit was refused. The two restart cases kept a pending Steer and prevented a second send after a turn was saved. |
| Critical 2 · Pi startup | Fixed | The original large number and personal rules survived preparation. Missing rules were created once. Broken rules stayed untouched. See the separate Save findings below. |
| Critical 3 · Temporary file | Partly fixed | `workspace/test/files.test.ts` passed the replacement during cleanup. The successful save still uses whatever is at the temporary name. See C1. |
| High 1 · Unnamed refusal | Fixed differently | Only the refused chat waited. Another chat on the same model and one on another model stayed free. |
| High 2 · Unrelated limit news | Fixed differently | Neither a warning nor news of success released the queue. A successful reply in that chat on the affected model did. |
| High 3 · Earlier success finishes saving late | Fixed differently | Only a reply ending in refusal creates a hold. A separate notice during the save no longer competes with the reply. A later refused reply survives restart. |
| High 4 · Login overlap | Fixed | During a delayed check the old identity disappeared. A failed check left the identity unknown. Claude Code switching models and Codex opening a chat both used the new login. Old replies could neither hold nor free the new account. |
| Medium 1 · Replacement folder | Fixed differently | Generated files now go beside the harness folders. Replacing the private subfolder and copying its note still worked there, with no writes into the owner’s harness folders. See C2. |
| Medium 2 · Upgrade | Fixed | A saved refusal followed the model that answered, leaving the newly selected model free. Switching back restored the hold. |
| Medium 3 · Old reset | Fixed | A fresh refusal with a reset already past waited for the owner. A future reset that passed while Sink was stopped released the queue. |
| Low · Folder test | Partly fixed | The original text search remains. The new disk comparison covers Pi and Codex. The dsh test checks the generated file’s location. See C3. |

The refusal and login cases ran in `limit-holds.test.ts`, `login-one-step.test.ts`, the sign-in tests and the browser. The model-switch tests included a local model and a different Provider, in both directions.

| Original M3 review | Verdict | Evidence from local stand-ins with made-up keys |
| --- | --- | --- |
| 2 · Key returned in an answer | Fixed | The diagnostic header was dropped. The key was hidden in permitted headers, JSON, errors and a stream split inside the key. |
| 3 · New destination awaiting approval | Fixed | With a model added by name, the gateway refused the call and the destination saw nothing. I paused an upload, then required approval or removed the Provider. Neither run reached the server. An approved control did. |
| 13 · Pass travels too far | Fixed | A pass in the address worked only for Google and was removed before forwarding. Ended passes failed. The log checks covered other programs’ passes too. |

These cases ran in `gateway-review-m3.test.ts` and `model-gateway.test.ts`. I also checked ended passes on four streaming calls below.

## 3. New findings and remaining cases

### Fix before M3 closes

#### F1 · High · New in the Pi rules editor — a slow Save erases later typing

In Settings → Harnesses → Pi, open the rules, change Ask to Allow and press Save. Hold the successful reply for 1.3 seconds in the browser. While the box is still editable, change Allow to Deny. I read Deny back from the box before releasing the reply. Afterwards the box and disk both said Allow and the editor said Saved. The stricter edit disappeared.

`web/src/components/settings/HarnessRulesFilePart.tsx:59–63,138–140` accepts typing while waiting and then replaces the whole box. Keep the saved copy as the new starting point. Only replace the visible text and show Saved if it still matches what was sent.

#### F2 · Critical · New exposure in Pi Save — another program’s saved rules can disappear

An ordinary outside edit before pressing Save was protected. I also tested the smaller gap inside Save. In `workspace/test/helpers.ts` start a temporary Workspace. Use the conditional write from `workspace/test/files.test.ts:40–47` with the original file’s matching fingerprint. Pause immediately before the final rename. Have a second writer save Deny to the destination, then let the rename finish. Repeat starting with no file and the missing-file condition. In both runs the Workspace reported success and Allow replaced Deny. I forced the timing with a temporary wrapper around the real rename in the test process.

`server/src/connectors/pi/install.ts:290–295` uses the ordinary Workspace save. In `workspace/src/files.ts:382–395` the check and replacement are separate. Sink’s lock only orders its own writers. For a missing file use the same create-only option as Pi startup at lines 248–253. For an existing file retain the exact version displaced by the save, compare it with the opened copy and preserve both versions on a conflict. Report the conflict instead of success. Another check just before replacement leaves the same gap.

### Can wait

#### C1 · Medium · Left over from Critical 3 — a swapped work file can be published

Repeat F2, this time moving the hidden work file aside and putting a different file under its name. Leave the destination alone. The save succeeded with the replacement’s contents. This requires deliberately finding and switching a random hidden name during the save. I saw no ordinary editor do this. `workspace/src/files.ts:340–345,382–395,412–417` checks the file number for cleanup only. Check it before publishing too and refuse a mismatch. This narrows the gap. It cannot guarantee protection against a deliberate simultaneous swap.

#### C2 · Low · Left over from Medium 1 — a copied note is still accepted in Sink’s own area

Call `addSinkFile` under the generated folder, move its new subfolder aside, create a plain folder in its place and copy only the note back. Add different content. I saw the second file in the replacement folder. `server/src/agents/sink-place.ts:85–94,167–185` accepts the copied note. Only a fresh file was added in Sink’s own area. If this needs tightening, check the original folder’s disk and file number as well.

#### C3 · Low · Left over — the folder check still depends on spelling

At `server/test/harness-folder-fence.test.ts:17–18`, try the search against a write made through a different variable name. It misses it. Extend the existing disk comparison in `server/test/harness-folders-untouched.test.ts:51–89` to a dsh start with personal files. My separate comparison passed.

#### C4 · Medium · Newly found in M3 — renaming Claude’s model rounds a tool limit

Send an Anthropic request through a Claude role whose picker name differs from the server’s name. Put the integer 9007199254740993 in a tool input’s maximum. Compare the raw request at both ends. The stand-in received 9007199254740992. The same number survived both OpenAI routes and Google. This was a hand-built request. I did not see real Claude Code produce that number. No owner message text changed in this test.

`server/src/model-gateway.ts:200–203,585–592` reads and rewrites every number to change one name. Replace just the top-level model value while preserving the original text of all other values.

## 4. Checks and limits of the evidence

- Mac, temporary clone. Install, build, type check, lint, formatting check and unit tests passed. 1,271 passed, 77 skipped, zero failed. Linux, separate throwaway copy with Node 24 and the workflow’s required control groups. 1,292 passed, 56 skipped, zero failed.
- Chrome with a fresh fake Sink per file. Queue at limit 8, Claude model switch 5, Claude Providers 5, Pi Providers 7, Codex Providers 5, harness sign-in 27 and Claude Provider effort 9. All 66 passed. I opened the phone Projects screen in iPhone emulation. I separately opened and saved Pi’s rules in Chrome.
- I ran Sink’s connectors with stand-in programs. Compared every pre-existing file before and after a Pi chat, Codex health check and dsh web start. All 33 Pi, 32 Codex and 32 dsh files matched byte for byte. Only the dsh stand-in added its startup record.
- Real Claude Code, fresh temporary homes, local servers and Sink’s generated role names and passes. The main model, Haiku and Opus reached three separate Providers offering the same Claude-style name. Each received its own key. Low arrived for the main model and High for the roles. With a made-up login, Sonnet sent it only to the Anthropic stand-in. Haiku reached the local Provider without it. All five calls finished successfully.
- I opened streams through Claude’s model route, OpenAI chat and Responses, and Google. Each delivered data before completion. Ending the pass closed each upstream stream and reuse returned 401. I compared request bodies including thinking, effort, a picture field and a tool definition. C4 was the difference beyond the model rename. The gateway tests also exercised key and address changes, removal, redirects, header filtering, removal of the login-only beta flag and error wording.
- For `6acf9d7`, the three connectors stayed usable with only an offline list and no account. An empty list or a refused check alone left them disconnected. The list tests covered changes of key, address and format. The saved list is checked against the destination and account in `server/src/provider-models.ts:219–234,348–386`. A destination waiting for approval is refused again at send time in `server/src/model-gateway.ts:447–456`.

### Unproven

- The real Claude runs chose roles explicitly in separate processes. I did not prove automatic helper selection, a live role edit during a real reply, or the label under every real reply. I checked the picker with fake Sink and the restart decision with connector tests. A removed or unlisted role falls back to unset in `server/src/connectors/claude/models.ts:170–180`. I did not test every outage and removal with real Claude.
- I did not run real Pi, Codex, dsh or added harnesses end to end. dsh was unavailable on the command path. The stream checks exercised the shared gateway directly. They do not prove every harness’s Stop button, final chat error text or thinking level after a live switch. I did not use a paid account or the owner’s servers.
- I did not force every possible process crash, a logout at every handoff, or every combination of mixed results from several formats on one server. The restart tests used specific saved states. The two known older browser suites for Usage and Provider model limits were outside this run.
