# Delegation: the ideas so far

Status: **ideas only, written down on 2026-12-30; three open points decided on 2027-01-01.** This is no plan, and nothing is built. The owner is still collecting ideas from other apps. Planning starts only when they say so.

On the "After public" list in [`SINK-STATUS.md`](../../SINK-STATUS.md) this is "Coordinator and worker sessions". It is planned for 0.4.0, after fork, edit and retry (2026-12-31).

This page keeps three things apart: what the **owner said or agreed to**, what is **only proposed** (by Claude), and what is **open**. A proposal is not a decision.

**The idea in one sentence:** one main chat in a project that you talk to; it hands work out to other chats, brings back the results and remembers what was decided.

**Words used here:** the **Lead** is the main chat, a **Thread** is a chat that does one piece of work for it, **Delegation** is the feature. The owner finds Lead and Thread good. Delegation is the decided name (owner, 2027-01-01); it can still change if a better one turns up.

## What the owner said or agreed to

**How it is built up**

- The original idea is a kind of "clone" of the Claude app's Projects (beta), in the owner's own words (2027-01-01).
- There must be a clear difference between normal chats and this.
- One Lead for one project.
- The Lead shows in the project list. Its Threads show somewhere else, so that 80 of them don't fill the list.
- Threads that are done get closed for you.
- The Lead has notes, so that it doesn't forget what the project is about: the main source of truth.
- Delegation gets its own section in Settings, for defaults and options (the owner's idea).

**The list of Threads** (proposed by Claude, "sound great", with the wish to look at the newest harnesses first)

- A Panel of its own, **Threads**, with three groups: **Needs you**, **Working**, **Done**, each with a number. Done is folded.
- One line for each Thread with its state, GitHub below it when there is a pull request, and a search.
- A click opens the Thread in the same place, with a back arrow, so the Lead stays visible.
- A merged pull request clears "merge this" by itself. The state must not be old text that somebody wrote.
- A small button in the Lead's chat, such as "2 need you", opens the Panel. On the phone it opens the list as a full screen.
- No group for idle chats, and no page for context: Sink has the Files Panel. Only the notes page gets its own button.

**What the Lead may do alone**

- Start Threads, answer their questions and put finished ones away.
- What can't be undone, or changes the goal, goes to the person.
- There is a limit on how many Threads work at once.

**Messages between Lead and Threads**

- No fixed number of messages, but a stop when they go back and forth for too long without the person. About 10 to start with, then Sink asks.
- Threads send short results. Long reports go into a file.
- The Lead can attach the person's exact words, so nothing gets lost in retelling.
- **A message from an agent is never an approval.**

**Usage**

- Be careful here: nothing in Delegation may look like, or be, a way around a plan's limits.

**Decided on 2027-01-01** (owner; don't ask again)

- **The name is Delegation.** It is only a name on the screen, so it can change later.
- **The Lead gets a job text,** the one exception to "never add system prompts" ([`SINK-WEB.md`](../../SINK-WEB.md), section 3). It is added to the harness's own instructions in the harness's official way, and the harness keeps everything it has. It says that the Lead leads and the Threads do the work. It doesn't show as a message in the chat, but the person can read, change and reset it in Settings. A changed text counts for sure only when the Lead starts fresh from its notes. For normal chats the rule stays as it is.
- **A switch "Lead may change project files":** off at first, set for each project, and meant for small things only. Big things still go to a Thread.

**Two rules for the plan** (owner, 2026-12-31), so that Delegation also works when Sink one day runs without Docker ([`SINK-STATUS.md`](../../SINK-STATUS.md), "One Sink in three parts"):

- **A Thread's own folder goes through the Workspace from the start,** as Sink's files do today. Core never touches it directly.
- **Threads without the closed box need stricter default permissions,** because without Docker a Thread that may do everything reaches the whole computer. That is solved when Sink without Docker is built; Delegation only must not stand in its way.

## Only proposed, not agreed

- **One kind of project.** Any project can get a Lead, also later, and normal chats stay possible beside it. The owner's first idea was a small choice between two kinds in the "Projects +" row.
- **The project's own files are the context.** No separate context files, because they would soon say something else.
- **The shape of the notes:** one short page with a size limit (the goal, what was decided, what is open, what comes next), and a diary beside it for what happened. Notes that mix both grow until the rules can't be found. The person can read and change the page. When the Lead's chat is full, it starts fresh from the page. That matters most for local models with little context.
- **Harnesses and models:** the Lead is a normal chat in a harness, with any model. Threads may use other harnesses and models. The person says which are allowed, and the Lead picks from those.
- **Limits:** three Threads at once to start with; one at a time on an own server, unless the person raises it; a Thread never gets more permission than the Lead; near a plan's limit, the Lead asks before it starts more.
- **At a plan's limit:** the work waits for the reset or for the person. Sink never goes to another account or plan by itself to get past a limit. Every Thread runs in the unchanged harness with the person's own login.
- **The Settings section** holds the harnesses and models allowed, how many work at once, what the Lead may do without asking, and the Lead's job text (read, change, reset). A project can differ from it. Keep it short.
- **Documentation and `AGENTS.md`:** a Thread writes them, not the Lead. The Lead stays free to talk, its memory stays clean, and there is one pull request to check. The price: the Lead must explain the work well, and a whole Thread is too much for one sentence.

**From other apps** (proposed by Claude; on 2027-01-01 the owner agreed to add them here as ideas if they fit "something like Claude's Projects"; the details are for the plan). Read on 2027-01-01 in the makers' own pages, some as saved copies:

- **A choice for each kind of action:** the Lead just does it, asks first, or leaves it to the person. It would be the setting behind "What the Lead may do alone". What can't be undone, or changes the goal, still goes to the person. The idea comes from [OpenAI's dots](https://learn.chatgpt.com/docs/dots/controls) (an assistant for one person in ChatGPT): there you describe an action and pick one of four ways to handle it, from "Take action without asking" to "Hand off to you". OpenAI says these are instructions that a dot tries to follow and can get wrong. So the plan should say which choices Sink itself can hold the Lead to, and which are only a request to the model.
- **The list of Threads survives a restart of Sink,** with the state of each one, and a Thread that was cut off says so. The idea comes from [Hermes Agent's Kanban board](https://hermesagent.com/docs/user-guide/features/kanban), which keeps its tasks in a database on disk for work that "needs to survive restarts", and gives the task of a crashed worker out again. Sink has the base: helper chats are saved, and one that a restart cut off is reported as cut off.
- **Notes that the person can open and edit.** That is already proposed above ("The shape of the notes"); only the comparison is new. In [Claude's Projects](https://code.claude.com/docs/en/claude-projects) you can read the memory files and delete most of them, and you ask Claude to change them. For dots, [OpenAI's help page](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) says that a dot's own saved memories go away only with the dot, and describes no way to edit them.

**How Claude's Projects look with the main chat and a thread open** (read by Claude from the owner's screenshot of 2027-01-01; a model for the plan, not a decision):

- The open thread stands beside the main chat, with a back arrow to the list. Each has its own message box, so the person can answer either one.
- A post in the main chat names the thread it is about, above the text, and a click opens that thread.
- A message of the person that was passed on to a thread stands there word for word, marked "Forwarded from project chat".
- The thread shows its steps as a list, what it is doing right now, a stop button, and its pull request.
- **The two message boxes look alike,** apart from the grey text inside. The owner agrees, but finds them hard to mix up on a computer, because the thread is on the right. On the iPhone, a screenshot shared with the Claude app goes to the chat that was open last, and so one went to a thread instead of the main chat. What Sink does about either is open.
- **To do better:** with the sidebar closed, only a small dot shows that something is new in the threads. It doesn't say whether something needs the person or is just finished. The button "2 need you" (see "The list of Threads") says it.

**Question cards** (proposed by Claude from the owner's screenshots of 2027-01-01; the owner wants to discuss them when that part of the plan comes): keep Sink's own style, so that a question looks the same in a normal chat and from a Thread, and add three things that the Claude app has:

- The Thread's name on top, and a tap opens the Thread.
- A small mark "Recommended" on the answer that the Thread would pick.
- After the answer, the card folds up to the question and the choice. It can be opened again to see the other choices. This would be good for normal chats too.

Dots are made for one person, and Delegation is made for one project. It should stay that way.

## Open

- **The wording of the spec,** for the plan: `SINK-WEB.md`, section 3, needs the exception for the Lead's job text. "Sink never coordinates agents by itself" (`HARNESSES.md`, "Agents") may need clearer words, because here an agent coordinates, not Sink.
- **What a Thread gets.** Proposed: only the task from the Lead, which the person can read too, and no job text.
- **How the switch "Lead may change project files" works in each harness:** whether it can be switched without a restart, and how firmly it can be blocked, because an agent can also change files through its shell.
- **Which harness makes a good Lead.** Nothing to decide now, it gets tested: Claude Code, Codex and Pi, all unmodified, with the same small project and the same job text. The owner's earlier thought, a Pi tuned for this job, isn't part of the test: Sink would have to look after a harness of its own, against the rule that harnesses stay as their makers ship them, and people should be able to pick their Lead.
- **Changing the Lead's harness.** Not in the middle of a chat, because a chat belongs to its harness. Proposed: the Lead starts fresh from its notes, and then another harness can be picked. The Threads stay.

## What Sink has already

Looked at in the code and the docs on 2026-12-30. The base is "Agents asking agents" ([plan](ASK-ANY-AGENT-PLAN.md), `HARNESSES.md`):

- Claude Code, Codex, Pi and added agents can ask each other, each with its own model. dsh can't yet.
- A helper is a real chat that the person can open, answer and stop. The chat that asked is woken when its helper is done.
- At first, 4 helpers may work at once for one chat and 8 in one project. A helper can't start helpers.

**Missing:** the Lead itself with its job text; the list of Threads and putting them away; the notes and starting fresh from them; a name and a state line for each Thread; a folder of its own (worktree) for each Thread, because helpers share the project's folder today; and probably a waiting line at the limit.

**Why each Thread needs its own folder, seen for real (2026-12-31):** a helper reported that the main chat had put the helper's unfinished files into its own commit, because both worked in the same folder.

**Threads and Agent Activity stay two Panels.** Agent Activity shows what runs right now in every project, and a card goes when the work ends. Threads shows where one project's work stands, finished work too. Both should take the state from the same source.

## What the harnesses offer

Checked on 2026-12-30: Claude Code 2.1.358 with Agent SDK 0.3.358, Codex 0.180.0, Pi 1.12.0 with pi-subagents 0.27.0, dsh 0.4.0-rc.2, ACP SDK 2.16.1. Read in official docs or the published packages, unless it says "tried". Check again before planning.

**None gives a Lead on one harness with Threads on others that the person can open and answer.**

| Harness | One chat leading others |
|---|---|
| Claude Code | [Subagents](https://code.claude.com/docs/en/sub-agents); [agent teams](https://code.claude.com/docs/en/agent-teams), experimental and not through the Agent SDK, which Sink uses; [messages between sessions](https://code.claude.com/docs/en/cross-session-messaging); [Projects](https://code.claude.com/docs/en/claude-projects), in Claude's own apps. Only Claude Code sessions |
| Codex | [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents.md), on by default. They can't use another provider than the main chat |
| Pi | None built in. The pi-subagents add-on, which Sink installs, has them, with any model set up in Pi |
| dsh | Subagents and Agent Teams (off by default). It has packages that start Claude Code, Codex or an ACP agent, each for one run, with permissions fixed beforehand |
| ACP | [Subagent sessions](https://agentclientprotocol.com/announcements/subagents-stabilized), stable since 2026-11-20. Which agents have them wasn't checked |

**Their own memory** can't be the shared notes, because each is private to its harness. Claude Code's is [on by default](https://code.claude.com/docs/en/memory) and loads the first 200 lines or 25 KB of its index. Codex's is [off by default](https://learn.chatgpt.com/docs/customization/memories.md), and OpenAI says to keep required rules in `AGENTS.md` or repo docs. Pi has none for the main chat.

**A job text for one chat, without changing a file,** is possible the official way. Tried with the real programs and a stand-in model:

| Harness | Way | New chat | Chat reopened with a changed text |
|---|---|---|---|
| Claude Code | [`systemPrompt` with `append`](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts) | arrives | the old text stays until the chat is compacted |
| Codex | `developerInstructions` | arrives | the old text stays, also after compacting (the changed text wasn't tried after compacting) |
| Pi | `--append-system-prompt` | arrives | the new text arrives |
| ACP | [`systemPrompt`](https://agentclientprotocol.com/rfds/client-system-prompt), stable since 2026-11-06, only when the agent offers it | not tried | not tried |

So a changed job text reaches a Lead for sure only when it starts fresh from its notes.

**Their limits** count only their own agents: Claude Code up to 64 subagents at once (32 on a computer with 4 GB of memory or less), pi-subagents 10 in the background; Codex has a setting, and its docs name no default. So only Sink can limit all Threads together. Claude's docs advise 3 to 5 teammates for most work.

## What the plans' rules say

Read on 2026-12-30, some pages as copies one to three days old. This is a reading, not legal advice. The older questions about Sink's **Log in** button and mixed models are in [`M6-PLAN.md`](M6-PLAN.md) and stay open.

**Anthropic**

- [Legal page](https://code.claude.com/docs/en/legal-and-compliance): "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." Its rules don't "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
- The same page: Anthropic doesn't permit other developers "to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users".
- [Help Center](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) (2026-10-30): the Agent SDK and third-party apps used with a plan's sign-in count against that plan's limits.
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective 2025-10-08): no access through "automated or non-human means", except with an API key or "where we otherwise explicitly permit it".
- [Usage Policy](https://www.anthropic.com/legal/aup) (effective 2026-12-08): no getting around a ban with another account, and no bypassing of restrictions built into its products.

**OpenAI**

- [Terms of Use](https://openai.com/policies/terms-of-use/) (effective 2026-01-01): not allowed is to "circumvent any rate limits or restrictions".
- [Codex's app server](https://learn.chatgpt.com/docs/app-server), which Sink uses, is meant for building Codex into another product. For automated jobs, OpenAI [names API keys](https://learn.chatgpt.com/docs/non-interactive-mode) "the right default".
- Its help page on Codex with a ChatGPT plan didn't open, so it wasn't checked.

**What follows from it**

- No sentence was found that forbids several chats at once, or an agent starting them, in the unchanged program with the person's own login. Both companies' programs start subagents themselves.
- Over the line: going on with another account after a limit, or anything that hides or avoids a limit.
- **Not clear:** where "ordinary, individual usage" ends, because no number is given, and whether Threads that an agent starts in another app count as "automated".
- Stopping early near a limit is fine: it uses less.
