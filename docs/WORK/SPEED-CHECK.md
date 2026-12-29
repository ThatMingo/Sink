# Speed check · 27 December 2026

The performance part of review D, on `master` at `cdf4961`. A report only: nothing in Sink was changed. It also answers issues #161 (chat stalls) and #162 (speed and memory).

## In short

**Sink is fast and light, and nothing here blocks going public.** Opening, many projects, many chats, several agents and both boxes need no work. One area does: **a chat gets heavier the longer it is.** It has three causes. Each was tried in a throwaway copy, and together they make a real difference.

| | Finding | Fix | Advice |
| --- | --- | --- | --- |
| 1 | Each letter you type redraws all old replies of the chat | small | **fixed 2026-12-27** |
| 2 | Each new piece of a reply makes the browser go over the whole long chat | small, with careful testing | **fixed 2026-12-27** |
| 3 | Each new piece of a long reply makes Sink read that reply again from its start | small | **fixed 2026-12-27** |
| 4 | An open page also gets the text of chats you aren't looking at | medium | after public |
| 5 | The page's program is one 3 MB file | small to medium | after public, little to win |

1 to 3 are two pull requests: 1 and 3 together, then 2.

## How it was measured

- A Linux cloud computer with 4 Intel/AMD cores and **no graphics card**, so drawing is slower than on a real Mac or iPhone. Compare the numbers with each other; don't read them as what your Mac does.
- Chromium. The phone is an emulated iPhone 15 with the processor slowed down 4 times, so it stands for an old, slow phone.
- "Big Sink": 20 projects and 603 chats. Chats of 3, 60 and 240 turns, with steps, code blocks and tables.
- A stand-in agent that writes 300 letters a second without a break. That is fast; most models are slower.
- The two real boxes in Docker, with the real Pi 1.12.0 and Claude Code 2.1.358 and a stand-in model server.
- Opening: the middle of 3 tries. Chats: 2 tries. Writing: one run of 8 to 10 seconds each, so small differences mean nothing.

## What needs nothing

**Opening Sink** (until the projects show):

| | Small Sink | Big Sink |
| --- | --- | --- |
| Computer, first time | 0.30 s | 0.30 s |
| Computer, again | 0.23 s | 0.27 s |
| Slow phone, first time | 0.8 s | 1.0 s |
| Slow phone on mobile data, first time | 1.6 s | 1.7 s |
| Slow phone on mobile data, again | 1.2 s | 1.4 s |

The first time loads about 1 MB, later times 7 to 68 KB.

**Many projects and chats:** Sink's server hands out the whole list of 603 chats in 0.005 s. Looking for new chats in all 20 projects takes 0.05 s (with stand-in agents; real ones read their own files and take longer).

**Opening a chat:**

| | 3 turns | 60 turns | 240 turns |
| --- | --- | --- | --- |
| Computer, the newest turns show | 0.05 s | 0.10 s | 0.37 s |
| Computer, the whole chat is there | 0.05 s | 0.41 s | 1.4 s |
| Slow phone (loads the newest 20 turns) | 0.7 s | 1.2 s | 1.2 s |

**Several agents at once:** with 10 chats writing at the same time, a computer's page still drew 58 pictures a second (60 is the most). Sink's server used 11% of one core.

**Both boxes:**

| | Sink's box | Agents' box |
| --- | --- | --- |
| At rest, no agent open | 0.1% of a core, 99 MB | 0.3%, 29 MB |
| One Pi writing | 4%, 84 MB | 7%, 145 MB |
| One Claude Code writing (a finished Pi still open) | 5%, 91 MB | 6%, 177 MB |
| Four Claude Codes writing (two finished agents still open) | 11%, 103 MB | 15%, 290 MB |

An agent program that is still open after its reply keeps its memory, roughly 30 to 60 MB each, until Sink closes it after the idle time in Settings.

**Memory leaks: none found.** Sink's server held 36 MB before and 37 MB after 80 turns and 240 opened chats. The page held 17.4 MB after 16 changes of chat and 17.7 MB after 48. No temporary files were left behind.

## What to fix

### 1. Typing redraws every old reply (fixed 2026-12-27)

- **What you notice:** in a long chat, letters come a little late on a slow computer.
- **Measured:** work for the browser per letter: 12 ms in a chat of 3 turns, 27 ms with 60, 67 ms with 240. More than about 50 ms starts to feel slow. With the fix: 10, 13 and 21 ms.
- **Why:** what you type is saved as part of the chat, so with each letter all old turns count as changed. `web/src/components/ChatPanel.tsx`, `TurnView` gets the whole `session`. Code blocks also listen to everything in Sink, though they only need one setting (`Markdown.tsx`, `MermaidBlock.tsx`, `useSinkOptional`).
- **Phone:** hardly affected, because it loads only 20 turns.

