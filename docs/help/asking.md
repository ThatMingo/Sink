# What an agent can ask to change in Sink

Tell the agent what you want, such as "make the chat text bigger" or "apply this theme". Sink then shows the old and the new value, with **Allow** and **Deny**. It asks every time, in every permission mode. After **Allow**, a notification has **Undo**.

**For agents:** run `sink-settings` in your shell. Alone, it lists the names, what each can be and what it is now.

| Command | What it asks for |
|---|---|
| `sink-settings chat-text-size 16` | Text size in the Chat. Also `code-editor-text-size`, `terminal-text-size`, `run-text-size`, `test-text-size` |
| `sink-settings appearance dark` | `system`, `light` or `dark` |
| `sink-settings corners soft` | `rounded`, `soft` or `square` |
| `sink-settings dark-theme Harbor` | A theme that is loaded already, or `Default`. Also `light-theme` |
| `sink-settings load-theme harbor.json` | Loads a theme file and uses it. A file in the project, or one the user attached to this chat, by its name |

- The command waits up to 90 seconds for the answer. If it says that the user hasn't answered yet, run the same command again later.
- After **Deny**, don't ask again. Say where the user can change it.
- **Everything else** only the user changes: say where to click.
- A phone has its own text size and its own light or dark, in Settings on the phone.
- Sink without Docker doesn't have this command. dsh doesn't hear about it by itself: name the command in your message.
