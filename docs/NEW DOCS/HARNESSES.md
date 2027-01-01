# Sink — Harnesses

How Sink finds, connects to and uses coding-agent harnesses. Sessions are described in `PROJECTS-SESSIONS.md`. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Supported harnesses

- Sink supports Pi, Codex and Claude Code.

## Harness color

- Each harness has a harness color. The user picks the harness color in Settings → Harnesses.
- Clicking a harness's color in Settings → Harnesses opens the macOS color panel.
- Each harness starts with its default harness color (see `DESIGN.md`).
- **Restore defaults** in Settings → Harnesses brings back the default harness colors.
- A harness with no card keeps its harness color, so its sessions still show it.

## Finding harnesses

- Sink finds installed harnesses by itself. There is no setup.
- Sink finds every harness that the user's own shell finds, wherever it was installed.
- Sink looks for harnesses at launch and when **Refresh** is clicked in Settings → Harnesses. Sink never looks on a timer.
- With no harness found, the Blank Chat says so (owner, 2026-12-27: without naming the harnesses Sink supports).
- With no harness installed, **Default harness** in Settings → Harnesses shows **None**, is grayed out and says that no harness is installed.
- **Harness idle time** is grayed out while no harness is installed.
- Settings → Harnesses shows a card for each harness that Sink found.
- Clicking an installed harness's card opens or closes it.
- A closed card shows whether the harness is connected, and when there is one, an available update, the number of the harness's running harness programs and the number of its warnings.
- An open harness card shows everything a closed card shows, and also the harness's actions, its version, whether Sink installed it, the whole reason while it isn't connected, its warnings and its running harness programs.
- Settings → Harnesses lists the default harness first, then the other installed harnesses in alphabetical order.
- Settings → Harnesses lists the harnesses that Sink offers to install after the installed harnesses, in their own group, **Available to install**, in alphabetical order.
- Settings → Harnesses shows a card with **Install** for each supported open-source harness that isn't installed.
- A supported harness that Sink didn't find and doesn't offer to install shows nowhere in Settings → Harnesses, the capability table included.
- A harness that isn't installed shows only in Settings → Harnesses (owner, 2026-12-27). Nothing else names it: not the **+** on a project, the tree, Settings → Models (its default model, Claude Code's model roles), the Usage Panel or Phone Settings. Its chats stay in the tree and can be read. What was set for it is kept, and shows again once it is installed.
- Sink installs a harness only through **Install**.
- With no harness installed, projects, Settings and everything else that doesn't need a harness still work.
- At first launch, and after **Restore defaults** in Settings → Harnesses, the default harness is the first connected harness in the order Pi, Codex, Claude Code. With no connected harness, the default harness is the first installed harness in that order.
- While no harness is installed, there is no default harness. The first harness that Sink then finds becomes the default harness.
- While the default harness can't work and another one can, a Blank Chat starts with the first connected one, and with the default one again once that works. The setting stays as it is. A harness picked by hand for the Blank Chat stays (owner, 2026-12-27).
- The default harness setting in Settings → Harnesses lists every installed harness.

## Install

- Settings → Harnesses offers **Install** for each supported open-source harness that isn't installed, such as Pi and Codex.
- When a harness's version is newer than the newest one Sink was tested with, its card in Settings → Harnesses says so quietly in its details, such as "Tested up to 1.11.0". It is not a warning: newer versions are meant to be used (owner, 2026-12-23).
- **Install** installs the harness, and everything the harness needs to run, into Sink's own folder.
- **Install** changes nothing else on the Mac, such as the user's shell settings.
- A harness that Sink installed is used by Sink and by shells in the Terminal Panel. Other apps don't see it.
- When Sink finds both Sink's copy of a harness and the user's own copy, the two copies are two harnesses, each with its own card.
- While both copies are found, the user's own copy is marked **External** in Settings → Harnesses, and pickers name it with "(External)" after the harness's name, such as "Pi (External)".
- Sink's copy and the user's own copy of a harness each have their own column in the capability table.
- A harness that Sink installed shows in Settings → Storage. **Delete** there removes the harness completely. The harness's sessions stay as read-only sessions, with their session copies.
- **Delete** on a harness that Sink installed is grayed out while one of the harness's sessions is working.
- **Uninstall** on an open harness card does the same as **Delete** in Settings → Storage: it asks first, and is grayed out while one of the harness's sessions is working.
- **Uninstall** shows only on the card of a harness that Sink installed. A grayed **Uninstall** says why on the harness's card.

