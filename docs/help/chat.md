# The Chat

- **Pick the model and how much it thinks:** the button at the right of the message box. What it offers depends on the harness and the model.
- **Attach files:** drag, paste, or the **+** in the message box. Type `@` for a file of the project, and `/` for the harness's own commands.
- **Paste a long text:** above 25 lines or 2,000 characters it becomes a card in the message box. The agent always gets all of it. Once sent, its words show in your message; a very long one shows its start and **Show more**.
- **Copy your own message:** the button under it copies exactly what you sent; under a reply, the reply.
- **Reply to a message:** the arrow under it quotes it in the message box, a long one by its start. To quote only a part, mark the words and press the **Reply** that appears.
- **See an attached picture large:** click it, in the message box or in a sent message. Esc, the **x** or a click beside it closes it.
- **Stop:** the button in the message box while the agent works and the box is empty.
- **Write while it works:** the message waits in a list above the box and goes when the turn ends. **Steer** sends it at once, into the running turn. Click a waiting message to edit it.
- **Approvals:** the hand in the message box chooses between asking you first and going on alone. What each mode allows is up to the harness. A request shows above the message box and waits. What you filled in stays while you look at another chat. Keyboard shortcuts answer only a request you can see. The buttons are the harness's own. In Claude Code, **Always allow** remembers what the card lists. In Pi, **Allow for this session** covers exactly this command, and **Allow commands starting with "…"** all such commands, for this chat.
- **What the agent did** is folded into one line, such as "Read 4 files, ran 2 commands". Click to open it. How much shows is in Settings → **Chat**. **Thinking open** set to **Never** keeps all thinking closed.
- **Undo turn,** in a reply's list of changed files, takes back the agent's own file edits, not what its commands changed.
- **How full the context is:** the ring in the message box. Click it for the numbers. When nearly full, the harness replaces older messages with a summary (compacting). `/compact` does it now, in Claude Code and Pi.
- **Usage:** the Usage Panel shows how much of a plan is left, where the service says so. Sink never estimates.
- **Notifications** when an agent finishes, fails or needs an answer: Settings → **Notifications**. They are off at first.
- **Text size, what Enter does, wrapping code:** Settings → **Chat**.
- **Search in a chat:** Ctrl+F (Mac: ⌘F). In the Code Editor: the open file.

**Answer from a helper** and **Task from an agent** above a message mean that you didn't write it.

## What runs without asking

With the choice each harness starts with:

- **Claude Code** (Default): reads files and runs commands that only look, such as `ls` and `git status`. It asks before most edits and other commands.
- **Codex** (On request): changes files and runs commands by itself, and asks only when it needs more than it may do.
- **Pi:** its own rules file decides. The one Sink makes asks before every command you haven't allowed yet.
- **dsh** and agents you add yourself: their own settings decide.
