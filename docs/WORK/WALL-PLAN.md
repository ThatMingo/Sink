# Batch D: a wall between Sink and the agents (plan)

Written 2026-12-08. **Plan only: no code changed.** Nothing here is built until the owner says OK.
Fixes audit findings **1** (agents can read all of Sink's secrets) and **8** (installed packages run with full access). The audit is `docs/WORK/AUDIT-2026-12-07.md` on branch `claude/project-thread-igi5uk`.

## In plain words (for the owner)

**Today:** Sink and every agent run as the same user inside the box. So any agent can open Sink's drawer: your Sink password, the LiteLLM key, the key that makes logins, the list of signed-in browsers, the model server keys and your GitHub login file.

**After batch D:** two users live in the box.

- **sink** runs Sink. Only it can open Sink's own folder (`/data/sink`) and see Sink's secrets.
- **agent** runs everything an agent touches: Claude Code, Codex, Pi, dsh, ACP agents, the Terminal, Run, Test, Git, and harness installs and updates.

All agents share the **agent** user, so nothing changes between harnesses: Codex can still set up an MCP server for Claude Code, any agent can install or update any harness or tool, and your projects stay shared. The wall is only between Sink and the agents, as you asked.

**Harness programs stay stock.** Claude Code, Codex and Pi are never changed or patched. D only changes which user starts them and which folders that user can reach. Their real sign-ins keep working.

**What you will notice:** almost nothing. The Terminal prompt says `agent` instead of `node`. Every browser stays signed in. After the update, `cat /data/sink/session-secret` in Sink's Terminal says "Permission denied", and so does any attempt to read Sink's environment.

**I tried the core trick on a test machine first** (the same kind of Linux the image uses): a program running as a separate "agent" user could not read the secret file and could not read Sink's environment, could not switch itself to Sink's user, and both sides could still edit each other's files in the projects folder. Sink could still stop the agent's program.

**Your subscription logins (2× Claude Code, 1× Codex):** see "Protecting the harness sign-ins" below. Short version: after D no agent can reach them through Sink, but any agent can still read them in the shared agent home. Neither Claude Code nor Codex has an option that hides a login from other programs of the same user inside a container. The only real protection would be a separate user per harness, which breaks your rule that agents set up each other's harnesses. My recommendation: accept that for now, and keep the logins out of project folders (Sink already hides them in the Files Panel).

**Steps:** 5 small pull requests, each one leaves Sink fully working. The first three change nothing you can see; the fourth puts up the wall; the fifth trims the box's powers. Details below.

**One thing for you to decide** (everything else I can decide myself): whether to do the optional step 6 (see "Protecting the harness sign-ins"). I recommend **not now**.

## What stays the same (owner rules this plan keeps)

- Harness programs stock, never patched. Real subscription logins keep working.
- Any agent can set up any harness, MCP server, Pi extension or tool. One shared agent user, one shared home (`/data/home`), one shared harness folder (`/data/harnesses`), one shared tools folder (`/data/tools`).
- Tools update to the latest version (no pinning). Updates only when you press **Update**, as now.
- No new packages. `setpriv` (the tool that starts a program as another user) is part of Debian's `util-linux`, which every Debian image already has, on Intel and ARM alike.
- ARM: nothing here depends on the processor. The image keeps building for arm64 as now.
- Your Mac test setup (`npm run …` and the fake Sink) keeps working unchanged: without the new setting, Sink starts agents as itself, exactly as today.
- No overlap with Codex's open phone PR 50: it changes only screen and phone files; D changes the server, the image and the docs. Only `SINK-STATUS.md` and `DECISIONS.md` may need a simple merge.

## How it works (for builders)

### The two users

| User | id | Runs | Can open |
|---|---|---|---|
| `agent` | 1000 (today's `node`, renamed) | every program in `server/src/agents/launch.ts` | `/projects`, `/data/home`, `/data/harnesses`, `/data/tools`, `/data/.npm-cache`, `/data/harness-config` (new) |
| `sink` | 1001 (new) | Sink itself (`node server/dist/index.js`) | `/data/sink` (mode 700, owner `sink`) and, through the shared group, all agent folders |

- `agent` keeps id 1000, so every file agents own today (projects, home, harnesses, tools) needs no change. Only `/data/sink` changes owner.
- `sink`'s main group is `agent`. Sink runs with `umask 002` and passes it on to every agent program, so files either side creates are writable by the other (projects, harness configs). Sink's own folder is mode 700, so the group can't get in there.
- Sink's temporary files go into `/data/sink/tmp` (`TMPDIR`), not `/tmp`, which agents can read.

### How Sink starts a program as `agent`

The entry script runs as root only long enough to fix folder owners, then starts Sink as `sink` with `setpriv`, keeping exactly four powers for Sink: change user (`SETUID`, `SETGID`, to start agents), stop processes of another user (`KILL`, for Stop, closing a Terminal, Run/Test stop), and open files whatever their mode (`DAC_OVERRIDE`, decided in step 4, see the table below). The launcher then puts `setpriv --reuid=agent --regid=agent --init-groups --inh-caps=-all --ambient-caps=-all --` in front of every agent program. The agent program ends up with no powers at all and can't switch back to `sink`. Docker's `no-new-privileges` (already on in the playground) stops agents from gaining powers through programs like `sudo`.

Tested 2026-12-08 on Ubuntu 24.04 (util-linux 2.39; Debian 12 has 2.38, same options) with `no-new-privileges` on: Sink as `sinkt` with the three powers; the started program as `agentt` had zero powers; `cat` of a 700 secret folder and reading Sink's `/proc/<pid>/environ` were both refused; `setpriv --reuid=<sink>` from the agent failed; Sink stopped the agent with SIGTERM; files written by both into a shared projects folder came out `rw-rw-r--` with group `agentt`.

When `SINK_AGENT_USER` is not set (Mac, fake Sink, unit tests), the launcher starts programs as today.

### Known issue: the Claude Agent SDK loaded from the agents' folder

`server/src/connectors/claude/sdk-loader.ts` first loads the SDK library from `/data/harnesses/node_modules/@anthropic-ai/claude-agent-sdk` into **Sink's own process**, and only falls back to Sink's own copy. After the wall that folder belongs to the agents, so any agent could put code there that then runs inside Sink, as `sink`, with Sink's secrets. The wall would be worthless.

**Fix (step 1):** Sink loads the SDK only from its own read-only copy in `/app/node_modules` (already a dependency: `server/package.json`, pinned by `package-lock.json`, today 0.3.334). Claude Code itself, the `claude` program, stays in `/data/harnesses`, stays stock, updates with **Update** as now, and runs as `agent`. **Install** and **Update** stop putting the SDK into the harness folder; **Delete** still removes an old copy. Settings → Harnesses shows the SDK version Sink uses. Trade-off: the SDK library updates with Sink's own updates (every merge builds a new image), not with the **Update** button. A somewhat older SDK usually works with a newer `claude` program, but that is not promised, so the step's test runs a real turn with the newest `claude` program against Sink's SDK, and Settings shows both versions side by side so a mismatch is easy to spot.

Considered and not chosen: running the SDK in a separate small program as `agent` (more moving parts for no gain, since the SDK only starts `claude` anyway).

### Things that break when agents become another user, and the fix for each

| What | Why it breaks | Fix | Step |
|---|---|---|---|
| Codex's, Pi's and dsh's config folders (`/data/sink/harness-home/…`: Codex `config.toml` and its login `auth.json`, Pi `models.json` and sessions, dsh overlay) | They sit inside Sink's folder | Move to `/data/harness-config/` (agent side); one-time move at start, a link left at the old place so an older image still finds them. Only `agents/paths.ts` and the start-up move change. Bonus: other agents can now set these harnesses up too (your rule). | 2 |
| Images and files attached in the Chat, for Codex (`localImage` path) and ACP agents (file link) | They point into `/data/sink/attachments` | Copy the attachment into a hand-off folder on the agent side just before the turn; removed with the session. Claude Code and Pi already get the bytes from Sink, no change. | 2 |
| Temporary folders Sink makes for agent programs (Codex's model check) | Made in `/tmp` by Sink, private | Made on the agent side | 2 |
| Sizes in Settings → Storage (`du`) and listening ports in Running Processes (`lsof`) for agent folders and processes | Sink can't look inside folders an agent made private, or at another user's open files | Run these two read-only tools as `agent` for agent folders and processes, as `sink` for Sink's own folder | 3 |
| Sink reading harness files (Claude Code and Codex session files, Pi sessions) | A harness may create them private (`600`) or in a private folder | Checked in step 3: Claude Code keeps its session files private. Step 4 then found that Sink must also save project files agents own (`644` in `755` folders, from before the wall), so Sink gets one more power, access to files whatever their mode (`DAC_OVERRIDE`), instead of read-only access. Deleting a Claude Code session runs as the agent user. | 3, 4 |
| An agent replacing a harness file with a link to Sink's folder, hoping Sink reads it out | Sink (as `sink`) could follow such a link | One helper for reading and writing agent-side files that refuses anything that ends up inside `/data/sink` or `/app` (the Files Panel already does this for its private places) | 3 |

### What D does not change (and why that is fine)

- **Agents can still talk to Sink's address** (`127.0.0.1:3001`). They need a login for that, and since batch B a login only works while it is on Sink's list (`/data/sink/logins.json`), which agents can no longer read. Audit finding 2's second layer stays on the "Parked" list.
- **Git pushes with your GitHub login:** Git already runs as an agent program and never gets the token (Sink hands it a short-lived local address instead). Small leftover: during a push another agent could use that address to reach the same repository. Fine for now; noted.
- **An agent can still change a harness program** (`/data/harnesses`), because agents must be able to install and update harnesses (your rule). After D such a change only reaches other agents, never Sink. Sink's own program (`/app`) is already read-only since batch A.
- **The LiteLLM key still reaches the harnesses**, by design. Use a LiteLLM "virtual key" that can only call models, not the master key (audit finding 7; a setting in LiteLLM, no code).
- **Sink holds the power to change user.** If Sink itself were ever taken over, that power would let it become root inside the box. Sink already holds every secret, so this adds little; step 5 limits what root inside the box could do.

### Finding 8 (packages that run with full access)

After step 4, **Install**, **Update** and their install scripts run as `agent`. A bad package can then reach only what agents can reach anyway, never Sink's secrets. (The audit said "install as sink"; that would be wrong after the wall, because the harness folder must stay the agents'.) Showing the publisher and version before an update, and skipping install scripts, are separate small changes and not part of D.

## Protecting the harness sign-ins (2× Claude Code, 1× Codex)

What the harnesses offer (checked 2026-12-08 in their docs):

- **Claude Code** on Linux keeps its login in `.credentials.json` (mode 600) inside its settings folder. Two accounts = two settings folders (`CLAUDE_CONFIG_DIR`), already the plan in "Harness accounts". It can also take a one-year token from `claude setup-token` in `CLAUDE_CODE_OAUTH_TOKEN` instead of a file. ([Claude Code authentication](https://code.claude.com/docs/en/authentication))
- **Codex** keeps its login in `auth.json` in its folder, or in the computer's password store (`cli_auth_credentials_store = "keyring"`), or only in memory (`"ephemeral"`). ([Codex authentication](https://developers.openai.com/codex/auth))

What that means inside Sink's box:

- After D, **no agent can reach the sign-ins through Sink**, and Sink never copies them anywhere.
- **Any agent can read them**, because they belong to the shared `agent` user. Mode 600 only stops other users. A token given only to Claude Code's process is readable by every other agent program too (same user). Codex's password store needs a desktop password service that a server box doesn't have; "only in memory" means signing in again after every restart.
- Real protection would need **one user per harness**. Then Codex could no longer write Claude Code's MCP settings, which breaks your rule. So I don't recommend it.

**Optional step 6 (your call; I recommend not now):** keep each Claude Code login as a `setup-token` token in Sink's own folder and hand it only to Claude Code when it starts. This stops the most likely accident (an agent zipping or committing the home folder with the login file in it), not a determined agent. It also means no automatic renewal: you'd make a new token once a year per account. Best decided together with the "Harness accounts" feature, when the logins get connected.

## Steps (one small pull request each, in this order)

Each step keeps everything working, updates `SINK-STATUS.md` (and `DECISIONS.md` where a choice is made), and is tested before handing over. Each branch starts from `master` after the previous one is merged, or stacks on it if you prefer to merge several at once.

1. **Claude Code's SDK only from Sink's own copy** (`connectors/claude/sdk-loader.ts`, `claude/connector.ts`, `storage.ts`, the Settings line). Tests: unit test that a planted SDK in the harness folder is never loaded; a real Claude Code turn and Stop with the newest `claude` program against a fake model server; `context-meter-browser`, `subagent-fold-browser`.
2. **Agent-side folders and hand-offs, still one user** (`agents/paths.ts`, the start-up move with a link back, attachment hand-off for Codex and ACP, agent-side temp folders, Sink's `TMPDIR`). Nothing visible changes. Tests: unit tests for the move (fresh, already moved, old image's layout, interrupted move), Codex and ACP image attachments on the fake Sink, real Codex and Pi turns against fake model servers.
3. **Sink reads agent files safely** (one helper for agent-side reads and writes that refuses links into Sink's folder or `/app`; `du` and `lsof` as the agent for agent things). First: a check of which files and folders each real harness (Claude Code, Codex, Pi, dsh) creates private, written into `DECISIONS.md` with the decision on read-only access. Tests: unit tests with planted links; Settings → Storage and Running Processes on the fake Sink.
4. **The wall** (`Dockerfile`, the entry script, `agents/launch.ts`, `agents/env.ts`: `node` renamed `agent`, new `sink` user, `/data/sink` to `sink` with mode 700, `umask 002`, Sink started with exactly its three powers, every agent program started as `agent` with none; `SINK_AGENT_USER` set in the image only). Tests: unit tests for the launcher (with and without `SINK_AGENT_USER`; the fence test still passes); a new wall check in the **Docker image** check on GitHub, which starts the real image and, from a Terminal-like agent start, must see "Permission denied" for `cat /data/sink/session-secret`, for Sink's environment and for `setpriv` back to `sink`, while an agent can still write in `/projects`, `/data/harnesses` and `/data/home` and Sink can still edit a file an agent made; an upgrade test on a copy of an old volume (everything still there, every browser still signed in) and a rollback test (the previous image starts on the new volume). On the image: a Claude Code, Codex and Pi turn against fake model servers, Terminal, Run, Test, Git commit and push through the GitHub stand-in, Install / Update / Delete of a harness, Settings → Storage.
5. **Trim the box's powers** (`compose.playground.yaml`: drop every power, add back only what the entry script needs to fix owners and what Sink needs; Sink's ceiling limited to its three or four powers). Docs: `docs/DEPLOY.md`, `SINK-WEB.md` §5 (the wall), `DECISIONS.md`. Tests: the playground stack starts with the stand-in firewall; the wall check from step 4 again; the **Docker image** check on GitHub (Intel and ARM builds).
6. *(Optional, owner's call, recommended not now)* Claude Code logins as tokens kept by Sink. See above.

**After step 5, on the VPS, once:** redeploy the stack as usual (no new settings needed). Then in Sink's Terminal: `cat /data/sink/session-secret` and `tr '\0' '\n' < /proc/1/environ` must both be refused.

## What I could not check for this plan

- The real harnesses' file modes (step 3 measures them).
- Docker itself (this machine has no Docker); the core trick was tested on plain Linux with the same settings Docker uses. Step 4's GitHub check runs the real image.
- Dockhand and the VPS.
