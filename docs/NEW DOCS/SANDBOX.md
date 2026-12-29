# Sink — Sandbox

How Sink holds agents to "What agents reach" in `HARNESSES.md`, and how blocked work reaches the user. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

> **Not in force:** this page describes a sandbox for a Mac app (scope S6). Sink as a web app has none of it: agents work in a box of their own beside Sink instead (`SINK-WEB.md`, sections 2 and 7), and Settings → Network says what they reach.

## Basics

- The sandbox is part of Core (see `MODULES.md`).
- The sandbox walls in each whole harness program, together with everything the harness program starts, such as commands, file tools, MCP servers and add-ons.
- The sandbox uses macOS's built-in sandbox (Seatbelt). The sandbox needs no virtual machine, no administrator password and no paid Apple developer account.
- The sandbox's engine sits behind one replaceable part. Replacing the engine changes no rule, no screen and no other feature.
- Every feature of Sink works the same while the sandbox is Off. No feature depends on the sandbox.
- Inside the wall, a harness's own sandbox is off. The harness's own approvals keep working.
- A harness program's wall is set when the harness program starts, and stays the same until the harness program stops.
- A change to what a session's agents reach applies from the session's next turn. Before that turn, Sink restarts the session's harness program.
- While the sandbox is On, a harness program never runs without its wall. When Sink can't set up the wall, Sink doesn't start the harness program, and the session says why.

## Sandbox switch

- Settings → Sandbox has the sandbox switch: **On** or **Off**. The sandbox is On at first launch.
- The sandbox switch applies to every project and every session.
- Turning the sandbox Off asks first. The dialog says that agents then reach everything that the user's macOS account reaches.
- A change to the sandbox switch applies to each session from the session's next turn. Before that turn, Sink restarts the session's harness program.
- While the sandbox is Off, harness programs run with no wall, the same as in the user's own terminal.
- While the sandbox is Off, the Chat and the phone page show that the sandbox is Off.
- While the sandbox is Off, the never-list, added folders and the answers to sandbox approvals do nothing. Sink keeps them, and they work again when the sandbox is On.

## Sandbox approvals

- When the wall blocks work that agents do only after the user allows it, Sink shows a sandbox approval in the session. Sandbox approvals also show while the session's approval mode is **Auto**.
- A sandbox approval shows what the wall blocked: the exact file or folder, and whether the work was a read or a write.
- A sandbox approval for Computer Use, including control of the user's own web browser, names Computer Use instead of a file or folder (see `COMPUTER-USE.md`).
- Sink makes a sandbox approval only from what macOS reports about the block, never from an agent's own words.
- A sandbox approval never pauses the agent. The blocked work has already failed when the sandbox approval shows.
- A sandbox approval offers **Allow this session** and **Deny**.
- A sandbox approval is a waiting approval. Sandbox approvals show and are answered the same way as other approvals, also from the phone page where the sandbox is available (see `CHAT.md`).
- The Approve keyboard shortcut answers **Allow this session** on a sandbox approval.
- **Allow this session** on a sandbox approval opens exactly the blocked file or folder, with the same access, for that session until Sink quits.
- **Allow this session** on a sandbox approval applies from the session's next turn. After the answer, the sandbox approval says so.
- **Allow this session** on a sandbox approval also queues a message for the session. The queued message names what was allowed, and asks the agent to check what already happened before trying again.
- The queued message shows, and can be edited or removed, the same way as any queued message (see `CHAT.md`).
- When the session's turn ends, Sink restarts the session's harness program with the wider wall, then sends the queued message. When no turn is in progress, Sink does this at once.
- Sink never repeats blocked work by itself.
- **Deny** on a sandbox approval queues nothing.
- The same block again in the same session makes no new sandbox approval, whether the first sandbox approval is waiting or answered. The first sandbox approval shows that the block happened again.
- The answers to a session's sandbox approvals and the session's added folders belong to that session only. **Hand off** gives the new session none of them (see `CHAT.md`).

