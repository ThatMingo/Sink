# Delegation: the plan

Status: **written on 2027-01-01, and the owner said yes to it on 2027-01-02. Nothing is built.** Building starts when 0.3.0 is released. The yes covers the order of the steps, the notes in Sink's own data, that only the person presses Merge, and the question cards. Still open: the two message boxes (see "To discuss"). What was said and decided before stands in [`DELEGATION-IDEAS.md`](DELEGATION-IDEAS.md).

**Size: big, about 15 pull requests:** 2 for the question cards, then 13 in 6 steps. It doesn't change Sink's direction: the Lead is a normal chat with a few extras, and a Thread is a helper chat, which Sink has already.

## What it is like to use

1. In a project you choose **New Lead**, and a harness and model for it. It stands at the top of the project, with a mark. Normal chats stay as they are.
2. You tell the Lead what you want. It splits the work and starts Threads. Each Thread gets a name, its task, and a folder of its own, so no two write over each other.
3. You go on talking with the Lead while the Threads work. The button **"2 need you"** in its chat opens the list of Threads; a click opens one beside the Lead, and you can answer it.
4. A Thread that is done tells the Lead, and the Lead tells you in a few lines. You look at the changes and press **Merge**. The Thread goes to Done.
5. The Lead writes what was decided and what comes next on the notes page, which you can read and change. When its chat gets full, it starts fresh from that page.

## What is there already, and what is new

| Needed | In Sink today | New |
|---|---|---|
| A chat that gives work to others | Agents asking agents: names, answers, questions, waking the chat that asked, a limit | Starting a Thread without waiting for it; a job text |
| A folder for each Thread | Worktrees (a second copy of the project on a branch of its own), with Merge and Delete | Making one for a Thread by itself |
| A list of Threads | Helper chats fold under their chat; Agent Activity shows what runs now | The Threads Panel, with Done and search |
| Starting fresh | An edited message goes on in a new chat, and the old one stays folded under it | The same for the Lead, from its notes |
| Questions to the person | Cards in the chat and on the phone | One card for every question, and a folded one after the answer |
| Notes | Nothing | The page, and a tool to write it |

## The steps

Each step is useful by itself, and after each one the owner can stop or change the rest. **Delegation is a switch in Settings, Off at first.** While it is Off, nothing in Sink looks or works differently.

### First: the question cards (medium, 2 pull requests)

Agreed with the owner on 2027-01-02. They come right after 0.3.0 and before the Lead, because they help in normal chats too. They don't depend on the Delegation switch.

**Why:** Sink has two different cards today. For Claude Code, one question with one answer becomes a row of buttons: a long choice runs out of the card, the question is cut off, the description of a choice shows only when the mouse is over it, and the first choice always has the harness's color, as if it were recommended. Several questions become a form, with square marks also where only one answer can be picked (`server/src/connectors/claude/approvals.ts`, `web/src/components/ApprovalForm.tsx`).

**Pull request 1: one card for every question,** at the Composer as now and in Sink's own style:

- The whole question on top, never cut off.
- The choices one under the other over the full width, and long text goes on in the next line. The description stands below its choice, smaller and gray; when the model sends none, there is no empty line.
- A round mark where one answer can be picked, a square one where several can.
- No choice has a color from the start. Only the small mark **Recommended** says what the agent would pick, and only when the agent said so.
- A box for your own answer, always last.
- **Several questions come one at a time,** with arrows and a number such as "2 of 3". A pick goes on to the next question by itself; with several picks or your own words you press **Next**. The arrows go back and forward, also past a question without an answer, and the answers stay.
- **Send answers** at the end sends them all together. Nothing is sent before.
- One question alone has no arrows and no number. If one answer can be picked, a click sends it at once, as today; otherwise you press **Send answers**.
- The same on the phone, and for the questions of Codex and the other agents. **Approve and Deny stay as they are.**

**Pull request 2: the folded card in the chat.** After the answer, a small card stays at the place where the agent asked, with the question and your choice. Opened, it shows the other choices too. A secret never shows there: the card only says "Answered". Approve and Deny leave no card.