## Updating harnesses

- When a newer version of a harness is available, the harness's card says so, and the open card shows **Update**, named with the new version.
- Sink looks for newer versions only when Settings → Harnesses opens and when **Refresh** is clicked. Sink never looks on a timer.
- Sink never updates a harness by itself.
- **Update** updates the harness the same way the harness was installed: by Sink, Homebrew, npm or the harness's own updater.
- When Sink can't tell how a harness was installed, **Update** is grayed out and says why on the harness's card.
- **Update** asks first while one of the harness's sessions is working.
- After an update, each of the harness's sessions continues with the new version from the session's next turn. Before that turn, Sink restarts the session's harness program.
- Sink runs **Install**, **Update** and **Uninstall** itself, never through an agent.

## Connection

- A harness that isn't connected says why, with the harness's own message where there is one. Reasons include: not logged in, an unsupported version, or a broken install.
- Settings → Harnesses shows the whole reason why a harness isn't connected.
- Sink checks each harness's connection at launch and when **Refresh** is clicked. Sink also checks it when a login that **Log in** started finishes, where Sink can tell.
- A harness that needs a login shows a **Log in** button.
- **Log in** starts the harness's own login. When the harness offers no login through its connection, **Log in** opens the harness's login command, ready to run: in a new shell in the Terminal Panel while the Terminal Module is On and the Terminal Panel can be shown, otherwise in the user's terminal app (see `TERMINAL.md`).
- The login command starts in the user's home folder, outside every project.
- A login command for a harness that Sink installed names the harness's full path, so it runs even where the harness isn't on the shell's path.
- Sink uses a harness with its harness sign-in, where the harness has one and the user chose it, or with the providers in Settings → Providers (see `PROVIDERS.md`).
- Apart from provider keys (see `PROVIDERS.md`) and the GitHub login (see `GIT.md`), Sink never asks for, shows or stores passwords, tokens or keys.
- After an interruption or failure, Sink reconnects to the harness where the harness allows it.
- Reconnecting never sends a message twice and never loses typed text.

## Harness sign-in

Built (see `docs/history/2026-12.md`, "Going public", step 9).

- Claude Code and Codex can each use their own harness sign-in, such as a Claude or ChatGPT subscription. Each harness's card in Settings → Harnesses has **Use own sign-in**, with **Log in** (see "Connection").
- Sink never sees the password of a harness sign-in. The harness keeps its own login.
- A harness sign-in works when Sink runs on a server with no browser of its own: Sink uses the harness's own way of signing in from another device, such as a code to paste or a device code. Cancelling, an expired sign-in and **Log out** each say so on the harness's card.
- The models of a harness sign-in show in the model picker as their own group, named after the harness (see `PROVIDERS.md`).
- A harness sign-in counts as one provider for how many providers a session can use (see `PROVIDERS.md`).
- A new chat for which no model was chosen starts on the default model saved in Settings → Models. Without one, it starts on the harness's own sign-in while that is in use, otherwise on the first model of an own server that works, and otherwise on the model of the harness's newest chat. Sink never takes the first model of a cloud provider's list, where a message can cost money: **Choose a model** shows, and **Send** opens the list first (a provider's only model is taken). A helper chat follows the same rule: without a model, the asking agent has to name one (owner, 2026-12-27).
- Logging in turns **Use own sign-in** On. Turning it Off keeps the login and hides its models.
- Codex signs in with a device code: Sink shows a link and a code; the user opens the link on any device, signs in to ChatGPT and types the code there. ChatGPT needs "Device code authorization" turned on in its Settings → Security, and the card says so.
- Claude Code signs in with a code to paste: Sink shows the link Claude Code gives; the user opens it on any device, signs in to Claude, and pastes the code that page shows into the card.
- Every agent on one Sink runs as the same user, so any agent can read every harness sign-in on that Sink. Settings → Harnesses says so next to **Log in**.

