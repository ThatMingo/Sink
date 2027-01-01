# Edit, reply, fork: plan (2026-12-26)

**Where it stands (2026-12-31):** the owner said yes to building Fork, then Edit and Retry, for 0.3.0. Fork is built, and the server's part of Edit and Retry (3 of 4 pull requests). How it works, and what the real programs do: `DECISIONS.md`, "Fork a chat: the server's part".

The owner asked for: copy my prompt, edit a sent message, reply, fork, "where the harness supports it", and for other useful ideas. **Copy is built** (`docs/history/2026-12.md`, "Copying your own message"). **The owner chose on 2026-12-26: Reply now (built), Fork, Edit and Retry right after going public.** Those three are not built.

## What was there already

- `CHAT.md` and `FEATURES.md` already ask for **Edit a sent message** and **Retry a turn**, "only where the harness has them". Every harness was marked "not available". That was true for changing a message in place, but forking gives the same result, and three harnesses have it.
- **Hand off** (continue with another harness) has its rules in `CHAT.md` and isn't built.
- **Reply** and **Fork** were in no spec. Nothing was decided against them.

## What each harness can do (checked 2026-12-26)

| Harness | Fork from a message | Files go back too | Source |
|---|---|---|---|
| Claude Code (Agent SDK 0.3.358) | Yes: `forkSession` with `upToMessageId`; also `resumeSessionAt` | Its own `rewindFiles`, only for files its edit tools touched; a fork starts without that history | the SDK's own type file; [checkpointing](https://code.claude.com/docs/en/checkpointing) |
| Codex 0.180.0 | Yes: `thread/fork` with `lastTurnId` | No | the protocol files that 0.180.0 itself writes; [app-server docs](https://learn.chatgpt.com/docs/app-server.md) |
| Pi 1.12.0 | Yes: `fork` from a user message, `clone` for the whole chat | No | its `docs/rpc-commands.md` |
| Added ACP agents | Not yet: `session/fork` is still unstable, and forking at a message is newer still | No | [ACP's proposal](https://agentclientprotocol.com/rfds/session-fork) |
| dsh 0.3.0-rc.5 | Has its own page in Sink, so Sink adds no buttons there. Its own "Retract and redo from here" add-on was removed again after 0.3.0-alpha.1 | No | its upgrade guide |

Checked again on 2026-12-31: these are still the newest versions, and all three forks work with the real programs and a stand-in model. Codex's `thread/revert` works only on its newer "paginated" chats, so `thread/fork` is the safe base; Sink already uses it to move a chat to another provider. All three work the same with local models and need no account.

## What others do

- **Claude Code in VS Code** has four choices on a message: rewind the files, fork, fork and rewind the files, or "Rewind session to here" (the chat goes on without the later messages, the old one stays in the archive). Files stay unless you ask.
- **VS Code's agent** has edit, fork and restore on messages.
- **Cursor** takes the file changes back when you edit an older message. Users [complained](https://forum.cursor.com/t/editing-a-previous-chat-message-in-agent-mode-wipes-work-without-warning/137786) that it wiped work without asking.

## Proposal

**1. Reply: small, built 2026-12-26.** Read as: quote a message, or the words marked in it, in the next message. It goes into the message box as a Markdown quote (`> …`), which every model understands. Standard in chat apps. Works with every harness and added agent, because it is only text.

**2. Fork: medium, 2 pull requests** (the harness part, then the button). **Fork from here** on a message opens a new chat with everything up to there. The old chat stays untouched. Files are not touched: both chats work in the same folder, and the screen says so. With **New worktree** instead, the new chat gets its own copy of the project; that can come later.

**3. Edit and Retry: medium, 2 pull requests, after Fork.** Edit puts the old message into the message box; sending it forks before that message and goes on in the same place in the chat list. Retry is the same with unchanged words. **Nothing is lost: the old version stays as a chat of its own.** Sink has no archive, so it shows folded under the edited chat, the way helper chats do. Only while the agent isn't working.

What happens to files the agent changed after the edited message: **Sink asks, and never does it silently.**

- **Keep the files as they are** (preselected).
- **Take them back too.** This is **Undo turn** for each later turn, newest first, with the same list and the same rules: files the user changed since are skipped, and so are changes by commands that Sink can't credit for sure. Never the harness's own undo, which can write over the user's edits (Claude Code's docs say so).

**Risks of 2 and 3:** Sink has to know each message under the harness's own id, also for older chats, after compaction and for steered messages; a message without one gets no button. The Usage count must not count a copied history twice. Chats of helper agents and the "open elsewhere" check have to know forks. That needs tests with the three real harnesses.

## Other ideas, checked not to exist in Sink

- **Search through all chats: medium, 2 pull requests.** Today Sink searches only inside one open chat. Standard; works for every harness, because Sink keeps a copy of every chat.
- **Hand off: medium, 2 pull requests.** Already in the spec: go on with another harness, for example from Claude Code to Codex when a limit is reached.
- **Pictures an agent makes, shown in the chat:** already on the Parked list (medium).

Not proposed: a library of saved prompts. The harnesses have their own commands and skills, and Sink already lists them under `/`.

## Order

Recommended: **Reply before going public** (small, no risk). **Fork, then Edit and Retry, right after going public**, as one group: they touch how chats are kept, and that is the wrong thing to change just before strangers install Sink. Then search through all chats, then Hand off.
