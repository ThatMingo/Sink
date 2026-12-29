| Problem in the second re-check | Status at ae23d69 | Evidence |
|---|---|---|
| 1 · Pi deletes personal providers | **Fixed differently** | Removed cleanup entirely. My look-alike litellm, __proto__ and sink-personal entries survived byte for byte. Sound. |
| 2 · Pi overwrites a backup | **Fixed differently** | No backup operation remains. I put notes at the exact old backup name derived from the first 12 digits of the file hash. They survived. Sound. |
| 3 · Pi sweeps files by name | **Fixed differently** | My old sink-providers/providers-0123456789abcdef.json survived. Each run now targets its own file. Sound for the sweep. A separate deletion race remains below. |
| 4 · Codex erases a profile | **Fixed differently** | A personal profile and matching provider table survived real Codex startup and a request. Launch settings work. The separate catalog still has an ownership problem. |
| 5 · Allowed between turns still leaves Queue | **Fixed** | Replayed idle allowed with an empty queue. The shared rule cleared. The server test also sent the next message and preserved the historical refusal. |
| 6 · A second anonymous Pro login inherits 72% | **Fixed** | Ran the delayed Refresh reproduction with two identical replies. The first answer was dropped and programs retired. Different sign-in failures below. |
| 7 · Retired Claude releases a queue | **Fixed differently** | Replayed replacement, login change and retirement without replacement in the handler tests. Only the current holder on the same login could clear the idle queue. Keeping that holder is sound. |
| 8 · Mac health test fails | **Partly fixed** | It counts requests now. Still fails in the suite and alone because another request is included. |
| 9 · Pi hides a name collision | **Fixed** | The names check reported sink-personal with the old key variable and provider id personal. |
| 10 · Run assumes 800 ms is enough | **Fixed** | All three revised checks passed on Mac and Linux. They wait for results and compare the order of events. |

# Sink M3 third re-check

Reviewed the changes from 1f4d245 to GitHub master ae23d69, including overlapping Usage work through #281. Line numbers refer to that revision. All personal files and accounts below were test data.

**Fix the two ways Sink can lose edits first.** A new folder starts out safe. Sink keeps trusting its name after the contents or the folder itself change.

## Critical · Codex can replace personal files, even outside the folder Sink made

**Reproduced with the real Workspace and Codex settings writer on Mac, using a fake Codex binary for model discovery.** Start Codex once. Move the recorded folder aside while Sink runs. Replace it with a link to a sibling folder inside the harness settings area containing personal text in `model_catalog.json`. Ask Sink to prepare Codex again. My text disappeared. Pointing outside the settings area was refused. Clearing the in-memory records to simulate restart made a fresh folder for either link.

Two simpler cases also lost text. I edited the catalog in place and started again. Then I pointed the private record at an existing plain folder named `sink-0123456789abcdef` containing my catalog and simulated restart. Sink adopted it without a marker and replaced the file. The latter requires access to Sink's private data. The live link case does not.

**Ownership design, earlier finding 4.** `server/src/agents/sink-place.ts:59–60,78–85,112` remembers a path indefinitely and accepts any directory at a recorded name on restart. `server/src/agents/config-files.ts:68–98` checks the spelling of the parent, then allows replacement anywhere under the wider settings root. Different or unreadable content leads to a write. `server/src/connectors/codex-rpc.ts:745–749` and `server/src/connectors/dsh.ts:231–232` use fixed filenames. The same risk for dsh and a plain directory substituted at the recorded name follows from the code. I did not run dsh against personal files.

The warning in MADE-BY-SINK.txt cannot protect a different folder. Use a fresh, exclusively created file per launch, as Pi does, in a location whose identity the Workspace controls throughout the operation. This also keeps simultaneous launches from sharing a changing catalog.

## Critical · Pi can delete an edit made during cleanup

**Reproduced with controlled timing in the Workspace delete handler.** Make a providers file, request deletion with the correct hash, and let an editor outside the Workspace write “owner edit” after the hash check, immediately before removal. I inserted that write at the call to the real file removal function in a test process. The handler returned success and the file was gone. An edit completed before the check survived. I did not measure the chance of hitting the narrow gap in ordinary use.