## Harness accounts

Not built yet (see `SINK-STATUS.md`, "After public").

- A harness can have more than one harness account. Claude Code starts with three: **Claude account 1**, **Claude account 2** and **Local models** (Claude Code using an own server, see `PROVIDERS.md`).
- Each harness account has its own name, its own login and its own usage. For Claude Code, each account is its own Claude Code settings folder with its own login; Local models needs no login.
- Settings → Harnesses shows the harness's accounts on its card, each with **Log in**, whether it's connected, and **Rename**. One account is the default account.
- The user picks the account when starting a session: the Blank Chat's harness picker lists each account of the harness. Without a choice, the session uses the default account.
- A session shows its account next to its harness, in the Chat and in the session's row.
- The Usage Panel shows each account as its own row, with what that account last reported (see `CHAT.md`). Local models has no plan limit, so it shows only tokens.
- **Switch account:** moves a session to another account of the same harness, between turns. The session stays the same session, with the same history, and goes on under the other account.
- When the session's account reaches 80% of a limit, the Chat offers **Switch account**. Sink never switches by itself. Both wait for what the providers' support says (`SINK-STATUS.md`, "After public").
- Switching has limits, and Sink says them before switching:
  - The first message after a switch costs more, because the other account reads the whole conversation again.
  - Switching to Local models: a local model may have less room than the conversation needs. Sink offers to compact first when the conversation doesn't fit.
  - A turn that's running can't switch. Waiting approvals stay with the session.
- Logins and keys stay on the server. Sink never shows them.

## Providers

- Settings → Providers lists the providers that harnesses use (see `PROVIDERS.md`).

## Harness programs

- Sink starts a harness program only when one of the harness's sessions needs it: to send a message, or for an action that only the running harness can do.
- Two sessions share one harness program only when both work in the same session folder and the user has allowed both sessions the same work from "What agents reach". Every other session gets its own harness program.
- Wherever Sink lists running harness programs outside Settings → Harnesses, each shows its harness's name, its sessions' project, and the worktree's name when its sessions work in a worktree.
- In Settings → Harnesses, each running harness program shows on its harness's open card, with its sessions' project and the worktree's name when its sessions work in a worktree.
- Sink starts no harness program at launch.
- Opening a session shows the session's transcript without starting the harness program.
- The Project–Sessions tree, the Usage Panel and Settings → Harnesses never start a harness program.
- The model picker, the effort picker and the command list never start a harness program, with one exception: Claude Code starts for a moment, without a message, to say the effort levels of a model it hasn't reported yet, and is closed again (owner, 2026-12-22; see `CHAT.md`).
- Checking whether a harness is connected never keeps a harness program running.
- Working in one harness's sessions never starts another harness's program.
- Sink closes a harness program when none of its sessions has been working for the harness idle time.
- The harness idle time is a setting in Settings → Harnesses. The default is 10 minutes. **Never** keeps harness programs running until Sink quits.
- Sink never closes a harness program while one of its sessions is working.
- **Close harness** closes a running harness program by hand. **Close harness** is in a session's right-click menu, on each running harness program in Settings → Harnesses, and in the menu bar icon's menu (see `LAYOUT.md`).
- **Close harness** in a session's menu closes that session's own harness program, never another session's. When other sessions share it, the entry says how many.
- **Close harness** is grayed out while one of the harness program's sessions is working, and says why.
- After closing, Sink says that the harness is closed. Every screen shows at once when a harness program starts or ends, also in the middle of a reply (owner, 2026-12-24).
- Deleting a session or removing a project from Sink closes the harness programs that ran only for it.
- Closing a harness program loses nothing. The harness keeps the session, and Sink continues it when it's needed again.
- Claude Code deletes its own saved conversations after 30 days, unless `cleanupPeriodDays` in its own settings file says otherwise. Sink has no setting for it. The session can still be read in Sink; a new message says in plain words that Claude Code no longer has the conversation (owner, 2026-12-24).
- A harness program gets none of the macOS permissions that the user gave Sink, such as Full Disk Access or Accessibility.

