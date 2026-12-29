# M2 plan: Sink uses the workspace service for everything

**Status: done.** All six steps are merged; the owner closed M2 on 2026-12-18 (`HANDOVER.md`, section 1). Kept as the record of the plan, because the code points at its steps. One thing came later than planned: a Terminal that survives a restart of Sink (M2b's proof) needs the Workspace box and was built in M4 part 2.

Written 2026-12-16 by Claude, from `SINK-ARCHITECTURE.md` section 9c (M2) and the real code on `master` after PR 193 (M1). Each step is its own pull request, tested, base `master`, merged in order. No step leaves Sink half-working: until the Workspace box exists (M4), the service runs next to Sink in the same container (and on a Mac, as your own user), started by Sink.

## What "uses the service" means in the code (survey of `server/src` on master)

- **Starting programs:** 19 files call the one door (`agents/launch.ts`) or Sink's tools (`sink-tools.ts`): every harness connector (Claude Code through the SDK's `spawnClaudeCodeProcess`, Codex, Pi, dsh, ACP), installs, the Terminal (Python helper), Run/Test, Git, folder sizes, ports, memory.
- **Agents' files:** about 45 files use Node's file functions. Most of the agent-side ones are the file explorer (38 uses), Git Panel (39), change tracker (16), Pi installs (24), the harness chat readers (Claude 13, Pi 10, Codex mapper 7), code editor (13), transfers/uploads/zips, storage sizes, harness settings files written into harness homes (`agents/config-files.ts`, `handoff.ts`, `pi-models-config.ts`, dsh overlay).
- **Watching files:** 4 places use `fs.watch` (file explorer, code editor, Git Panel). The service has no watch yet: **M2 adds one** (a live connection per watched folder).
- **Core's own files** (settings, keys, logins, chats list, backups: `store.ts`, `data-files.ts`, `logins.ts`, `backups.ts`, `phone-push.ts`…) stay in Core and don't change.

## The steps

**M2a. The connection.** Core-side client for the service (`server/src/workspace/`): plain requests with time limits, the live connections with reconnect "from byte N" (0.5 s, 1 s, 2 s… up to 10 s), the version check, every answer's shape and size checked (section 5.7), and "Workspace not reachable" / "version mismatch" in plain words. Sink starts its own service when `SINK_WORKSPACE_URL` isn't set (today's container, a Mac, the fake Sink, tests), as the agents' user, with a fresh token. The service gets a file-watch live connection. Proof: client tests against a real service, including a fake service that sends too-big or wrongly shaped answers.

**M2b. Programs through the service.** `agents/launch.ts` keeps its functions, but they return a stand-in with the same shape as a Node child process (stdin, stdout, stderr, exit, kill), backed by the service's program connection. Run-to-end calls use `/v1/run`. `sink-tools.ts` (ps, du) and lsof go to the service. Every caller (harnesses, Terminal, Run/Test, Git, installs) stays as it is. Proof: full `npm test`, the real-harness checks used before (stand-in model servers), Terminal and Run browser tests, restart drill: restart Sink while a Terminal runs (it survives and comes back).

**M2c. Files through the service.** File explorer, code editor, uploads, downloads and zips, Git Panel's file reads, storage sizes, the change tracker, watchers. Sink's private-file rules stay in Sink and go to the service as data (zips) or are checked before asking. Proof: Files Panel, Code Editor, Git and transfer browser tests; a fake service that sends page code in file names and contents is shown as text.

**M2d. Harness chats and settings files through the service.** The chat readers (Claude Code's JSONL with Sink's own reader instead of the SDK's local-disk helpers, Pi, Codex), the harness settings files Sink writes (Pi's models file, Codex's config, dsh's overlay, sign-in folders), harness installs. Proof: chat history after restart for each harness, the real-harness checks.

**M2e. Preview and dsh through forwarding, and Sink's screens trust nothing.** Preview and dsh go through `/forward/<port>/`. Fixed here as planned: every Sink cookie name is filtered (spike S4's gap), no GET changes anything (section 3.8), and the parked "agent reply that names an HTML tag shows as real HTML" (page code in agent replies shown as text). Proof: preview, dsh and https-proxy browser tests; the S4 hostile-page checks; restart the service mid-turn (the turn stops cleanly, the chat continues).

**M2f. The fence.** New rule in `boundaries.test.ts`: Core code may not touch Workspace paths directly (no file functions or program starts on agent-side paths outside `server/src/workspace/`). Panel matrix and every browser test with the service in the middle.

## Not decided by me

Nothing needs the owner here: every step follows the plan the owner approved. If a step finds something that changes what the owner sees, it is asked then.
