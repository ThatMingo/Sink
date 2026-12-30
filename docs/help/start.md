# First steps

Settings opens with the gear at the bottom left.

1. **Get a model.** One of these is enough:
   - A Claude or ChatGPT plan: Settings → **Harnesses** → **Install** for Claude Code or Codex, turn on **Use own sign-in**, then **Log in**. ChatGPT first needs **Device code authorization** turned on in its Settings → Security.
   - A key from a cloud service: Settings → **Providers** → **Cloud**, then the service, its key and **Add provider**. If you have a provider already, press **+** first, here and below.
   - Your own model server: Settings → **Providers** → **Your own server**, then a name, the address, the formats and **Add provider**. On the same computer as Sink in Docker, its address starts with `http://host.docker.internal:`, not `localhost`.
2. **Install a harness,** if you haven't: Settings → **Harnesses** → **Install**.
3. **Make a project:** the **+** in the Projects Panel. **New project** makes an empty folder, **Clone repository** copies one from GitHub or elsewhere, and **Open folder** takes a folder that is already in Sink.
4. **Start a chat:** point at the project, press its **+**, and choose a harness. Write a message and send it.

While something is missing, the empty Chat says what, with a button to the right page in Settings.

The button at the right of the message box picks the model and how much it thinks.

More: [harnesses.md](harnesses.md), [models.md](models.md), [chat.md](chat.md).
