| Third review at ae23d69 | Verdict on master 9d7314b | What happened this time |
|---|---|---|
| Critical 1 · Codex replaced personal text | Fixed differently | A new catalog gets a separate name. The old model_catalog.json survived even a late link swap. Sound for preserving that file. Folder ownership still fails below. |
| Critical 2 · Pi deleted an edit during cleanup | Fixed differently | The provider cleanup call is gone. Pi tests kept the files. There is no longer a delete step at which to repeat the old intervention. Sound for providers. |
| High 1 · Switching models stranded the queue | Fixed | The live Opus to Sonnet switch requested a send once. The older saved chat case below still fails. |
| High 2 · Sonnet allowed cleared Opus | Fixed | The exact seven_day_sonnet allowed event left the Opus hold intact. A warning still clears it. |
| High 3 · Old login blocked new login | Partly fixed | The original named refusal on an explicit sign-in model no longer blocks the new account. A default model lacks that protection and old success can still release new work. |
| High 4 · Slow Codex startup crossed Log in | Partly fixed | Delayed initialize was discarded after retirement. A real login change still leaves a gap before retirement. |
| High 5 · Unconfirmed Log in showed old address | Partly fixed | After the failed account check the address disappeared. While the check waited, Sink already said Signed in with the previous address. |
| Medium 1 · Expired reset loop | Fixed | A five-second-old reset gave wait for news, zero timers and zero sends. Much older timestamps have a separate problem below. |
| Medium 2 · Mac health test | Fixed | Passed on Mac with the extra request. The test counted one health question and separately checked the other request got 503. |

# Sink M3 fourth re-check

Reviewed ae23d69 through 9d7314bc8111695c835ba0d8a52dd4fbbd8af485, including #282–286. The verdicts refer to the original cases. I applied the owner's December 20 rules to the related cases too. Paths below start in server/src unless otherwise stated. Reproductions used disposable data and simulated harness replies. Timing tests deliberately held one step open. They establish what can happen, not how often.

## Critical 1 · Sink accepted a queue edit, threw it away and sent the old words

**Reproduced.** A correction can disappear just as the queue starts moving. I queued “original”, let the automatic send start, paused the project folder check and edited the item to “revised”. Sink returned “revised” as saved. After the check, the new turn said “original” and the queue was empty.

Two related runs used the same pause.

- Pressing Steer started one turn and left another copy of “original” in the queue. I observed the duplicate queued for later, not two completed model calls.
- A fresh refusal arrived during the check. The turn started with a wait-for-news hold still on the chat.

**Where and why.** sessions/turns.ts:463–489 copies the item. sessions/queue.ts:33–69 lets idle Steer start a separate send. sessions/send.ts:241–245,294–307,367–371 reloads the chat after waiting but never checks the item again. It removes by ID, and a competing send can instead queue another copy. The new guard covers only two automatic starts. The limit tests replace the send with a counter.

**Recommendation.** Have Steer and automatic sending use one operation. After all waits, claim the still-present item once using its current text and attachments. Respect a deletion, recheck the hold for automatic sends and never requeue a second claim. Test the actual saved turn and remaining queue.

## Critical 2 · Starting Pi can still rewrite personal settings

**Reproduced.** With an existing Pi permissions file I changed Ask to Deny through the real startup helper. An unrelated personal number changed from 9007199254740993 to 9007199254740992. This takes an unusually large number. Rewriting the whole file whenever the mode changes is routine. The severity follows the owner's rule on personal data.

**Where and why.** connectors/pi/processes.ts:120 and pi/install.ts:178–193 call agents/config-files.ts:107–134,152–185. Reading and writing the whole JSON object rounds that number. The older Ask/Deny exception is still expressly allowed by server/test/harness-folder-fence.test.ts. It conflicts with this round's absolute rule. Even if the switch is exempt, changing another field is not. By inspection, workspace/src/files.ts:377–390 also separates the content check from replacement. An outside editor does not share the Workspace lock.

