# Plan: any agent can ask any other agent

Status: **approved by the owner on 2026-12-22; parts 1 to 5 are built** (see the "as built" parts and "Part 5"). Antigravity was tried and works as an added agent (see "Antigravity: tried"). GPT reviewed all of this on 2026-12-24 ([report](REVIEW-AGENTS-ASKING.md)); its 7 findings are fixed and what changed is on top of `SINK-STATUS.md`. GPT's re-check ([report](REVIEW-AGENTS-ASKING-RECHECK.md)) found 6 more, and its [third check](REVIEW-AGENTS-ASKING-CHECK-3.md) 4 more with one shared cause, fixed too. Its [fourth check](REVIEW-AGENTS-ASKING-CHECK-4.md) found 8, sorted and fixed as told in `SINK-STATUS.md`. The owner closed the review on 2026-12-24. Claude Code, Codex, Pi and added agents can ask each other. dsh in its own page can't ask or be asked yet. Words follow `docs/NEW DOCS/TERMS.md`. This was "Agents calling each other" on the "Parked for later" list, pulled forward.

**What the owner decided (2026-12-22):**
- Build our own, although ready-made pieces exist for a few directions.
- Every signed-in agent may ask every other one. A helper can't ask further helpers (one level). A helper works with the permissions the owner normally gives that agent, and its approvals come to the owner. All of it can become a setting later (part 4).
- Part 1 was built while M4 was being finished, and brought up to date with it once it was live (2026-12-23).
- The planning of this step is free. If a part turns out huge or makes problems at once, it may go on the "After public" list; whoever finds that says so to the owner first. (The owner said it right after the talk about Antigravity, so it may mean only Google.)

## In plain words

The owner has subscriptions, not API keys: Claude (Claude Code), ChatGPT (Codex), Gemini, and own servers with models like Qwen (Pi). They want to spread one project's work across all of them, with **any agent as the boss** and **any other as the helper**, chosen by the owner each time: GPT as boss with Claude helping, Claude as boss with Gemini helping, Qwen as boss with Claude helping, and so on. This is a core requirement, not an extra.

Sink adds one small **agent switchboard**. Every agent gets two tools from it: **list agents** and **ask an agent**. When the boss asks, Sink opens a **helper chat** on the chosen agent, in the same project, on that agent's own login or provider. The helper's answer goes back to the boss. The owner can watch the helper chat, stop it, and answer its approvals, like any chat. The boss can send the same helper follow-ups.

No harness is modified: each one gets the tools the standard way it already supports.

## How each harness gets the tools

