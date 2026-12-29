# Sink — Terminal

How the Terminal Module gives the user a shell in the working folder. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Basics

- The Terminal runs the user's default macOS shell, with the user's own shell setup.
- The Terminal is the user's shell only. Commands that agents run show in the Chat as tool calls, never in the Terminal, apart from an agent's install command that the user runs with **Run in Terminal** from a sandbox approval (see `SANDBOX.md`).
- Each shell belongs to one working folder and starts in that folder. A shell opened by a harness's **Log in** starts in the user's home folder (see `HARNESSES.md`).
- A shell opened by a harness's **Log in** shows in the Terminal Panel whatever the working folder is, also while no project is active, until the shell ends.
- The Terminal Panel shows the working folder's shells. When the working folder changes, the Terminal Panel shows the new working folder's shells, and the other shells keep running.
- ⌘C copies the selected text. ⌘V pastes into the shell.

## Shells

- No shell starts by itself. While the working folder has no shell, the Terminal Panel shows a **New shell** button.
- **New shell** starts a shell in the working folder.
- While a working folder has more than one shell, the Terminal Panel shows a strip with one entry per shell. Clicking an entry shows that shell. With one shell, no strip shows.
- Each strip entry shows the command running in its shell. While no command runs, the entry shows the shell's name.
- Closing a shell ends it. Closing a shell that is running a command asks first.
- When a shell ends by itself, for example after `exit`, the Terminal Panel says so and offers **New shell**.
- A shell with no command running closes by itself after the shell idle time. The Terminal Panel then says that the shell closed for being idle.
- A shell that is running a command never closes for being idle.
- The shell idle time is a Terminal Module option. The default is 10 minutes. **Never** keeps idle shells open.

## Output

- The Terminal draws only the lines on screen.
- Fast output never freezes the window.
- While the Terminal Panel isn't shown in full, its shells keep running and nothing is drawn.
- Each shell keeps a limited number of output lines. The limit is a Terminal Module option, with a default the architects set.
- A file path in the output that points to an existing file opens the file, the same way a file link in the Chat does.
- A web link in the output opens in the default browser.
- Sink looks for file paths and web links only in the lines on screen.
- **Find** searches the shown shell's kept output lines, with no search index.
- The Terminal's text size is a Terminal Module option (see `APP-BASICS.md`).

## Terminal app

- **Open in Terminal app** in the Terminal Panel opens the working folder in the user's terminal app.
- The terminal app is a Terminal Module option. The default is macOS Terminal.