## Agent processes

- Closing or restarting a harness program, also for being idle, never stops the processes that the harness program's agents started.
- When Sink quits, Sink stops every process that Sink started and that Sink can find. Quitting asks first (see `LAYOUT.md`).
- At launch, when Sink finds processes that Sink started before and that still run, such as after a crash, Sink lists them and asks, with **Stop** and **Keep**. Sink stops nothing at launch without an answer.
- A kept process shows in Running Processes, with **Stop** (see `RUN.md`).
- Quitting lists the processes that Sink found among the running work that will stop.
- A process can break away from its harness program, for example a dev server that runs in the background. Sink may not find such a process.
- A process that Sink finds but can't stop shows in Running Processes, with **Stop** (see `RUN.md`).
- Sink never says that every agent process stopped.

## Sink's Pi extension

- Each time Sink starts Pi, Sink loads Sink's Pi extension for that run.
- Sink never installs Sink's Pi extension into Pi. Pi run outside Sink never loads Sink's Pi extension.
- While a Pi session's approval mode is **Ask**, Sink's Pi extension asks before every command that an agent runs, apart from read-only commands. While the approval mode is **Auto**, Sink's Pi extension asks nothing.
- Sink's Pi extension counts a command as a read-only command only when Sink's Pi extension is sure that the command changes nothing. A command that writes to a file, such as with `>`, is never a read-only command.
- A command made of several commands, such as with `|` or `&&`, runs without asking only when every part is a read-only command or is allowed for this session.
- Approvals from Sink's Pi extension show and are answered the same way as other approvals, with **Approve**, **Deny** and **Allow this session** (see `CHAT.md`).
- **Allow this session** lets commands that run the same program with the same subcommand, such as `npm install` or `git commit`, run without asking in that session, in the same folder, until Sink quits.
- For a program with no subcommand, such as `rm` or `python`, **Allow this session** covers only a command with exactly the same text.
- An approval from Sink's Pi extension shows which commands **Allow this session** covers.
- When Sink can tell that Pi also loads another extension that asks before commands, Settings → Harnesses says that Pi may ask twice.

## What agents reach