**Ownership design, earlier finding 4.** `server/src/agents/config-files.ts:110–114` requests a conditional delete. `workspace/src/files.ts:233–264,551–568` locks cooperating Workspace operations, reads the file, checks its type again and removes the path. An editor or harness writing directly does not share the lock. A hash proves what was read earlier. Safe automatic disposal requires storage where outside writers cannot replace or edit the object being disposed of. Otherwise leave it alone.

## High · A waiting message stays behind when the owner switches to an available model

**Reproduced with the actual session update and queue functions and a simulated store.** Refuse Opus under seven_day_opus with no reset. Queue a message, then change sink-signin/opus to sink-signin/sonnet. The Composer rule returned free. No send and no timer followed. Restarting the queue sent it immediately. With a future reset the old timer can leave it waiting until that date. A new message can go first.

**Integration error, earlier findings 8 and 9.** `server/src/sessions/session-ops.ts:126–151` saves and announces the new model without reconsidering the queue. `shared/src/queue-wait.ts:41–54` immediately changes the screen's answer. The queue needs to follow changes to every input of that decision, including model changes. Preserve the separate Stop and failed-turn rules in `server/src/sessions/turns.ts:389–395`.

## High · One model can clear another model's refusal

**Reproduced at the Claude handler.** Give an Opus chat a future weekly Opus refusal. Deliver allowed with rateLimitType seven_day_sonnet. The Opus hold vanished. This was simulated news. I did not observe a live service sending that combination. The ordinary switch path has the same problem by inspection. Switch to Sonnet, finish a successful turn, then switch back before the Opus reset. The original refusal is gone.

**Scope design, earlier finding 9.** `server/src/connectors/claude/sdk-messages.ts:29–63` keeps scope only for rejection. `server/src/sessions/limit-verdict.ts:9–19,41–47` replaces the entire decision. `server/src/sessions/turns.ts:359–362` treats success on any model as clearance for all. Per-chat isolation is sensible. Keep independent outstanding restrictions within that chat and clear only those that the successful request actually tested. A single answer for the current model can still drive both screens.

## High · A new login can inherit the old login's blocked chat

**Reproduced with simulated Claude messages and real turn handlers.** Start a turn on login 1. Move to login 2 before that turn ends. Have the first program report rejected, seven_day_opus, without a reset. The chat became held on login 2. Even a refusal already saved before switching accounts remains in place. The owner can be left using Steer to reach a fresh account.

**Login and limit ownership, earlier findings 9 and 16.** `server/src/connectors/claude/sdk-messages.ts:33–46` handles active turns before the login check. `server/src/sessions/turn-events.ts:471–474,510–512` checks which login supplied Usage numbers but records the refusal without that distinction. `server/src/sessions/sign-ins.ts:65–74` retires programs and updates Usage only. Keep the old reply as history. A current restriction needs to identify the login or provider it applies to, including across restart.

## High · A Codex program starting during Log in can serve the next login

**Reproduced with the real connector and a delayed fake Codex.** Delay the initialize reply by half a second. Once the fake receives initialize, retire programs for a login change. Let startup finish and request another program for the same project and settings. Sink returned the very same object, marked login 0 while the connector was on login 1. This proves reuse. I did not charge a real account or establish which account a live Codex would bill.

**Program lifetime error, earlier finding 16.** `server/src/connectors/codex/processes.ts:78–85,179–191` puts a program into the reusable list after waiting for startup and checks only settings and liveness on reuse. `server/src/connectors/codex/connector.ts:1039–1043` clears the list before this entry is present. Starting and running programs need the same login identity check before either can serve work.

## High · When the new account cannot be confirmed the old name stays on screen

**Reproduced with the sign-in manager and simulated replies.** Return first@example.com · Pro, complete another successful Log in, then throw on the account read. The card still said Signed in with the first address. The old percentages did clear. The Usage Panel can put new numbers under that old name until a successful check.

**Login state error, earlier finding 16.** `server/src/harness-sign-ins.ts:90–94,155–162,345–361` keeps the previous account on a read error, even after a new login. `server/src/sessions/sign-ins.ts:70–72` resets only the reporting identity. `server/src/routes/system.ts:27` and `server/src/usage.ts:285–302` still use the cached label. Keeping a last answer makes sense for an ordinary failed refresh. A new login needs one shared unknown state until confirmed.

## Medium · An expired reset can keep Sink busy or release a queue too early

