# Projects and sessions

The Projects Panel lists projects and the sessions (chats) in them.

- **New project, Clone repository, Open folder:** the **+** at the top of the Panel. **Open folder** takes a folder inside the folder of all projects, not that folder itself.
- **New session:** point at a project, press its **+**, then choose one of the installed harnesses.
- **Right-click a project:** copy its path, change its icon, **Import chats**, or **Remove from Sink**. Removing asks first, lists what still runs in the project (Terminals, Run commands, tests) and stops it, leaves the folder where it is, and asks whether to keep Sink's own data about it.
- **Right-click a session:** rename, pin, export as Markdown, export for another Sink, delete. While its harness program runs, there is also **Close** with the harness's name. Some harnesses can't delete a chat. Deleting a chat also deletes its versions from before an edit or a retry. Its forks stay unless you choose to delete them too. Codex keeps its own copy of a deleted chat while a fork needs it.
- **Fork a chat:** the button with the branch under a reply starts a new chat with everything up to there, so you can try another way. Write your message and send it: that makes the new chat. **Cancel** goes back. The first chat stays as it is. In the list, a small branch marks the new one. Both chats work in the same files. For Claude Code, Codex and Pi.
- **Edit a sent message:** the pencil under your message puts it back into the message box. Change it and send it: the chat goes on from there.
- **Retry:** the round arrow under the last reply sends the same message again.
- **Earlier versions:** after an edit or a retry, the arrows under the message lead to the chat as it was. You can go on from there too. If files were changed after that message, Sink asks whether to take the changes back too. They stay unless you say so. What a command changed, Sink can't take back. Edit and Retry work for Claude Code, Codex and Pi, once the agent is done.
- **A lock on a session** means that it can only be read. The Chat says why, for example that its harness isn't signed in.
- **The dot at a harness icon** is green while that session's harness program runs.
- **Order:** drag projects. Sessions are sorted by last use, pinned ones first.
- **The time at a session** counts from its last message or finished reply. While the session works, it counts from the start of that work. On a computer, point at it to see it in words, for example "Finished 25 minutes ago", and when the session was created.
- **Group by harness:** Settings → **Chat**. A harness gets its row in a project with its first session there.
- **Chats started outside Sink,** such as in the Terminal, show up too when the harness keeps them for that folder.
- **Claude Code's memory:** it can keep notes about a project in its own folder, as in the Terminal. To turn that off, ask it to set `autoMemoryEnabled` to `false` in its own settings.

Projects are folders under `/projects` on the server. Copying a big one there: with Git, by dropping the folder on File Explorer, or with rsync.

Bringing chats from your own computer into Sink, or from one Sink to another: [moving-chats.md](moving-chats.md).
