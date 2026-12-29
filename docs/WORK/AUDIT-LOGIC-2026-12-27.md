# Logic and architecture audit: the joined list (2026-12-27)

Three reviewers got the same task on the same commit (`dc00c45`) without seeing each other's work: two Claude Opus models ([1](AUDIT-LOGIC-2026-12-27-CLAUDE-1.md), [2](AUDIT-LOGIC-2026-12-27-CLAUDE-2.md)) and [GPT](AUDIT-LOGIC-2026-12-27-GPT.md). This list joins their 22 findings. Each one was checked again in the code, and every failing test that came with a report was run again. **Nothing is fixed yet: the owner picks.**

**In short:** all three say that Sink is built sensibly. No rebuild is needed. The faults sit mostly where the screen hears about changes: a Panel misses news and nobody notices.

"C1", "C2" and "G" with a number name the finding in the report of Claude 1, Claude 2 and GPT. **[tried]** = seen to go wrong again in this check. **[read]** = followed in the code only. "Daily" numbers are from the list "The normal day in Sink: what annoys" of the same day.

## A. Fix before public

| Nr. | What happens | Size | From |
| --- | --- | --- | --- |
| 1 | **The Code Editor can lose text.** With a document open in Preview, it misses that an agent changed the open file, and Save writes over the agent's work without asking [tried in the browser]. The other way round, words typed while a changed file reloads disappear [tried]. | medium, 2 pull requests | C1-1, G1, G2 |
| 2 | **After a lost connection** (a laptop that slept) the Terminal shows nothing more, though what you type still runs [tried in the browser]. The Code Editor and File Explorer keep old files until something changes again [Claude 1 tried it, read here]. Git, Run and Test the same [read]. | medium, 1 to 2 | C1-2 |
| 3 | **Undo turn is wrong when an agent goes on by itself** after its reply. What it changes from then on is missing from the list and from Undo [tried]. A turn that was undone comes back without its mark and offers Undo again [tried]. Undo can be pressed while its subagents still work [read; Claude 2 tried it]. | medium, 1 to 2 | C1-4, C2-1 |
| 4 | **A local model that is silent for 5 minutes is cut off** [tried: 300.7 seconds, "could not reach"]. See the note below: Sink's own limit is only one of several. | medium, 2 | C1-3 |
| 5 | **Solving a merge conflict can put another file into the commit**, when the project is a folder inside a bigger repository and both have a file of that name [tried with real Git]. The solved file stays unsolved. | small | G3 |
| 6 | **Two ways to lose track of a message.** Stop in a Pi chat can lose a steered message, when a later one has a picture or file [tried]. Remove works on a queued message that is already on its way to the agent, which then still acts on it [tried]. | small, 1 for both | C2-2, G5 |
| 7 | **A worktree can be deleted while an agent works in it.** The check exists, but nobody ever tells it which chats work, and the delete is a forced one [read, certain]. | small | C1-7, first point |
| 8 | **Letters such as ö, emoji and table lines break now and then** in long output of Terminal, Run and Test [tried: 12 of 100,000 in Run, 51 in the Terminal]. | small | C1-5 |

Together about 9 to 12 pull requests.

**How to fix them at the cause**

- **1:** the page keeps one list of watched files that each Panel adds to and takes from. Today each Panel replaces the whole list (`web/src/state/ws.ts`, `watch_files`). Save sends the file's date without `force`, and shows the warning that exists already; `force` only after **Keep my changes**. A reload checks again for typed text when the answer arrives. The same list also repairs Preview's **Auto reload**, which today only works while the File Explorer is open (C1-6, tried).
- **2:** one "connected again" signal; each Panel that lives on news loads again. The Terminal clears itself first. The server already does this towards the Workspace.
- **3:** one rule for "this chat works", used by the server and by every place on the screen (`works` in `web/src/lib/session-works.ts` is that rule already). The record of a turn's changes stays open while the turn can still go on, and "undone" is kept.
- **4:** checked online on 2026-12-27. Changing only Sink's gateway would not help, because the harnesses have the same limit of their own: Claude Code 5 minutes ([its docs](https://code.claude.com/docs/en/network-config.md), `CLAUDE_STREAM_IDLE_TIMEOUT_MS`, at most 30 minutes for one of its timers), Codex 300 seconds ([its docs](https://learn.chatgpt.com/docs/config-file/config-sample.md), `stream_idle_timeout_ms`), Pi 300 seconds (its settings page of version 0.83.0, `httpIdleTimeoutMs`; the newest version still has to be checked). So the gateway loses its limit and each harness is started with a longer one, by its own setting. For Pi a way is needed that doesn't touch the owner's own settings file. Servers that send a sign of life while they read are not affected by Sink's limit.
- **5:** stage the name that Git's conflict list gives, and only for a file on that list.
- **6:** remember for each steered message the exact text the harness got, and match only that. Remove is refused while the message is being delivered, as Edit already is. In the scenario Claude 2 described Pi would have to take messages out of order; the loss also happens in the ordinary case, when Pi took neither message.
- **7:** give the check the chats that work. As long as a chat's worktree isn't known, refuse Delete while any chat of the project works.
- **8:** one small helper with Node's `StringDecoder`, as `connectors/acp-rpc.ts` has.