**With Delegation:** a question from a Thread waits at that Thread's own Composer, its card names the Thread, and "2 need you" in the Lead leads there.

**To check when building:** how each harness says which choice it recommends; the answer that goes back must keep the choice's exact words. Several questions at once must still fit on a small phone with the keyboard open.

### Step 1: the Lead (medium, 3 pull requests)

- **New Lead** in a project, one for each project, with any harness that can ask others: Claude Code, Codex, Pi, and added agents that take a job text. dsh can't ask others yet, so it can't lead.
- The job text, added the harness's official way, and its place in Settings: read, change, reset.
- Starting a Thread returns at once, so the Lead stays free to talk. When several Threads finish close together, the Lead is woken once for all of them. That also saves usage.
- The switch "Lead may change project files", Off at first.
- At most three Threads at once.

**Useful alone:** you have a main chat that gives work to others. Its Threads show folded under it in the chat list, as helper chats do today. They still share the project's folder, so the job text says to give them separate files.

### Step 2: the test, before the big parts (small, 1 pull request with the report)

The same small project, the same job text and the same wishes, with **Claude Code, Codex and Pi** as the Lead, all unmodified; Pi also with a local model. It needs the owner's Sink, because the sign-ins and the local models are there. We look at:

- Does it hand the work on, or do it itself? Claude's docs say that a lead [sometimes starts doing the work itself](https://code.claude.com/docs/en/agent-teams).
- Can a Thread do the work from the task alone?
- Does it ask the person the right things, and keep quiet about the rest?
- How firmly can changing files be blocked, and can the switch change without a restart?
- What does it cost, compared with one normal chat doing the same work?

**Then the owner decides:** go on, change the job text first, or stop. If none of them leads well, we have built 3 pull requests for the Lead and not 13, and the question cards are useful anyway.

### Step 3: a folder of its own for each Thread (medium, 2 pull requests)

- Sink makes the worktree when the Thread starts, through the Workspace (the rule of 2026-12-31), and the Thread works there.
- When it is done, its changes wait until the person presses **Merge**. That button exists, with its rules for conflicts.
- **Without Git** there is no worktree. Then only one Thread at a time may work, in the project's folder, and Sink says why.
- A worktree has only what is committed. When the project has changes that aren't, Sink says so before the first Thread starts.

### Step 4: the notes and starting fresh (medium, 2 pull requests)

- One page for each project: the goal, what was decided, what is open, what comes next, with a size limit that Sink holds. Beside it a diary that is never loaded whole.
- The Lead writes it with a tool of Sink's, so it works also while it may not change project files.
- The person opens it with a button in the Lead's chat and can change it. If both change it at the same time, the Lead must read it again first; the person's words are never written over.
- **Start fresh** makes a new chat for the Lead from the notes, with the same Threads. The old chat stays. That is also the moment to pick another harness.

### Step 5: the Threads Panel (big, 3 pull requests: two for the computer, one for the phone)

- **Needs you**, **Working** and **Done**, each with a number, and a search. A click opens the Thread in the same place, with a back arrow.
- The button "2 need you" in the Lead's chat. On the phone the list is a full screen.
- The list is saved, so it survives a restart of Sink; a Thread that was cut off says so.
- It is a Panel like every other, without special cases, and takes each state from the same source as Agent Activity.

### Step 6: how much it may do alone, and the last touches (medium, 2 pull requests)

- For each kind of action: the Lead does it, asks first, or leaves it to the person.
- A waiting line when the limit of Threads is reached, a stop after about 10 messages back and forth without the person, and a question near a plan's limit.
- The line with the Thread's pull request and its checks.

**For 0.4.0:** the question cards and steps 1 to 5. Step 6 can come right after, because the limits that matter for safety are in step 1 or exist today.

## Where it must fit together

Found while writing this plan. Each would be a fault if it were only noticed while building:

