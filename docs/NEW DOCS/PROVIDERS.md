# Sink — Providers

Where harnesses get their models: providers, their status, their models and model limits, and how each harness uses them. Server Stats is in `LOCAL-MODELS.md`. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

Sink is universal: it speaks standard formats only, and has no code for one brand of server. The user knows their own setup; Sink never warns which harness fits which format. One exception (owner, 2026-12-20): the Usage Panel reads how much of a plan is left from a cloud service that offers that at an address of its own (OpenCode Go), see `CHAT.md` "Usage".

## Providers

- A provider is where models come from. Settings → Providers lists the providers.
- The user adds, edits and removes providers. Sink never adds a provider by itself, apart from the LiteLLM that the server's environment names at the first start (see "Keys and sign-ins").
- Each provider has a name, a provider type, and its formats.
- Each provider keeps one lasting identity. Renaming a provider keeps it. Sessions, model limits, model roles and saved model lists name a model by its provider and its name, so two providers can offer a model with the same name.
- The provider types are **Cloud** and **Your own server**. The user picks the provider type.
- Sink never guesses a provider's type or formats from its address or from its answers.
- The formats are **OpenAI-compatible**, **Anthropic**, **Google (Gemini API)** and **Ollama**. A provider can have more than one format, except Google's: its paths start at its own version (`…/v1beta`), so a provider with the Google format has no other. A server that speaks Google's format and another one is added once for each.
- An own server with no format ticked offers no models to harnesses. It can still be a local model server for Server Stats (see `LOCAL-MODELS.md`).
- Harnesses use the OpenAI-compatible, Anthropic and Google formats. The Ollama format lets Sink read an Ollama server's own model list, the models' context sizes and the loaded models; a harness reaches an Ollama server through the server's OpenAI-compatible or Anthropic format, so the user ticks those as well.
- A provider's address is where its format's standard paths start, such as `https://api.example.com/v1`. A ready-made cloud service also brings its own paths and the way it sends the key.
- An OpenAI-compatible address that is only a computer and port, such as `http://my-server:8000`, gets `/v1` added. Anthropic's model list is `/v1/models` after the address (or `/models` when the address already ends in `/v1`); Ollama's own paths start at the address without `/v1`. Google's address holds its version, such as `https://generativelanguage.googleapis.com/v1beta`, and its paths start right after it; its key goes in Google's own `x-goog-api-key` header.
- A cloud provider's address starts with `https://`. An own server's address can start with `http://`.
- Removing a provider asks first.
- Each provider's name is unique.

### Cloud

