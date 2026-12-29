# Help pages, for people and for agents (part of M6)

Status: **built on 2026-12-25** (M6 step 5): the pages are `docs/help/`, the sentence is in `helper-chats.ts`, `help-pages.test.ts` checks them. **Changed on 2026-12-27 (owner):** agents may now ask for changes of Sink's look (`docs/NEW DOCS/SETTINGS.md`, "Agents asking for a change"), and helper chats and harnesses turned off for asking others get the sentence too. **Still open:** dsh's own page doesn't get it; its user can name the page or the command in a message. Below is the plan as the owner agreed to it on 2026-12-24. The idea is the owner's: ask your agent something about Sink, and it looks it up.

## What the owner gets

- Short help pages about using Sink, for the owner, for new users and for agents. Written once.
- In a chat you ask, for example, "How do I add a provider in Sink?". The agent reads the page and says where to click.

## How it works

- **The pages are new text.** `docs/NEW DOCS/` is the spec for building Sink: about 60,000 words, partly about a Mac app. It isn't a guide. The guide in `docs/DEPLOY.md` stays the place for installing and updating.
- **A copy is in the agents' box,** put there when the image is built. So the pages always match the version that runs.
- **One more sentence for agents** says where the pages are, and to read them only when the user asks about Sink. It goes where Sink's other sentences go (`instructions()` in `server/src/sessions/helper-chats.ts`). Claude Code, Codex and Pi show them to their model; `server/real-agents/` checks that every night.
- **Agents only read.** They explain and say where to click. They can't change Sink's settings, and this adds no way to. *(Since 2026-12-27 they can ask for a few, see above.)*

## What it costs a local model

About 50 tokens in each chat that gets Sink's sentences. A page of about 1,000 to 2,000 tokens only when the user asks about Sink. (Estimates.)

## Keeping the pages right

- A pull request that changes what users see changes the page too. This becomes a rule in `AGENTS.md`.
- A test checks what can be checked: for example, every section of Settings has a page, and every page named in the list of pages exists.

## To settle when it is built

- **dsh's own page** gets no sentences from Sink today. Look up what the newest dsh offers.
- **Helper chats, and harnesses turned off for asking other agents,** get none of Sink's sentences today. A harness turned off should probably still know about the pages.
- **Added agents** (ACP) decide themselves whether their model sees the sentences. Say so on the page about added agents.
- **Sink without Docker** (straight on a Mac) has no agents' box: the pages are then in Sink's own folder.

## Size

Small: about one pull request on top of the guide that M6 needs anyway. Mostly writing.

## What was checked (2026-12-24)

- **Pi 1.11.0** does it this way (read in its published package): its docs come with the program, and a few lines in its system prompt say where they are and to read them only when the user asks about Pi.
- **Standards:** none for help pages inside a program. `llms.txt` is a list of pages for agents on a website; it can be added when Sink's pages are on one. Agent Skills (`SKILL.md`) would also fit, but Sink would have to put files where each harness looks for them.