- **"A Thread never gets more permission than the Lead" and "the Lead may not change files" clash.** Taken word for word, no Thread could change a file either. So the switch is not a permission mode: it counts for the Lead only, and a Thread's permissions come from the Lead's permission mode as today.
- **Stop.** Today, Stop on a chat also stops its helpers. For a Lead that would end hours of work when you only want to interrupt an answer. Proposed: Stop on the Lead stops the Lead, and the Threads list gets **Stop all**.
- **Deleting a Lead** keeps its Threads as normal chats, as with helpers today, and asks about the notes. Deleting a Thread never deletes its worktree with unmerged work without asking.
- **Fork and Edit.** A fork of the Lead is a normal chat, because there is one Lead for one project. An edited Lead message keeps the Lead and its Threads.
- **Agents asking agents stays** for normal chats, exactly as it is. A Thread can't start Threads.
- **Approvals** are always the person's to answer, never the Lead's. That is the rule today.
- **Sink's own sentences** for agents (what the tools do; "you are a helper") stay as they are today. Apart from them a Thread gets only its task.

## What it costs to use

- **More than one chat, always.** Each Thread reads the project for itself, and the Lead reads each result. Anthropic says of its own agent teams that they "use significantly more tokens than a single session" and that the cost grows with the number of teammates ([docs](https://code.claude.com/docs/en/agent-teams), read 2027-01-01). Step 2 gives us a number for Sink; until then there is none.
- **Worth it** for a few separate pieces of work. For one small thing, a normal chat is cheaper and faster, and the job text should tell the Lead to say so.
- **What keeps it low:** three Threads at once, short results, one wake for several answers, a fresh start instead of an endless chat, and a cheaper or local model for Threads.
- **With local models** it costs time and not usage. On an own server one Thread at a time is the start. When the Lead and the Threads use different models on one machine, the machine may have to load them in turn, which is slow; the same model for both is the better start. Everything works without a cloud account.

## Risks

- **The Lead does the work itself, or hands it on badly.** The biggest one, above all with small local models. That is why the test comes second.
- **The file switch can't be fully firm,** because agents can also change files through their shell. Sink blocks what the harness lets it block, and when files changed anyway, it says so in the chat. The screen must not promise more than that.
- **Merging.** Two Threads can change the same lines. The Merge button handles conflicts, but the person has to understand them. Separate pieces of work help more than any button.
- **A new worktree lacks what Git doesn't keep,** such as installed packages and local settings files. A Thread may have to install them again, which takes time and disk. Sink doesn't copy settings files by itself, because keys can be in them.
- **The plans' rules** don't say clearly where "ordinary, individual usage" ends (see the ideas page). Threads run in the unmodified harness with the person's own login, and Sink never goes around a limit. The rules are read again before the release.
- **Many parts of Sink are touched:** chats, the chat list, layout, phone, Git. So small steps behind a switch, and a review by a model of another company after steps 1, 3 and 5.

## Decided and still to discuss

**Decided** (owner, 2027-01-02):

- **The notes live in Sink's own data,** not in the project's folder. Then nothing lands in Git by mistake, and the copies in the worktrees can't say different things. The price: a program outside Sink doesn't see them, so the page gets **Copy**.
- **Only the person presses Merge.**
- **The question cards,** as described above.

**To discuss, before step 5: the two message boxes.** Recommended: each box says who gets the message, in words ("Message the Lead", "Message Level design"), and the one you are writing in has a clear edge. Small.

## What changes in the spec

The owner said yes to this plan, so each step changes its pages in the same pull request: `SINK-WEB.md`, section 3 (the job text); `HARNESSES.md`, "Agents" (an agent coordinates, not Sink) and "Agents asking agents"; `TERMS.md` (Lead, Thread, Delegation); `FEATURES.md`, `CHAT.md`, `PROJECTS-SESSIONS.md`, `GIT.md` and `DESIGN.md` for what is seen; and a help page.

## Checked before writing (2027-01-01)

Nothing newer than in the ideas page: Claude Code 2.1.358 and Agent SDK 0.3.358, Codex 0.180.0, Pi 1.12.0 with pi-subagents 0.27.0, ACP SDK 2.16.1, dsh 0.4.0-rc.2 are still the newest on npm (dsh also has an early 0.4.1-alpha.2, not looked at). So the findings there still count. What Sink has was read in its spec and code. Not tried: blocking files in each harness, and how well each one leads; both are step 2.