- While there is no provider, the **Add provider** card shows by itself. **Cancel** closes it, and **+** opens it again (owner, 2026-12-30).
- **Add provider → Cloud** offers a short ready-made list of cloud services, such as Anthropic, OpenAI, OpenRouter, Google (in Google's own format) and OpenCode Go, each with its address and format filled in, and **Custom**, where the user enters the address and the format.
- A provider added from a ready-made service that says how much of its plan is left (OpenCode Go) keeps that it was added as that service. It stops being that service once its address is changed to another one. Sink never works this out from an address.
- Where a cloud service offers a sign-in that gives access to its models, Sink offers that sign-in first: the service's own sign-in page opens, and Sink keeps what the service gives back. Sink never sees the user's password. A service's sign-in is offered only once it has been checked to give that access.
- Where a cloud service offers no sign-in, the user pastes a key.

### Your own server

- **Add provider → Your own server** asks for a name, an address, a key when the server needs one, and the formats the server speaks.
- A program such as LiteLLM, which passes requests on to other servers, is an own server like any other.
- Such a program can change a request on its way. LiteLLM removes the thinking level Claude Code sends to a model it only knows through a wildcard entry; each such model needs its own entry in LiteLLM. How: `docs/DEPLOY.md`, "Local models through LiteLLM".
- For each format, an own server can have a filter, **Only models starting with**, so a server that offers the same model under two names can show each name only in the format it belongs to. The filter takes one or more beginnings, separated by commas; a model passes when its name starts with any of them. Models added by name always show.

## Status

- An own server shows **Online**, **Offline**, **Not running**, **Key refused** or **Key missing**:
  - **Online:** the server answers.
  - **Offline:** nothing answers: the computer is off, or something on the way blocks it.
  - **Not running:** the computer answers, but refuses the server's port. When Sink runs in Docker and the address is `localhost`, the message says that this is Sink's own box, and names the address of the computer itself.
  - **Key refused:** the server refuses the key.
- Both kinds of provider show **Key missing** when the provider asks for a key and none is saved.
- A cloud provider shows **Connected**, **Key not valid**, **Out of credit**, **Rate limited** or **Can't reach**.
- A model list that answers without a key too says nothing about the key: the provider stays connected, and the card says that the key is checked when a chat starts (owner, 2026-12-14). When the server refuses the key at both other addresses Sink asks with an empty question that runs no model, the key shows as refused (owner, 2026-12-27).
- A provider on a private or home address needs no network setting: Sink asks it, for the agents too (`SETTINGS.md` "Network").
- `LITELLM_BASE_URL` and `LITELLM_API_KEY` on the server only fill in a LiteLLM provider once, at Sink's first start. From then on it is a provider like any other: its address and key are changed in Settings → Providers, and it can be removed. Sink doesn't follow later changes of the two server values (owner, 2026-12-27).
- A status says whether the provider answers. Whether a model really works shows on its first turn.
- A model list that answers with the key is asked once more without it. When it answers then too, the list says nothing about the key: the status stays, and the message says the key is checked when a chat starts (owner, 2026-12-14). Sink sends no chat message to test a key.
- Only Sink's own direct check decides a provider's status. What another server says about it never does.
- When a provider has an error message, Settings → Providers shows the message word for word, next to the status, as plain text, with any key removed.
- Sink checks each provider at launch, when Settings → Providers is shown, when **Refresh** is clicked and when the model picker opens. While at least one own server exists, Sink also checks the own servers every minute.

## What a provider offers

- There is no one question that every server answers. Sink asks each provider the standard addresses of the provider's formats, with the provider's key, and turns on what answers: the model list, the models' context sizes, the Responses API that Codex needs, live numbers for Server Stats (only for an own server with Server Stats on, see `LOCAL-MODELS.md`), and the machines behind the provider.
- Settings → Providers shows, for each provider, each address Sink asked, and what answered and what didn't, for example "Model list: found. Context sizes: not reported. Live numbers: found." An answer that is empty or refused shows as such, never as found.
- What a provider offers never changes the provider's type or formats.

## Models

- Each provider lists its own models, read from the provider. Sink reads the whole list, page by page where the provider splits it. Sink has no model names built in.
- **Add model by name** adds a model the provider's list doesn't show, or a model of a provider that offers no list.
- A model's format is the provider's format, after the format's **Only models starting with** filter. Sink never decides a model's format from the model's name.
- A model that the provider reports as not a chat model, such as an embedding model, isn't offered for chat. The kinds that count are: embedding, speech to text, text to speech, image making, reranking, reading text from images (OCR), moderation, vector stores, search, batch, files, video making, decision models (they only pick one of the given answers) and MarkItDown (it only turns a file into text; both 2026-12-30), also in another server's words for the same kind (such as `text-to-image`). What a model takes in and gives out counts too, where the provider reports it: a model that gives no text, or that takes in only sound, isn't a chat model. A model of any other kind, or one the provider says nothing about, is offered. Sink never guesses from a model's name.
- The model picker lists the models that the session's harness can use, grouped by provider. Each group's heading shows the provider's name and type. A harness's own sign-in shows as its own group (see `HARNESSES.md`).
- From 12 models on, the model picker has a search field, on the phone too. It finds every typed word in a model's or its provider's name (owner, 2026-12-27).
- The chosen model shows with its provider's name, already before the first message is sent ("nemotron · OpenRouter 2"; "own sign-in" for a harness's own sign-in), and so does the line under each finished reply. The same model name can come from two providers (owner, 2026-12-14).
- A harness is offered every model whose format the harness speaks.
- Codex needs the Responses API. When Codex's model comes from a provider that didn't offer it, choosing the model says so, with what the provider answered.
- A provider that isn't reachable keeps its last list of models, shown as offline. Choosing one of its models says that the provider is offline. That list is kept only for the same address and the same key: after a key change, the other account's models never come back. The kept list changes only by what the provider really answers: a list that got no answer in time, a server error or "try again later", on any of its pages, leaves it as it was, and so does a list that is cut short or too large to read; a refused key ends it; any other answer replaces it.