Every harness here now supports MCP, so one switchboard serves them all. It speaks MCP (the common standard for giving an agent tools), over a local address in Core, with a pass per **chat** (the idea of the model gateway: a pass works only while the harness's program runs). A pass per program, as this plan said first, was wrong for Codex: one Codex program serves all chats of a project.

| Harness | Standard way to add tools | What Sink sets |
| --- | --- | --- |
| Claude Code | MCP servers in its SDK options | the switchboard's address and the pass, in the session's options, with a long tool time limit |
| Codex | MCP servers in its `config.toml` | an `mcp_servers.sink_agents` entry in the `config` of each chat's own `thread/start`, `thread/resume` and `thread/fork`, with that chat's pass and a long tool time limit (proven, see "Part 1 as built") |
| Added (ACP) agents: Antigravity, Gemini CLI and others | MCP servers in ACP's `session/new` | the switchboard in the session's `mcpServers` (today Sink sends an empty list). ACP makes a web address (HTTP) optional; every agent must only support a local program (stdio). For an agent without HTTP, Sink needs a small program that passes the calls on |
| Pi | MCP, built in since 0.99.0 (2026-09-29) | the switchboard's address and the pass, given by the add-on Sink already loads into Pi (`pi.registerMcpServer`, for that session only), so Sink never touches the owner's own `mcp.json`. With **direct** exposure, so the model sees the tools at once, and a long time limit |
| dsh | MCP, through its own `dsh-mcp-client` part (local programs and web addresses) | one entry in the overlay Sink already gives dsh, with the pass in a header and a long tool time limit |

Checked 2026-12-19 and again 2026-12-22: OpenAI **removed** Codex's own "MCP server" mode ([OpenAI's page](https://learn.chatgpt.com/docs/mcp-server)) and points to Codex's app server, which Sink already uses to run Codex. So a helper chat on Codex is simply a normal Sink chat on Codex: no new way to start Codex is needed.

## The tools

- **list agents**: the agents this chat may ask, with their models (the same names as the model picker) and whether each is signed in.
- **ask an agent** (agent, model optional, effort optional, the task in words, an earlier helper chat to continue, optional): opens or continues a helper chat, waits for its answer, and returns the answer and the helper chat's name. A long task returns "still working" with a way to check again, because every harness stops waiting for a tool at some point ("What was checked", time limits).
- **check a helper** (helper chat): its state and answer so far.

## Helper chats

- A helper chat is a real Sink chat in the same project, marked with its boss chat. It shows under the boss's Work like a subagent, opens in full on click, and is listed with the project's chats.
- It runs on the helper agent's own login or provider, with the owner's usual settings for that agent (permission mode, default model and effort), unless the boss names a model or effort.
- Its approvals come to the owner as in any chat. Stop on the boss stops its helpers; Stop on a helper stops only that helper, and the boss gets "stopped by the owner".
- It shares the project's folder with the boss. Two agents editing the same files at once is the owner's choice; the tool's description tells the boss so. (A worktree per helper is a later option.)

## Loop protection

- **Depth:** a helper can't ask further helpers (one level). No setting for more, see "Part 4b as built".
- **No cycles:** an agent can never ask a chat that is already in its own chain of bosses.
- **How many at once:** at most a few helpers per boss and per project at the same time (number in Settings).
- The pass carries the chain, so the switchboard checks all three on every call; a helper's own program can't change them.

## Settings (Settings → Agents, or the harness's section)

Built in part 4b, in Settings → Harnesses. See "Part 4b as built" for what differs from the first idea.

- In each harness's card: whether it can ask other agents, whether others can ask it (both On at first), and its model when asked.
- For all: how many helpers may work at once, for one chat (4) and in one project (8).

## Part 1 as built (2026-12-22)

**The proof with Codex came first.** Real Codex 0.179.0, one program with several chats, a stand-in model and a stand-in switchboard: each chat was started with its own `mcp_servers.sink` in `config`. Every call came with its own chat's pass: two chats at the same moment, later turns, a forked chat next to its original, and two chats resumed after the program restarted. The owner's own MCP servers stay next to it. Codex doesn't write the pass to disk. Two things part 2 has to respect:
- A chat keeps the pass it was loaded with; a resume while it is loaded changes nothing. So the pass lives as long as the Codex program does, not as long as a reply.
- A resume or fork **without** the entry has no tools. It must be given each time.

**Where it is:** `server/src/agent-door.ts` (the door: MCP over a web address, passes), `server/src/sessions/helper-chats.ts` (the tools, the rules, Stop). A connector gets `openAgentDoor` with each turn and hands the address and pass to its harness (part 2).

**Rules settled while building.** The owner left the small ones to us; each follows the common way where there is one.

| Rule | Why, and what is common |
|---|---|
| At most 4 helpers at once per chat and 8 per project | Harnesses have such a cap too (Claude Code 32 or 64). Ours is far lower because every helper uses up a plan. **Ours, not a standard** |
| No time limit for a helper | Common. The owner stops it. The boss gets "still working" and asks again |
| Stop on the boss stops its helpers. Stop on a helper stops only it, and the boss can't start that helper again in the same reply | Claude Code too refuses to go on with a helper the user stopped |
| When the boss's reply ends first, a helper goes on. Its answer stays in its chat, and Sink wakes the boss with it, once for each time the helper ends (part 6; until 2026-12-24 it didn't, because a reply nobody asked for uses up a plan) | Claude Code wakes the boss |
| Boss and helper work in the same folder; the tool tells the boss not to work on the same files at once | Common (Claude Code, Codex). A folder of its own per helper is the usual extra, for later |
| A helper sees only the task, not the boss's chat | Common (Claude Code) |
| A boss sees only the helpers it asked itself, no other chat | Keeps chats apart |
| Asking is marked "not read-only", so a harness set to ask the owner first also asks before it brings in a helper | The MCP standard. Real Codex did so |
| A helper's model and permissions are those a new chat of the owner with that agent starts with, unless the boss names a model or effort, or the owner chose others in Settings → Harnesses (permission mode: since 2026-12-27, also the asking chat's own since 2026-12-30) | The Composer and helper chats now share that rule |
| An agent may also ask a second chat on its own harness | So Pi on one model can ask Pi on another |
| What the owner is typing (in a new chat or in the helper chat) stays, and a boss's message never goes in the owner's queue | |
| "Finished" and "failed" alerts for a helper come only when its boss no longer works; approvals always come | The boss hears it otherwise |

