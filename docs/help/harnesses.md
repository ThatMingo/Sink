# Harnesses

A harness is an agent program. Sink runs Claude Code, Codex, Pi and dsh, and others that speak ACP. Everything is in Settings → **Harnesses**.

- **Install, update, remove:** each harness has a card with **Install**, **Update to …** when there is a newer version, and **Uninstall**. **Check for updates** is at the top of the page. Sink never installs or updates one by itself.
- **Claude Code says "Not ready":** Sink also needs a small part from Anthropic for it and couldn't download it. The card says why. Sink tries again every minute; the other harnesses go on working.
- **Not installed:** Sink shows a harness in its lists and settings only once it is installed. After **Uninstall** its chats can still be read, and its settings come back if you install it again.
- **Sign in with a plan** (Claude Code, Codex): turn on **Use own sign-in** on the card, then **Log in**. Codex shows a code to type on its page; the button next to it copies it. Every agent in this Sink can read that login, because all agents run as the same user.
- **Use it with a provider instead:** nothing to do on the card. Add the provider in Settings → **Providers**, then pick its model in the chat.
- **Which provider formats fit:** Claude Code uses Anthropic. Codex uses OpenAI-compatible, and needs the server's Responses API. Pi and dsh use OpenAI-compatible and Google.
- **Claude Code's memory:** it can keep notes about a project in its own folder, as in the Terminal. To turn that off, ask it to set `autoMemoryEnabled` to `false` in its own settings.
- **Another agent that speaks ACP:** **Add harness**, with a name and its start command. It gets the provider you choose, but some, such as OpenCode, only offer the models from their own settings.
- **dsh** shows its own page in the place of the Chat.
- **Default harness and idle time** are at the top. The first harness you install becomes the default one. A harness program that isn't used closes after the idle time; the chat stays and goes on with the next message.

## Agents asking other agents

An agent can give a task to another one, for example "ask Codex to check this". It works in a chat of its own under yours, where you can watch, answer and stop it. **Open chat** beside the step opens it.

- Claude Code, Codex, Pi and added agents can ask and be asked. dsh can't yet.
- Each card has two switches: whether the harness can ask others, and whether others can ask it.
- Under them stands how the harness starts when another agent asks it. Set it once, and "ask Codex to check this" is enough. It counts for new helpers only, not for chats you start yourself.
  - **Default model when asked:** used when you name no model. You can name another model or effort in the chat, such as "use Haiku in Claude Code, medium".
  - **Default permission mode when asked:** what the helper may do without asking you. Codex also has **Default sandbox when asked**. The asking agent can't change these, also not when you tell it to: set them here, or change them in the helper's own chat.
  - **Same as a new chat** is the choice at first; the gray word beside it says what that is. A Claude Code helper then asks you before most edits and commands. With **Bypass Permissions** it asks nothing.
- How many helpers may work at once is set at the top of the same page.
- Stop on the asking chat stops its helpers too.
