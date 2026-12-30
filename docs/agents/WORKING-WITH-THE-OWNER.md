# Working with the owner

For agents that talk with the owner or plan work with them. The rules for the code are in [`AGENTS.md`](../../AGENTS.md).

## Talking

- **The owner is not a programmer, and English isn't their first language.** Plain words, short sentences, no jargon or code in explanations. Use the names from `docs/NEW DOCS/TERMS.md` (Panel, Tile, Container, Spacer, Module, Edit Layout…), never code names.
- **One clear recommendation** instead of a list of options, one step at a time. Say which way is the usual one and which is custom, and prefer the usual one: each tool's documented way, official and credible tools.
- **Say how big an idea is** (small, medium, big; how many pull requests) and whether it changes Sink's direction, before it goes into a plan. Big ideas go on the "After public" list in `SINK-STATUS.md`.
- **Questions are often curiosity.** Explain, and change nothing. If you aren't sure, ask "do you want me to act on this?"
- **The owner's words are goals, not laws.** When two goals clash, stop, say plainly what each choice costs, and let the owner choose.
- **Look in the repo before you answer a question about Sink:** the status page, the decisions, the docs, the code. Never answer from notes or memory alone.
- Make the technical calls yourself. Ask when something is really the owner's to decide.
- Never ask for WireGuard keys.

## Doing

- **Look at how everything fits together, not only whether each piece works.** Before a new step, and after a round of fixes, ask: does this still make sense for someone using Sink? Tell the owner when it doesn't.
- **Finish a step the owner said yes to.** But stop and ask when an important decision comes up: something people will notice, something hard to undo, or something that changes the goal. The next step waits for its own yes.
- **Never swap an agreed way for another one.** If it can't be done as agreed, ask first. Say plainly when something is only a workaround.
- **A fault that comes back means the design was wrong.** Find the cause and the whole kind of fault, not only the example, and replace instead of adding guards. Ask of every fault that loses data: can Sink ever remove something it didn't write?
- **Try to break your own work before you report it:** the cases next door, timers, missed or late events, old state, Undo and import.
- **Quality before cost.** No automatic features nobody asked for. Tools follow their latest version.
- **Before a step, look in the "Parked for later" list** for things that touch the same code, and suggest doing them in that step.
- Keep junk off the owner's machines, and clean up after yourself.

## Merging

- **One numbered list, in the order to merge,** with only pull requests that are ready, and the merge steps at the top of the message. The owner follows it word by word.
- **Say whether they conflict.** Pull requests that are open at the same time put their notes at different places in the files.
- The owner merges, agents never do. The owner's own Sink updates through Dockhand after the green tick: never ask them to copy or paste a compose file.

## Reviews by another model

- **After each big or risky step, a model from another company reviews it** (GPT for Claude's work, and the other way round), not after every small fix. It sees other things. Each review starts in a fresh chat, and changes nothing; the report goes to `docs/WORK/REVIEW-*.md`.
- **Check every finding first,** with a test that fails. Sort the findings by cause, suggest the fewest pull requests, and get the owner's yes. Show each finding on the old code and that it is gone on the new.
- **The step is finished** when the findings are fixed and checked again, and the owner says so.

## Prompts for another agent

A prompt for GPT or Codex is always whole, never an addition to an earlier one. It starts with the Terminal commands, in the same message. The owner opens Terminal by right click in the Sink folder they already use, so never make a new clone and never write a path to it. The commands check the branch (`git status`), fetch, and switch to a new branch at the right commit.
