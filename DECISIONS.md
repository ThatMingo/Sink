# Sink Web — Decisions Log

Per `SINK-WEB.md` §7, every gap or macOS-to-web adaptation not explicitly decided in the product docs is recorded below (one line each: what was decided and why).

**Don't read it whole: search it for your topic.** A decision that is replaced moves to [`docs/history/REPLACED-DECISIONS.md`](docs/history/REPLACED-DECISIONS.md), with what replaced it. Some older sections still tell of a way that later sections changed: the newer date wins.

## Codex's model list is built one at a time, and all projects share one Codex when Sink looks for chats (2027-01-02)

- **The list is built inside its turn** (`addCodexModelList` takes a function): it is over 20 MB in memory with 500 models, because Codex wants its own instructions next to each, and starts that waited each held one. More memory or a kept copy would only have moved the limit.
- **Looking for chats shares one short-lived Codex** (`withSharedClient`), started in Codex's own folder. `thread/list` gets the project's folder with each question, so the program needs none; a running Codex of any project was already asked this way. Otherwise 40 projects would start 40 programs.

## The row of pictures and the large view (2027-01-02)

From the owner's test of the pictures. Tried in Chromium, as a computer and as an iPhone 15; not on a real iPhone.

- **All small pictures are equally tall** (180, on the phone 150) and as wide as they come, by one rule for every format. Before, the most width was in percent, so the browser made the button as wide as the file: that made the gaps, and a click in a gap opened the picture.
- **The large view is a row too, with the browser's own scrolling** (scroll snap), so a swipe feels as everywhere on the phone. Only the picture shown and its two neighbors are fetched.
- **Every picture is drawn as large as fits,** also a small one. An SVG often has no size of its own, and the same picture as PNG and SVG should look the same.
- **Zoom with two fingers is Sink's own** (`web/src/lib/picture-zoom.ts`): the browser's would zoom the whole page.
- **On a computer the view is black in every theme; on the phone it has the page's color,** so the phone's clock stays readable.
- **On the phone a picture's name opens the same view,** with the file as it is now. In the phone's Files the file page stays, and on a computer the name still opens the Code Editor.
- **The x is a round button, as the arrows,** a little in from the corner (owner, 2027-01-02): a bare one was small and hard to see.
- **No text recognition** (the button in Apple's own viewer): a web app can't have it, and the owner doesn't want it rebuilt.

## Pictures an agent made show under its reply (2027-01-01)

- **Found once, when the turn ends,** and kept in the turn as a path and a time. So opening a chat asks for nothing, and the room for a picture is there before it loads. Turns from before have none.
- **Made means: named in the reply, a step or a changed file, and written during the turn.** That works for every harness and every way to make a picture, also a command. One that was only looked at doesn't count, unless the reply shows it (`![…](…)`).
- **No copies** (owner: most screenshots aren't worth storing). When the file is changed or deleted, also when `/tmp` was emptied, a line under the reply says so. A later picture under the same name never shows under an older reply.
- **Outside the project only pictures, and only these:** the browser asks by number in the turn's list, never by path. The workspace service has one call for a file outside its folders, and it gives out only what is a picture by its content (an SVG by its name and its start). `fs/raw` and everything else stay inside the project.
- **Four show at first,** the ones the reply names before the newest others, and at most 24 are kept: a test run can leave dozens.

## Pictures an agent looked at show in their step (2027-01-01)

Checked with Codex 0.180.0 (run with a stand-in model: what it keeps of a viewed picture and of an MCP tool's), Claude Agent SDK 0.3.358 and Pi 1.12.0, the newest on that day.

- **Read from the harness's own file of the chat when the step is opened,** not kept a second time by Sink. Nothing has to be cleaned up, opening a chat stays as fast as it is, and chats from before show their pictures too. The price: when the harness has thrown a chat away, only the line "[Picture: …]" is left.
- **The line in the output says where a picture was,** and how many. The screen asks for each by its number; if there is none, the line stays. So a text that only looks like such a line does no harm.
- **Codex's own interface doesn't give the pictures back:** it shortens a big MCP answer, and names a viewed file only by its path. Its file has what the model was given, by the same id.
- **The server looks at the bytes** and sends only PNG, JPEG, GIF, WebP and AVIF. An SVG could run scripts as a page of Sink's.
- **Not for added (ACP) agents:** Sink has no file of their chats to read.

## A chat and its versions are one chat for every lock (2027-01-01)

From Gemini's review of everything since 0.1.0. Most of its findings about Edit had one cause: each version is a chat of its own, and Sink looked only at the one that was asked for.

- **Only one version works at a time, and Undo turn or an edit holds all of them** (`server/src/sessions/versions.ts`: `othersWork`, `holdChat`). It is asked right where a turn starts (`sendTurn`), after the last wait, so two messages sent at the same moment can't both start. Queued messages and helpers' news go the same way.
- **The queue moves to the new version only after the edited message is on its way.** Before, it was copied first, so a waiting message could go out in the middle of an edit, twice, or before the edited one.
- **An edit asks everything that could refuse the message before it forks or takes files back** (`assertSendable`, the same checks as `sendTurn`). Files taken back can't be put there again.
- **Taking back several turns is worked out as it will happen:** each turn is checked against what the undo of the later ones leaves (`previewUndo` with `left`). So the question says what becomes of a file in the end, and when an earlier change to it stays.
- **A fork uses the model of the new message,** not the first chat's: that one may belong to a login that is off, and a local model must work without it.
- **A message with only a picture or a PDF is a message** when Sink reads Claude Code's file. It was skipped, so a fork cut in the wrong place.

## Fork, Edit and Retry after the owner's test (2027-01-01)

- **Retry only under the last reply** (owner): on the first one it took the whole chat away at one press. For an older message there is Edit, which shows what it does.
- **A fork is made with its first message** (owner), by one request: the harness's fork, then the message. If it can't be sent, the new chat is deleted again. Until then only the browser knows of it, in the same place as an edit (`web/src/state/editing.ts`), with the model chosen for it.
- **Deleting a chat deletes all its versions** (owner), the newest first, because Codex's newer chats need the older ones. If one can't be deleted now, what is left stays one chat in the list.
- **A Codex chat that a fork still needs** is deleted from Sink at once and noted in `chats-to-delete.json`: it doesn't come back into the list, and each later deletion tries it again. Refusing, as before, left the user stuck with it.
- **Commands are told, not asked about:** Sink doesn't know which files a command changed, or whether it changed any. A question at each edit would be about nothing most of the time, so it is a short message after sending.
- **Versions are arrows under the message, not rows in the list** (owner). Underneath, each version stays a chat of its own at the harness: Claude Code, Codex and Pi each keep branches differently, and a copy works the same with all three. The server says which message has which versions (`server/src/sessions/versions.ts`).
- **Looking at a version changes nothing; sending in it goes on there.** It then takes the place, the pin and the name in the list. Not while another version works: two agents would change the same files without anyone seeing the second.

## Edit a sent message, Retry a turn: the buttons (2026-12-31)

- **Edit uses the normal message box,** not a second one inside the chat: files, pasted text, models and the phone keyboard work there already. What was typed there before is kept, and comes back with **Cancel** or after sending.
- **Which message is being edited is kept in the browser,** like the draft: after a reload or a closed app the old words must not go out as a new message.
- **Sink asks about files only when it can take something back,** and the switch is off: a question without a choice only costs a click. Keeping is the safe answer.
- **Retry stands under the reply, Edit under the message,** since that is what each one is about. Since 2027-01-01 only under the last reply.
- The harness's capabilities "Edit sent message" and "Retry turn" now say **available** for Claude Code, Codex and Pi, because Sink does both by forking.

## Edit a sent message, Retry a turn: the server's part (2026-12-31)

- **The new chat takes over the name, the pin, the queue and the place; the old one is marked as its older version** (`olderVersionOf`) and stays whole, with its harness chat. So a message that can't be sent changes nothing: the new chat goes again. All older versions belong to the one in the list.
- **The first message begins a new chat at the harness,** since there is nothing before it to fork.
- **Retry is an edit with the same words:** one way for both.
- **Files are taken back by Undo turn,** from the newest turn to the edited one, before the message goes, with its rules: what the user changed since stays, and the answer names it.
- **Undo turn comes along** for the turns before the message, unlike with Fork: it is the same chat for the user. The kept copies of the files are hard links, so they take no more disk.
- **Helper chats** that were asked in the turns that came along belong to the new chat; the others stay with the older version. The messages of a helper chat itself can't be edited: its answer already went to the chat that asked.
- **Only while nothing works in the chat,** background agents included.

## Fork a chat: the button (2026-12-31)

- **Only under the agent's reply,** not under your own messages: a fork takes whole replies along. Going on from your own message is **Edit**, the next step.
- **Your message box text stays with the first chat.** The new chat starts with an empty one.
- **No question before forking:** it changes nothing. Since 2027-01-01 the new chat is made only with its first message.

## Fork a chat: the server's part (2026-12-31)

Checked with Claude Code 2.1.358 (Agent SDK 0.3.358), Codex 0.180.0 and Pi 1.12.0, the newest on that day. Plan: `docs/WORK/MESSAGE-ACTIONS-PLAN.md`.

- **The harness makes the new chat, not Sink:** the Agent SDK's `forkSession`, Codex's `thread/fork` with `lastTurnId`, Pi's `fork` and `clone`. For Claude Code the SDK hands Sink the new chat's lines, and Sink adds them as a new file among its chats, never over one that is there.
- **A fork is made after a reply, whole.** Codex can't cut inside a turn, and a harness can't go on from half a turn. A message sent into a running turn (Steer) belongs to that turn's reply. Earlier replies can be forked while a later one still runs.
- **Where to cut comes from the harness's own copy of the chat,** by its id of the message. Sink now gives Claude Code's messages their id itself. Older copies in Sink get the harness's id only when no other message can be meant (sent at the same time, or words that are there once); a message without one can't be forked, and Sink says so.
- **Sink copies its own record of the turns** (steps, times, changed files), under new ids. **Undo turn** isn't offered on copied turns: its records belong to the first chat.
- **Codex keeps the first chat as long as a fork of it is there:** the fork reads its first part from it. What Sink does then: "Fork, Edit and Retry after the owner's test".
- **Tokens aren't counted twice.** Codex goes on with the first chat's running total; it tells that just after the fork, so Sink waits for it. Claude Code starts at zero.
- **ACP agents and dsh can't fork.** ACP's `session/fork` is still marked unstable (ACP SDK 2.16.1: "may be removed or changed at any point").

## Export for another Sink (2026-12-30)

- **The file is Sink's own simple form, not a ZIP:** a short note (harness, name, list of files with their sizes), then the files one after the other, unchanged (`shared/src/chat-package.ts`). Sink can't open a ZIP, and the library for it would be a new package. This way the browser also reads a big chat in parts.
- **The files have the names Import chats uploads them by,** so an exported chat takes the same way in as one from a computer, with the same checks.
- **A Codex chat carries every chat it goes on from,** since Codex can't open it without them.
- **The harness's version isn't in the note:** the chat files say it themselves, and Import already compares it.
- **No row in Transfers:** its window shows that it is being made, as with Import.
- **A link in place of a chat's file is refused, not followed** (2027-01-01), and each harness's export reads only in its folder of chats, for Claude Code only in this project's. A whole file or none: when one gets shorter meanwhile, the download breaks off, because the note in front already says how long each file is.

## Files and small faults (2026-12-31)

- **An SVG is drawn from its text in the browser, not sent as a picture by the server.** The server keeps refusing that, because an SVG opened as a page could run scripts (SINK-46); inside an `<img>` none run. Since 2027-01-01 the picture's address is the text itself (`data:`), everywhere, not a `blob:` address: a `blob:` one belongs to Sink's own origin, so a picture opened in a tab of its own would have been a page of Sink's. Not cleaned of scripts instead: a cleaner changes drawings and can miss something, and an address without an origin reaches nothing whatever the file holds (`web/src/lib/svg-picture.ts`).
- **Removing a project stops its programs only after it is off the list,** so a refused removal stops nothing. If Sink can't say what still runs, the question says that, and removing stays possible.
- **"Could not reach" from the model gateway uses the plain words of the provider check;** the log keeps the program's own words. Checked with Pi 1.12.0, the newest on that day: its retry news doesn't name the provider, so Sink remembers it from the error before.

## Importing chats: messages bigger than the part read (2027-01-01)

The browser reads only the start and the end of a big chat. When these hold no whole message, it reads on, four times as much each time: for what the file is, to its end if need be; for its name only up to 8 MB, because a folder can hold hundreds of big chats.

## Importing chats: Codex and Pi (2026-12-30)

Checked with Codex 0.180.0 and Pi 1.12.0, the newest on that day.

- **The harness makes the project's copy, not Sink.** An uploaded chat names the folder it was made in. Codex copies it with `thread/fork` and the file's path (marked unstable by Codex), Pi with `--fork <file>`. Sink never rewrites a chat.
- **Codex's uploaded file stays among its chats,** under the day in its name: Codex's copy holds only what comes after it and points to the file. It names a folder that isn't here, so it shows in no project. Pi copies everything, so its upload is deleted right after, in Sink's own hand-off folder.
- **A Codex chat that was itself split off from another one takes that one along,** back to the first; without them Codex can't open it. Codex shows their messages only once it has opened them, so Sink has it make a copy of each that isn't kept (`ephemeral`). Older Codex versions copied everything, and those chats come alone.
- **"Already here" is read from what the harness writes down:** which chat or file a copy came from. For Codex Sink follows that back over archived chats too, because moving a chat to another provider makes one more copy.
- **Codex's copy starts on Sink's default model's provider,** since the old one may not exist here. A Codex of its own does the copying, so that no running one holds on to the new chat.
- **The list leaves out subagents' chats and chats without a message.** Compressed Codex chats (`.jsonl.zst`) aren't read: Codex 0.180.0 has that switched off, as "under development".

## The times in the chat list (2026-12-31)

- **A Claude Code chat's time is that of its newest message (`user` or `assistant`), not of its file.** Claude Code 2.1.358 also adds lines nobody wrote, such as `cost-state` when its program closes. Only a chat without a readable message falls back to the file's time.
- **While Sink's own turn runs, a look at the files doesn't move the time,** so "Working for 5 minutes" counts from the start of the turn.
- **Times that were already saved wrong stay until the chat's next message:** they are at most one idle time off, and correcting them would mean guessing.
- **A chat made outside Sink says "Last activity", not "Finished":** Sink can't always tell whether it is still being worked on there.

## Importing chats: the window (2026-12-30)

- **It asks for `~/.claude/projects`, not `.claude`.** That folder holds only chats, so the browser never gets hold of sign-ins and settings. Someone who picks `.claude`, or one project's folder, still gets the right list.
- **The browser reads only the start and the end of each chat** for the list: chats can be over 100 MB, and the newest title stands at the end.
- **How a harness keeps its chats is one entry in the harness table** (`chatFiles` in `shared/src/harnesses.ts`), used by the browser for the list. A harness without it has no Import chats.
- **A chat goes up after the files beside it,** so an upload that breaks off leaves no half chat. The import has no row in Transfers: its window shows the progress.
- **A chat found in two folders is listed once,** its newest copy.

## The Terminal's size is a place in its output (2026-12-31)

After a resize bash moves up the lines its prompt took at the old width and wipes them. That is right only on a screen that changes size at the same moment. Sink's page changed first and the shell a moment later, many times in one drag, so lines of output were wiped; and the kept output, made at many widths, was shown again at one width, which wiped nearly all of it.

- **The shell's helper marks each new size in the output,** the server takes the mark out, and the page changes size there. A mark and not a message beside the output: it stays in place on a slow connection and when a new Sink picks the shell up again.
- **Kept output is kept with its sizes** and drawn again step by step. VS Code's terminal does the same (`terminalRecorder.ts`, looked up 2026-12-31). xterm.js 6.0.0 is still the newest release, and has nothing for it.
- **One resize when dragging ends** (0.15 seconds without a change), as the spec says.
- **A shell from before the update** has no marks: the server notes the size when it asks for it, which is nearly the right place. Its output from before the update has no sizes.
- **Any program can print such a mark** (2027-01-01). It gets no secret for that: a program may ask for another size anyway, as in every terminal. So the mark is only kept harmless: no size the Terminal can't have, and at most 200 sizes in the kept output.
- **Two windows with the same shell** (2027-01-01): both follow the shell's one size, and the one that is clicked into takes its own back. tmux does the same by default (`window-size latest`). Before, a window kept its size while the shell drew for the other.
- **At least 1 line, not 5:** the shell thought it had 5 lines when fewer were on the screen.

## Importing chats: the server's part, Claude Code first (2026-12-30)

Plan: [`MOVE-CHATS-PLAN.md`](docs/WORK/MOVE-CHATS-PLAN.md). Checked with Claude Code 2.1.358 and the Agent SDK 0.3.358, the newest on that day.

- **The folder's name comes from the SDK,** which Sink asks to list the project's chats. How Claude Code makes that name from the path is its own business and may change.
- **The files beside a chat go in first, the chat itself last,** so Claude Code never lists one that is only half there. After an import that broke off, equal files are accepted; different ones are left alone and that chat is refused.
- **An imported file carries the time of the import, not its old one.** Claude Code deletes chats whose file is older than 30 days, so with the old time a chat could be gone at the next start. Sink adds the oldest chat first, so their order stays right.
- **A file that ends in the middle of a line is refused,** because Claude Code would write its next message onto the cut line. Sink doesn't repair it: it never rewrites a chat.
- **A chat made with a newer Claude Code than Sink has is still taken in,** with a hint to update. Whether an older one can go on with it isn't known, so Sink doesn't forbid it.
- **Chats over 128 MB are refused:** Sink can't show them.
- **The files come up through the normal uploads** and wait in Sink's data folder until all are there, at most a day.

## Which models can't chat: only what the server says (2026-12-30)

Read on 2026-12-30 in the source of the newest versions: oMLX 0.8.9, llama-swap v287, llama.cpp, LiteLLM 1.117.0-rc.1, Ollama.

- **oMLX's `model_type` is read like `mode` and `type`.** It is in oMLX's ordinary model list, and is read wherever it appears, so it is no code for one brand. LiteLLM names the kind in `mode` when it knows the model. Ollama's list says nothing, so its embedding models still show.
- **What goes in and comes out counts** (`architecture`, the shape OpenRouter, llama-swap and llama.cpp share), but only a plain answer: no text comes out, or only sound goes in. "Only pictures go in" doesn't count, because in llama-swap people write that by hand and may mean "pictures too". The marks `embeddings` and `reranker` count only when the list doesn't say that text comes out. In doubt a model shows.
- **DFlash drafts are left to oMLX's own switch, Hide Helper Models** (owner). oMLX lists them as `llm`. Its status page knows better, but reading it would be code for one brand, and a guess from the name could hide a chat model.
- **Decision models and MarkItDown joined the spec's kinds:** no agent can work with them, and the servers name them.
- **Key missing is a status of its own,** for own servers and cloud: "Key not valid" was wrong when none was typed. Only for a provider that refuses (401 or 403) while Sink has no key, so servers without a key work as before.
- **The harnesses' list is made fresh from what the server gave** each time it is asked for, with the filter and the names as saved now, instead of kept from the last check.

## File names in a reply are links (owner, 2026-12-30)

- **The server says which names are files, the screen never guesses.** All names on screen are asked together, and again when a reply ends or Sink sees files change, because agents name files before they make them.
- **A name without its folders counts only when one file fits,** because agents mostly write `player.gd` for `scripts/player.gd`. With several, a wrong file would be worse than no link. A file at the top of the project wins, since its name is its whole path.
- **Not found by a short name:** files in `node_modules`, in folders Git ignores, and in projects of more than 20,000 files. Their whole path still works. Plain words without a dot (`main`) count only at the top (`Makefile`).
- **Only in replies,** not in the user's own messages and not inside code blocks.
- **While the Code Editor is Off the names are grayed out** like every other file link (`CHAT.md`, "Links").
- **A `%20` in a file link is read as a space on the computer too,** as the phone already did.

## Where Sink goes (owner, 2026-12-31)

The direction only; how each part is built is open. The ideas and the order: `SINK-STATUS.md`, "What's next" and "One Sink in three parts".

- **One Sink, never several versions.** Core, the Workspace and the page are its parts, and the person chooses where the Workspace runs: in Docker (recommended) or directly on the computer. Several versions would mean fixing every fault several times.
- **Someone with one computer never sees anything about several.**
- **Delegation comes before Sink without Docker.** It lives in Core and the other changes the Workspace, so neither waits for the other. Where they meet, `DELEGATION-IDEAS.md` has two rules.
- **Several users in one Sink: not now, but don't wall it off.** No new thing should make it needlessly hard later, and nothing extra is built for it.

## Short rules (2026-12-30)

- **One short rules file and pages beside it,** because newer models work better with few rules and with details they open when they need them ([Anthropic, 2026-07-24](https://claude.com/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models), read 2026-12-30). The test for each line: would something go wrong without it?
- **Plain links, not Claude Code's skills or rule folders:** Codex and other agents must be able to read the same pages.
- **Old wording is kept in `docs/history/OLD-RULES.md`,** not only in Git, because its reasons are worth finding.
- **Status is a page, not a diary.** Every change used to add a full report to `SINK-STATUS.md`, which grew to 120,000 words that every agent was told to read first. Now it holds the plan and the lists; finished work gets a few lines in `docs/history/`, and the report stays in the pull request.
- **Only replaced decisions leave this file,** and only when it was clear that they are replaced. When in doubt a decision stayed here.

## Icons stand in the middle of a narrow Sidebar (2026-12-30)

- **The spec changed:** icons start at the top left, but in a Sidebar or Right Bar too narrow for its Panels they now stand in the middle across, the gear too. The owner reported them as off center; the coordinating agent chose this, and the owner sees it with the pull request. Align still wins, and only a direction someone chose is saved, so an untouched section follows the width.
- **"Too narrow" is the bar's own width,** not that of a section in it: a wide bar split into small sections keeps its icons at the left, and Edit Layout mode moves none.
- **Dockview's frame is never smaller than 100 by 100,** with no option for it (8.11.1, the newest, read in its code on 2026-12-30). In a narrower Sidebar everything was drawn wider than the Sidebar. `DockGrid.tsx` sets that minimum to 0 through a private field; `web/test/narrow-bar-icons-browser.mjs` fails if a new Dockview changes it.

## Two older choices of the owner, written down late (2026-12-30)

They stood only in private notes.

- **What Sink is for:** open source, everyone runs their own copy, donations at most. Sink isn't hosted for others and nobody is charged (December 2026).
- **Any agent may set up another harness,** for example Codex installing an MCP server for Claude Code (2026-12-07). The walls stand between Sink's secrets and all agents, not between the harnesses.

## The newest settings win (2026-12-29)

- **When a save's answer and the live connection disagree, the live connection wins:** it keeps the order in which Sink saved. The answer is shown only when no change came in while the save was running, so a save also shows without a live connection.
- **No number on every saved version of the settings:** it would change what is saved and exported, and the live connection's order is enough.

## Claude Code gets its own standard instructions (owner, 2026-12-30)

- **Sink asks the Agent SDK for Claude Code's own system prompt** (`systemPrompt`, preset `claude_code`), with nothing added. Left out, the SDK sends a minimal prompt without the safety rules, so Claude Code didn't run as its maker ships it ([Anthropic's page](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts), read 2026-12-30; Agent SDK and Claude Code 0.3.358 / 2.1.358). Nobody had chosen that.
- **Claude Code's own memory comes with it** and stays on, as in the Terminal. It writes in its own folder in the agents' home; Claude Code's setting `autoMemoryEnabled` turns it off.
- **Older chats keep the instructions they began with until they are compacted.** That is Claude Code's own way. Its `snapshot: false` would change them at once, but then every request builds the prompt anew, the saved prompt cache is lost, and Anthropic advises against it.

## Licenses (2026-12-29)

- **The notices are made from what the build really puts into the page,** and from everything those packages need, because some (Mammoth) come with others' code already inside. A list kept by hand would go out of date.
- **A test holds the list of licenses that fit** (`server/test/licenses.test.ts`), over the packages the images ship. No new package was added for this.
- **Our own DuckDNS file instead of asking the add-on's makers:** an answer can take long, and the file only connects Caddy with the DuckDNS library, which is MIT. It reads one value, the token; that is all Sink's settings use.
- **The Claude Agent SDK is downloaded as one file with a known fingerprint,** not with `npm install`: that would run npm in Sink's own box and bring packages Sink doesn't need. The SDK's main file works alone (tried). It is unpacked again at every start from the checked file.
- **Not the SDK version that belongs to the installed Claude Code:** Sink would run a library in its own box that nobody tested with it, and could know no fingerprint for it. Anthropic lets the SDK start a separately installed Claude Code ([docs](https://code.claude.com/docs/en/agent-sdk/typescript), `pathToClaudeCodeExecutable`), but gives no list of versions that fit each other. An older Claude Code ignores newer features.
- **When the SDK gets a new version,** `CLAUDE_SDK` in `sdk-download.ts` gets the version and fingerprint from `package-lock.json`; a test fails until they are the same.
- **No empty issues, only the two forms** (`blank_issues_enabled: false`), so that a report says at least what happened and what was expected. Only those two are required; a form that asks for too much keeps people from writing.
- **The README has no install commands,** only the link to `docs/INSTALL.md`, so there is one place to keep right.

## A box that is still starting (2026-12-28)

- **A lock carries its cause** (`readOnlyCause`), instead of being recognized by its text. Only locks that pass by themselves have one: the harness isn't connected, or its chats could not be read. A turn outside Sink and a deleted harness end their own way.
- **While the box is away a harness is "checking", not "disconnected":** nothing is known of it. A look at it would only wait 30 seconds and fail.
- **What Sink asks by itself waits without a limit; what a person asks waits 30 seconds** and then gets the plain sentence. A request that hangs for minutes helps nobody.
- **The programs on the list are still installed before the box answers** (M5 plan), so no agent works without them. Starting first and installing beside it would be quicker, but an agent could then miss its programs.
- **6 minutes without a list, 12 with one,** before Sink says the box did not start: the box itself gives the list 10 minutes.

## The color down to the iPhone's keyboard (2026-12-28)

- **A focused text field decides the frame's square corners, not a measured keyboard.** The keyboard handling stays as it is. If a field has focus without a keyboard, the frame ends at the screen's edge, where the iPhone's own round corners cut it, so it looks the same.
- **The window's background takes the color only in the Home Screen app.** In a Safari tab it could also color Safari's bars. Checked 2026-12-28: Safari 27.3's notes (`interactive-widget` is new there, the layout shrinks to the room above the keyboard) say nothing about what shows behind the keyboard, so this part is an attempt until an iPhone shows it.

## The browser tests on GitHub (2026-12-28)

- **Playwright's own Docker image** (owner said yes, 2026-12-28; Apache 2.0) and not browsers installed on the home server: nothing to set up or keep up to date there. The tests already used Playwright. Newest version on 2026-12-28: 1.66.1; the image and the package must have the same version (https://playwright.dev/docs/docker). Three small things are added in `.github/ci/browser-tests.Dockerfile` because tests use them: a font, Python and unzip.
- **Not a package of Sink:** Playwright is in that image only, not in `package.json`.
- **The home server only:** the VPS has the longer queue, and a screen doesn't depend on the processor.
- **A failed test gets one second try, alone,** because a busy machine is no fault of Sink. The log names every test that needed it.

## A smaller Send button on the computer (2026-12-28)

- **32 and not 28:** 28 with a gap of 6 would have matched the Chat's corner (20), but every button in the row would have to shrink and move closer together. 32 is the size of the buttons on the left, and fits the corner the box already has.
- **A size of its own (RC):** size R (37) is also Steer on a queued message and the Edit Layout buttons, which stay as they are.
- **The left buttons keep their 36 tall click area:** the row is 32 tall and they reach 2 px past it, above and below.

## The https box (2026-12-28)

Looked up on 2026-12-28: Caddy 2.11.9 ([automatic HTTPS](https://caddyserver.com/docs/automatic-https)), its add-ons for [DuckDNS](https://github.com/caddy-dns/duckdns) 0.5.0 and [Cloudflare](https://github.com/caddy-dns/cloudflare), Caddy's [Docker image](https://hub.docker.com/_/caddy), Dockhand's source (it hands `COMPOSE_PROFILES` on to Docker).

- **A box in Sink's own compose file, off by default, instead of a page of commands.** Caddy's own image has no DNS add-ons, so everyone would have to build one, and the owner's VPS is run from Dockhand. In the same stack Caddy reaches Sink directly, so Sink's plain port can stay closed.
- **The certificate by DNS,** the standard way for an address that isn't on the internet. Caddy's own certificates were the other way: no outside service, but every device must be told by hand to trust them.
- **DuckDNS and Cloudflare only.** One free service and one for own domains. Each more is one line in the `Dockerfile`, one in `docker/https.Caddyfile` and one in `docker/https-start.sh`.
- **Licences:** Caddy, xcaddy and the Cloudflare add-on are Apache 2.0, and the library that talks to DuckDNS is MIT. Caddy's small DuckDNS add-on (one file) has no licence file at all (checked 2026-12-28), though Caddy's own download page hands it out. It is fine for building it yourself; before Sink's images are public, its makers have to be asked (Parked list; replaced on 2026-12-29 by a file of our own, see "Licenses"). All of it is in the https image only. The owner said yes to Caddy with DuckDNS on 2026-12-28.
- **It looks the name up at public DNS servers** (1.1.1.1, 8.8.8.8), as Caddy's Cloudflare add-on advises for private networks with their own DNS.

## Thinking open has three choices (2026-12-28)

- **One setting with three choices** instead of a second switch: two switches could contradict each other.
- **The saved name stays `thinkingOpen`,** and its old On and Off are still read, so nobody's choice or exported file is lost.
- **Thinking opened by hand while it is written stays open** when the agent moves on: a click wins over the setting.

## The server's LiteLLM settings count once (2026-12-28)

- **They fill in a provider at the first start, and from then on Settings decides,** as Open WebUI does with many of its server settings (its docs, read 2026-12-27). This replaces the audit 2026-12-07 finding 24 choice (**Send key…**): the owner dropped that question on 2026-12-16, and **Keep the key?** covers the same danger for every provider.
- **An older Sink's marks are read once,** to keep the provider's id and to copy its key only for an address that had its yes. After that they are gone from the saved settings.
- **Reset all settings keeps providers as they are,** also this one.

## Which Sink is a release (2026-12-29)

- **The name of the image says it, not the image.** A release builds nothing: the image of `edge` gets the names `latest` and `1.4.0` too, so inside it nothing differs. The compose file hands Sink the name it used. Only the Release button gives out those two names.
- **Not by asking GitHub** which commit a version has: that needs the internet and the switch for updates.
- **Not known means the build is shown.** Never the other way round.

## "What's new" after an update (2026-12-30)

- **Sink remembers what was shown, not each browser** (`notes-seen` in its data folder): a new browser can't tell a new Sink from an updated one, and closing it once should be enough.
- **Three points the owner left open, taken the simplest way:** it shows on the phone too; who skipped versions sees all of them in one window; a new version's notes before the update stay on GitHub.
- **A used Sink without that file counts as 0.1.0,** the first public version: seeing a note twice is better than missing one.
- **The notes are `CHANGELOG.md` inside the image,** not fetched from GitHub: they fit the version that runs, and work without internet and with **Check for updates** off. So a pull request that changes that file runs the image check.

## Sink in the title strip (2026-12-28)

- **Window Controls Overlay,** the browsers' own way for this (`display_override` in the web manifest; MDN and Chrome's docs, read 2026-12-28). Only Chrome and Edge have it, and only the user can switch it on. No package.
- **The room follows from where the window's buttons are,** which the browser tells (`getTitlebarAreaRect`), never from the name of a system: left on a Mac, right on Windows and Linux.
- **One top row in the page's color, and every Container under it** (owner, 2026-12-28, picked from two looks). Chrome paints a solid box behind the window's buttons and behind its menu, both in the `theme-color` of the page, never transparent (its source, version 162: `web_app_frame_toolbar_view.cc`, `browser_frame_view_mac.mm`, `app_browser_controller.cc`). Any other look shows a box in some state.
- **The row is 44 px high,** the part of the Top Bar its Panels fill, or as high as the browser's strip if that is higher. What stands in it is in its middle; the owner wanted it lower instead of moving the buttons down.
- **The same row in every window, with the Top Bar across it** (owner, 2026-12-28, picked on a card). First only the installed app had it. One look needs one way to place things: the Top Bar is above the other Containers in the page, not between them.
- **The Top Bar can't be hidden** (owner, 2026-12-28, picked on a card). The row stays anyway for the buttons, so hiding only emptied it. `hideable: false` in `CONTAINER_CONSTRAINTS`; a layout saved with a hidden Top Bar shows it again. Off stays in Settings, and gives a browser tab the height back.
- **Breadcrumb and View may take half of the Top Bar** instead of 384 px. Not all of it: some empty space must stay to move the window by.
- **While a dialog is open, `theme-color` is the page's color with the dimming over it.**
- **What stands in the row is 3 px lower than a Mac's buttons.** Exactly in line, the Top Bar's Panels would touch the window's edge or be cut off.
- **Only boxes that stand on the window say "don't move it here"** (2026-12-29), never buttons, links or rows in general, and nothing takes it over from the box around it. The browser takes the whole box of whatever says so, also where a list cuts it off, so scrolled content made dead places in the row. In Chrome 159 the value for "nothing said" is `initial`: `app-region: none` is read as `no-drag`.
- **A double-click on the row is left to the computer** (2026-12-29). The browser hands it over; a web page can't zoom its window itself, and Sink doesn't imitate it.
- **A bar that shows by itself keeps 8 px of the window's edge free,** because the pointer reaches nothing in a place that moves the window.

## Git watches the whole repository (2026-12-27)

- **Node's own recursive watching,** as File Explorer uses already, and no package. Measured on Sink's own folder with its packages (3,900 folders, 45,000 files) and Node 24, the version in the boxes: 0.2 seconds to start, one system watch per folder (the usual limit is far above that).
- **Git itself says what it ignores** (`git check-ignore`), once per burst of changes. No list of folder names of our own.
- **Git's own folder** keeps its separate watches, because most of what changes in it (objects, locks) says nothing new.

## Requests of agents: what is on the screen counts (2026-12-27)

- **The shortcuts never fall back to a request that isn't on the screen,** not even when it is the only one: a yes to a command nobody read is worse than a key that does nothing.
- **Half-filled answers stay in the page's memory,** never in the browser's storage or on the server: a question can ask for a password.
- **The page makes the notice from the request itself.** The second message about it, from the server, is gone. The phone's push messages are a separate way and didn't change.

## Saving names the version it goes over (2026-12-27)

- **Every save tells the server which version of the file it knew,** the person's own Save too. Before, only Auto save did, and Save went over everything. VS Code asks in the same way.
- **Keep my changes means "over the version you told me about":** the editor takes that version's date as the one it knows. No switch says "over anything".
- **One list of wishes for each page** (`shared-watch.ts`): Panels add what they want to hear about and take it back. The message to the server for files (`watch_files`) now holds files of several projects.

## Time for a silent local model (2026-12-27)

- **The gateway's own request instead of Node's `fetch`** (`server/src/patient-fetch.ts`): `fetch` gives up after 5 minutes of silence and can only be told otherwise with a package (undici). Node's own `http` has no such limit. It answers as `fetch` does, so nothing else in the gateway changed.
- **Each harness's own setting where there is one,** for local models only: Claude Code `CLAUDE_STREAM_IDLE_TIMEOUT_MS`, `API_TIMEOUT_MS` and `API_FORCE_IDLE_TIMEOUT` (its docs, read 2026-12-27; 30 minutes is the most one of its timers takes), Codex `stream_idle_timeout_ms` (its source, read 2026-12-27). A cloud provider keeps the 5 minutes: silence there means a dead connection.
- **A sign of life for the rest** (`server/src/sign-of-life.ts`). Pi 1.12.0 reads `httpIdleTimeoutMs` only from its settings files, and Sink never writes into those. A comment line is what the standard for streamed answers (SSE) gives for this, and readers skip it. It adds nothing to the request and nothing to the answer's words.
- **What it costs:** after 4 minutes of silence Sink has said "200" for the model. If the model then fails, the error comes inside the answer, in the format's own way, instead of as an HTTP error. After 30 minutes the signs stop and the harness decides.
- **Write message in Git** keeps its own 3 minutes: that limit is on purpose.

## Each open file in the Code Editor has its own state (2026-12-27)

- **The editor's usual way:** CodeMirror keeps a document's undo steps, cursor and folds in one state object, and another document is another state (checked 2026-12-27: its author [recommends one state per file](https://discuss.codemirror.net/t/preserving-state-when-switching-between-files/2946)). Sink had one state for all files and put each file's text in as an edit, so undo went back into the file before.
- **The state is kept with the open file, not with the Panel,** and only in this page's memory. It goes when the file is closed.
- **A change from outside** (reload from disk, a solved conflict) is one undo step of its own and replaces only the part that differs.
- **Back and Forward** go to a line only when one was asked for. Otherwise the file shows where it was left.

## Old turns rest only with their real height (2026-12-27)

- **The standard way, `content-visibility: auto`,** and no list that takes old turns out of the page: the browser's own Find, selecting text across turns and screen readers keep working, and no package is needed.
- **Never with a guessed height.** The usual advice is to guess a height for what wasn't drawn yet. Safari holds the place while something above changes only since version 27 (Apple's release notes, read 2026-12-27), so a wrong guess would make older ones jump. Every turn is drawn once, as before, and then rests with the height the browser remembers.
- **The newest turn never rests:** its height is the one that changes.
- **Windows opened from a turn belong to the page, not the turn** (Undo turn): a resting turn draws only inside its own box.

## A long chat draws only what changed (2026-12-27)

- **Texts and code blocks ask for the settings only,** not for everything Sink knows, and a turn no longer gets the whole session: that holds the draft, so each letter was news for every reply.
- **A long reply is cut after whole blocks** (a paragraph, a list, a table), at about 1,500 characters, never inside one. A document whose own HTML is drawn, such as a README, isn't cut: a tag may open in one block and close in another.

## Only the person's own move stops auto-scroll (2026-12-27)

- **The distance to the end is no sign of who moved.** A larger limit than 56 px would only have made the fault rarer: a reply can grow by any height between Sink's scroll and the browser's word about it.
- **What counts as the person:** a scroll up by wheel, finger or key, a move up with the pointer held, and a place that went up while nothing in the box had changed since the last picture. That last one is for Safari's scrollbar, the browser's own Find and screen readers, which send nothing else.
- **What Sink does itself says so:** Find and the jump to a step leave the end openly, instead of being recognized by their distance.
- **Opening something at the end stops following when it doesn't fit.** The end would otherwise pull away what was just opened. Sink knows these buttons by the standard mark for them (`aria-expanded`), which screen readers use too.
- **No package:** the usual ones for this (such as `use-stick-to-bottom`) would be a new one, and wouldn't cover the Steps Panel's and Find's jumps.

## The page mixes the harness tint, not Sink's code (2026-12-27)

The tint is 16% harness color in the theme's Panel color (26% for the phone's slider track). It is written as a CSS mix with `--surface-2`, not as a finished color, so nothing has to notice that the theme changed. The theme is put on the page before anything reads its colors (`store.tsx`), and what draws with colors (diagrams) draws again when the theme changes.

## The x of a Tile (2026-12-27)

- **It hides, it never removes.** Hidden Tiles already keep their place and size, so the x is the View entry's switch in another spot. JetBrains apps do the same: Hide in a window's header, and its icon brings it back.
- **A Floating's x used to remove it,** and a second button hid it. Two kinds of x would be a trap, so there is one x that hides. Removing a whole Floating moved to Edit Layout, next to Remove Tile.
- **How the corner is kept free:** the section sets `--sink-close-room` on a Panel alone in a Tile, and each Panel's top row leaves that room (`CLOSE_ROOM` in `panelPadding.ts`). Everywhere else it is 0, so nothing moves in the Sidebar, the Right Bar, a Floating or on the phone. With tabs, the x sits in the tab row.
- **The Chat has no top row.** For a day it got one of 34 px in a Tile, for Find and the x. Since 2026-12-28 its text goes up to the top edge instead (owner), and both buttons have a round backing (`sink-over-text`) in the Panel's color, a little see-through (not blurred any more, see "No blur over what scrolls"). Every Tile's x has it, so no Panel is a special case; it can't be seen while nothing is behind it. The room stays above a chat's first message, and at the top of the Chat's other views (a new session). **Back to chat** with its title stands in one row with both buttons, in a helper chat and on a subagent's page (owner, 2026-12-30); Find opens under that row. The name of the chat that asked stands in quotation marks (an agent's choice, not the owner's), because it is often that chat's first message, and "Asked by Please ask…" read like one sentence.
- **No two x's side by side:** Close shell is a trash can now (VS Code uses the same for its terminal), because it ends the shell while the Tile's x doesn't. Preview's Close document moved right behind the document's name, like a file in the Code Editor.
- **The options button uses the same room (owner, 2026-12-28).** In Edit Layout mode it had an empty row above the title, so every Panel jumped down 44 px. It now sits where the x sits, in every place, and the room is still called `--sink-close-room`. What doesn't fit beside it is cut off, never under it.
- **No x** on a Tile too small for its Panel (it shows icons), and on Settings and Edit Layout, which are only a button.

## No blur over what scrolls, on the computer (2026-12-30)

- **Why:** the owner saw a large part of the window get lighter for a split second while an agent wrote: three times in a day, in the app installed from Chrome on a Mac, and the same in another web app while scrolling a list. Chrome on Macs with a fast screen (reported at 120 Hz) can lose parts of the window for a frame or so while something scrolls under or beside a `backdrop-filter` that is drawn straight into the window (Chromium issue 524030512, as described in [t3code 64910](https://github.com/pingdotgg/t3code/pull/64910) and [mindroom-chat 1622](https://github.com/mindroom-ai/mindroom-chat/pull/1622), read on 2026-12-30).
- **In Sink** only Find and the x of a Tile had one on the computer, since 2026-12-28, and Chrome 159's own record of its layers shows both drawn straight into the window. They have none now.
- **What a screen recording showed (2026-12-30, a 120 Hz Mac):** one frame was wrong. In one rectangle the Sidebar, the Top Bar, the Right Bar, Find and the x were missing and the page's own color showed; the Chat's text and the message box stayed. The rectangle is exactly the smallest one around everything that was moving (the spinners and the bar in Agent Activity), so it is the part Chrome was redrawing. Sink draws nothing of that size or place. Nobody was scrolling: the spinners are enough.
- **Likely, not proven:** the flash can't be made on the Linux machines Sink is tested on. In mindroom-chat's test scene it was gone with every blur off, which is what Sink does now. But Chrome's code (`ca_layer_overlay.cc`, read on 2026-12-30) leaves its fast way of drawing for other reasons too, so if the flash comes back, the next step is `will-change: filter` on the page, only in Chrome on a Mac.
- **Not taken:** `will-change: filter` on the whole page, as those two projects do. It keeps the blur, but costs graphics work all the time while something moves, for a blur of 30 px that is hardly seen. The phone keeps its frosted bars.

## Save in Edit Layout always saves (2026-12-30)

- **What went wrong:** with one window open, Save could say "The same part of the layout changed on another device", again on every press. Dragging a divider and showing or hiding apply at once, to the saved layout and to the draft, but not to the copy of where the edit started. After a Panel had moved next to it, the same drag gave other numbers in each, and Save took the window's own change for another device's.
- **Now** `applyLiveChange` puts such a change into the start and the draft alike, so only another window's changes differ. All of them come through one door, `updateLayout`, also showing the Chat when a session opens.
- **A real clash** (two windows moved the same thing) no longer refuses the Save: the last Save decides, as LAYOUT.md's "without asking anything" and Group 5 say. The refusal had no way out but Exit, which drops the edits. The cost: the other window's arrangement is replaced without a word.

## Panels that open without being placed first (2026-12-27)

- **Why:** people added the Code Editor and Preview to their layout only so that opening a file wouldn't give a message. VS Code and JetBrains apps open them without being asked to place them first.
- **Where:** a new Tile across the whole side of the main area (35% of it), not half of the Chat's own Tile: next to a narrow Chat, half would be too small to read. Each Panel says its side in `PANEL_REGISTRY` (`opensAt`).
- **The new Tile's id follows from the Panel** (`tile-preview`), not from chance. The same opening runs on the saved layout, on Edit Layout's draft, and again after another device saved; with a random id it would be another Tile each time.
- **Opening is no edit:** Save in Edit Layout takes out a Panel that only opened meanwhile, compares the edits, and puts it back. Otherwise a file opened on another computer would stop the Save.
- **A Container that is Off stays Off,** and its Panels stay in it. The grayed-out action now names the Container.
- **Composer:** "Go to composer" and Ask Agent use the Composer Panel only when it has a place. Otherwise they use the Chat, as before.
- **Documents always open in Preview, code in the Code Editor,** while both Modules are On. Before, a Panel without a place made the other one take the file.

## Nothing turns while Sink waits for the owner (owner, 2026-12-27)

- **The approval sign wins over the working sign** in every list and on every tab: a turning circle says "wait", and here the owner is the one to act. A project with a second chat that really works still turns.
- **The reply's work line says "Waiting for your answer"** and stands still. Its time goes on, because the turn does.
- **Pi's card says what Pi wants, by the tool's name.** The command or file under it stays exactly as the add-on wrote it (SINK-04), and so does a title that isn't the add-on's usual one. Checked with `@pi-kit/permissions` 0.5.0, the newest (2026-12-27).

## A refused key at a server that lists its models to everyone (owner, 2026-12-27)

- **Two refusals, not one.** Sink already asked the Responses API with an empty question. Some servers answer 401 for every address they don't have, and a false "refused" would take a working provider away. So after a 401 there, Sink asks `chat/completions` with an empty question too, and only a second 401 counts. No model runs and no tokens are used. A 403 doesn't count: it can mean that the key may not use this one thing.
- **The owner's choice of 2026-12-14 stays** for a server that refused nothing.
- **Pi's chat says what to do.** The server's own words stay in the message. The same words show after a reload; the provider's name used to disappear then.

## No model by chance from a cloud provider (owner, 2026-12-27)

- **Only a cloud provider's list is meant.** An own server's first model is taken as before: it costs nothing, and local chats start without a click.
- **The newest chat's model comes next,** so someone with only a cloud key chooses once and not in every new chat. The owner chose that model, so it is no chance pick. The default saved in Settings → Models still goes first.
- **Send opens the list instead of being gray,** and the message stays in the box. The server refuses a message without a model too, in plain words.
- **Search from 12 models on:** a short list is read faster than searched.

## The first screens of a fresh Sink (owner, 2026-12-27)

- **Every empty "No project open" place offers New project,** and only that: a fresh Sink has no folder to open. **Open folder** stays in the **+** and in the Breadcrumb's list, which now has both.
- **The server refuses the folder of all projects too,** not only the window. One that was opened before stays a project: taking it away would take its chats along.
- **A new chat leaves the default harness only while that one can't work,** never while Sink still looks at it. The setting isn't changed, so the default one is back by itself. A local server that is away doesn't count as "can't work": its models stay, shown as offline.
- **For Claude Code and Codex without a model the button leads to Harnesses, for Pi to Providers:** the first two are mostly used with a plan's sign-in, Pi has none.

## Sink doesn't explain what a harness is (owner, 2026-12-27)

- **No line under each harness in Settings, and no list of names in the Blank Chat.** The stranger's look proposed both (finding 4, `docs/WORK/STRANGER-LOOK.md`) and the owner said no: someone who installed Sink, did all the steps and chose to use Sink in the first place knows this already. `docs/INSTALL.md` keeps its table. Don't propose it again.

## The show/hide buttons stand at one spot (owner, 2026-12-27)

- **One set of buttons that belongs to the window,** instead of one each in the Sidebar, the Top Bar and the main area with margins made to match. It can't drift apart again, and a pressed button keeps the keyboard's focus. What lies under them leaves room.
- **In line with the Top Bar at its usual height,** also when someone makes the Top Bar taller: staying put was the wish.
- **HEAD is left out where Claude Code's chats are read,** not on the screen, so the tree, the Top Bar and the phone all agree. Claude Code writes HEAD both for a folder that is no Git repository and for one that stands on a single commit; Git allows no branch of that name.

## Agents can ask for a change of Sink's look (owner, 2026-12-27)

- **The owner's decision:** "do it right away", after a tester attached a theme and Codex could not apply it. Until then agents only read.
- **A command (`sink-settings`), not one more tool.** A tool's description stands in every chat, which costs a small local model the most. The command is explained in the help pages and works in every harness with a shell. It is Sink's own way, like `sink-install`. Checked on 2026-12-27: Claude Code 2.1.358, Codex 0.180.0, Pi 1.12.0 and dsh 0.3.0-rc.5 have nothing for an agent to change the app around it. MCP has a standard way to ask the user (elicitation), but each harness shows it its own way, and it couldn't be kept apart from what a harness may approve by itself.
- **A fixed list of nine settings and theme files.** They only change how Sink looks. What decides what an agent may do, or what the owner is told, can't be asked for at all.
- **An attached file is found by its name.** Claude Code and Pi get the words of an attached file, not a file. A model that wrote 50 colors down again could make mistakes.
- **Undo shows in Sink's own colors and font,** because the change can be a theme nobody can read.
- **One place for both commands' questions** (`server/src/owner-questions.ts`), taken out of `package-requests.ts`, so they follow the same rules.
- **Chats that may not ask other agents get one tool, `sink_help`.** Codex tells its model what a server says about itself only when the server has a tool (tried with 0.180.0).

## Harnesses that aren't installed are hidden (owner, 2026-12-27)

- **One question for all lists** (`showsHarness` in `shared/src/harness-status.ts`): installed, or not known yet. Without the second part every harness would be gone for a moment each time Sink starts.
- **Hidden, not deleted:** saved models, roles and dsh rows stay in Sink's settings, so Install brings them back.
- **A removed harness with chats keeps its row in the tree,** because its chats must stay readable. It has no **+**.
- **The explanation in Settings → Models names only installed harnesses** ("Codex and Pi then offer thinking levels"), so it doesn't speak of a program that isn't there.

## A helper knows that it is one (owner, 2026-12-31)

- **Said where Sink's other sentences for agents stand** (`instructions` in `helper-chats.ts`), not added to the task: the task stays word for word what the asking agent wrote, in the chat and for the model.
- **First, before Sink's help and `sink-install`:** Claude Code cuts what a server says at 2,048 characters ([reported](https://claudeissues.com/issue/39106-docs-mcp-docs-do-not-mention-the-2kb-cap-on-tool-descriptions-and-server-instruc), looked up 2026-12-31; its docs on MCP don't say it).
- **"If you can do the work well without it",** and not for permissions: a helper should not guess what matters, nor find a way around an approval.
- **An added agent may not show it to its model;** that is up to the agent. Claude Code, Codex and Pi do (`server/real-agents/`).

## Log out on the computer (owner, 2026-12-26)

- **Settings → General has Log out,** beside the signed-in devices. This replaces the earlier decision that only the phone has one: strangers may sign in on a computer that isn't theirs, and a sign-in lasts a year. It asks nothing first, as on the phone: a mistake costs one sign-in.
- **Uninstall on the card of a harness Sink installed, Delete on an added one.** The spec says Uninstall. An added agent is only a name and a command in Sink, so nothing is uninstalled.

## Helpers have names (owner, 2026-12-31)

Seen with a local model: it wrote to a brand-new helper "your districts are integrated, excellent work". An earlier helper could be asked again only by its long id, its chats were all called "You are Worker…", and nothing said that a helper was new.

- **A name that is taken starts nothing,** instead of quietly going on with the earlier helper: Sink can't know which of the two was meant, and the agent hears both ways at once, before anything is used up.
- **The agent's name is kept apart from the chat's** (`HelperMark.name`, `customLabel`). When the owner renames the chat, the agent still finds it by the name it knows, and by the owner's.
- **The name is not required.** An agent that leaves it out gets its helper as before; a further task can still name it.
- **"This helper is new" stands before the helper's reply,** so nobody takes it for the helper's own words. The first two lines of the answer stay as they were, because the screen finds the helper by them.

## A helper's permission mode is the owner's setting, not the asking agent's (owner, 2026-12-27)

- **A setting, not a word in the chat.** An agent that could name the mode could also free itself through a helper. Asking the owner each time would make it safe, but is more to build and more to answer.
- **A chosen mode that can't be had stops the helper.** In a chat the owner sees that the mode changed; a helper starts unseen, and Codex's default without its sandbox is full access.

## "Same as the main chat" for helpers (2026-12-30)

- **A choice, not the new default.** As the default, an update would give the helpers of every chat in Bypass the same freedom without anybody choosing it.
- **Four steps of freedom compare the harnesses** (`FREEDOMS` in `connectors/types.ts`: look, ask, edit, everything); each connector says which its modes are. A mode in between counts as the lower one, so Claude Code's Auto, whose check only Anthropic does, gives no other harness everything. An added (ACP) harness only names its modes, so Sink guesses nothing there.
- **Codex gets Untrusted for every main chat that isn't free.** On request runs commands in its sandbox without asking, and without a sandbox (Docker) nearly everything. OpenAI's docs call Untrusted retired in its settings file; Codex 0.180.0 still takes it the way Sink gives it, and asks before commands and changes (tried 2026-12-30). When it goes, such a helper is refused, never started freer.
- **What the running reply may do counts** (2027-01-01), not a freer mode that waits for the next one, as in Codex. A stricter one counts at once: whoever picks it wants less now.
- **Pi's rules file counts too** (2027-01-01): when its `defaultMode` is `allow` or missing, Pi asks for nothing it has no rule for, so a chat that has to ask gets no Pi helper, and the agent is told why. Sink doesn't change the file and has no stricter mode to give. For a Pi chat that asks for a helper the file makes nothing freer, because its single rules can still forbid things that another harness wouldn't know of. Rules for single tools aren't compared, as with Claude Code's own allow rules.
- **A helper asked again follows anew,** or a main chat the owner made stricter would go on through a freer helper.
- **Allow everything while Pi works: Sink answers the add-on's questions with Allow once.** Pi loads the add-on that asks only at its start, and starting it anew would cut off the reply. What Pi's rules deny stays denied until the next message.
- **The message box says when a permission change waits for the next turn** (its first sentence in the words of the owner). Each harness marks the modes that wait (`fromNextTurn`); without a mark Sink says nothing, so it never claims a wait that isn't there. The turn keeps the modes it started with, so the line goes by itself when you change back or the turn ends. It stands above the text, where the box's other warnings are (owner, 2026-12-30), and inside the box because the box's bottom edge must not move.

## Claude Code is always started ready for Bypass Permissions (2026-12-27)

The other way was to end the program and start it again in Bypass. That can't work in the middle of a reply, and Claude Code has an option for exactly this. The mode a chat starts in stays its own, and only the owner's pick changes it.

## Docker's logs have a limit in the compose file (2026-12-26)

Docker's usual way of keeping logs never throws anything away. The report proposed a note in the guide. The limit is in `compose.playground.yaml` instead, because nobody reads about a full disk before it is full. It uses Docker's own `local` driver, which Docker recommends and Docker Desktop uses already: 5 files of 10 MB for each box. `docker compose logs` works as before.

## Reliability, 1 of 4 (2026-12-26)

- **Sink still refuses to start when one of its own lists can neither be read nor copied.** The audit suggested opening without the less important ones. But a Sink without its drafts or kept chats looks as if they were lost, and other parts (such as deleting unused attachments) count on complete lists. The cause is nearly always one wrong owner or a full disk, so the start script repairs the first and the log explains both.
- **A damaged `session-secret` is not replaced by itself.** Whatever damaged it may have damaged more, so a person should look first.
- **A draft that couldn't be saved stays in memory,** unlike other refused changes: it is what the person is typing, and saving it later is what they want. The same goes for what Sink itself knows of a running chat (working, waiting for approval).

## Reliability, 2 of 4 (2026-12-26)

- **An attachment counts as used when its id stands anywhere in the text of Sink's chats and lists,** not only where a message names it. So damaged files protect theirs too. The price: a file that is only mentioned somewhere stays until that chat is deleted.
- **Files first, then the list.** A chat leaves the list only after its files are gone. Before, a refused deletion left files that nothing showed any more.

## Reliability, 3 of 4 (2026-12-26)

- **What Sink knows is kept and saved later; what a person asked for is refused.** A finished answer can't be had again without running the agent again, so it waits in memory. A new message, a new name or a setting is refused with the reason, because the person can do it again.
- **The computer uses the phone's way against sending twice,** with ids that begin with `desk2-` instead of `phone2-`. The difference matters in one place: a phone keeps its drafts itself, so only a computer's message empties the draft on the server.
- **An id is used again only for the same words, files and harness.** Changed text is a new message.

## Reliability, 4 of 4 (2026-12-26)

- **A project's data is written where it goes before it is taken away from where it was** (`server/src/kept-projects.ts`). A cut-off move leaves it twice, never nowhere. At the start, a chat that is in both places belongs where its project is. A chat that is in one place only is never touched, so a damaged list of projects can't lose any.
- **Auto save tries again only as long as the file is still the one the Code Editor read.** Otherwise the person chooses, as before.
- **Turning Auto save On also saves what was unsaved already.** Before, it waited until the next letter was typed in each file.

## What the big test found (2026-12-26)

- **A turn whose model had to stop before the end is a failed turn with a message,** also when part of an answer came. Added agents (ACP) already worked this way. Sink says it only once Pi has settled, because Pi may compact and try again by itself.
- **Sink doesn't change Pi's compaction settings.** Pi has them only in the owner's `settings.json` and the project's; there is no flag and no add-on call for them (looked up in Pi 1.12.0, 2026-12-26). Compacting for Pi from Sink's add-on would be a second compaction beside Pi's own.
- **Pi's compaction messages keep Sink's own names** (`auto_compaction_start`, `_end`) inside Sink, whichever name Pi uses, so saved chats and the screen stay as they are.
- **The name for commits is Git's weakest setting.** Sink gives its programs a file for the whole machine (`GIT_CONFIG_SYSTEM`) that takes in the real one. So the user's and the project's own settings win, an agent can still set a name, and Sink writes in none of their files. Fixed variables such as `GIT_AUTHOR_NAME` would have won over the user's own name.
- **The address is GitHub's no-reply address** (number + account name), never the user's real one. When several people have a GitHub login in one Sink, nobody's name is used.
- **A Claude Code chat's title** is the user's, then Claude Code's own, then its older summary: the order of Claude Code's own list.

## Phone Settings: one look, and Claude Code's roles (2026-12-25)

- **The phone's toggle is 50 × 30 and its stepper 44 tall,** written in `DESIGN.md` as touch sizes, as buttons T and B already are. About the size of the iPhone's own switch.
- **Titles on the left, not in the middle.** The chat's title is on the left in the design, and four of the other screens had it there already. Only Settings differed.
- **The roles on the phone are Sink's one list, not the phone's own.** The owner asked for one role list (M3); a second one on the phone would bring the confusion back. This replaces the phone-only roles of "Phone Settings and notifications, Step 4" below.

## Six more settings on the phone (2026-12-25)

- **Chat, Model machines and General on the phone are Sink's own settings, not the phone's.** Only what depends on the screen in your hand (appearance, text size, default harness and model, Group by harness, notifications) belongs to the phone.
- **Which notifications a phone gets is saved with that phone's subscription** on the server, because the server sends them while the page is closed. Failed starts Off, as on the computer.
- **One question for Stop all running work and Restart Workspace** (`StopWorkDialog.tsx`) on both, so the phone names the same running work.
- **The phone shows the computer's sign-in part itself, not one of its own.** Whether Claude Code's login may stay once Sink is public is still open with Anthropic; what is decided then holds for both.

## Lists on the phone (2026-12-26)

- **Long names wrap instead of being cut off.** Names of local models often differ only at their end, and a phone has no pointer to hover for the whole name.
- **`text-size-adjust: 100%` for the whole page, not only for the list.** iOS enlarges any block wider than the screen (code too), and Sink has its own text size setting.
- **The chosen row opens in the middle of the list,** so the models above and below it show too.

## After the first stranger test (2026-12-25)

- **Two pages instead of one.** `docs/KEEP-RUNNING.md` is for everyone, `docs/DEPLOY.md` only for the owner's VPS with Dockhand. The mixed page made the stranger pick the wrong lines.
- **The guides never look up a volume by a part of its name.** They use `docker compose` in Sink's own folder, which only knows that copy of Sink. A search for `sink_projects` also found another copy's projects, right before the line that deletes them. Volumes made by `docker compose run` also belong to the copy, so an update gives no warnings.
- **The shell writes the backup files, under `umask 077`.** Before, `tar` in a container wrote them, readable by everyone on the computer, with the keys in them.
- **Sink looks at the harnesses again when another agents' box answers.** Until then it kept showing "Installed" for harnesses that were thrown away with the old box.
- **The first harness installed with Install becomes the default one,** as `HARNESSES.md` says. A harness put there by hand doesn't.
- **Server Stats may be 240 wide instead of 260.** The Sidebar has room for 256 at its normal width, so it always showed icons there.
- **Kept as it is:** Pi asks before it reads Sink's help pages. Pi's rules file is the user's, and a rule that allows `cat /usr/local/share/sink/help/*` would also allow a second command after it. The guide explains the question instead. And Add Panel is by dragging, as in `LAYOUT.md`; the help pages now say so.

## Attached pictures open large (2026-12-25)

- **The large picture is drawn on the page itself, not inside the Panel.** Inside, the Panel's own box put it under the sidebar. On the phone it is drawn inside the phone's page, where its styles are.
- **No zooming or stepping to the next picture.** Not asked for; the picture shows whole, as large as fits.

## Two iPhone bugs in the Home Screen app (2026-12-25)

- **The share sheet, not a new window.** It is the only way that stays in Sink for every kind of file; other web apps ended at the same one. A new window (`target="_blank"`) was described both as a way out and as one that doesn't help.
- **200 MB at most.** The file sits in the page's memory until it is saved, and iOS ends a page that takes too much. The number is a careful guess, not a measured limit. Above it, iOS's own screen stays possible, after a warning.
- **No service worker that keeps Sink's page on the phone, yet.** It would also cover a launch without any connection, but it can show an old Sink after an update, and nothing shows so far that the owner's blank screen comes from there. The launch screen now tells the cases apart.
- **At `http://` a new window after all (2026-12-26).** The share sheet doesn't exist there, and the hidden frame left the owner stuck. A new window is what worked for PDFs on the owner's iPhone. It is second best, not the standard way: that is `https://` with the share sheet. Safari's own address form (`x-safari-https://`) was left out: Safari has a sign-in of its own, and nothing shows that it works for `http://`.
- **PDFs are drawn with `pdfjs-dist`,** which Sink already has for the small pictures of PDFs. Only pages near the screen are drawn, because iOS gives a page little memory.
- **The screen waits for its lists in one place (2026-12-26),** in `App.tsx`, not in each Panel: a Panel can then never say "none" too early. The server's slow look at the harnesses' sessions is a call of its own instead of a shorter wait: any wait would delay every start.
- **Sink's files stand after the launch screen in the page,** moved there by a small step in the build: a browser draws nothing while a style file in the page's head is on its way.

## Big chats open faster (2026-12-25)

- **Compressed with Node's own zlib, for JSON answers only.** The usual way is the `compression` package, which would also do Sink's page; it is a new package, so it needs the owner's OK first. Level 4: nearly as small as level 6 at about half the time.
- **Old saved chats are made lighter when they are sent, not rewritten on disk.** Sink never changes a saved chat for this, and there is no one-time moving step.
- **A photo that hasn't arrived keeps 200 pixels of height,** its largest size. The real size isn't known before it arrives; without that room the text would jump while scrolling up.
- **`raw` is gone from a step's type,** so no harness can fill it again by accident. Events (compaction, limits) keep theirs: the screen reads it.

## The install guide (2026-12-25)

- **Caddy runs as a container on the server's own network** (`--network host`), next to Sink: one command, and Sink's ports stay closed to the outside (`127.0.0.1`). Preview and dsh's page get ports of their own (8443, 8444), because a second program can't open the ones Sink already has.
- **Recovery throws the projects away too.** Files that run by themselves (`package.json`, Git hooks) can sit in a project, and an agents' box that was taken over can't be asked whether they are clean. Work that is only on the server is copied out first, from outside the box.
- **The guide is linked on GitHub, not shown in Sink.** When an agent went wrong, Sink itself is what you may not want to rely on, and the page also works while Sink is stopped. While the repository is private, only people who may read it can open the link.

## Naming a model that isn't offered (2026-12-25)

- **The reason stands apart from the name** ("not offered now", "provider removed"), so a long name is cut short and the reason never is.
- **A Settings row's words keep at least 40% of its width.** One rule for every row, instead of a width for each long picker: rows with a short control look as before.

## What a provider reports its models can do (2026-12-25)

- **A provider's No is shown but reaches no harness.** For Pi and dsh it would change nothing (unknown already means no levels and no pictures). For Codex a wrong No would drop pictures that arrive today, and Sink would refuse them before sending.
- **A Yes to thinking without levels is only shown.** A harness told so offers levels of its own, which the provider didn't list.
- **Off counts as reported only when the list names it.** "Not mandatory" isn't enough: llama-swap says it also when it doesn't know, and OpenRouter's real list names `none` wherever it applies.
- **Each format's list counts for its own harnesses,** as with the reported numbers.
- **Right after a start the last kept list counts as answered, not as offline.** A list is only kept while its key was accepted, and "offline" would be shown for a server nobody has asked yet. The first check decides from then on.

## Guarding the pass-through doors against a malformed request path (2026-12-25)

- **The fix guards each handler, not the crash-guard.** The 2026-12-24 audit found that an unguarded `new URL(req.url, …)` in the Preview/dsh proxy, the model gateway and the short-lived Git door throws on a malformed target (e.g. `//`): synchronously in the proxy and Git door it became an `uncaughtException` and crash-guard shut all of Core down; in the gateway it became an unhandled rejection and the request hung. Each handler now wraps its synchronous URL/routing step in `try/catch` and answers a clean 400 (gateway/proxy) or 404 (Git door). This fixes the whole class (any malformed target), not just `//`.
- **The crash-guard is left shutting Core down on any `uncaughtException`** (fail safe, as decided for finding 11 of the 2026-12-07 audit). With the request paths guarded, a request can no longer reach it; narrowing it was judged unnecessary and riskier. Owner approved the fix 2026-12-25. Detail: `docs/WORK/AUDIT-2026-12-24.md` "Fix applied".

## Version in Settings, and chats Sink can't read (2026-12-24)

- **Version shows the first 7 characters of the commit,** as GitHub shows it. "0.1.0" never changes, so it can't say whether an update is in.
- **A chat file over 128 MB is listed but not shown.** The list reads files part by part, so their size doesn't matter there. Showing the conversation needs all of it in memory at once, on a small server too, so that limit stays. A file that can't be read at all no longer stops the list for the others.

## Allow left, Deny right (2026-12-25)

- **The owner chose the order the harnesses' cards already have,** also for `sink-install`, because the hand is used to it. `Sink-design/SinkApprovalCard.dc.html` shows it the other way round and is out of date there. An added agent's own choices keep its order.

## Who may answer a helper's question (2026-12-24)

- **The agent that asked may answer what the helper's model asks; the owner chose that.** Permissions never: the connector must say that a request is the model's own question, and only Claude Code's is clear enough. Reasons per harness: `docs/WORK/ASK-ANY-AGENT-PLAN.md`, part 7.
- **A tool of its own instead of `ask_agent` with the answer as a task:** a task starts a new reply, an answer goes into the one that waits. One tool for both would make a mistake look like it worked.

## A helper that goes on after it was done (2026-12-25)

- **Its answer is owed again,** so the agent that asked may be woken more than once for one task. The other way, waiting until nothing of the helper runs any more, would never tell of a helper that leaves a server running.
- **A message says which end it tells** (`helperAnswers[].endedAt`), so after a restart Sink knows a told end from a new one.

## A helper's answer wakes the agent that asked (2026-12-24)

- **The owner chose it,** knowing that each wake costs a reply.
- **It goes through the queue's own path,** not a second one, so limits, restarts and "one at a time" hold for it without new rules. It isn't put in the queue itself: there the owner could edit it, and the agent might read the answer meanwhile.
- **"Finished" notices stay as they were:** the owner still hears when a helper is done after the asking chat's reply ended.
- **Old helper chats wake nobody.** Only what is asked from now on is owed, so the first start after the update is quiet.

## The tab's icon isn't the app's icon (2026-12-25)

- **Two pictures and a short script in `index.html`, not one picture with both looks.** Safari doesn't follow light and dark inside an SVG icon (WebKit bug 309949, open on 2026-12-25). Tried in WebKitGTK 2.52: with a `media` attribute on the link it loads both pictures, and a change after the page has opened is ignored. A script in the page's head is in time.

## Close harness and the harness dot (2026-12-24)

- **The connectors' own list of programs tells the news** (`server/src/connectors/running-programs.ts`): every way a program is added or removed goes through it, so no start, crash or idle close can be forgotten. Before, the screens heard of programs only when a reply started (just before its program did) or ended.
- **Close goes by the chat, never by the project.** It took the first program running in the project, so a click could close another chat's.
- **Codex names all chats loaded in its shared program,** also between turns. Else its idle chats could show neither the dot nor Close.
- **"Working" on the Close entry comes from the chats' own signs,** the ones the list shows, so both always say the same. The server still refuses on its own check.
- **The dot means "on" (owner's choice), not "connected".** The dimmed icon and the words on hover say when a harness isn't connected. Settings → Harnesses keeps its connection dot.
- **No Sink setting for Claude Code's 30 days** (owner): `cleanupPeriodDays` in Claude Code's own settings file is the standard place, and a value from Sink would override it. Sink only says in plain words that the conversation is gone. Checked: [Claude Code's docs](https://code.claude.com/docs/en/claude-directory) and version 2.1.358, 2026-12-24.

## No separate lite image (owner, 2026-12-24)

Sink goes public with one agents' box. Without the compilers it would save about 0.3 GB, but many npm and Python packages need them to install, and every version would have to be built and checked twice. A lite one comes only if people ask for it.

## Shorter waits for GitHub's checks (2026-12-25)

- **Notes-only pull requests skip Docker image** (owner OK), with GitHub's own `paths` filter, `.md` files only. The help pages (`docs/help/`) count as code, because the agents' box brings them along. In that filter the last pattern that fits decides, so their line stands last. Checks still runs: unit tests read some notes. Merges to `master` still run both, so the published image always says the newest commit.
- **The unit tests stop after 15 minutes** (owner OK), not the whole job after 30. The slowest good ARM job since 2026-12-20 took 12 minutes in all. The test container has a name now, so that it can be removed: stopping the step may leave it running.
- **Not two jobs at once on one machine:** the image check uses fixed names and ports, and would meet itself.

## M5 part 4: the smaller agents' box (2026-12-24)

- **The owner chose which programs leave** (`docs/WORK/M5-PLAN.md`, B). Python's headers and gnupg stay although they came in with Swift's list: without them, things break that have nothing to do with Swift.
- **Nothing is put on the owner's list by Sink,** also not what left the box. The list is the owner's.

## Pi's model reads what Sink says about its tools (2026-12-24)

- **Through Sink's own Pi add-on, as a section of Pi's system prompt.** That is the way Pi's docs recommend (`before_agent_start`, Pi 1.11.0). Pi doesn't pass on what an MCP server says about itself. Not in a tool's description: the other harnesses would then read it twice.
- **It is the same text the other harnesses get,** read from the same place, so they can't drift apart.

## M5 part 3: `sink-install` (2026-12-24)

- **A command, not one more tool for agents:** it works in every harness, in the Terminal and in scripts, and local models get no bigger tool list.
- **Its address in Core (port 3129, inside network only) needs no pass.** Every program in the box may ask, and asking only makes a question. Core checks the name itself and makes all the owner sees.
- **The mark of the chat isn't a secret.** All agents are one user and could read each other's. A wrong one only shows the question elsewhere.
- **In a chat it is a normal approval without a turn,** so everything that shows approvals (the Approvals Panel, the phone, its push) works, and it outlives the reply.
- **The package on the list answers the question,** whoever put it there. So Allow in the chat and Install in Settings can't disagree.
- **An unknown name is refused in the box only when apt's lists are there.** Without them the owner is asked, and the installation says what is wrong.

## M5 part 2: Restart Workspace (2026-12-24)

- **The helper ends the service, Docker starts the box:** Docker's own restart rule does it, so Sink needs no access to Docker. It starts no program for it, so a full box restarts too.
- **A request already there when the helper starts is ignored.** Otherwise the box would restart for the same request forever.
- **Every start of the workspace service has its own number,** and a restart counts as done when another number answers. A quick restart falls between two of Sink's looks, and a box that merely thaws isn't a restart.
- **"Doesn't answer" shows after 8 seconds of silence,** so one slow answer isn't an alarm. Nothing there at all (no connection) is "starting".
- **The question before it is the one of "Stop all running work"** with other words: one list of what runs, not two.
- **"The Workspace is away" is no longer "the folder is missing".** Questions about a project's folder now fail with the real reason when the Workspace can't be asked.

## M5 part 1: system packages (2026-12-24)

Rules and what was tried: `docs/WORK/M5-PLAN.md`. Choices:

- **A helper that is root, beside the workspace service, instead of `sudo` from the service.** One way with `sudo` on and off. It takes orders only from a file agents can't write, and nothing from the box's surroundings: its home folder is root's, because dpkg reads settings from the home folder, and the box's home belongs to the agents.
- **The list is a file of its own** (`system-packages.json`), like Network's. A list that can't be read is never handed over: an empty one would remove everything.
- **Every change raises a number.** The box's report names the number it is about, so an old report never passes for the state of a new list. "Try again" only raises it.
- **"Part of the box" is what was installed when the image was built,** written down in the image. Such a package is never removed, even when it leaves the list.
- **`--no-remove` on every install,** and a removal is tried on paper first. Nothing the owner didn't name goes away.
- **The list's file is looked at once a second,** instead of waiting for change messages: those don't cross between boxes on every system.
- **Docker gives the box 11 minutes before it calls it unhealthy** (compose, `start_period`), because the first start after an update installs first. A box that is ready sooner is healthy at once.

## Deployment, Security & Auth

- **Authentication & session cookies:** Use `SINK_USER`/`SINK_PASS` (with optional `SINK_USERS` JSON map for multiple users) verified via constant-time comparison and stored in an HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax` cookie (`Secure` when HTTPS/`X-Forwarded-Proto: https`) using an auto-generated persisted `SINK_SESSION_SECRET` when unset — protects all API routes and WebSocket upgrades with zero manual secret setup while supporting per-user saved layouts.
- **Login screen design:** Render a full-viewport `surface-0` centered `360px` flat `surface-3` (`radius-20`) card titled "Sign in to Sink" with Username/Password fields and a full-width main button, with Sign Out in the Top Bar account menu — matches Sink's flat Soft design tokens (`SinkDialog` shell, no borders or drop shadows) since the macOS spec had no login gate.
- **Default WireGuard port (`3088`):** Bind host port `<the VPS's private address>:${SINK_PORT:-3088}:3001` (never `0.0.0.0`) with container internal port `3001` — avoids colliding with LiteLLM (`4000`), dsh (`3080`), or dev servers (`3000`/`5173`) while keeping the container port fixed for healthchecks.
- **HTTP over WireGuard vs Browser Secure Context:** Use the Web `Notification` API and `navigator.clipboard` when running in a Secure Context (`https://` or `localhost`), and fall back gracefully to in-tab `ToastBanner` alerts and textarea-based copy when served over plain `http://` on a private address — ensures approvals and Copy actions never break on WireGuard HTTP while still supporting native notifications if the user puts TLS/Caddy in front.
- **Non-root container execution & process reaping:** Run the Sink server as a non-root user via a Dockhand-safe entrypoint (since batch D step 4: Sink as `sink`, agents as `agent`, started with `setpriv`; before, both as `node` via `gosu`) that creates `/data/harnesses` and fixes volume ownership on first boot, paired with `init: true` in the compose file — avoids root-owned project files, eliminates manual `chown` in Dockhand, and reaps orphaned agent subprocesses.

## Layout, Navigation & Web UX

- **Step 1 panel toggles before Step 2 Edit Layout:** Expose `Chat`, `Steps`, `Approvals`, and detached `Composer` toggles directly in the Top Bar View pill cluster (plus an Approvals icon-popup when the Approvals tile is hidden) — makes every Step 1 panel immediately reachable and testable ahead of Step 2's drag-and-drop Edit Layout mode.
- **Projects volume & folder browser:** Mount projects at `/projects` (`SINK_PROJECTS_DIR`) and provide an in-app folder browser scoped strictly inside `/projects` (preventing path traversal) for New Project and Open Folder, omitting macOS `Reveal in Finder` — replaces native Finder dialogs cleanly while preserving the rule that Remove from Sink never deletes files on disk.
- **Web-safe keyboard shortcuts & Top Bar menu:** Remap browser-reserved shortcuts to web-safe defaults (`Alt+Shift+A` Approve, `Alt+Shift+D` Deny, `Escape`/`Ctrl+Shift+.` Stop, `Alt+N` New Session, `Alt+L` Focus Composer, `Alt+,` Settings, `Alt+↑`/`Alt+↓` Prev/Next Session, `Ctrl/Cmd+Shift+F` Find) and place `Stop all running work`, `Diagnostics`, `Keyboard Shortcuts`, and `Sign out` in the Top Bar — prevents collisions with browser tab/window/address-bar bindings and replaces the macOS menu bar.
- **Minimum tile widths & scrollbars:** Set default/minimum panel widths to Sidebar `276px` (min `220px`), Chat `flex: 1` (min `360px`), Steps `420px` (min `280px`), and Approvals `400px` (min `320px`), with `6px` thin transparent-track scrollbars (`surface-4`/`surface-5` thumb) — keeps multi-tile layouts readable inside a browser viewport without visual chrome clutter.
- **Theme & harness color picker:** Ship Dark `Default` theme (with full Light theme CSS token parity and Rounded/Soft/Square corner styles ready in Settings → Appearance) and use a web color picker with preset swatches for per-harness colors — replaces macOS's native color panel while honoring Sink's dynamic tint/contrast formulas.
- **Capability matrix overflow:** Allow horizontal scrolling on the Settings → Harnesses `Compare capabilities` table if needed (showing columns only for installed harnesses) — resolves the `OPEN-QUESTIONS.md` overflow question cleanly now and scales once Step 3 adds ACP harnesses.
- **Updated build order & responsive phone layout:** Follow the updated `SINK-WEB.md` §1 build order (Step 1 core Chat/Composer/Approvals/Steps/Projects, Step 2 Edit Layout/Tiles/Containers/Floatings, Step 3 dsh + ACP, Step 4 Agent Activity/Plan/Changed Files, Step 5 File/Git/Terminal/Preview/Run/Test, Step 6 Usage/Server Stats/Phone layout) and drop Phone Remote pairing/QR codes in favor of a responsive mobile layout in Step 6 — matches the web-native architecture without pairing friction.

## Harnesses, Models & Step 1 Scope

- **On-demand harness Install / Delete persisted in `/data/harnesses`:** Preinstall zero harnesses in the Docker image; Settings → Harnesses lists uninstalled harnesses under `Available to install` with **Install**, installed harnesses under `Harnesses` with **Delete** (guarded while working or external) and a single **Check for updates** button across all installed harnesses, persisting installs and updates in `/data/harnesses` (`SINK_HARNESSES_DIR`) prepended to `PATH` — matches `HARNESSES.md` and `SINK-WEB.md` §3 with zero terminal setup and full container-restart persistence.
- **Published Pi permission extension over RPC:** Replace Sink's custom `sink-approvals` extension with the published `@pi-kit/permissions` extension loaded per-run via Pi's `-e` flag in `Ask` mode (omitted in `Auto` mode) with zero prompt text injected, while tracking `@tintinweb/pi-subagents` natively over Pi RPC — removes custom approval code and satisfies `HARNESSES.md`'s pure pass-through rule.
- **Generic harness-native permissions popup (no Sink Ask/Auto row):** Remove Sink's synthetic `Ask`/`Auto` buttons from the Composer permissions dock and render every harness's permission groups generically from `capabilities.permissionModeGroups` (e.g. Claude Code's 6 SDK permission modes, Codex's Approval Policy + Sandbox groups, Pi's Ask/Auto modes) in 2-column `SinkButton` grids persisted in `session.permissionModes` — eliminates duplicated mode controls and keeps the Composer 100% harness-agnostic with zero harness-specific UI branches.
- **Consistent new-session model selection & no stale Codex `config.toml` model:** Resolve new-session models consistently across all harnesses using the priority chain Composer selection → saved harness default (`settings.litellm`) → first compatible chat model from LiteLLM, and omit `model = ...` from Sink's managed Codex `config.toml` (always passing the resolved model per thread/turn) — prevents stale default models from overriding the Composer choice.
- **Hide non-chat models from chat pickers and model limits:** Filter non-chat LiteLLM models (e.g. `MarkItDown`, `whisper-*`, embeddings, TTS/rerankers where `isChatModel === false`) out of Composer model pickers, Settings role selectors, and the Settings → Models chat-limits table (showing only a muted hidden count at the bottom) — prevents users from accidentally selecting non-LLM utility models for chat turns.
- **Disable Claude Code server-side auto-mode classifier for LiteLLM:** Set `CLAUDE_CODE_AUTO_MODE_SERVER=0` for Claude Code local LiteLLM sessions — prevents Anthropic-only safeguard beta headers that fail or cause double-request retries against LiteLLM proxies.
- **Claude Code's Auto mode (2026-12-23, Claude Code 2.1.357, [its docs](https://code.claude.com/docs/en/permission-modes)):** Offer Auto per model, only where Claude Code itself says the model has it and the model runs on Claude Code's own sign-in: there Anthropic's server checks each action, and Sink's gateway passes the check through unchanged. Not for models from a provider: nobody but the model itself would check (`CLAUDE_CODE_AUTO_MODE_SERVER=0` above selects Claude Code's older check, which ends on 2027-02-16). The roles in Settings → Models don't matter for it (next line). A chat in Auto goes to Default with a model that has no Auto. When no check is available at all, Claude Code asks the user instead of refusing (`askWhenAutoModeCannotCheck`), without "allow always"; when a check fails, it refuses and says so. If Claude Code falls back to its older check, that check runs on the Sonnet role's model.
- **The model picked for a chat is exactly that model (owner, 2026-12-23):** Claude Code's short names (`opus`, `sonnet`, `haiku`, `default`) follow the roles in Settings → Models, its full names don't (checked with 2.1.357). So Sink asks for the full name (`resolvedModel` in Claude Code's own list) whenever a role could change the short one, and refuses the message when the list doesn't say it. The short names stay while no role is changed, so Claude Code then behaves exactly as when run by hand. Roles decide only for subagents, background jobs and Claude Code's own choices.
- **Warm harness process pooling & accurate cold-start notice:** Pool warm Pi, Codex, and Claude Code processes across turns and sessions in the same project until the configured idle timeout, and show `"Starting <Harness>…"` only when a connector actually cold-starts a process (clearing it immediately on the first streaming delta or step) — prevents redundant restarts when switching harnesses and eliminates stale cold-start notices during live streaming.
- **Claude Code model & role switching:** Populate the Composer model picker from Claude SDK's reported models plus Anthropic-format LiteLLM models and role aliases (`ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`), applying mid-session switches via `setModel()` / `/model <name>` and mapping effort (`low`/`medium`/`high`/`max`) directly to the SDK's `effort` option — gives full control over LiteLLM-routed models without faking unsupported TUI commands.
- **Step 1 tool diffs vs Step 4 Changed Files:** Render colored file diffs inside expanded tool-call step rows (Chat Work Block and Steps Panel) in Step 1 and defer the turn-level `Files changed` summary box and `Undo turn` action to Step 4 — matches `SINK-WEB.md` §1's Step 4 scoping for Changed Files without inventing git-level undo before Step 4/5.
- **Attachments size & long-paste collapse limits:** Cap uploaded attachments at `20 MB` per file stored under `SINK_DATA_DIR/attachments/` (cleaned up on session/project deletion) and auto-collapse pasted text longer than `10` lines or `500` characters (since 2026-12-25: `25` lines or `2,000` characters) into a `Pasted text` attachment card — prevents memory/payload spikes and keeps the Composer compact.
- **Local model server naming (`oMLX` and `Strata`):** Use `oMLX` (Mac) and `Strata` (PC) exclusively and drop all legacy `Sushi` references across UI, settings, and docs — follows `SINK-WEB.md` §5 to match the user's actual local inference hardware behind LiteLLM.

## Audit fixes, Group 3: never losing the owner's work

- **Already fixed when checked (tests added anyway):** SINK-49 (attachment cleanup), SINK-59 (slow preference changes), SINK-60 (late transcript import), SINK-61 (discovery of a removed project), SINK-67 (empty queue edits); and SINK-63 and SINK-70 mostly. SINK-39, 68, 69 and 72 still had holes or weren't wired up; they are fixed now.
- **Queue (SINK-39):** a queued message leaves the queue in the same write that starts its turn; if it can't be sent it stays queued and the user is told. A message queued just after its turn ended is sent at once. Sending from the queue never clears what is being typed.
- **Steer (SINK-70):** the server sends the queue item itself, with its attachments. A steered message is kept in the running turn and shown there as the user's bubble, so it isn't lost from the chat. Steer on a queued message outside a turn sends it as a new message (CHAT.md).
- **Transcript import (SINK-60):** what a harness reports is merged into Sink's session copy and never removes anything from it (PROJECTS-SESSIONS.md). Turns that ran in Sink keep Sink's own record.
- **Drafts (SINK-68, 69, 72):** every chat has its own draft save, retried until it works and also saved when the page closes. Uploads, failed sends and queue edits always go back to the chat they came from. Each session carries a revision number, so an older copy never replaces a newer one, and unsaved text is never replaced by a server copy.
- **A first message that can't be sent** leaves the Blank Chat's draft and no empty session.
- **Damaged data files** are copied aside (`.damaged-<time>`) and reported to the user, instead of being read as empty and then overwritten. A damaged transcript no longer stops Sink from starting.
- **Kept project data:** removing a project with "keep" also keeps its Blank Chat draft, and removing it twice merges the kept sessions.
- **Long pastes** are registered with the server first; if that fails, the text goes into the message itself.
- **Attachments that can't be read** stop the send with a message (Pi dropped images silently; Codex dropped pasted text over 512 KB).
- **`npm test` builds the shared package first**, so tests never run against stale types.
- **Server start-up is split** into `server/src/app.ts` (the server, around any set of connectors) and `server/src/index.ts`; `server/test/fake-server.ts` runs Sink with fake harnesses for looking at it in a browser.

## Audit fixes, Group 4

- **Already fixed when checked (tests added anyway):** SINK-03 and SINK-52 (observations); parts of SINK-50 and SINK-65.
- **Effort and model (SINK-17, 18):** a change the harness refuses is shown as an error and the old value stays. A running Claude Code that refuses a change is restarted with the chosen values, in the same conversation; Pi doesn't get the message at all then. A turn never runs with other values than the ones shown.
- **Delete (SINK-20):** Codex delete is never turned into archive, Claude Code delete uses the official SDK, and when a harness refuses, the session stays in Sink and the reason is shown.
- **Pi's own queue (SINK-23), disagreed with in part:** the audit suggests using it. It can't edit or delete a single message, holds text only, is lost with the process, and goes on after Stop, which all go against CHAT.md. So Sink's queue stays, and Pi no longer claims a native queue. Stop now empties Pi's own steering queue first; a steered message Pi hadn't taken yet goes back to the front of Sink's queue.
- **Questions from a harness (SINK-25, 29):** several questions, secrets and MCP forms show as one form on the approval card, each question with its own choices and answer. Nothing is ever filled in, joined or repeated. Typed answers go only to the harness, never to other tabs or into the transcript. An MCP request with fields a form can't show can only be declined or canceled.
- **Attachments (SINK-34):** refused with the reason when they are added, and again by the server. A text file goes to Pi in the form Pi's own `@file` uses. What Codex can't read is refused instead of dropped.
- **Unfinished steps (SINK-38):** show "no result reported"; Sink no longer calls them done or failed.
- **Settings (SINK-48):** only known settings with valid values are saved; wrong values in the saved file fall back to the defaults.
- **Live connection (SINK-50, 51):** an expired sign-in, signing out, or another site's page can't keep or open it; the open session is told again after every reconnect.
- **Dependencies (SINK-56, 57):** Multer 2; cookie-parser and @types/dompurify removed because nothing used them.
- **Export (SINK-62):** reads the harness's record first; a record that can't be read is an error, not an empty file. A session is no longer left read-only after its record can be read again.
- **Diffs (SINK-64):** one reader for server and browser, which follows the line counts in each hunk.
- **Unknown capabilities:** until a harness has been looked at, Sink shows none of its controls.
- **Pi permission question (SINK-04):** shown exactly as Pi wrote it; only the published extension's own four choices get the Approve/Deny shortcuts. Taking the command out of the text could hide part of it.
- **"Pi may ask twice" (SINK-33):** removed. It was guessed from file names, and Pi reports nothing that says whether an extension asks before commands. It can come back if Pi does.
- **Update (HARNESSES.md):** asks first while a session works, never stops running work, and each session uses the new version from its next turn. It used to interrupt working sessions without asking.
- **Damaged Pi permission file:** kept aside (`.damaged-<time>`), because the owner's rules are in it.
- **Slow browsers (SINK-55):** a connection with more than 32 MB waiting is dropped; the browser reconnects and loads the current state.
- **Helpers (SINK-43):** one atomic file write, one version comparison, one LiteLLM address rule.
- **Left as they are:** SINK-28 (checked: Ask never becomes `never` unless the owner chose it), SINK-30 (Pi's status and widget messages have no own place in the design), SINK-45 (file size), SINK-53 and 54 (no measured problem).

## Audit fixes, Group 5: the layout (step 2)

Tests: `shared/test/group5-layout.test.ts`, `server/test/group5-layout.test.ts`, `web/test/group5-layout-sync.test.ts`.

- **A layout that can't be read** is copied aside as `.damaged-<time>` before the default takes its place. If the file merely can't be opened, or no copy can be made, nothing is written over it.
- **A layout with missing parts** is refused (400) instead of being filled in, which emptied the window.
- **Two devices:** every save has a revision. A device that is behind gets the newer layout, puts its own unsaved changes on it, and saves again. Before, the last device to save wiped out the other's changes.
- **What is open belongs to the device:** choosing a session on one device no longer switches the other. The last choice is still what a new sign-in starts with.
- **Save in Edit Layout mode** asks nothing (LAYOUT.md), so when two devices both edit the same part of the layout, the last Save decides the whole arrangement. What another device changed elsewhere is kept (2026-12-30: "Save in Edit Layout always saves").
- **A failed layout save** is said once, kept and tried again (before: silently dropped). Closing the page sends what is waiting. Changes made while Save runs are kept.
- **Sink never places a Panel by itself:** an unplaced Panel goes back to its last place or stays out. A Container that is Off stays Off. Keyboard and menu actions say "Place the … Panel with Add Panel". (Changed 2026-12-27: see "Panels that open without being placed first".)
- **Opening a session shows the Chat** (LAYOUT.md); it used to stay hidden.
- **Floatings** are fitted to a small window only while drawn; the saved place and size stay.
- **Reset Layout** no longer changes the Container settings or the show/hide buttons setting. One layout file can't hold two elements with one id, or endless nesting.
- **Failed sign** no longer shows for Panels that aren't built yet.
- **Always a way back:** a browser has no View menu, so each Container has a shortcut (`Alt+Shift+S`, `↑`, `R`, `B`), and Add Panel, Save and Exit show at the top of the window when the Edit Layout Panel isn't in it. Shortcuts use key positions, because Option changes the letter on a Mac.

## Step 1 polish items (checked)

- **Non-chat models:** already right. Only LiteLLM's reported `mode` decides; a model without one is shown. There is no list of names.
- **`supports_reasoning_summaries`:** already right. Declared only where LiteLLM reports `supports_reasoning` (this is the flag Codex uses to send reasoning settings at all). Covered by the Group 2 tests.
- **Mac/PC default limits** stay: they are the owner's own numbers in SINK-WEB.md, and only fill in when LiteLLM reports none.

## Step 3: dsh and added (ACP) harnesses

Added harnesses (ACP):

- **Add harness** takes a name and a start command. The command is split like a shell would, but no shell runs it. The protocol (ACP version 1) is written by hand, without a new package.
- Sink offers an added harness **no** file access, terminal or MCP servers of its own and adds no text. It sends what the user wrote and attached: text as it is, files as links to the stored file, images only when the harness says it takes them. Other requests from it are refused.
- Everything shown comes from the harness's own messages. Its models, effort, modes, slash commands and other choices appear after its first message, because ACP only tells them in a running session, and Sink starts nothing just to ask. Its model list is its own: LiteLLM's list isn't mixed in.
- It gets LiteLLM's address and key under the names the OpenAI and Anthropic libraries read. Whether it uses them depends on the harness; the owner sets its models up in the harness.
- Choices are sent when the user changes them, not again before every message, so a mode the harness switches itself isn't switched back.
- One process per session, closed when idle like the others. After that a session continues only if the harness can resume or load it. If it can't, Sink says so and never quietly starts a new one. History is Sink's own copy; sessions made outside Sink aren't listed, since that would need a running process.
- **Delete** removes the name and command. Its sessions stay readable; adding the same name again brings them back.
- An added harness has no version or Update in Sink. Its default colour is grey (the design has none).

dsh:

- It's the npm package `@deepseek-ai/dsh` (`dsh` on npm is another project). Only the copy installed in Settings counts. It needs Node 24.9, so the Docker image moved from Node 22 to 24.
- dsh's own page is shown in the Chat place while dsh is the chosen harness, with a bar below it to choose another. It's only hidden while you're elsewhere, so it stays as it was. Its sessions live in its own page, not in Sink's tree.
- It's shown on a **port of its own** (`SINK_DSH_PORT`, 3089), bound to the WireGuard address like Sink, because a page on Sink's own address could act as Sink. Every request and connection there needs Sink's login; the login is never passed on to dsh. Only Sink may show it in a frame.
- For the same reason Sink's API now refuses changes that come from another page.
- One process serves every project (dsh chooses its folder itself). It starts when dsh is first opened. Sink can't see whether dsh works, so it isn't closed when idle; Update asks first while it runs, Delete asks to close it first, and the owner closes it in Settings.
- LiteLLM's models are given to dsh in a settings overlay file that names the key's variable, never the key. No models in LiteLLM means no overlay.
- `dsh web --public-url` isn't used: it adds text to what the agent sees. A port has to be reached directly, so a reverse proxy in front of Sink with HTTPS needs its own route for dsh's port (not built).
- dsh also speaks ACP (`dsh acp`). SINK-WEB.md asks for its own page, so that's what Sink shows; it can be added as an ACP harness as well.

## Step 4: Agent Activity, Plan, Changed Files and Undo turn

- **What counts as changed by the agent:** only a file the harness itself reports as written (a completed edit or write step inside the project). A file a command wrote can't be told apart from the user's own work for sure, so it's in no list and Undo turn leaves it alone. This follows "a change Sink can't credit for sure appears in no list".
- **Copies:** Sink keeps the file from before and after each credited change in its data folder (`data/changes/<session>`, readable only by Sink, up to 10 MB a file) and removes them with the session. Larger files, links and folders that lead out of the project are listed but can't be undone.
- **A file the user also edited during the turn** is listed with the harness's own counts and skipped by Undo turn. The user's edits from before the agent's first change stay.
- **Counts of a reply** compare the file before the agent's first change with the agent's last change, so lines the user adds at the same time aren't credited to the agent. They're worked out once when the turn ends, because the list's heading needs the total. The Changed Files Panel works out counts only for rows on screen, as the docs say, and looks at the disk again every 5 seconds.
- **The harnesses' own changed-file reports** (Codex's turn diff, Claude's and ACP's lists) are no longer used for the list; the steps behind them are. One source, so list and Undo turn always agree.
- **Harness undo:** no connected harness offers, through its official interface, an undo of one single turn. Codex's `thread/rollback` drops conversation turns without touching files; Claude's `rewindFiles` also takes back every later turn; Pi has none. So Undo turn uses Sink's own undo everywhere. The place for a harness's own undo exists and is tested with a fake. *Checked again 2026-12-26: Codex 0.180 removed `thread/rollback`; its `thread/revert` and `thread/fork` also leave files alone, so Sink's own undo stays right.*
- **Branches:** moved back only when the turn ran a command, no other session was working in that folder, the branch is still where the turn left it and its old commit exists. What the turn committed isn't left staged; anything staged since stays staged.
- **Git** is run without the repository's hooks or file monitor for this bookkeeping, and never sees Sink's secrets. Sink trusts the project folders even if another user owns them (normal in Docker).
- **Undo turn** has no board in the design. Its dialog uses the confirm dialog with lists of files, branches and what's skipped.
- **Plan:** the newest plan of the session. An item the agent cancelled is struck through and counts neither as done nor as to do.
- **Agent Activity:** a page that opens while agents work now gets the running turns of all sessions at once.
- A disabled secondary button now looks disabled, as in the design (found while checking Undo turn).

## Steps 5 and 6: the owner's answers (2026-12-03)

- **New packages:** CodeMirror (Code Editor), xterm.js (Terminal) and Mammoth (Word files in Preview) may be added. They're installed in `web` (no other package's version changed) and not used by any code yet. Any further package is asked about first.
- **Server Stats:** left for later. Its folder isn't in this copy; the rest of step 6 is built.
- **GitHub login:** left out then; built since (see "GitHub" below).

## Step 5: Modules On/Off and File Explorer (web adaptations)

- **Modules listed in Settings → Modules:** List only the 8 Step 5 Modules (`Code Editor`, `File Explorer`, `Git`, `Terminal`, `Preview`, `Run`, `Test`, `Running Processes`), omitting dropped `Phone Remote`, deferred `Server Stats`, and `Diagrams` (which requires Mermaid, not an approved package) so Settings never exposes fake switches.
- **File Explorer web replacements:** Replace macOS-only `Open in default app`, `Quick Look`, and `Reveal in Finder` with browser `Download`, and make `Delete` permanently remove confirmed items (with the unsaved-changes warning) rather than moving them to a macOS Finder Trash.
- **Terminal PTY without unapproved packages & web-only controls:** Spawn real interactive kernel PTYs via a small inline `python3` `pty.openpty()` bridge (already installed in both macOS and the Debian `Dockerfile`) with strict env allowlisting rather than adding `node-pty`, and omit macOS-only `Open in Terminal app`.
- **Step 6 responsive phone layout breakpoint:** Switch from the desktop workspace layout to the two-screen phone layout (`PhoneShell`) at viewport widths `<= 768px` (`matchMedia('(max-width: 768px)')`), using normal Sink Web sign-in (no QR/pairing), phone-local message drafts, and no desktop panels/settings.

## Needs live test

- **Claude Code:** questions with several parts and previews; changing model, effort and permission mode in a running session; delete; importing a conversation made outside Sink.
- **Codex:** questions, MCP forms, delete, steering, files and images, streaming order with a real model.
- **Pi:** Stop with a steered message waiting (`clear_queue`), refused model or thinking level, text files, the permission question, importing a conversation.
- **All:** Update while a session works; every model through LiteLLM; which models LiteLLM reports as chat or vision models.
- **dsh:** install, its page in the Chat place, whether it accepts the models overlay (`--patch`) and the address (`--trusted-host`), and its launch link being used more than once.
- **Added harnesses:** one real ACP harness: messages, permission questions, choices, stop, and continuing after its process was closed.
- **Docker:** the image with Node 24, and the second port.
- Step 4: changed files and Undo turn with each real harness (the moment each one reports a step before it writes), and Undo turn of a turn that committed, in a real repository inside the Docker container.

## Owner's live test feedback (2026-12-03)

### Edit Layout

- Panel collapse uses allocated border-box width and the selected Panel's minimum. It switches back at the minimum plus 24 px. The allocated section stays the same when its contents switch between an icon and a full Panel.
- Full-panel minimum widths in CSS pixels, based on the designs and the space the header, actions, and content need:

  | Panel | Minimum width |
  | --- | ---: |
  | Project–Sessions | 220 |
  | Chat | 340 |
  | Composer | 280 |
  | Approvals | 320 |
  | Steps | 260 |
  | Changed Files | 260 |
  | Agent Activity | 260 |
  | Plan | 260 |
  | Usage | 300 |
  | File Explorer | 220 |
  | Code Editor | 340 |
  | Git | 320 |
  | Terminal | 300 |
  | Preview | 320 |
  | Run | 260 |
  | Test | 260 |
  | Running Processes | 300 |
  | Server Stats (reserved) | 260 |
  | Breadcrumb | 140 |
  | View | 44 |
  | Edit Layout | 37 |
  | Settings | 37 |

- Nested Tiles reserve a footprint for each visible icon and divider. A hidden Tile and its divider contribute zero to the drawn group. Container sections stay in flow. The drag ghost and drop markers are overlays and take no layout space.
- A Spacer keeps its existing flexible sizing until its own separator is dragged. After that it remembers the chosen pixel extent, using the available space when smaller. Moving the Spacer carries its size with it.
- Tabs show the proposed target while dragging and commit the reorder on release. Escape and pointer cancellation discard the drag.
- Automatic reveal uses the pointer's position at the window edge. A revealed bar participates in the layout. A narrow margin between the edge and the bar keeps the bar open through that transition. A popup opened from that bar keeps it open while in use.
- Stop all running work and Diagnostics are in Settings → General. Keyboard Shortcuts is in Settings → Keyboard. The owner selected those locations.
- Sign out was removed from the desktop and phone interface. A short-lived fallback signing key is no longer generated when the saved key cannot be read or created. Automatic approval rejected the separate change to make remembered logins permanent. The existing cookie age and logout API remain pending that decision.

### Harnesses and sessions

- Codex uses its reported title first and a real user message second. Discovery ignores injected setup text as a title. Codex requires a verified native in-progress turn for the outside-work indication and ignores a turn already recorded as finished by Sink.
- Codex rollout metadata and Pi subagent records identify harness-owned children. Previously imported children are hidden from the project tree while their copies and native records remain stored. A regular Pi fork remains a session.
- A Pi session's persisted ID and file are saved together. Sink checks the requested conversation when resuming and waits for Pi to settle and report the parent file before releasing the process for another message.
- The Composer harness dropdown was removed. Project–Sessions remains the way to choose the harness for a new conversation. The separate picker in dsh's Chat view was found during the review. Its placement needs the owner's decision.
- The Chat's scrolling transcript and Composer use separate rows. The transcript scroll area resizes as the Composer grows.
- Direct Codex CLI JSON completed the answer in one event. The same LiteLLM model's raw streaming Responses request sent its answer deltas in roughly 50 ms after about 5.5 seconds of waiting. The same model delivered 119 Chat Completions deltas across 2.86 seconds, pointing to buffering on the Responses path. Sink's existing forwarding of Codex native deltas remains in place.

### Files

- File Explorer loads the tree when the project or file visibility settings change, when the panel becomes visible, and in response to file changes. Chat state changes do not clear the tree. Stale directory responses are ignored.
- Code Editor selects the active and split tabs from the current store snapshot on every update. The file watcher follows changes to open paths without restarting when unrelated chat state changes.

### GitHub

- Sink uses a GitHub App with the OAuth web flow, PKCE, and an HTTPS GitHub API connection. Configure the App's client ID, secret, and callback URL in the server's environment using the three SINK_GITHUB variables in the compose file. The callback URL ends in /api/github/callback. The App's permissions, and every step, are in `docs/DEPLOY.md`, "GitHub login". An account login in Settings can be removed there.
- **No GitHub App shared by all Sinks (owner, 2026-12-24).** It would make the login easier (GitHub's device flow needs no secret and no server of ours, and `gh` works that way), but its owner holds a private key that opens every repository the App is installed on. Nobody should have to trust the owner with that. Every user has their own App instead; M6 makes that a few clicks (`docs/WORK/SINK-ARCHITECTURE.md`, section 9c).
- **Sink makes and keeps the user's GitHub App itself (M6, 2026-12-25),** through GitHub's own [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest), the common way for self-hosted apps (Coolify does the same). Tried first by the owner with a real `http://` address: GitHub accepts it.
  - **Kept in `github-app.json`, in Sink's own folder,** readable only by Sink, like the providers' keys. The private key GitHub sends along is dropped at once. On a Mac without Docker agents can read that folder, as they can the keys.
  - **The server's three settings win,** and then nothing can be changed or removed from Sink.
  - **One App for the whole Sink.** Each Sink login still has its own GitHub login. A new App never replaces one silently: it must be removed first, and that ends every login made with it, since a login only works with its own App.
  - **The login starts after installing, from Sink** (GitHub's "Setup URL"), not by GitHub ("request OAuth on install"): so it keeps Sink's own check that the answer belongs to it.
  - **Webhook address `https://example.com/`, switched off.** GitHub asks for one even then. This name is reserved for examples, so it never belongs to anybody.
- **"Repository creation" instead of "Administration" (2026-12-24).** GitHub added this narrower permission on [2026-10-13](https://blog.github.com/changelog/2026-10-13-github-app-improvements-for-least-privilege-and-management/): it makes repositories but can't delete or transfer them, and the App gets access to what it made.
- **Clone works in a hidden folder and renames it at the end (2026-12-24).** So a failed or stopped clone never leaves half a project, and Sink deletes only a folder it surely made. If Sink itself is ended at that moment, a hidden `.sink-clone-…` folder can stay behind; Sink doesn't look for such folders later, because a name proves nothing.
- **The answer to Clone comes in lines while Git works,** because browsers give up on an answer that stays silent for minutes. No time limit: only a connection that stands still for a minute ends it.
- **Clone isn't on the phone yet:** phone screens are Codex's.
- The GitHub user login is encrypted per Sink account on the server. Create on GitHub creates an uninitialized public or private repository and adds its HTTPS address as a local remote. It pushes nothing. If the local step fails, Sink reports the created address.
- Git panel Fetch, Pull, and Push use the GitHub App login through a temporary loopback transport limited to the project's agent remotes (since 2026-12-26, see below). Git receives a temporary local URL and the GitHub token stays in Sink. With no GitHub login, panel operations use the existing server Git configuration.
- **Only agent remotes get the GitHub login in Fetch, Pull and Push too (owner, 2026-12-26).** Before, every GitHub remote in the project's Git settings got it, and agents can write those settings: an agent's own remote let it read another private repository after the user's Fetch, and a hook could write to it (`docs/WORK/REVIEW-C-WALL.md`, finding 1). The other choice was to ask at each unknown remote. **What it costs:** a remote added in the Terminal, or before **Allow agents** existed, needs one press, and that lets agents use it too. Such a remote isn't left out of Fetch: a public one still works, a private one makes Fetch say so after the others are fetched.
- **Agents' Git reaches GitHub through a small server in Core (M6 step 2, 2026-12-25),** `server/src/agent-git.ts`. It adds the GitHub login itself, so the login never gets into the agents' box. The common way: Claude Code on the web [does the same](https://anthropic.com/engineering/claude-code-sandboxing) (looked up 2026-12-25).
  - **Given to a chat's program through Git's own settings in its environment** (`GIT_CONFIG_COUNT`, Git 2.31 and newer), with a pass that ends with the program. No settings file is touched. Every form of a github.com address leads there, SSH ones too, so agents don't use the user's own SSH keys or saved passwords for GitHub, as `GIT.md` says.
  - **What it costs:** in an agent's commands `git remote -v` shows Sink's address instead of github.com, so tools that read it there, such as GitHub's `gh`, need to be told the repository. The saved address stays as it was. A rule of the user's own in `~/.gitconfig` that rewrites exactly `https://github.com/` wins over Sink's.
  - **Which login (the rule for shared projects):** the one of the Sink user who added or allowed the remote. A chat has no user of its own.
  - **An agent remote is bound to its repository.** Both its addresses must still lead there at every request. An agent that changes the address gets nothing, and changing it back later in the project's settings gives only what the user allowed.
  - **Everything else on GitHub goes on without a login:** public repositories can still be read. A refused request tells the agent why, in Git's own output, and names what the user can press.
  - **Git LFS goes along** (big files). GitHub then hands out short-lived addresses for single files, as it always does.
  - **A first push links the branch** 1.5 seconds later, because Git writes the same file right after a push.

## Chat and harness repair round (2026-12-03)

- **Pi runs and history.** CHAT.md requires live replies and an ordered transcript. SINK-WEB.md §5 makes Pi's settlement signal authoritative. Sink distinguishes a model turn boundary from a completed agent run and accepts a subsequent run Pi starts on its own. Subagent notifications and saved result records use the same Chat path. Sink correlates new turns using the user-message timestamp Pi reports and persists. Older copies match the native turn by the prompt when the ID is missing, and history repair retains live reports and steered messages. Pi system records at the start of a session are excluded from Chat.
- **Pi attachments and size.** SINK-WEB.md §3 requires pass-through. The installed Pi CLI's native text attachment form uses an absolute path, a trailing newline and a different position in the initial prompt. Sink's filename wrapper was its own text, so attached text now goes through verbatim. Pi stores each image inline in its native history. The audited image accounted for 62% of that session file. HARNESSES.md's reconnect rule still applies and the connector sends no replay.
- **Image support.** CHAT.md says to respect the harness and model's attachment capabilities. The gateway omits `model_info.supports_vision` for both GSQ model aliases. Pi defaults to text-only and drops the image when building its model request. The model correctly identified a test image through all three LiteLLM endpoints. Set `model_info.supports_vision: true` on the existing `mac/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS` and `mac-oai/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_XXS` deployments. Sink uses the metadata the gateway reports.
- **Claude Code compaction.** CHAT.md orders the Work and transcript as events occur. The SDK can return just the compacted branch. Sink uses the native transcript when the SDK identifies a compact summary, places the boundary with the command or turn that produced it, and merges turns in chronological order. Internal summaries and slash-command envelopes are not displayed as user messages.
- **Project file writes.** CODE-EDITOR.md limits auto-save to edited files and guards against overwriting external edits. CHAT.md limits undo to tracked changes and requires confirmation. The editor keeps the bytes it actually saved as its baseline. A save of identical bytes preserves the existing file and its timestamps, and auto-save treats an external deletion as a conflict. Change tracking writes snapshots in Sink's data folder. Undo restores project files on confirmation and File Explorer writes through explicit file actions.
- **Agent Activity.** HARNESSES.md and CHAT.md require reported agents, working sessions and approvals. The panel combines parent session activity with the subagent states reported by Pi, Claude Code and Codex. Pi background agents remain visible under their parent while its main run is between replies. Agent identities come from harness events, and reported activity is held in memory so a restart cannot present an old agent as still working.
- **Project tree and Codex names.** PROJECTS-SESSIONS.md defines the project's session rows and title fallback. Codex discovery explicitly requests child source kinds so it can also recognize children already cached by Sink. Pi compares full reported session paths. Existing child rows are hidden while their native data and saved copies are retained. The title picker and stored-title repair reject Codex setup text and use the first real prompt when available.
- **Login.** SINK-WEB.md §2 and the owner's decision call for a remembered login. Authenticated API use and opening Sink renew the same sign-in for 365 days by default. Existing unexpired cookies renew on use. A renewal also updates the open browser connection for that sign-in. There is no Sign out control in the desktop or phone interface. The server logout endpoint remains available.

## Layout and Edit Layout (2026-12-04)

- LAYOUT.md and FEATURES.md define the behavior. The Edit Layout design files supply the outlines, crosshair, markers, and options controls. Their Panel lists are examples. The local SINK-WEB.md applies the SINK.md resource principles to both browser and server. This copy has no separate heading named “Resource rules on the web.”
- Tiles and Container sections use contiguous splits. The Sidebar and Right Bar span the workspace height. The Top Bar and Bottom Bar span the center. A Container or Floating can use both axes. Older flat layouts keep their order and get nested splits when an off-axis marker is used. Section IDs and Panel placements stay compatible with version 2 saved layouts.
- A hidden Tile keeps its weight and position. Its previous neighbor takes its space, with the following neighbor used at the leading edge. Removal, moving away, and hiding Off-Module places follow the same allocation rule. In Edit Layout, a small marker shows a hidden Tile at its stored relative position. Its marker offers show and right-click actions, and its space is already in use by the visible Tiles.
- A Spacer owns an internal gap. Resize targets sit over boundaries and consume no space. Fixed chrome stays fixed when a neighboring section is resized. A saved chrome weight from the earlier resize bug is normalized back to fixed.
- A drop uses the target under the pointer at release. The markers sit in a wider hit area than their drawn lines. Tile crosshairs appear for the Tile under the pointer and main-area edge markers appear only over the main area. Coordinates of the drag preview update independently of the Panel layout.
- Each Panel uses compact working-size thresholds on both axes with a separate 24 CSS pixel reopening margin for the axis that caused collapse. The numerical thresholds are implementation choices because the design boards omit a complete minimum-size table. Space for an icon stays available. A browser page that is smaller than the layout's minimum gets a scrollable workspace and a Reset Layout notice.
- Add Panel reads the draft. It highlights placed Panels and labels the unplaced group. Hidden Tiles and Containers retain their Panel placements. A Panel whose Module is Off is disabled with the reason. Server Stats remains unavailable pending its implementation round.
- Edits that change placement stay in the draft until Save. Live resizing and visibility changes persist through Exit. Edit Layout overlays load on demand. A visible Git badge refreshes on project or repository changes, and its watch ends with the last visible consumer.
- Per-user layout revisions and damaged-file recovery remain in use. Save combines unrelated changes from another device.

### Dropped for the web

- SINK-WEB.md §7 replaces native window movement, display positioning, title bar and window buttons, the native View menu, Dock and menu bar integration, Quit, and Open at login. Tile and Container visibility still work in the browser. The browser tab can close while server work continues.
- The owner excluded frozen pictures during drags and native Module releasing from this round. Panels resize live. An icon or background tab mounts only its controls and signs, and hiding a place keeps its Panels recorded. Phone Remote uses the separate web phone layout under SINK-WEB.md §7.

## Owner request for dsh in Project–Sessions (2026-12-04)

- Remove the Sink harness picker bar beneath dsh's page. A project gains one badged **dsh** row above its session rows after the owner chooses dsh for a new session there and its page opens. The project keeps the row across reloads. Projects where dsh has never opened show no dsh row.
- Clicking the row shows dsh's own page in Chat. Clicking another session leaves it, and the same dsh page is kept available. Its right-click menu offers **Open in new tab** behind Sink's login and **Remove from project**. Removing the row updates the project record. dsh keeps running and keeps its sessions, which remain inside its own page.

## Layout visual restoration (2026-12-04)

- DESIGN.md and the supplied boards specify a 6 px window inset, 6 px visual spacing between surfaces, 10 px side Panel padding, and 20 px Panel corners. The app paints those surfaces inside the snapping layout. The visual spacing leaves the resize boundaries, drop targets, and saved Panel placement intact.
- In Edit Layout, the hidden Tile's outline, label, and options appear at its saved relative position. The guide leaves the visible Panel's space available. The bottom guide's label sits clear of the Composer.
- New and reset layouts put Terminal below Chat in the center column. Existing saved arrangements keep their recorded structure and visibility.
- Add Panel uses the board's cards for unplaced Panels and plain rows for placed Panels. Each list comes from the current draft. The popup aligns with the full Add Panel, Save and Exit group, and disabled Modules have their own **Module Off** group.

## Layout follow-up (2026-12-04)

- Use the arrangements in LAYOUT.md for new layouts. Code Editor and Preview flank Chat. Terminal is below Chat. The side-by-side places start with equal shares, and Chat and Terminal use the earlier 68/32 vertical split. All three auxiliary Tiles start hidden. The sizes and sample content in the HTML boards are examples. Existing layouts load with their saved structure and sizes.
- A Tile divider moves from its current on-screen position. When some Tiles are hidden, store the resized visible shares separately from the hidden Tiles' shares. Showing a hidden Tile restores its stored share. Closing or replacing a Tile carries its on-screen share through the change. Older saved layouts still load without the new sizing record.
- Breadcrumb and the View Panel's Floatings list use browser popovers anchored to their controls. This keeps them clickable when the Panel is in a short Tile, a Container, a Floating, or an icon popup.
- Auto show/hide applies during Edit Layout. Entering the mode leaves auto-hidden bars hidden. A drag leaves bar geometry stable until the drop. When a narrow place cannot fit the Edit Layout controls, the page displays Add Panel, Save and Exit together above the workspace.
- Save compares changes to project and session selection by value. Equivalent lists in a save response do not cause another Save. Floatings reserve an icon's room for each visible section on both axes.
- SINK-WEB.md §7 calls for the phone interface on a phone. Keep the desktop layout when a desktop window gets narrow. A viewport at most 768 CSS pixels wide uses the phone interface when its primary pointer is coarse and has no hover.
- View and Breadcrumb retain a preferred width that lets them reopen after a narrow bar widens. Their reopening margin is 4 CSS pixels. Other Panels retain the 24-pixel margin.

## Top Bar and hidden Tiles after owner testing (2026-12-04)

- A bar lays out the Panel widths first and gives the Spacer remaining space up to its requested size. The Spacer's resize handles change only its own size. The default flexible Spacer fills the gap from Breadcrumb on the left to the controls on the right. When the Spacer is narrowed, the entire row remains right-aligned and Breadcrumb moves with the Spacer. Any unused room stays at the leading end of the bar. Panels have their own edge handles, bounded by the room in their row and the layout's minimums.
- The default Breadcrumb can grow to half of the bar, and to 384 CSS pixels in a small one (384 until 2026-12-28, 256 until 2026-12-27); a Panel that isn't a row of names or buttons grows to 384. It shortens the session label first, and the project's name only when the session label has no room left. Its own resize handle can change the width; dragged back to about the width of its names, it follows them again. User-set widths remain part of the saved layout.
- Edit Layout shows hidden Tiles immediately as solid cards at their stored places, with the Hidden pill, icon, name and options. Chat and the cards occupy separate rectangles. This replaces the earlier overlay. The normal layout gives the space back to visible Tiles and retains the saved visibility.

## View sizing after owner clarification (2026-12-04)

- A View section in a horizontal bar measures the complete tab strip. A full View can take space from the Spacer when a new entry makes the strip wider. Its saved width still applies when it has room for every entry.
- The full strip gives way to the View icon as soon as its available width or height would clip an entry. It reopens with the chrome margin. A deliberate drag below the full width is saved as a compact preference. Earlier saved widths that clipped entries load as ordinary widths and can grow to fit. The invisible sizing strip in icon mode uses existing workspace data and has no interaction or visible content.

## Layout on Dockview, stage 1 (2026-12-04)

- The owner chose Dockview (`dockview-react`, MIT, 8.11.1) for the layout and accepted Dockview's way for all nine differences in `LAYOUT-DOCKVIEW.md`.
- Stage 1 moves the geometry of the main area and of the Sidebar and Right Bar onto Dockview: splits, dividers, minimum sizes, and hiding and showing Tiles. Sink's saved layout (`LayoutState`) stays the record that is saved, synced and checked on the server. `web/src/components/layout/dockview/DockGrid.tsx` turns it into a Dockview grid and writes the sizes back once a divider drag ends.
- Each Tile and each Sidebar section is one Dockview group with one Dockview panel that draws Sink's own section (tabs, icons, signs, options). Dockview's tab row is hidden. Edit Layout drag and drop, Add Panel, Floatings and the Top and Bottom Bars still use Sink's existing code; later stages move them.
- A hidden Tile's space goes to the last shown Tile in its row or column, and comes back from it (LAYOUT-DOCKVIEW.md item 1). `web/test/layout-browser.js` checks that rule in place of the neighbour rule.
- A hidden Tile draws nothing outside Edit Layout mode. Dividers next to hidden Tiles take no pointer.
- A change to a Tile's place or a Sidebar section's place rebuilds the Dockview grid, which remounts the Panels in it. Showing, hiding and resizing don't.

## Preview shows pages on Sink's machine through Sink (2026-12-05)

- PREVIEW.md says Preview shows the web app being built "at its local address". Sink runs on the VPS, so `localhost`, `127.0.0.1`, `0.0.0.0` and `[::1]` mean the server, not the browser's computer. Before this, Preview's frame loaded those addresses straight in the browser, so it looked on the Mac and a dev server on the VPS never showed.
- Such pages now come through Sink on a port of their own, `SINK_PREVIEW_PORT` (default 3090), behind Sink's login, the same way as dsh's page. The port is published in `compose.playground.yaml` (same port inside and outside). Its own port makes it another origin than Sink's; Sink's login cookie never reaches the dev server.
- The page is served at the root path, so dev servers with absolute paths and live reload (Vite) work unchanged. The dev server sees its own address (`Host: localhost:<port>`), so its host checks pass. Which port a browser sees is kept in a cookie set by `/__sink_preview/open?port=…&path=…`. Known limit: two Previews showing two different local ports at the same time in one browser share that cookie, so a reload can show the other one.
- Redirects to the dev server's own address stay inside Preview. Sink's own ports are never shown. When nothing answers, the frame says so.
- Home network addresses (such as `192.168.x.x`) still load straight in the browser, which reaches them over WireGuard.
- Web links to `localhost` in Chat, Terminal, Run and Test output open a browser tab through the same port (TERMINAL.md "Output": a web link opens in the default browser).
## A failing Panel stops nothing else (2026-12-05)

- MODULES.md "Failures": before this, an error inside any Panel blanked Sink's whole page. Now each Panel is drawn inside its own error catcher (`web/src/components/layout/PanelErrorBoundary.tsx`). A Panel that fails shows "<Panel> is unavailable", the error, and **Restart**; the rest of Sink keeps working. Its tab or icon shows the failed sign (LAYOUT.md "Signs on tabs and icons"). A Panel alone in its Tile has no tab or icon to sign.
- The failure is kept outside the Panel (`web/src/state/panel-failures.ts`), so every place that shows the Panel agrees. **Restart** loads only that Panel again. Sink never restarts it by itself. Restart stops no running work: shells, Run commands and test runs live on the server and keep running, so Restart doesn't need to ask.
- Not covered: a macOS notification when a Module fails while none of its Panels is shown. In the browser a Panel can only fail while it is drawn. Failures on the server side (for example a Git watcher) still show as the action's own error message.
- Browser tests make a Panel fail with `sessionStorage['sink-test-fail-panel'] = '<panelId>'` (`web/test/panel-failure-browser.mjs`).
## Diagrams Module built (2026-12-05)

- Replaces the earlier "Diagrams left out" note under "Modules listed in Settings → Modules". Mermaid (MIT, `mermaid` on npm) is now a dependency of `web`. The owner was told it adds one package (thread "Fix Sink Modules against the docs").
- CHAT.md "Diagrams": while the Diagrams Module is On (default On, MODULES.md), Mermaid code blocks in the Chat and in Preview show as diagrams, with a Diagram / Code choice and Copy code (DESIGN.md "Mermaid block"). A diagram with errors or of a type Mermaid can't draw shows as plain code. While the Module is Off, the blocks show as plain code.
- Mermaid is loaded only when a diagram first comes on screen (a separate download; the main page doesn't grow), and a diagram is drawn only while on screen. "Drawn natively, with no web engine" is a macOS rule; in the web app the diagram is an SVG made by Mermaid with its strict security level.
- When Mermaid can't load (the Module fails), diagrams show as plain code with the error and **Restart**, which tries the load again.
- Diagrams has a row in Settings → Modules, with no Panel and no options. `ModuleMeta.panelId` can be null for it.
## Owner's test round 1: Chat and harness fixes (2026-12-05)

- **Plan Panel with Claude Code.** CHAT.md "the plan or to-do list". Before this, only `TodoWrite` reached the Plan Panel. Claude Code now keeps its to-do list with the Task tools (`TaskCreate`/`TaskUpdate`, ids from the tool result), and plan mode writes a plan in Markdown (the `~/.claude/plans/*.md` file it writes, and `ExitPlanMode`'s `plan` when it asks for approval). Sink follows all of them per session (`claude-utils.ts` `ClaudePlanTracker`, main agent only) and the Plan Panel shows the written plan under the list. `TurnPlanState.text` is new.
- **Agent Activity kept stopped subagents.** Claude Code reports `task_notification` for background subagents, but a subagent that ran in the foreground ends with its Agent tool result. Both now end the subagent; Claude Code going idle ends all of them; a stopped subagent's unfinished steps end with it (status cancelled). A reported agent carries the `toolUseId` of its Agent call, so its card and its steps are one card.
- **"Starting <harness>" stayed while the model already worked.** New connector event `harness_ready`: Claude Code on its `init`, Pi, Codex and ACP right before sending the prompt. It clears the starting notice; until the first token the reply says "Waiting for the model" (CHAT.md).
- **Long harness notices** ("Subagent started: <long description>") never shortened, so for a moment they drew one line across the whole window and gave phones a sideways scroll. The label now shortens with an ellipsis, and the transcript never scrolls sideways.
- **Composer:** the text box no longer remounts (and loses focus) when the "/" or "@" list opens; the list follows the highlighted entry. Transcript and Composer are both 768 wide (owner).
- **Work block line** runs down the middle of the spinner above it, items start where the Work line's text starts (owner); subagent steps under a step row do the same.
## Settings → Storage built (2026-12-05)

- SETTINGS.md "Storage": a new last section, **Storage**. It lists what Sink keeps in its data folder on the server, grouped by project, then Removed projects, Harnesses and Other, each item with its size and **Delete**, and the total. Sizes are worked out only when the section opens or **Refresh** is pressed (`GET /api/storage`), never in the background. Storage has no **Restore defaults**.
- Items per project: **Session copies** (with the attachments their messages carry), **Branch records** (the folder also holds the file copies Undo turn uses, so they go together), **Composer drafts and queued messages**, and the project's **worktrees**, both Sink's and those made outside Sink (marked). Removed projects: each one's kept data as one item, and worktrees Sink made for a removed project. Harnesses: the lists each harness last reported for the Chat's pickers, and each harness Sink installed (its packages in Sink's harness folder; Delete = Uninstall).
- "The harness still has the session" is read as: the session has the harness's own id and isn't read-only. Delete on session copies then removes only the copy (Sink loads it again from the harness when the session opens); a session without that is removed from the tree, and the dialog names it.
- Delete is grayed out while a working session uses the item and names the session (tooltip). The server refuses it too.
- Web adaptations: Sink's logs aren't kept on disk in the web app (they go to the container's output, which Docker keeps), so they have no item. Harness data (the harness home folders under `harness-home`, and `/data/home`) never shows: the harness owns it. Three things only Sink itself manages show with Delete grayed out and a reason: the saved layout ("Use Reset Layout in Settings → Layout") and the lists of projects, sessions and saved Run and Test commands ("Remove projects in the Project–Sessions Panel, and commands in the Run and Test Panels"). Attachments that nothing uses any more show as **Unused attachments**.
## Settings → Appearance with themes (2026-12-05)

- APP-BASICS.md "Appearance": **Appearance** is now **System**, **Light** or **Dark**, System by default; System follows the device's light or dark setting (`prefers-color-scheme`) and changes at once. A saved Light or Dark stays as it was. On a phone the phone's own appearance still decides, as before.
- APP-BASICS.md "Themes": **Light theme** and **Dark theme** pick the theme of each kind, **Default** (built in) by default. **Load theme** reads a theme file (JSON: `name`, `kind` "light"/"dark", `colors` with a value for every color role, and optionally `textFont`, `codeFont`, `corners`). The server checks it (`shared/src/themes.ts`) and refuses a file that misses a role or holds an unreadable value, saying which. The same name replaces the earlier theme; a theme can't be named Default. **Remove** on a chosen theme puts Default back. Loaded themes are Sink's own data (`themes.json`), never in the settings; the settings hold only the chosen names. Restore defaults and Reset all settings keep loaded themes.
- A theme's color roles are DESIGN.md's roles without the harness colors (a theme never changes them). The four roles that follow another role (`track`, `line-on-1`, `line-on-2`, `line-marker`) may be set and otherwise follow. Harness tints mix into the theme's own surface-2.
- A font the theme names that isn't on this computer: Sink's own font shows, and the theme's row says so (checked by drawing text, since the browser can't list installed fonts). Contrast of text-1..3 on surface-0..3 under 4.5:1 shows "Low contrast" on the theme; it still works.
- **Corners** stays (the owner had it before themes): it is the corner style when the theme sets none. A theme's own corner style wins. Removing the setting would remove something the owner uses, so it was kept.
- **Themes made by agents (2026-12-27):** the help page brings two whole theme files to copy instead of a long list of values to retype: every role must be there, and a copy can't miss one. A test keeps them equal to `tokens.css`.
## Settings → Keyboard (2026-12-06)

- APP-BASICS.md "Keyboard shortcuts": Settings → Keyboard lists every command that can have a shortcut (`shared/src/shortcuts.ts`), grouped by where it lives. The web app has no menu bar, so the groups are named **Sink**, **Session**, **View** and **Code Editor** in place of the macOS menus. Defaults are the web-safe ones from SINK-WEB.md §7 (the same keys as before), plus **Keyboard Shortcuts** and **Stop all running work** with no default.
- A shortcut is stored by key position (`KeyboardEvent.code`, e.g. `Alt+Shift+KeyA`), because Option changes the letter a key types on a Mac. `Mod` means ⌘ on a Mac and Ctrl elsewhere and matches either. The settings keep only changed commands (`keyboard.shortcuts`); an empty list means "no shortcut".
- **Add** records the next key press. A shortcut another command uses is refused and names that command; every command is checked, since Sink-wide shortcuts also act while the Code Editor has keyboard focus. A plain letter or digit (or with only Shift) is refused, so typing still works. A shortcut the browser or computer keeps for itself (new tab, close tab, reload, etc.) is added but warns that it may never reach Sink. Esc cancels recording.
- A command may have more than one shortcut (Stop has Esc and Ctrl+Shift+.). A plain Esc still only stops a turn when no popup, dialog or text box wants it.
- **Restore defaults** clears every change. The Keyboard Shortcuts list and the Settings button's tooltip show the current shortcuts.
## Server Stats (2026-12-06)

- LOCAL-MODELS.md "Server Stats" and "Rows", drawn with web technology (SINK-WEB.md §6). This replaces the earlier notes that Server Stats was left for later: the Server Stats Module (Off by default, MODULES.md) and its Panel now exist, and Settings → Modules lists it.
- The Panel shows one server at a time. The server picker lists **Auto** and every server with Running / Not running. Auto shows the first running server in Settings → Inference order and switches by itself. The choice is kept in this browser.
- Requests only while the Panel is shown in full (the Panel's content is only there then) or Settings → Server Stats is shown: the shown server's numbers every 2 seconds and, while Auto is chosen, which servers run every 5 seconds. After a failed request the wait doubles, up to 30 seconds. While the Module is Off nothing is asked (apart from Settings → Server Stats while shown). Sink measures nothing itself and keeps no history: Graphs keep the last 5 minutes in memory while shown.
- oMLX's ready-made rows read `/api/status`. oMLX doesn't report the current request's context, an SSD cache, prompt progress or a soft memory limit there, so **Context** and **SSD cache** show "not available", **State** shows idle or working (from `active_requests`) with active requests and generation speed as extras, and **Memory** has the hard limit (`model_memory_max`) as its maximum and no marker. The note on **Context** while a session compacts isn't built: the harnesses reach the models through LiteLLM, so Sink can't tell which session uses which server.
- Strata (behind llama-swap) reports only which models are loaded (`/running`), so its ready-made rows are **Model** and **Models loaded**. The Panel lists the loaded models with **Unload** each and **Unload all** (llama-swap's `POST /api/models/unload[/<model>]`). oMLX has no official unload API, so it has no Unload.
- Settings → Server Stats: server type picker, server picker (the running server of that type whose numbers the preview shows), the live preview (the same rows the Panel draws) with click to choose, drag to reorder, **Add row** at the end and hidden rows by name under it; the chosen row's six parts next to it (**Style** draws all four styles with the current value; **Value** and extra values list the reported fields with their current values). A change shows in the preview at once and is saved a moment later. **Restore defaults** brings back every type's ready-made rows and keeps the user's own rows; **Reset all settings** does the same.
## Export settings and Import settings (2026-12-06)

- SETTINGS.md "Export and import", in Settings → General. **Export settings** saves a JSON file (`sink-settings-<day>.json`): in the browser's save dialog where the browser has one (Chrome, Edge), otherwise to the browser's downloads. The file holds every section's settings except Storage: Harnesses (default harness, idle time, colors; not the added harnesses, which are like installed ones), Models (LiteLLM), Chat, Notifications, Modules with each Module's options, General, Appearance (the chosen theme names, no themes), Keyboard, Inference (servers without keys), Server Stats rows, and Layout (each Container's On, Show/hide and Auto show/hide, and Hide container toggle buttons). Never projects, anything set for one project, keys or logins. The web app has no sandbox yet, so no never-list.
- **Import settings** reads a file the user chooses; nothing changes until **Import** in the dialog. The dialog lists every setting that will change (old → new) and names the settings this version doesn't know (skipped). A theme Sink doesn't have: the built-in theme of that kind, and the dialog says so. A default harness that isn't in Sink here stays as it is, and the dialog says so.
- Local model servers and Stats rows are added, never removed; one with the same name replaces the existing one (a row keeps its place). A replaced server with the same address keeps its key; with a different address the dialog asks (**Keep the key**, off by default, so a key never goes to another address unasked); a new server says its key is missing.
- Imported settings apply the same way as by hand: one settings change (refused as a whole if the server finds a value it can't use, saying which), then servers, then the Layout settings. A Module the import turns Off follows the rules for turning a Module Off.

## Phone work-loss fixes (2026-12-06)

- The phone keeps its own open session and drafts. The phone clears the shared read marker when a finished turn is shown at the bottom of its transcript. Sink checks that the turn is still the newest before clearing the marker.
- The phone keeps the same message ID until Sink confirms the send. Sink records accepted IDs with the session, including queued messages. The first message uses the same ID to find the session it already started. Phone sends leave desktop drafts alone.
- A phone Stop sends the ID of the turn shown. Sink checks that ID against the running turn. Pi and Claude Code also check before acting after a wait that could have let the turn end.

## Owner's test round 2, desktop (2026-12-06)

- **Plan as a checklist.** CHAT.md: the Plan Panel shows the plan or to-do list "as a live checklist"; Plan-Dark draws only checklist rows and "N of M done". A turn with only a written plan (Claude Code's plan mode, Markdown) used to show that Markdown as a document. Now its steps become the checklist: its task list (`- [x]` done, `- [ ]` to do) if it has one, else its numbered steps, else its top-level bullets, else its section headings, else its paragraphs; fenced code is never a step; inline Markdown is dropped; at most 50 rows. Steps of a written plan start as to do (the plan says nothing about progress). A to-do list in the same turn wins. The reply shows the same checklist.
- **Big approvals.** CHAT.md/DESIGN.md say nothing about size. The approval card's body (agent's reason, command, diffs, details, questions) scrolls on its own at most `min(45vh, 420px)` high; the title and the answers never scroll away. The command block keeps its own 180 px scroll. The details line (working folder, "Session scope", which often repeats the whole command) folds to 3 lines; clicking it shows all.
- **Drops from Finder** (FILE-EXPLORER.md): no limit on the number or size of dropped files (the 20 MB limit is for chat attachments only). Files stream to `<data>/tmp/drops` and are moved into the project (copied when on another disk); that folder is emptied when Sink starts. A dropped folder keeps its inside folders and empty folders. "Never overwrites" applies to each dropped top-level item: a taken name gets "copy" once, and the folder's files go inside the renamed folder. Node's whole-request time limit is raised from 5 minutes to 2 hours, so a big drop over a slow link isn't cut off. No progress bar was added (not in the docs); a big drop shows in the tree when it's done.
- **Reply footer gap.** The reply's parts stay 12 apart; the extra space came from the answer's last paragraph margin, which the Markdown rule meant to remove but didn't reach (text comes in segment wrappers). Fixed at the Markdown rule, so every Markdown block (Chat, Preview) loses its outer first/last margins.

## Transfers and Download as zip (2026-12-06)

- **Transfers is a Core Panel:** uploads also come from the Composer (Core), and File Explorer can be Off; MODULES.md says a Module never needs another Module. Default place: Top Bar, just left of View (owner's choice; they don't use the Bottom Bar). In a bar it's too small for its rows, so it shows as an icon and opens as a popup like any Panel; no special case.
- **Downloads are the browser's own downloads**, started in a hidden frame. Fetching into the page would hold a big file in memory, and the save-file picker needs a secure (https) page, which the playground isn't. A link with `download` was ignored by Chrome for a server address in testing; a frame whose answer is an attachment works. The server counts the bytes it sends per transfer id; the page asks `/api/transfers` once a second only while something runs.
- **A canceled or cleared transfer id is refused (410)** for a day: Chrome quietly asks again for a download that broke off, which made a canceled download come back as done.
- **The list lives on the server** (in memory, finished rows kept up to a day, at most 100), so it shows after a reload and on every device. A restart of Sink empties it.
- **Zip with `yazl`, not `archiver`:** the owner OK'd `archiver`, but it pulls in 39 packages; `yazl` (MIT, by the author of the well-known `yauzl`) adds 1 tiny dependency and streams Zip64 for big files. Progress counts bytes of the original files read, against a total listed before the first byte, so the percentage is real even though the zip's own size isn't known in advance. File sizes aren't fixed in the zip header, so a file that grows while it's zipped doesn't break the zip.
- **Skip list** (`node_modules`, `.git`, `dist`, `build`, `.next`, `.nuxt`, `.turbo`, `.cache`, `coverage`, `__pycache__`, `.venv`) matches folder names at any depth. The ticks are remembered in the browser (localStorage), not in Settings: they're a habit of this browser, not a setting worth exporting.
- **Links** are followed only to files inside the project; linked folders are left out, so a loop can't make the zip endless. Unreadable files are left out and counted.

## Resumable uploads (2026-12-06)

- **tus** (`@tus/server`, `@tus/file-store`, `tus-js-client`, all MIT, owner OK'd): the open standard for resumable uploads, made by the team behind Uppy. Mounted at `/api/uploads` behind the sign-in and the same-page check like every other change. Pieces wait in `<data>/tmp/uploads`; a finished file is moved (renamed) into the project, so a big file never sits in memory and is never copied twice.
- **One drop = one batch id.** The server keeps the batch's naming decisions between files (`saveUploadedProjectFiles` takes the batch state), so a dropped folder whose name exists becomes "assets copy" as a whole, exactly as before. Empty folders are made when the batch finishes.
- **8 MB pieces, 3 files at once, retries after 0, 1, 3, 5, 10 and 20 s.** Resume after a reload uses the browser's stored upload address, keyed by project, target folder, path in the drop, size and modified time, so the same file to the same place resumes and anything else starts fresh.
- **Upload rows live in the page**, not on the server: an upload runs in the page that started it (a closed page can't keep sending), and the page knows its own progress exactly. Downloads stay on the server's list.
- **Unfinished pieces are deleted after 24 hours** (tus expiration, checked hourly), so a half-done upload can't fill the disk.
- Composer attachments keep their one-request upload: they're capped at 20 MB.
- **Small files go up in bundles (2026-12-06, owner's test).** On the VPS a drop of 4 folders slowed from about 1 MB/s to 17 KB/s: each file cost its own requests (create, then send), and over WireGuard a folder of small files spent nearly all its time waiting on round trips. Measured on a test link with 50 ms round trips: 600 small files + 4 big took 35 s, now 11 s; 2,000 small files take about 3 s. Files up to 1 MB now go up many to a request (up to 200 files or 8 MB) through the File Explorer upload route with the drop's batch id, so they're named with the rest of the drop. A bundle has an id made from its files; the server remembers placed bundles per batch, so a bundle sent again after a lost answer isn't placed twice. Files over 1 MB still use tus. (tus "upload during creation" was tried and dropped: when a file finishes inside the creating request, @tus/server answers 410 after Sink moves it.)
- **A reload pauses an upload instead of losing it (2026-12-06, owner's test).** The page saves each running upload (files, which are in) in the browser. After a reload its row shows "Paused by a reload" (no Retry: the page no longer has the files; not shown as failed). Dropping files with the same top-level names on the same folder of the same project carries it on under the same batch id: files already in are skipped, a half-sent big file resumes from what the server has, and names follow the first drop (no "copy" folder). While an upload runs, the browser asks before leaving the page. A Sink restart forgets batch naming, so a drop carried on after a restart can land as "copy".
- **Paused rows count pieces on the server; clearing one deletes them (2026-12-06, owner's test).** A paused row showed "0 B" because only whole files were counted; it now adds what tus has of half-sent files. Clearing a paused row (or Clear finished) deletes its pieces on the server right away through tus termination, using the upload addresses tus-js-client kept in the browser; otherwise they'd wait for the daily clean-up. Files that were already whole stay in the project.

## Files Panel (2026-12-06)

- **Two roots, not one.** The owner asked for `/data` as the top. On the VPS the projects live in `/projects`, outside `/data` (compose volume `sink_projects`), and Home's `projects` link points there, so a single `/data` root would have hidden every project. Files has two roots: **Projects** (`SINK_PROJECTS_DIR`) and **Storage** (the folder Sink's data folder sits in, `/data`; `SINK_FILES_ROOT` overrides). A link from one root into the other opens there; a link out of both is shown but can't be opened.
- **Same routes as File Explorer.** Files calls `/api/projects/files:<root>/fs/...`: the server maps that id to the root's folder (only in the File Explorer routes, never for sessions or Git), so tree, create, rename, move, copy, delete, upload (bundles and tus), download, raw and zip are shared code. A guard in front of those routes refuses any path that is private (403); the tree and Find leave private entries out; zips skip them.
- **Private:** Sink's data folder (real path, so links into it count) and sign-in names anywhere under Storage (`.ssh`, `.gnupg`, `.aws`, `.docker`, `.netrc`, `.git-credentials`, `.npmrc`, `.claude`, `.claude.json`, `.codex`, `.pi`). Hidden even with Hidden Files on.
- **Default place:** a hidden Floating (`floating-files`) in the default layout, so its View entry is the open button (owner: "a button to open one screen", not in Settings). An existing saved layout doesn't get it by itself: Reset Layout or Add Panel. Tests about Floating mechanics start from the default without it; the default-layout rule checks it.
- **Asking first:** Delete always asks with full paths. Rename and Move ask when the item is outside a Sink project, or is a project's own folder (renaming that would break the project).
- **pdfjs-dist 6.5.438** (Apache-2.0, Mozilla, owner OK'd) for PDF thumbnails, loaded only when a PDF thumbnail is on screen; its worker is a separate file. Kept in web's devDependencies: the web is bundled at build time and `npm prune --omit=dev` then drops it from the image together with its Node-only optional `@napi-rs/canvas`.
- Not built yet: moving or copying between Projects and Storage (download and upload instead), favourites in the places list, free space in the status line.

## Phone page scope (2026-12-06)

- `PHONE-REMOTE.md` records the agreed phone scope. Reading new messages on the phone marks them as read everywhere. Opening or reading the session leaves the desktop's active project, active session, layout and failed sign as they were.
- **Log out** belongs to Phone Settings. The earlier web login decision continues to describe the desktop.

## Phone Settings and notifications, Step 4 (2026-12-06)

- Phone Settings opens grouped menus for Harnesses and models, Appearance, and Notifications, and has a separate Log out row. The back, close, minus and plus controls are bare Sink icons with 48 px touch targets. On iPhone Safari a change of theme reloads the page and reopens Appearance so the status and address bars pick up the selected color.
- The default harness, each harness’s default model, Claude Code’s Opus, Sonnet, Haiku and Subagent choices, appearance and text size are stored in the phone browser’s local storage under its Sink account. The main model comes from the same list as the Composer. Phone Claude Code sessions record any chosen role overrides when they start. Unset roles use the server default. Sessions created on desktop keep using the server’s roles. Claude Code reports its shared model choices from the server configuration, so phone overrides stay with that session.
- Phone notifications use the same turn completion and waiting approval events as the live view. A visible phone uses its session card or in-page banner. When it is hidden or closed, the server uses Web Push. The lock-screen message has a short title and can open the session. Commands, session titles and agent messages stay in Sink.
- The server keeps phone subscriptions by Sink login in `phone-push.json` alongside its public/private VAPID keys, readable only by Sink. This lets alert delivery continue when the browser is closed and lets Off or Log out remove only this phone. The browser also keeps its own permission and subscription. Sink closes answered approval alerts when the phone page can see their new state. Apple requires a visible notification for each push, so Sink sends no push just to clear an old alert.
- The optional `SINK_WEB_PUSH_CONTACT` setting takes a contact email. Sink generates the keys once in its data folder. It uses `web-push` (MPL-2.0) on the server and `@types/web-push` (MIT) for code checks. A phone subscribes only when the user turns notifications on. Localhost can run the browser checks. Real iPhone delivery needs the HTTPS Home Screen app and the phone's permission.

## Tokens per subscription (Usage part 2b, 2026-12-20)

- **Counted from what the harnesses report while they work, not estimated.** Claude Code's turn result gives `modelUsage`: per model, every call (subagents included), and the running total of the whole chat (cumulative across turns, carried over when a chat is reopened, started again by /clear; checked in the Agent SDK's own type notes). Codex's `thread/tokenUsage/updated` gives the chat's `total`. Pi gives each model call's own use. Sink keeps each chat's last running total (in `token-usage.json`, also over a restart) and adds only what grew; a smaller total means the count started again, so all of it is new; a total of nothing (a failed start) is ignored.
- **The first total of a chat that already had a conversation is only where counting starts.** Otherwise every older chat (or one begun outside Sink) would add its whole past as "today" on its first turn after the update. Cost: that one turn is not counted. A chat begun in Sink counts from its first turn.
- **Whose tokens:** each Claude Code model by the same rule as the line under the reply (the provider the gateway sends that name to, else Claude Code's own login; when two places could have answered, not counted rather than guessed); Codex by its turn's model (its sign-in models, else the model's provider); Pi only for Settings → Providers providers (`sink-<id>`), never the owner's own providers in Pi's files. One Codex count per chat, not per Codex thread, so a chat moved to another provider (a copy of its thread) isn't counted twice.
- **A sign-in's tokens belong to its account** (the same one-way digest as its limits), and work begun before another sign-in counts for no one shown, like its limit news.
- **Kept hour by hour, a month long; the screen gets the last eight days** and adds up "today" and "last 7 days" in the viewer's own time zone. Written at most every 2 seconds and when Sink stops.
- **Not counted:** dsh and added (ACP) harnesses (they report no use), Codex's helper threads, Pi's subagents.

## Context meter (2026-12-06)

- The meter shows the context of the **latest model call of the main agent** (prompt including cached tokens). Turn totals and thread totals are never shown as context: Claude Code's turn `result` gives only the context window (its usage counts are trusted alone only when the turn made one model call); Codex uses `last`, never `total`; subagent calls don't move the meter.
- A saved count bigger than its window can't be real context (the old bug saved turn totals). Sink drops it when it starts; the meter comes back after the next turn.
- Pi transcripts don't store the context window; after a reload Sink uses the model's window from LiteLLM, like live turns, or shows no meter if it is unknown.

## Full oMLX and Strata numbers in Server Stats (2026-12-06)

- **Activity is a row Style, not a special widget** (owner: "not hard coded but possible with our system"). Its value field holds a state text; each state (text, words, color, sign dot/pulse/spinner, optional progress bar from a done field and a total field, up to four values with format and words before/after) is saved on the row. A value the server doesn't report at that moment is left out, so one row fits every state. Works for Other servers too, with their own state field. `LOCAL-MODELS.md` now names Activity and Time (owner OK, 2026-12-06). DESIGN.md says only working signs move; the owner asked for the dashboard's animated dot, so Processing/Generating pulse (still under Reduce motion).
- **Sink's own fields** (`sink.activity`, `sink.activity.*`, `sink.model`, `sink.context_used`, `sink.context_max`, `sink.cache_hit`, `sink.live_*_tps`) are worked out only from what the server reports, the same names for oMLX and Strata so one ready-made Activity row fits both. One request is shown: processing first, then generating, a model loading, a waiting request, else the most recently used model idle (others show as "N waiting"). Context = prompt + generated tokens of the generating request, of oMLX's effective `max_context_window` (from `/v1/models/status`) or Strata's `engine.max_context`; not shown while processing (oMLX's prefill total isn't proven to be the whole context). Strata's time left while processing = (total − read) / prefill speed; idle time = now − end of the newest request record.
- **oMLX memory** follows the dashboard exactly: `memory_pressure.current_bytes` of `hard_bytes`, marker `soft_bytes`; off (not available) when oMLX's memory guard is off. SSD cache/limit and hot cache/limit from `runtime_cache`; a missing or zero limit or an unavailable SSD folder is left out, never shown as 0%.
- **Pick, don't flatten**: the admin and `/metrics` answers hold folder paths, request ids, host and (Strata) prompts; Sink copies only named fields. `/api/status` and llama-swap's `/running` are still flattened as before (narrow answers). The key stays server-side.
- **Strata's own address** reuses the server's `numbersAddress` (for Other it is the numbers JSON; for Strata it is Strata's base address, `/metrics` added). Sink never uses llama-swap's `/upstream/<model>/…` (it can load or swap a model). No answer from Strata while llama-swap has nothing ready is expected (Strata only runs while loaded), so no note then. The same stored key is sent to both.
- **Old saved rows**: a saved list equal to the old ready-made list becomes the new list; an untouched old ready-made row becomes its new version; changed rows stay. Numbers poll every 1 s while shown (oMLX's dashboard polls every 0.5 s).

## Small batch from FEATURES.md (2026-12-07)

The owner picked five of the gaps found by going through `FEATURES.md` line by line (`docs/history/2026-12.md`, "Plan, in order", item 2).

- **Change Icon** (PROJECTS-SESSIONS.md): the project's right-click menu has **Change Icon…** (the browser's file picker; PNG, JPEG, GIF, WebP or SVG) and, once a project has one, **Remove Icon**. The page cuts the picture to a square from its middle and makes it 64 × 64 PNG before sending, so any size or shape works and Sink keeps at most 64 KB per project, inside the project's record (`projects.json`, field `icon`, a `data:` URL; the server refuses anything else). It shows in the project row (24 × 24, the letter's size there), the Breadcrumb and its project list (20 × 20, radius-6, DESIGN.md). A file that isn't an image says why and keeps the old icon. The phone page still shows letters (phone work is on its own branch).
- **Reveal in Files** in place of **Reveal in Finder** (SINK-WEB.md §10: the Files Panel is the web's Finder): opens the Files Panel (showing its Floating like any "show the Panel it opens in") at the folder that holds the project, with the project's folder selected. Grayed out, saying why, when File Explorer is Off (since 2026-12-27 a Files Panel without a place opens in a Floating); grayed out for a project whose folder is missing. A path outside Projects and Storage says so in the Files Panel.
- **"Notify when a Module fails"** (MODULES.md "Failures") now sends something: when a Module's Panel fails while none of that Module's Panels is shown in full (including while the browser tab is in the background), Sink sends a browser notification that stays until cleared (`requireInteraction`), or a toast that stays until closed when the browser can't notify. Nothing while the setting is Off. A Module Panel shown in full already shows its failure, so no notification then. Core Panels aren't Modules and send none. In the web app a Panel only runs while shown, so in practice this is the background-tab case.
- **Context row names a compacting session** (LOCAL-MODELS.md "Rows"): Sink tracks which sessions are compacting from each harness's own events (Claude Code: status `compacting` until `compact_boundary`; Pi: `compaction_start`/`_end`, before `auto_compaction_…`; Codex: the `contextCompaction` item starting, now passed on as `compaction_start`, until it completes or `thread/compacted`), and forgets it when the turn ends. A session uses a server when LiteLLM sends its model there: the model's `api_base` (from LiteLLM's `/model/info`) is on the server's machine (same host and port, or same host). While one is compacting, Server Stats' Context row shows "Compacting · <session name>" in the warning color in place of its name (the field `sink.compacting`). If LiteLLM doesn't report `api_base` for a model, Sink can't tell which server it uses and the row says nothing.
- **Increase contrast and Reduce transparency** (APP-BASICS.md): followed from the computer's settings through the browser (`prefers-contrast: more`, `prefers-reduced-transparency: reduce`; there's no Sink setting, like Reduce motion). Increase contrast: text-2/3/4 each move one step up the ladder (text-2 becomes text-1, and so on), dividers and markers are drawn in text colors, the focus ring is solid and the dim behind dialogs darker; works with loaded themes; no size or place changes. Reduce transparency: the dim behind dialogs becomes nearly solid and the Chat's text fades (above the Composer, at the top once scrolled) become plain edges. Browsers without `prefers-reduced-transparency` (Safari, Firefox today) just don't apply it. The phone page keeps its own look for now.
- Tests: `server/test/small-batch.test.ts`, `web/test/small-batch-browser.mjs` (fake server with `SINK_FAKE_MODEL_BASE` and the "compacting" message).

## Compacting is one row (2026-12-07)

- One compaction of the context is one row in the reply: "Compacting context…" with SinkProgress S moving (no known share), then the same row says "Context compacted" (or "Context compaction aborted" with the reason, or "Compacting stopped" when the turn ends without an end event). Owner asked for it like the Claude app.
- No harness reports progress: Claude Code's `status: "compacting"` repeats with no numbers and `compact_boundary` only gives the trigger and tokens before; Codex's `contextCompaction` item and Pi's `compaction_start`/`_end` only mark start and end. So the bar is indeterminate.
- The server keeps one start and one end per compaction (drops repeated starts while one is open, and a second end within 5 s, e.g. Codex's `thread/compacted` after the item) and puts compaction in the reply's work for every harness. The web also folds older saved replies, so chats saved before this change show one row.

## Subagent work folds under its row (2026-12-07)

- **A subagent's row folds its work** (owner's ask): the row's chevron opens or folds everything the subagent did, closed by default, instead of opening only its prompt. Option-click still opens or closes every row. Once it has work under it, the prompt and the report move onto the card as "Prompt ›" and "Report ›" (closed), so nothing that was reachable before is lost.
- **Its work sits on a `surface-3` card**, an exception to "no boxes" under the Work line: the owner asked for the subagent's work to be clearly apart from the main agent's. The card keeps the order the subagent worked in; before, all its thoughts came first, then its steps, then its text.
- **A subagent's thoughts show their own words** (owner's correction, 2026-12-07: the "Thought for <1s" rows weren't empty, just short, and stacked up because all thoughts came before all tool calls). On the card a finished thought is one line of its text with a sparkle icon, opening to the whole thought on click; back-to-back thoughts merge; there's no "Thought for" time, because a subagent's thoughts arrive whole. Only a thought with no text at all is left out (Claude Code's history can hold those). A thought still being written uses the normal thinking row. The main agent's thoughts are unchanged.
- **The folded row's time** runs from the subagent's start to its newest item: a subagent started in the background ends its own step at once, so the step's time said "0.1s".
- Tests: `web/test/subagent-fold.test.ts`, `web/test/subagent-fold-browser.mjs` (fake server message "delegate"; `SINK_FAKE_SUBAGENT_STEP_MS` slows its steps for the live check).

## Phone chat title bar (2026-12-07)

- Keep the title bar stationary and scroll the transcript inside the phone page. The bar itself blurs the transcript beneath it. The document-scrolling blur jumped after a flick on the owner's Simulator. Use the same color as the chat behind a single 3 px blur. Fade the blur over the last 24 px. The layer extends 16 px past the title row so the fade starts below the subtitle. Use one 44 px translucent Back circle in phone Chat, Settings subpages, Project Files and Transfers, previews, read-only views, and the composer’s model list. Use the same circle with a centered Close icon for Phone Settings and the composer’s image preview. Keep inline Close and remove controls as they are. Share a translucent pill between Project Files and More, with a 2 px gap and 8 px extra space on the folder side to balance the wider glyph. Center the folder and dots in their 44 px touch targets. Move the Back chevron 2 px left for visual balance inside its circle. Use equal 10 px margins around the title bar and 10 px between Back, the title and the pill. On the phone, Jump to latest uses the same circle with a down arrow, a 44 px tap target, and a 3 px blur confined to the button. With Reduce Transparency on, the circle uses a solid fill.

## iPhone Home Screen title bar and keyboard (2026-12-08)

- Use the normal iOS clock row and limit Sink's frost to its title bar. Apple deprecated the translucent status bar setting. WebKit bug 301994 shows that the system blur can soften the page's foreground controls. The page now fills the browser's layout bounds without the old full-screen height calculation.
- Use one inset for the phone message box sides and bottom. This aligns the toolbar at both sides and gives the Send button equal room at the rounded corner.
- Ask the browser to resize the page for the keyboard. Use the visible area reported by the browser only while typing if the page did not resize. In landscape, the message field and its controls share a row, and transcript padding scrolls with the messages so it cannot squeeze the message box off-screen.

## iPhone Home Screen status bar blur (2026-12-15)

- PR 186 supersedes the December 8 clock and page height decisions for the installed app. Keep `black-translucent` and move chat’s top safe area into the title bar. The glass and transcript now reach the clock while the title and buttons stay below it. Other screens keep their safe areas and the same background. Safari tabs keep their existing layout.
- **Owner-approved workaround for iOS sizing.** On the iOS 27.3 simulator, the screen was 874 points tall but the fixed page ended at 812, leaving a 62-point gap. Simply extending the fixed page clipped Send. Size the document to the smaller of the large viewport and the dynamic viewport plus the top inset, then fit the page to that document. When typing, both viewports shrank to 478 points. Keep the December 8 keyboard handling and landscape row. No new keyboard script or iOS version check.
- iOS 27.3 drew a black clock in Light and a white clock in Dark. Leave the color to iOS. The extra system blur on 27.2 still softens the title and buttons. Verify on a physical iPhone before merging.

## Phone screen styles (2026-12-08)

- Calculate the scroll overlap and the room above the first item in one place. Home keeps its sticky title inside the project list. Chat adds the status and connection space it already reserves.
- Set the frost tint and blur in the shared title style. Chat keeps the same fade behind the bar. The other screens keep the glass on the bar itself.
- Choose the button size where each control is used. A full-size circle fills its 44 px target. A control that used the phone minimum keeps its existing icon, shape and padding inside that target. The compact message box and inline field buttons keep their own sizes.

## Logins and safety headers (audit batch B, 2026-12-07)

- **Server-side login list** (`logins.json`, mode 600). The cookie stays a signed note with the login id; the id must also be on the list. "Last used" is kept in memory at once and written at most once a minute. Old cookies from before the list are refused once, because adopting unknown ids would also adopt stolen ones.
- **Password change** is detected at start-up with a salted scrypt fingerprint per user (Node's built-in `crypto.scryptSync`, no new package). A fast hash was not used because agents can read Sink's data folder today (finding 1).
- **Signed-in devices list** shows browser and system from the User-Agent, never login ids. **Sign out other devices** signs out without asking first: the cost of a mistake is one sign-in.
- **Guessing limit:** 5 free wrong passwords per address, then a doubling wait (1 s to 15 min), forgotten a day after the last wrong one; plus 100 an hour across all addresses. While waiting, no password is checked (the right one is refused too). An attacker can make new sign-ins wait, but browsers already signed in keep working.
- **Host check:** instead of a required address list, any plain IP address, `localhost` and the machine's own name are accepted, plus `SINK_ALLOWED_HOSTS`. DNS rebinding always uses the attacker's domain name, so this blocks it without any setup. Refused with 421.
- **Framing:** `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` on every answer from Sink's port. Preview's web frame: `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"` (no top navigation); it always shows another origin, so `allow-same-origin` is safe.

## Checks on GitHub, images built on GitHub, safer deploy (2026-12-07, audit batch A)

- **Checks on every pull request** (`.github/workflows/checks.yml`): `npm ci`, build, typecheck, unit tests, on Node 24 (the image's Node). GitHub's runners aren't root, so the two "run as root" test failures don't happen there. No code style checker yet: ESLint would be a new package and needs the owner's OK (parked). Browser tests stay manual for now (parked: a nightly job with the fake Sink).
- `npm run typecheck` now builds `shared` first, like `npm test` (audit finding 18): on a fresh clone it failed with 100+ "not built" errors.
- **Images are built by GitHub Actions, not on the VPS** (`.github/workflows/image.yml`). On a merge to `master` it publishes `ghcr.io/<owner>/sink` and `ghcr.io/<owner>/sink-firewall`, each as `latest` and `sha-<commit>`. Layers are cached in GitHub Actions (`type=gha`, all stages); the npm install has its own layer keyed on the package files, and `npm ci` installs exactly the lockfile (audit finding 21). The firewall image (only `nftables` on Alpine) moved from an inline Dockerfile in the compose file to `Dockerfile.firewall`, so the compose file builds nothing and Dockhand only pulls. Both services have `pull_policy: always`, so a redeploy always fetches the newest `latest`. Why not build on the VPS: a full build there took long and used the VPS's CPU and memory next to LiteLLM; a GitHub build is cached and checked before it's used. The registry is private while the repository is: Dockhand logs in with a classic token that can only read packages.
- Every pull request also builds both images and starts the whole playground stack from `compose.playground.yaml` on the GitHub runner: real firewall rules in a real kernel, limits, Sink answering and signing in, `/app` not writable by `node`, the home network dropped. Nothing is published from a pull request.
- **Only one compose file** (audit finding 5): `compose.yaml` had no firewall, no dropped capabilities and no `no-new-privileges`; deployed from it, agents could reach the home network. Deleted, so it can't be picked by mistake. A test (`server/test/deploy-files.test.ts`) fails if a compose file without the firewall comes back.
- **Limits** (finding 25): `mem_limit` `${SINK_MEM_LIMIT:-12g}` (half the VPS's 24 GB, leaving LiteLLM room) and `pids_limit` `${SINK_PIDS_LIMIT:-4096}` on the Sink service; they cover Sink and every agent it starts. No CPU limit: the VPS's core count isn't known here and a wrong one would slow every build; parked.
- **The VPS's own address** (finding 6): optional `SINK_HOST_ADDRESSES` (IPv4 addresses or ranges, comma-separated) is dropped after the allow rules and before the final accept. Optional because the address isn't known to the repository; the firewall's log says so when it's unset, and `docs/DEPLOY.md` asks the owner to set it. A malformed entry stops the firewall, like `SINK_LOCAL_MODEL_SERVERS`.
- **Sink's own program files are read-only to agents** (findings 3 and part of 21): `/app` is no longer given to `node` (the user Sink and every agent run as); it stays root's, and the build removes group/other write bits there. Kept writable, on purpose (the owner's rule that any agent may set up the other harnesses, for example Codex installing an MCP server for Claude Code): `/data/home` (harness configs and logins), `/data/harnesses`, `/data/tools`, `/projects`, and Sink's data folder `/data/sink` (Sink itself writes there; walling it off from agents is finding 1, a later batch). Checked: Sink starts, signs in and makes a project with `/app` read-only; nothing in the server writes under `/app` (harness installs use `--prefix` in `/data/harnesses`). `read_only: true` for the whole container was not chosen: agents and harnesses write to many system places (`/tmp`, caches) and each would need its own exception; parked.
- **LiteLLM key** (finding 7): documentation only. A LiteLLM key of type **AI API** may call LiteLLM's model routes, including `/model/info` and `/v1/models` that Sink reads, and no management routes (checked in LiteLLM 1.112's route lists). Trade-off: such a key can't call `/key/info`, so the Usage view shows no LiteLLM spending for it (Sink already shows nothing rather than a guess when `/key/info` refuses).

## Spillage cleanup, step 2a: one door for agent programs (2026-12-07, batch C)

- **`server/src/agents/`** is the one place that starts programs an agent can change or that run agent code (`launch.ts`), builds their environment (`env.ts`) and knows where harness config folders live (`paths.ts`). Batch D changes these files to start agents as their own user and to move the config folders to the agents' side.
- **Two environment lists stay two**, now side by side in `env.ts`: the harness list and the Terminal / Run / Test list differ on purpose (the Terminal forwards `SSH_AUTH_SOCK`, `EDITOR` and `VISUAL`; harnesses get proxy and certificate settings). The plan said "merge into one with the same results"; one list can't give both results, so they are kept apart and moved word for word (checked with a diff). Git's list joins them in step 2c.
- **Sink's own helpers** (`ps`, `lsof`, later `du`) go through `server/src/sink-tools.ts`, not the launcher: they only read and never run agent code, so they stay Sink's own.
- The harness config paths had three copies (`litellm.ts`, `codex-rpc.ts`, `pi.ts`) plus two inline ones in `dsh.ts`; now one each in `paths.ts`, same folders as before.

## Spillage cleanup, step 2b: harness programs through the one door (2026-12-07, batch C)

- **Every harness program now starts through `server/src/agents/launch.ts`**: Pi, Codex, ACP harnesses, dsh, their version checks, and the `npm install` runs for installs and updates (they shared the same helper in each connector, so they moved together; step 2c then merges the ten install copies into one).
- **Claude Code** is started by the Claude Agent SDK through its `spawnClaudeCodeProcess` option, which Sink now fills with the launcher (`connectors/claude-spawn.ts`). With a custom start the SDK no longer reads Claude Code's error output itself, so the launcher passes it to the same handler Sink already used (`stderr` tail for error messages). Checked with the real Claude Code program (2.1.339, via SDK 0.3.334) against a fake model API: a turn finishes the same with and without the custom start, and Stop ends the program.
- **Codex's version check** used to run with all of Sink's own environment, secrets included (the only start that did). It now gets the harness environment like every other start. Small behaviour change, on purpose: the launcher requires an environment, so this can't happen again.

## Spillage cleanup, step 2c: one install helper, Git and Sink's own tools (2026-12-07, batch C)

- **`server/src/agents/install.ts`** replaces the ten copies of `npm install … @latest` / `npm uninstall` in the Claude Code, Codex, Pi and dsh connectors. Same packages, folders, flags and environment. Two small differences: the flags are now always in the same order (npm doesn't care), and dsh's **Delete** waits at most 2 minutes for npm instead of 3, like the other harnesses.
- **Git goes through the agent launcher.** Sink's own Git calls run with the project's hooks turned off, but **Commit** and other user actions run the project's hooks on purpose, and hooks are code an agent can write. Git's environment list moved to `agents/env.ts` (`buildGitEnv`), unchanged.
- **`du`** for Settings → Storage goes through `server/src/sink-tools.ts`, like `ps` and `lsof`.
- After this step nothing outside `server/src/agents/` and `server/src/sink-tools.ts` starts a program; the fence test's list for this is empty, so any new start elsewhere fails the tests.

## Spillage cleanup, step 3a: one table of what each harness is like (2026-12-07, batch C)

- **`shared/src/harnesses.ts`** holds, per harness, the fixed facts Sink needs: has its own page (dsh), keeps background subagents after a turn (Claude Code, Pi) and whether Stop ends them (Claude Code), reads its own session files once at start (Claude Code, Pi), needs LiteLLM's Responses API (Codex), the models' wire format (Claude Code: Anthropic), which saved default model it uses, which images and files it takes, how its transcript copy is merged (Pi's "restore from copy" rule), whether titles must be safe names (Codex) and its machine-specific program package (Codex). Added (ACP) harnesses get the defaults, as before.
- **Named by meaning, not by harness**: a new harness that behaves like one of these gets the same behaviour by setting the same fact, with no hunt through the code.
- What a harness reports at run time (Steer, Queue, images…) stays in its capabilities; the table is only for what Sink must know before asking.
- The harness colours and names (`DEFAULT_HARNESS_COLORS`, `harnessInfo`) stay in `types.ts` for now: moving them is churn with no gain for the fences.
- Server and shared code use the table now (`session-manager.ts`, `store.ts`, `storage.ts`, `transcript-merge.ts`, `attachment-rules.ts`, `types.ts`); the screen follows in 3b. Test `shared/test/harnesses.test.ts` pins the old answers (which harness did what, model formats, which attachments were refused).

## Spillage cleanup, step 3b: the screen asks the harness table too (2026-12-07, batch C)

- The screen (Sidebar, screen state, Chat, Composer, the dsh page, Breadcrumb, Settings and the phone screens) asks `hasChatSessions` / `harnessTraits` instead of comparing harness names. The phone files only got this same one-for-one swap.
- Settings → Models: which harness each model row picks from, and which group a row belongs to (model roles or a harness's default), come from a small list in `web/src/components/settings/model-roles.ts` and the harness table, instead of name checks.
- After this step no code outside the harness code compares against a harness name; the fence test's list for this is empty.

## Spillage cleanup, step 4a: the saved layout keeps its own limits (2026-12-07, batch C)

- The plan wanted every pixel number out of `shared/src/layout.ts`. Checking the code showed most of them are the **saved layout's own limits** (a Container's size between its minimum and maximum, a Floating's smallest size and staying on screen, how deep Tiles nest). Sink uses them when it checks and repairs a saved layout, on the server too, so they stay in `shared`. Only the screen-only rule (when a Panel shown as an icon opens again) moved to `web/src/lib/layout-sizing.ts`.
- The plan's "dead weight" list was wrong: those functions and numbers are used inside `layout.ts` itself. Nothing was deleted; the plan now says so.
- The fence test lists the record's limits with a reason each and flags any new pixel rule in `shared`.

## Spillage cleanup, step 4b: Panels behave by the Panel list, not by name (2026-12-07, batch C)

- Settings, Edit Layout and View were special cases by name in the layout code, against "every Panel behaves the same". The Panel list (`PANEL_REGISTRY`) now carries what made them different: `iconClick` (what a click on the icon does: open Settings, start Edit Layout mode; default opens a popup, and a Panel with its own click has no popup), `iconSize`, `inlineEditControls` (shows its own controls in place in Edit Layout mode, so it has one size and its section makes room for them) and `canBeCompact` (a section of only this Panel may be kept compact; checked when a saved layout is read).
- Settings' rules now follow `iconOnly` (a Panel that is only a button): its 57 px place in a Sidebar or Right Bar in Edit Layout mode and its own drawing there. Settings is the only such Panel today, so nothing changes; a new button Panel would get the same.
- The sizes of Edit Layout's in-place controls (232 wide, 44 tall) stay in the screen's layout code (`web/src/lib/layout-sizing.ts`), not in the shared Panel list, by fence 3.
- `shared/src/layout.ts` grew by 15 lines for the new fields; its limit went up with that reason. Step 4d splits the file.

## Spillage cleanup, step 4c: the Top and Bottom Bars keep their own drawing (2026-12-07, batch C)

- The plan asked to move every section onto Dockview, or say plainly if that can't work. It can't for the Top and Bottom Bars: a bar section is as wide as its content (View grows with its Tiles) up to its own limit, the bar shrinks sections from the left when room runs out, and a section only grows into free room (a Spacer or empty space). Dockview's grid gives every pane a set size, so it can't follow these rules without measuring and feeding back every content width.
- Floatings could be drawn by Dockview, but their resize edges would then work differently. That would be a change the owner sees, not a cleanup, so they stay as they are; it can be decided later.
- So there are still two drawing paths, but each rule lives in one place: section size rules in `web/src/lib/layout-sizing.ts` (with the icon size, gap and margin, which were written twice), the Sidebar and Right Bar's Dockview conversion in `dockview/section-dock.ts`, the bars' and Floatings' resize rules in `section-resize.ts`.

## Spillage cleanup, step 4d: the shared layout file split by job (2026-12-07, batch C)

- `shared/src/layout.ts` is now six files in `shared/src/layout/`. `layout.ts` stays as the list of public names, so nothing that imports it had to change.
- A sixth file, `queries.ts` (finding Tiles and Panels, labels), was added to the plan's five so `edits.ts` stays under the 1,500-line limit.
- The split was made by a script that moved whole blocks of lines and added the imports, so no code was retyped. Two small helpers moved to the file that reads saved layouts (icon alignment check, Tile share check) so no two files import each other.
- Helpers that two files share (`clamp`, `nextId` and a few more) are exported between the layout files but not from `shared`, so the public names stay exactly the same (154).

## Spillage cleanup, step 5a: the web addresses split by area (2026-12-07, batch C)

- `server/src/routes.ts` registers groups in a fixed order; each group is a function in `server/src/routes/` that adds its addresses to the same router. In Express the first matching address wins, so keeping one router and the original order keeps every address answering exactly as before. Separate routers per area would have changed when the 404 and the sign-in check run.
- What the groups share (the server's parts, GitHub sign-in, file roots, upload helpers, the worktree list) is made once in `routes/context.ts` and handed to each group. Three of these were made halfway through the old file; they are now made at the start, which changes nothing because they only do their work when an address is used (the drops folder is still cleaned at start-up, as before).
- The sign-in check stays one line in front of everything (`router.use(auth.requireApiAuth)`), as before. Each file says so at the top, and where the three open addresses are listed (audit finding 20 asked for the checks to be in plain view).

## Spillage cleanup, step 5b in two parts (2026-12-07, batch C)

- `pi.ts` is split in two PRs so each stays reviewable: part 1 moves the helpers outside the connector (a pure move), part 2 splits the connector function, whose parts share state, into files that share one state object.
- The moved install code finds Pi, its add-ons and Sink's own bridge add-on starting from the connectors folder, exactly as before; without that, the bridge add-on would have been looked for in the wrong folder.
- Helpers that two of the new files share are exported between them; `pi.ts` exports the same six names as before.

## Spillage cleanup, step 5b part 2: the Pi connector's parts share one object (2026-12-08, batch C)

- The connector was one function whose inner functions called each other and shared a few changing values (models and commands Pi last reported). To split it without changing behaviour, those values live on one shared object (`connectors/pi/runtime.ts`), each part adds its functions to that object, and a call into another part reads `pi.name(...)`. The parts are made in a fixed order when the connector is made; calls between them only happen later, while Sink runs.
- Each part lists its functions in a written-out interface instead of letting TypeScript work them out, because working them out would loop (each part's type depends on the shared object, which depends on every part).
- Checked with the real Pi before and after, against a stand-in model server: the same events for a plain turn and for an Ask-mode turn that is denied.

## Spillage cleanup, step 5c part 1: the Claude Code connector, the same way (2026-12-08, batch C)

- Split exactly like Pi: one shared object (`connectors/claude/runtime.ts`) with the options, running sessions, per-session settings and what Claude Code last reported; six parts add their functions to it; `connector.ts` is what the rest of Sink calls. The constants, permission modes and shared shapes that sat above the connector moved to `connectors/claude/types.ts`; `claude.ts` still exports the same four names.
- The SDK is still found the same way: it is looked up from the connectors folder's parents, which is the same search from one folder lower.
- Branch stacked on 5b part 2 (PR 75) because both remove a line from the same list in the fence test; merge 75 first.

## Spillage cleanup, step 5d: the Codex connector, the same way (2026-12-08, batch C)

- Same shape as Pi and Claude Code: `connectors/codex/runtime.ts` holds the shared object, five parts add their functions, `connector.ts` is what Sink calls. The connector's options, which were written inside the function's signature, now have a name (`CodexConnectorOptions`) so the parts can share them.
- For the test only, the real Codex was installed into a temporary folder on the test machine; nothing was added to Sink's packages.

## Spillage cleanup, step 5e: the session manager keeps its class (2026-12-08, batch C)

- The rest of Sink and the tests use `SessionManager` as a class (`new SessionManager(...)`, `manager.sendTurn(...)`), so it stays a class with the same methods. Each method longer than a few lines now hands over to a function in `server/src/sessions/` that gets the manager as `sm`; the body is the same words with `this` read as `sm`. Short methods stayed in the class.
- Those functions need the manager's state, so the class's members are no longer marked `private`. Nothing outside `sessions/` was changed to use them.
- Calls between the files go through the manager (`sm.finalizeTurn(...)`), not straight to each other, so a file never needs another's internals.

## Spillage cleanup, step 6: the Settings sections share the window's state (2026-12-08, batch C)

- The sections used the window's state directly (which harness is open, which popup, what is being saved). To move them without changing behaviour, that state stays in the window: it is gathered in one function (`useSettingsModalState`, the same lines in the same order) and each section gets it as `s`. So a section keeps what you opened or typed while you switch to another section and back, exactly as before.
- Only the Settings window's own helpers moved with the section that uses them (for example the model limits table with Models, the add-a-harness form with Harnesses).

## The wall, step 1: Claude Code's SDK library only from Sink's own copy (2026-12-08, batch D)

- The Claude Agent SDK is a library that runs inside Sink's own process. Sink used to load it first from the harness folder (`/data/harnesses`), which agents can change, so an agent could have put code there that runs inside Sink. Now Sink loads only its own copy (its dependency, read-only in the image, version fixed by `package-lock.json`). See `docs/WORK/WALL-PLAN.md`.
- The `claude` program itself still comes from the harness folder, stays stock, and is updated with **Update** as before. **Install** and **Update** now install only the program; an SDK copy left there by an earlier Install is removed at the next Install or Update (and by **Delete**). It is never loaded either way.
- Trade-off: the SDK library now updates with Sink's own updates, not with the **Update** button. Checked: Claude Code 2.1.337 (newest) with Sink's SDK 0.3.334 runs a plain turn and an Ask-mode turn with Approve. Settings → Harnesses shows the SDK version next to the program (it showed none before: the version lookup failed silently).
- Tests use a stand-in SDK through a test-only option (`sdkEntryForTests`) instead of planting one in the harness folder.

## The wall, step 2: the harness settings folders move to the agents' side (2026-12-08, batch D)

- Codex's, Pi's and dsh's settings folders (Codex's `config.toml` and login, Pi's `models.json` and sessions, dsh's home and LiteLLM overlay) sat in Sink's own data folder (`/data/sink/harness-home`). Once agents run as their own user they couldn't open them, and other agents couldn't set those harnesses up. They now live in `/data/harness-config` (`SINK_HARNESS_CONFIG_DIR`, set in the image only). Without that setting (the Mac, the fake Sink, tests) nothing moves.
- The move happens once when Sink starts: a rename on the same disk, or a copy that is put in place only when complete. A link is left at the old place, so an older image started on the same data still finds everything. If both places hold files, nothing is merged or deleted; the new place is used and Diagnostics says so.
- The Files Panel keeps the new folder private, as it was while it sat inside Sink's data folder (it holds Codex's login). `SINK-WEB.md` "Files Panel" says so.
- Chat attachments stay in Sink's own folder. Codex (images, files) and ACP agents (file links) get a copy in `/data/harness-config/sink-handoff/<attachment>/<its name>`, so Codex's history now shows the real file name instead of `<id>.bin`. Claude Code and Pi get the bytes from Sink and need no copy. The copy goes when Sink deletes the attachment. Sink never writes through a link an agent put in that folder.
- Codex's model check makes its temporary folder there too, not in `/tmp`.
- Old Codex sessions keep pointing at images in Sink's folder. Sink can still show them; Codex itself may not be able to open them again after step 4. Accepted: the image already went to the model when it was sent.

## The wall, step 3: what each harness keeps private, and how Sink reads and writes on the agents' side (2026-12-08, batch D)

- **Checked with the real programs** (Claude Code 2.1.337, Codex 0.174.0, Pi newest, normal `umask 022`): Claude Code makes each project's session folder `700` and each session file `600`, and `~/.claude.json` `600`. Codex makes its folders `755` and files `644` (one marker file `600`). Pi makes its folders `755` and session files `644`. Sink itself wrote Pi's `models.json` and its permissions file, and dsh's overlay, as `600`.
- **Decision: in step 4 Sink gets read access to every file (`DAC_READ_SEARCH`), nothing more.** Sink must read Claude Code's private session files (through the SDK in its own process and directly) to show history. It gets no right to write or delete other users' files. Considered: reading through a separate program as the agents' user for every read; too slow for the session list and history, and the SDK does those reads inside Sink.
- **Deleting a Claude Code session** needs write access to its private folder, so once agents are their own user Sink runs the delete as that user: a short Node program that uses Sink's own SDK copy (read-only) and calls the same `deleteSession`. Without a separate agent user (Mac, tests) nothing changes. Codex deletes through its own program already; Pi's session folders are writable by the agents' group after step 4 (`umask 002`).
- **Files Sink writes for the harnesses** (Codex's `config.toml` and model list, Pi's `models.json` and permissions file, dsh's overlay) are now `660`: readable by the harness and changeable by any agent (owner rule). They hold no keys, only the name of the variable that carries one. Sink refuses to write one when a link an agent made would lead it out of the harness settings folder.
- **Running Processes' ports** (`lsof`) are looked up as the agents' user, since only that user sees its own processes' open ports. Sizes in Settings → Storage (`du`) stay as Sink, which can read everything after step 4.

## The wall, step 4: Sink as `sink`, every agent program as `agent` (2026-12-08, batch D)

- **Users:** the base image's `node` (id 1000) is renamed `agent`, so every file agents already own keeps its owner and nothing big is re-owned. Sink runs as a new `sink` (id 1001) whose main group is `agent`. Only `/data/sink` changes owner (`sink`, mode 700), once.
- **How users switch:** the entry script (root) starts Sink with Debian's `setpriv` (already in the image, no new package; `gosu` is no longer needed and left out of the image) keeping four powers: switch user (`SETUID`, `SETGID`), stop another user's processes (`KILL`), and read and write files whatever their mode (`DAC_OVERRIDE`). Every agent program starts through `/usr/bin/setpriv --reuid=agent --regid=agent --init-groups --inh-caps=-all --ambient-caps=-all` (in `agents/launch.ts`), so it has no powers and can't switch back. `setpriv` replaces itself with the program, so Stop still reaches the same process.
- **Changed from step 3's decision (read access only):** Sink needs to write too. Projects from before the wall are full of files the agents' user owns with mode `644` in `755` folders, and tools that unpack archives keep making such files; with read access only, the Code Editor and the Files Panel couldn't save them. Considered: changing the mode of every existing file once (slow on big tool folders, and it would break `~/.ssh`, which must stay private), or saving through a separate program as `agent` (every Files Panel action would change). `DAC_OVERRIDE` keeps everything working as today. Cost: Sink itself could write root's files if a bug let an agent steer a write; Sink's file actions already refuse paths that lead outside their place, and step 5 limits what root inside the box may do.
- **`/data` belongs to root** (mode 755), so no agent can rename or replace Sink's folder in it. The harness settings folders move out of Sink's folder in the entry script (it needs root for that now); Sink's own move code still covers setups without the script.
- **umask 002** for Sink and every agent: files either side makes stay changeable by the other through the shared group. Sink's own folder is mode 700, so the group can't get in.
- **Sink's temporary folder** is `/data/sink/tmp`; agents get the normal `/tmp` and their own user name (`USER`, `LOGNAME`), not Sink's.
- **Started as a non-root user** (if someone sets a user in their compose file): users can't be switched, so the entry script says so in the log and agents run as Sink's user, as before the wall.
- **Rollback:** the previous image's entry script gives `/data/sink` back to `node` (same id as `agent`) by itself, and the link left at the old harness settings place still works.

## The wall, step 5: the box keeps only the powers it needs (2026-12-08, batch D)

- `compose.playground.yaml` now drops every power (`cap_drop: ALL`) and gives back only seven, which the entry script needs as root to set up folders and owners and start Sink: `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETUID`, `SETGID`, `SETPCAP` (to lower the ceiling below), `KILL`. Docker's usual others (making device files, binding low ports, changing file capabilities and more) are gone; `NET_ADMIN` and `NET_RAW` stay out, as before.
- Sink's ceiling (bounding set) is cut to its four powers when the entry script starts it, so even a way back to root inside the box couldn't give Sink, or anything it starts, any other power. Agents still have none, and `no-new-privileges` stays on.
- Tested on this Linux machine with exactly those seven powers and `no-new-privileges`, on a copy of an old volume and on an empty one: the entry script set everything up and every wall check passed. The **Docker image** check on GitHub runs the real stack with the real compose file.

## Files Panel drops: empty folders, and saying when they are missing (2026-12-08, batch E, finding 15)

- The last step of a resumable drop (making the empty folders) now takes the same places as every other file action: a project or a Files Panel root. It runs the private-files check on the target and on each empty folder, the same check the files of that drop already get.
- When that step fails, the files are already in. The Transfers row shows **failed** with "The files are in, but the empty folders could not be made (reason)" rather than **done**, so nothing goes missing silently. Retry sends no files again: it only asks for the folders again. Considered: a "done with a warning" state (new kind of row, more to build and test for a rare case).

## Errors nobody caught: keep running for a failed background step, stop cleanly for a crash (2026-12-08, batch E, finding 11)

- A promise error nobody handled (Node ends the program for these since Node 15) is recorded in Diagnostics and the log, and Sink keeps running. These come from fire-and-forget background work; ending every agent's work for one of them is worse than going on.
- An uncaught exception is different: Node's own advice is that the program's state can't be trusted afterwards. Sink records it, stops its agents the same way as for `docker stop`, and ends with exit code 1. Before, Node ended at once without stopping agents.
- The code is in `server/src/crash-guard.ts` so it can be tested without ending the test run.

## Failures on the screen: one error toast helper (2026-12-08, batch E, finding 19)

- `web/src/lib/report-error.ts` shows a failure as an error toast (title: what was being done; body: the reason). It works outside React too (the Code Editor's store), because the app registers the toast function once (`App.tsx`, for desktop and phone).
- The same title isn't shown again within 5 seconds, so a list that fails on every scroll doesn't flood the screen.
- Silence stays only where a comment says why (page closing, a number checked again soon, best-effort clean-up, clipboard fallbacks). Phone-only code (`phone-notifications.ts`) was left to Codex.

## Files shown from Sink's file address get `Content-Security-Policy: sandbox` (2026-12-08, batch E, finding 16)

- Every answer of `/api/projects/:id/fs/raw` (PDFs and pictures; every other type already downloads) carries `Content-Security-Policy: sandbox`. The browser then treats the file as coming from no address at all: no Sink cookies, no Sink addresses, no scripts, even if a PDF viewer one day ran the file's scripts.
- Chosen over drawing PDFs with `pdfjs-dist` (already used for thumbnails): one header instead of a new viewer, and the browser's own PDF viewer (search, zoom, print) stays.
- Checked in Chrome (in a frame and opened on its own). Not checked in Safari or Firefox; if either shows a blank PDF, remove the header line and draw PDFs with `pdfjs-dist` instead.

## More sign-in places hidden in the Files Panel (2026-12-08, batch E, finding 12)

- The owner chose the narrow list: `.kube`, `.pypirc`, `credentials.toml`, `.bash_history` as names anywhere in Storage, and `gh` and `gcloud` only right inside a `.config` folder. Not all of `.config` or `.local/share`, so ordinary tool settings stay visible and editable.
- A folder named `gh` elsewhere (a project folder, say) is not hidden; only `.config/gh` is.

## Agent setup files (2026-12-08)

- **GitHub update notices cover only the GitHub check tools, not npm packages.** Sink's npm packages follow "latest" on purpose, and a pull request per package would bury the owner, who merges by clicking through them. The check tools are few and pinned by major version, so a monthly grouped pull request is cheap.
- **`.editorconfig` matches the code as it is** (2 spaces, LF) and doesn't trim trailing spaces in Markdown, so no file needs reformatting. Prettier comes later in its own pull request.

## Prettier settings (2026-12-08)

- **Single quotes and 100 characters per line.** Tried 80, 100, 110, 120, 130, 140 and 160: 100 changes the fewest existing lines (about 9,800 of 109,000; only 3% of lines were longer than 100). Wider limits join many short lines, so they change more. Semicolons and trailing commas stay Prettier's defaults, which the code already mostly used.
- **Only code and settings files are formatted.** Markdown is written by hand (Prettier would rewrap tables and lists in the spec). YAML stays as written because the owner pastes the compose file into Dockhand. `Sink-design/` and `docs/` are design files and old notes.
- **Prettier is pinned to one exact version** (`3.10.2`, no `^`), because a new Prettier version can format differently and would turn GitHub's check red on unrelated pull requests. Raise it on purpose, in its own pull request, with `npm run format` in the same pull request.
- **The fence check's file-size limits were raised once, to the sizes after the reformat.** Prettier splits long lines, so 7 known big files got longer and 4 others (`ChatPanel.tsx`, `FilesPanel.tsx`, `codex-mapper.ts`, `git-panel.ts`) crossed 1,500 lines with no code added. The limits still only go down from here, now measured on formatted code.
- **`.nvmrc` says 24**, not 22.19: GitHub's checks and the Docker image use Node 24, and dsh needs 24.9 or newer. `package.json` still allows 22.19+.

## Chat replies and scrolling (2026-12-08)

- **A restarted turn keeps its earlier answer as an answer, in the same reply** (owner's choice between "same reply, split in two" and "a new reply"). It stays one turn because it is one turn for the agent: the changed-files list, Undo turn and the subagent's work stay together. The answer is a Work item marked with the time its run ended (`replyEndedAt`), and the screen splits the reply there into Work, answer, Work, answer. Splitting on the screen keeps the saved turn's shape, so old saved turns, the Steps Panel, Copy and Hand off work as before.
- **Only the main agent's own thinking and steps end its text.** A subagent's events carry the step that started it (`parentToolUseId`), which is how Sink already tells them apart everywhere else.
- **Following the newest output ends on the person's own scroll up, not on a distance.** "Within 56 px of the bottom" counted small scrolls as still at the bottom. The gesture (wheel up, finger down, keys, pointer held while the chat moves up) is what says the person wants to read; a move far from the bottom by other means (Find) still stops following too. Following starts again only at the very bottom (2 px), so reaching it is a clear choice.

## ESLint settings (2026-12-08)

- **Start with the recommended sets plus the rules that catch real bugs**: `no-floating-promises` and `no-empty` (audit batch A), and React's `rules-of-hooks` and `exhaustive-deps`. Every finding was fixed or, where the code is right, excused on its own line with the reason. No rule is set to "warn": a warning nobody must fix piles up.
- **Not turned on yet: React's newer rules for its compiler** (`set-state-in-effect`, `refs` and others, about 100 places). Sink doesn't use the React compiler, and they would mean rewriting many working Panels. **`no-misused-promises` comes next** (47 places, mostly Settings changes that fail silently), as its own pull request.
- **The rules that read TypeScript's types run on Sink's own code only** (`shared/src`, `server/src`, `web/src`). Tests and browser scripts get the plain rules; `any` is allowed in tests.
- **Lint runs after the build on GitHub**, because the server reads `shared/`'s built types.
- **Exact versions** (no `^`), like Prettier: a new ESLint can find new things and turn unrelated pull requests red.

## The health check follows the Workspace; what the walls are for (GPT's Stop and M3 review, 2026-12-19)

- **Healthy means the Workspace runs.** Docker's health check (`/api/health`) answers yes only while the Workspace service runs. In the image it can only run in its own control group (`SINK_WORKSPACE_CONTAINMENT=required`), so this one answer covers the compose settings, Docker 29 or newer, control groups version 2 and whole-group stop. Checking each of these separately would repeat what starting the Workspace already checks. The address is open without signing in (Docker can't sign in) and says only yes or no; the reason goes to Sink's log, which only the owner sees.
- **The walls are between Sink and the agents, not between agents** (findings 5 and 7). Every agent program runs as the same user, the same one as the Workspace service. So an agent that tries on purpose can move one of its programs out of the program's control group (Stop of that program then misses it, Stop of the Workspace still ends it), and an agent that reads another program's gateway pass can use it while that program runs. Neither gives a provider key, the Claude login through the gateway, or Sink's own files. A wall between agents would need a user per agent; M4 gives agents their own box with sudo, which makes such a wall pointless there.

## The health check asks the Workspace; one place for its command (GPT's re-check, 2026-12-20)

- **Healthy means the Workspace answers, not that it once started.** The check sends the Workspace the same small question Sink asks when it connects (`hello`), with Sink's token and protocol, and waits at most 3 seconds. That also catches a wrong token or an old Workspace, which the Workspace's own open `/health` address would not. It never starts anything and never waits for a restart.
- **Overlapping checks share one question.** `/api/health` is open without signing in, so anyone who can reach Sink could call it often; this way it can't pile requests onto the Workspace.
- **Only the change goes to the log**, once when it stops answering and once when it answers again, not every 30 seconds.
- **The command lives only in the image.** Two copies (Dockerfile and compose file) meant an old compose file could keep an old command over a new image. Docker uses the image's command when the compose file gives only timing.

## Mermaid diagrams while a reply streams (2026-12-09)

- **A Mermaid block is drawn only once its closing fence has arrived.** Before that it shows as plain code. Drawing every partial version made the block flip between half diagrams and code with each new word (and change height, which moves the chat). A file in Preview with a Mermaid block that is never closed also stays as code; Markdown counts such a block as running to the end of the file, so it is unfinished there too.
- **The on-screen watcher sits on an outer box that is always there**, not on the diagram box, which comes and goes.

## Wrap code in Chat code blocks (2026-12-09)

- **One saved setting, flipped from any block** (owner chose it on 2026-12-09 over a per-block button or a setting alone): `settings.chat.codeWrap`, saved on the server, so it is the same on every device and after a reload, and it goes with Export/Import. The Wrap button sits next to Copy on every code block; Settings → Chat → **Wrap code** is the same switch.
- **It wraps through one class on the Markdown box** (`sink-md-wrap`), not per block, so code blocks inside lists or quotes (which have no header and no button) and a Mermaid block's Code view wrap too. Code blocks in Preview's Markdown follow it as well, because they are the same code block.
- **Diff blocks don't wrap.** A diff keeps its +/− column and line colors lined up; it has no Wrap button.
- To keep the big-file fence, the settings shape and defaults moved from `shared/src/types.ts` to `shared/src/settings.ts` (same names, still exported from `@sink/shared`), and the store's yes/no settings use one small helper (`boolOr`).

## Your own messages as Markdown (2026-12-09)

- **The user's own messages show Markdown on the desktop too**, as they already did on the phone page. CHAT.md "Messages show Markdown and code blocks formatted" doesn't single out agent replies, and the owner expected it (2026-12-09).
- **Each line break the user typed stays a line break** (Markdown would otherwise join two lines into one), as the phone page already did for everything. Agent replies on the desktop keep normal Markdown line rules.
- **Text that looks like HTML shows as typed** in the user's own messages, on desktop and phone. A user writing about code types things like `<div>`; drawing or dropping it would change or lose what they wrote. Agent replies keep their current rules (desktop: safe HTML is drawn; phone: it is dropped).
- **The message box stays plain text while typing.** CHAT.md promises only that `- ` and `1. ` start a list there; a live editor would be a new feature.

## Silent failures: `no-misused-promises` (2026-12-09)

- **One helper for saving a setting from a switch or button** (`web/src/lib/save-setting.ts`): it starts the save and shows "Could not save the setting" if it fails. Code that waits for the save itself (Import settings, Restore defaults, Reset all) keeps using `onUpdateSettings` and handles the failure there. Chosen over adding `.catch(...)` at each of ~70 places, so the message is the same everywhere and can't be forgotten.
- **Where a job already handles its own failure** (shows it in its dialog or under the harness), the call is marked `void` and left as it is. Where it didn't, it now reports the failure with a message that says what failed. No rule exceptions were needed.
- **Error messages sit above dialogs and Settings** (toast layer 1100, dialogs 1000). A failure inside Settings was otherwise drawn under it. Approval and info messages move up too; they are small and in the top-right corner.
- **The rule is "error", not "warn"**, like the others: a warning nobody must fix piles up.

## Going public: the Providers spec (2026-12-09)

- **Providers replace "one LiteLLM for everything"** (owner): two provider types the user picks, Cloud and Your own server, with formats OpenAI-compatible, Anthropic and Ollama. LiteLLM is an own server like any other. Sink never guesses the type or format from an address, a model name or a server's answers.
- **A model's format comes from its provider, not its name.** The owner's `mac/` and `mac-oai/` names are handled by a general "Only models starting with" filter per format, which anyone can use, instead of name rules in the code.
- **Feature detection only turns extras on** (model list, context sizes, live numbers, machines behind a server) and shows what answered and what didn't. Real checks on the owner's servers: llama-swap answers `/v1/models` without context sizes while models are unloaded, has no `/openapi.json`, and answers `/metrics`; oMLX wants its key even for `/v1/models`.
- **No numbers built in for a machine or brand.** Order: the user's number, else the provider's, else none (the harness uses its own). Claude Code's local-only settings are set only for own servers.
- **One or many providers per session is a line in the harness table**, so a new harness needs nothing else. A "one" harness says so before switching provider, then continues the session with a restarted harness program, or offers a new session where it can't continue. Chosen over showing only one provider's models, because two sessions of the same harness can already use different providers.
- **Every harness is offered every model in its format.** The old per-server harness list (LOCAL-MODELS.md) is dropped: the owner said users know their setup, and Sink doesn't warn about fit.
- **Sign-in first, keys only where needed** (owner): cloud services' own sign-in where they offer one, a key otherwise; harness sign-ins for Claude Code and Codex. Keys stay in Sink's private folder and go only to their own provider's address (audit finding 24 made general). The docs say plainly that agents on one Sink can read every harness sign-in; better protection is parked.
- **Server Stats keeps its server types for now.** Dropping them would also drop the live Activity states Sink works out for oMLX and Strata, so that is the owner's choice (`OPEN-QUESTIONS.md`), not part of this spec.
- **Settings → Models stays** for model limits, Claude Code's roles and Model machines; Settings → Providers replaces Settings → Inference.
- **After GPT's review (2026-12-09):** providers get lasting ids (two providers can offer the same model name); **Add model by name** for servers without a full list; whole lists read page by page; https for cloud addresses; a key never follows a redirect or goes to another address; errors shown as plain text with keys removed; Codex's need for the Responses API is checked and said when a model is chosen (a fact, not a fit warning). "Own server" no longer means "local": a **Local models** setting per provider (On by default for own servers) decides Claude Code's local-only settings, because an own LiteLLM can pass requests on to a cloud service. Steps are smaller and each keeps the current setup working. Sink's firewall stays fixed at start and Sink says when it blocks a provider, rather than Sink opening the firewall (whatever Sink can reach, its agents can reach too). LiteLLM's `/model/info` and `/key/info` are brand extras: kept or dropped is the owner's choice (`OPEN-QUESTIONS.md`).

## Going public, step 2: the saved providers (2026-12-09)

- **Providers are the one source; the old settings are worked out from them.** Settings → Models (the LiteLLM address) and Settings → Inference keep their own requests and now change the providers, so there is never a second copy to keep in step. Chosen over saving providers next to the old settings, which could drift apart.
- **The old settings stay in the settings file**, written from the providers, so an older Sink image (DEPLOY.md "Going back to an older version") still reads them. An older Sink drops the provider list when it saves; the next start of the new Sink moves the settings in again.
- **Inference servers keep their ids as providers**, so their keys (saved by id in `local-server-keys.json`) need no move. They get no format ticked: today they serve only Server Stats, and ticking one would offer their models to harnesses next to LiteLLM's (PROVIDERS.md now says a provider with no format ticked offers no models).
- **The provider the old LiteLLM path uses is marked** (`oldLiteLLMPath`), until the harnesses move to providers (step 10 removes it). The LiteLLM key stays on the server (`LITELLM_API_KEY`) with the address approval of audit finding 24, unchanged.
- **"Set by the server"** marks the provider whose address was never chosen in Settings: it follows `LITELLM_BASE_URL` at each start, as the old address did until a setting was saved. Choosing an address in Settings takes the mark off; Reset all settings puts it back.

## Going public, step 3a: provider checks on the server (2026-12-09)

- **The check asks only the standard paths of the formats the user ticked**, all at once, 5 seconds each, and never decides a type or format from what answers. A server only for Server Stats (no format ticked) is asked its address and `/metrics`, so its status still shows.
- **Status comes only from what answered, not from the words.** An own server is Online when anything answered, Key refused when every answer was a refusal (401 or 403), Not running when the computer refused the port, otherwise Offline. A cloud provider is Key not valid on 401 or 403, Out of credit on 402, Rate limited on 429, Can't reach when nothing answered, otherwise Connected. Some services answer a wrong key with another error (Google: 400 "Please pass a valid API key"); then the status is Connected and the service's words show next to it. Chosen over reading the words, which would be code for one brand.
- **The provider's error words always show when an answer failed**, also next to Online or Connected, with the key and any bearer token removed and cut to 500 characters.
- **Pages:** a list that says `has_more` with a `last_id` is read on with `after_id`, at most 50 pages; a later page failing keeps what was read and says so.
- **A model the provider marks as embedding, rerank, image, audio or moderation isn't offered for chat**; one it says nothing about is.
- **Model names added by hand** are offered in each harness format of the provider, marked as added by name, unless the list has them already.
- **A changed address with a key on file answers "ask about the key"** (409 with `ask_keep_key`), and nothing is saved before the screen sends the answer. Keep or drop is explicit; a new key needs no question.
- **The LiteLLM provider keeps its old rules until step 10**: its address changes only through Settings → Models (or the server when set there), so the key's address approval (audit finding 24) stays the one gate; its check sends the server's key only to that approved address.
- **The saving code moved out of `store.ts` into `provider-store.ts`**, and the store keeps one-line Inference calls into it, so the old Settings → Inference addresses work unchanged.
- **Key refused comes from the model list** (added after the first browser test): a server that answers `/metrics` without a key but refuses the key on its model list shows Key refused, not Online, because the model list is what harnesses need.

## Going public, step 3b: the Settings → Providers screen (2026-12-09)

- **Settings → Providers replaces Settings → Inference on screen.** A local model server is an own server with Server Stats on (LOCAL-MODELS.md), so one list, not two. The old Inference addresses stay on the server because Server Stats (check, unload) and Import still use them.
- **The editor sits in the provider's card, as in `Sink-design/Settings-Dark`** (owner's catch: the first version used a pop-up editor copied from the old Inference screen, against the design). What answered and the models sit in the open card, under the editor rows; they aren't in the design, which predates providers.
- **Changes save at once** (Enter or leaving a field), as the rest of Settings (SETTINGS.md); only a changed address with a key on file waits for the "Keep the key?" answer. A new provider is the exception: its card has Cancel and Add provider, because nothing can be saved before it has a name, address and format.
- **A ready-made cloud service fixes its address and format**; Custom lets the user type both. A saved provider's type never changes.
- **The design's per-server Harnesses picker is left out**: PROVIDERS.md decides which harness uses which provider by format, and the design predates that.
- **Sink asks the providers when the section is shown and after a change**, as Settings → Inference did; checks at launch, every minute and when the picker opens come with step 4.

## Review A, part 1: the key rules in one place (2026-12-10)

- **One file holds the key rules** (`server/src/provider-keys.ts`): same scheme, computer and port; no redirects; text from a provider cleaned of the key. The Providers check, live Server Stats and Strata's unload all use it, so a later part can't grow its own rules again.
- **A short key (under 12 characters) is found only as a whole word.** Cutting it out anywhere would mangle ordinary text (a key "4011" would eat every "401"). Longer keys are found anywhere, also as they look inside a web address. Changed in the re-check (below): a short key is found anywhere, and text holding one is withheld whole.
- **Text that holds the key is dropped, not shown with a mark**, for model names and live numbers: a model name with a key in it is no model a user picks.
- **The key file remembers each key's address** under one extra entry (`$addresses`), in the same file, so the key and its address are always written together. An older Sink skips that entry (it is no key) and still reads the keys. Keys from before are paired with their provider's address at the first start. Changed in the re-check (below): no pairing; owner's choice. Rejected: storing the address in the settings (two files, the same gap as before).
- **A key whose address no longer matches is withheld, not deleted**: after an interrupted save Sink shows no key, and a new key replaces it. Nothing is lost that the user could need, and nothing is sent to an address the key wasn't given for.
- **Import uses the same address rules as Settings → Providers** (one check in `provider-store.ts`) and sends its "Keep the key" answer with the save; if a key appeared since the file was opened, Import stops and asks to open the file again. Moving Import fully to the providers stays on the Parked list (before step 10).
- **The data file warnings never carry the parser's words** (they quote the file): only "not valid JSON" or the error code, with the name of the kept copy.
- **Sign-in inside an address is refused everywhere and taken out of saved settings at start**, with a warning. Node's fetch can't send such an address anyway, so no working setup breaks; a dashboard link loses its password and the user puts it in again by hand.
- **Strata's own address gets no key** any more (another port than the server's address, PROVIDERS.md). If it asks for one, Server Stats says why Sink doesn't send it.

## Review A, part 2: saved providers never lost (2026-12-10)

- **Reset all settings changes the LiteLLM card only when the server sets an address** (`LITELLM_BASE_URL`): then the card follows it, as before. With none set, there is nothing to go back to, so the card stays as the user made it. SETTINGS.md: Reset never removes what the user added.
- **A damaged provider comes back from the old Server Stats copy when the file has one**, in its place and with its id, so its key stays with it. Only what that copy holds comes back (name, address, Server Stats); formats and models added by hand can't, because the copy never had them. Anything else Sink can't read is left out with a warning, and a copy of the whole file is kept first. Rejected: refusing to start (one bad card would lock the user out of Sink).

## Review A, part 3: honest checks with limits (2026-12-10)

- **Limits: 16 MB per answer, 30 seconds per check, 50 pages.** Large enough for the longest real model lists (several MB with descriptions), small enough that one bad server can't hold a check for minutes. When a limit stops a check, What answered says which one.
- **"Found" stays for a list that may be incomplete, with the reason next to it**, rather than a new result word: the models read are real and usable, and the screen already shows each answer's words.
- **The model list decides the status** (own server and cloud alike); other answers keep their own rows. Its words show next to the status first.
- **A Responses API 400 or 422 counts as offered only when it is a JSON error.** A web proxy's 400 comes as a page. Reading the words would be code for one brand, so the shape of the answer decides.
- **Two asks for the same provider at once share one check on the server**; on screen, only the newest check of a provider shows. Both, because two windows can ask at once, and one window can ask twice.
- **Refresh, not Check again**: PROVIDERS.md names it Refresh, and Harnesses' Refresh is a retry icon button too; DESIGN.md said + was the only action and now lists both. Providers takes `layers` (DESIGN.md, and the old Inference icon in `Sink-design/Settings-Dark`); Models (LiteLLM), not in the design and gone at step 10, takes the old `bolt`.

## Review A re-check, part 1: keys (2026-12-10)

- **No one-time pairing of old keys (owner, 2026-12-10: "I can add keys again if needed. Do we need to add code to Sink just to make one time transition easier?").** A key with no record of the address it was saved for counts as missing; the owner enters it again. GPT's point: pairing at start can't know which address a key was typed for. Rejected: pairing once (code kept only for one move, and it could pair a key with the wrong address).
- **A short key is found anywhere, and text holding it is withheld whole** ("Hidden: the text held the key."). A whole-word match missed "x4011y"; cutting "4011" out of every word would mangle the text. Short keys are rare, so hiding the whole text costs little.
- **Each saved key carries a version** (a random id kept in the key file, changed with every new key). "Keep the key?" answers carry it; a wrong or missing version is asked again. Rejected: comparing keys themselves on the screen (the screen never gets the key).
- **Import checks again just before it saves**, and stops before saving anything when a server it replaces changed. Saving all parts in one server step would be cleaner, but Import saves through several existing routes; moving Import to the providers is already on the Parked list (before step 10).
- **A pending LiteLLM address is not asked at all**, not even without the key. PROVIDERS.md says nothing goes to a new address before the answer; GPT was right that asking without the key still tells that address about Sink.
- **`withoutV1` touches the path only.** One shared helper for every place that took /v1 off an address; each used to have its own pattern.
- **A last guard on every provider question** drops the key headers when the address isn't the provider's own computer, even though every caller already checks: a later caller that forgets can't leak the key.

## Review A re-check, part 2: saved providers and honest checks (2026-12-10)

- **A rebuilt card keeps every field it still holds**; the Server Stats copy fills only what can't be read. Any rebuild or drop warns and keeps a copy of the file. Rejected: warning only when a card is dropped (a rebuilt card can lose the LiteLLM role without a word).
- **Limits over the whole check: 64 MB read, 20,000 models.** Four times one answer's limit, and far above any real list; one bad server can't fill memory over many pages.
- **A later page that stops keeps the list Found**, with "may be incomplete" and the page, whatever the reason. The models read are real; the status is decided by the first page only.
- **An own server where one format's list refuses the key shows Key refused**, even when another format's list takes it: a harness using the refused format would fail, and the words say which list refused. Rejected: Online with a note (the headline would hide a broken format).
- **A cloud 400 stays Connected, with the provider's words and a plain note that the answer doesn't say whether the key works.** Reading the words would be code for one brand (Google answers a wrong key with 400).
- **Responses API: a 400 or 422 counts only as a validation error**: a JSON `error` (OpenAI's way) or a `detail` list (the usual Python servers' way). Anything else is "doesn't say", not Found and not an error.
- **Paging styles Sink doesn't read are named, not followed** (`next`, `next_page`, `next_cursor`, `nextPageToken`, `cursor`, and the same under `links`, `pagination` or `meta`). Following them would mean guessing how each wants to be asked.
- **Checks start in one place, from what each check asks with** (address, formats, numbers address, model names, whether there is a key and its version). Sink already sends the settings to every window after any provider change, a key's too, so the list is read again on each and a changed key version starts one check.

## Review A, second re-check (2026-12-10)

- **Every claim was tested before it was fixed**: a test that fails on the old code, or the claim was dropped. All of GPT's claims that were fixed reproduced.
- **A key found only after undoing escapes hides the whole text**, like a short key: cutting it out of an escaped form can't be done cleanly, and such text is rare.
- **The key file is written before the provider, and put back if the provider can't be saved.** Rejected: one file for both (a bigger change to how keys are kept apart from the settings).
- **A withheld key is dropped when its provider moves**, never kept: it can't be the key the owner meant for the new address.
- **A saved card's typed key belongs to the computer it was typed for**, and its Name and Address fields follow a change saved elsewhere. Worked out on screen from what the card has, so nothing has to watch for changes.
- **Import stays as it is for now** (finding 23): the gap needs two windows changing the same server within the seconds of an Import, on a Sink with one user. The real fix is one import on the server, which is the Parked "Export/Import settings with providers" item, due before step 10.
- **A proxy's JSON error still counts as a Responses API**: telling it from a validation error needs the words, which would be code for one brand.
- **Checkpoint A closes after this round without a third GPT pass** (recommended to the owner): what remains are narrow cases, and the pre-public security audit covers keys and saved data again.

## Step 4, part 1: each provider's models (2026-12-10)

- **The last list is kept per format and per address.** A format whose list failed this time keeps its previous list; a list read at another address is never shown, so a provider moved to another computer never shows the old computer's models. Only a provider that can't be reached (Offline, Not running, Can't reach) shows its last list: one that answers but refuses the key shows what it says now, because the problem is then the key, not the computer.
- **The kept list is saved before the filter.** The **Only models starting with** filter and the models added by name are applied each time, also to the last list, so changing a filter while a server is off shows the right models.
- **Only models starting with takes several beginnings, separated by commas.** PROVIDERS.md says "a filter" per format; one beginning can't express the owner's own LiteLLM, whose OpenAI-compatible names start with `mac-oai/` or `pc-oai/`. A model passes when its name starts with any of them. At most 10 beginnings of 100 characters each; only for own servers (PROVIDERS.md).
- **When Sink checks:** every provider at start, own servers every minute (as the old LiteLLM check), cloud services only when Settings → Providers or the picker asks, so Sink doesn't ask a paid service every minute. The picker's address checks again what is older than half a minute.
- **One place runs checks** (`server/src/provider-models.ts`): Settings → Providers, the minute timer and the picker share a running check of the same provider with the same settings and key, and the latest result is kept per provider.

## Step 5, part 1: limits that fit the context (2026-12-10)

- **Lowered, not refused.** When a typed or default output limit or auto-compact point is above the context size, Sink uses the context size instead; the typed number stays saved, so raising the context later brings it back. Refusing the save would break today's PC defaults, which already set 128K for both.
- **`max_tokens` counts only for Anthropic.** Anthropic documents it as the most a request may ask for; oMLX and similar servers report a default there. Sink doesn't guess per server, so it reads it only for the Anthropic format.

## Step 6, part 2: the stack for anyone (2026-12-10)

- **Published on `SINK_BIND_ADDRESS`, default `127.0.0.1`** (the common way for self-hosted stacks: open only on the machine itself unless told). Reached from elsewhere through a reverse proxy, an SSH tunnel, or by setting a private address such as a WireGuard one.
- **No `VPS_WG_IP` and no transition code.** The owner sets three values by hand once (`docs/DEPLOY.md`), in line with the owner's preference for a one-off by hand over code that only eases a switch.
- **LiteLLM gets no free pass in the firewall:** it is an own server like any other, so it is listed in `SINK_LOCAL_MODEL_SERVERS`. No special case.
- **The stack makes its own network** instead of needing one made beforehand. Its name follows the stack (`<stack>_sink-isolated`), so the image check (stack `sinkcheck`) stays apart from the live Sink without an extra file.

## Step 7a: Pi uses providers (2026-12-10)

- **Pi's own way to name models:** each provider is its own Pi provider (`sink-<id>`) in Pi's `models.json`, and the session's model is Pi's `provider/model` name. That is how Pi itself names a model from a given provider (its `--model` takes `provider/id`), so nothing new is invented; the provider's lasting id is part of the saved model. LiteLLM keeps Pi's `litellm` name and plain model names, so chats from before keep working with no change to saved data.
- **Keys through the environment only**, the way Pi reads keys (`"$NAME"` in `models.json`), as LiteLLM's key already was: the file sits in the harness folder, which agents can read; the environment of Pi's own process is no less readable by agents (PROVIDERS.md says a harness's keys are readable by agents), but the key isn't left in a file.
- **The providers reach Pi through the runtime settings every harness already gets** (`LiteLLMRuntimeConfig.providers`), so the health check, the model list and each turn see them without new plumbing. The type keeps its old name until step 10 removes the old LiteLLM path.
- **No LiteLLM entry without an address**: real Pi refuses its whole settings file when one provider's address is empty.

## Step 7b: Codex uses providers (2026-12-10)

- **A chat moves to another provider by Codex's own fork.** PROVIDERS.md: "Where the harness can't continue the session under another provider, Sink offers a new session instead." Real Codex 0.175.0 refuses to reopen a chat under another provider, but its fork (a standard Codex feature) copies the whole chat to a new Codex chat under any provider. So the user's chat continues, with its history, instead of starting over; this is closer to what the spec wants than a new empty chat. Codex's old copy is archived (Codex's own archive, reversible), so it doesn't appear as a second chat in Sink.
- **"Says so first" is a note on each model of another provider** ("Continues this chat under <provider>") in the model list, before it is chosen, instead of a separate confirm step. Nothing is lost when the user picks one: the move happens at the next message and keeps the history.
- **Keys:** as for Pi, only in Codex's environment; a provider without a key gets no `env_key` line (Codex stops when a named variable is missing).

## Step 7c: dsh uses providers (2026-12-10)

- **Same naming and keys as Pi and Codex** (`sink-<id>`, keys only by the name of their variable in dsh's environment, dsh's own `apiKeyEnv` field). dsh's provider settings are pi-ai's, like Pi's, so a provider is OpenAI chat completions (`openai-completions`).
- **dsh is a "many providers" harness:** real dsh 0.2.2 moved one chat from one provider's model to another's. dsh does that in its own page, so Sink's model list didn't change.
- **No restart when providers change; a warning instead.** dsh reads Sink's settings and its keys only when it starts. Restarting it by itself could stop work that only dsh knows about (the same reason Sink already refuses to open dsh for a second address), so Settings → Harnesses says "Close dsh here and open it again". Standard for a program that reads its settings at start.
- **A provider without models is left out:** an empty list in dsh's settings would replace dsh's built-in model list for that name with nothing.
- **dsh's own Models page list stays hidden** while Sink gives dsh any provider (parked): dsh keeps one list and refuses a second, and keeping both would need Sink to read dsh's YAML file (a new package). Unchanged from before; now written down.

## Step 7d: added harnesses use a provider (2026-12-10)

- **One provider per added harness, chosen in Settings → Harnesses** (the standard way; the owner chose it, 2026-12-10). An ACP program reads one address and key from its environment when it starts and lists its own models, so a choice per harness fits how such programs are set up. A choice per chat would need a separate Provider control in the Composer for added harnesses only.
- **The standard variable names** of the OpenAI and Anthropic libraries. An Anthropic-format provider gets `ANTHROPIC_API_KEY` (sent as `x-api-key`), the way Sink's own check asks such a provider; the LiteLLM provider keeps exactly the old names (`ANTHROPIC_AUTH_TOKEN` and `LITELLM_API_KEY` too), so nothing changes for a harness that never chose.
- **Not chosen means LiteLLM's**, the same as before providers, with no change to saved settings. None means no address at all, so the harness uses its own settings.
- **A change reaches the harness at the chat's next message**: the program closes and starts again with the new address and key, and the chat continues through ACP's session loading (PROVIDERS.md "One": Sink restarts the session's harness program before that turn).

## Step 7e: Write message uses a provider (2026-12-10)

- **Only OpenAI-compatible providers**, as GIT.md says: Write message speaks OpenAI chat completions, the one format every such provider has.
- **Saved by the harnesses' naming** (`sink-<id>/<model>`), so the choice keeps working when the provider is renamed, and a LiteLLM model keeps its plain name with no change to saved settings.
- **The screen reads the providers' latest checks** (the same list Settings → Providers uses, read again every minute only while a provider's model is chosen) to gray out Write message; the server checks again when asked, so a stale screen can't send to a provider that went away.

## Step 8: Claude Code uses providers (2026-12-10)

- **The key goes as `ANTHROPIC_API_KEY` (`x-api-key`)** for a Settings → Providers model: Anthropic's standard, and the way Sink's own check asks every Anthropic-format provider, so what Sink checked is what Claude Code gets. LiteLLM's old path keeps `ANTHROPIC_AUTH_TOKEN` unchanged until step 10.
- **Local-model settings follow the provider's Local models** (PROVIDERS.md "Model limits"). LiteLLM's old path keeps them always on, as before.
- **Every role is the chat's model** for a provider's model, until roles can be chosen per provider (parked). Standard Claude Code settings (`ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`); without them Claude Code would ask the provider for Anthropic's own model names for its helper work.
- **Moving a chat to another provider is Claude Code's own resume** under the new address: the real Claude Code sent the whole history to the new provider, so no fork or new chat is needed (unlike Codex).

## Step 9a: Codex's own sign-in (2026-12-10)

- **Codex's own device-code sign-in through its app server** (`account/login/start` with `chatgptDeviceCode`, `account/login/cancel`, `account/logout`, `account/read`): the standard way to sign in on a machine with no browser, and the same calls Codex's own apps use. Sink shows the link and code and waits for Codex's own "completed"; it never sees a token.
- **`cli_auth_credentials_store = "file"`**: Codex's own setting for where it keeps the login. A server has no keychain, and "auto" could try one; "file" is the documented choice for that case. The file stays in Codex's own folder on the agents' side (HARNESSES.md: every agent can read it).
- **Codex's own model list from `codex debug models`**, as Codex describes each model, only while the sign-in is On and signed in. Sink already reads that list for Codex's own instructions, so no new call is needed; a name another provider also offers keeps that provider's entry.
- **Sign-in models are `sink-signin/<model>`**: the same naming as providers (`sink-<id>/<model>`), so the picker's provider groups and the "one provider per chat" rules work unchanged. Provider ids are random, so no provider is ever `sink-signin`.
- **Logging in turns Use own sign-in On**: a successful Log in is asking to use it. Off keeps the login and hides the models.
- **One address, `POST /api/harnesses/:id/sign-in`, with an action**, answered with the harnesses' cards: what waits and how it ended is shown from the card everyone sees, so two open screens never disagree.

## Step 9b: Claude Code's own sign-in (2026-12-10)

- **Claude Code's own `claude auth login --claudeai`, with the code pasted back**: on a machine with no browser it prints a link and waits for the code that page shows. That is Claude Code's standard way to sign in on a server; `claude setup-token` (a long-lived token Sink would have to hand over) stays parked, as the owner chose (2026-12-09).
- **Its own model list from Claude Code itself** (the SDK's `supportedModels()` with no address or key, asked once per login): the names Claude Code uses with a subscription, with their efforts, so Sink keeps no list of Anthropic's models.
- **A sign-in chat gets nothing of LiteLLM or providers**: no address, key, model roles or local-model settings, so Claude Code behaves exactly as when run by hand with that login.
- **The LiteLLM-role names are grouped "LiteLLM"**: they go to LiteLLM's models, so the name "Claude Code" is free for its own sign-in, as HARNESSES.md says (the group is named after the harness).
- **"No 1M context" only under 1M** (owner, 2026-12-10): a local model whose context is 1M or more keeps Claude Code's 1M context; an unknown size keeps the old safe setting.

## Review B, part 1: keys and codes never show (2026-12-12)

- **One cleaning rule for everything a session shows or saves** (`store.redact`): every provider key and the LiteLLM key in every form, plus the old secrets. Before, the chat used a rule that knew only the LiteLLM key while the error log knew all keys.
- **A failed sign-in keeps the harness's own words, minus secrets** (not a fixed "sign-in failed", as the review suggested): the owner's rule is to show the real error. The pasted code and anything that looks like a login token (32 or more key-like characters, a bearer token) are taken out.
- **Pi's error output is cleaned by whole lines**, so a key that arrives in two pieces is still found; the last unfinished line is kept when Pi ends.

## Review B, part 2: harnesses follow provider edits (2026-12-12)

- **A Pi with older settings is never used again**: its keys are in its environment from the start, so a new Pi is the only way it gets a new key. Any change in LiteLLM's address or key or a provider's address, key or model list counts (a model list changes rarely; Pi picks up its chat in the new Pi).
- **Codex: a working turn finishes in the old program**, and that program closes when its last turn ends; every new turn gets a new program. Stopping the working turn would lose work.
- **"Connected" means it reaches a model somehow**: LiteLLM, a provider found by its last check, or its own sign-in. A LiteLLM problem is then a warning on the card, said against LiteLLM.
- **A LiteLLM model named like a provider stays LiteLLM's** when no provider has that name; a provider with that name wins.

## Review B, part 3: sign-ins (2026-12-12)

- **One sign-in per harness, taken before its program starts**; a second Log in is refused with "A sign-in is already waiting".
- **Every Sink user sees and can use the waiting sign-in** (not tied to the user who started it, as the review suggested): everyone signed in to one Sink is its admin, and each person runs their own copy.
- **Claude Code gets 3 seconds to stop**, then is made to stop.
- **An account answer older than the last login change is dropped**, instead of asking the harness again in a loop.

## Real-account test on the Mac: fixes (2026-12-14)

- **A key on a server whose model list needs no key** (owner's choice, the standard way): when the list answers with the key, Sink asks it once more without the key. If it answers then too (NVIDIA's list is open to everyone), the card stays Connected and says plainly that the list says nothing about the key and that the key is checked when a chat starts. No chat message is sent to test it (that would cost tokens and needs a model). The same rule for every server.
- **Pi and dsh never send `store`** to any provider Sink gives them: pi-ai sends `store: false` to every server it doesn't know by name, Google refuses that field, and `false` is OpenAI's own default, so leaving it out asks the same of every server that knows it. Written as the provider's `compat: { supportsStore: false }`, Pi's and dsh's own setting; checked with real Pi 1.9.0.
- **Codex's own sign-in offers the account's own models.** Codex fetches the list for the signed-in account only when no catalogue file is set, so Sink's catalogue moves from Codex's config.toml to the command line of each Codex program Sink starts (`-c model_catalog_json=…`, Codex's own override; real Codex 0.175 takes it for app-server). Sink then reads the list with `codex debug models` in Codex's own folder, on Codex's own provider. A new login reads it again. Not testable here without an account: part of the next Mac test.
- **Codex's own sign-in offers Codex's built-in list, as Codex gives it (reverses the line above's PR 176 choice, owner's second Mac test, 2026-12-14).** PR 176 read Codex's list in Codex's own folder with its login. With a real ChatGPT login, Codex 0.177.4 there listed the models Sink itself had given it (the providers' models) mixed in with its own, still listed gpt-5.5, and when the reading failed Sink threw Codex's words away and every Codex model went with it ("Could not read native base_instructions", no sign-in group). Now Sink reads `codex debug models --bundled` in an empty folder, for Codex's instructions and the sign-in models alike: it depends on nothing Sink wrote, on no login and on no network. The list is shown as Codex gives it, and when the account can't use a model, the chat shows OpenAI's own words (the standard way: no guessing or filtering around OpenAI's list). When Codex can't give the list, its own words show on the Codex card and in the error. Sink's catalogue goes back into Codex's config.toml (Codex calls the `-c` setting deprecated); real Codex 0.175 and 0.177.4 both list Sink's models from it.
- **A harness with nothing to run on says so**, the same way for Claude Code, Codex and Pi: "<harness> has no models to run on yet. Add a provider with <format>-format models in Settings → Providers, or sign in with its own account." LiteLLM is named only when it has an address. The chat's model picker shows the same reason.
- **Claude Code's login stays in /data/home/.claude** (no change): Claude Code keeps it in its home folder, which is on the agents' side by design (one shared agent user, decided in batch D). The Mac test guide expected otherwise and is corrected.
- **A text field is always one step lighter than what it sits on**: a field inside a box that is itself on a card (the sign-in box) gets the new `card` surface.
- **A provider's details are folded**: what answered and its model list sit under Details, closed at first and kept open across re-checks; the provider's own words under the status show at most three lines there, all of them under Details. Add model, Move and Remove provider stay in view.

## Review B fifth re-check (2026-12-14)

- **Account labels: an allow-list.** Only an email address, optionally with a one-word plan name, is shown; anything else shows as "Signed in". A harness that one day gives a name without an email shows "Signed in" too, which is the safe side.
- **No fall-back to Codex's own catalogue for new chats.** Before LiteLLM or a provider lists anything, Codex offers no models, instead of names remembered from earlier chats.
- **Newest wins for shared checks and Pi's reports**, and Pi's report counts only under the same LiteLLM model details.
- **Checkpoint B closes when these are merged** (owner, 2026-12-14): no further GPT round; the real-account test on the Mac follows.

## Review B fourth re-check (2026-12-14)

- **An account label that holds a secret is not shown at all**, rather than shown with the secret cut out: the card says "Signed in".
- **Cancel answers after at most 20 seconds**, whatever the harness does; the program's place stays taken until it exits.
- **Only known Codex account types count** (`chatgpt`, `apiKey`); a new type Codex adds later shows as unknown until Sink knows it.
- **A harness's own remembered list counts only under the settings it was reported with**, and Pi's only for models LiteLLM lists now.

## Review B third re-check, part 4: older checks never win (2026-12-14)

- **One run per harness covers the sign-in read, the card and the model list**: a newer run makes the older one's later answers change nothing, and a refresh returns only once the newest run of each harness has ended. A sign-in change starts a full run (card and list) for that harness, without asking about the sign-in again.
- **A running turn's model list is dropped, not the rest of what it sends**, when a newer run started since the turn began: that run's list stands, and the "/" commands a turn learns are kept.
- **Checks of LiteLLM: the newest wins**, the same way, as long as the old LiteLLM road exists (step 10 removes it).

## Review B third re-check, part 3: saved default models (2026-12-14)

- **One rule for a saved default model**, in one function every place uses. A provider's model counts while its provider lists it, independently of LiteLLM; a LiteLLM model while LiteLLM lists it (or before LiteLLM's list is known, as before). A default that can't be used falls back to the harness's first model, as before; the Composer shows the model a new chat will use before it is sent.

## Review B third re-check, part 2: saved lists and sizes (2026-12-14)

- **What Sink keeps from a provider belongs to provider, exact list address and account**, checked each time it is used. The account is a plain SHA-256 hash of the key: it sits in Sink's own data folder beside the keys themselves, so it shows nothing that folder doesn't already hold (GPT asked about short, guessable keys).
- **LiteLLM's own saved list stays matched by address** until step 10 removes that road.

## Review B third re-check, part 1: sign-ins (2026-12-14)

- **Every code a sign-in used is remembered until Sink restarts** (in memory only), to be taken out of any later text about that harness: a harness can repeat an old code after its sign-in ended.
- **A sign-in's place is taken until its program has exited**, one rule for every way a sign-in ends. Cancel answers after at most 20 seconds; if the program still runs, the card says so and Log in waits.
- **An account answer that doesn't say yes or no counts as no answer**: the account stays unknown, never signed out.
- **An unknown account shows both Log in and Log out** on the card.

## Review B second re-check, part 3: harness cards and lists (2026-12-14)

- **Each harness waits only for its own sign-in check** before its card and lists: a harness's lists offer only its own sign-in's models, so another harness's answer is never needed.
- **One newest-wins rule for a harness's lists**, also for the lists asked again after a sign-in change, as for its card.

## Review B second re-check, part 2: provider lists and sizes (2026-12-14)

- **A kept model list belongs to an address and an account**: the account is a SHA-256 hash of the key in Sink's own data folder (`provider-models.json`, readable only by Sink), never the key. A list saved before has no account and is dropped, with no transition code (owner's rule): the next check saves it again.
- **Every `sink-` name is reserved**, also one without a model part: a saved default that names no provider's model is not used (the harness's first model is), and a chat with such a model says its provider is gone.
- **A size from the server behind LiteLLM counts only while the route still goes there**: checked each time it is used, so a removed own server or a moved route never keeps an old number.

## Review B second re-check, part 1: sign-ins (2026-12-14)

- **A sign-in's Codex keeps its words out of Sink's log**, all of them, not only the code: Codex can write the code before Sink knows it, so there is nothing yet to take out. One line says that it wrote a warning or error, so a failure is still noticed; its own words show on the card, without the code.
- **A sign-in ends when its program has closed**, not when the harness answers: Sink never runs two of one harness's sign-in programs.
- **An unconfirmed Log out counts as unknown**, not signed out and not signed in: its models leave the picker, and the card asks to Log out again.

## Review B re-check: a key in the agent's own reply (owner, 2026-12-14)

- **Agent replies are shown as written** (owner's choice, the standard way; review B finding 3's new part): Sink does not try to find and hide a key that an agent writes in its own reply. Agents can read their providers' keys by design, so an agent can always write a key in some other form, and the harness's own chat file keeps it anyway; a search would only look safe. Sink keeps hiding keys in its own messages and errors, and in the harness's errors and output that Sink passes on.

## Review B re-check, part 3: harness cards at once (2026-12-14)

- **Each harness's card goes out when its own check answers**, so the screen gets a few small updates instead of one late one; a check that started earlier never replaces a newer one's card.

## Review B re-check, part 2: provider lists and sizes (2026-12-14)

- **`sink-` names are Sink's alone** (changes review B's choice for finding 12): LiteLLM's list leaves out a model named like that, so a saved chat model always means one place, and a chat whose provider is gone says so instead of quietly moving. A LiteLLM model really named `sink-…` would have to be renamed in LiteLLM.
- **One catalog entry per name in Codex**: the smallest context size of every place that offers the name; Codex's own description when its sign-in offers the name.
- **No limits without a context size** for a provider's model, as PROVIDERS.md says. LiteLLM's old rows keep their behaviour until step 10 removes them.
- **"Working" means its key was accepted**: Online, Connected or Rate limited.

## Review B re-check, part 1: keys and sign-ins (2026-12-14)

- **Old keys stay in memory for cleaning** until Sink restarts: a harness started with a key keeps it as long as it runs, and Sink can't tell when every such program has stopped. They are never written down and never sent.
- **Log out says so only when the harness agrees**: the harness's own answer decides, as for Log in.

## Step 10a: Settings → Models per provider (2026-12-12)

- **The user's numbers are saved on the provider** (by model name), not in a separate list: removing a provider removes its numbers, and two providers can have a model with the same name. Editing a provider in Settings → Providers never changes them.
- **Each number on its own**: a typed context size with the provider's output limit is fine; each falls back to the provider's number separately.
- **A Claude Code role is one of the provider's own models**, or the chat's model when not chosen or no longer offered, so Claude Code never asks a provider for a model it doesn't have.
- **One table for every provider** (`ModelLimitsTable.tsx`): LiteLLM's old rows use it too until they go in step 10b.
- **Import is one request, checked whole** (review A re-check, finding 23): the screen sends the settings change and the providers together; the server checks all of it, then saves. Before, the screen saved one piece after another and could stop half way.
- **A provider set on the server is never in a settings file, either way**, like the LiteLLM address before it (audit finding 24).

## Review B, part 4: model sizes and lists (2026-12-12)

- **Same model name at two providers: Codex gets the smaller context** (not one Codex program per provider, as the review suggested): Codex's catalog is one file by name, and the smaller size is always safe. A LiteLLM model or Codex's own model of that name keeps its own entry, as before.
- **A picker that opens asks for fresh checks** (at most half a minute old); the screen doesn't wait for them: the harnesses' model lists update when the checks answer.
- **Right after an address or format change, only the models added by name** until the new check: an old list never stands next to a new address.

## Codex's sandbox inside Sink's container (2026-12-09)

- **Owner's choice: Sink's container and agent wall are Codex's sandbox** where Codex's own sandbox can't start. Inside Sink's container it can't: Docker's standard safety filter forbids the user namespaces bubblewrap needs, for Codex's bundled bubblewrap and the system one alike (tested with the VPS compose's settings and the agent user). Until now every Codex command in "Workspace write" or "Read-only" failed. Rejected: opening Docker's filter (a rules file next to compose; every agent would get more kernel access, and new users would have one more file to set up), and adding the bubblewrap package alone (it only hides the message).
- **Sink asks Codex itself** (`codex sandbox -- true`, as the agents' user, once per Codex program and again after an install or update), not "am I in Docker?". On a Mac, or a host where the sandbox works, nothing changes. Only a clear "no" from Codex counts; a check that didn't finish keeps the sandbox choices.
- **The Sandbox setting says it**: Workspace write and Read-only show as unavailable with the reason, Full access is the default and says Sink's wall fences Codex. Every turn runs with full access then, whatever a chat saved, and Codex's settings file names full access too, so Codex no longer logs the bubblewrap message.
- **The Composer gives way only to the harness's default.** A saved choice that can't be had gives way to the default when the default can be had, never to another option (so Pi without its permissions add-on still doesn't switch to Allow by itself). Sending checks the session's saved choices with the new ones in their place, so an old chat saved with Workspace write sends once the Composer sends Full access.

## Step 10b: LiteLLM reached like any other provider (2026-12-15)

- **No transition code** (owner's rule for step 10): old chats, saved defaults, typed numbers and added harnesses that used LiteLLM's own road are set again by hand once; Sink says so where it can (Write message, the chat's model).
- **An added harness that never chose a provider gets none**, instead of LiteLLM's, so no harness gets a provider it wasn't given.
- **10b and 10c merge together**: after 10b LiteLLM's old rows in Settings → Models still show but no longer reach a harness; 10c removes them.

## Step 10c: LiteLLM's old road removed from the harnesses (2026-12-15)

- **A chat with no model chosen** uses the saved default while its provider lists it, else the first model of the first provider that answered, else (Claude Code) its own sign-in's first model. Nothing guesses from names.
- **The harnesses' own model lists are no longer kept** (Pi's `get_available_models`, Codex's `model/list`): they only repeated what Sink gave them, and keeping them in step with the providers needed its own rules (review B re-checks 44, 49, 50). The picker shows Settings → Providers' models and the own sign-ins'.
- **Claude Code's "no experimental betas" follows the provider's Local models**, like its other local-model settings (PROVIDERS.md "Local models"), instead of a separate switch.
- **The image refusal before sending is dropped for now** (parked): no standard model list says whether a model reads images.
- **Part 2: the LiteLLM key's question moved to the LiteLLM provider's card** (Send key…), next to its address, which can now be changed there like any provider's. An address typed there stops following `LITELLM_BASE_URL`, as a typed address in the old Settings → Models did. The rule stays: the server's key goes to a new address only after a yes.
- **Part 2: Settings → Models' default-model pickers list what the harness offers** (its providers' and own sign-in's models), not LiteLLM's list.
- **Part 2: LiteLLM's old settings in a saved file are left out, not refused**, so an older settings file still loads; the owner types roles and numbers again per provider (no transition code, owner's rule).
- **Part 2: Server Stats' compacting sign matches a chat by its provider's address.** Chats that reach the server through LiteLLM aren't matched (parked), because where LiteLLM sends each model came only from `/model/info`, dropped by the owner's choice.


## Step 11: Model machines from the providers (2026-12-15)

- **A computer is online when any of its own servers answered**, and **Not running** counts: the computer refused the port, so it is on (PROVIDERS.md: "Not running: the computer answers"). The provider's own card says the server isn't running.
- **Blocked by Sink's firewall** and **Waiting for your OK** say nothing about the computer, since Sink asked nothing there: such a computer stays "not checked yet" unless another server on it answered.
- **A computer is named by its servers** ("LiteLLM, Home box"); its address shows on hover. The row uses the provider checks Sink already makes, so it adds no checks of its own.

## Step 12: Server Stats from standard addresses only (2026-12-15, owner's choice A)

- **Prometheus text and JSON are told apart by the answer**, not by a setting: an answer that is JSON is read by each value's path, otherwise as Prometheus text. One field, the numbers address, covers both (standard: `/metrics` when left empty).
- **A Prometheus sample's field is its name, with its labels when it has some** (`name{model="qwen"}`, labels in name order, so the field never depends on the order the server writes them). A labelled family also gets its plain name as the sum of its samples, so a row on `requests_running` keeps working when the model's name (a label) changes. Histogram buckets (`_bucket` with `le`) are left out: dozens per histogram, meaningless alone; `_sum` and `_count` stay. NaN and Inf are left out (shown as not available).
- **Ollama's `/api/ps` is always asked too**, with its fields under `ps.` (`ps.models.0.name`). It is Ollama's standard address for loaded models; another server answers it with 404, which is no problem and says nothing.
- **Running is decided by the server's own address**: a numbers address on another computer that doesn't answer says nothing about the server.
- **Live numbers in a provider's "What answered" is asked only while Server Stats is on** for it: a server used only for models has nothing to show there, and LiteLLM's `/metrics` needs its admin key, which made a working LiteLLM show "refused".
- **Rows belong to a server** (part 2), not to a kind of server: with no server types left, nothing else says which servers share a layout of numbers, and two servers of the same program can report different fields. The user's own rows of an old server type are copied once to each server that had that type; the ready-made rows go (owner's choice A: "the user's own rows stay"). Turning Server Stats Off keeps the rows, so turning it On again brings them back.
- **No ready-made rows, states or Restore defaults**: they were made for oMLX and Strata. An Activity row starts empty, and its progress bar shows only its percentage, since what the two fields count is the server's own.
- **Export carries each server's rows inside its provider**; Import gives them to the provider of the same name (ids differ between Sinks). The rows are checked before anything is saved, so a bad row saves nothing.
- **A compacting chat is named on a line above the rows**, since there is no ready-made Context row any more. A chat counts for the server when its model is that provider's, or another provider's at the same computer and port (the same server entered twice, for example once per format).
- **The picker and the Panel say "Key needed" and "No numbers from X"** apart from "Not running": a server that answers but gives no numbers, or wants a key, is running, and saying "isn't running" sent the user looking in the wrong place.
- **Strata and oMLX now need their numbers address typed** where `/metrics` isn't right (Strata answers `/metrics` at its own address, not at llama-swap's; oMLX's admin numbers aren't a standard address, so oMLX shows what `/metrics` and `/v1/models` give). No transition code: the owner turns Server Stats On and types the address once.


## Server Stats: simple setup and ready-made rows (owner's choice, 2026-12-25)

- **The owner eased step 12's "no brand-specific parts":** Sink may keep a list of known servers for ready-made rows and for where their numbers are. The rows are only a start: the user changes, removes and adds rows. Servers Sink doesn't know work the same as before, through the list of numbers.
- **The switch is only on the card in Providers** (owner, 2026-12-25; for a few hours it was in both places). A list of switches in Settings → Server Stats looked out of place and pushed the numbers down. One line there names the servers that are Off, so nobody looks for a missing tab again.
- **Readable names come from Prometheus' own naming rules** (the unit at the end, `_total` on counters) and the server's HELP lines, not from a list of names. A wrong guess only gives a clumsy name or format, which the user can change.
- **Percentages, temperatures and speeds of several cards are never added up** in the list. The plain field still holds the sum, so rows made before keep working.
- **Taking a tick away hides a row the user has changed** instead of removing it: a tick should never cost work.
- **Known servers are one list of data** (`shared/src/known-servers.ts`), not code per server, so one more server is one more entry. Sink recognizes a server by a field only it reports; names and addresses would be guessing.
- **Ready-made rows are worked out while shown and saved only with the first change.** So a server that reports more later gets those rows too, a better list in a new Sink reaches everybody who changed nothing, and showing a Panel never writes settings.
- **Rows already saved win, also an empty list.** Those servers get **Add ready-made rows** instead.
- **A known server's own address is asked only after `/metrics` says 404,** on the server itself, so the key goes nowhere new, and an answer that isn't that server's is ignored.
- **Behind llama-swap the numbers come from the loaded model's own address** (issue 156), read from llama-swap's `/running`. Checked in llama-swap v286's code (2026-12-25): a request through `/upstream/<model>/` starts a model that isn't loaded, and every such request restarts the timer that unloads an unused model (`Hold` in `process_command.go`). So Sink doesn't fall back to `/upstream`, not even for a ready model, and says instead what keeps it from reaching the model. Strata listens only to its own computer unless started with `--host 0.0.0.0` (its `server.py`, same day).
- **A key for the loaded model's numbers is the user's choice, None at first** (owner, 2026-12-27, after a proposal by GPT). It is the usual way: Prometheus also has the sign-in set for each address it reads, and passes nothing on by itself. It is one setting for any server whose numbers are at another port, a typed address too, with no server's name in it. It is on the server's card in Providers, where its keys are, not in Settings → Server Stats.
- **Numbers key goes back to None with a new address, and a settings file can't set it.** Otherwise a changed address or a file could send a key somewhere the user never chose. With a chosen key, a program that took over that port on the same computer could read it; that is why it isn't on by itself.
- **"localhost" in `/running` means the server's computer;** any other computer in it is not asked. A typed numbers address still wins and is the only one asked.
- **Strata's JSON is read beside its Prometheus text** (owner, 2026-12-27), because only the JSON tells how far the current request is. The text stays first: it is the standard, and has the descriptions. Which part of the JSON is one word in the list of known servers. The values are ordinary fields in an ordinary Activity row: the owner wants no custom field. Rejected: JSON in place of the text, which would rename every field in the rows people have.
- **% uses the row's own maximum** (owner, 2026-12-28). A row knows its total already (the bar is drawn with it), so choosing % must not need the same field a second time. Whether a value is a share already comes from its name (`_percent`, `_pct`, `_perc`, `_ratio`, `util`), by Prometheus' naming rules, the same for every server. With the usual maximum of 100 (or 1) both ways give the same number. Rejected: "not available" for bytes without a total (Sink does know the amount), and a row that refuses the format.
- **No speed worked out from counters** (vLLM): Server Stats shows only what a server reports.
- **Off keeps the typed addresses** in a field of its own (`statsWhenOff`), so "has `stats`" still means On everywhere.

## Step 13: installing for strangers (2026-12-16)

- **`ps` and `lsof` are installed in the image** (owner's OK, 2026-12-16): Sink already asked both for the Run Panel's memory and ports and Preview's ports, but the slim base image has neither (checked: `node:24-trixie-slim` lacks both), so in Docker those numbers stayed empty without an error. Debian's `procps` (GPL) and `lsof` (its own free licence), a few hundred KB; the image check now fails if either is missing.
- **A copy before a new version saves, not a newer format the old one keeps** (review A finding 1): an older Sink can't be taught to keep fields it doesn't know, and no transition code is wanted. So a new version copies Sink's own files first, and going back is: older tag, then the copy put back by hand (rare). Only top-level files are copied (settings, keys, lists: small); chats' folders stay, since no version rewrites them whole. A copy that can't be made stops Sink, because changing files that couldn't be kept is the thing this guards against.
- **The build cache is capped by size** (15 GB, oldest layers first) on top of the weekly clean-up: a week of builds alone filled 69 GB.
- **Behind an HTTPS reverse proxy, Preview and dsh follow Sink's own page** (M0): `https://` when Sink's page came over HTTPS, on the port the proxy serves them at. The standard way (Caddy, nginx, Traefik all send `X-Forwarded-Proto` and `X-Forwarded-Host`), believed only with `SINK_TRUST_PROXY=true`, the same switch Sink's page already used. The ports are said in settings rather than guessed, because a proxy's ports can't be seen from behind it.

## Google's own format (2026-12-16, owner's choice after spike S3)

- **Google gets its own format, the Gemini API**, instead of Google's OpenAI-compatible address: Google's newer models give a code with each tool use (a "thought signature") that the next request must send back, and in the OpenAI-compatible format Pi never sends it (Pi 1.8.0 and 1.10.0 read; the same failure is reported for other tools). Google's own format is Google's standard, Pi and dsh have it built in, and it sends the code back (checked with real Pi 1.9.0, 1.10.0 and dsh against a stand-in). Standard, not Sink's own invention.
- **A provider with the Google format has no other format.** Its address holds its version (`…/v1beta`), which no other format's paths share, so one address can't serve both. dsh asks the same ("a provider speaks one protocol"). The other way, two addresses on one provider, would be Sink's own idea and is not needed.
- **Which harnesses get it:** Pi and dsh (their library speaks it). Codex needs the Responses API, Claude Code needs Anthropic's format, and an ACP agent is told an OpenAI or Anthropic address; none of them speak Google's, so they don't get these providers.
- **Paging the Google way** (`nextPageToken`, answered with `pageToken`) is read for every list: it is Google's general API rule, not code for one server.
- **No transition code** (owner's rule): a Google provider added before stays OpenAI-compatible and works as before; the owner adds the ready-made Google again to use the new format.

## The workspace service, part 1 (2026-12-16, M1 of the new design)

- **The service runs as `agent`**, the user agents run as, not as root. It only needs what agents can do anyway, and programs it starts (part 2) are then `agent` without a switch of user. The start script (root) reads the token, which only root can read, and hands it over; the service removes it from its own surroundings so programs it starts never get it.
- **File jobs follow the usual remote file system shape** (common: VS Code's FileSystemProvider has stat, readDirectory, readFile, writeFile, rename, copy, delete, createDirectory). Reading from a byte position uses HTTP's own `Range` header (standard, RFC 9110); several ranges in one request get the whole file, which HTTP allows. Saving writes a hidden file beside the target and renames it into place (standard atomic save); "only if it doesn't exist yet" uses a hard link, which fails if the name appeared meanwhile (standard). Rename without replacing checks first: Node has no "rename only if missing", and Core asks before replacing anyway.
- **The service keeps to its folders** (the projects folder and storage), also through links: a second fence behind Core's own checks, so a mistake in Core can't reach the rest of the box. It is not a wall against agents (they have sudo in the Workspace).
- **Error kinds:** the plan's list (not found, not allowed, too big, timed out, workspace down, version mismatch) plus four it needed: `bad_token` (401, the standard answer to a wrong password), `bad_request` (a wrong path or field, also "the folder isn't empty"), `already_exists` and `failed` (anything else, with the system's words).
- **The health check needs no token** and says only "ok": Docker's health check runs without it (common).
- **Protocol number and build id in a header on every request and answer** instead of a first message: plain web requests have no "first message", and a header is what HTTP APIs use for versions.
- **A folder with more than 50,000 entries answers "too big"** instead of an endless list (Sink's file search already stops at 20,000 visited).

## The workspace service, part 2: programs (2026-12-16, M1 of the new design)

- **Output is numbered by byte, stdout and stderr together**, and Core reconnects with "from byte N": the way Coder's reconnecting terminal and the plan (section 5.3) do it. A byte count can't drift between the two sides, unlike a count of messages.
- **One live connection per program, and a new one takes over** (the old one is closed with its own code). Core reconnecting after a drop it hasn't noticed yet is the common case; two readers of one program would need rules for who gets the input.
- **A connection that falls behind by 8 MB is closed** instead of the program being slowed down or the service keeping unlimited output. Core reconnects from its last byte and loses nothing as long as it is within the 4 MB kept.
- **Messages are JSON text with base64 output** rather than a binary format of our own: every message can be read in a log or by hand. It costs a third more bytes between two boxes on one machine, which is cheap.
- **The window size is not a message of the service.** The Terminal's helper already reads it from its input (today's `terminal.ts`), and the plan keeps that helper; the service stays the same for every program.
- **"Run to the end" is its own plain request** (`POST /v1/run`), besides starting a program: Git and version checks are many short programs, and one request each is simpler and faster than a live connection each. Same process-group stop on its time and output limits as Node's `execFile` has today.
- **Ended programs stay listed for 10 minutes**, so Core can find a program again after its own restart (section 5.4) and read how it ended.

## The workspace service, part 3: forwarding, zips, start (2026-12-16, M1 of the new design)

- **Forwarding is plain HTTP and raw socket joining for live connections** (common: how http-proxy, code-server's `/proxy/<port>/` and Codespaces do it). Headers that belong to one connection (RFC 9110, section 7.6.1) and Sink's own headers are dropped both ways; everything else passes as sent, cookies and the browser's `Authorization` included. A port with nothing listening answers a new kind, `port_closed` (502, HTTP's "bad gateway").
- **The token has its own header on forwarded addresses** (`x-sink-workspace-token`), so a dev server that uses HTTP sign-in still gets the browser's `Authorization`.
- **Zips keep Download as zip's rules, sent as data**: Core sends its private-file rules (names, pairs like `.config`/`gh`, whole folders) instead of the service knowing them, so the rules stay Core's. The zip list's size comes in the answer's headers, and progress (bytes of the files read) can be asked by an id while it runs: the zip's own bytes are packed, so they can't tell how far it is.
- **The token reaches the service on its input**, not in its surroundings: every program of the same user can read another's surroundings (`/proc`), so this keeps it out of easy reach, though with sudo on an agent can still get it (plan section 5.2: it is no secret from agents). The file is closed once read.
- **`setpriv` starts the service as `agent`**, as Sink's own one door already does (`server/src/agents/launch.ts`): the same process id, so Docker's stop reaches it, and no special powers.

## The workspace service, M2a: Sink's side (2026-12-16, M2 of the new design)

- **Sink starts the service itself until the Workspace box exists** (plan section 5.8: one way of working, never a "local" and a "remote" one). It runs as the agents' user through the one door for agent programs (`agents/launch.ts`), so fence 4 holds. Started in `server/src/index.ts` already now, though nothing uses it yet, so the Docker image check proves it runs as `agent` in the real image before M2b relies on it. A failed start is recorded and Sink runs on; from M2b on it is needed. Connecting to a service in another box (`SINK_WORKSPACE_URL`) comes with M4, where the token goes through the read-only settings folder: building it now would be code nothing can test.
- **Any free port, named on the service's first line** (common: Vite and Jupyter print their address the same way). A fixed port could clash with an agent's dev server. The address must be 127.0.0.1, or Sink refuses it.
- **A fresh token at every start, on the service's input** (the same as `start.sh`), never in its surroundings or command line.
- **The service goes when Sink goes:** started with `--exit-with-parent`, it checks every second that its parent is still Sink and otherwise stops with its programs (custom but common: Linux's "tell me when my parent dies" setting can't be reached from Node). So a killed Sink leaves nothing running, as before the service existed. Terminals surviving a Sink restart comes with the Workspace box (M4), where the service is not Sink's child.
- **Restarts:** 1 s, 2 s, 5 s, 10 s, then every 30 s; running a minute counts as a good start (common supervisor rule, like systemd's restart delays).
- **Live connections reconnect for as long as they are wanted** (plan section 5.3: a program keeps running while Core can't reach it), 0.5 s up to 10 s. A refusal that waiting won't change (wrong token, another version, no such program, not allowed, a wrong request) ends it with the reason, and so does a message Sink can't read (a lying service won't improve by asking again). Pings every 15 s find a connection that silently died (the standard WebSocket keep-alive).
- **Output past a gap is said as lost, never hidden**, also when the service skips bytes without saying so; output Sink already had is dropped, so a reconnect never doubles a line.
- **Input typed while reconnecting waits, up to 1 MB,** and goes in order once back; more is refused with a plain message rather than kept without end.
- **Answers are checked by hand-written checks** (`server/src/workspace/shapes.ts`), not a schema package: no new packages. Each check builds a fresh value with only the known fields, so nothing odd (such as `__proto__`) is passed on.
- **Watching a folder is a live connection per folder** that sends changed names, gathered for 100 ms; more than 1,000 names, or a reconnect, says "something changed" without names (the same idea as VS Code's file watcher, which then reads the folder again). Node's own watcher, as Sink uses today.

## The workspace service, M2b: programs (2026-12-16, M2 of the new design)

- **One door, same shape:** `agents/launch.ts` keeps its functions; they hand back a stand-in with the shape of a Node child process (`server/src/workspace/child.ts`), backed by the service, instead of a real child (common: an adapter, so 19 callers stay as they were). Its events come in Node's order (`spawn`, then `exit`, then `close` once the output was read; `error` then `close` for a program that doesn't start, with Node's `ENOENT`/`EACCES` codes), so callers' checks keep working.
- **What differs from a Node child, on purpose:** the process number is known only from `spawn` on (the start is a request); a stop reaches the program's whole process group (each program is its own group in the Workspace; before, a harness program's stop reached only the program, which could leave its helpers behind); output lost during a long drop is announced (`lost`) and shown in the Terminal and Run, never hidden; a program the service lost (it restarted) counts as ended by SIGKILL with the reason.
- **Running to the end** (Git, version checks, installs) uses the service's `/v1/run`; failures keep the shape of Node's `execFile` (`code`, `stdout`, `stderr`, `killed`). When the caller gives up (its time limit, or Git's abort), the service stops the whole group: its request was cut (common: a request that goes away cancels its work). Time limits and output are capped at the service's own limits (30 minutes, 64 MB).
- **`ps` and `lsof` run in the service** (plan section 5.5): the Run Panel's memory and ports and the Terminal's "running now" line. The service's process list now carries each command line (cut to 1,000 characters), which the Terminal needs.
- **Sink starts the service in the background and keeps trying;** a program started meanwhile waits up to 30 s, then fails with "Workspace not reachable" and the last reason. Sink's own pages work without it.
- **In Docker, Sink starts only the service as `agent`** (through `setpriv`, as before for every program); every program runs as `agent` because the service does.
- **A live connection that waits to reconnect keeps Sink's process alive** (like an open connection would); the service's own process doesn't (Sink's web server does).
- **The unit tests start a service next to them** (`server/test/workspace-for-tests.ts`, loaded by `npm test`), working in the whole disk so tests can use any temporary folder (plan section 5.8: one way of working, tests included). Server test files get it before their first test, as Sink starts it at start-up. **Tests wait for what they check, never a fixed time** (common): the turn's start now asks git through the service, so the harness is reached a few milliseconds later, and tests that waited 30 ms failed on a busy machine. Longer fixed waits would only move the line; a shared `waitFor` (at most 5 s) waits for the event itself. Other test files start one only when a test starts a program.
- **Not yet:** a Terminal surviving a Sink restart. The service started next to Sink goes when Sink goes (M2a), so its programs do too, as before. That comes with the Workspace box (M4).

## The workspace service, M2c part 1: files of the File Explorer and the Files Panel

- **Every file call may name a `within` folder** (common: remote file systems check every path against a workspace folder, as VS Code's remote file system does with its workspace folders). Sink names the project folder; the service checks, links resolved, that the path stays inside it, in the same step as the work. The `within` folder itself can't be deleted, renamed or replaced. Sink only checks how a path is written before asking (no `..`, no empty parts).
- **A link is acted on itself for rename, delete and save** (standard: what `mv`, `rm` and editors' atomic saves do). So a link inside a project that leads out of it can now be renamed or deleted; before, Sink refused it because it looked where the link led first. Reading, listing and writing into a folder through such a link are refused, as before.
- **The private-file rules stay in Sink and are checked before asking** (custom, as before; the rules are Sink's own list). Sink asks the service where paths really lead (`POST /v1/fs/realpath`, a list of paths in one call; nothing is told about places outside the workspace folders) and then decides. Sink's own data folder is compared on Sink's own disk, as it is Sink's.
- **Failures become Sink's own messages** with the project's paths (`server/src/project-files.ts`), never the Workspace's full paths: not there 404, taken 409, out of the project 403 "Path resolves outside project folder", refused by the disk 403, Workspace not reachable 503.
- **Dropped files go to the Workspace 8 at a time** (each is its own save, written in full before it is put in place). Every name is chosen before the first file is sent, so the order doesn't matter; after a failure no new file starts and the answer waits for the ones on their way. A bundle sent again while the first try is still being placed gets the first try's answer.
- **The Files Panel always shows Projects and Storage**: they are Workspace folders the service makes when it starts, so Sink doesn't look for them on its own disk.
- **Still on Sink's own disk until the next parts of M2c**: downloads, zips and previews (part 3; zips then get the private-file rules as data), the Git Panel's file reads, the change tracker, storage sizes and project folders (part 4). The old path check (`resolveInsideProject`) stays for them until then.

## The workspace service, M2c part 2: the Code Editor

- **A save keeps the file's permissions** (standard: editors' atomic saves keep the mode). The service writes the whole file next to it, then puts it in place, keeping the old file's permissions; Sink's own save made a new file with default permissions, so a script lost its "runnable" mark.
- **A save into a missing folder makes the folder**, as before.
- **The size and date of an opened file come with its bytes** (one read answers all three), so they can't belong to different versions of the file.
- **Watches start once the service is asked** (the folder is first checked to be in the project). After a lost connection the service can't say what changed, so the Code Editor checks every open file of that folder again; a folder that goes away reports its open files as deleted.

## The workspace service, M2c part 3: downloads, zips and previews

- **Downloads and previews answer like a static file server** (standard: RFC 9110 ranges, `Accept-Ranges`, `Content-Length`, `Last-Modified`, `HEAD`). One part per request; a request for several parts gets the whole file, which the standard allows. Before, Express's `sendFile` did this from Sink's own disk; now Sink passes the part asked for on to the service.
- **A chosen zip item that is gone, or leads out of the project, is left out and counted**, not a refusal of the whole zip (common: zip tools skip files that vanished). The count shows on the Transfers row like any unreadable file. A private file stays left out without being counted, so the count never hints at one.
- **A zip request may be up to 8 MB** (`WORKSPACE_ZIP_REQUEST_MAX_BYTES`, 10,000 items at most), not the service's usual 64 KB: each chosen item reaches the service with the project folder's full path in front, so a selection that fits in a web address can pass 64 KB. Custom limit, sized from Sink's selection limit of 10,000 items (which stays as it was).

## The workspace service, M2c part 4: the Git Panel

- **Worktrees live on the agents' side, in `/data/worktrees`** in the image (`SINK_WORKTREES_DIR`, the same pattern as `SINK_HARNESS_CONFIG_DIR`). GIT.md only says "a folder Sink manages, outside the project folder", which this still is. Sink's own record of them (`worktrees.json`) stays in Sink's data folder. Without the setting nothing moves.
- **What Git is in the middle of is read from one list of Git's own folder** (`MERGE_HEAD`, `rebase-merge`, `rebase-apply`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`), the same marks as before, in one question instead of five.
- **Files are read inside the repository only**: the merge message inside Git's folder, a conflicted file and a Discard inside the repository. A link out of it is not followed (common: Git itself doesn't follow links in the working tree).
- **The Git watch is the same three folders as before** (the project folder, Git's folder, its branch list), now watched by the Workspace. After a lost connection the Git Panel looks again, since the Workspace can't say what changed meanwhile.

## The workspace service, M2c part 5: Undo turn

- **A turn's step changes are worked through in order, one after another**, each read through the Workspace. Reading over to the Workspace takes a moment (about 2 ms here); the copy "from before" is still taken as soon as Sink hears of the step. A harness that writes first is covered the way it already was: Sink rebuilds the file from before out of the change the harness reported.
- **The service's write takes the file's permissions (`mode=`, octal)** when asked, instead of keeping the old file's. Needed so Undo turn can put back permissions the turn changed; everything else keeps a file's permissions as before.
- **The stand-in harness in the tests waits for Sink's reads.** A real harness is another program, so "writes in the same instant Sink hears of the step" isn't something any design can promise; the tests check the order that can be promised, and `writeLate` checks the fallback.

## The workspace service, M2c part 6: project folders, Run, Test, Terminal

- **"This project's folder is missing" is kept, not looked up each time.** Every check is now a call to the Workspace, and the project list is read in many places that can't wait (the screen's first load, every chat refresh). Sink checks all folders at the moments a person would notice (the screen loads, the project list is asked for, chats are refreshed, Settings → Storage opens, a message is sent) and saves the answer with the project. Common.
- **A message to a project with a missing folder is refused before anything starts.** The folder check runs first, then the other checks in their old order, so the reasons a person sees are the same as before.
- **A Run script counts as runnable when its "runnable" permission bits are set.** Sink used to ask its own disk whether it could run the file; it now asks the Workspace for the file's permissions. The script itself still runs as the agents' user, which decides in the end. Standard.
- **The Terminal's shell is chosen from what is installed in the Workspace**, not on Sink's side, since that is where it runs.

## The workspace service, M2d part 1: Claude Code's chats

- **The SDK reads Claude Code's chats through a session store that Sink gives it** (the SDK's own `sessionStore` option for `listSessions`, `getSessionMessages` and `deleteSession`). Standard: it is the SDK's documented way to keep sessions somewhere other than its own disk, and the SDK keeps doing the hard part (branches after an edit, compaction). Sink's store only reads and deletes; it is never given to a running chat, so Claude Code still writes its own files as before.
- **The list keeps the SDK's summaries per file and reads only the lines added since** (`listSessionSummaries` with `foldSessionSummary`, the way the SDK asks stores to keep them). Common: without it the SDK reads every chat in full for each list. A file that got smaller is read again from the start. The summaries live in Sink's memory only; after a restart each chat is read once. `foldSessionSummary` is marked "alpha" by the SDK; the SDK version is pinned, and the tests compare with the SDK's own reading, so a change shows up there.
- **Chats made in a worktree are still listed**: Sink asks Git in the Workspace for the project's worktrees and lists each one, as the SDK did on its own disk.
- **The agents' home folder is one of the service's folders.** On a Mac without Docker, Claude Code's chats are in the home folder, outside every other folder the service may use. In Docker it was already inside `/data`.
- **The small program that deleted a chat as the agents' user is gone**: the service deletes as the agents' user anyway.

## The workspace service, M2d part 2: Pi's and Codex's chats

- **Pi's chats stay read by Sink's own reader**, only through the service. Pi has no reader library like Claude Code's SDK; its file format is plain lines Sink already understood.
- **A Pi chat file's first line is kept once read** (Pi writes it once, at the start), so the list doesn't ask for every file's start again on each refresh. A first line without its line end isn't kept, since Pi may still be writing it.
- **A chat file with no start time written in it shows its last change time as its start.** The service gives no "made at" time, and it differs between systems anyway; Pi and Codex write their own start time in the file.

## The workspace service, M2d part 3: harness settings files

- **Every harness settings file Sink writes stays inside the harness settings folder, checked by the service, everywhere.** Before, the check ran only when that folder was a place of its own (the Docker image). The service's `within` does it for every call, so there is one rule.
- **A settings file of Sink's that an agent replaced with a link is written over**, not refused: the service saves a new file in its place, and what the link pointed to stays untouched. Reading it through the link is refused.
- **Chat attachment copies for Codex and ACP agents are written through the service** from Sink's own copy, streamed. A link an agent put on the way is removed (only the link) and the copy is made, as before.

## The workspace service, M2d part 4: harness installs

- **A new service call says whether a program can run, for any path in the Workspace** (`POST /v1/programs/runnable`), and nothing more. File calls stay inside the workspace folders; programs never were (Sink may start `/bin/bash` or a harness from the `PATH`), so asking whether one can run follows the same rule. The answer is the Workspace user's own (a file, links followed, with run permission), the way the shell's `command -v` decides. Standard.
- **Pi is found in the same places as the other harnesses**: Sink's harness folder, `SINK_PI_BIN`, the `PATH`. The extra places only Pi had (a fixed `/data/harnesses` and the `node_modules` of the folder Sink was started from, a development shortcut) are dropped: one rule for every harness, and the second is a folder of Sink's side, not the Workspace's. A developer installs Pi with Install, as everyone does.
- **One harness folder for all harnesses, and an Install that can't write it fails.** Pi used to fall back to a `harnesses` folder inside Sink's own data folder, which agents can't use.
- **Sink's own Pi extension stays part of Sink's code**, passed to Pi by its path. In the two-box design the Workspace image carries Sink's code at the same path (SINK-ARCHITECTURE M4).
- **dsh's Node version is the Workspace's**, asked by running `node --version` there, since dsh runs there.


## The workspace service, M2e part 1: Preview and dsh through forwarding

- **Preview and dsh's page are passed on through the service's forwarding**, the same way code-server and Codespaces forward ports. Sink's login check, frame rule and redirect handling stay in Sink; the service only carries the bytes. An answer with the service's own header is the service speaking (nothing listens there, or it refused), so Sink shows its plain reason instead of passing it on as the page.
- **Every cookie Sink sets is kept from a shown page, by name, in both directions** (with or without the `__Host-` prefix). A named list of Sink's own cookies, not a "starts with sink_" rule: a dev server's own cookies are never touched.
- **Over HTTPS, Sink's cookies get the `__Host-` prefix.** Standard (RFC 6265bis). It keeps out cookies from other names under the same domain. It does not keep ports apart (no cookie rule does); against another port of the same name, Sink's cookies stay `HttpOnly` and the proxy filter above stops a dev server's own `Set-Cookie`. Over HTTPS only the prefixed name is read, so a plain `sink_session` planted over HTTP doesn't count. No transition code: an HTTPS Sink asks to sign in once after the update.

## The workspace service, M2e part 2: screens trust nothing, a restart is said plainly

- **Page code in Chat messages is shown as text, everywhere** (agent replies and user messages, desktop and phone). Common: GitHub, Slack and most chat apps do the same. A Markdown or HTML document opened in Preview keeps its own page code (it is the document); that is the only place that draws it, through its own setting on the Markdown view, not a rule per Panel.
- **No GET changes anything the user asked for; none moved to POST.** Standard (RFC 9110: GET is "safe", it may have side effects the user didn't ask for). Every GET route was read. They only read, or bring derived things up to date: external chats found on disk (bootstrap), a project's "missing" mark, harness cards (with `checkUpdates` they ask npm), provider checks and model lists, the transcript cache; `/auth/status` renews the sign-in, as any session renewal does. Downloads with a `transferId` add a Transfers row (the download itself is the read). The GitHub sign-in's return address is a GET by the OAuth standard; it checks `state` and PKCE, so a forged call only records an error. Changes from other pages are refused by Sink's origin check on every non-GET `/api` call (403), proven by the hostile-page browser test.
- **Not added: Fetch Metadata (`Sec-Fetch-Site`) checks.** Common as an extra layer, but the origin check above already covers every change, and frames are refused by `frame-ancestors`; a second rule for the same thing would be custom code with nothing new to stop.
- **A program the Workspace lost says why** ("the Workspace restarted, and the program stopped with it"), in the harness's turn error, Run's, Test's and the Terminal's output. The service answers "no such program" after a restart (program ids belong to one run of the service), so that answer is what means "restarted"; any other lost connection says "the Workspace lost the program" with its reason. The turn ends as failed (not as interrupted: the user didn't stop it), and the next message starts the harness again in the restarted service.

## The workspace service, M2f: the fence

- **A list of the Core files that use file functions, each with what it touches, instead of a ban on `node:fs`.** Custom (a check of this repository's own rule, like the other fences). Core keeps real files of its own (its data folder, uploads on their way, its own code), so a ban would be wrong; a list makes every new use a reviewed choice. A second check refuses a file function (or Sink's own `du`) given a Workspace place by name on the same line. It can't follow a path through variables, so the list's reasons are what keeps it honest; every file on it was read for this step.
- **Sink no longer moves the harness settings folders out of its data folder at start-up** (batch D's one-time move, 2026-12-08). It was transition code that only older installs needed, and it had Core work on Workspace folders. The Docker image's start script still does the same move as root before Sink starts, so nothing changes for a server that still has the old folder; the Mac, the fake Sink and tests never used it.
- **Sink no longer makes the projects folder itself.** It is the Workspace's: the workspace service makes its folders when it starts, as the agents' user.

## Review M2 fixes

- **Finding 1: programs Sink or root starts are named by full path, or found only in the system folders** (`/usr/bin`, `/bin`, `/usr/sbin`, `/sbin`). Standard: a privileged program never trusts a PATH others can write. The agents keep their PATH (harnesses and tools first) for everything they start.
- **Finding 5: Sink signs a grant for the port; the cookie stays.** Standard (a short-lived, signed capability, like a signed download link). The port cookie stays because dev servers need their pages at the root path; what changes is who may set it. A signed grant, not a list kept in memory: Preview reloads its frame with the same address many times (Reload, auto-reload), so a grant can't be single-use, and a signature needs no storage. One hour, and reloading the port already shown needs none, so a Preview left open never breaks; a page can't read the grant, which only Sink's page holds. A dev server's own redirect to another port is refused too (the owner types that address instead), because it can't be told from a hostile page.
- **Finding 2: conditional changes, checked by the service right before the change.** Standard (HTTP `If-Match`, 412). By content hash for Undo (Sink keeps the turn's copies by hash), by time and size for the Code Editor (what it knows of the opened file). A file whose state can't be read counts as changed. A tiny window between the service's check and the rename stays (no file system offers more without locks); it is now micro-seconds inside the Workspace, not two calls apart.
- **Finding 9: stop each program on its own, and say who is left.** Standard (a shutdown loop never lets one failure skip the rest). A refused group falls back to the program alone, because macOS refuses a group whose programs have ended but weren't collected yet. The service exits with an error code when something is still running, so Docker's or Core's logs show it.
- **Finding 3: Core counts and times what it reads.** Standard (a client never trusts a server's length; idle time-outs for streams). The idle time-out pauses while Sink's own reader is slow, so a slow download to a phone is never cut. 128 MB for a chat history: real ones are far smaller, and a refusal in plain words beats Sink running out of memory. 4 reads into memory at once, the rest wait their turn.
- **Finding 8: deadlines on every wait, and both ends closed on a failure.** Standard (a client gives up on a server that doesn't answer; a proxy closes both sides when one breaks). Two minutes for a page's first answer: dev servers can take tens of seconds to build a first page, and a long wait is better than a false "no answer"; it starts once the request is fully sent. 15 seconds for a live connection's greeting, the same as its ping time. When a page breaks off after it began, the browser sees it cut off rather than an error message glued onto half a page.
- **Finding 4: the next service stops what a crashed one left, before it answers.** Standard idea (a pid file, checked against the program's start time so a reused number is never stopped), kept by the service itself in its own temporary folder under a random name Core gives (Core's temporary folder is closed to the agent user the service runs as: the image check found that). Not a supervisor program or a new package: the Workspace box gets the same effect for free (its first program's end ends the box). Refusing to start while a group won't stop is chosen over a message that would be false.
- **Finding 6: the service makes its own folders, and the fence reads code structure.** Sink starts the service in `/` and makes no folder; the service makes a missing root as the user it runs as, and a root it can't make ends its start with the reason (Sink's usual retries follow). The fence check now parses each Core file with the TypeScript parser (already installed for the type check, so no new package) instead of matching one line: it knows every name a file gives `node:fs`, follows a path through up to 6 variables in the scopes around the call, and reads a call across lines. Chosen over a full type-checker pass (slower, and the fence needs names, not types). Still a fence: a path that arrives as a function parameter or from another file isn't followed; the list of Core files allowed to use `node:fs` (each with its reason) covers that. Sink's side of the service (`server/src/workspace/`) is now checked like the rest of Core.
- **Finding 7: both sides count the bytes of a save.** Standard (a write loop until every byte is written; the receiver checks the length; the sender checks the receiver's count). Sink counts on its side because a streamed body carries no length the service could check.

## One record of each program's life (review M3, findings 1, 6, 11, 12, 2026-12-19)

- **The Workspace's record is the only one.** Sink's own (Run, Test, Stop all) asks it, instead of keeping a list that forgot a program when its first process ended. Standard: one supervisor owns a program's lifetime (systemd, Docker).
- **Three ends, as Node has two.** `exit` (the program itself) and `close` (its output) are Node's own; `gone` (nothing it started runs) is the control group's `populated 0`. Looked for by polling (a quarter second, then two seconds after five seconds), not by watching the file: simpler, the same on process groups, and only for programs whose first process ended.
- **A Run or Test entry stays running while what the command started runs.** RUN.md: "Stop ends the command shown in the strip and everything the command started". A Stop pressed then shows as stopped, as RUN.md says for tests, even when the command itself had ended (its exit code stays in the entry).
- **The gateway pass ends at `exit`**, in the one place every harness program is started (`launchAgentProgram`), not in each connector (they keep their own ends too; ending twice is harmless).
- **Two-step start, as runc does (create, then start).** The step into the control group waits for "go" on its private pipe; a stop before that is remembered and "go" never comes. On process groups (a Mac without Docker) there is no step to wait in: a stop ends the program right after it starts.
- **Stop all leaves Sink's own runs to their end (Git, version checks) alone while they run**: they end by themselves within their time limit, and stopping a commit midway could leave a mess. What they left running is stopped.
- **The Workspace group is owned by a lock, not a process number**: a socket in Linux's abstract names (no file, released by the system when its holder ends, also by a crash), as some daemons do to run once. Chosen over a file lock (Node has none without a new package) and over process number plus start time (it still reads like a guess, and the review asked for a lifetime the supervisor owns). Groups named the old way (by process number) are cleared the old way, once.
- **The web Sink ends what an earlier Sink left at start, without asking** (HARNESSES.md asks Stop or Keep on a Mac): nobody may be there to answer, and on the VPS a container restart has already ended it. Written in SINK-WEB.md.

## Saving a running conversation (#219)

- Keep the existing session copy in Core. Its first part is the original JSON array. Each live save adds the changes to one turn, including additions to text and corrections to old steps. Saving a whole turn each time would still repeat almost all the work during a single large goal.
- The file keeps its existing name so Storage, deletion and attachment cleanup use the same path. Each update starts with the ASCII record separator, followed by a SHA-256 digest of its position and content, the JSON update and a final newline. An incomplete last write is kept separately before recovery. A broken committed record stops the save. An import or Undo that saves the whole conversation replaces it with a plain array again.
- Small appends stay in order on the server thread. This keeps first-message failures, completed turns and deletion visible immediately. Only the live turn has a private comparison copy. A change in file identity, size, change time or the last 4 KiB invalidates that copy. The last check catches damage at the append boundary even when the clock has not advanced. Full reads still verify every record. Older versions of Sink cannot open a copy with updates appended. Back up the sessions folder before a downgrade. The settings backup alone does not include it.
- Wait for a connected browser before preparing a live message for delivery. Phone notifications still run first.

## Live updates after #220

- A connected screen needs a complete turn when it first opens a conversation. During a run, the server now compares against one private copy per live turn and sends only the changes. Screens copy just the changed parts before rendering. The first message still starts a turn, the phone still receives completion alerts, and old tabs can use the earlier messages until reloaded.
- Number changes so a slower request for history cannot duplicate words or erase newer work. While a request is in flight, replay changes newer than its response. A reconnect still refreshes the screen.
- An append by another turn leaves the old turn's place in the file intact. Keep the saved positions together while the file is unchanged or Sink itself appends. If the file is replaced, read once to pick up Undo, imports or removal before accepting more reports. Keep the checks for damaged files from #220.
- The connected load test builds one large turn with synthetic command results, then delivers 40 words and two plan updates to an open Chat. It measures the server and browser process trees separately. The test checks delivery, total traffic, completion and late reports. Timing and memory vary by machine, so they are reported without a pass threshold.

## Recovering a live reply after #225 (2026-12-18)

- Keep the last good copy on screen. Queue one refresh per affected turn outside the screen update. Request just that turn so a phone keeps its place and its older messages. Retry two failed requests. While loading history, skip updates already included in the response and fetch a new copy if replay fails. An explicit recovery can accept a lower number while the displayed copy is unchanged.
- A finished reply always replaces a starting or running copy, including during recovery. A restart can leave the last save several words behind. Keep the older-response check for every other transition. When Sink accepts a replacement from the harness for a numbered turn, it advances the saved number so an open tab can accept the continuation on refresh.
- A replaced file can contain different text under the same number. Read the saved number and keep the live agents. Send the next report in full with a number above both copies before sending small changes again.
- A shrinking list is sent whole. Reject an instruction to delete an individual position because leaving a hole or shifting later positions would make the next update unsafe.
- Streaming still checks which items are open. Compare only the affected items when the list is stable and the target is known. Fall back to the full comparison for structural changes or an unknown target.

## Two saves to one file: one turn per folder (review M2, fourth check, 2026-12-18)

- The workspace service lets one change at a time into each folder, and knows the folder by the system's number for it (disk and inode), not by its path. Whether two names are one file is each disk's own rule (a Mac folds `σ` and `ς`, upper and lower case and Unicode forms its own way; a Linux folder may ignore case; a folder can be mounted twice), and no spelling rule can copy all of them. Two names that are one file are always in one folder, so a turn per folder covers every such rule. Rejected: a better spelling rule (the third check's lower case plus one Unicode form already missed `σ`/`ς`); a turn per file number (a new file has none yet).
- Cost: changes to different files in one folder wait for each other, but only for the check and the change itself. A save's upload, a copy (made under a hidden name, then put in place) and emptying a deleted folder (moved aside first) happen outside the turn.
- Folders a change creates are created before it takes its turn, so it waits with everyone else in that folder. After the turn comes, the folder's number is checked again and the turn is taken again if a link or the folder changed meanwhile.
- Every save leaves a date later than the file it replaced (moved forward by 1 ms, 1 s or 2 s, the steps disks keep). A save "only if the date is still D" is only safe if every save changes the date.

## Programs and everything they start (redone 2026-12-19, docs/WORK/STOPPING-PROGRAMS.md)

- **Each program Sink starts gets its own Linux control group**, inside one group for the whole Workspace. Everything a program starts stays in its group, whatever it does by accident (new session, parent gone, empty environment, endless new processes). Stop is the kernel's whole-group stop (`cgroup.kill`) after a polite stop and the grace time, and answers once the kernel says the group is empty. Standard: Docker, systemd and Kubernetes keep programs the same way. Owner's rule (2026-12-19): no patches on a wrong approach.
- **Replaced, not patched:** the environment mark, the once-a-second look at the process list, the crash list on disk and every retry around a process list that failed to load (review M2, checks 1 to 6). Each review found the next way past a guess; a guess can't be made exact. Nothing reads the process list to decide what belongs to a program any more.
- **A program steps into its group before it runs** (a two-line shell step: move, say so on a private pipe, become the program), and the service says "started" only after. So nothing ever runs outside its group. The step uses dash and puts `PWD` back as given, so the environment is exactly Core's. A program's own name (`$0`) is now the full path of its file.
- **Sink owns the Workspace's group** while it starts the service itself (until M4): it makes it (`sink-workspace-<pid>-<n>`, so several Sinks and tests never touch each other's), puts the service in it, ends everything in it when the service stops or crashes and before each new start, and removes it when Sink stops. Groups of Sinks that no longer run are cleared by the next Sink. In M4 the Workspace box's start script does the same, and the service code doesn't change.
- **The Docker image requires it** (`SINK_WORKSPACE_CONTAINMENT=required`): without its control group the Workspace doesn't start and says why. `compose.playground.yaml` gives the container its own writable control groups (`cgroup: private`, `writable-cgroups=true`, Docker 29 or newer). The groups can only be made inside the container's own.
- **Mac without Docker:** macOS has nothing equivalent, so each program is only its own process group there, and Sink says in its log that a program which leaves its group on purpose is not reached. For real work on a Mac, run Sink in Docker. Rejected: keeping the Mac guesses (they were the bandaids), a native helper (new package, still not exact on a Mac).
- Unchanged: an ended program Core forgets stays kept, listed and stopped while anything in its group runs; a run to its end (Git) the same; closing or restarting a harness program signals only its own process group, never what its agents started (HARNESSES.md); a shutdown is clean only when every group is empty, otherwise it names what still runs.

## Stop tests wait for the Workspace's word, not a fixed time (GPT's re-check, 2026-12-20)

- **A Stop test checks that the Workspace's word is true, not how fast it came.** It waits (up to 20 s, above the longest Stop by design) until the Workspace no longer lists the process in any family, then the process must really have ended. A fixed time measured the machine's speed: once in a full run it ran out with no fault in Sink.
- **One "is it still running?" check for the server's tests** (`processAlive`), working on Linux and a Mac. Copies of it drifted: three read only Linux's `/proc`.

## A harness settings file Sink can't take as it is stays as it is (review M3, finding 4, 2026-12-19)

- A settings file the user edits too (Pi's models and permissions files) that can't be read, or has a mistake in it, is left exactly as it is and the reason is shown, instead of being set aside and started over. Setting it aside kept the text but silently dropped the owner's providers and permission rules from use; leaving it means Pi says what to fix and never runs without them. The same rule as Sink's own conversation files (a damaged transcript is never written over).
- Saves use the workspace service's "only if unchanged" check (the same one the Code Editor uses) and are tried again with a fresh read, the standard compare-and-swap way, so an edit made between Sink's read and its save is kept.

## In a harness folder Sink only adds files (GPT's third M3 re-check, two critical findings; owner's OK 2026-12-20)

- **What guards it:** `server/test/harness-folders-untouched.test.ts` and `server/test/harness-folder-fence.test.ts`. Sink's own place is `server/src/agents/sink-place.ts` (`getSinkGeneratedDir`), next to the harnesses' folders; the harness is pointed at it by a flag, an add-on or an environment variable. New files go there with `addSinkFile`, which never writes over anything. No fingerprints, no name patterns.
- **The rule:** in a harness's settings folder (Pi's, Codex's, dsh's) Sink only ever ADDS a file under a name that is free. It never writes over a file there and never deletes one. GPT reproduced both other ways losing the owner's text: Codex's model list was written over at a fixed name (also after Sink's folder was swapped for a link to a personal folder), and Pi's providers file was deleted after a "still unchanged" check that an editor's save can slip past. Any check followed by a change is two steps, and in a shared folder someone else's edit can land between them; creating under a free name is one step that fails safely. This replaces "removed only if unchanged" and "written only when it changed" from the second re-check.
- **One addition, for importing chats** (owner, 2026-12-30): when the user presses Import, Sink may add the chat as a new file in the harness's own folder, never over an existing one. Harnesses list only chats that lie there. Plan: `docs/WORK/MOVE-CHATS-PLAN.md`. The same goes for a chat the user forks (2026-12-31).
- **Files are named after their content** (`providers-<16 hex>.json`, `model-catalog-<16 hex>.json`, `providers-overlay-<16 hex>.yaml`, the first 16 digits of a SHA-256 of the text) and made with a create that fails when the name is taken. Programs started with the same settings share one file (a file already at that name is used only when it is a plain file holding exactly that text); anything else there is left alone and the text goes to a fresh random name.
- **Old files stay** (owner, 2026-12-20): a new file appears only when a model or provider list changes. A tidy-up the owner presses and confirms is parked; nothing else is removed automatically than what the next point says.
- **One exception: Sink deletes its own old lists of Codex's models** (owner, 2026-12-30: "Yes, delete old lists by itself"). Each real change of the list makes a new file; the owner's changed about 121 times in under two weeks, at 12 MB each. When a new list is made, older ones go if all of this is true: it lies in Sink's own checked place, its whole content still has the SHA-256 in its name (`codex-models-<64 hex>.json`), it is older than a day, no running program names it, and no Codex was given it in the last day. Not a check followed by a delete: the Workspace moves the file away in one step, checks what it really took, and puts anything else back. If Sink can't ask which programs run, everything stays. Lists of older Sinks (`model-catalog-…`) can't be proved this way (many have a random name), so they stay for the command in `docs/DEPLOY.md`. Files for Pi, dsh and Git are small and still never deleted.
- **A file already there is compared whole, whatever its size** (2026-12-30). Codex's model list is not "a few KB", as this page said: Codex 0.180.0 refuses an entry without Codex's own instructions (about 18 KB), so 600 models make 12 MB. Sink read only up to 4 MB to compare, took every bigger list for someone else's and added a new copy at each message (57 GB on the owner's server). Now the size is compared first, then every byte. When someone did change the file, the next name follows from the content too, so later starts find that copy again. When the Workspace doesn't answer, Sink stops with the error instead of adding a copy. Not done: leaving models out of the list to make it small, because Codex's agents can look up the models in it (`list_agent_models`).
- **Sink checks that its folder is still its own before every add** (owner's requirement, 2026-12-20: "never knowingly write into someone else's folder, even when only adding files"). Sink's folder holds a note with a secret word (32 random hex digits) that is kept in Sink's own data folder with the folder's name. Before adding, Sink checks that the recorded name is still a real folder (not a link) whose note holds exactly that word. A link, another folder put at that name, a folder named like Sink's that a hand-edited record points at, or a record in the older form (no word) all mean "not Sink's": Sink leaves it alone and makes a fresh folder. Not checked: a swap in the instant between the check and the add (the file would be a new file in the swapped-in folder, never a change to anything there); a perfect copy of Sink's note made by someone who read Sink's data folder.
- **A fence test** (`server/test/harness-folder-fence.test.ts`) lists every write, move, copy and delete in the harness and agents code with why it is allowed, and checks that Sink's adds are create-only. A new one fails until it is listed with its reason.

## Sink owns only what it can prove it made (GPT's second M3 re-check, four critical findings, 2026-12-20)

- **The rule:** Sink owns a file in a harness's settings folder only when it can prove it made it: it made it itself, in a place it made itself, and kept the record. How a file or an entry looks (its name, its fields, a header line) is never proof: the owner, an agent or the harness can write exactly the same thing. The 2026-12-19 fix below still guessed (an "exact fingerprint" of Sink's old entries, a file-name pattern for old files); GPT reproduced three ways it removed or overwrote the owner's data. The guesses are gone, not sharpened.
- **Sink's own place** (`server/src/agents/sink-place.ts`): one folder per harness folder (Pi's, Codex's, dsh's), made by Sink under a fresh random name (`sink-<16 hex>`) with a create that fails if anything is there, and its name kept in Sink's own data folder (`harness-places.json`). A folder the owner or an agent made, even one called `sink` or named like Sink's, is never taken over. If the recorded folder became something else (a link), Sink makes a new one and leaves that alone. If the record is lost, Sink makes a new place; the old one stays (never removed). `writeHarnessConfigFile` refuses any path outside such a place, so no later change can make Sink write over a file of the owner's.
- **Codex:** Sink no longer writes Codex's `config.toml` at all (it rewrote the whole file at every start, which erased the owner's profiles, and also what Codex itself writes there, such as trusted projects). Sink's settings go on the command line of each Codex it starts, as Codex's own `-c key=value` overrides, which win only for the keys Sink names. Checked with real Codex 0.179.0 (2026-12-20): `app-server` takes `model_catalog_json` and `model_providers.<name>.*` this way with no warning, a chat reached the provider given only on the command line with the pass from the named variable, and `config.toml` was untouched. The model list file is in Sink's place. A Codex version that drops `-c` would show at once (no models, chats refused); check at each Codex update.
- **dsh:** its overlay file moved into Sink's place in dsh's folder.
- **What older Sinks left** (entries in Pi's `models.json`, the lines in Codex's `config.toml`, `sink-providers/` and its tidy mark, `models.json.before-sink-tidy-…` copies): left exactly as they are (owner's choice, 2026-12-20: no removal step, since it would bring back the risk for a one-time tidy-up). Checked harmless: Sink's own settings win for every name Sink uses (Pi: an add-on's provider replaces a `models.json` one of the same name; Codex: `-c` wins over the file); an entry for a provider since removed or turned off is never offered in Sink's picker, and its key variable is not set, so it can't reach anything; a renamed provider keeps its id, so its name stays the same. Pi's card names every `sink-…` entry, and Codex's card says when the file still starts with the line older Sinks wrote, both saying an older Sink *may* have written it, never that it did.

## Sink never writes into a file the owner edits (review M3 re-check, critical finding, 2026-12-19)

- Pi's `models.json` was shared: Sink wrote its providers there and the owner wrote theirs, and Sink decided which were its own by their names. That deleted the owner's providers named like Sink's. The standard fix is to stop sharing: Sink gives Pi its providers through Pi's own way for programs that add providers (an add-on calling `registerProvider`, loaded with `-e`), from a file only Sink writes. Pi itself decides when names meet (built in, then `models.json`, then add-ons): Sink's wins, and the card tells the owner.
- The add-on fills in for each model what Pi itself fills in for a `models.json` model that leaves it out (no thinking, text only, no cost, 128,000 context, 16,384 out), so Pi treats Sink's models exactly as before and claims nothing the provider didn't report.
- A Pi the owner starts by hand (in the Terminal) does not get Sink's providers. It never could use them: their key is a pass only Sink's own Pi programs get.
- M4: Pi in the Workspace box must be able to read Sink's Pi add-ons (today they are in Sink's code, readable by everyone in the image), as already for the subagent add-on.

## Running Processes, one row per process (issue 217, 2026-12-18)

- Each process Sink started gets its own row, right under the Run, Test, Terminal shell or harness that started it, a step in. Its name is its command line (a shell that only runs one command line shows that command line). The owning row shows only its own memory and ports, so nothing is counted twice.
- A shell wrapper above a Terminal shell (part of how the shell is started) is not listed on its own.
- What a program that already ended left running is listed as "Left running by <program>", with the project its folder is in.
- Stop on a process row stops that one process (politely, then by force after 1.5 seconds). The Workspace refuses a process that is no longer one of that program's, so a list a few seconds old can't stop something else. The existing confirm for an agent's process while its session works applies to its rows too.
- (2026-12-19) A process row belongs to a program when it is in that program's control group right now (docs/WORK/STOPPING-PROGRAMS.md). The two notes below about a process list that can't be read no longer apply on Linux: no process list is read for this any more.
- (Review M2, fifth check, 2026-12-18.) Stop on a process row answers only once the process is gone, or with an error saying it may still run: it waits through the forced stop (up to 1.5 seconds, plus up to 3 seconds when the process list can't be read). A few seconds' wait on a stubborn process is better than a "done" that isn't true. The error is shown on screen like any failed Stop, and the forced stop is still tried for a minute.
- (Review M2, sixth check, 2026-12-18.) After the forced stop, whether the process ended is asked of the system for that one process (is its number still taken, has it ended and only waits for its parent, is it still the same process by its start time), not read from the whole process list: a list that fails says nothing about one process, and used to be taken for "still runs". Only an answer of "still the same process, still running" gives "still runs"; no answer at all gives "may still run". No extra retries were added: the existing one-second check just asks a better question.

## The Usage Panel asks a running chat for the plan's limits (owner, 2026-12-19)

- **Why ask.** Claude Code reports the plan's limits only with its own replies, so the panel couldn't follow use made elsewhere on the same account (the Claude app). Asking is the only way to match Claude's own usage page. The owner changed LAYOUT.md's "Sink never asks a harness for usage" to this rule.
- **When (owner's choice).** When the Usage Panel opens and when its Refresh is pressed. Never on a timer: the panel's 30-second refresh only reads what Sink already knows. Asks that come while one is out share it (`PlanLimitsAsker`, `server/src/usage.ts`). Claude Code gets 10 seconds to answer.
- **Never start anything.** Only a chat program that is already running is asked; with none, the panel says so and shows the last report. Asking doesn't keep a chat alive, and costs no tokens (a status lookup, not a model call).
- **Only a chat on the plan.** Claude Code is asked only when it runs on its own sign-in (`anthropicLogin`); a chat on a provider's key has no plan.
- **Newest wins.** An answer counts as of when it was asked; reply news that came in meanwhile is not replaced.
- **Experimental call, checked answer.** `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` (SDK 0.3.334): percent 0–100, resets as dates. Any other shape gives nothing and the panel says the chat didn't answer, so a changed SDK makes the panel lag, never show wrong numbers.

## A queued message has one copy (GPT's fourth M3 re-check, critical finding 1, 2026-12-20)

- **One copy, one claim.** A queued message lives only in its chat's queue. Whatever sends it (the queue going on by itself, Steer, a restart) passes only its id; `sendTurn` takes it out of the queue, with its words and attachments of that moment, in the same save that starts its turn, after the project folder check and every other wait. Nothing waits between taking it and that save. Before, the words were copied first and the original removed by id afterwards, so an edit in between was saved and then lost, and two senders could make a second copy.
- **Not taken, three reasons** (`QueueItemNotTaken`): gone (deleted or already taken: nothing is sent), busy (a reply started meanwhile: it stays queued, never copied back in), held (an automatic send finds a limit holding the chat now: it stays and waits).
- **Steer into a running reply leaves the message in its place until the harness took it**, then removes it in one save. While it is on its way it can't be edited (an edit is told so) or sent again; if the harness doesn't take it, nothing changed. A crash meanwhile leaves it queued, never lost (the interrupted reply doesn't send the queue on, so the owner decides). The queue waits for that steer to settle before it goes on, so the order stays.
- **Steer while the queue sends that same message**: it is sent once, and Steer reports success.
- **The turn keeps the queued message's id** as its user message's id, so a start after Sink stopped between saving the turn and the chat takes that message out of the queue.

## When M2 closes (owner, 2026-12-18)

- M2 closes when a review finds no lost edits and no program left running after Stop, Terminal close or shutdown. False warnings, Mac-only quirks and the accepted immediate-exit launcher limit go on "Parked for later" instead. Reason: each review of Mac program stopping finds the next edge of a method that can't be exact on a Mac; the real fix is M4 (agents in their own container, stopped as a unit).

## Sink's generated files in its own folder; Pi's rules file decides (GPT's fourth M3 re-check, owner, 2026-12-20)

- **Nothing Sink generates goes into a harness's folder any more.** Codex's model list, Pi's providers and dsh's overlay go to `sink-generated/` next to the harnesses' folders (`agents/paths.ts` `getSinkGeneratedDir`), still through `addSinkFile` (new files only, named after their content, never written over or deleted). Before, Sink's place sat inside each harness's folder; a folder swapped there could make Sink add a file beside the owner's (GPT medium 1). Codex's folder is still made when there is none (Codex keeps its login there); nothing is written in it. Sink's old places inside harness folders stay as they are (never removed).
- **Pi's permissions: two choices, one source of truth (owner's decision).** The Composer offers **Follow Pi's rules** (default) and **Allow everything**. With Follow Pi's rules, @pi-kit/permissions reads Pi's rules file (`extensions/pi-kit-permissions.json`): Ask or Deny and the owner's own rules are set there and only there. Before, a per-chat Ask/Deny switch rewrote the whole shared file at each start, which rounded a large number the owner wrote (GPT critical 2) and let two chats with different choices overwrite each other. Rejected: keeping a per-chat switch (two settings that can disagree).
- **Sink never changes Pi's rules file.** When there is none, Sink makes it once, set to Ask (a create that fails if anything is there). One that can't be read, isn't a JSON object, or names an unknown `defaultMode` is left as it is, and Pi doesn't start with Follow Pi's rules until it is fixed. The owner opens and edits it in Settings → Harnesses → Pi; Save writes only over the exact text that was opened.
- **Old chats never get less strict without the owner choosing.** A chat saved with the older Ask or Deny follows the rules file; if the file is less strict than that chat's old choice (Deny vs a file saying Ask; a file with no `defaultMode`, which @pi-kit/permissions treats as allow), the next send is refused once with words that say so, and the chat then keeps Follow Pi's rules, so the next send is the owner's own choice. Picking Allow everything is always the owner's own choice and is never asked about.
- **The Workspace's save removes its hidden work file only when it is still the very file it made** (same disk, same file number), never by name alone (GPT critical 3). Only a program replacing that random hidden name in the same instant on purpose could still slip between the check and the removal; the agents' own box (M4) fences that off.
- **The fence test checks results on the disk**, not only the code's spelling: `harness-folders-untouched.test.ts` gets Pi and Codex ready against folders full of the owner's files and finds every byte, every name, still the same (GPT low).

## A limit holds only the chat it refused (GPT's fourth M3 re-check, owner's OK 2026-12-20)

Replaces "Limits per sign-in, each holding only what it covers" (that design is kept in `docs/history/REPLACED-DECISIONS.md`).

- **Why:** four GPT rounds each found a new way Sink's own copy of a subscription's limits disagreed with the provider (family names, windows, accounts, the order news arrived in). The real state is the provider's; Sink can't copy it reliably. So it keeps no copy.
- **What Sink keeps** (`server/src/limit-holds.ts`, `limit-holds.json` version 2): one refusal per chat, model, route (the harness's sign-in or a provider) and, for the sign-in, account. Written only when a reply ends refused (`finalizeTurn`); ended when a reply in that chat on that model, on that account, went through. Nothing else writes it: news during or between replies is for the Usage Panel only.
- **One rule, three answers:** a reset time still ahead → wait until then; no reset time, or one at or before Sink heard it → wait for the owner (Send or Steer; a refused try costs nothing); a reset time that has passed → free.
- **Old login:** a reply that began on an account signed out since neither holds nor frees anything. The harness's default model (no model chosen) counts as possibly the sign-in, so a new login frees it.
- **Upgrade:** a chat saved by an older Sink gets its refusal from its refused last reply, on the model that reply used; the 2026-12-20 file keeps a chat's own refusals and drops subscription-wide ones.
- **Trade-off (owner OK'd):** a second chat on the same refused subscription is not held: it tries once and is refused itself.

## Claude's limits: newest news wins, queues wait from saved turns, limits per account (GPT's review, 2026-12-19)

- **One state from the newest news, not one entry per window.** GPT suggested keeping each limit window separately and working out the refusal from them. Claude Code's own definition (2.1.353, `rate_limit_event`) already does that: every window is in every message, and the top-level status says whether requests are refused ("a rejected window alone does not mean requests are refused"). So Sink takes the newest message whole, and the windows go to the Usage Panel. Reading the windows' own statuses would second-guess Claude Code (an extra-usage allowance can let requests through while a window is full).
- **The refusal belongs to the program, not the turn.** Claude Code sends limit news only when something changes, and its refused reply has no reset; so the last refusal is kept with the chat's Claude Code program and used, if its reset hasn't passed, when a later turn is refused. A new program starts with none (it hears the news again on its first call).
- **Limits are kept per account, by a digest of the sign-in's label.** No sign-in secret is needed and no address is written. A turn takes the account when it begins; an ask takes it when it asks. Unknown (before Sink first asks who is signed in) is accepted and the first known account takes over what was heard. A plan change on the same account (Pro to Max) starts empty too, since its limits differ. The old one-record file is not read.

## One login number and one account per harness (GPT's third M3 re-check, two High findings, 2026-12-20)

- **The harness's sign-in record** (`server/src/harness-sign-ins.ts`) holds the login number and who is signed in, and everything reads that one record. The login number counts every change of login: a Log in that worked, a Log out, and another account seen outside Sink (before, only a Log in or Log out counted). Programs get that same number when they are retired for a login (`retireProcesses('login', number)`); before, each connector kept a count of its own.
- **A Log in the harness can't confirm** sets the account to "signed in, unknown who" (`{ signedIn: true }`) for everything at once: the card shows no address and the Usage Panel puts no numbers under the old name. Before, the card kept the last address after a new Log in. An ordinary Refresh that fails still keeps the last answer (a failed check is not a change of login).
- **A program that started on an older login never serves work** (finding 4): Codex's program pool now checks the login like the settings, also for a program that was still starting when the login changed. It is set aside and the work gets a program on the current login. Claude Code already started its program in the same step as it took the number.
- Not done: every harness has its own sign-in code, which the shared record doesn't replace (Claude Code and Codex are the only ones with a sign-in of their own).

## Every program knows the login it started on (GPT's second M3 re-check, 2026-12-20)

- **A Log in is a new login**, whatever the harness answers about the account afterwards. Before, Sink noticed a change of login only when the harness's answer about the account changed, so a second Log in to an account that looked the same (the same plan, no address) kept the first one's running programs and its Usage numbers. Now a Log in that worked always retires the programs that run (they keep the old login) and, unless the harness names the same person, starts the Usage Panel's limits again. A Log in the harness can't confirm (no answer about who signed in) keeps nothing of the last account. An answer that changes without a Log in in Sink (someone signed in outside Sink) still counts as a change, as before. The same named person signed in again keeps their limits: they are that account's.
- **Each Claude program keeps the login it started on** (a number the connector counts up at each login change), instead of a flag set on the programs that ran at the time. A program on an older login says nothing to Sink between turns, its limits included.
- **Only the program that holds a chat now speaks for it**: a program that a newer one replaced (after an update, or closed) can't release that chat's queue. A program retired for an update that still holds the chat (no new message yet) does speak for it: it runs on the same login, so what it says about the account is true, and ignoring it would leave a queue waiting for nothing (the bug of finding 8).

## A login change happens in one step (GPT's fourth M3 re-check, owner's OK 2026-12-20)

- A Log in that worked changes, in one synchronous step: the login number, the account (unknown, so no address is shown), the harness's programs (retired), the Usage Panel's account (new, empty). Only then does Sink ask the harness who it is. Nothing waits for that answer, so other providers and local models never wait for a sign-in.
- If the harness names the same account that was signed in before, its Usage bars come back (they are that account's); another account or no answer keeps the Panel empty.
- Claude Code and Codex check the login again right before a message is handed over, after every wait; a program on the login before never gets it. Three changes in a row while one message starts fail that message with "Send it again" rather than loop.

## Claude's limits between turns, and sign-in generations (GPT's re-check, 2026-12-19)

- **Limit news is the program's, at any time.** Claude Code may send its news between turns too. It is taken before Sink looks for a running turn: the program keeps the verdict, a running turn shows it, and between turns it goes to Sink as program news (`ProgramNews`, through `listenProgramNews`): the Usage Panel's bars, and "requests go through" for the chat's waiting queue. No second table of verdicts: the newest news still decides (Claude Code's own rule).
- **"Requests go through" sends a waiting queue now.** A queue waits for the limit that refused the last turn. When Claude Code says that limit no longer holds, the reason to wait is gone, so the queue goes at once, as at the reset. A refusal between turns changes nothing visible: the next turn is refused with its reset. A failed turn's queue is never sent this way (CHAT.md: it stays until the user sends it).
- **Sign-in generations instead of "the account when work began".** "Unknown" let an answer from before the first sign-in check count for whoever signed in next. Now every change of account, from unknown too, starts a new generation (kept in the file), and work takes the generation when it begins. Only a sign-in that says who it is (its address) is the same account again after a restart; the plan alone ("Pro") is a new account each time. A plan change (Pro to Max) also starts empty: the old percentages were of another limit.
- **"Queue" means queue.** The Composer says Queue while the limit holds, and the server takes a message sent as "queue" as queued whether or not a turn runs; "send" still sends now.

## Claude Code's limit news: warning, reached, fine; the Usage Panel's limits (owner's M3 test, 2026-12-19)

- **Three kinds, three looks.** Claude Code's `rate_limit_event` says `allowed`, `allowed_warning` or `rejected`. Only `rejected` marks the turn rate limited (and can end it as such). `allowed_warning` is a warning on the turn (`RateLimitInfo.warning`), amber, and never queues messages for the reset. `allowed` clears what the turn showed, because the latest news is the one that holds.
- **A passed reset holds nothing.** News whose reset time has passed is not shown (Claude Code applies the same rule to its own refusals), and a kept limit whose reset has passed leaves the Usage Panel.
- **Reset times say the day** when it isn't today, in the viewer's own time, worded on the screen (the server doesn't know the viewer's time zone).
- **Usage Panel:** Claude Code's `unifiedWindows` (5 hours, week) and the limit the news is about give the bars. Units as Claude Code 2.1.353's own code uses them: a share from 0 to 1, resets in seconds. Kept per harness in `usage-limits.json` (`server/src/usage.ts`), each limit replaced by its newer report; the panel asks Sink again every 30 seconds rather than adding a new live message for it.

## The model gateway (M3a, 2026-12-19)

Built to SINK-ARCHITECTURE.md section 6 and `docs/WORK/M3-PLAN.md`. Where the two differ, the architecture wins, except where the owner's later M3 requirements need otherwise:

- **A pass per harness program instead of one workspace key** (architecture 6.1, rule 9). Each program gets its own random pass when it starts; it ends when the program ends, and all end when Sink stops. So a copied pass works only while that program runs, and "Renew workspace key" has nothing left to do: stopping a chat's program is the renewal. The pass is kept only as its hash.
- **Addresses** `/gw/p/<provider>/<format>/…` (architecture: `/gw/<provider>/…`): the format is in the address because one provider can offer several formats whose paths start at different places (`/v1` for OpenAI-compatible, none for Anthropic, `/v1beta` in Google's own address). Each format's start is worked out exactly as the harnesses did it themselves before.
- **Claude Code by model** (`/gw/models/anthropic/…`): not in the architecture. The owner's M3 requirement (each Claude Code role any provider's model) needs one address whose model picks the provider. When a role on a provider's model sits next to Claude Code's own subscription, the subscription's requests pass through the gateway to Anthropic unchanged (architecture 6.3 had them never pass Sink). Sink never keeps, logs or changes the login there, the sign-in and its renewal still go straight to Anthropic, and a request with the login never goes to another provider. Without such a role nothing of the subscription passes Sink, as in the architecture.
- **Rules built now:** 2 (model calls only, plus `/responses/compact` for Codex), 3 (offered models only), 4 (`keyMayGoTo`), 5 (no redirects), 6 (header allow list), 7 (no `Set-Cookie` or `WWW-Authenticate` back; errors through `removeKey` plus the bearer rule of `hideKey`, not shortened, so the harness can still read the provider's error), and the size part of 8 (128 MB).
- **Rules left for later (Parked):** 1 (an **Agents may use** switch per provider), the request limits of 8 (at once and per minute), 9 (Renew, see above) and 10 (tokens per provider per day). They need Settings screens, and the owner asked for Sink usable first.
- Listens on `127.0.0.1` at a free port until M4 moves agents to their own box.

## The gateway decides at the moment it sends; one rule for keys and passes (review M3, 2026-12-19)

- **Where the yes or no is made.** Each call is checked right before it is sent, against the provider as it is then: still there, one Sink may contact (`refused`, the LiteLLM address waiting for the OK), the exact model name. Lists made earlier (model lists, statuses) only decide what is offered, never what is sent.
- **Claude Code's provider models by their picker names.** The gateway knows a model only by the name Claude Code asks for, so every name must point to one place. Picker names (`sink-<id>/<model>`) are unique by construction; bare names could equal a sign-in model's. Before, only the sign-in chats used them; now every chat does. Cost: a running provider chat starts Claude Code again once after the update.
- **Model lists from Sink.** The gateway answers a harness's model list itself, from the same list it checks calls against, so a harness is never offered what it may not use. Standard for gateways that restrict models (LiteLLM does the same with its own list).
- **Answers: a list of what may pass.** As for the headers going out (rule 6), the headers coming back from a provider are listed, not filtered. The key is removed from every answer as it streams (holding back only a tail that could be the start of the key, so replies aren't slowed). A key under 12 characters isn't cut from streams (it would change ordinary text); errors withhold such text whole, as before. Trust assumption, said plainly: a provider that sets out to send a secret back in another form can't be stopped by Sink; use limited keys.
- **Passes found by their shape.** Every pass starts `sink-pass-` and 43 random characters, so logs are cleaned of every pass, also ones Sink no longer knows, without a list of them.

## A cloud service's own plan usage in the Usage Panel (OpenCode Go, 2026-12-20)

- **Owner's OK for code for one service** (thread "Show usage per subscription, not per harness"): PROVIDERS.md says Sink has no code for one brand. OpenCode Go documents a free address that says how much of its plan is left (`GET <base>/v1/usage`, the key as a bearer token, `rolling`/`weekly`/`monthly` with `percent` 0 to 100 and `resetsAt`), so the Usage Panel shows real numbers instead of none. Every service's reader lives in one file, `server/src/provider-plan-usage.ts`.
- **By record, never by address:** a provider is that service only when it was added from the ready-made (`Provider.service`, saved). A custom provider with the same address is not asked. Moving the address off the service's own drops the record; an edit can't set it.
- **The key's rules stay:** only the provider's own scheme, computer and port, no redirects, nothing while the LiteLLM address waits for the owner's OK or the firewall blocks the address, at most 64 KB and 10 seconds.
- **Kept per key:** the last answer is kept in Sink's data folder with its address and a hash of the key (`provider-plan-usage.json`), and shows only for that same key and address. An answer that comes after the key changed is not kept.
- **When:** only when the Usage Panel opens or Refresh is pressed, like Claude's `/usage` (owner, 2026-12-19). Never on a timer.

## Pi, dsh, Codex and added harnesses through Sink's model gateway (M3b, 2026-12-19)

- Each harness program gets one pass when it starts, in every provider key variable it reads (`SINK_PROVIDER_KEY_<ID>`; `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` for an added harness), and each provider's address in its settings is that provider's door in the gateway (`/gw/p/<id>/<format>`). Pi's `models.json`, dsh's overlay and Codex's `config.toml` hold no provider address or key any more.
- **The pass's rights:** Pi, dsh and Codex may use every provider in their formats (they pick a provider per model, while they run); an added harness only its one chosen provider. A provider without a key gets the pass too, since the gateway needs it for every call.
- **Ended with the program:** Pi on its exit, dsh on its close, Codex on its exit (and after a one-off run such as a sign-in or model list), an added harness on its exit or close. A start that fails ends its pass at once.
- **Fewer restarts:** what a harness reads only at start is now its providers and their models, not keys or addresses, so a new key or address counts from the next model call without starting the harness again. A new model list still starts a new program (a busy one finishes its turn first, as before).
- The providers' keys are still taken out of what a harness prints, with its pass, in case a provider sends a key back in an error.
- A seventh fence (`server/test/boundaries.test.ts`): the harness code never reads a provider's key, apart from that list of keys to take out.
- Google's format may carry the key as `?key=` in the address; the gateway takes the pass from there too, and never sends it on.

## Codex's ChatGPT plan in the Usage Panel (2026-12-20)

- **Codex's own words, two ways:** `account/rateLimits/updated` while Codex works (passive, like Claude Code's `rate_limit_event`), and `account/rateLimits/read` when the Usage Panel opens or Refresh is pressed, asked of a Codex that already runs (never one started for it). Both checked against Codex 0.179's protocol (`codex app-server generate-ts`); asking costs no tokens.
- **Bars by window length**, not by Codex's slot (`primary`/`secondary`), so the 5-hour bar stays the 5-hour bar. Only the `codex` bucket counts (the one Codex's chats use).
- **The login a program started on** (same rule as Claude Code since the second M3 re-check): a Codex started before another login speaks for the last account, so its news and answers are dropped.
- **No plan is not a failure:** Codex signed in with no ChatGPT plan (its chats on providers only) answers "authentication required"; the Usage Panel then says nothing, instead of "didn't answer". The panel's "these are its last reported numbers" note now shows only for a harness that has numbers.

## Claude Code through Sink's model gateway, one role list (M3, 2026-12-19)

- Claude Code on a provider's model talks to Sink's model gateway (`server/src/model-gateway.ts`) and gets a pass made for its program, as its key, instead of the provider's address and key. The gateway reads each provider's key and address for every request, so a new key no longer restarts Claude Code; a pass ends when its program ends.
- **One role list** in Settings → Models (`litellm.claudeOpusModel`, `claudeSonnetModel`, `claudeHaikuModel`, `claudeHelperModel`, each a picker name). Each role picks any Anthropic-format model of any provider, or one of Claude Code's own sign-in models. The gateway sends each name to its provider. A provider's model keeps its own name unless another provider's model in the same session has that name; then it goes by its picker name (`sink-<id>/<model>`), which is unique.
- **Claude Code's own sign-in is kept:** a session on Claude Code's own model with no role on a provider's model runs exactly as before, with nothing through Sink. With such a role, Claude Code keeps its login and the pass goes in a header of Sink's own (`ANTHROPIC_CUSTOM_HEADERS`), because `ANTHROPIC_API_KEY` would replace the login (Claude Code's gateway guide). The gateway sends a provider's model to its provider with that provider's key and the login taken off (with its `oauth-…` beta flag, which a provider that passes requests on to Anthropic with a key would refuse); everything else goes to Anthropic unchanged, login included. Provider roles go by their picker names there, so they are never mistaken for one of Claude Code's own model names.
- **Unset roles:** Claude Code's own choice in a session on its own model; the session's model in a session on a provider's model (as before: Claude Code must never ask a provider for a model it doesn't have). A role on one of Claude Code's own models in a session on a provider's model keeps Claude Code's login only when that role exists; otherwise the pass is Claude Code's key, as before M3.
- **The move:** a settings file without the list takes the LiteLLM provider's roles, else the first provider's with roles (plan question 3), once. The roles per provider stay in the file for an older Sink; the screen and the route that changed them are gone.
- Not done: Claude Code's per-model capability settings (`ANTHROPIC_DEFAULT_*_MODEL_SUPPORTED_CAPABILITIES`), so a role on a non-Claude model in a session on Claude Code's own model may be sent Claude-only request fields; see Parked.

## The Usage Panel by subscription (2026-12-20)

- **Owner's rule:** usage belongs to what is paid for (a Claude plan, a ChatGPT plan, an OpenCode Go key), not to the harness program that used it. Cards are the harnesses' own sign-ins and the providers whose service reports its plan.
- **A sign-in's card shows while it is signed in.** Before Sink has read a sign-in since it started, the card shows only when it has kept numbers, so a restart doesn't blank the panel and a never-used sign-in doesn't add an empty card.
- **The plan's name is the harness code's** (`HarnessSignIn.service`: "Claude", "ChatGPT"), so no code outside the connectors names a harness (fence 1).
- **Notes live on the card they are about,** kept by the screen from the last ask, so the passive look every half minute doesn't wipe them.
- **No token line until it is true:** the harness cards' "Reported tokens" added the chats' context sizes, which is not use. It is removed now; real counts need each harness's per-turn report and come in their own step.

## Switching a running Claude Code chat's model, and where a role goes (owner's M3 test, 2026-12-19)

- **One rule for when a switch happens:** a picked model is switched in the running Claude Code only when the environment Sink would start Claude Code with is the same (same way in, provider, roles and limits; the fingerprint `sendTurn()` already compares). Otherwise the pick is only remembered and the next message starts Claude Code again. Before, the switch compared only the limits, so a sign-in chat tried to switch in place to a provider's model it can't reach.
- **Claude Code's own name:** the running Claude Code is always told the model's own name (`claudeModelRoute(...).model`), never the picker's. Claude Code checks a name before switching and refuses one it doesn't know.
- **The picker tells the truth about roles (replaced on 2026-12-23: a role no longer changes the picked model, see "The model picked for a chat is exactly that model"):** a sign-in model whose role Settings → Models sends elsewhere keeps its name ("Haiku") but its second line says where it goes, because choosing it makes Claude Code ask for that model. Claude Code's own descriptions are dropped there, not kept alongside, since they describe a model that no longer answers.
- **Reply line:** the model that answered is matched against the program's gateway routes, by the name Claude Code asked for or the name the provider answered with; anything else went to Anthropic with the login (own sign-in) or is the chat's own provider's.

## Claude Code's own thinking levels for a Provider's model (local-model recovery PR 1, 2026-12-21)

- **Where the levels come from:** inside a Provider's chat, Claude Code's `supportedModels()` lists each role with the model it goes to (`resolvedModel`, Sink's picker name) and its effort levels. Sink keeps only the levels for that picker name; Claude Code's own names for the entries are still never added (review B, finding 13). Before Claude Code has reported, the model has no levels and the picker says why (`effortPendingReason`, CHAT.md: grayed out and says why until the harness reported once).
- **Default Medium:** the same default the sign-in models get (`mapSdkModelsToOptions`), and what all three old pickers used. The owner said defaults matter little; what matters is that the level shown is the level sent.
- **Shown is sent:** the Composer sends the chat's saved level only when this model offers it, else this model's default (`shownEffort`), so a level saved for another model is never sent while a different one is shown (#19).
- **Kept in memory, not saved:** after a Sink restart the levels come back with the first message on that model. Meanwhile the chat's saved level is still sent (the server sends `session.effort` with every turn). Saving the report would need a new file of Sink's; not worth it for one message (parked in SINK-STATUS).

## Claude Code's effort slider before the first message (owner, 2026-12-22)

- **Sink asks Claude Code when the picker is open on a model without levels.** Claude Code answers `supportedModels()` without any message, so no model is asked anything. Sink already did this for Claude Code's own sign-in models; both now share `claude/ask-models.ts`. This changes the old rule "the pickers never start a harness program" (HARNESSES.md); the owner said yes to it.
- **Only when the picker opens, not when a chat opens.** Opening a session still starts nothing. Someone who never opens the picker sends the first message without a level, as before (Claude Code then uses its own, High).
- **Started like a chat, but bare:** the same way in with its own gateway pass, ended with it, in the agents' temp folder, and with no settings, hooks or MCP servers of the user's.
- **Once per model, one at a time, in memory.** After a Sink restart, opening the picker asks again; still no new file of Sink's.
- **No answer:** the picker says the levels come with the first message, as before.

## What a model can do, in Settings → Models (local-model recovery PR 2, 2026-12-21)

- **Saved inside the model's own settings record** (`ModelLimits`, next to the three numbers), not a second record: Export, Import, Reset and the provider copy already carry that record, so nothing new can be lost on the way. The name stays `ModelLimits` to keep the change small.
- **Three states, not a tick box:** Not set, Yes, No. Not set is the default and means unknown, so every model behaves as before until the owner says otherwise; only a No the owner set may refuse something (the image warning, PR 6).
- **Levels are the six names the plan lists** (Off, Low, Medium, High, XHigh, Max), kept in that order whatever order they were ticked in. Shown only while Thinks is Yes; ticking none is the same as Not set.
- **Reset clears them with the numbers:** Reset is "back to what Sink would do on its own" for the whole row.

## Pi and what a model can do (local-model recovery PR 3, 2026-12-21)

- **Pi's own documented fields only** (`reasoning`, `thinkingLevelMap`, `input`; Pi's docs, models.md "Map thinking levels"), written into Sink's providers file, which Sink's add-on registers. Pi's `models.json` stays the owner's.
- **A ticked Off sends `none`:** Pi sends nothing for Off unless the map names a value, and a model that thinks by default then thinks anyway (#20). `none` is the OpenAI-compatible standard's "no reasoning" value. A server that refuses it shows its own error (RECOVERY-PLAN.md, risks); checked live on the owner's servers before merging.
- **Unticked levels are hidden** (`null` in the map), so Pi offers exactly the ticked ones. Pi's Minimal is never in the list Sink offers, so it is hidden whenever levels are ticked.
- **Thinks Yes with nothing ticked** leaves Pi's own levels (Off to High), and Sink's picker shows the same.

## Codex and what a model can do (local-model recovery PR 4, 2026-12-21)

- **Codex's own model-list fields** (`supported_reasoning_levels`, `default_reasoning_level`, `input_modalities`; codex-rs `openai_models.rs`), in the list Sink already hands Codex (`model_catalog_json`). Off is Codex's own `none`.
- **One entry per model name:** Codex's list has one entry per name, so when two providers offer the same name, the first provider in Settings → Providers that set something for it is used (sizes keep their own rule: the smallest).
- **Thinks Yes with nothing ticked** offers Codex's usual Low, Medium and High.
- **Sees images Not set stays as before:** no `input_modalities`, which Codex reads as text and pictures. Only a No the owner set narrows it to text.

## dsh and what a model can do (local-model recovery PR 5, 2026-12-21)

- **dsh's own documented fields** for its pi-ai providers (`input`, `reasoningEfforts`; dsh's providers guide and config catalog), in the overlay Sink already hands dsh with `--patch`. dsh does not read Pi's `thinkingLevelMap`, so the plan's rule "stop for the owner if dsh's fields differ" applied; the owner was asked on a card and chose dsh's own field (2026-12-21).
- **Off sends `none`**, as for Pi: dsh sends nothing for an empty Off on the OpenAI-compatible protocol.
- **dsh's own limits kept:** a level besides Off is required (only Off ticked gives no levels, which dsh treats as not thinking), and Google's protocol takes no Off and no Max.

## A slow model list gets 20 seconds again (local-model recovery PR 8, 2026-12-21)

- **Only the model list:** 20 seconds per list page, the wait Sink had before step 10c ("Is LiteLLM there?": a list is slow while a machine behind the server is off or waking). The other questions of a check keep 5 seconds, so a check of a dead address still ends quickly; the whole check keeps its 30-second cap.
- **Not holding back the others:** the picker's fresh lists wait at most 5 seconds for a provider that already answered the same question before; after that they show its earlier answer, and the new one is used when it comes. A provider with no earlier answer is waited for, since there is nothing else to show.

## A model list that fails for now keeps its last models (local-model recovery PR 9, 2026-12-21)

- **Which failures:** only passing ones: the list got no answer in time, or the server answered with its own error (500 and up). A refused key (401, 403), a redirect, a missing list (404) or a list that answers empty are real answers, so they keep their own rules and show what the server says now.
- **Same rules as an unreachable provider:** the kept list is used only for the same list address and the same key, and is marked with the time it was read, so the owner sees it is old. The provider's other formats that answered show as usual next to it.

## The non-chat filter covers the 12 kinds again (local-model recovery PR 10, 2026-12-21)

- **The list:** the 12 kinds the old filter had (#178): embedding, audio_transcription, audio_speech, image_generation, rerank, ocr, moderation, vector_store, search, batch, file, video_generation, read from the kind the provider names (`mode` or `type`).
- **Careful with general words:** search, batch and file count only as the whole kind, so a chat kind that contains one of them (such as `chat_with_search`) stays offered. Unknown kinds stay visible, as the spec says.

## Fixes after GPT's review of the local-model recovery (PR 304, 2026-12-22)

- **A level not shown is kept, not cleared:** while Claude Code hasn't reported a provider model's levels (after a restart), a message carries the chat's saved level, as PR 1 promised. The picker can't show it then; it was being cleared.
- **Codex, one entry per name:** the chosen model's provider decides that name's entry, Not set included, since the chat goes there. Codex programs are one per project and model list, so a chat on the same name at another provider gets a program with its own list (the existing restart on a changed list). Other names keep "first provider that says something".
- **Kept lists end on a real answer:** a refused key, an empty list or a missing list ends a format's kept list; only no answer or the server's own error (5xx) keeps it, on the first page or a later one. A list cut short by a later page's error doesn't replace the last whole list.
- **Non-chat kinds by whole kind:** the 12 kinds, their plurals and the single words servers use (embeddings, image, audio, speech, transcription, reranker, video), matched as the whole kind. Before, parts of words counted, so unknown chat kinds such as `chat_with_images` were hidden, against the spec.
- **Levels a harness can't send:** not offered by that harness (Pi: no Max on Google's format), and said under the Levels in Settings → Models. Pi's thinking amount for unknown Google model names is Pi's own rule; Sink doesn't change it (routes, doesn't change content).
- **Not changed:** a provider's first check may still hold Settings up to 20 seconds (finding 6): there is no earlier answer to show. Claude Code's High for subagents on the Haiku role (#27) is Claude Code's own choice, the same without Sink.

## A saved level and a kept list change only for a real reason (GPT's re-check, PR 305, 2026-12-22)

- **The saved effort level is the user's.** The browser sends the level it shows, or else the saved one, and never "no level". The server decides whether a turn carries it: not for a model known to have no levels, and then it stays saved, so it is back when the user returns to a model with levels. A model that is not listed yet, or whose levels are not reported yet, gets the saved level. Choosing a model that has levels but not the saved one still shows, sends and saves that model's own default, as before: the user sees it.
- **One outcome per model list,** by the reply its reading ended with, whichever page: `failed` (no answer, 5xx, 408, 425, 429) leaves the kept list; `refused` (401, 403) ends it, also what was read before the refusal; `answered` (anything else) replaces it by what was listed. A 404 or an unreadable answer on page two therefore keeps page one: that is what the provider lists now, never an old model.
- **Non-chat kinds** are read as whole words in any spelling, by what comes out of the model: pictures, video, sound, transcripts, or numbers for search. A chat kind that holds such a word stays offered.

## The level is given with every turn, by the picker's rule (GPT's second re-check, PR 305, 2026-12-22)

- **Sink doesn't compare with the level it gave last.** A harness can change its level by itself when the model changes (Pi does, an ACP agent may). Pi gets the level with every turn, and again when the model changes during a reply; an ACP agent gets it whenever its own report says another one. An ACP agent's other choices still go only when the user changed them, since an agent may switch its own mode.
- **One rule for the level, in `shared/`.** The picker shows it and the server sends by it, so queued messages, and any later kind, can't differ from the picker. A model that doesn't offer the saved level gets its own default. The server never changes the saved level for that.
- **An error's status is its answer.** What follows only explains it. A normal answer (2xx) that is cut short or too large to read says nothing, so the kept list stays.
- **A bare `translation` is a chat kind** (text in, text out). Only audio or speech translation is not.
- **A server that is away doesn't disconnect the harness** (live test, 2026-12-22). The harness itself works, and PROVIDERS.md keeps the server's last list, shown as offline. The model says it is offline, not the harness. A refused key or an empty list still means nothing to run on.

## A save never loses words (GPT's last check of M3, 2026-12-22)

- **After a wait, a box keeps what was typed meanwhile.** A save, commit or add that comes back only touches text it sent itself. One rule for every such box (`web/src/lib/after-save.ts`, `commit-message.ts`). The box isn't locked during a save, since that would stop the owner's typing.
- **Swap, then look at what came out.** Checking a file and then replacing it always leaves a gap, however short. A conditional save (`ifMatch`) therefore swaps the new file and the old one in one step (`mv --exchange`, GNU coreutils 9.5 or newer; Sink's image is Debian 13), checks the one that came out, and swaps back when it isn't the one that was opened. "Only if missing" uses a hard link, which never replaces. A conditional delete moves the file aside first and checks it there.
- **Where the system can't swap** (macOS without Docker, an older Linux, some disks), Sink checks again and replaces at once. A tiny gap stays there. No new package was added for it: Docker is the way to run Sink for real work.
- **A renamed model changes only its name in the request** (`withModel`). The other bytes go on as they came. GPT sorted this as "can wait"; it was done now because of the owner's rule that Sink doesn't change a request's content.

## Any agent asks any agent, part 1 (2026-12-22)

The rules for helpers and the reasons are in `docs/WORK/ASK-ANY-AGENT-PLAN.md` ("Part 1 as built"). Technical choices:

- **A pass per chat, not per program.** One Codex program serves many chats, so a program's pass can't say who asks. The chat is always read from the pass, never from what the agent says.
- **A door of its own next to the model gateway,** not a new path in it: the gateway holds provider keys and its rules are about models. Both listen only where the agents are.
- **Sink writes the small part of MCP itself** (start, list tools, call a tool). No package needed.
- **The answer of a call is plain JSON after at most 50 seconds** (a connector may ask for up to 4 minutes). The shortest limit found among the harnesses is 60 seconds, and an answer that hasn't begun after 5 minutes is cut off by some.
- **Which reply answers the boss is saved with the helper chat** (`helperOf`), so a restart of Sink, or a message of the owner in that chat, never mixes up the answers.

## Any agent asks any agent, part 2 (2026-12-23)

- **Whether the owner is asked stays the harness's own rule.** Sink sets no approval rule for `ask_agent` in Codex: its default asks, allows with full access and approvals off, and refuses inside its sandbox with approvals off. Allowing it there would let a fenced Codex use an unfenced agent.
- **Claude Code asks about every MCP tool,** also those that only look, so Sink answers yes for its own two looking tools (`list_agents`, `check_helper`) in the permission question itself. The SDK's `allowedTools` does the same but writes a warning in the log at every start.
- **Always loaded, not found by search** (`alwaysLoad`): otherwise the first message of a chat can go out before the tools are there.
- **A Codex thread's pass lives as long as the thread is loaded,** because Codex keeps what a thread was loaded with.
- **A door that can't open keeps no message back:** the chat runs without the tools, and the log says so.
- **Codex also offers "always" for a tool; the card has only "for session".** A lasting rule belongs in Codex's own settings, which are the owner's to edit.

## M4 part 1: Core and the Workspace as two boxes (2026-12-22)

- **One setting turns it on:** `SINK_WORKSPACE_URL`. Without it Sink starts the workspace service next to itself, as before, so a Mac without Docker and the tests keep working. The rest of Sink sees one `WorkspaceHost` and doesn't know which it is.
- **The agents' network is found by Core's name on it** (`core`, a name only that Docker network has), not by an order or a number: a box can be on more networks (a reverse proxy's), and Docker doesn't promise which connection comes first. Sink doesn't start when that name isn't its own address or when that network leads to the internet. A wrong setup stops loudly instead of quietly opening Sink's pages to agents.
- **Sink's pages listen on each other address one by one** instead of on "all addresses" with a filter in front. What isn't listening can't be reached by a mistake in a filter. The cost: a network joined while Sink runs counts from Sink's next start.
- **Sink ends an earlier Sink's leftovers before the Workspace counts as ready**, once per start. Ending them later could end something new.
- **Core's health check doesn't ask about the Workspace** in two boxes. Docker starts the Workspace after Core is healthy, so asking would make both wait for ever. The Workspace box has its own check.
- **The workspace token stays the same between starts** (kept in Sink's data folder), so a restart of Sink doesn't lock it out of a Workspace that kept running.

## M4 part 2: what goes on while Sink restarts (2026-12-22)

- **Only Terminals, Run and Test.** A chat's turn depends on what Sink held in memory for it (open approvals, the reply so far), and no harness promises that a second program can take over its connection halfway. So harness programs end with Sink and the chat continues from its saved conversation, as before.
- **Sink writes each one down when it starts** (`workspace-programs.json` in its data folder) and strikes it out when it ends or is stopped. It doesn't guess from what runs in the Workspace: an agent could start something that looks like a Terminal. What isn't on the list is ended.
- **A stop strikes it out at once,** before the program really ended. If Sink dies in between, the next one finishes the stop instead of bringing the program back.
- **All kept output comes again** instead of being saved by Sink: the Workspace already keeps the last 4 MB of each program for reconnecting.

## M4 part 3: the internet gateway (2026-12-22)

- **Squid keeps no record** of what agents visit: no access log, no cache. Sink's log says only that it runs, or why not.
- **It runs as Debian's own user for it,** with no powers, because it reads what hostile programs send. Its settings file lies outside Sink's data folder.
- **An address allowed by number must be asked for by number.** Squid's own check passes a name when any of its addresses is allowed, so a hostile name leading to an allowed address and a closed one could have reached the closed one (tried: refused).
- **Sink's own box is refused first,** before anything the owner allows, so even `0.0.0.0/0`-like entries or a whole network can't open it.
- **A change starts Squid anew** instead of telling it to read its settings again. A reload leaves open connections alone, so an address just removed would stay reachable by them. The cost: running downloads break at that moment, and the page says so.
- **Port 80 through a tunnel is allowed** (many gateways allow only 443): Node's own `fetch` asks for plain web addresses that way.
- **Allowed addresses are not in Export and Import.** They describe the network a server stands in, and a settings file from somewhere else must not open a wall quietly.
- **Up to 1,024 connections at once** for the whole Workspace (the plan said 64, which was tried with one agent; several agents installing packages at once need more). Long silences are allowed for an hour, for models that think.

## M4 part 4: the switch to two boxes (2026-12-22)

- **Two targets in one Dockerfile,** built from the same commit, so the two images can't drift apart. The names of the places in the Workspace (home, tools, `PATH`) are set once, for both: Core starts every program there with its own copy of them.
- **Only the agents' box has sudo, and it is on by default** (owner's choice, 2026-12-16). Docker's normal powers without device files and raw packets; none over the network. `SINK_WORKSPACE_SUDO=off` closes every way to root, not only the `sudo` program (no new privileges, empty ceiling of powers).
- **No code moves the old data.** The owner does it once with one block of commands (owner's preference: a one-off by hand rather than code that stays). What code does do is refuse: the agents' box doesn't start while Sink's keys are still on its volume. Starting anyway would have put them in reach of an agent with sudo.
- **After the move (2026-12-23):** the moving steps are gone from the guide, but the agents' box still refuses to start beside `/data/sink` or `/data/.sink-moved`. It costs nothing, and an old backup put back into the agents' volume would otherwise hand Sink's keys to the agents.
- **Core has no list of private addresses any more.** Only the agents need walling off. A provider's address comes from the owner, and the model gateway passes nothing else on.
- **The list of installable programs is fetched at each start of the agents' box,** not baked into the image, where it would be old. So `sudo apt install` works without `apt update` first.
- **IPv6 addresses by number are refused** unless allowed. Nobody types them, and they are the usual disguise for another address. Names that lead to IPv6 are judged by where they lead.
- **Agents get the processor last** (`cpu_shares`), instead of a fixed limit: with nothing else to do they may use all of it, and Sink and the server's other programs never wait for them. A fixed number would need to know how many cores the server has.
- **The break-in checks are one program** (`.github/ci/two-boxes.mjs`) instead of shell lines in the workflow, so the same checks run on GitHub and on a Mac. Each block is judged by the gateway's own refusal (403), not by "it didn't work", which a broken gateway would pass too; and first the check proves that the forbidden service does answer Sink's own box.
- **Two images' stages install only what they run.** The Claude Agent SDK's bundled copy of Claude Code (about 230 MB for each platform) isn't in Core: Sink always starts the one installed in the agents' box.
- **Root touches nothing inside a folder agents can write.** The agents' box start script made and repaired folders inside them as root (so did the single box). With sudo off, an agent could leave a link there (`/data/tools/cargo` to `/usr`) and own the system's programs after the next start (proved). Now root handles only the folders right in `/data`, and the agents' user makes the rest.
- **Moving the data (after GPT's check):** the original folder is renamed in one step before it is removed, so a cut-off move is always clear about which copy is complete. The move never replaces a new Sink that has data unless told to (`SINK_REPLACE=yes`): an agent can make a folder named `sink` in its own box, and must not be able to turn the instructions into a way to replace Sink's data.

## Settings → Models: fold-outs per provider (2026-12-23)

- **Owner's choice: no cloud catalogue on the page.** Its provider reports the numbers, and hundreds of rows hid the settings below them. This replaces step 10a's "every chat model of every provider gets a row" for cloud providers.
- **Every cloud provider can still have one model changed,** found by name, not only a provider that reports no numbers. Hiding that would have taken thinking levels (Codex, Pi, dsh) and pictures (Pi, dsh) away from cloud models, since no harness learns those from the provider's list.
- **Only models the provider offers can be found,** so a mistyped name is never saved. A model its list doesn't show is added in Settings → Providers, as before.
- **Saved settings stay and are counted on the closed heading.** Nothing is cleaned up by itself; Reset removes them.
- **All cloud providers in one Cloud row at the end** (same day, owner's OK): they are rarely opened. It counts saved settings too, so they can't be missed behind two closed rows.
- **Closed again each time Settings opens:** the closed page is short enough to show everything else.

## ChatGPT apps only for OpenAI's models in Codex (owner, 2026-12-30)

- **Codex's own `features.apps` is off in each chat on a Settings → Providers model** (`codex/threads.ts`), given with the chat like Sink's other settings for it, so `config.toml` stays untouched and a chat on Codex's own sign-in in the same program keeps the apps. Codex 0.180.0 (the newest, 2026-12-30) loads the apps of the ChatGPT account for every model, and gives a model it doesn't know all their tools in full ([openai/codex issue 56820](https://github.com/openai/codex/issues/56820), open).
- **What it costs:** a provider's model can't use the ChatGPT apps, also when the owner's `config.toml` turns them on. The owner chose this over leaving it.
- **Not chosen for now:** `supports_search_tool` in the model list Sink gives Codex, which hides the tools behind OpenAI's `tool_search`. It needs a model server and a model that know that tool (`SINK-STATUS.md`, Parked).

## Who answers Codex's approvals (2026-12-23)

- **Always the user.** Codex can also let an AI reviewer answer, and since 0.180.0 does so by default for OpenAI's models. Sink's Approvals belong to the user (CHAT.md), so Sink names the user with every request, the same way it already names the Approval policy and the Sandbox.
- **This also wins over `approvals_reviewer` in the user's own Codex settings file,** for chats in Sink only; the file isn't touched. Otherwise a chat would say "On request" and not ask. Offering Codex's reviewer as a choice in Sink would be a new feature, for the owner to decide.

## Newest harness versions, no warning (2026-12-23)

- **A version newer than the tested one is normal, not a warning** (the owner wants the newest versions in use). The card says "Tested up to …" in its details, for every harness, not only Pi. An older or equal version says nothing.
- **The tested versions live in the harness table,** next to the other fixed facts about a harness. Pi's and Claude Code's are checked against the packages the tests really run with, because a number kept by hand went out of date.

## Messages between the Work blocks (issue #155, 2026-12-23)

- **Every message stays visible, only thinking and steps fold** (owner, picked from pictures). Looked up on 2026-12-23: Claude's desktop app does this by default ("tool calls collapsed into summaries, with full text responses"), so it is a common way. The Codex app hides the messages in between when a turn ends, and its users asked for them to stay.
- **Sink goes by what the harness calls thinking and what it calls a message.** Claude Code, Codex, Pi and ACP agents all tell them apart. Codex can also mark a message as "commentary" or "final answer", but not always, and both stay visible, so Sink doesn't need it. Guessing from the words would sometimes hide a real message.
- **Earlier Work blocks fold by themselves while the agent works** (with Last 10). Leaving them open would push the messages far apart.
- **A Work block shows its own time, not the turn's.** The turn's time is under the reply. Codex's own files give no time per item, so there the Work block shows none instead of a wrong one.
- **A steered message sent in the middle of a message stands after that whole message** (`duringMessage`). Cutting the message in two at that point would break its Markdown.
- **A subagent's late work goes to the Work block of the step that started it,** also when the main agent has written since, so it never looks like the main agent's.
- **Old replies are drawn again only when they change** (`memo` on one turn and on one text). More text is on the screen than before, so this had to come with it. Drawing only the part of a chat that is on the screen would be faster still for very long chats, but it makes scrolling and Jump to latest harder to keep right. Not done.
- **A long chat draws its newest turns first** (desktop; the phone already loads page by page). React draws the older ones in small pieces after that, so the page stays usable. The place in the chat is kept by the same code that keeps it when switching sessions.

## The nightly check of the newest agents (2026-12-23)

- **A new version is called broken only when it fails twice and the tested version passes right after.** Otherwise the reason may be the network, the machine or Sink itself. Then the run turns red and no issue is opened.
- **Real agents, stand-in model.** Real models would cost money and answer differently each time.
- **One issue per agent, not per night or per version.** Closed as "not planned", it stays quiet for that version. Closed as done but still broken, it is opened again: the fix didn't work.
- **On the VPS only.** The home server restarts now and then, and a run that is cut off tells nothing. The report is written only after all four agents were checked, so a cut-off run never blames one.
- **Freshly downloaded programs get nothing:** a read-only copy of the code, no GitHub token, a container that is removed with all it holds. The step that writes issues runs outside it and reads the result as data.

## Agents asking agents: fixes from the owner's first real test (2026-12-23)

- **The own sign-in goes before a server's first model** when nothing was chosen, for helpers and for the owner's new chats alike: one rule, so a helper starts as a new chat would. The owner expected it, and it is what the harness does outside Sink. Someone who signed in but wants a local model by default saves it in Settings → Models (Codex, Pi); Claude Code has no such setting yet.
- **Codex's best own model is the one with its lowest priority number**, not the first in its file: Codex sorts its list that way too, and the picker now shows the same order.
- **`omit_tools_from: deferred and code_mode`** makes Codex give its model Sink's tools directly. Through the scripts GPT writes (code mode) they would work too, but a script is cut off after 30 seconds and the model would have to look again and again while a helper works.
- **Told, not forced:** the words say not to give another agent work in a shell. Blocking the programs there would also stop an agent from setting up another one, which the owner wants to be possible.

## Any agent asks any agent, part 4a: helper chats in the session list (2026-12-23)

- **A row of its own under the chat, not an arrow on the chat's row:** a click on a chat always opens the chat, and there is room for the count.
- **Which helper rows are open is saved with the layout** (`expandedHarnessGroups`, key `helpers:<chat>`), next to the other open rows of that tree, so no new field and no change to saved layouts. The phone keeps its own, as for its other rows.
- **"Also delete its helper chats" is Off at first:** a deleted chat can't be brought back. The server deletes the helpers first and the asking chat last, so after a failure what is left still stands together.

## Six small fixes for helper chats and subagents (2026-12-23)

- **The phone's back arrow in a helper chat goes to the chat that asked,** not to a second button: the arrow means "one level up" everywhere on the phone, and a helper chat stands under its chat in the list too. When that chat is gone, it goes to the list.
- **A subagent's model comes from what Claude Code asked for (`resolvedModel`), else from the model that answered,** and only when that fits one model. A local server answers with its own file name, so with several models behind Sink that name proves nothing. No guess, as in the line under a reply.
- **The subagent model isn't forced.** Claude Code 2.1.257 and newer has `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, which makes it win over a model the agent names. Sink doesn't set it: the owner likes to say "use Luna for this". The words in Settings say which one wins.
- **The tab's icon is the Home Screen app's file,** no copy, so there is one place to swap it. (Changed on 2026-12-25, see above.)

## A page for a subagent (2026-12-23)

- **Drawn from the reply Sink already keeps,** not from Claude Code's file of the conversation: it works for every harness, live, and after that file is deleted.
- **It lies over the Chat,** so the chat keeps its place, its draft and its scroll position. Which page is open isn't saved: a reload shows the chat.
- **The step's result shows only when no message of the subagent's ends its work.** Otherwise the same text would stand there twice. A background subagent's step ends at once with "launched", which is no report.

## Any agent asks any agent, part 4b: opening a helper, and the settings (2026-12-23)

- **Lists of what is turned off, not of what is allowed:** a harness added later may ask and be asked at once, like the others.
- **A changed "can ask" retires the harness's programs** (`retireProcesses`, as after an update) instead of only being checked in the door: otherwise the model of a running program keeps seeing tools it may not use, or never gets them.
- **The step's helper is found from what Sink's own tools take and answer,** and only among the helper chats of that very chat. Tool names differ per harness, and harness names belong in the connectors. So the helper chat's mark also keeps the first 200 characters of its task.
- **One level of helpers, without a setting,** and no rule per pair of agents: see the plan, "Part 4b as built".

## Antigravity as an added agent (2026-12-24)

- **No connector of its own.** It does all Sink needs over ACP, like any added agent.
- **`acp.ts` reads its `ServerName`, `ToolName` and `Arguments`** as the exact tool, by their shape and not by the agent's name: whoever sends these says which tool it called. A plain title stays a title.

## After GPT's fourth check of agents asking agents (2026-12-24)

What was wrong: `docs/WORK/REVIEW-AGENTS-ASKING-CHECK-4.md`. The rule stays: a fact is written down once, where it is known.

- **No rebuild.** The parts for Stop and restart were made simpler instead: one list says what still works in the background (`BackgroundWork`), and whether a helper may go on is one comparison, its ask's place in the order against the last Stop of the chat that asked. Before, that was worked out from how the asking reply had ended.
- **The order lives in memory only.** After a restart of Sink nothing goes on by itself, so there is nothing to compare.
- **A stopped task that shows life is ended**, at the one place where a harness's words come in, also when its program was left open for the owner's own message. The owner's message goes on.
- **After Stop a helper's program always ends when nothing else works in it, for Claude Code too.** Claude Code ends its subagents with an interrupt, but may start or go on with one right after, and nobody would see it.
- **Deleted chats are remembered by id, only those that began on a phone, the last 2,000.** A retry comes minutes later, not years. The list is saved before the chat goes, because Sink can end in between.
- **"Finished" waits for the subagents** (changes the notification rule in `docs/NEW DOCS/CHAT.md`; told to the owner). Told at the first answer it would say finished while files still change.
- **Random orders instead of more examples.** Four checks in a row found new orders of the same few events. The test tries them itself and compares with the truth, so it also covers orders nobody thinks of. A failure names its order's number, which can be run again (`SINK_ORDERS_FROM`, `SINK_ORDERS`).

## After GPT's third check of agents asking agents (2026-12-24)

What was wrong: `docs/WORK/REVIEW-AGENTS-ASKING-CHECK-3.md`. The rule behind these choices: **a fact is written down once, where it is known, and never worked out again from other signs.**

- **Stop on a helper ends its program even when no subagent is known.** Chosen over remembering the Stop until a subagent is reported (GPT's suggestion): a subagent that is never reported would go on. It costs a slower next message in that chat. The owner's own replies are not touched by this.
- **`BackgroundWork.mark` is the only place that sets `waitsForAgents`.** New code that changes what works in the background goes through that class.
- **What works in the background is taken in at once, also while the reply is saved.** Other events still wait for the save, in their order.
- **`StepItem.toolTitle` says that a "tool name" is an added agent's own title.** The connector knows this; the screen can't.
- **A phone's first message whose chat is missing is started afresh only when nothing came of it** (same words, no answer, no work). Otherwise the phone gets "can no longer confirm". Bringing back chats from message files alone was not chosen: a deleted chat could come back.

## After GPT's re-check of agents asking agents (2026-12-24)

What was wrong: `docs/WORK/REVIEW-AGENTS-ASKING-RECHECK.md`. Choices:

- **Stop beside the owner's own reply ends only the subagents where the harness can** (`stopSubagents`: Claude Code's `stopTask`, tried with the real 2.1.358). Pi has no such command, so its program closes when the owner's work in it is done, before the next message. Cutting off the owner's reply instead would break the rule that it isn't stopped with the chat that asked.
- **One saved mark, `waitsForAgents`, says that an ended reply still owes something.** The subagents themselves stay out of the saved chat, as before. After a kill the reply counts as cut off, like one that was still running: Sink can't know how far the subagents came.
- **A reply whose program ended under its subagents is failed, not interrupted:** nobody stopped it, and the reason stands under it. Its text stays.
- **The working sign also shows while only subagents work,** in the owner's own chats too. It is a sign of its own on the server (`agentsWorking`), because "working" also decides whether a message waits in the Queue, and it doesn't have to here.
- **A new chat is saved with its first message, not before.** Chosen over cleaning up empty chats at the start, which would have to guess.

## After GPT's check of agents asking agents (2026-12-24)

What was wrong: `docs/WORK/REVIEW-AGENTS-ASKING.md`. Choices:

- **Stop on background subagents closes the chat's own harness program.** Checked with Claude Agent SDK 0.3.357 and pi-subagents 0.27.0: Claude Code can stop single tasks, Pi has no such command for a program outside it. Closing works the same for both, nothing in it can go on, and the next message starts a new program with the same conversation. It costs the quick start of a ready program once. (Since the re-check: not while the owner has a reply of their own in it, see above.)
- **Five seconds between the last subagent's end and the harness's return still count as working.** The harness says that a subagent ended, but not that it is about to go on.
- **In the owner's own chats, Stop on a running reply leaves Pi's background subagents working,** as before; Stop then still shows and ends them. In a helper chat one Stop ends all of it, because the chat that asked is told it was stopped.
- **A message the owner wrote in a helper chat isn't stopped with the chat that asked,** nor is the program it runs in.
- **A helper's mark is taken away when the chat that asked is deleted.** The rule already said they stay as normal chats. Who wrote each message stays. Its program starts again before the next message, because a program gets the tools to ask only at its start.
- **No Open chat button when it isn't certain which helper is meant,** instead of the likeliest one. It comes as soon as the answer names the helper.
- **A result Claude Code marks as its own (`origin: task-notification`) doesn't end a reply to a message.** It ends only a reply that Claude Code went on with by itself.

## Any agent asks any agent, part 3 (2026-12-23)

Rules and what was tried: `docs/WORK/ASK-ANY-AGENT-PLAN.md`, "Part 3 as built". Technical choices:

- **Pi's pass moves with Pi, Pi isn't started again for each chat.** A new Pi per chat would lose the quick start of a ready one. The door gives the pass its new chat, and only for a chat that may ask itself.
- **The add-on reads the door from an environment variable and removes it.** Pi's own input takes only its own commands, and a file would stay readable. What it read is kept in Pi's process, because Pi loads its add-ons again for each conversation.
- **A tool's input is added to Pi's question only when one single call fits.** Showing the wrong task on an approval would be worse than showing none.
- **Sink doesn't answer Pi's question about looking by itself,** as it does for Claude Code. In Pi the owner's rules file decides, and Sink has no rule of its own next to it.
- **An added agent is told by what it says it can do:** a web address when it reports `mcpCapabilities.http`, else Sink's small program, which every ACP agent must accept. No list of agents by name.
- **A session refused with the tools is asked for once more without them.** Older dsh versions refuse any MCP server, although ACP requires them to be taken. A missing sign-in is never retried.

## A provider that is off (2026-12-26)

- **Status 424 instead of 502, only when a connection fails and Sink's last check failed too.** Checked with Claude Code 2.1.358: a 502 is repeated eleven times in silence, a 424 not at all. A 502 with `x-should-retry: false` also works, but Claude Code then adds "usually temporary, try again in a moment", which is wrong here.
- **Not refused from the last check alone.** The check runs once a minute, so a server that has just come back would be refused for up to a minute.
- **No other model steps in.** Which model does the work is the owner's choice.

## Pasted text in a sent message (2026-12-25)

The owner chose: a normal prompt stays text in the message box, and a sent paste shows its words. Technical choices:

- **Fold above 60 lines or 5,000 characters, not at the card's own limit.** With one limit for both, every card would be folded once sent, and the owner wants to read the prompt.
- **A paste shown from a card is plain text, not Markdown** (typed words are Markdown, owner, 2026-12-09). Long pastes are often logs or code, and Markdown would eat their signs (`__init__`, `# comment`) and spaces.
- **The window (desktop) and the phone's own screen for pasted text are gone:** the bubble shows the same words. A paste over 512 KB is still read from the server only when asked for.
- **Show more stops following the reply,** as scrolling up does. Otherwise the next word of the agent would pull the chat to its end while the user reads.

## Copying a sent message, and Reply (2026-12-26)

- **The Copy button is always in view, under the bubble,** not only while the pointer is over the message: a phone has no pointer, and the one under a reply is always there too.
- **A link's icon sits in room the link keeps free on its left,** outside the text flow. As an icon in the text, a line could end between the icon and the address.
- **A paste over 512 KB is read from the server when Copy is pressed,** and given to the browser as something still coming. Safari allows copying only during the click itself.
- **Reply is a Markdown quote typed into the message box,** not a hidden reference: the user sees and can change exactly what the agent gets, and no harness has a "reply to" of its own.
- **Reply under a long message quotes only its start.** The agent has the message in the chat; the quote only says which one is meant. Marked words are quoted in full, because there the user chose them.
- **The Reply button for marked words is over them on the computer. On the phone it keeps away from them** (2026-12-28; first it was under them, and on the owner's iPhone iOS's menu covered it). iOS draws that menu over the page, over or under the words, and a page can neither move it nor ask where it is; WebKit makes it avoid a page's buttons only in text fields. XenForo closed the same fault as "can't fix" on iOS 26. So the button has two fixed places, above the message box and under the title bar, and takes the first unless the words are within 72 of it. With the keyboard open, or a very long marking, it takes the one further away.

## First steps in Sink (2026-12-30)

- **The Add provider card opens as if the + was pressed,** not only while the list is empty: a provider that arrives from another window would otherwise take away what was typed.
- **A model whose levels aren't known yet keeps the first step,** because that step says why and asks Claude Code for them.

## Waiting and failed steps (2026-12-31)

- **The helper's words come from its own chat, which the screen already gets live,** not through the asking step: the harness, and so the model, gets nothing it didn't get before.
- **"Waiting for helper" goes by the tool's name alone.** A guess from what a call takes is good enough for **Open chat**, which also needs a helper chat that fits, but not for these words.
- **Letters are cut too, not only lines.** A script in a step's input is one single line there, so the limit of 16 lines never caught it. That made the biggest jumps.
- **`DISABLE_AUTOUPDATER`, not `DISABLE_UPDATES`,** and only for Terminal shells: it stops only the background try, and `claude update` still works. Checked on 2026-12-31 in [Claude Code's docs](https://code.claude.com/docs/en/setup#disable-auto-updates) and with Claude Code 2.1.358, whose `claude doctor` then says "disabled (set by env: DISABLE_AUTOUPDATER)". Someone who wants it on can set it in their own shell file.

## What an approval remembers (2026-12-27)

- **One button per lifetime, not one for all suggestions.** Claude Code's suggestions can mix a rule saved in the project with "all file edits" for the session. One button couldn't say truly how long it counts, and would give more than the command needs.
- **A suggestion that takes a permission away, or forbids something, gets no button.** Claude Code offers none today, and "allow" would be the wrong word for it.
- **The list shows Claude Code's own rules,** not a description by Sink (`CHAT.md`: Sink never writes one).

## After Review C, first part (2026-12-26)

- **A second Sink gets its name in `.env` (`COMPOSE_PROJECT_NAME`), Docker's own way.** The cause is Docker's: it names a stack after its folder and never looks where the folder is. The compose file can't ask for the place. A name made up by chance at every install would prevent it by itself, but then a lost `.env` means a Sink that looks empty, and everyone would pay for something few do. So the guide has a check that shows the clash before the first start, and one before each step that deletes.
- **`host.docker.internal` for the computer Sink runs on.** Docker Desktop has the name anyway; one line in the compose file (`extra_hosts`, `host-gateway`) gives it to Linux, as Docker's docs and Open WebUI do. Only Sink's box gets it.
- **Sink says it, but doesn't change the address:** `localhost` typed for a provider stays as typed, and the check's message names the right one. Sink doesn't guess at what the user wrote.
- **On Linux the guide says `172.17.0.1`, not `0.0.0.0`,** for a model server on the same computer: with `0.0.0.0` a server with a public address would offer its models to everyone.
- **Restoring checks, empties and fills in one go.** As separate steps, a person can go on after a check that failed.

## Four small faults from the big test's retry (2026-12-27)

- **After compacting, the ring shows Pi's own estimate** (`estimatedTokensAfter`). Pi's terminal shows no number until the next answer; Sink had shown the old one, which is wrong. The estimate counts Pi's own instructions too (seen with the real Pi 1.12.0), and the next answer brings the real count.
- **A count above the window is told apart by its date,** not its size: the wrong totals came from Sink before 2026-12-07. A limit such as "twice the window" would have been a guess.
- **"Not installed" is an error type of its own** (`HarnessNotInstalledError`), so Sink doesn't have to read the words of a message.

## Renaming never replaces another file (2026-12-27)

- **The system's `mv --no-clobber` does the move** (one step in Linux, `renameat2` with "no replace"; checked with coreutils 9.4), as `mv --exchange` already does for Save. Node has no call for it, and a package wasn't needed. Whether it moved is read from the disk, not only from what mv says.
- **Without it, a file is moved by a hard link** (it fails when the name is taken), then the old name goes, but only while it is still the same file.

## After "too many requests" with no time (2026-12-27)

- **This changes the owner's rule of 2026-12-20** ("try and see, per chat"): a refusal without a time held the chat until the owner pressed Send or Steer. The owner chose on 2026-12-27 that Sink sends the waiting message itself.
- **One minute, then doubled up to an hour** (the usual way, "exponential backoff"): limits per minute are the common case, and a limit per day isn't asked every minute. The owner's own try before the wait is over doesn't make it longer, and after a pause of more than an hour the count starts again.
- **It is a time like any other** in the chat's one answer on its limits, marked as Sink's guess, so the queue, the message box and the phone follow the same rule as for a known reset.

## The install guide for Windows, own folders and graphics cards (2026-12-27)

- **A folder of the computer goes to `/assets`, not into `/projects`.** In `/projects` the File Explorer would show it, but a backup would copy all of it, and putting a backup back empties `/projects` first: tried, and the files of a writable folder were gone. Agents and the Terminal reach `/assets` just as well.
- **Both are Docker's standard settings in `compose.override.yaml`,** written by the user, and off by default: each gives agents more than they have today. The whole computer is advised against, because Sink's own password file and the browser's logins are there.
- **`create_host_path: false`:** otherwise Docker makes an empty folder when the name is mistyped, and nothing says why it is empty.
- **The Mac's graphics card:** Docker has no way to pass it on ([Docker's blog](https://www.docker.com/blog/docker-model-runner-vllm-metal-macos/): "there is no GPU passthrough for Metal in containers"; its [GPU page](https://docs.docker.com/desktop/features/gpu/) names only Windows with WSL 2 and NVIDIA). Podman passes on a part of it, for calculating with Vulkan only, "not rendering" ([Podman Desktop](https://podman-desktop.io/docs/podman/gpu)), so it wouldn't help Blender. Looked up on 2026-12-27.
- **The card is promised for calculating only.** By default NVIDIA's toolkit passes on `compute` and `utility`, not `graphics`, and NVIDIA's WSL guide says that programs relying on OpenGL don't work there.

## The public repository starts fresh (2026-12-29)

- **One commit, no history.** The old history has home addresses and personal paths. Rewriting it would keep the risk of missing one, and pull requests keep their old commits on GitHub anyway. The old repository stays as a private archive.
- **Made with GitHub's "Use this template",** not by hand in the Terminal: a repository made this way starts with a single commit and only the default branch, and it is all clicks.
- **The public one takes the name Sink,** so the images' names, the links in the guides and the owner's Dockhand stack stay the same. Cost: an old copy that pushes would reach the public repository, with the old history. `PUBLIC-MOVE.md` points the owner's old folder at the archive, and `AGENTS.md` has a rule and a check for agents.
- **The old images are deleted, not taken over.** A package belongs to one repository, and making it public would publish every old version too.
- **GitHub's own machines by exact name** (`ubuntu-26.04`, `ubuntu-26.04-arm`) and not `ubuntu-latest`: Sink needs Docker 29, and 26.04 is the first with it.
- **No rule against forks any more.** It protected the owner's machines. On GitHub's throwaway machines a stranger's pull request should be checked like any other, once the owner allows it.
- **No build cache between runs.** Each half builds natively in minutes. GitHub's cache (`type=gha`) can be added if builds feel slow.
- **What was kept:** the owner's rules, plans and reviews stay in the public notes, because every agent has to be able to read them. Only private details were taken out.

## Before going public: the Claude login and the license (owner, 2026-12-27)

- **The Claude Log in button and mixing a Claude plan with other providers' models stay.** Anthropic was asked and no person answered. If Anthropic objects, the owner complies; signing in then moves to Sink's Terminal. This replaces the plan to move it when no answer comes (`docs/WORK/M6-PLAN.md`).
- **The README says so in one plain sentence:** Anthropic hasn't confirmed that Sink's Claude login is allowed, and people can also sign in through Claude Code in the Terminal. Then everybody can choose. Whether signing in from Sink's Terminal really works is tried at the public cleanup, before the sentence goes in.
- **License: Apache 2.0.** Sink stays open source and is never sold, and the owner wants the license that protects them best. Like MIT it promises nothing and takes no liability; it also covers patents, and it gives nobody the right to the name Sink. It is added at the public cleanup, after checking that it fits the licenses of the code Sink uses.
- **Sink doesn't update itself.** That would need control over Docker, which is nearly full control of the computer. "A new version is available" shows the update command with a **Copy** button instead (step 15).

## Versions and releases (2026-12-29)

- **The common way, with nothing of our own where GitHub or Docker has it:** version numbers as in [semver.org](https://semver.org), GitHub's releases with a tag `v1.4.0`, images `1.4.0`, `latest` (newest release) and `edge` (every merge), the compose file as a download of the release.
- **The first public version is 0.1.0** (owner, 2026-12-29): early, use it, but expect faults and changes. 1.0.0 comes when the owner finds Sink solid.
- **The number is raised in a pull request, not typed at the button.** Sink has to know its own number when its image is built, and the owner reads the notes in the same pull request. The button then builds nothing: it gives the checked images their number, so what is released is what was tested. A tool that writes the number and the notes by itself (release-please, semantic-release) needs a fixed form for every commit message, and its notes are for programmers.
- **Notes for the next version are one file per change (`changes/`),** not lines under one heading in `CHANGELOG.md`: pull requests open at the same time would conflict there, and GitHub doesn't use Git's own way around it (`merge=union`, [asked for here](https://github.com/orgs/community/discussions/9288)). Other projects do it the same way (towncrier, changesets), looked up on 2026-12-29. No tool is needed: the agent that prepares the version moves the notes.
- **The images get their names before the release is published,** because every Sink offers an update as soon as the release is there.
- **Sink asks GitHub only while a screen is open,** not on a timer: with nobody there to read it, the question has no use.
- **A copy that isn't from an image doesn't ask.** The update command is Docker's and would not help there.
- **Not on the phone.** Updating needs a terminal on the computer Sink runs on.
- Checked on 2026-12-29: GitHub's docs on [releases](https://docs.github.com/en/rest/releases/releases), [generated notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes) and [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases), and Docker's on [giving an image another name](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/).

## The speed check changed nothing (2026-12-27)

- **Fixes were tried in a throwaway copy** before they were recommended. The first guess, code blocks that listen to everything in Sink, gave only a little; the real causes showed after that. The report has the numbers before and after.

## Claude Code and the ticked thinking levels (2026-12-28)

- **Sink filters what Claude Code reports; it tells Claude Code nothing.** Claude Code has no setting for the levels of a model it doesn't know: its `ANTHROPIC_DEFAULT_*_MODEL_SUPPORTED_CAPABILITIES` variables have no effect behind a gateway address ([gateway guide](https://code.claude.com/docs/en/llm-gateway-protocol)), and `maxEffortLevel` only sets a highest level ([settings](https://code.claude.com/docs/en/settings-reference)). Looked up on 2026-12-28, version 2.1.358.
- **Only Off ticked, or Thinks at No, keeps Claude Code's own levels.** Without a level Sink would send none, and Claude Code then sends High by itself: worse than a choice.

## One row per model in Settings → Models (2026-12-28)

- **The switches' names moved to the column headings.** With "Thinks" and "Sees images" repeated in every row, a longer model name no longer fits beside them in the Settings window.
- **What a provider reports stands under its switch**, so a row with a report is a little taller. The Levels keep a line below: only a model that thinks has them.

## Soft edges on lists (2026-12-28)

- **Scroll-driven CSS, not a scroll listener.** Checked 2026-12-28 ([Can I use](https://caniuse.com/wf-scroll-driven-animations)): Chrome 115, Safari and iOS 26, Firefox 159. The Chat's older fade stays in `ChatPanel.tsx`, because it also has to end above the message box.
- **A mask, not a strip of color over the list,** so it fits every theme. A mask also cuts off a dialog that is drawn inside the list, as Settings does, so there is no mask while one is open.
- **A third animation says whether the list scrolls at all.** Chrome 159 keeps the top faded when a list that was scrolled comes to fit its place.
- **The scrollbar's width is measured once for the whole page** (`lib/scrollbar-width.ts`), so the fade leaves scrollbars alone. CSS can't tell that width.
- **A menu is two elements now,** its box and the list inside. A mask on one element would fade the box's ground and corners too.
- **The phone's first page gets a strip of color, not a mask.** Its frosted title bar is inside the list, and blur inside a masked list is a risk on iPhones that can't be tested here.
- **An approval's command and changes keep hard edges,** so that no line of what is being allowed looks faded.

## Auto in Server Stats goes by running requests (2026-12-28)

- **Kept and fixed, not dropped.** The owner was fine with either. The servers do say when they work, checked on 2026-12-28 in their newest code or docs: oMLX `active_requests` and `models_loaded`, Basalt and Basalt-Ada `basalt_requests_running`, llama.cpp `llamacpp:requests_processing`. Strata, vLLM and SGLang report it too, from the fields already used for their "Requests running" rows. No guess from memory use or speed.
- **Staying beats being right at every moment.** 5 quiet minutes is long enough for an agent's test run between two requests. The 10 seconds for "off" cover one missed answer, and llama-swap's moment between two models.

## Dockview gets its size from Sink, in time (2026-12-28)

- **Dockview's own watching of its box is one picture late on purpose** (`watchElementResize` waits for an animation frame, against a browser warning about resize loops). Checked 2026-12-28 in 8.11.1, the newest version, and in [its docs](https://dockview.dev/docs/core/sizing). Sink now watches the box itself in `DockGrid.tsx` and calls Dockview's public `api.layout(width, height)` before the picture is drawn.
- **Dockview's `disableAutoResizing` is not set.** The docs name it for this, but in 8.11.1 the outer part of `DockviewReact` watches its box whatever it says. It does no harm: by then the size is already right, and it does nothing.

## Columns in Running Processes (2026-12-31)

- **The widths are kept in the browser, not in the saved layout,** like the choices of the Files Panel. The layout holds where Panels are, and a screen's own width decides what fits.
- **Only Port and RAM have a width; the name takes the rest.** So the list always fills the Panel and never scrolls sideways, and a width dragged in a wide Panel can't squeeze the name in a narrow one.
- **A Tile's count leaves out Panels whose Module is off.** With one shown Panel only "Remove Terminal" is offered, so the Panel that is off keeps its place.