**Known, for the next parts:**
- Codex set to never ask **refuses** the "ask" tool when it is kept in its sandbox (seen with real Codex). Settled in part 2.
- Undo on a boss's reply can't tell its own changes from a helper's in the same moment; the same is true today for two chats in one project.
- dsh has no chats in Sink (it has its own page). As a helper or a boss it needs a decision in part 3.
- The door speaks the MCP versions with a handshake (2025-03-26 to 2025-11-25), which real Codex 0.179.0 uses (2025-06-18). The version of 2026-07-28 has none; by its own rules a client that knows both falls back. Look again in part 2 which one each harness speaks.

## Part 2 as built (2026-12-23)

Checked again online first: Claude Code 2.1.357 and Codex 0.180.0 (out the same day) are the newest, and neither brings a way to ask another company's agent by itself. Then tried with those two real programs and a stand-in model.

- **Both get the tools for one chat only**, in the harness's own way for a session (the table above), as a server called `sink_agents`. Nothing is written into a settings file. The pass is not in the environment or on the command line of either program, so commands the agent runs don't get it by accident. It ends with the program (Codex: with the program, or when the chat is deleted).
- **Who is asked first is the harness's own rule**, tried in each mode:

| The asking chat | What happens |
|---|---|
| Claude Code: Ask, Accept edits, Plan | the owner gets a card "Ask another agent: codex" |
| Claude Code: Bypass permissions | it asks the other agent at once |
| Codex: approvals on, any sandbox | the owner gets the same card, also with "Allow for session" |
| Codex: approvals off, full access | it asks the other agent at once |
| Codex: approvals off, kept in its sandbox | refused, and Codex is told why. Right as it is: otherwise a fenced Codex could get out by asking an agent that isn't. This answers the open point of part 1: nothing has to be set |

- Looking (which agents there are, how a helper is doing) never needs a card.
- One call waits up to 4 minutes for the helper, then says "still working" and the agent asks again. The harness's own limit is set to 5 minutes. Both real programs waited 235 seconds without trouble.
- The tools' descriptions add about 640 tokens to what the model reads in each Claude Code and Codex chat, local models included. A helper chat doesn't get them.
- Codex sends its question "may this tool run?" as a form. Sink showed it as a form with Submit, Decline and Cancel and without what the tool was given. Now it is a normal approval card, for the owner's own MCP servers in Codex too.
- M4's break-in check has Claude Code in the real agents' box ask Pi through the door, and checks that everything Sink opens there refuses without a pass.

**The owner's first real test (2026-12-23)**, Claude and ChatGPT subscriptions on the VPS: Claude Code asked Codex on GPT-6-Luna and got its answer, Codex asked Claude Code, and asking the same helper again reached the same chat with its context. Two faults, both fixed:

- **The helper started on a model nobody chose.** With no default model saved, Sink took the first model in the list, and the owner's own servers come before a sign-in there. Now the order is: the default saved in Settings → Models, the agent's own sign-in, then the first model of a server that works. The same holds for the owner's own new chats. Roles (Settings → Models) don't change this: the picked or default model is asked for by its full name (PR 325, the same day; before it, Claude Code's own default went to the Opus role's model).
- **Codex once started `claude` in its shell, around Sink.** With OpenAI's newer models Codex keeps the tools of MCP servers behind a search and shows the model only the server's own few words, which didn't name Claude Code. In another chat the same model did look. Now Codex is told to show these tools like its own (`omit_tools_from` in the chat's `mcp_servers` entry), and the words name the agents that are ready and say not to give them work in a shell. A model can still decide to; Sink doesn't block the shell.

Also since then: the boss and the owner see a model by its name and its provider's ("GPT-6-Luna · own sign-in"), no longer by Sink's own name for it, and the usual model and the sign-in's stand first in the list.

