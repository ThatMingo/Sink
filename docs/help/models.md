# Models and providers

A provider is where models come from. Settings → **Providers** lists them with their status.

## Add one

While you have no provider, the card to add one is already open. Otherwise press **+**.

- **Cloud:** **+** → **Cloud**, pick the service, paste the key, press **Add provider**. **Custom** takes any other address; it must start with `https://`.
- **Your own server** (such as llama.cpp, Ollama, oMLX or LiteLLM): **+** → **Your own server**, with a name, its address, a key if it needs one, and the formats it speaks. Then **Add provider**. For Ollama tick **OpenAI-compatible** as well, since harnesses don't use the Ollama format. If it runs on the same computer as Sink in Docker, write `host.docker.internal` instead of `localhost`, such as `http://host.docker.internal:11434/v1`.
- **A model that isn't listed:** add it by name on the provider's card.
- **Models that can't chat,** such as Whisper, stay out of the list when the server says what they are. For DFlash and other draft models, turn on **Hide Helper Models** in oMLX's own settings.
- **The same model shows twice, or too many show:** **Only models starting with** on the card filters the list.

Agents never get a key. Sink adds it to each model call. The card shows a provider's own error message word for word.

## Choose one for a chat

The button at the right of the message box. For a model with thinking levels it shows the level first; click the model's name there for the list. A long list has a search field. **Choose a model** shows while none is chosen: Sink takes none of a cloud provider's list by itself, since a message can cost money. After that, new chats start with the one you used last.

## What a model can do

Settings → **Models**, in the provider's fold-out. For a cloud provider, search for the model first.

- **Context window, Max output, Auto-compact:** click a number to change it. **Reset** goes back to what the provider reports. Not every harness uses all three:
  - **Context window:** Claude Code, Codex, Pi and dsh.
  - **Max output:** Claude Code, Pi and dsh.
  - **Auto-compact:** Claude Code and Codex. Pi and dsh don't get this number from Sink.
  - Agents you add yourself use their own numbers.
- **Thinks** and **Levels:** whether the model thinks, and which levels the model picker offers. Claude Code has no Off: it shows the other levels you ticked.
- **Sees images:** at **No**, Sink refuses pictures for this model before sending.
- **Not set** uses what the provider reports, if it says anything. Your own setting always wins.
- **ChatGPT apps in Codex,** such as Gmail, work only with OpenAI's models on Codex's own sign-in.

## Claude Code's roles

This list shows while Claude Code is installed.

Claude Code uses other models for some work: Opus, Sonnet, Haiku and helpers. Settings → **Models** has one list where each role can be any model Claude Code can use, from any provider. A role needs its model's server to be on: Haiku, for example, reads web pages for Claude Code, also in a chat on another model.

## Is my server on?

Settings → **Models** → **Model machines** shows each own server's computer: online or offline, and whether its model server runs. Sink looks every minute.

## A key for Server Stats

Some servers, such as llama-swap, run each model at a port of its own, and that port may want a key. Then the server's card in Settings → **Providers** shows **Numbers key**:

- **None:** Sink sends no key there. This is how it starts.
- **This server's key:** right when the model uses the same key as the card.
- **Its own key:** type the model's key.
