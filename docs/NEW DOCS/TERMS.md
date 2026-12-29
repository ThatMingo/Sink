# Sink — Terms

Every term the docs use, defined once. Every doc uses these terms with exactly these meanings.

## Places

- **Window:** Sink's one main window. It holds the main area and the Containers.
- **Main area:** the middle of the window, where the Tiles sit.
- **Tile:** one area of the main area. Tiles fill the main area, snap to each other, and never overlap. A Tile holds one section.
- **Container:** part of the window's frame, on one edge. Sink has four Containers: the **Sidebar**, the **Top Bar**, the **Right Bar** and the **Bottom Bar**. They can be hidden or turned Off, but not removed.
- **Section:** one area of a Tile, a Container or a Floating. It shows one Panel, or several Panels as tabs. A Container or a Floating can have several sections, side by side, stacked, or both.
- **Tab:** one of several Panels sharing a section.
- **Floating:** a movable place above the Tiles and Containers. It holds the Panels placed in it, and it may cover other things.
- **Transient:** something temporary, shown above everything, that goes away when it's no longer needed:
    - **menu:** a list of commands, such as a right-click menu or a Panel's options (drawn by Sink); the menus in the macOS menu bar, the menu bar icon's menu and the Dock icon's menu are native macOS;
    - **popup:** a small window, such as a dropdown, a picker or the popup of a Panel shown as an icon (drawn by Sink);
    - **dialog:** asks the user to confirm, save or read a warning (drawn by Sink).
- **Settings window:** a separate macOS window for Settings.
- **Menu bar icon:** Sink's icon in the macOS menu bar, shown while Sink runs.

## Content

- **Panel:** a group of Blocks kept together as one unit. The Blocks don't have to be related. A Panel is placed into a section, alone or as a tab. A Panel never holds other Panels.
- **Custom Panel:** a Panel the user builds from Blocks.
- **Block:** a group of Elements that belong together, for example the Composer, the Transcript or Git status.
- **Element:** the smallest piece of content or action, for example Send.

## Signs

- **Sign:** a small mark that shows a state, on a session row, a Panel's tab or icon, the menu bar icon or the Dock icon.
- **Session sign:** one of the signs a session row shows: the approval sign, the working sign, the working outside Sink sign, the failed sign and the new messages sign (see `PROJECTS-SESSIONS.md`).
- **Harness dot:** the dot next to a harness icon in the Project–Sessions tree that shows whether the harness is on there: green while its harness program runs for that session, hollow while it doesn't. Hovering over it says so in words, and says why when the harness isn't connected (owner, 2026-12-24).
- **Connection dot:** the dot on a harness's card in Settings → Harnesses that shows whether the harness is connected.
- **Unsaved dot:** the sign that marks a file with unsaved changes, the same in the Code Editor's file strip, in File Explorer and on the Code Editor Panel's tab and icon.
- **Computer Use icon:** a second menu bar icon of Sink's, shown while an agent uses the computer. Clicking the Computer Use icon stops Computer Use.

## Arranging

- **Layout:** how the window is arranged right now: which Panels are where, and the sizes. There is one, and it is global.
- **Default layout:** the layout Sink starts with, and goes back to with Reset Layout.
- **Edit Layout mode:** the mode in which the layout is changed.

## States

- **Shown / Hidden:** Tiles, Containers and Floatings can be shown or hidden.
- **Shown as icon:** when a Panel's place is too small for it, the Panel turns into an icon by itself. Clicking the icon opens the Panel as a popup. Panels that share a section as tabs each become their own icon.
- **Shown in full:** a Panel that's on screen as itself: its place is shown, it's the open tab, and it isn't an icon. A Panel in an open popup counts as shown in full. No Panel is shown in full while the window is closed or minimized.
- **Unavailable:** a Panel whose work can't run for a technical reason, for example the Panels of a Module that failed. It stays in its place and says why it can't work.
- **Grayed out:** a control or link that shows but can't be used right now. It says why, in a short line next to it or on hover.

## Appearance

- **Theme:** a named set of values for every color role, with its fonts and corner style where it sets them. A theme is either light or dark (see `APP-BASICS.md`).
- **Corner style:** how round a theme's corners are: **Rounded**, **Soft** or **Square** (see `DESIGN.md`).

## Work