## Part 3 as built (2026-12-23): Pi and added agents

Checked online first: Pi 1.11.0, @pi-kit/permissions 0.5.0, @tintinweb/pi-subagents 0.27.0, dsh 0.3.0-rc.4 (npm's `latest`), OpenCode 1.19.6, Qwen Code 0.31.0, Antigravity CLI 1.6.3 (its changelog only), and [ACP's session setup](https://agentclientprotocol.com/protocol/v1/session-setup). Then tried with the real Pi, OpenCode, dsh and Qwen Code and a stand-in model.

**Pi**
- A small add-on of Sink's gives Pi's own MCP support the door, for that session only. The owner's `mcp.json` is not touched. The model sees the tools at once (Pi calls that `direct`).
- One ready Pi goes from chat to chat (that keeps Pi fast), so its pass moves along: it is always that of the chat Pi works for now. A helper chat never goes on in a Pi that has the tools, nor the other way round.
- The add-on takes the pass out of Pi's environment at once, so commands Pi runs don't get it by accident.
- Who is asked first is Pi's own rule. **Allow everything**: at once. **Follow Pi's rules**: what the rules file says. The one Sink makes asks about every tool, so also about looking (which agents there are, how a helper is doing). "Allow for this session" on the card ends that for the tool. Sink doesn't answer for the owner here: the rules file is theirs.
- Pi's question names only the tool. Sink adds what the tool was given (which agent, which task), for the owner's own MCP servers too, and only when it is certain which call the question is about.
- A Pi from before 0.99 has no MCP and works without the tools.

**Added (ACP) agents**
- One that takes a web address gets the door's address and pass in its session. One that doesn't gets a small program of Sink's (`server/src/connectors/agent-side/`), which it starts itself and which passes each call on. The pass is in neither case in the agent's own environment.
- ACP has no field for a time limit, so a call waits 50 seconds and then says "still working".
- An agent that refuses a session with the tools gets one without them, and its chat works as before.
- The card is the agent's own. OpenCode 1.19.6 sends its question before it says what the tool is given, so its card shows the tool's name only.
- Qwen Code 0.31.0 connects to the door, but keeps the tools behind its own search. Whether its model finds them by itself was not tried.

**dsh: stays out (owner, 2026-12-23).** It speaks ACP (`dsh --profile acp`). Started as an added agent it asked another agent through Sink and got the answer, by address and through the program. But DeepSeek offers this for automation only, see question 4. Today dsh has only its own page, where Sink sees no chats, so nobody can be "the chat that asks".

**Antigravity** comes last, as agreed. See the next part.

## Antigravity: looked at again (2026-12-23, online only, nothing built)

The owner's rule (2026-12-23): no deadline, and if it turns out big or complex it moves to "After public". **Result: it looks small, so it is planned after the GPT review.** Sink needs no new kind of connection: Antigravity can be added in Settings like any other added agent, and gets the tools the way part 3 already gives them.

- **There is an official way.** `agy acp` speaks ACP 1. It takes MCP servers for one session, by web address and as a local program, without writing them into its settings file. It offers its modes (Default, Accept edits, Auto, Plan), models and thinking levels the standard way, and can reopen a chat. It signs in with `agy acp --login`, also over SSH.
- **Google's terms name this use as allowed:** the unmodified program with another app's screen through ACP, and called "as a tool or subagent from another harness". Not allowed: using its sign-in outside it, or as a bare model for another agent. A break can block Antigravity only, not the Google account.
- **What is unclear:** in November a Google forum moderator still said no to other agents starting it on a personal plan. Google rewrote the terms after 2026-11-28, and the later questions there have no answer yet. Users also report blocks. So a block stays possible, and the owner should know that before signing in.
- **Not tried, and what could make it bigger:** the real program on an ARM server (one user reported in September that its ACP part didn't start on an ARM laptop), its way out through Sink's internet gateway, and a real Google sign-in.

**The step:** add it on the owner's Sink, sign in, and let it ask and be asked. If that works, only the docs change. If it needs a small fix, that is one small pull request. If it needs more, it moves to "After public".

Sources, read on 2026-12-23: [ACP in Antigravity's docs](https://antigravity.google/docs/ide/extensions/acp/), [its terms](https://antigravity.google/terms/), [InfoWorld on the new terms, 2026-12-02](https://infoworld.com/article/4255695/google-limits-antigravity-bans-to-the-coding-tool-spells-out-banned-agent-setups.html), [the moderator's answers](https://discuss.ai.google.dev/t/tos-clarification-is-opencode-antigravity-acp-official-agy-acp-in-opencode-permitted-under-the-antigravity-terms-of-service/202970), [the ARM report](https://discuss.ai.google.dev/t/antigravity-acp-agy-acp-server-par-tcmalloc-failure-on-aarch64/180562).

## Antigravity: tried (2026-12-24)

Antigravity CLI 1.6.4 for Linux, Intel and ARM (the ARM one in an emulator), without an account: Google's own settings (`GEMINI_API_KEY`, `GOOGLE_GEMINI_BASE_URL`) pointed it at a stand-in model. What works is on top of `SINK-STATUS.md`. What it takes:

- **Install:** Google's command from [its install page](https://antigravity.google/docs/install), in the place where Sink's agents run. It lands in `~/.local/bin/agy`. It updates itself.
- **Add it** in Settings → Harnesses with the start command `~/.local/bin/agy acp`, with the full path instead of `~`, and no provider.
- **Sign in** once: `agy acp --login` in the Terminal Module. Not signed in, its chat says so and names the ways. The sign-in is remembered.
- It takes Sink's tools by web address and loads them when needed. It asks the owner before using them.
- **A failure of its model comes as text of the reply**, not as an error, so such a reply looks finished. That is how the program answers.
- **Blocked accounts:** Google's terms allow this use by name since 2026-12-01. But a user who was blocked in November for a similar use was still blocked on 2026-12-05, and nobody from Google has answered the questions about the new terms ([that thread](https://discuss.ai.google.dev/t/appeal-pending-10-days-account-still-disabled-403-tos-despite-dec-1-tos-update-explicitly-permitting-unmodified-acp-subagent-plugin-usage/207710), [the questions](https://discuss.ai.google.dev/t/tos-clarification-is-opencode-antigravity-acp-official-agy-acp-in-opencode-permitted-under-the-antigravity-terms-of-service/202970)). The terms say a block hits Antigravity only, not the Google account. The owner decided on 2026-12-24 not to sign in with their account. Whoever adds it to Sink should know this first.

## Steps (each its own pull request, each usable on its own)

1. **Built. The switchboard and helper chats.** MCP over a local address in Core with a pass per chat, the three tools, helper chats with their boss mark, Stop both ways, approvals, loop protection. Tests with fake harnesses on the fake server.
2. **Built. Claude Code and Codex connected.** From here the owner can use it: Claude asks Codex, Codex asks Claude. Checked by the owner with both subscriptions on 2026-12-23 (see above).
3. **Built for Pi and added agents.** dsh stays out (question 4), Antigravity comes after the GPT review.
4. **The screen and settings**, two pull requests:
   - **4a, built:** helper chats grouped in the chat list, desktop and phone, and the question when the chat that asked is deleted (see "Part 4: helper chats in the chat list").
   - **4b, built:** a helper chat opens from the boss's Work; settings for who may ask, who may be asked, a helper's model and how many at once (see "Part 4b as built").
5. **A page for a Claude Code subagent** (see "Part 5"). Built, as its own pull request.

Size: big, about five pull requests. No new packages: Sink writes the small part of MCP it needs (start, list tools, call a tool) itself.

## Part 4: helper chats in the chat list (owner's idea, agreed 2026-12-23, built)

Why: the limits (4 helpers per chat, 8 per project) count only helpers working at the same moment. Finished ones stay without limit, so one busy chat could fill the list.

- Helper chats stand under the chat that asked, folded by default. They no longer stand between the other chats.
- The closed row shows how many helpers there are, how many are working, and the approval sign when one waits for the owner.
- The same on the phone.
- Deleting the main chat asks whether its helper chats go too. The switch for that is Off at first, because a deleted chat can't be brought back. Off, the helpers stay as ordinary chats, and working ones are stopped.
- Sink already saves which chat asked (`helperOf` on the session), so older helper chats are grouped too.

Size: small to medium.

## Part 4b as built (2026-12-23)

- **Open chat** stands beside a step in Work, and in the Steps Panel, that asked another agent or checked on it. It works while the helper works and after, on the desktop and the phone. It isn't there when that helper chat was deleted.
- Sink knows such a step by what its own tools take and answer, not by a harness's name for the tool. While the helper still works, the step is matched by the reply and the start of the task. When one reply gives the very same task to two helpers at once, the button comes only with the answer.
- **Turned off, "can ask other agents" holds at once**, also in a reply that is running: the agent is told so. An answer it already waits for still reaches it. Turned on, it holds from a chat's next message. Harness programs get the tools only when they start, so Sink uses a fresh program for the next message, as after an update.
- **Its model when asked** holds when the asking agent names no model. When the harness no longer has that model, the helper starts as a new chat does. A helper that is asked again stays on its own model.
- The numbers count helpers that work at the same moment. Lowering one stops no helper.
- **Left out, against the first idea:** more than one level of helpers (nobody needs it yet, each level multiplies what is used up, and Stop and the chat list would have to follow the whole chain), a rule for each pair of agents (two switches per harness cover it), and an own effort for helpers (they use the owner's usual one for that model, or the one the asking agent names).

## Part 6: the boss hears when its helper is done (owner, 2026-12-24)

The owner had to tell a local model twice that its helper was done. Tried on a test Sink: a boss that ended its reply never heard of it, and one that worked on something else and then ended without `check_helper` didn't either, and there the owner wasn't told.

- **The answer is owed until the boss has it** (`HelperMark.owed`, saved with the helper chat). It has it when `ask_agent` or `check_helper` gave it, when Sink sent it, and also after Stop on the boss. The list of helpers without a name only shows how each is, so it doesn't count.
- **It is owed again when the helper goes on by itself** after that (`HelperChats.goesOn`, 2026-12-25). Before, its later question or answer reached nobody.
- **Sink sends it the way the queue goes** (`armQueueWait`): only to an idle chat whose last reply went through, after the owner's own messages, never past a usage limit, and again after a restart. All answers that wait go in one message.
- **What the message says is put together at the last moment,** so a Stop, a check or a message of the owner in between is respected.
- **When Sink itself ends** (an update), what it stops says "cut off by a restart" and no longer "stopped by the owner". Else a boss would never hear of its helper after an update.
- Checked online: Claude Code gives a background subagent's result to the main agent as a message of its own ([docs](https://code.claude.com/docs/en/sub-agents), 2026-12-24).

## Part 7: the boss can answer its helper's question (owner, 2026-12-24)

Before, a boss only heard "it waits for the owner", not what the question was, and a further task for that helper was refused with "still working". A local model got stuck there.

- **A fourth tool, `answer_helper`.** `ask_agent` and `check_helper` come back at once with a new question, but only once for each: a boss that leaves it to the owner then waits as before and doesn't ask in circles.
- **Only a question that a harness's connector marks as the model's own** (`agentQuestions`) can be answered by a boss. Nothing is guessed from how a request looks. Everything else is an approval and stays the owner's.
- **Claude Code's AskUserQuestion is the only one marked.** Codex sends the same request (`requestUserInput`) for its model's questions and for "may this tool run" (its source, `core/src/mcp_tool_call.rs`, looked at 2026-12-24), and its model asks only in Plan mode unless a feature still in development is on. Pi's and an MCP server's dialogs can be permissions too. A wrong mark would let an agent approve what the owner must, so they stay with the owner.
- **A chat set to ask first asks the owner before `answer_helper`,** like before `ask_agent`: an answer steers another agent too.
- Claude Code itself keeps AskUserQuestion from its own subagents ([docs](https://code.claude.com/docs/en/sub-agents), 2026-12-24). A helper is a full chat, so it has it.

## Part 5: a page for a subagent (agreed 2026-12-23, built)

Why: a subagent that starts early gets buried under the main agent's later work, so its fold in Work is hard to find.

- It opens from the subagent's row in Work and from its card in Agent Activity.
- It shows the subagent's whole conversation at full size, with a way back to the main chat. A subagent gets no entry in the chat list: it lives inside its main chat, a helper chat is a chat of its own. The fold in Work stays.
- Built from what the harness already reports to Sink (for Claude Code with `forwardSubagentText`) and Sink keeps with the reply. So it works for every harness that reports what its subagents do, live and after a restart. Claude Code's own file of the conversation (`getSubagentMessages`) isn't read: it is deleted after 30 days by default and holds nothing more that Sink shows. A subagent of which Sink has no work gets no Open button.
- **Read-only, without an input field.** In the terminal the owner can write to a subagent. The Agent SDK offers no documented way to do that (checked 2026-12-23: SDK 0.3.357, the newest, its types, docs and changelog). A message goes to the main agent. The documented way to continue a subagent is to ask the main agent to resume it: that takes a turn of the main agent, which decides itself what it passes on. An input field built on that would only look like the terminal's, so Sink has none. Check again before building, and whenever the SDK gets such a way, add the field.
- The owner chooses the look: the owner saw pictures and likes it (2026-12-23).
- A working subagent is followed from its newest work, a finished one is read from its task. Going to another chat closes the page.

Size: one medium pull request.

**After the owner's first evening with it (2026-12-23), built:** the way back from a helper chat to the chat that asked, the subagent's model shown while it works, the frosted top on the phone, no double title, and the setting "Helper model" renamed to "Subagent model". Claude Code's order for a subagent's model, read the same day: the model the agent names, then the subagent's own file, then the setting, then the chat's model. Its built-in Explore and Plan subagents don't follow the setting. Details: `SINK-STATUS.md`.

Sources: [Claude Code subagents](https://code.claude.com/docs/en/sub-agents), [subagents in the Agent SDK](https://code.claude.com/docs/en/agent-sdk/subagents), [Agent SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript), [its changelog](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md).

## What changes in the spec (with the owner's OK)

- `HARNESSES.md`: a new section "Agents asking agents" (the tools, helper chats, limits).
- `CHAT.md`: how a helper chat shows under its boss, and the subagent's page.
- `PROJECTS-SESSIONS.md`: helper chats grouped under the chat that asked, and the question when that chat is deleted.
- `SETTINGS.md`: the new settings.
- `TERMS.md`: "helper chat" and "boss chat" if the owner wants the words on screen.

## Open questions for the owner

These came out of the check on 2026-12-22. They change the plan, not only a fact, so nothing is decided here.

1. **Answered 2026-12-22: yes, we build our own.** The question was: do we still build this, now that ready-made pieces exist? Two harnesses can hand work to another one by themselves:
   - **Claude Code can ask Codex**, with OpenAI's own free plugin (`codex-plugin-cc`, 1.0.6), on the ChatGPT plan, also in the background.
   - **dsh can ask Claude Code, Codex, or any ACP agent**, with DeepSeek's own add-ons. One question, one answer: no follow-ups, and approvals are not passed on to the owner.

   No official way was found for Codex or Pi as the boss of another company's agent. *Recommendation: keep the plan.* The ready-made pieces cover a few directions only. Going by their docs, the helper would not be a Sink chat that the owner can watch, stop and answer. Whoever wants Claude Code to ask Codex before this is built can already try the plugin (not tried inside Sink).
2. **Gemini: Antigravity instead of Gemini CLI?** Since 2026-06-18 Google's personal plans (AI Pro, AI Ultra, free) no longer work in Gemini CLI. Its replacement is Antigravity CLI (`agy`), which speaks ACP (`agy acp`). Gemini CLI still works with a paid API key or a company licence. *Recommendation: yes, Antigravity for a subscription, as an added (ACP) agent.* Not tried in Sink yet.
3. **Is the owner fine with Google's rules for this?** Google's terms now allow the unmodified Antigravity in another app, and as a helper of another agent. They forbid using its login outside it. This is new: a Google forum reply of 2026-11-16 still said no for personal plans, and in December a user reported an account still blocked. The terms say a block would hit Antigravity only, not the whole Google account. *Recommendation: connect Google last, after Claude Code, Codex, Pi and dsh.*
4. **Answered 2026-12-23: no, dsh keeps only its own page.** The question was: does dsh get normal chats in Sink? *Recommendation, changed on 2026-12-23: not for now; keep the page.* The first recommendation (yes) left out what DeepSeek's own docs say (the READMEs of the npm packages `@deepseek-ai/dsh-acp` and `dsh-acp-app`, 0.3.0-rc.4, unchanged in 0.4.0-alpha.1): this way in is "automation-only", to be avoided when a person needs dsh's plans, titles, to-dos or questions.
   - Works, tried with the real 0.3.0-rc.4 as an added agent and a stand-in model: asking another agent, going on with a chat after dsh restarted, its list of models, Stop.
   - Poorer than a Pi chat: a command ran without a question, and there are no permission modes to choose; answers come in finished pieces, not word by word; no plan, to-dos or slash commands; a chat from dsh's page would come without its history; no deleting. Pictures only with a model that sees them (not tried).
   - Why the docs once said it can't be done: `SINK-WEB.md` said dsh has no ACP. Early versions (0.1.0) had it, but couldn't reopen a chat; the docs of 0.1.5-alpha.1 (2026-09-08) and later can.

## What was checked (2026-12-22, online: official docs and the newest releases)

| Harness | Version looked at | MCP | Time limit for one tool call | Can it ask another company's agent by itself? |
|---|---|---|---|---|
| Claude Code | 2.1.356, SDK 0.3.356 | yes | total about 28 hours, but a web-address server that says nothing for 5 minutes is cut off. Can be set per server. Outside the SDK, long calls move to the background after 2 minutes | to Codex, with OpenAI's plugin |
| Codex | 0.179.0 | yes | OpenAI's docs say 60 seconds, the code of 0.179.0 says 300. Can be set (`tool_timeout_sec`), so always set it | none found; its own subagents are Codex only |
| Pi | 1.11.0 | yes, built in | 60 seconds without progress news. Can be set | no; Pi has no built-in subagents |
| dsh | 0.3.0-rc.4 | yes | 60 seconds. Can be set (`toolCallTimeoutMs`) | yes: Claude Code, Codex and ACP agents, with DeepSeek's add-ons |
| Gemini CLI | 0.74.1 | yes, also from `session/new`, HTTP too | 10 minutes. Can be set | not checked |
| Antigravity CLI | docs of 2026-12-21 | yes | not in the docs read; users report about 3 minutes | not checked |

**What this means for building:** the shortest limit is 60 seconds, so Sink sets a long limit wherever it can, and "ask an agent" still answers "still working" in time for a harness whose limit can't be set.

**Subscription terms, as read on 2026-12-22** (not legal advice):
- **Claude:** signing in to the unmodified Claude Code with one's own plan is allowed. Other developers may not offer a Claude.ai login in their own app or pass requests through users' plans. How that fits Sink's **Log in** button must be looked at before Sink goes public.
- **ChatGPT:** OpenAI lets people use their plan in supported open-source tools. Usage counts toward the plan.
- **Google:** see question 3.

**Correction:** until 2026-12-22 this plan said Pi has no MCP. That was already out of date when it was written.

Sources: [Pi's MCP docs](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) and [changelog](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md) (read in the published package), [Claude Code MCP](https://code.claude.com/docs/en/mcp), [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance), [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp), [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents.md), [Codex MCP server removed](https://learn.chatgpt.com/docs/mcp-server), [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc), [ChatGPT plan in other apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites), dsh's published packages (`@deepseek-ai/dsh-mcp-client`, `dsh-subagent-claude-code`, `dsh-subagent-codex`, `dsh-subagent-acp`), [Gemini CLI to Antigravity CLI](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), [Antigravity over ACP](https://antigravity.google/docs/ide/extensions/acp/), [Antigravity's terms](https://antigravity.google/terms/), [the forum reply](https://discuss.ai.google.dev/t/tos-clarification-is-human-supervised-codex-to-antigravity-acp-delegation-permitted/200697), [ACP session setup](https://agentclientprotocol.com/protocol/v1/session-setup).

## Not checked yet

- **Tried so far:** real Codex 0.179.0 against the door itself (list, ask, its approval question), not through Sink's Codex connector. Since then through Sink's connectors: Claude Code, Codex, Pi, OpenCode, dsh as an added agent. Read, not tested: Antigravity as an added agent.
- Whether an owner's Pi add-on that replaces Pi's built-in MCP (such as `pi-mcp-adapter`) also connects a server from Sink's add-on. Pi's docs say it has to do so itself.
- Look everything up again right before building: these tools change weekly.