**The list from daily use:** no fault there has exactly the same cause, but three belong in the same pull requests, so that nobody works on the same place twice:

- Daily 1 (undo mixes up files) and Daily 4 (reloading the page throws away unsaved text) go with number 1.
- Daily 3 (Git doesn't notice changes inside folders) goes with number 5 or 7: `server/src/git-watch.ts` watches only the project's top folder, by its own comment.
- Daily 2 (the Approve shortcut answers the wrong chat) is close to C1-8 below, but the cause is another one.

## B. One question for the owner

**LiteLLM set on the server is a second road beside Settings → Providers** (C2-3, also C1's "choices"). It has its own key, its own list of allowed addresses and its own **Send key…** question, in about 15 files. The owner dropped that question on 2026-12-16 (`HANDOVER.md`, section 5), but `PROVIDERS.md` and `DECISIONS.md` still ask for it. One of them is wrong.

Checked again in the code after the owner asked if something good would be lost (2026-12-27):

- **Only the server road can:** set LiteLLM up without a click, follow a changed address or key at the next restart, and keep the key out of Sink's saved files (it then sits in the compose settings). Chats, model lists, limits, abilities and roles work the same on both roads.
- **Only the normal road can:** change or remove the key in Settings, remove the provider, use its key for numbers at another port, and be in a settings file (without its key).
- **Other apps** do both kinds: Open WebUI copies many of its server settings into its own settings at the first start, and from then on those win ([its docs](https://docs.openwebui.com/reference/env-configuration.md); whether the model server's address is one of them wasn't found there). n8n can apply them again at every start, and then locks them on the screen ([its docs](https://docs.n8n.io/deploy/host-n8n/configure-n8n/manage-settings-using-environment-variables.md)). LibreChat keeps the key in its `.env` file and reads it after a restart ([its docs](https://www.librechat.ai/docs/quick_start/custom_endpoints)).

**Recommended: the middle way.** `LITELLM_BASE_URL` and `LITELLM_API_KEY` stay, but only fill in a normal provider once; the special road behind them goes. A LiteLLM that is there now becomes that normal provider under the same id, so its chats, roles and limits stay and nothing is typed again. An address that still waits for a yes gets no key. Lost: a key changed later in the compose settings is no longer picked up by itself, and the key is saved with the other providers' keys. About 2 pull requests (an estimate). It isn't urgent: no user-visible fault is behind it today.

Taking the road out completely instead would make a new provider, so the owner would have to pick its models again in chats and roles.

## C. Can wait until after public

| What | Size | From |
| --- | --- | --- |
| One approval shows two notices, and one even for the chat in view [tried] | small | C1-8 |
| Renaming the open file in the File Explorer switches the Code Editor to another file [tried] | small, goes well with 1 | G8 |
| Restart in Run starts a second copy when the first can't be stopped within 3 seconds [tried with a stand-in]. Rare: Stop ends a whole group by force | small | G4 |
| A late answer to Reset shows an older layout for a while. The saved one is right [tried] | small | G7 |
| Agents get a removed model name until the next check, usually seconds [tried] | small | G6 |
| Unused code: 26 of the listed names searched again, all unused, and a second set of rules for live replies that never runs (`web/src/state/turn-deltas.ts`) [read] | small, 1 to 2 | all three |
| The old Ask/Auto value is still carried beside the real permission modes [read] | medium | C1-9, C2 part 3 |
| The check for harness names misses many mentions of dsh [read] | small | C2-4 |
| Phone: a queued message can't be swiped away, as `PHONE-REMOTE.md` says. For Codex | small | G, smaller things |

## D. Left out, and why

- **"New session in a worktree" is missing, and a chat from a worktree may go on in the main folder** (the rest of C1-7). The first is a feature that was never built, not a fault. The second is likely, but nobody tried it with a real harness. To be tried before anything is built.
- **Small doubles without a difference today** (copying to the clipboard, each setting written in four places, a connector's own copy of a chat's model): taste, or no harm shown.
- **Files that read data of an older Sink:** they still have a job.

## The three failing tests on the owner's Mac

They are not faults that lose anything. Two depend on the Mac. `harness-sign-in.test.ts` expects a computer without Codex, but the Mac has one that Sink finds by itself (likely; the same kind as the parked `codex-sandbox.test.ts`). `workspace/test/files.test.ts` expects "already exists", but macOS gives another reason when a folder is renamed onto a file (likely); nothing is written over, only the words differ. The third, in `agent-door.test.ts`, failed once and passed when run again; its cause is unknown. Small: make the two tests, and that one message, right on a Mac.