- **Running work:** work Sink started that is still going: a working session, a Terminal shell (even while idle), a Run command, a test run, any other process Sink started (see `RUN.md`).
- **Unsaved changes:** edits made in Sink that aren't written to their file yet. A file with unsaved changes is an **unsaved file**.

## Files

- **Document:** a file that opens in Preview: Markdown, HTML, PDF, Word (.docx), rich text (.rtf) or an image.
- **Code file:** any file that isn't a document, including plain text, data and settings files. A code file opens in the Code Editor. A code file that can't be shown as text gets a message instead of its content.

## Modules

- **Module:** a built-in feature that is switched On or Off in Settings. It provides Panels. A Module is not a Panel: one Module can have several Panels or none.
- **Core:** every part of Sink that isn't a Module. Core is always on and has no Module On/Off. A Core feature can still have its own setting. Core Panels belong to no Module. `MODULES.md` lists which Panels are Core and which belong to Modules.

## Projects and sessions

- **Project:** a local folder linked to Sink. Its name is the folder's name.
- **Session:** one conversation with one harness, in one project. The harness owns the session: its history and data stay in the harness.
- **Session label:** a session's name in Sink, its project, and whether it's pinned. Sink keeps it, not the harness.
- **Active project:** the project the user opened last, by opening the project or one of its sessions. There is at most one.
- **Active session:** the session the Chat shows. There is at most one, and it always belongs to the active project.
- **Blank Chat:** the Chat with an empty transcript and the composer, and no active session. The Chat shows a Blank Chat while the active project has no sessions, and after the user starts a new session. A Blank Chat has a harness: the one the user chose, otherwise the default harness. A Blank Chat started with **New session in a worktree** works in that worktree. A Blank Chat is not a session. The first message sent in a Blank Chat starts a session.
- **In view:** a session is in view while it's the active session, the Chat is shown in full, and Sink's window is in front.
- **Worktree:** an extra working folder of a project's Git repository, with its own branch. A session can work in a worktree instead of in the project's folder.
- **Remote:** another copy of a Git repository that Git syncs with, such as on GitHub, on a server or in another folder.
- **GitHub login:** the user's GitHub sign-in that Sink gets with **Log in to GitHub**. Sink keeps it encrypted on the server.
- **Agent remote:** a GitHub remote that agents may reach with the GitHub login, because the user added or allowed the remote in the Git Panel (see `GIT.md`).
- **Working folder:** the folder that Panels working on a project show: the worktree of the active session, or of the Blank Chat, while it works in a worktree, otherwise the active project's folder.
- **Session folder:** the folder a session works in: the session's worktree while the session works in a worktree, otherwise the session's project folder.
- **Session copy:** Sink's own read-only copy of a session's conversation. Sink keeps one for every session.
- **Read-only session:** a session whose conversation can be read in Sink but not continued from Sink right now.
- **Branch record:** Sink's record of where each branch of a session's repository pointed before a turn.
- **Sink's own data:** what Sink keeps on the Mac for itself: settings, the layout, session labels, session copies, branch records, agent remotes, the branches that Sink's worktrees were made from, composer drafts and attachments, queued messages, the lists that each harness last reported for the model picker, the effort picker and the command list, recovered unsaved changes, saved Run and Test commands, providers and local model servers without their keys, Stats rows, loaded themes and logs.

## Chat

- **Transcript:** a session's conversation as the Chat shows it.
- **File strip:** the row of open files at the top of the Code Editor.
- **Composer:** where the user writes messages for the active session, or the first message in a Blank Chat. There is only ever one.
- **Work:** the agent's thinking and its tool calls, in the order they happened. What the agent writes to the user is a message, not Work.
- **Work block:** the block in a reply that shows one stretch of Work, between two messages. A reply has as many as it needs.
- **Answer:** the last text the agent writes in a turn.
- **Steps:** the tool calls in a turn's Work, one row per tool call.

## Harnesses