## Model limits

- Settings → Models has one fold-out per provider, closed at first. Its heading shows the provider's name, an own server's type and number of models, and how many models have the user's own settings.
- Own servers come first. All cloud providers are inside one more fold-out, **Cloud**, at the end, also closed at first; its heading shows how many providers it holds and how many of their models have the user's own settings (owner, 2026-12-23). Within each, the order is that of Settings → Providers.
- An own server's fold-out lists each of its chat models with its context size, its output limit and its auto-compact point.
- A cloud provider's fold-out lists only the models the user set something for, and a search field to find another one by name. Its other models work in every model picker with the numbers the provider reports (owner, 2026-12-23: a cloud catalogue can be hundreds of models).
- For each number, Sink uses the user's own number, otherwise the number the provider reports, otherwise none, and the harness then uses its own.
- Sink has no limits built in for a machine or a brand.
- An output limit or an auto-compact point is never above the model's context size.
- Each number can be changed by clicking it. **Reset** brings back what the provider reports.
- A change to a model's limits applies to each session from the session's next turn. Before that turn, Sink restarts the session's harness program where the harness needs it.
- Sink sets a harness's limit settings only for a model whose context size is known, from the user or the provider.
- Each provider has **Local models**, On by default for an own server and Off for a cloud provider. Harness settings that only fit local models, such as Claude Code's large context turned off, are used only for models of a provider with **Local models** On. Claude Code's large context stays on for a model whose context size is 1M or more. An own server that passes requests on to a cloud service can turn it Off.
- A local model may be silent for up to 30 minutes, before its first word or between two, while it reads a long chat. Sink itself never gives up on a model that is silent. **Stop** ends the wait at any time.

## What a model can do