- The sandbox holds agents to this section while the sandbox is On (see `SANDBOX.md`).
- In this section, the project is the session folder, together with the Git data that the session's repository keeps outside the session folder, such as a worktree's data in the main repository.
- Work that agents do only after the user allows it asks the user also while the session's approval mode is **Auto**.
- Agents use the internet, including the home network and the user's VPN. On a server, with Sink in two boxes, the home network and the VPN only as far as Settings → Network allows (`SETTINGS.md`).
- Agents install packages inside the project, such as with npm or pip.
- Agents use MCP servers that need the user's logins or keys, such as Penpot, Figma or GitHub.
- Agents build Swift apps with commands, such as `swift build`.
- Agents read the project's own keys, such as an `.env` file in the project.
- Agents read the attachments of the user's messages, wherever the attached files came from (see `CHAT.md`).
- Agents use test browsers, such as Playwright checking a web app that an agent built (see `COMPUTER-USE.md`).
- Agents reach the programs that listen on the Mac, such as dev servers, local model servers and local MCP servers like Penpot's.
- Agents push and pull GitHub repositories through Sink, only with the GitHub login (see `GIT.md`).
- Agents install programs for the whole Mac, such as with Homebrew or `npm -g`, only through the user. The user runs the agent's install command in the Terminal Panel (see `SANDBOX.md`).
- Agents read or write folders outside the project only after the user allows it, or after the user adds the folder to the session (see "Added folders").
- Agents change the project's Git hooks and Git settings, such as `.git/hooks` and `.git/config`, only after the user allows it.
- Agents change the files inside the project that editors and shells run by themselves, such as `.vscode` or `.envrc`, only after the user allows it.
- Agents use Computer Use, including control of the user's own web browser, only after the user allows it (see `COMPUTER-USE.md`).
- Agents never install add-ons, MCP servers or plugins into a harness. The user installs them.
- Agents never change the harness settings kept inside the project, such as `.pi`, `.codex`, `.claude` or `.mcp.json`.
- Agents never reach Sink's own data, the user's Keychain or the Sink login.
- Agents never reach a port on the never-list (see `SANDBOX.md`).
- Agents never sign apps with the user's signing certificates, and never notarize apps.
- Agents' builds still sign what they build ad-hoc, without a certificate, such as `swift build` does by itself.
- Agents never use deploy or publish logins kept outside the project, such as npm's login or a hosting service's login.
- Agents never use Docker.
- Agents never run the iOS Simulator or install apps on a device.
- Work that agents never do, the user does in the Terminal Panel (see `TERMINAL.md`).

## Added folders

- **Add folder** gives one session an extra folder outside the project, chosen with the macOS folder picker.
- **Add folder** asks whether agents may only read the folder, or read and write it.
- **Add folder** is in a session's right-click menu and in the Session menu.
- **Add folder** is grayed out on a read-only session.
- An added folder applies to the session from the session's next turn. Before that turn, Sink restarts the session's harness program.
- An added folder stays added until Sink quits.
- **Added folders** in a session's right-click menu lists the session's added folders, each with **Remove**. **Remove** applies from the session's next turn.
- A running process that started while a folder was added keeps the folder after **Remove** until the process stops (see `SANDBOX.md`).
- An added folder never opens what agents never reach, such as Sink's own data or the user's Keychain, also when the added folder holds them.
- Inside an added folder, agents change Git hooks, Git settings and the files that editors and shells run by themselves only after the user allows it, the same as inside the project.
- Inside an added folder, agents never change harness settings, the same as inside the project.

## Capabilities

- Sink knows which capabilities each harness has.
- A capability looks and works the same, whichever harness provides it.
- A capability only one harness has can get its own control.
- A capability the harness doesn't have, or that Sink can't confirm, has no control.
- A capability the harness has but that can't be used right now is grayed out with the reason.
- When a harness refuses or fails an action, Sink shows the failure with the harness's own message.
- Settings → Harnesses has one capability table, with a column for each harness that has a card. Each capability shows as Available, Unavailable or Unknown.
- The capability table is hidden until the user opens it with **Compare capabilities**, under the list of harnesses.
- Sink never blocks or changes what a harness does, except in three ways: telling the harness which providers to use (see `PROVIDERS.md`), Sink's Pi extension (see "Sink's Pi extension"), and the sandbox (see `SANDBOX.md`).
- The harness's own settings, plugins and hooks keep working, including those Sink has no control for, apart from the harness's own sandbox inside the wall (see `SANDBOX.md`).

## Agents

- Sink has no agents of its own. Sink shows the agents and subagents the harness reports, and never invents any.
- Sink never coordinates agents by itself.
- Sink never moves a session to another harness by itself.

## Agents asking agents

