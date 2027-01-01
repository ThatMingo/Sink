# Harnesses

A harness is an agent program. Sink runs Claude Code, Codex, Pi and dsh, and others that speak ACP. Everything is in Settings → **Harnesses**.

- **Install, update, remove:** each harness has a card with **Install**, **Update to …** when there is a newer version, and **Uninstall**. **Check for updates** is at the top. None updates by itself, also not in the Terminal.
- **Claude Code says "Not ready":** Sink also needs a small part from Anthropic for it and couldn't download it. The card says why. Sink tries again every minute; the other harnesses go on working.
- **Not installed:** Sink shows a harness in its lists and settings only once it is installed. After **Uninstall** its chats can still be read, and its settings come back if you install it again.
- **Sign in with a plan** (Claude Code, Codex): turn on **Use own sign-in** on the card, then **Log in**. Codex shows a code to type on its page; the button next to it copies it. Every agent in this Sink can read that login, because all agents run as the same user.
- **Use it with a provider instead:** nothing to do on the card. Add the provider in Settings → **Providers**, then pick its model in the chat.
- **Which provider formats fit:** Claude Code uses Anthropic. Codex uses OpenAI-compatible, and needs the server's Responses API. Pi and dsh use OpenAI-compatible and Google.
- **Another agent that speaks ACP:** **Add harness**, with a name and its start command. It gets the provider you choose, but some, such as OpenCode, only offer the models from their own settings.
- **dsh** shows its own page in the place of the Chat.
- **Default harness and idle time** are at the top. The first harness you install becomes the default one. A harness program that isn't used closes after the idle time; the chat stays and goes on with the next message.

## Agents asking other agents

An agent can give a task to another one, for example "ask Codex to check this". It works in a chat of its own under yours, where you can watch, answer and stop it. The step shows its newest sentence; **Open chat** opens it.

- Claude Code, Codex, Pi and added agents can ask and be asked. dsh can't yet.
- An agent can name its helpers and ask the same one again by name. The chat list shows it. If you rename the chat, both names work.
- Each card has two switches: whether the harness can ask others, and whether others can ask it.
- Under them stands how the harness starts as a new helper.
  - **Default model when asked:** used when you name no model. You can name another in the chat, such as "use Haiku in Claude Code, medium".
  - **Default permission mode when asked:** what the helper may do without asking you. Codex also has **Default sandbox when asked**. Only you can change these: here, or in the helper's own chat.
  - **Same as the main chat** gives a helper what the chat that asks may do then, never more, also on another harness. An added agent follows only its own kind. When Pi's rules file allows everything (`defaultMode` is `allow` or missing), a Pi helper starts only for a chat that may do everything too.
  - **Same as a new chat** is the choice at first; the gray word beside it says what that is. A Claude Code helper then asks you before most edits and commands.
- How many helpers may work at once is set at the top.
- Stop on the asking chat stops its helpers too.
