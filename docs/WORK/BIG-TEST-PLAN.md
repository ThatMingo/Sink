# M6 step 7: the big test with real accounts

Status (2026-12-27): **done (2026-12-27), on the owner's Mac: the first day, the day after, and the two failed points again on the newest version. Results are at the end of this page.** The tester's prompt had the parts A to J, so its letters differ a little from the table below.

**Where:** a new test Sink on the owner's Mac, in a folder of its own. The owner's Sink on the VPS and the older copies on the Mac aren't touched.

**Who:** an agent in Antigravity or Codex clicks, checks and writes the report. The owner signs in and types keys, only on Sink's own pages and the services' own pages, never into a chat.

## What the owner needs before the start

| | What | For |
|---|---|---|
| 1 | The Claude plan | Claude Code's own sign-in |
| 2 | The ChatGPT plan | Codex's own sign-in |
| 3 | One provider key with a small spending limit; the free OpenRouter key is enough | Pi, dsh, Codex and OpenCode on a provider's model |
| 4 | One model server of their own, turned on | a local model with Pi and with Claude Code |
| 5 | GitHub, and a new empty **private** repository, such as `sink-test` | Set up GitHub, clone, an agent's push |

Not needed: Google's sign-in for Antigravity inside Sink (the owner decided against it on 2026-12-24). The added agent is OpenCode, which has an official ACP command (`opencode acp`, [its docs](https://opencode.ai/docs/acp), looked up on 2026-12-25).

## The parts, in order

The owner's times are guesses. The first two parts need the owner most, and come first, so the rest can run while they do something else.

| | Part | The owner does | Their time |
|---|---|---|---|
| A | Install the version from before today's last fixes, on purpose, so there is something to update to | the Terminal commands, paste the prompt, say OK to the tool check | 10 min |
| B | Sign-ins, the key, the model server, GitHub | everything, one thing at a time, told where to click | 30 min |
| C | A chat with each: Claude Code, Codex, Pi, dsh, OpenCode. A picture, a longer task that changes files, Stop, going on after it | nothing, or look on | 0 |
| D | The local model: with Pi and with Claude Code, thinking levels, a context that fills up, and with the internet providers turned off | keep the server on | 0 |
| E | Preview, one agent asking another, a system package, Restart Workspace, clone and an agent's push to the test repository | allow the push once | 5 min |
| F | Backup, update, back to the older version, forward again, put the backup back. After each: are chats, projects, settings and sign-ins still there? | say yes before the restore | 5 min |
| G | Search the logs, the pages and the saved files for keys and login codes in places where they don't belong | nothing | 0 |
| H | **The next day:** one message with each sign-in | open Antigravity again and say "go on" | 5 min |
| I | On the VPS: an update, one chat with each harness, the phone | all of it, with a short list | 15 min |

**Together about one hour of the owner's time on the first day, and 20 minutes later.** The tester works about two to three hours in between, a guess from the first tests, which were much smaller. It can be split after any part.

**What it uses up:** about 10 short messages on each plan, more for the one longer task. The local model and the free key do the rest.

## Rules for the tester

The ones from the stranger tests: first check its tools, install nothing on the Mac, write down what is there before it starts, never touch another Sink, no `prune`, show the full names and wait for a yes before deleting, never ask for or print a key. New: leave the VPS alone, push only to the test repository, and stop a part after two tries instead of working around a fault.

## When it is done

The report is checked like the strangers' reports: each finding against the code first, then fixed by kind. If a fix touches sign-ins, updates or backups, that part is run again. Then comes step 8, the review by GPT.

## Results

**First day, 2026-12-26,** from version `9fa26ce` to `7ac6ec4`, by Gemini in Antigravity, the owner signing in. Passed: installing, the update, going back and forward, backup and restore, all five agents, the local model with Pi and Claude Code, agents asking agents, `sink-install`, Restart Workspace, GitHub, the network wall, and the search for leaked keys (none).

| Found | What it was | Now |
|---|---|---|
| Codex can't log in on a new Sink (B2) | Sink | fixed (PR 388) |
| Pi in a full context: no ring, no compacting, no answer, no word (E3) | twice Sink, once Pi | fixed; Pi's part says so in the chat |
| `git commit` fails without a name (F5) | missing in Sink | the GitHub login's name |
| Model machines "online" while the server isn't running (E5) | unclear words | says both |
| A new file from Codex shows "+0 −0" (D1) | Sink | fixed |
| A Claude Code chat's title changes back (C3) | Sink | fixed |
| A warning about the Workspace at every start (A3, C3) | Sink, harmless | gone |

**Left as it is, and why:**

- **Codex never asks in "On request"; its command question has no Deny** (D1). Codex decides when it asks and which answers it offers. Sink shows exactly those.
- **No Files changed card when Pi changes a file through a command** (D1). Pi reports only its own edit and write tools. The Git Panel shows the change.
- **No warning before a picture goes to a model that can't see it** (D2). When the user sets **Sees images: No**, Sink refuses before sending. What only the provider reports is shown but never blocks, because such reports can be wrong. Here Pi left the picture out and said so.
- **dsh asks for a workspace** (D5). That is dsh's own page.
- **OpenCode doesn't offer the provider's models** (D6). Sink gives added agents the address and a pass; OpenCode only lists what its own settings name. The help page says so now.
- **No thinking slider for the local model** (B7). Neither the server nor the user said that it thinks. Set **Thinks** to Yes in Settings → Models.
- **Codex shows Log out and Log in together** (B2) only while Sink couldn't ask it. That was the login mistake above.
- **The button says Queue after a provider's 429** (B7). On purpose: the provider refused for its limit without saying until when, so Sink holds the next message back, and **Steer** sends it now. For a limit per minute that is stricter than needed; it is on the "Parked for later" list for the owner.
- **Clone doesn't list the repositories** (F5). A new feature; on the "Parked for later" list.

**The day after, 2026-12-27,** still on `7ac6ec4`: passed. After about 23 hours nobody had to sign in again: Claude Code, Codex and Pi (OpenRouter and the own server) answered in their old chats, and Fetch from GitHub worked. Three notes, none of them a fault to fix:

- **Codex errors in the Diagnostics report overnight** ("account/read timed out", "workspace routing discovery failed"): Sink asked Codex who is signed in and got no answer. Probably the Mac was asleep or offline (a guess). Sink keeps the last answer, so the login stays.
- **dsh: "Providers changed since dsh started":** dsh reads its models only when it starts. The warning comes when a provider's list or its sizes change, not when a server is off. Opening dsh again ends it.
- **The model server's own address in an error** while it is off: newer versions say "… is offline" instead. The address can still show until Sink has noticed, about a minute. A key is never in it.

**The two failed points again, 2026-12-27,** on a new Sink with version `8e6c0ba`: everything passed.

- **Codex's login on a new Sink with no provider (B2):** the card said clearly what is missing, the ChatGPT login worked, 12 models showed, and Codex answered.
- **Pi in a full context (E3),** with the owner's own model server. In a window of 60,000: the ring showed, Sink showed the compacting, and Pi went on and still knew a word from the start. `/compact` worked. In a window of 32,000, three big files in one message filled it, and Sink said so with the numbers and what to do.

Small faults it found, all with Pi, plus one in the Diagnostics report. They are on the "Parked for later" list in `SINK-STATUS.md`. **Not a fault:** "Context compacted" lies inside the folded Work block when there are steps beside it. The spec wants it so (`CHAT.md`).