## Sandbox notes

- When the wall blocks something that agents never reach, such as the Keychain, Sink's own data or a port on the never-list, Sink shows a sandbox note in the session.
- A sandbox note says what the wall blocked, and offers no answer.
- A sandbox note isn't a waiting approval.
- When Sink can't tell exactly what the wall blocked, Sink shows a sandbox note that says so. That sandbox note shows the agent's own error message where there is one, and offers **Add folder** (see `HARNESSES.md`).
- The same block again in the same session makes no new sandbox note. The first sandbox note shows that the block happened again.

## Whole-Mac installs

- When the wall blocks an agent's command that installs a program for the whole Mac, such as with Homebrew or `npm -g`, Sink shows a sandbox approval with the exact command and the folder the command runs in.
- A sandbox approval for an install says that the command runs outside the sandbox.
- A sandbox approval for an install offers **Run in Terminal** and **Deny**.
- The keyboard shortcuts never answer a sandbox approval for an install.
- **Run in Terminal** runs exactly that command, outside the wall, in a new shell in the Terminal Panel that starts in the command's folder.
- While the Terminal Module is Off or the Terminal Panel can't be shown, **Run in Terminal** opens the command in the user's terminal app, ready to run (see `TERMINAL.md`).
- When the command ends in the Terminal Panel, Sink queues a message for the session. The queued message says whether the command succeeded, and asks the agent to check before trying again.
- When the command opens in the user's terminal app, Sink queues nothing.
- **Run in Terminal** never widens the wall and never restarts the harness program.
- On the phone page, **Run in Terminal** is grayed out and says that it runs on the Mac. **Deny** works from the phone page (see `PHONE-REMOTE.md`).

## Processes that keep older access

- A process keeps the wall it started with until the process stops.
- After **Remove** on an added folder, after a new never-list entry, and after the sandbox is turned On, Sink lists the running processes that Sink found and that started with the older access.
- Each listed process has **Stop**. The list also has **Stop all**.
- The list says that Sink may not find every such process.
- Sink stops none of the listed processes by itself.

## Swift builds

- While the sandbox is On, agents' Swift builds run with Swift's own sandbox off, without editing the harness's files or the project's files.
- When an agent's Swift build still fails because Swift's own sandbox clashes with the wall, Sink shows a sandbox note that says so in plain words.

## Codex

- While the sandbox is On, Sink starts Codex so that Codex keeps its MCP sign-ins in Codex's own folder, without editing Codex's files.
- A Codex MCP sign-in that Codex saved in the Keychain outside Sink isn't used inside the wall.

## Never-list

- The never-list holds ports that agents never reach. The never-list is empty by default.
- A never-list entry is either a port on the Mac, or a port on every address, such as a 3D printer's port on the home network.
- A never-list entry blocks the port, whichever program listens on the port.
- Settings → Sandbox shows the never-list. **Add port** there asks for the port number, and whether the port is on the Mac or on every address. **Remove** takes an entry off the never-list.
- **Add port** says so when the port belongs to an own server in Settings → Providers, because harnesses then can't reach that server.
- **Never let agents reach this** in Running Processes adds a process's port to the never-list as a port on the Mac (see `RUN.md`).
- A change to the never-list applies to each session from the session's next turn. Before that turn, Sink restarts the session's harness program.

## What the sandbox doesn't cover

Sink never claims that the sandbox protects against these:

- Agents changing or deleting the project's files, including uncommitted work.
- Agents reading the project's own keys, such as an `.env` file in the project.
- Agents sending what they can read over the internet, the home network or the user's VPN.
- Programs that agents reach over the network acting with their own access, such as a local MCP server.
- Processes that started with older access, until they stop.
- Code that the user runs outside the wall, such as with Run, Test, the Terminal Panel or Xcode, including code that agents wrote.
- Anything agents do while the sandbox is Off.