- Settings → Models lets the user say, for each chat model (a cloud provider's is found by name first), whether it **Thinks**, which thinking **Levels** it takes (any of Off, Low, Medium, High, XHigh, Max; shown while Thinks is Yes) and whether it **Sees images**. The owner chose this on 21 December 2026.
- Each starts at **Not set**. Then Sink uses what the provider's own model list reports, and shows it with its source ("Yes, reported by OpenRouter"). The user's own setting always wins (owner, 25 December 2026, with the M6 plan).
- Sink reads a report wherever it stands in a model list, never by the provider's name: OpenRouter's fields, Anthropic's `capabilities` and Google's `thinking`. It reads no brand-specific server pages. Many servers report nothing.
- A report never says more than it does: what isn't reported is unknown, never No. Levels come only from a list that names them, and Off only where the list names it.
- A reported Yes and its levels reach the harnesses as if the user had set them. A reported No, or a reported Yes to **Thinks** without levels, is only shown: a harness then gets what it gets for an unknown model.
- Without a setting and without a report, a harness gets what it got before.
- They are saved with the model's numbers, carried by Export and Import, and cleared by **Reset**.
- Sink only tells each harness what the user set or the provider reported, in the harness's own settings; the harness builds the request.
- A picture for a model set to **Sees images: No** is refused before sending, with the reason. A model left at Not set is never refused, also when its provider reports No.
- Claude Code offers only the ticked levels too (owner, 28 December 2026). It has no Off: with its thinking switched off it only leaves the setting out of its requests, and the model may think anyway. With nothing ticked, or only Off, it offers its own levels (Low to Max for a model it doesn't know).
- A harness offers only the ticked levels it can send, and the Levels say so where they are ticked: dsh needs a level besides Off (with only Off it treats the model as not thinking), and on Google's own format Pi and dsh send no Max, and dsh no Off. On Google's format, Pi decides how much a model thinks by the model's name; for a name Pi doesn't know, every level except Off lets the model choose for itself, and Off turns thinking off (Pi's own rule, the same without Sink).
- When two providers offer a model of the same name, each provider's settings count for its own model. Codex holds one entry per name, so a Codex chat gets the settings of the provider it uses.

## Harnesses and providers

- Each harness has, in Sink's list of harnesses, its formats (Claude Code: Anthropic; Codex: OpenAI-compatible; Pi and dsh: OpenAI-compatible and Google) and how many providers one session can use: **one** or **many**. A new harness needs only its own line in that list.
- **Many:** a session can switch to any offered model at any time.
- **One:** a session uses one provider at a time. Choosing a model from another provider says so first. The session then continues under the other provider from its next turn, and Sink restarts the session's harness program before that turn. Where the harness can't continue the session under another provider, Sink offers a new session instead.
- Two sessions of the same harness can use different providers at the same time. One session never changes another session's provider or key.
- An added (ACP) harness counts as **one**. It gets no provider until one is chosen for it in Settings → Harnesses; until then it uses its own settings.
- Claude Code's model roles (Opus, Sonnet, Haiku and the subagent model) are optional, and one list for every Claude Code session (Settings → Models). Each role can be any model Claude Code can use, from any provider, or one of Claude Code's own sign-in models; "one provider per session" counts the session's main model only (owner's requirement for M3). The roles are for subagents, background jobs and Claude Code's own choices: the model picked for a session is always exactly that model (owner, 2026-12-23). The subagent model is the last word, not the first: a model the agent names itself when it starts a subagent wins, and so does one set in the subagent's own file (Claude Code's own order). A role left unset is Claude Code's own choice; in a session on a provider's model, it is that session's model. A role on one of Claude Code's own models works only while its sign-in is On and signed in; otherwise it counts as unset.
- Sink tells each harness its providers through the harness's own settings in Sink's harness folder, or through its environment. Sink never edits the user's own harness settings.
- When a turn fails because of its provider, the Chat names the provider and shows the provider's error message word for word.
- **Write message** in the Git Panel can use a model from an OpenAI-compatible or Google-format provider (see `GIT.md`).

## Model machines

- **Model machines** in Settings → Models shows only while at least one own server exists.
- It lists each own server's computer, with its status from Sink's own direct check.
- Only the own servers' own computers show. The computers behind a server that passes requests on, such as LiteLLM, don't (owner's choice, 2026-12-14: no code for one brand).
- One computer shows once, however many addresses or ports it has. It counts as online when any of them answers.
- When the computer answers and a model server on it doesn't run, the row says both.

## Keys and sign-ins

- Sink asks for a key only where a service offers no sign-in, or where the user's own server needs one.
- Every key, and what a cloud service's sign-in gives back, stays on the server that runs Sink, in Sink's private folder, which agents can't read (see `SINK-WEB.md`).
- A harness sign-in is kept by the harness itself, in the harness's own folder. Every agent on the same Sink can read it (see `HARNESSES.md`).
- Settings → Providers shows a key hidden, with a button that shows it.
- Sink sends a provider's key only to that provider's address: the same scheme, computer and port. The one exception is the user's own choice, **Numbers key**, for Server Stats' numbers at another port of the same computer (see `LOCAL-MODELS.md`). Never to a Server Stats numbers address on another computer, and never on to an address the provider redirects to; a redirect shows as the provider's answer.
- When the user changes a provider's address, Sink asks whether to keep the key, and sends nothing to the new address before the answer.
- The settings file never holds keys (see `SETTINGS.md`).
- The LiteLLM that the server's environment names at the first start is a provider like any other (see "Keys and sign-ins").
- A harness never gets a provider's key or address. It talks to Sink's model gateway, a small door inside Sink, with a pass made for that harness program. The pass works only while the program runs, only for model calls, and only for models the provider offers in Sink. The gateway adds the key and sends the call on to the provider, so an agent can't read a provider's key (owner, M3, 2026-12-19). A harness's own sign-in is kept by the harness, as before (see `HARNESSES.md`).
- A new key or address for a provider counts from a harness's next model call: the harness doesn't start again for it.
- Sink hides keys in its own messages and errors. An agent's own reply is shown as written: if an agent writes a key in its answer, the key shows, as in any chat app.
