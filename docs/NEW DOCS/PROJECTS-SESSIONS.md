# Sink — Projects and sessions

How projects and sessions work, and how the Project–Sessions Panel shows them. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Projects

- **New Project** asks for a name and a location, creates an empty folder there, and links it as a project. Sink adds nothing to the folder.
- **New Project** refuses a name whose folder already exists in that location, and says so.
- **Open Folder** links an existing folder as a project. Sink changes nothing in the folder.
- The folder that holds all projects can't be opened as a project (owner, 2026-12-27).
- A project made with **New Project** or **Open Folder** becomes the active project.
- Opening a folder that is already a project makes that project the active project.
- A folder inside another project's folder can be its own project.
- **Remove from Sink** forgets the project after asking first. The folder and the harness's sessions stay untouched.
- The Remove dialog asks whether to keep or delete Sink's own data for the project: its session labels, session copies, branch records, agent remotes, the branches that Sink's worktrees were made from, composer drafts, queued messages, and saved Run and Test commands.
- The Remove dialog also offers to delete the worktrees Sink made for the project (see `GIT.md`).
- Kept data of a removed project shows in Settings → Storage, with a button to delete it.
- Adding a removed project's folder again brings back the project's kept data.
- When the active project is removed, no project is active until the user opens one.
- **Remove from Sink** is grayed out while an agent is working in that project, and says why.
- While the project has other running work, such as Terminal shells, Run commands or test runs, the Remove dialog lists that running work. Removing the project stops it.
- While the project has unsaved files, the Remove dialog lists them and offers **Save and Remove**, **Discard and Remove** and **Cancel**.
- A project whose folder is missing says so, and offers **Locate Folder** and **Remove from Sink**.
- A renamed or moved folder stays the same project.
- Each project can have its own icon, set with **Change Icon**.
- A project without its own icon shows the first letter of the project's name.
- Work running in one project keeps running while another project is active.
- Unsaved Code Editor changes stay when another project becomes active, and are there again on return.
- A project's Terminal shells keep running while another project is active, and are there again on return, unless they closed for being idle (see `TERMINAL.md`).

## Sessions

- A new session is started from a project, by choosing one of the installed harnesses. The Chat then shows a Blank Chat in that project, with the chosen harness.
- A session exists only once its first message is sent in the Blank Chat. Only then does the session get its row in the Project–Sessions Panel and its session copy, and only then does Sink start the session's harness program and the harness get the session (see `HARNESSES.md`).
- Opening a session or a project replaces the Blank Chat. The chosen harness isn't kept. The Blank Chat's text and attachments stay with the project (see `CHAT.md`).
- The New Session keyboard shortcut shows a Blank Chat in the active project, with the default harness. The default harness is set in Settings → Harnesses.
- While there is no default harness, or the default harness isn't connected, the New Session command is grayed out in the menu and says why.
- While no project is active, the New Session command is grayed out in the menu and says why.
- A session's name comes from the harness when the harness gives one. Otherwise it's the start of the session's first message.
- Several sessions can run at the same time, in the same project or in different projects.
- Session actions: **Rename** and **Pin**, which change only the session label, **Export as Markdown**, **Export for another Sink**, plus every session action the harness offers.
- **Export as Markdown** saves the session's conversation from its session copy as a Markdown file, in a place the user chooses.
- **Export for another Sink** (owner, 2026-12-30) saves a chat as one file, in a place the user chooses: the harness's own files of the chat, unchanged, with the chat's name and its harness. **Import chats** in another Sink takes this file and goes on with the chat there, with the same harness. The chat here stays as it is.
- Before it saves, Sink says that the file holds the whole chat, which can include passwords. While the agent works in the chat, it can't be exported.
- A harness that offers no way to take in a chat has no **Export for another Sink**.
- Apart from **Rename**, **Pin**, **Export as Markdown**, **Export for another Sink**, **Close harness**, **Add folder**, **Added folders** (see `HARNESSES.md`), **Undo turn** and **Hand off** (see `CHAT.md`), Sink offers no session action the harness doesn't have.
- Sessions started outside Sink, for example in a terminal, show in the tree when the harness keeps them for that project's folder or for one of the project's worktrees. They can be opened and continued in Sink.
- **Import chats** (owner, 2026-12-30) brings chosen chats of a harness from the user's own computer into a project, where they are continued like any other session. Only the chats the user ticks are sent to Sink.
- An imported chat is added to the harness's own chats as new files, unchanged. A chat that the project already has is never written over; the user is told that it is there.
- Sink makes the session copy of an imported chat at once. The chats keep their order: the one used last stands first.
- A file that isn't a whole chat of that harness is refused, with the reason. The other chosen chats are still imported.
- Harnesses that offer no way to take in a chat have no **Import chats** (dsh and added harnesses today).
- A session with a turn in progress outside Sink opens read-only until that turn ends.
- Sink keeps a session copy of every session.
- A session whose harness is no longer installed stays in the tree as a read-only session. The Chat shows its session copy and says that the harness isn't installed.
- A session whose harness is installed but not connected is a read-only session. The Chat shows its session copy and says why the harness isn't connected. The session can be continued once the harness is connected again; it opens by itself then.
- While the agents' box starts, nothing is known of the harnesses. No session becomes read-only because of that.
- Deleting a session in Sink also deletes its session copy and its session label.
- When the harness reports for sure that a session was deleted, Sink deletes the session's copy and label too.
- When a session is missing from the harness for any other reason, such as an unreadable harness store or a failed refresh, Sink keeps the session copy and session label, and shows the session as a read-only session.
- A failed or partial refresh never removes content from a session copy.
- Deleting a session from Sink asks first. When its agent asked other agents, the question also offers to delete those helper chats, Off at first (owner, 2026-12-23). Off, they stay as normal chats. A helper chat whose harness can't delete sessions always stays. When a helper chat can't be deleted at that moment, the session stays too, and Sink says why.
- Deleting a session deletes all its versions from before an edit or a retry with it, and the question says so (owner, 2027-01-01). Its forks are chats of their own: the question offers to delete them too, Off at first. When a harness still needs the session for a fork that stays (Codex today), the session leaves Sink at once, and the harness's own copy goes when the fork is deleted.

