# What confuses a new Sink user (2026-12-27)

A look at a completely fresh Sink (`master` 73de360) as someone who has never seen it, from the first start to the first chat, on a computer and at phone size. **Read-only: nothing in Sink was changed by this report.** It is part of the walk ([`M6-PLAN.md`](M6-PLAN.md), "After M6, before public").

## What the owner picked (2026-12-27)

**Fix 1, 2, 3, 5, 6, 7 and 8. Skip 4, for good.** The owner's reason: someone who installed Sink, did all the steps and chose to use Sink in the first place knows already what a harness is and which one they want. Don't propose a line under each harness, or the names in the Blank Chat, again.

- **1, 2, 3 and 8 are built** (2026-12-27): `docs/history/2026-12.md`, "The first screens".
- **5 is built** (2026-12-27): `docs/history/2026-12.md`, "Choosing a model".
- **6 is built** (2026-12-27): `docs/history/2026-12.md`, "A refused key".
- **7 is built** (2026-12-27): `docs/history/2026-12.md`, "Waiting for your answer".

## Findings, most important first

| # | What happens | Suggested fix | Size |
| --- | --- | --- | --- |
| 1 | The first screen offers **Open project** and **Open folder**. Both open the same empty folder window. Its **Open folder** still works there and opens the folder of all projects as a project named "projects". **New project** is only behind the small **+** | Offer **New project** there; don't let the folder of all projects be opened as a project. `DESIGN.md` lists **Open Folder** as the empty state's button, so the spec changes too | Small |
| 2 | Pi is installed but has no model: the Chat still says "No harness connected. Install or add one", and its button leads back to the page where Pi is installed. Only the gray text in the message box names the real reason. In `ChatPanel.tsx` this shows whenever no harness is *connected*, installed or not | Say the next missing step (install a harness, then add a model), with a button to it. No wizard: `APP-BASICS.md` rules that out | Small |
| 3 | Claude Code installed first, without a sign-in, then Pi with a model: new chats still want Claude Code. The Chat says "Send a message", the message box is locked, and the way out (**+** at the project) shows only on hover | A new chat takes a harness that works when the default one can't | Small |
| 4 | Settings → Harnesses lists four names with **Install** and doesn't say what a harness is or which one fits. `INSTALL.md` has that table. `CHAT.md` says the Blank Chat names the harnesses Sink supports with none installed; it doesn't | One line under each name; name them in the Blank Chat | Small |
| 5 | OpenRouter: 496 models, five visible at a time (three on the phone), no search in the picker. The first one of the list is already chosen (`shared/src/new-chat.ts`), so a first message can cost money on a model nobody chose | A search field in the picker; no chance pick from a cloud provider | Medium |
| 6 | A wrong OpenRouter key: the server refused it (401 to Sink's check of the Responses API), but the card shows a green "Connected · 496 models" with the refusal in gray. The chat then shows `401: {"message":…}` | When any answer to the key is a refusal, show it as refused; plain words in the chat. The owner's choice of 2026-12-14 (an open model list says nothing about the key) stays for servers that refused nothing | Small |
| 7 | Pi's approval card is titled "pi-kit permissions" (the add-on's own title). While Sink waits for the owner, five loading circles turn and three warning signs show | A title such as "Pi wants to run a command"; no circles while it waits for an answer (with the parked "Many loading circles for one wait") | Small to medium |
| 8 | On a phone with nothing installed: make a project, press **+**, and only then "Connect one in Settings on a computer" | Say it on the first page (phone UI) | Small |

## Small things

- With nothing installed, the hand says "Follow Pi's rules" (known, parked).
- The time under a reply changes after a reload: 29 s became 23 s, and 3 s became 0.0 s for a failed reply (known, parked; happens every time here).
- **Ask each time:** the empty chat takes a connected harness without asking (known, parked; seen again).
- **Without Docker** (`npm start`), Pi shows as "External · npm global" with **Uninstall** gray, though the user never installed it: npm puts Sink's own development copy (`node_modules/.bin/pi`) on the path. Not in the Docker images, which leave development packages out.
- "Pi UI: setWidget" did not appear this time; the code that writes it is still in `connectors/pi/approvals.ts`.

## What worked well

Installing Pi took about 13 seconds. A wrong address or port gets a clear message, and an address without `/v1` works. A double click opens the finished page in Preview. On the phone, a waiting question stands at the top of the first page.

## How it was tried

- **Real:** Sink started straight from the code (without Docker, as an ordinary user, with empty folders), Pi 1.12.0 and Claude Code 2.1.358 installed through Sink, OpenRouter's real model list and its real refusal of a made-up key.
- **Stand-ins:** the model's answers (a small OpenAI-compatible server), the phone (Chrome's iPhone 15 emulation).
- **Not tried:** finishing a sign-in with a Claude or ChatGPT plan (only up to Claude's link), a working cloud key, Codex, dsh, the Docker install (tested by two strangers on 2026-12-25), and what only the Docker version has (Network, System packages).

## A real stranger, on Windows (the night of 2026-12-26 to 27)

A tester tried Sink on their own Windows computer, with a real Codex login, while the owner watched and explained nothing. Told by the owner on 2026-12-27; we don't know how Sink was set up there (Docker or not, versions).

- **Passed:** it was easy enough, and asking the agent about Sink helped a lot.
- **The one stumble:** the tester attached a theme file to the chat and told Codex to apply it, and also wanted a larger chat font. Codex couldn't, and the tester asked if that was a bug. It is on purpose today: agents only read the help pages and can't change Sink's settings (`HELP-PAGES-PLAN.md`). What Codex answered isn't known.
