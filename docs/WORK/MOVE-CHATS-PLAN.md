# Moving chats into Sink: plan (2026-12-30)

People who already use agents on their own computer asked to bring certain chats into Sink, and to take them out again. The first users who asked have Claude Code chats, some from the Claude desktop app, some from the Terminal. Ordinary chats (without a project) aren't needed. The owner wants the other harnesses in the plan too.

**The owner said yes on 2026-12-30: import first, then export.** It is for 0.2.0. Steps 1 to 3 are built (2026-12-30): Claude Code, Codex and Pi chats can move into Sink. Export is next.

## In short

- **It works for Claude Code, Codex and Pi.** Each move was tried once with the real program and a stand-in for the model: the chat went to another folder, and the agent still knew the earlier messages. Not tried in Sink's own boxes, nor with a file from the desktop apps.
- **For dsh and for added agents (ACP) there is no way today.** They offer none.
- **Size: medium, 4 pull requests.** It fits Sink's direction and needs no new package for the import.
- **What is missing is only the way in.** Once a chat's file lies where the harness looks, Sink already lists such chats and continues them.

## How it would look

**Import:** right-click a project → **Import chats**.

1. A window says which folder to choose on your computer, for example `.claude/projects`, and how to reach it, because a Mac hides folders that start with a dot.
2. The window lists the chats it finds, by the folder they were made in, with name and date. You tick the ones you want. The list is made in your browser: **only the ticked chats are sent to Sink.**
3. They appear in the project, with their history, and go on from there.

The project's files must be in Sink first (**Clone repository**, or copied). A chat holds the conversation, not the project. Import is for the computer; the phone doesn't have these files.

**Export:** right-click a chat → **Export for another Sink**, beside today's **Export as Markdown**, which is only for reading. It gives one file with the harness's own chat files, unchanged, and a small note: which harness, which version, the chat's name. **Import chats** in the other Sink takes that file. It stays with the same harness; changing the harness is **Hand off** (`CHAT.md`), another feature.

## What each harness offers

Checked 2026-12-30 in the newest programs and in their official docs. "Tried" means with the real program and a stand-in for the model.

| Harness | Its own way | What Sink would do | Tried |
|---|---|---|---|
| **Claude Code** 2.1.358 (Agent SDK 0.3.358) | No import for chats (`claude import` brings settings from other agents). It continues a chat from [its file](https://code.claude.com/docs/en/sessions) | Put the file, and the folder of its subagents beside it, in the place for the project's folder | Yes: listed by the SDK call that Sink uses, and continued with the earlier messages. New lines carry the new folder |
| **Codex** 0.180.0 | No import for its own chats. `thread/fork` can take a file and a new folder; Codex marks the file part "unstable" | Put the file in Codex's sessions folder, then let Codex fork it into the project | Yes: listed and continued. A file outside that folder was refused |
| **Pi** 1.12.0 | Yes: `--fork <file>` copies a chat into the current folder; `/export` and `/import` for files. `/import` keeps the old folder, so it is the wrong one here | Let Pi fork the file | Yes. Opening the file without a fork fails when the old folder doesn't exist |
| **dsh** 0.4.0-rc.2 | It imports only chats of the DeepSeek website, and exports its own chats as a ZIP. No way found to load that ZIP again | Nothing. Sink shows dsh's own page, so what dsh offers there works there | No |
| **Added agents (ACP)** | The [protocol](https://agentclientprotocol.com/updates) can list and continue chats an agent already has. Import and export aren't in it | Nothing. Each agent keeps its files in its own way | No |

**Local models:** chats made with a local model move the same way, and no account is needed. The model is chosen in Sink. Not tried: a chat begun on a cloud model and continued on a local one, or under another account; saved thinking may not be accepted there.

## App, Terminal or online

| Where the chat was made | Can it come? |
|---|---|
| **Claude Code in the Terminal** | Yes. Its chats are in `~/.claude/projects/`, a folder for each project |
| **Claude desktop app, Code tab, on this computer** | It should. The docs list these chats under [Claude Code's own files](https://code.claude.com/docs/en/claude-directory) and say that the app can continue Terminal chats. To check with one real file before building |
| **The same, with Worktree on** | Yes, but the chat stands under the worktree's folder (`<project>/.claude/worktrees/…`), so the window must show those with the project |
| **Claude Code in the cloud** | Not directly. [`claude --teleport`](https://code.claude.com/docs/en/claude-code-on-the-web) first brings it to the computer: same account, same repository, its branch pushed |
| **Codex desktop app and Terminal, on this computer** | Yes: [both in `~/.codex/sessions`](https://learn.chatgpt.com/docs/reference/troubleshooting), and a Codex maintainer says that Terminal chats [show in the app](https://github.com/openai/codex/issues/21079). To check with a real file too |
| **Codex Cloud** | No way found |
| **Cowork, and ordinary chats on claude.ai or ChatGPT** | Not in this plan |

## What can't come along

- **The project's files,** and anything the agent changed but nobody saved in Git.
- **Undo** for the old turns: neither Sink's **Undo turn** nor Claude Code's own.
- **Permissions, sign-ins, settings, skills, tools (MCP) and Claude Code's memory.** They are set up in Sink.
- **Old paths in the text.** The agent still reads `/Users/…` in the old messages. New work runs in the right folder.

## What to watch while building

- **A chat file is private.** It can hold passwords that a command printed, and whole files. The Export window says so.
- **The formats belong to the harnesses and change.** Claude Code's docs say so in plain words. So Sink never rewrites a file: it passes it on, and the harness reads it. Before a file goes in, Sink checks that it is a chat of that harness. A chat from a newer version than the one in Sink gets a clear message.
- **A Codex fork doesn't contain the old messages; it points to the first file** (tried: without that file the fork can't be opened). So the imported file has to stay, and an export of such a chat has to carry it too.
- **Claude Code deletes its chats after 30 days** by default. The app's chats are kept, but it isn't known whether that still holds in Sink. The help page says so; Sink's own copy stays readable, so Import must make that copy at once.
- **The same chat twice:** it is never written over. The window says that it is already there.
- **Big chats** go through Sink's normal upload, which can continue after a break.

## Steps

1. **Import for Claude Code, the server's part:** take the files, check them, put them in place, make Sink's copy.
2. **The window** to choose and tick chats, with its help page. After this, Claude Code chats can move.
3. **Codex and Pi.**
4. **Export for another Sink,** for the same three, and Import of that file. Sink can already make a ZIP but can't open one, so either that part is written, or the file gets a simpler form. No package without the owner's yes.

## What the owner chose (2026-12-30)

1. **May Sink put an imported chat into the harness's own folder?** Today's rule: Sink adds files only in its own place. Claude Code lists only chats in its own folder, and Codex refused a file from elsewhere. **Yes,** but only when the owner presses Import, only as a new file, never over an existing one. Without it, import for Codex isn't possible, and a Claude Code chat would get into Claude Code's list only with its first new message.
2. **Export in the same version, or later?** **Import first** (steps 1 to 3), since that is what people need to start with Sink, and Export right after it.

The spec (`PROJECTS-SESSIONS.md`, `FEATURES.md`) gets its new lines in the first pull request; the owner sees their wording there. The lines about Export come with step 4.