**Recommendation.** Keep the owner's file read-only. Give Pi a separate generated configuration if its extension supports that. Until then, tell the owner when the requested mode cannot be applied safely.

## Critical 3 · The Workspace still removes a temporary file by name

**Inspection only.** An edit saved in place of a temporary file during a save can disappear. This requires another writer to replace a short-lived hidden entry. It does not describe the ordinary final catalog or providers file.

**Where and why.** workspace/src/files.ts:332–403 stages the upload inside the shared folder, closes it, links it to the final name and removes the temporary name. Failure cleanup also removes by name, even if opening the temporary file failed. The name can refer to a different file by then. Exclusive creation protects the final destination only. The new fence stops at the Workspace client call.

**Recommendation.** Stage in a private location on the same filesystem inaccessible to other writers, and publish once without replacement. Keep cleanup confined to that private location.

## High 1 · An unnamed refusal can stop unrelated chats

**Reproduced.** I passed a Claude rejection with no limit type through the real reader and session handler. An Opus chat and a separate Sonnet chat both waited indefinitely. A provider chat stayed free.

**Where and why.** connectors/claude/rate-limits.ts:57–81 sets planLimit for every rejection. sessions/limits.ts then treats the missing family as the whole subscription. The unnamed test in server/test/limit-holds.test.ts:317 starts after the reader with that flag absent. Only the four explicitly recognized subscription windows should opt in. Keep everything else local.

## High 2 · News about another limit can release a blocked queue

**Reproduced.** After a weekly Opus refusal, Sonnet allowed correctly left Opus waiting. Sonnet allowed_warning on that same chat freed it. In another run an Opus allowed event supplied on a Qwen provider chat cleared the sign-in's Opus refusal. The second case used injected news. I did not establish that a live provider emits it.

**Where and why.** sessions/limits.ts:65–80 drops the family on warnings. limit-holds.ts:130–155 clears a named family on a different model before checking whether the sender uses the subscription. Also, by inspection, a five-hour allowed event carries no window ID into this logic and can erase a weekly refusal. Keep the source account and exact window on both warnings and clearances. Distinguish news about one window from a successful model request.

## High 3 · Saving an earlier success can cancel a later refusal

**Reproduced.** I paused changes.finishTurn on a successful Opus turn and delivered an Opus plan refusal. The stored chat waited. After I released the save it was free, with no newer model response.

**Where and why.** sessions/turns.ts:274–282,352–362 assigns success its order through takeLimitNews after awaiting changed files. The counter orders saves here. Record success when the reply ends and apply it in that order. The existing final-save test covers clearance during a refused turn, the opposite sequence.

## High 4 · Login changes still cross over

**Reproduced with simulated accounts.** I delayed the account read after a successful Log in. The card said Signed in with the first address. The login number was 2, the connector had received only 1 and Usage was still on generation 1. Failing the read then cleared the address and moved both to 2. A program can finish starting and serve work during this interval by inspection. The delayed Codex test calls retirement directly, bypassing this wait.

**Where and why.** harness-sign-ins.ts:355–378 changes the number and message before awaiting the account, then calls sessions/sign-ins.ts. Log out also waits before notification. Codex checks its own number after initialize. Claude stamps a new program in connectors/claude/processes.ts:352 and checks retirement before awaited settings changes in claude/connector.ts:617–718. I found no final check before handing over the message. I did not reproduce a real cross-account model call.

**Separate reproduction.** I gave the second generation a chat-only refusal on an explicit sign-in model, then supplied success from the first generation. The hold vanished and the queue requested a send. In limit-holds.ts:84–87,130–155 request keys and clearance omit generation. An old request refusal can also replace a newer generation's record. A null default model gets no generation at all in sessions/limits.ts. The normal Usage token and limit hooks do check generation in sessions/turn-events.ts:499–520, once that generation has actually changed.