- An agent can ask another signed-in agent for help: it sees which agents and models there are, gives one a task, and gets its answer. Claude Code, Codex, Pi and added agents can ask and be asked, also one on the same harness with another model. dsh, which has its own page, can't yet (`docs/WORK/ASK-ANY-AGENT-PLAN.md`).
- The other agent works in a chat of its own (a helper chat) in the same project, on its own login or provider. The user can watch it, answer its approvals and stop it.
- In a chat that asks before it acts, the user is asked before another agent is brought in. In a chat that never asks and has full access, it happens at once. In Pi with Follow Pi's rules, Pi's rules file decides. A chat that never asks and is kept in a sandbox can't do it.
- The agent that asks can give a new helper a name, which the chat list shows (owner, 2026-12-31). It goes on with an earlier helper by that name, by the name the user gave the chat, or by its id. Two helpers of one chat can't have the same name: the second isn't started, and the agent is told how to go on with the first. The agent is also told when a helper is new and which earlier ones it has.
- A helper can't ask further helpers. Stop on the asking chat stops its helpers, with their subagents, also one that was still starting. When the asking chat is deleted, a helper chat that stays is a normal chat and may ask.
- Sink tells a helper that it is one (owner, 2026-12-31): its final answer is all the asking agent gets, so limitations and open problems belong in it; and when it can go on without the answer to a question, it goes on and puts the question at the end. The task itself stays as the agent wrote it.
- A helper counts as working until it is really done, also while it waits for its own subagents.
- When the agent that asked has stopped working before its helper is done, Sink wakes it once with the helper's answer, also when the helper failed or was cut off by a restart (owner, 2026-12-24). The user's own waiting messages go first, and a usage limit holds it like the queue. After Stop on the asking chat it stays asleep, and a helper the user stopped wakes nobody. A helper that goes on by itself after it was done, for example when a command it left running has ended, is told again when it ends or asks. A chat whose last reply failed or was stopped isn't woken; it gets the answer after its next reply.
- When a helper's model asks a question while it works, the agent that asked sees it and can answer; the user sees it too, and the first answer counts (owner, 2026-12-24). If the agent has stopped working, Sink wakes it once with the question. Approvals, such as running a command, are only ever the user's to answer. Works for Claude Code as the helper; what other harnesses ask waits for the user.
- The step that asked has **Open chat** beside it, which opens the helper chat (`CHAT.md`).
- Settings → Harnesses: each harness's card says whether it can ask other agents and whether others can ask it (both On at first), which model it uses when asked and none is named, and which permission mode it starts in when asked (both at first the same as a new chat; the permission mode can also be **Same as the main chat**). Turning asking off counts at once, turning it on from a chat's next message.
- Only the user sets a helper's permission mode; the agent that asks can't choose or change it (owner, 2026-12-27). A mode that can't be had any more isn't replaced by another: the helper doesn't start, and the agent is told why. Claude Code's Auto gives way to Default on a model without it, as in any chat. A helper that is asked again keeps its chat's own mode.
- With **Same as the main chat**, a helper gets the permissions the chat that asks has at that moment (asked for on 2026-12-30). On the same harness these are the same modes. On another harness it gets the mode that comes closest and allows no more, or one that asks the user first; only a main chat that may do everything without asking has a helper that may too. When there is no such mode, the helper doesn't start, and the agent is told why. A helper that is asked again gets the main chat's permissions of that moment, unless the user chose others in the helper chat. An added harness doesn't say what its modes allow: asked by another harness, it starts as a new chat does.
- **Allow everything**, chosen for Pi while it works, counts at once: Pi asks nothing more in that reply. What Pi's rules deny stays denied until the next message.
- How many helpers may work at the same time is set there too: 4 for one chat and 8 in one project at first.

## Usage info

- Sink shows the usage info a harness reports: tokens, context fullness, requests, cost, working time, plan limit used and its reset time.
- Sink shows only what the harness reports, or what a provider's own service reports of its plan (see `CHAT.md` "Usage"), and never estimates usage.

## Interruptions

- Quitting Sink stops every turn in progress, after asking first. Closing the window keeps turns going.
- If Sink crashes while a session is working, the session shows at the next launch that its turn was interrupted, together with the harness's current state of the session.

## Harness data

- The harness owns its sessions and their data.
- Removing Sink's own data never changes harness data.
- A session copy holds only what Sink could read. Sink never claims to have recovered what it couldn't read.