## Project–Sessions Panel

- The Panel shows a tree: projects, and the sessions inside them.
- **Group by harness** is a setting, Off by default. When it's On, the tree is projects, then harnesses, then sessions.
- With Group by harness On, a harness row appears with its first session in that project and disappears when it has none. The **+** on a harness row starts a new session with that harness.
- Every row with rows inside it can be opened and closed.
- The **+** at the top of the Panel offers **New Project**, **Clone repository** (see `GIT.md`) and **Open Folder**.
- The **+** on a project lists the installed harnesses. Choosing one starts a new session in that project. While no harness is installed, the list says so.
- In every list of harnesses, a harness that isn't connected is grayed out and says why.
- Clicking a session opens it.
- Clicking a project's name opens its most recent session. A project with no sessions shows a Blank Chat.
- Right-click on a project: **Reveal in Finder**, **Copy Path**, **Change Icon**, **Remove from Sink**.
- Right-click on a session: **Rename**, **Pin**, **Export as Markdown**, **Export for another Sink**, **Hand off**, **Close harness** while the session's harness program runs, **Add folder**, **Added folders**, and the harness's session actions.
- Projects are in the user's own order, set by dragging. A new project goes to the top.
- Sessions are ordered pinned first, then by latest activity.
- **Helper chats** (chats an agent opened to ask another agent) stand under the session whose agent asked, behind one row that is closed at first (owner, 2026-12-23). The row says how many there are and how many are working, and closed it shows their session signs. With Group by harness On they stand there too, whatever harness they are of. The same on the phone. Without the session that asked, a helper chat stands in the list like any other.
- **Earlier versions** of a chat, from before an edit or a retry, don't stand in the list. The arrows under the edited message lead to them. Their helper chats stand behind the chat's own row.
- Each project row shows the project's icon and name.
- Each session row shows the session's name and the time since its last activity: the last message or finished reply, or the start of the turn while it works. Closing its harness program is no activity. Pointing at the time says in words what it means, and when the session was created (owner, 2026-12-31). With Group by harness Off, it also shows its harness's icon.
- Each harness icon has a harness dot next to it (owner, 2026-12-24). It is green while the session's harness program runs, and hollow while it doesn't. A harness that isn't connected has a dimmed icon, and hovering over the dot says why.
- With Group by harness On, each session row has its own harness dot, and the harness row's dot is green while one of its sessions' harness programs runs.
- A helper chat has the name the asking agent gave it, otherwise a title like any chat; the user can rename it (owner, 2026-12-31).
- A pinned session's row shows a pin.
- A forked session's row shows a small branch in front of its name. Pointing at it says "Forked from" and the first session's name (owner, 2027-01-01).
- A read-only session's row shows the session's name dimmed, with a lock.
- The row of a project whose folder is missing shows the project's name dimmed, with a warning sign.

## Session signs

- Each session row shows every session sign that applies to the session, side by side.
- The **approval sign** shows while the session has a waiting approval. The approval sign stays until every waiting approval of the session is answered, canceled or expired.
- The **working sign** shows while the session is working in Sink, also while its reply has ended and only its subagents still work. It doesn't show while the session waits for an answer: the approval sign says that alone (owner, 2026-12-27).
- The **working outside Sink sign** shows while the session has a turn in progress outside Sink, when Sink can tell.
- The **failed sign** shows after the session's turn ends as a failed turn. The failed sign stays until the session is in view, or until the session's next turn starts.
- The **new messages sign** shows when the session gets new messages while the session isn't in view. The new messages sign stays until the session is in view or the messages are read on the phone (see `PHONE-REMOTE.md`).
- While a session shows the failed sign, the session doesn't show the new messages sign.
- The working sign and the working outside Sink sign spin while on screen. Both stand still while the macOS setting **Reduce motion** is on.
- Every other session sign stands still.
- A closed row shows every session sign that any row inside it shows, each sign once.
- Clicking a session row with the approval sign opens the session, shows the place where approvals show if that place is hidden, and brings the oldest waiting approval into view (see `LAYOUT.md`).
- The tree updates by itself when sessions change outside Sink, without polling.
- With no projects, the Panel shows only its **+**, and the Chat is empty.
- Sink remembers which rows are open, the project order and the active session. At launch, Sink opens the last active session.