- **Harness:** a coding-agent program Sink connects to, such as Pi, Codex or Claude Code. The harness runs the agents and owns their sessions.
- **Harness account:** one login of a harness, with its own usage, such as Claude account 1. A harness can have several (see `HARNESSES.md`).
- **Harness program:** a running harness that Sink started for its sessions.
- **Harness color:** the color the user picks for a harness in Settings → Harnesses (see `HARNESSES.md`). The harness's sessions use the harness color, such as for Send and for links.
- **Default harness:** the harness that the New Session keyboard shortcut uses, and that a Blank Chat has until the user chooses another harness. The user sets the default harness in Settings → Harnesses (see `HARNESSES.md`).
- **Capability:** one thing a harness can do that Sink can show a control for, such as Steer, Queue or choosing the model.
- **Turn:** everything an agent does in answer to one user message, until the agent stops. A message sent with **Steer** during a turn belongs to that turn.
- **Working:** a session is working while a turn is in progress: the agent is replying, using tools or waiting for approval.
- **Approval mode:** a session's setting, **Ask** or **Auto**, for whether the harness asks the user before acting (see `CHAT.md`).
- **Effort picker:** the composer's control for the model's thinking level.
- **Waiting approval:** anything in a session that waits for the user's answer: an approval, a sandbox approval or a question from a harness add-on.
- **Failed turn:** a turn that ended with an error, ended at a rate limit, was cut off by a crash, or was stopped by Sink. A turn that the user stops isn't a failed turn.
- **Add-on:** an extension, plugin or MCP server installed into a harness.
- **Added folder:** a folder outside the project that the user gave one session with **Add folder** (see `HARNESSES.md`).
- **Sink's Pi extension:** Sink's own extension for Pi, which Sink loads each time Sink starts Pi. Sink's Pi extension asks for approvals in Pi.
- **Read-only command:** a command that only reads and changes nothing, such as `ls`, `cat`, `grep` or `git status` (see `HARNESSES.md`).
- **MCP server:** a program or web service that gives a harness extra tools. The user sets up MCP servers in the harness's own settings.
- **Computer Use:** a harness's own way for an agent to see the screen and use other apps with the mouse and keyboard.
- **Test browser:** a web browser that an agent starts by itself, with a fresh profile and none of the user's logins, such as Playwright's Chromium (see `COMPUTER-USE.md`).
- **Connected:** a harness is connected when Sink can use it: it's installed, logged in where it needs a login, and Sink can talk to it.
- **Provider:** where harnesses get their models: a cloud service or the user's own server. The user adds providers in Settings → Providers (see `PROVIDERS.md`).
- **Provider type:** **Cloud** or **Your own server**, picked by the user.
- **Format:** the kind of requests a provider understands: **OpenAI-compatible**, **Anthropic** or **Ollama**. A provider can have more than one format.
- **Own server:** a provider of the type **Your own server**: a program on the user's computer, home network or server that runs models or passes requests on, such as oMLX, Ollama, llama.cpp or LiteLLM.
- **Local model server:** an own server with **Server Stats** On, so the Server Stats Panel shows its numbers (see `LOCAL-MODELS.md`).
- **Harness sign-in:** a harness's own login to a service's subscription, such as Claude Code's Claude login. Sink never sees its password (see `HARNESSES.md`).
- **Model machines:** the computers that the own servers run on, with whether each is online (see `PROVIDERS.md`).
- **Stats row:** one row in the Server Stats Panel. A Stats row shows one main value, a number or text, with up to two extra values, and is made of a name, a value, extra values, a format, a style and a scale.

## Sandbox

- **Sandbox:** Sink's way of holding agents to "What agents reach" in `HARNESSES.md` (see `SANDBOX.md`).
- **Wall:** the limits that the sandbox sets around one harness program and everything the harness program starts.
- **Sandbox approval:** a waiting approval from the sandbox, for work that the wall blocked and that agents do only after the user allows it (see `SANDBOX.md`).
- **Sandbox note:** a message from the sandbox in a session about blocked work, which waits for no answer (see `SANDBOX.md`).
- **Never-list:** the ports that agents never reach, set by the user (see `SANDBOX.md`).

## Phone page

- **Phone page** is the layout Sink shows when the user opens the web app on a phone.
- **Phone Settings** is the Settings page for the phone.
- **Sink login** is the sign-in that protects the Sink web app.
- **Transfers** is the Core Panel that shows the progress of uploads and downloads (see `SINK-WEB.md`).

## Building

- **Scope:** one part of Sink that is built as a whole. Sink has six scopes, S1 to S6, built in that order. Each scope adds to the scopes before it. `SINK.md` names what each scope holds, and `FEATURES.md` tags every feature with the scope in which it first works.
- **Idea:** a feature in `FEATURES.md` that belongs to no scope.