### 2. A long chat slows down each new word (fixed 2026-12-27)

- **What you notice:** in a very long chat the text comes in small jerks, and the fan may start.
- **Measured,** while a reply is written on the computer:

| Chat | Pictures a second | Browser busy |
| --- | --- | --- |
| 3 turns | 58 | 60% |
| 60 turns | 56 | 97% |
| 240 turns | 20 | 100% |
| 60 turns, with the fix | 60 | 72% |
| 240 turns, with the fix | 48 to 52 | 100% |

- **Why:** the browser goes over the whole chat each time, also the parts far above the screen. Browsers have a standard way to leave out what isn't visible (`content-visibility`).
- **The risk:** the browser then guesses the height of turns it hasn't drawn. Staying at the end, coming back to the same place, Find, jumping to a step, and Safari all need tests. That's why it is a pull request of its own.

### 3. A long reply gets heavier as it grows (fixed 2026-12-27)

- **What you notice:** nothing at first; near the end of a long answer the text is less smooth, above all on a phone.
- **Measured:** after 40 seconds of writing (about 12,000 letters) in a short chat, the computer's browser was 99% busy, against 60% at the start. With the fix: 59%. On the slow phone all three fixes together gave 36 pictures a second instead of 19 to 21, and 25 instead of 15 in a longer reply.
- **Why:** with each new piece, Sink reads and cleans the whole reply again. It only needs to do that for the part that changed (`web/src/components/Markdown.tsx`, `splitMarkdownSegments` and `renderSanitizedHtml`).

### 4. Text of chats you aren't looking at (after public, medium)

- **What you notice:** nothing on a computer. On a phone on mobile data it uses data and battery.
- **Measured:** one writing chat sends 12 KB a second. With four more writing in the background it is 64 KB a second, about 230 MB an hour if all five write without a break, which real agents don't. The computer's browser goes from 60% to 86% busy.
- **Why:** Sink's server sends every change of every chat to every open page (`server/src/app.ts`, `broadcast`).
- **Why later:** the lists, signs and notifications must stay right, and a chat you open must catch up without a gap. That is a change in the most delicate part of the chat, for a small gain.

### 5. One 3 MB program file (after public, little to win)

- It travels as 0.94 MB and only once per version; then the browser keeps it. Sink still opens in 0.3 s.
- Almost a third (0.95 MB) is the colouring of code in about 190 languages. Loading only the common ones at the start is the simplest way to make it smaller. Diagrams, PDFs and the Terminal already load only when needed.

## The two issues

**#161, chat stalls of about 2 seconds:** not seen again. The longest pause between two pieces was 0.03 s on a computer, 0.17 s on the slow phone, and once 0.3 s in a long reply. The issue is from 13 December. Since then the way live text travels was rebuilt (24 December), long chats draw their newest turns first (23 December), and chats travel compressed (25 December). Causes 1 to 3 above are what is left on Sink's side.
- **Is it the VPS's disk?** Very unlikely. Being 70% full doesn't slow a disk. While an agent writes, Sink only adds small bits to a file, at most about three times a second, and saving the list of 603 chats takes 0.003 to 0.005 s here. The VPS's own disk wasn't measured.
- **The effort selector that disappears** is not about speed and wasn't checked here.
- **The owner's word** (2026-12-27): no such stalls now, but no very long chat since either. The issue stays open until the owner closes it.

**#162, memory and processor use:** answered above: no leaks, almost nothing at rest, no leftover files. It can be closed when 1 to 3 are done.

## Not measured

- A real iPhone, Safari, a real Mac and the owner's ARM VPS.
- Real accounts and real models. Codex, dsh and Antigravity.
- Sink running for days, and a Terminal or Run command that prints without end.
- Each agent program's own control group was missing in the test boxes (that cloud computer's Linux is set up the older way, without them). It shouldn't change these numbers.

## Measuring again

The scripts are in [`speed-check/`](speed-check/), with the trial of fixes 1 to 3 as `trial.patch`: only good for measuring, not for merging.

1. Copy the folder to `/tmp/perf`.
2. Make a copy of `server/test/fake-server.ts` beside it that is not committed. In its `sendTurn`, before the line with `connected load`, add `if (text.startsWith('perf ')) return (await import('/tmp/perf/load.mjs' as string)).perf(ctx);`. Name it `zz-perf-server.ts`; `stream.mjs` looks for that name.
3. `node seed.mjs /tmp/pb 20 600 60` makes the big Sink. Start the copy on it with port 3111, then run `open.mjs` (it also wants a small Sink on 3101), `chat.mjs 0` (1 for the phone) and `stream.mjs 0 "LONG chat" stream 0`.
4. `box.sh` and `real.mjs` measure two real boxes started as the Compose project `sinkperf` on port 3588, with `model.js` as the model server. They need control groups version 1; on a newer Linux use `docker stats`.
