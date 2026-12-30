# Projects and sessions

The Projects Panel lists projects and the sessions (chats) in them.

- **New project, Clone repository, Open folder:** the **+** at the top of the Panel. **Open folder** takes a folder inside the folder of all projects, not that folder itself.
- **New session:** point at a project, press its **+**, then choose one of the installed harnesses.
- **Right-click a project:** copy its path, change its icon, **Import chats**, or **Remove from Sink**. Removing asks first, leaves the folder where it is, and asks whether to keep Sink's own data about it.
- **Right-click a session:** rename, pin, export as Markdown, delete. While its harness program runs, there is also **Close** with the harness's name. Some harnesses can't delete a chat.
- **A lock on a session** means that it can only be read. The Chat says why, for example that its harness isn't signed in.
- **The dot at a harness icon** is green while that session's harness program runs.
- **Order:** drag projects. Sessions are sorted by last use, pinned ones first.
- **Group by harness:** Settings → **Chat**. A harness gets its row in a project with its first session there.
- **Chats started outside Sink,** such as in the Terminal, show up too when the harness keeps them for that folder.
- **Claude Code's memory:** it can keep notes about a project in its own folder, as in the Terminal. To turn that off, ask it to set `autoMemoryEnabled` to `false` in its own settings.

Projects are folders under `/projects` on the server. Copying a big one there: with Git, by dropping the folder on File Explorer, or with rsync.

## Import chats

This brings Claude Code, Codex and Pi chats from your own computer into a project, and you go on with them there. It takes chats from the Terminal, and from the desktop apps of Claude (the Code tab) and Codex when they ran on that computer.

1. Put the project's files into Sink first. A chat holds the conversation, not the files.
2. Right-click the project, press **Import chats…**, choose the harness, then **Choose folder…**. The window says which folder it is and how to reach it, because computers hide it.
3. Your browser may ask whether to upload the whole folder. Say yes: Sink only makes a list, in your browser.
4. Tick the chats and press **Import**. Only those are sent to Sink.

- **Private things in a chat:** a chat can hold passwords and whole files that the agent saw. They come along.
- **A chat that is there already** stays as it is.
- **"The file changed"** or **"ends in the middle of a line":** the chat is still in use. Close it on your computer, then choose the folder again.
- **A model of its own:** a chat goes on with the model you choose in Sink, not with the one it had.
- **What doesn't come along:** **Undo turn** for the old messages, permissions, sign-ins, skills and the harness's memory. Old messages still name the folders of your computer.
- **After 30 days** Claude Code deletes chats that nobody used, unless its settings say otherwise. You can still read Sink's copy.
- It works on a computer, not on the phone.