**Reproduced with the real timer and a counted store.** Save a refusal received two seconds ago with a reset five seconds ago and one queued message. I counted 132 session reads in 150 ms, with zero sends. In a separate run, start with the same reset received nine seconds ago and repeat the identical refusal two seconds ago. Sink discarded the newer receipt, said free and attempted a drain on restart. No repeated delivery of the same message was demonstrated.

**Time rules, earlier findings 8 and 9.** `shared/src/queue-wait.ts:60–65,79–84` holds indefinitely yet supplies the expired time. `server/src/sessions/turns.ts:397–409` schedules a zero-delay check forever. `server/src/sessions/limit-verdict.ts:22–27,43` ignores receipt time when comparing repeats, even when it changes the meaning. Also, `server/src/connectors/claude/rate-limits.ts:50–56` drops an already expired rejection before it reaches that rule. I confirmed the idle handler left a free chat free. A later explicit refused reply can still hold it. Derive one of three outcomes together for the queue and screen — free, wait for news, or wait until a future time. Order receipts independently of wall-clock changes. A backward clock adjustment can currently discard later news at `shared/src/queue-wait.ts:35` (inspection).

## Medium · The Mac health test counts unrelated work

**Reproduced in the full Mac suite and in isolation with Codex installed.** Run server/test/health.test.ts with the repository's test imports. The three checks all returned false, the hello counter was one, and the server received GET /v1/hello and POST /v1/run. Tracing the client identified the second call as Codex's bundled model lookup at `server/src/connectors/codex/native-models.ts:57–58`.

**Test isolation, earlier finding 17.** `server/test/health.test.ts:108–137` substitutes a shared Workspace and expects every request to be a health question. Isolate that client and measure hello requests at both ends. The running playground correctly detected a frozen Workspace.

## Design verdict and checks that held

- Of the three plan notes, exclusive folder creation works initially but continued ownership fails. Family scope works for a single refusal but does not survive unrelated news. Pi passes a filename in the environment and keeps the provider list in a separate file as intended. The per-program file is justified. The recurring ownership and limit bugs come from treating a path or the last event as enough evidence. More name checks or timers would add complexity without solving that.
- Leaving old files alone is documented in DECISIONS.md under the December 20 ownership decision. Pi names collisions and Codex warns on the old header. I found no reason to reverse that choice. With 32 simultaneous Pi file creations all paths differed and only my edited file survived cleanup. Losing the record or giving it malformed JSON made a fresh place. Separate simulated Sink runtimes sharing a home chose distinct places. One runtime caches by home alone. A sudden Core death can leave a file, but later launches select a fresh path. I found no provider key or login token in the generated files or launch arguments.
- Real Pi listed personal and Sink models and chatted through the test gateway. Real Codex 0.177.3 listed qwen and reached a local Responses endpoint through Sink with the expected test credential. A same-name personal provider pointing to an unused port lost to Sink's launch settings. The test name included a quote, newline, backslash, NUL and DEL. The upstream address stays out of the launch arguments. No equivalent new settings writer found for Claude Code or ACP. Pi's documented permissions exception remains.
- Opposite news in separate chats, clearance during final save, unknown model family, restart after a reset, Steer, signed-in Usage separation, Stop and boundary tests passed in the exercised cases. Desktop and phone use Composer.tsx:526–527,778 and pass the queue choice through store.tsx:1526 and PhoneShell.tsx:265. I found no additional unguarded Linux process check or fixed delay deciding the revised Run results.
- Clean install and build on Mac Node 26.15 and Linux Docker Node 24. Mac had 1,114 passes, 77 skips and the single health failure. Linux with required control groups through .github/ci/in-cgroup-box.sh had 1,136 passes, 56 skips and zero failures. No surviving program observed in the exercised Linux Stop, crash and restart tests. Type checks, lint and repository formatting passed. Both local playground images built. Health went from 200 to 503 in 3.012 seconds with the Workspace suspended and back to 200 on resume. The temporary stack was removed.
- Limits of the review include no real subscription changes, live Claude account, paid requests, physical phone or browser click-through, actual long sleep, two independent live Sink servers sharing a home, forced Pi crash during cleanup, or full hostile timing stress on Linux. Queue and login probes used simulated events. Folder restart probes cleared Sink's in-memory cache. I tested a malformed record, not an operating-system permission failure. No code or test changes are included.