**Recommendation.** Invalidate old programs and hide the previous identity immediately on successful login or logout. Keep work pending until the account check settles. Check the login again at handoff. Scope chat refusals and successes to their original login where applicable, including an unresolved default. Preserve separate provider holds.

## Medium 1 · A replacement folder can receive Sink files

**Reproduced with the real Workspace.** I replaced the folder with a plain one carrying a copy of the original note. Sink reused it. Separately I switched the checked folder to a link just before the Workspace write. A new catalog landed beside the personal file. Its original text survived. A link present before the check caused a fresh folder as intended.

**Where and why.** agents/sink-place.ts:85–100,164–196 verifies a copyable note, then writes through a path. The note proves possession of text. It cannot prove the folder is the original. Check a recorded directory identity and publish relative to the verified directory inside the Workspace. If identity cannot be established, create a fresh place.

## Medium 2 · Upgrading can put the old model's refusal on the new one

**Reproduced.** I saved an old chat with a refused Opus turn, a queued message and Sonnet selected. On restart Sonnet waited indefinitely. sessions/turns.ts:413–449 assigns the old verdict to the model selected now. Use the refused turn's recorded model when attributable. Avoid assigning an uncertain refusal to a different model or account.

## Medium 3 · An old reset can discard a fresh refusal

**Reproduced at the session handler.** A reset five seconds behind waited without a timer. A reset 25 hours behind left the chat free immediately. limit-holds.ts:194–203 prunes by reset date even when the refusal was received just now. Claude's reader normally strips past times first. Other inputs and migration can reach this path. Normalize unusable times before saving. I did not observe a busy loop.

## Low · The fence checks spelling and misses the operation underneath

**Inspection.** server/test/harness-folder-fence.test.ts scans two directories for four literal client method names and checks for the text of the exclusive flag. A differently named client or Workspace cleanup falls outside it. Keep the inventory as a reminder and test the actual filesystem results through the service.

## Coverage and design verdict

- Mac build and tests passed, 1,134 passed, 77 skipped. Linux Node 24 through .github/ci/in-cgroup-box.sh passed, 1,155 passed, 56 skipped. No failures. Linux used a disposable copy with the Mac install's lockfile changes. The Docker playground used the exact reviewed commit. Both services became healthy, the Workspace reported a control group per program and I took the stack down. Stop, boundaries, sign-in, Usage, gateway and health tests ran. Formatting, lint and typecheck passed.
- Chrome against fresh fake Sink passed all eight queue-at-limit-browser.mjs checks. I opened the held chat and confirmed the queued reset notice in iPhone SE, 15 and 15 Pro Max emulation, light and dark. Screenshots captured. Desktop and phone share web/src/components/Composer.tsx:526–527 and shared/src/queue-wait.ts. The timing tests used server calls, with harness execution intercepted at turn start.
- Two independent data folders sharing one harness got distinct places. Losing the record made a fresh one. Restoring the backup selected its older place. Matching content was reused. By inspection Pi and dsh include the gateway address, whose port can change each restart (model-gateway.ts:292). A changed file at the normal name also forces a fresh random fallback each time. Growth can therefore exceed one file per settings change. I found no reason to reverse the owner's retention choice.
- Pi, Codex and dsh configuration and gateway tests passed. I did not use live paid models, real account credentials or complete live chats through all three programs. No new key exposure or surviving Linux program was observed. I did not run a hostile penetration test, physically suspend the Mac, change its clock, or force a crash halfway through login. Restart and expiration tests used saved data and controlled times. The hourly timer rechecks the clock. A backward jump can revive a retained timed hold by inspection.
- Keep exclusive publication and the shared answer for the queue and Composer. Fix the two confirmed data losses first. The most useful simplification is a single point where Sink commits a queued send after checking the latest item and its eligibility. More timers or another copy of the hold on the phone would leave the same races.
