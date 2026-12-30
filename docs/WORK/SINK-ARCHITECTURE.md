# Sink's architecture for going public: today, the recommended design, and the plan

**Status (2026-12-23): approved by the owner on 2026-12-16 (section 10), and mostly built.** M0 to M5 are built (2026-12-24); M6 has a plan, `M6-PLAN.md`, and is not started. The short list of what comes next is in `SINK-STATUS.md`, "What's next". This is the full plan with its reasons. It was written on 2026-12-16 and kept outside the repo until 2026-12-22. The code points at its section numbers, so don't renumber them.

**How to read it:**
- "Today" means Sink on 2026-12-16, before any of this was built. "You" is the owner.
- **The newer repo docs win.** Where the plan changed while it was built, the table below says so, and a "Now different" note stands at the place itself. For M3 read `M3-PLAN.md` and `DECISIONS.md` too, for M4 `M4-PLAN.md`.
- For **M5** (section 7.4) and **M6** (sections 7.3, 7.5, 7.6 and 9c) this file is the plan.

It replaced an earlier two-box plan, and it took over the paused step 13 of `SINK-STATUS.md` ("Installing for strangers").

## What changed since it was written

| Topic | This plan (2026-12-16) | Now | Where |
|---|---|---|---|
| Stand-in key (6.1, 6.1b rule 9, 7.3) | one workspace key for all agents, with a **Renew workspace key** button | one pass per harness program, gone when the program ends. No Renew button is needed: stopping the program is the renewal | `DECISIONS.md`, "The model gateway (M3a)" |
| Gateway rules (6.1b) | all ten | built: 2 to 7 and the size part of 8. Parked: **Agents may use** (1), requests at once and per minute (8), tokens per day (10) | `DECISIONS.md`; `SINK-STATUS.md`, "Parked for later" |
| Which models may be asked for (8c) | decided from spike data | only models the provider offers in Sink | `DECISIONS.md`, "The model gateway (M3a)" |
| Claude sign-in (6.3) | never passes Sink | the same, except when a Claude Code role uses a provider's model: then the sign-in's requests pass through the gateway to Anthropic, unchanged | `DECISIONS.md`, "The model gateway (M3a)" |
| Google and Pi (9b) | to fix | built: Google has its own format | `DECISIONS.md`, "Google's own format" |
| Stopping programs (5.1, 5.5) | process groups | Linux control groups, which need Docker 29 or newer (not 28) | `STOPPING-PROGRAMS.md` |
| Terminals and Run/Test when Core restarts (5.4) | keep running | built that way in M4 part 2 | `M4-PLAN.md` |
| Ports open to agents (4.2) | 443 and 22 through a tunnel, web pages without one | 80, 443 and 22, also through a tunnel | `DECISIONS.md`, "M4 part 3" |
| Moving an old Sink (7.5) | a guide in M6 | done on 2026-12-23; there is no other old Sink, so no guide is kept | `M4-PLAN.md` |
| Intel/AMD images (section 10) | a question for M4 | built on the owner's own Intel/AMD runner | `DECISIONS.md`; `docs/CI-RUNNER.md` |
| Image size (9c, M4) | one small Workspace image plus the package list | **settled (owner, 2026-12-24):** compilers and small tools stay, ffmpeg, ImageMagick and Swift's libraries left the image in M5 part 4; one image, not two | `M5-PLAN.md` |

Checked against the real code on `master` at commit `3165f28` (the newest), plus `SINK-STATUS.md`, `DECISIONS.md`, the `Dockerfile` and `compose.playground.yaml`. Every "today" claim below names the file it comes from. Facts from the web are linked at the end. Anything I could not check is marked **Unverified**.

---

## Changes since the spikes (2026-12-16)

All five spikes have now run, on a Linux test machine and on a Mac with real accounts. Nothing in them changes the design. Section 9b has the results. One problem was found that is not about the design at all: Pi can't keep using a Google model after the model has used a tool, because Pi doesn't send back a code that Google requires. That happens in today's Sink too. Section 9b explains it, and the fix is Pi talking to Google in Google's own language.

---

## Changes since review 2

GPT and Gemini both approved the design and the spikes, and you said yes to all four choices (2026-12-16). Section 8c folds in their smaller points: an allow list for the gateway's headers; Google's own API paths; cutting off running requests when the key is renewed; start order (the Workspace waits for a healthy Core); Restart Workspace through Docker's restart rule; a hostile-Preview test and `__Host-` cookies; no "Core is clean" promise; Git is no clean backup by itself; Squid as its own user without a disk cache; networks found by their road to the internet, not by name; and logging real model names before deciding the model rule.

---

## Changes since review 1

GPT and Gemini both read version 1. Both agreed with the direction. Every point they raised was checked against Docker's documentation, Squid's documentation and Sink's code before I changed anything. Section 8b answers each one.

1. **The network wall was wrong in version 1 (GPT F01, confirmed).** A normal Docker "internal" network still gives the box a road to the host machine itself. Docker's own page says so. The fix is Docker's `isolated` gateway mode (Docker Engine 28.0 and newer), which takes that road away. It is now in the design, and it gets proven by a test before anything is built (spike S1). Today's firewall box stays until that proof passes on Linux and on a Mac.
2. **Squid instead of Sink's own internet gateway (GPT F02 vs Gemini trap 2, settled).** My reason against Squid was wrong: Squid can reload its settings while running. Squid is mature and well tested; writing our own security wall is not the standard way. Squid runs **inside the Core box**, started and reloaded by Sink, so there is no third box and the Settings page still changes it live. That answers Gemini's worry too. Squid is a new system program, so it needs your OK.
3. **The model gateway now has rules, not only key-hiding (GPT F03).** It lists which providers, models and API paths agents may use. It covers how to cancel the stand-in key, limits on requests, no redirects, which headers are removed, and how it uses `keyMayGoTo`. It also says plainly that Sink can't cap money spent; the provider's own spending limit does that.
4. **The sudo risks are described honestly now (GPT F04, Gemini trap 3).** With sudo an agent can replace system programs, fake the workspace service and lie to Sink's screens, and leave hidden programs behind. The decision stays (sudo on), but the Workspace is now treated as "may be taken over at any time". Two changes follow from that. The Allow card for packages shows Debian's own page instead of anything the Workspace says. Agent replies are always shown as text, never as page code; this also fixes a bug on the Parked list.
5. **System packages are fully worked out (GPT F05).** Core writes the list into a read-only folder the Workspace can see. The Workspace installs from it at every start. (Review 2: it can read the list without Core, but downloading needs Core's Squid; see 8c.) The doc now covers removing a package, its status, packages already in the image, and what happens when sudo is off.
6. **Preview is checked (GPT F06).** Today's Preview is already apart from Sink in the browser (its own port, Sink's sign-in kept away, changes from it refused). The new design keeps all of that unchanged. Section 3.8 shows the code.
7. **Two kinds of recovery (GPT F07).** "Something broke" and "an agent was taken over" are now separate procedures. The second one throws away the home folder and signs out the logins.
8. **Risky guesses get tested first (GPT F08).** Five small throwaway experiments ("spikes") come before any real building, with real accounts on your Mac test Sink. If one fails, the plan changes before work is wasted.
9. **Simpler connection to the Workspace (Gemini trap 1).** Files, uploads, downloads, health and packages use plain web requests. Preview uses plain web forwarding. Only terminals and running programs use a reconnecting live connection, one per program.
10. **Box powers (Gemini trap 4).** Docker's normal set minus the risky ones, instead of a tiny list that would break unusual packages.
11. **Reading chat history in pieces (Gemini note).** The file read supports "from byte N on", so Sink reads only new lines of a long chat file.

---

## Page 1: the short version

**The problem.** Today Sink is one box (a "container": a sealed-off mini computer that Docker runs on your server). Inside it, Sink and the agents run as two different users. That keeps the agents away from Sink's password and keys. But nobody in the box is allowed to be the boss user ("root"), so nobody can install system programs with `apt install`. You can't use Sink as "my own PC in the browser". That was the cost of the design chosen in batch D.

**The recommended design: two boxes side by side.** GPT and Gemini both recommend this, and both approved the direction after review 1. So do the apps that solve the same problem (Coder, OpenHands, GitHub Codespaces, Docker Sandboxes).

1. **The Core box** holds Sink itself: the web page, your sign-in, your API keys and your chat list. It never runs agent code.
2. **The Workspace box** is "your PC". It holds the agents (Claude Code, Codex, Pi, dsh, ACP), the Terminal, Run, Test, Git, your projects and your tools. Everything runs as one normal user, `agent`, who has **passwordless sudo** (may act as the boss user without a password). So `sudo apt install ffmpeg` just works, as in GitHub Codespaces and OpenHands. Because of that, Sink treats the Workspace as a place that may be taken over at any time, and never trusts it.
3. A small program inside the Workspace, the **workspace service**, does what Core asks: start a program, open a Terminal, read or save a file, reach a dev server. Coder's "agent" and OpenHands' "agent server" are the same idea.
4. **Your API keys never enter the Workspace.** Agents get a stand-in key that only works at Sink. Core swaps in the real key on the way out, and only for the providers, models and kinds of requests you allowed.
5. **Subscription logins** (Claude and ChatGPT sign-in) stay as today: each harness signs in itself and keeps its login in the Workspace's home folder, shared by all agents so they can set up each other's tools (your rule). Any agent can read those logins; the docs say so.
6. **The network:** the Workspace sits on a Docker network with no road out, not even to the host machine. Its only door is Squid, a mature internet gateway program that runs inside the Core box. Squid lets the public internet through and blocks your home network, the server itself and cloud-internal addresses, unless you add an address in Settings. This replaces today's firewall box, but only after a test proves it on Linux and on a Mac.
7. **Installing programs:** `sudo apt install` works at once. What you want to keep after an update goes on a **System packages** list in Settings, installed again at every Workspace start. Agents can ask to add a package and you see an Allow card; agents can never add to the list themselves. Home-folder installs (npm, pip, cargo, Go, Rust, Java, Homebrew, mise) survive anyway. You can also build your own Workspace image on top of Sink's.
8. **Updates:** Core and the Workspace update separately. Chats, projects (including unsaved Git changes), logins and tools live on "volumes" (storage that outlives the box). Core already backs up its settings and keys before a new version starts (PR 188). If an agent is ever taken over, there is a separate clean-up procedure.

**What it costs.** It is a big change. Everywhere Sink starts a program or touches a project file today, it must ask the workspace service instead. That is about 30 files. On the good side, Sink already sends every program start through one place (`server/src/agents/launch.ts`). First come **5 small experiments** (spikes) that test the risky guesses with real accounts. Then **6 milestones**, each with a test that must pass before the next. Don't judge it by a number of pull requests.

**What you decide (section 10):** the design as a whole, sudo on by default, Squid as a new system program inside the Core box, and one shared Workspace. GPT and Gemini both said yes to the first, second and fourth. On the third, GPT wanted Squid and Gemini wanted Sink's own gateway; Squid inside Core meets both of their reasons.

---

## Words used in this document

- **Container ("box")**: a sealed-off mini computer that Docker runs on your server or Mac. It has its own files, users and programs. Several boxes can run side by side on one machine.
- **Image**: the recipe and starting files a box is made from. "Updating" means: download the new image, throw the old box away, make a new box from the new image.
- **Volume**: a storage folder that Docker keeps outside any box and plugs into a box. It survives when the box is thrown away. This is where everything you care about must live.
- **Root**: the boss user of a Linux computer, allowed to do anything inside it, such as installing system programs.
- **sudo**: a command that lets a normal user do one thing as root. "Passwordless sudo" means it doesn't ask for a password.
- **apt**: Debian's built-in installer for system programs (`apt install ffmpeg`).
- **Harness**: an agent program such as Claude Code, Codex, Pi, dsh or an ACP agent.
- **Gateway** (here also called a "proxy"): a middleman program. The agent sends its request to the middleman, and the middleman passes it on to the real address, adding something along the way (here: the real key).
- **Placeholder key**: a made-up key that only works at Sink's gateway. It is worthless anywhere else.
- **Workspace service**: the small Sink program that lives in the Workspace box and does what Core asks.
- **Protocol**: the agreed "language" two programs use when they talk to each other.
- **Port**: a numbered door on a computer that a program listens at. A dev server might listen at port 5173.
- **Internal network**: a Docker network with no road to the outside world. Boxes on it can talk to each other. A normal one still has a road to the host machine itself; in Docker's **isolated** mode it has none.
- **Squid**: a mature, widely used internet gateway program (since the 1990s). Here it is the Workspace's only door to the internet, and it checks every address.
- **Origin**: the address part (scheme, name and port) that a browser uses to keep websites apart. Pages from different origins can't act for each other.
- **Spike**: a small, throwaway experiment that answers one risky question before real building starts.
- **Standard / common / custom**: "standard" means the big, well-known apps do it this way. "Common" means several apps do it, but not all. "Custom" means Sink would be doing it its own way.

---

## 1. How Sink works today (checked in the code)

| Topic | Today | Where |
|---|---|---|
| Boxes | One Sink box, plus a small `firewall` box whose network the Sink box shares | `compose.playground.yaml` |
| Users | `sink` (id 1001) runs Sink and keeps 4 special powers (switch user, stop processes, read/write any file). `agent` (id 1000) runs every harness, the Terminal, Run, Test and Git, with no powers | `Dockerfile` entry script; `server/src/agents/launch.ts` |
| Root | Only the entry script, for a moment at start. Nobody can use apt afterwards | `Dockerfile`; `no-new-privileges` in compose |
| Starting programs | All through one door: `server/src/agents/launch.ts` (plus `sink-tools.ts` for `du` and `lsof`). A test enforces this (`server/test/boundaries.test.ts`, fence 4) | `agents/launch.ts` |
| Claude Code | The Agent SDK runs inside Sink and starts the `claude` program through Sink's door, using the SDK's `spawnClaudeCodeProcess` option | `connectors/claude/processes.ts:302`, `connectors/claude-spawn.ts` |
| Codex, Pi, ACP | Sink talks to each program through its input and output ("stdio") | `connectors/codex-rpc.ts`, `connectors/pi/`, `connectors/acp.ts` |
| Terminal | A small Python helper makes a terminal, started through the door | `server/src/terminal.ts` |
| Project files | Sink reads and writes them itself (Files Panel, Code Editor, uploads, Git panel, change tracking) with safe-path checks | `file-explorer.ts`, `code-editor.ts`, `git-panel.ts`, `change-tracker.ts`, `transfers.ts`, `uploads.ts`, `files-roots.ts` |
| Chat history | Sink reads the harnesses' own session files from the shared home folder (`/data/home/.claude`, `.pi`…) | `connectors/claude/session-files.ts`, `connectors/pi/session-files.ts`, `connectors/codex-mapper.ts` |
| Preview and dsh | Sink passes a dev server's page through at port 3090 by asking `localhost:<port>`; dsh's own page at 3089 | `preview-proxy.ts`, `dsh-proxy.ts` |
| Password | `SINK_PASS` in the compose settings, at least 16 characters; without it every sign-in is refused. Sink keeps a scrypt "hash" (a one-way scramble) only to notice when it changes | `config.ts:202`, `app.ts:111`, `logins.ts:56`, `auth.ts:159` |
| API keys | Plain text in `/data/sink/local-server-keys.json`, in a folder only `sink` can open (mode 700) | `store.ts:545`, `provider-keys.ts` |
| How keys reach harnesses | As environment settings for each program: `SINK_PROVIDER_KEY_<ID>` (Codex, Pi, dsh), `ANTHROPIC_API_KEY` (Claude Code), `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` (ACP). **So a running agent can read the key of the provider it uses** | `connectors/harness-providers.ts`, `connectors/claude/models.ts`, `connectors/acp.ts` |
| GitHub token | Stays in Sink (encrypted). Git gets a short-lived local web address in Sink instead of the token | `github-git.ts:19`, `github.ts:99` |
| Subscription logins | The harness's own sign-in; its files are in `/data/home`, which all agents can read (said in the docs) | `harness-sign-ins.ts`, `docs/NEW DOCS/HARNESSES.md` |
| Network | The firewall box blocks every private address except the `SINK_LOCAL_MODEL_SERVERS` list. `SINK_HOST_ADDRESSES` blocks the VPS's own public address. IPv4 only. Sink sees the same rules as agents | `compose.playground.yaml`, `server/src/firewall.ts` |
| Storage | Two volumes: `sink_projects` (`/projects`) and `sink_data` (`/data`: Sink's folder, home, harnesses, tools, npm cache) | compose |
| Tools | Big toolchains (Go, Rust, Java, Android, Godot, Swift) install into `/data/tools`, so they survive updates. About 0.5 GB of apt programs is baked into the image (since M5 part 4; about 1 GB before) | `Dockerfile` |
| Updates | New image, new box. Volumes stay. PR 188 (waiting) copies Sink's settings and keys to `/data/sink/backups/` before a new version starts | `server/src/backups.ts` on branch `-13d` |
| Images | arm64 only, built on your VPS | `.github/workflows/image.yml` |
| Codex's own sandbox | Can't start inside Docker; Sink's wall stands in for it | `DECISIONS.md` "Codex's sandbox inside Sink's container" |

---

## 2. The recommended design in one picture

```
 Your browser / phone
        │  (HTTPS through your reverse proxy, or 127.0.0.1 by default)
        ▼
┌──────────────────────────── Core box ────────────────────────────┐
│ Sink's web page and server · sign-in · Settings · chat list      │
│ API keys (only here) · model gateway · Squid (internet gateway)  │
│ GitHub token · Server Stats · backups                            │
│ Runs as a normal user. Never runs agent code. No Docker socket.  │
└───────────────┬───────────────────────────────┬──────────────────┘
                │ one private connection         │ to the internet and
                │ (isolated network, token)      │ your model servers
                ▼                                ▼
┌───────────────────────── Workspace box ──────────────────────────┐
│ workspace service · Claude Code · Codex · Pi · dsh · ACP agents   │
│ Terminal · Run · Test · Git · dev servers                        │
│ user `agent` with sudo · apt works · its own copy of the tools    │
│ No road out except through Core.                                 │
└──────────────────────────────────────────────────────────────────┘
Volumes: core-data → Core only. home, projects → Workspace only.
```

Core is on two networks: the internal one (to reach the Workspace) and a normal one (to reach the internet). The Workspace is only on the internal one.

---

## 3. Topic by topic: today, recommended, gap

### 3.1 Where agents run
- **Today:** in the same box as Sink, as another user.
- **Recommended:** in their own Workspace box. **Standard**: Coder, OpenHands, Codespaces and Docker Sandboxes all keep the app that holds secrets apart from the box where agent code runs. GPT, Gemini and the critique (point 8) agree.
- **Gap:** Core must stop starting programs and touching project files itself. It asks the workspace service instead (sections 5 and 9).

### 3.2 Root, sudo and installing programs
- **Today:** no root, no apt.
- **Recommended:** a normal user `agent` with passwordless sudo, **on** by default, with a switch in the compose settings to turn it off. **Standard**: OpenHands gives its sandbox user exactly this (`%sudo ALL=(ALL) NOPASSWD:ALL`). Microsoft's dev container guide shows the same line ("omit if you don't need to install software"). Plus a System packages list, so installs survive updates (section 7.4).
- **Gap:** a sudo rule in the Workspace image. `no-new-privileges` is off in the Workspace only (sudo can't work with it on). The System packages list and its Allow card need building.

### 3.3 Secrets
- **Today:** behind a user wall in the same box. The keys still reach agents as environment settings.
- **Recommended:** keys, password, session secret, GitHub token and push keys live only in Core's volume. Agents get placeholders. **Standard** (Anthropic's secure-deployment guide: "run a proxy outside the agent's environment that injects the key"; Docker Sandboxes; LiteLLM).
- **Gap:** the model gateway (section 6). The Core volume split.

### 3.4 Subscription logins
- **Today:** each harness signs in itself; the files live in the shared home folder.
- **Recommended:** the same, inside the Workspace's home volume. Sink never stands in the middle of a sign-in (Gemini's red flag: no man-in-the-middle on OAuth, the sign-in method these vendors use). **Standard** (T3 Code, Paseo, Codespaces). Logins are shared by all agents, which follows your rule that agents set up each other's tools.
- **Gap:** none, apart from moving it.

### 3.5 Providers
- **Today:** harnesses reach providers directly with the real key. Own servers are reached through the firewall list.
- **Recommended:** harnesses reach providers through Core's gateway. Own servers (Ollama, llama.cpp, oMLX, LiteLLM) are reached by Core, so the Workspace needs no road to your home network at all.
- **Gap:** the gateway. `SINK_LOCAL_MODEL_SERVERS` goes away.

### 3.6 Network
- **Today:** a firewall box with hand-written nftables rules (nftables is Linux's built-in rule list for network traffic). It needs a special network power (`NET_ADMIN`) and covers IPv4 only.
- **Recommended:** the Workspace sits only on an internal network in Docker's `isolated` mode. Its only road out is Squid in the Core box. **Standard pattern**: Anthropic's own guide ("block all egress except to your proxy"), Anthropic's cloud sessions, Docker Sandboxes. Section 4.2 has the full reasoning and the proof steps.
- **Gap:** Squid inside Core, the isolated network, and Settings → Network. The firewall box and `server/src/firewall.ts` are removed only after spike S1 and milestone M4 prove the new wall. Settings → Providers loses its "blocked by firewall" message, because Core can reach any provider.

### 3.7 Files
- **Today:** Sink reads and writes project and harness files itself, with safe-path checks.
- **Recommended:** only the workspace service touches Workspace files, with the agent's own rights. **Standard**: Coder's agent, the VS Code server and OpenHands' agent server all do file work inside the workspace. Critique point 8 asks for this.
- **Gap:** about 30 files change from "read the disk" to "ask the service". This is the biggest piece of work (milestone 2).

### 3.8 Preview and dsh
- **Today (checked in the code):** Preview (port 3090) and dsh's page (port 3089) each have **their own port**. To a browser that makes them a different "origin" from Sink's page. An origin is the address part (scheme, name and port) that the browser uses to keep sites apart. In practice:
  - **Cookies:** before a request goes on to the agent's dev server, Sink removes its own sign-in cookie (`withoutSinkCookie`, `server/src/auth-proxy.ts:24`). Sink's sign-in cookie can't be read by page scripts (`HttpOnly`, `auth.ts:272`). A dev server can't set or replace that cookie, because its answers are filtered (`auth-proxy.ts:137`).
  - **Changes:** Sink refuses any changing request whose `Origin` names another host and port (`isSameOriginUpgrade`, `server/src/app.ts:70`, used at `app.ts:218` and `:427`). So a Preview page at port 3090 can't save, delete or start anything in Sink at its own port.
  - **Frames:** only Sink's own page may show the Preview in a frame (`framePolicy`).
  - **The one thing ports don't separate:** the browser sends Sink's cookie to every port of the same name, and the cookie's `SameSite=Lax` setting doesn't stop that. That is why the Origin check matters. It covers every changing request, so a GET that changes something would slip past it. **To check in M2:** no Sink address changes anything on a GET. If one does, it moves to POST.
- **Recommended:** keep all of this exactly as it is. The only change is where Core's Preview gateway sends the request: to the workspace service's port forwarding (`/forward/<port>/…`, section 5.1) instead of `127.0.0.1:<port>`. The checks above sit in front of it and stay in Core. Codespaces also gives forwarded apps addresses of their own. The docs will say never to put Preview on the same address as Sink behind a reverse proxy (a front-door program such as Caddy or nginx, which adds HTTPS); that would merge the origins. Branch `-13e` (Preview behind HTTPS) keeps the separate ports.
- **Gap:** port forwarding in the service, including live connections ("WebSockets") for a dev server's auto-reload. Plus the GET check above.

### 3.9 Updates and recovery
- See section 7.

### 3.10 Images and machines
- **Today:** one arm64 image of about 1 GB plus the firewall image.
- **Recommended:** a small Core image (Node and Sink, no tools). A Workspace image with a basic tool set, and anything else via the System packages list. Both built for arm64 and amd64 (Intel/AMD), each on its own kind of machine. After the repository goes public, GitHub's free arm64 machines can do this (GitHub made them free for public repositories in 2025). **Standard**.
- **Gap:** a second image, two architectures, one version number shared by both images.

---

## 4. The disagreements, settled

### 4.1 sudo: on, off, or Homebrew/mise without root?

**What the reviewers said.** Round 0: Gemini said no sudo (Homebrew or mise in the home folder); GPT said sudo off by default. Review 1: both accept sudo **on** by default. GPT's condition is that the outside walls are proven and the risks are described honestly.

**What I checked.**
- OpenHands gives its sandbox user passwordless sudo (its `runtime_init.py`).
- Microsoft's dev container guide shows the passwordless sudo line as the normal way to let the user install software.
- Claude Code refuses `--dangerously-skip-permissions` ("bypass" mode) when it runs **as root**, on Linux and macOS, and Anthropic says to run as a non-root user. A normal user who **may use** sudo is not root, so Claude Code runs as `agent` and bypass mode works.
- Homebrew on Linux ARM64 is fully supported ("Tier 1") only on Ubuntu or Homebrew's own Docker image. Sink's image is Debian, so it would be Tier 2, and Homebrew can't replace apt for system libraries.

**Recommendation: passwordless sudo, on by default; `SINK_WORKSPACE_SUDO=off` turns it off.** **Standard** (OpenHands, dev containers, Codespaces).

**What sudo really allows (corrected after review 1).** Version 1 said a kernel bug was the only extra risk. That was wrong. With sudo, an agent (or a web page or repository that tricks an agent) can:
1. **Replace any system program or library** in the Workspace, for example a fake `git` or `apt` that does something extra.
2. **Stop or fake the workspace service.** A fake service can **lie to Sink's screens**: show a clean Git diff while the disk holds something else, or report a package as installed when it isn't.
3. **Interfere with every other agent and terminal**: read their memory, change their files, stop them. Agents can already do much of this to each other without sudo, because they share one user. sudo adds the system's own files and programs.
4. **Read the workspace token** (section 5.2). With sudo on, that token only stops other boxes from talking to the service; it is no secret from agents.
5. **Leave programs behind that survive an update**: in the home folder, the harness programs, `/data/tools` and the projects. This is possible without sudo too, but sudo widens it.
6. **Weaken the box's own safety switch**: sudo needs `no-new-privileges` turned off in the Workspace. That switch stops programs from gaining powers through special "setuid" files, which is exactly how sudo works.
7. **Try to break out of the box** through a bug in the Linux kernel. Root has more ways to try than a normal user.

**Why sudo stays on anyway.** Everything above happens **inside the Workspace**. The design treats the Workspace as a place that may be taken over at any time, and keeps everything of value out of it, behind walls the Workspace can't change:
- No keys, no Sink password, no Sink settings: they are in Core (sections 3.3 and 6).
- The network wall sits outside the box (the isolated network, plus Squid in Core). The box lacks `NET_ADMIN`, so even root can't change its own network (section 4.2).
- Core never trusts anything the Workspace says (section 5.7). Where a lie would matter, Sink gets the truth from elsewhere. The package Allow card shows Debian's own page, not the Workspace's text.
- A separate recovery procedure exists for a takeover (section 7.3).

What a taken-over Workspace **can** still damage: your projects (keep them in Git with a remote), the subscription logins (sign them out, section 7.3), and your provider spending, within the gateway's limits (section 6.2). Without sudo, an agent could already damage all three, because they belong to the same user. So sudo doesn't open a new door to the things that matter. It mostly opens doors inside a box you may have to rebuild anyway. Turning it off by default would bring back the exact problem you have today.

**Box powers (after Gemini's trap 4).** Docker's normal set of powers ("capabilities") for the Workspace, minus `MKNOD` (making device files) and `NET_RAW` (raw network packets, which allow faking other boxes' traffic). `NET_ADMIN`, `SYS_ADMIN` and `SYS_PTRACE` are never added. Docker's default safety filter ("seccomp") stays on. A tiny hand-picked list would break unusual packages (databases, login modules, headless browsers). **Standard** (Docker's own defaults).

**What sudo off does.** The Workspace keeps `no-new-privileges` and drops the root-only powers. The System packages list still installs at every start (section 7.4). "Install now" becomes "Saved, installs when the Workspace restarts", with a **Restart Workspace** button.

**Homebrew and mise:** not built into Sink, and not needed. They install into the home folder, which is a volume, so anything installed with them survives updates. The docs mention them. `/data/tools` stays: it only points each toolchain's own standard setting (`CARGO_HOME`, `GOPATH`, `JAVA_HOME`…) at a folder that survives updates.

### 4.2 The network: what may the Workspace reach?

**What review 1 found (GPT F01), and it is true.** Docker's own page says: "An address is normally assigned to the bridge device in an `internal` network. So, processes on the Docker host can access the network, and containers in the network can access host services listening on that bridge address (including services listening on 'any' host address, `0.0.0.0` or `::`)." So a plain internal network does **not** keep agents away from the host's SSH, Dockhand or databases. Version 1 was wrong.

**The fix: Docker's `isolated` mode.** The same page goes on: "No address is assigned to the bridge when the network is created with gateway mode `isolated`." It can only be used together with `internal`. Docker Engine 28.0 added it (release notes: "Bridge driver options `gateway_mode_ipv4` and `gateway_mode_ipv6` now accept mode `isolated`, when the network is also `internal`"). In compose:

```yaml
networks:
  workspace:
    internal: true
    driver_opts:
      com.docker.network.bridge.gateway_mode_ipv4: isolated
      com.docker.network.bridge.gateway_mode_ipv6: isolated
```

The Workspace is only on that network. It can reach the Core box and nothing else: no internet, no host, no home network.

**Unverified, and tested first (spike S1):** that this really blocks the host on Linux, and how Docker Desktop on a Mac behaves. Docker Desktop runs its own small Linux machine and has a special `host.docker.internal` path to the Mac. Sink will require Docker Engine 28 or newer and stop with a clear message on an older one. **Today's firewall box stays until S1 and M4 prove the new wall** on both Linux and Mac. If Docker Desktop leaks to the Mac, the plan keeps a firewall rule for that case and says so before anything is built.

**The way out: Squid inside the Core box (settled after review 1).**

GPT wanted Squid, Gemini wanted Sink's own gateway. What I checked:
- **Squid** is a mature internet gateway program used since the 1990s, in Debian for arm64 and amd64 (licence GPL-2.0 or later, run as its own program, so Sink's licence is unaffected). It can reload its settings while running (`squid -k reconfigure`, or the signal Sink sends its child program). My reason against it in version 1 was wrong.
- **Gemini's worry** was a third box and a Settings page that can't change things live. Both go away if Squid runs **inside the Core box** as a program that Sink starts, watches, restarts if it stops, and reloads when Settings → Network changes.
- **GPT's worry** was a home-made security wall: IPv4 hidden inside IPv6 (`::ffff:127.0.0.1`), names that point to private addresses, address lists, connection limits. Squid already handles these. Gemini listed the same traps for a home-made gateway.

**Recommendation: Squid, inside Core, managed by Sink.** It is a **standard program** in a **standard pattern**. It is a new system program, so it needs your OK (section 10).

What Squid does:
- **Listens only on the internal network address**, at the port the Workspace uses as `HTTP_PROXY`/`HTTPS_PROXY`.
- **Refuses private and special addresses**, checked against the address it actually connects to: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (carrier and Tailscale networks), `127.0.0.0/8`, `169.254.0.0/16` (includes cloud metadata), `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`, and in IPv6 `::1`, `::/128`, `::ffff:0:0/96` (IPv4 hidden in IPv6), `64:ff9b::/96`, `fc00::/7`, `fe80::/10`, `ff00::/8`. A name that gives one public and one private address is refused.
- **Allows** the addresses in Settings → Network (for example `192.168.1.20:8080`) and `SINK_HOST_ADDRESSES` blocks (the server's own public address).
- **Limits:** connections at once per client, time to connect, idle time and total time per connection. So a hostile agent can't tie up Core.
- **Encrypted connections** ("CONNECT" tunnels): allowed to port 443 and port 22 (git over SSH), plus any port listed in Settings → Network. Squid can't see inside encrypted traffic, and doesn't try.
- **Redirects:** a gateway like this never follows them. The program that asked gets the redirect and asks again, and that new request is checked again.

What the Workspace does:
- `HTTP_PROXY`, `HTTPS_PROXY` and their lower-case twins point at Squid.
- `NO_PROXY=core,localhost,127.0.0.1,::1`, so calls to Core's model gateway and to local dev servers don't go through Squid (Gemini's point).
- apt gets the gateway in its own settings file, and Node gets `NODE_USE_ENV_PROXY=1`.

**The server's own public address (GPT F02's last point).** Nothing inside a box can reliably learn the server's public address without asking an outside service, and Sink sends nothing to outside services. So `SINK_HOST_ADDRESSES` stays. The install docs make it a **required step for a VPS** (a server with its own public address). Settings → Network shows a plain warning while it is empty: "If this server has a public address, add it here so agents can't reach its other services." A home machine's own address is private and blocked anyway.

**Core's own ports.** Core is on both networks, so its sign-in page could be reachable from the Workspace. Core listens for the web page only on the outside network's address, and for Squid, the model gateway and the Git link only on the internal one. **Tested in S1.**

**What it costs, said plainly.**
- A program that ignores the gateway settings can't get out at all. It fails, and nothing leaks. Most programs follow them (curl, git over HTTPS, npm, pip, apt, Go, Rust, Python, and Node with the setting above).
- Git over SSH needs one line in `~/.ssh/config` (`ProxyCommand`, through Squid's port 22 tunnel). The docs show it.
- Some tools that open raw network connections won't work. Using them needs Settings → Network.

---

## 5. The workspace service

A small Node program in the Workspace box. It is built from the same repository and released with the same version number as Core. Core always calls it; it never calls Core. It uses only Node's own parts and `ws` (already one of Sink's packages). The Terminal keeps today's Python helper. No new packages.

### 5.1 What it does, and how Core talks to it (changed after Gemini's trap 1)

Version 1 sent everything through one live connection. Gemini pointed out that this means building our own traffic control, so a big upload can't choke a terminal. Core and the Workspace sit side by side on a fast private network, so there is no reason for one pipe. Now there are three plain kinds of connection, each one a standard way of talking over the web:

1. **Plain web requests (HTTP)** for everything that is "ask once, get an answer". Each can be tried by hand with `curl` (a command-line tool that makes web requests):
   - files: list, details, read, save (all at once, no half-written files), rename, delete, make a folder;
   - **reading from a byte position** (the standard HTTP `Range` header), so Sink reads only the new lines of a long chat file (Gemini's note);
   - uploads and downloads, sent as a stream (piece by piece, never whole in memory), and zip downloads;
   - folder sizes (`du`), open ports (`lsof`), health, version, free disk space;
   - the System packages list: status and the install log;
   - starting a program; the answer is its id.
2. **Plain web forwarding** for Preview and dsh: `/forward/<port>/…` passes the request, and live connections ("WebSocket upgrades") too, to `localhost:<port>` inside the Workspace. This is the same as code-server's `/proxy/<port>/` and Codespaces' forwarded ports.
3. **One live connection (WebSocket) per running program or terminal**, never shared. It carries input, output, window size and the end of the program. It reconnects without losing output (section 5.3).

Programs are started as `agent`, in their folder, with the settings Core gives. Stop means a polite stop, then a forced stop after a few seconds, for the whole group of processes the program started.

### 5.2 Authentication (proving who is calling)
- On first start Core makes a long random password, the **workspace token**, and keeps it in its own volume.
- Core writes it into the **read-only config volume**: Core can write there, and the Workspace can only read it (the normal Docker way to share settings one way). The same volume carries the System packages list (section 7.4). Inside the Workspace the token file is readable only by root. The start script reads it and hands it to the service.
- Every web request and every live connection carries the token. The service compares it safely against timing tricks (`constantTimeEqual`, which Sink already has in `auth.ts`).
- The service listens only on the isolated network. Nothing outside Docker can reach it, and no port is published.
- **What the token is, honestly (after Gemini's trap 3):** with sudo on, an agent can read it. So it stops other boxes or a wrong network setting from driving the service. It is **no secret from agents**.
- **A fake service:** with sudo, an agent can stop the real service and run a fake one. It can then lie to Sink's screens (section 4.1). Core can't prevent that and doesn't try. Instead, Core gives the Workspace nothing worth stealing, and checks everything that comes back (section 5.7).

### 5.3 Dropped connections ("reconnects")
- Programs don't depend on the live connection: if it drops, they keep running.
- Each piece of a program's output carries a running number. The service keeps the last 4 MB of output per program. After a drop, Core reconnects (waiting 0.5 s, 1 s, 2 s… up to 10 s between tries) and asks for "everything from number N on". Nothing is lost unless more than 4 MB came during the drop. In that case Core says plainly that part of the output is missing. **Standard**: Coder's "reconnecting terminal" works the same way.
- Plain web requests simply fail when the Workspace is away, and Sink shows "Workspace not reachable". Saves are never retried by themselves, so nothing is written twice.

### 5.4 Recovery when a box restarts
- **Core restarts** (for example an update): terminals and Run/Test programs keep running in the Workspace, and Core picks them up again after it comes back. Running **harness turns** are stopped when Core comes back, because the code that understands a harness's output lives in Core and lost its place. This is the same as today, where any Sink restart stops every turn. Each chat continues on the next message through the harness's own resume, as now. Picking up a harness mid-turn is left out on purpose: it would need a replay of the whole turn, which is complex and a source of bugs.
- **Workspace restarts:** every program in it stops. Core shows "Workspace restarting" and reconnects. Chats continue on the next message (same as today). Terminals start fresh, and the Run Panel shows the commands as stopped.
- **Workspace won't start:** Core shows a banner with the last thing the service said and what to check. Docker's restart rule (`restart: unless-stopped`) tries again by itself.

### 5.5 Managing processes

> **Now different:** Stop works with Linux control groups, not process groups (`STOPPING-PROGRAMS.md`).
- The service starts each program as a group leader, so Stop reaches everything it started.
- The Workspace box has `init: true` (a tiny helper that cleans up finished processes, as today) and today's memory and process limits, now for the Workspace alone.
- Core has its own small limits, so a runaway agent can't starve the web page.
- `lsof` and `du` run in the service, so `sink-tools.ts` moves there.

### 5.6 Version compatibility
- Both images carry one version number (for example `1.4.0`), and compose sets both from one setting, `SINK_VERSION`. The `latest` tag stays for people who want it; once Sink has real releases it means the newest release (`docs/history/2026-12.md`, "Going public", step 15).
- The first message on each connection carries the protocol version (a single whole number, raised only when an old partner can no longer understand a new message) and the build id.
- Core accepts a service with the same protocol number. Anything else gets no work, and Sink shows: "The Workspace is version X; this Sink needs Y. Update both images to the same version." It never "tries anyway".
- A self-built Workspace image (section 7.6) is built `FROM` Sink's Workspace image of the same version, so it carries a matching service.

### 5.7 Errors, and never trusting the Workspace (made stricter after review 1)
- Every request has a time limit and gets one of a short list of answers: done, not found, not allowed, too big, timed out, workspace down, version mismatch. The screen shows each in plain words, the way Sink already does for providers.
- Core treats everything from the Workspace as untrusted, possibly hostile data:
  - It never runs anything the Workspace sends, and never writes a Workspace path onto its own disk.
  - It never reads its settings or code from the Workspace.
  - It checks the shape and size of every answer, with limits on how much it reads.
  - It sends the Workspace nothing secret: only the stand-in key, the short-lived Git link and the workspace token.
- **On screen** (Gemini's trap 3): everything from the Workspace is shown as text. That covers file names, file contents, terminal output, Git diffs and agent replies. Sink's chat already cleans agent replies with DOMPurify, a well-known cleaner (`web/src/components/Markdown.tsx:364`), but it still lets harmless page code through. That is the parked bug "An agent's reply that names an HTML tag shows as real HTML" (SINK-STATUS Parked list). It gets fixed in M2: page code in agent replies is shown as text, as user messages already are since PR 121.
- **What Sink can't know** (said in the docs): a taken-over Workspace can show you a false Git diff or file. The real check is Git's remote (for example GitHub), which the Workspace doesn't control.
- Critique point 8 (shared storage): no volume is shared between Core and the Workspace, except the read-only config volume, which goes from Core to the Workspace only.

### 5.8 Sink on a Mac without Docker, and the test setup
- Core **always** talks to a workspace service, even when both run on one machine. The fake Sink and the unit tests start one next to Core. So there is **one** code path, not "remote" and "local" versions that drift apart.
- On a Mac without Docker, the service runs as your own user. There is no wall then, and the docs already say so (review A finding 6).

---

## 6. The model gateway

### 6.1 How it works

> **Now different:** each harness program gets its own pass, instead of one workspace key for all, and the addresses are `/gw/p/<provider>/<format>/…` (`DECISIONS.md`, "The model gateway (M3a)").
- Each provider in Settings → Providers gets a gateway address in Core: `http://core:<port>/gw/<provider-id>/…`. It is reachable only from the isolated network.
- Agents get that address and the **workspace key**. That is a random stand-in that Core makes, used for every provider and worthless anywhere else. Harnesses send it where they would send a real key.
- Core checks the workspace key (a constant-time comparison), builds the real address from **the provider's saved address** plus the requested path, swaps in the real key, sends the request and streams the answer back unchanged.
- It is a pass-through, not a translator. Each harness already talks the provider's own format.
- Providers without a key (an Ollama on your network) go through the gateway too, because the Workspace can't reach your network by itself.

### 6.1b The gateway's rules (new after review 1, GPT F03)

> **Now different:** rules 1 and 10 and the request limits of rule 8 are parked, and rule 9 is covered by one pass per program.

The workspace key can't be stolen, but it can still be **used**: while an agent runs, it can spend your provider credit through the gateway. These rules limit what it can do with it.

1. **Which providers.** Each provider gets a switch, **Agents may use**, on by default for providers you add. Git "Write message" (Core's own use) works either way. A provider switched off answers "not allowed".
2. **Which kinds of requests.** Only the model calls of each format pass:
   - OpenAI-compatible: `/v1/chat/completions`, `/v1/responses`, `/v1/completions`, `/v1/embeddings`, `/v1/models`;
   - Anthropic: `/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`;
   - Ollama's own: `/api/chat`, `/api/generate`, `/api/embed`, `/api/tags`, `/api/show`;
   - Google Gemini's own (review 2): `/v1beta/models`, `/v1beta/models/<model>:generateContent`, `:streamGenerateContent`, `:countTokens`, `:embedContent` (and the same under `/v1/`).

   Everything else is refused, for example account, file, fine-tuning, batch and admin addresses such as LiteLLM's `/key/generate`. LiteLLM's "virtual keys" have the same kind of route list. Exact lists are checked against each harness in spike S3.
3. **Which models.** The `model` named in the request must be one this provider offers in Sink (its checked list plus models you added by name). Anything else gets "model not offered". A request that is not shaped like a model call is refused.
4. **Where it goes.** Only the provider's own saved address, plus an allowed path from rule 2. An agent can never name an address. The key is attached only after `keyMayGoTo(url, provider.address)` (`server/src/provider-keys.ts`) agrees, the same rule every provider check uses today.
5. **Redirects:** never followed. A 3xx answer becomes "The provider redirected; Sink doesn't follow redirects with your key", as in today's checks (`redirect: 'manual'`).
6. **Headers going out (an allow list, after review 2):** only listed headers pass: `Content-Type`, `Accept`, `Accept-Encoding`, `User-Agent`, `anthropic-version`, `anthropic-beta`, `OpenAI-Beta`, `x-stainless-*` (SDK details), plus any found necessary in spike S3. Every other header is dropped. Then the real key is added in the format's own place (`Authorization`, `x-api-key` or `x-goog-api-key`).
7. **Headers and errors coming back:** `Set-Cookie` and `WWW-Authenticate` are removed. Error answers (4xx and 5xx) go through `hideKey` (`provider-keys.ts`) before the agent sees them, as provider errors on screen do today. Successful answers stream unchanged: that is the model's reply, and you chose "show agent replies as written".
8. **Limits:** at most N requests at once and M per minute per provider (defaults set during spike S3, changeable in Settings), a maximum request size, and time limits. When a limit is hit, the agent gets the standard "429 Too Many Requests", and Sink shows it.
9. **Cancelling the workspace key:** **Settings → Providers → Renew workspace key** makes a new one at once. The old one stops working that second, and requests already running on it are cut off at once (after a takeover, an answer still streaming is not worth keeping). Sink restarts the running harness programs with the new key; their chats continue. A key renewal is also part of the clean-up after a takeover (section 7.3).
10. **Money:** Sink can't cap spending in dollars, because it doesn't know any provider's prices. The standard place for that is the provider's own **spending limit per key**. OpenAI, Anthropic and OpenRouter all offer one, and so do LiteLLM's budgets. The docs tell users to give Sink a key with a spending limit. Sink counts tokens used per provider per day from each answer's own usage numbers and shows them, so a runaway agent is visible.

**Standard parts:** a gateway that adds the key (Anthropic's guide, Docker Sandboxes), route and model lists (LiteLLM virtual keys), spending limits at the provider. **Custom:** Sink's own small gateway code. That is acceptable here, unlike for the internet gateway: it only ever calls the provider addresses you saved, never an address an agent chooses.

### 6.2 Does it work for each harness?

| Harness | How it gets a provider today | Through the gateway | Status |
|---|---|---|---|
| Claude Code | `ANTHROPIC_BASE_URL` + `ANTHROPIC_API_KEY` (`connectors/claude/models.ts`) | Same settings, gateway address + placeholder. Anthropic documents this exact setup | **Worked in spike S3** (stand-in gateway, OpenRouter, Mac). Sink's own gateway is tested in M3 |
| Codex | `config.toml` `[model_providers.sink-<id>]` with `base_url` and `env_key` (`connectors/codex-rpc.ts`) | Same, with the gateway address and placeholder | **Worked in spike S3** over `http://` to another box (OpenRouter, Mac) |
| Pi | `models.json` providers with `SINK_PROVIDER_KEY_<ID>` (`connectors/pi-models-config.ts`) | Same | Got through in spike S3. Google after a tool use fails in today's Sink too (section 9b, point 3) and needs the Google-language fix |
| dsh | overlay with `apiKeyEnv` (`connectors/dsh.ts`) | Same | **Unverified** |
| ACP agents | `OPENAI_BASE_URL`/`OPENAI_API_KEY`, `ANTHROPIC_BASE_URL`/`ANTHROPIC_API_KEY` (`connectors/acp.ts`) | Same | Depends on each ACP agent reading those settings, the same as today. **Unverified** per agent |
| Git "Write message" | Core asks the provider itself (`git-panel.ts`) | Unchanged; Core holds the key | Done |

### 6.3 Subscription logins and LiteLLM
> **Now different:** see "What changed" above for a Claude Code role on a provider's model.

- **Subscription logins** (Claude Code `claude auth login`, Codex device code) **don't** go through the gateway. The harness talks to Anthropic or OpenAI directly with its own login, through the internet gateway like any public address. Sink never sees or changes those requests (Gemini's "no OAuth man-in-the-middle"). The login files sit in the home volume, and any agent can read them. That is the accepted cost of agents sharing a home, already written in `HARNESSES.md`.
- **LiteLLM** is just one possible provider ("your own server") behind the gateway. Its key stays in Core. Sink doesn't need it. If a user prefers LiteLLM's own placeholder system (its "virtual keys"), that works too: they type the virtual key into Settings → Providers.

### 6.4 Should keys be encrypted on disk? (GPT and Gemini said yes)
- **Recommendation: no extra encryption.** Encryption needs a second key to unlock the first. If that second key sits in the same Core volume, anyone who can read the volume can read both, so nothing is gained. Putting it in the compose settings protects only copies of the volume (backups), and costs every user one more secret to keep.
- Apps differ here: n8n encrypts, with a key it keeps in its own data folder by default. Home Assistant and Open WebUI keep keys as plain text in their data. So this is **common, not standard**.
- What does protect the keys: they live only in Core, no agent can reach Core, and the backup docs say plainly that a backup contains your keys.
- **Password:** stays in `SINK_PASS` (code-server and Jupyter work the same way). Anyone who can read compose settings can control Docker anyway. Sink already keeps only a one-way scrambled ("hashed") copy on disk.

---

## 7. Updates, recovery, and moving your current Sink

### 7.1 Where everything lives

| What | Where | Survives a Core update | Survives a Workspace update |
|---|---|---|---|
| Settings, keys, chat list, sign-ins to Sink | `core-data` volume | Yes, with a backup before each new version (PR 188) | Not touched |
| Chat history (the harnesses' own session files) | Workspace `home` volume | Yes | Yes |
| Projects, including unsaved Git changes | `projects` volume | Yes | Yes |
| Harness programs and their settings | `home` volume (`/data/harnesses`, `/data/harness-config`) | Yes | Yes |
| Toolchains, npm/pip/cargo/brew/mise installs | `home` volume (`/data/tools`, home folder) | Yes | Yes |
| `sudo apt install` programs | Workspace's own files | Yes (the Workspace keeps running) | **Only if on the System packages list**, which is installed again |
| Running terminals and processes | Workspace memory | Yes | No, they stop |

Paths stay the same as today (`/projects`, `/data/home`, `/data/harnesses`, `/data/tools`), so harness session files, which store full paths, keep working.

### 7.2 Updating
- **Core alone:** new Core image, new Core box. The Workspace keeps running. Running harness turns stop (section 5.4).
- **Workspace alone:** new Workspace image, new Workspace box. Its start script installs the System packages list, then starts the service. Core reconnects. Running programs stop, so update when nothing is running.
- **Both:** the normal case, since the version number is shared. Sink can't update itself, because that would need the Docker socket, which gives full control of the server (Gemini's red flag). You update with your own Docker tool (Dockhand or `docker compose pull && docker compose up -d`), as today.
- **Going back to an older version:** set `SINK_VERSION` to the old number. If the old Core can't read newer settings, restore the backup made just before the update (steps in `docs/DEPLOY.md`, PR 188).

### 7.3 Backups and recovery (two kinds, after GPT F07)
- **Core:** automatic copies before each new version (PR 188, last 5 kept).
- **Projects and home:** your responsibility, as with any self-hosted app. The docs give Docker's standard one-line backup and restore for a volume. A Git remote (GitHub) is the normal backup for code.

**A. Ordinary recovery: something broke.** A bad install, a full disk, a Workspace that won't start. Throw the Workspace box away and make a new one. The volumes stay, and the System packages list installs again. This is fine for accidents only.

> **Now different:** there is no workspace key to renew in step 2. Every pass ends when its program ends, so stopping the Workspace (step 1) already does it.

**B. Recovery after a takeover:** an agent did something you didn't ask for, or a repository or web page tricked it. Replacing the box is **not** enough, because harmful files can sit in the volumes: the harness programs, the home folder (`.bashrc`, `~/.ssh`, tool folders), `/data/tools` and the projects. The docs give this procedure, and Sink's Settings → Workspace page links to it:
1. **Stop the Workspace.**
2. **Cancel what the Workspace could use:**
   - Renew the workspace key (section 6.1b, rule 9).
   - Sign the harness logins out on the vendor's side: Claude's account settings and ChatGPT's "log out of all devices". Agents could read these login files, so treat them as stolen.
   - Check your providers' usage pages.
   - Remove any SSH keys or tokens that lived in the Workspace from GitHub and other services.
3. **Make a new, empty home volume.** Don't copy the old one back.
4. **Projects:** clone them again from their Git remote. Or copy only the project folders back, after checking `git status` and `git diff` against the remote **from outside the Workspace** (from your own computer), because a taken-over Workspace can lie about a diff.
5. **Start the Workspace.** Reinstall harnesses from Settings → Harnesses. Packages come back from the list. Sign the harnesses in again.
6. **Core (corrected after review 2):** Core is built so that agents can't reach its secrets, but the Workspace does talk to Core (the model gateway, Squid, the Git link, the workspace service's answers), and a bug there could let an attacker in. So: read Core's log for errors around the time of the takeover. If anything looks wrong, or you aren't sure, also renew your provider keys at each provider, change `SINK_PASS`, unlink and relink GitHub, and restore Core's settings from a backup made before the takeover (PR 188's copies).
7. **Git is not automatically a clean backup (review 2):** a taken-over agent could push through Sink's Git link. Check the remote's history since the takeover from your own computer, and go back to a commit from before it if in doubt. Branch protection on GitHub helps.

This is **standard**: Codespaces and Coder handle a suspected compromise by deleting the workspace and making a fresh one from trusted sources.

### 7.4 System packages list (critique point 4 and GPT F05, answered)

> **Steps, and two proposed differences:** `M5-PLAN.md` (2026-12-24).

**Where the list lives:**
- The list of Debian package names is saved in Core's settings. Agents can't write to it.
- Every time it changes, Core also writes it to `packages.json` in the **read-only config volume**: Core writes, the Workspace can only read. The file is replaced in one step, never left half-written.
- **That file is how the list reaches the Workspace's start script.** No request to Core is needed to *read* the list. *Downloading* goes through Squid in Core, so the Workspace waits for Core at start (section 8c, start order). If Core stops later and the Workspace restarts alone, apt fails quickly, the packages show "couldn't download", and the service starts anyway.

**At every Workspace start** (the start script, as root, before the service starts):
1. Read `packages.json`. If it is missing or unreadable, install nothing and note it.
2. Compare it with `/var/lib/sink/installed-by-list.json`, the Workspace's own record of what the list installed earlier. That record is lost when the box is replaced, which is correct, because the packages are lost too.
3. **Remove** with `apt-get remove` anything the list installed earlier that is no longer on it.
4. **Install** what's missing with `apt-get install`, through Squid, with a time limit.
5. Write each package's result to `/var/lib/sink/package-status.json`: installed, already part of the image, failed (with apt's message), or couldn't download.
6. **Start the service, whatever happened.** A failed package never stops the Workspace.

Because steps 3 and 4 also run on a plain restart, the list stays in step with the Workspace whether sudo is on or off.

**While running, with sudo on:**
- **Allow** or **Add** in Settings runs the same install at once through the service, and records it.
- **Remove** runs `apt-get remove` at once.
- If the Workspace is down, the change waits for its next start. Settings says so.

**While running, with sudo off:** changes are saved, and Settings says "Installs when the Workspace restarts", with a **Restart Workspace** button. No immediate install or removal is promised in this mode (this fixes the contradiction in version 1).

**Packages already in the image:** they show as "Part of the Workspace image". They can't be removed from Settings, because the next box would have them again anyway. Adding one to the list does nothing harmful: it shows "already part of the image".

**How agents ask:**
- `sink-install ffmpeg` in a terminal or an agent command.
- Core checks the name against Debian's naming rule (lower-case letters, numbers, `+ - .`). Any other name is refused.
- The **Allow card shows only the name**, with a link to Debian's own page for it (`packages.debian.org/trixie/<name>`), which opens in your browser. **Nothing on the card comes from the Workspace** (Gemini's trap 3).
- Allow installs it now if sudo is on, and adds it to the list either way. Deny does nothing.

**Installed by hand with `sudo apt install`:**
- This works at once, but the package isn't on the list.
- Settings lists such packages as "Installed by hand, gone after the next update", with **Add to list**.
- That list is read from apt's own history file in the Workspace, so it is labelled **"as reported by the Workspace"**. It is a hint, never trusted.

**Status on screen:** the results file and the last install log, also labelled "as reported by the Workspace".

**Not apt:** home-folder installs (npm, pip, cargo, Go, Rust, Java, Homebrew, mise) survive by themselves. Anything bigger goes in your own image (section 7.6).

**No auto-keeping of malware:** nothing joins the list without your click. Replacing the box removes everything else outside the volumes. Harmful files in the volumes are what recovery B in section 7.3 is for.

This is **common**: it does the same job as a dev container's `postCreateCommand` or Coder's startup script, with a screen instead of a file.

### 7.5 Moving your current Sink (done by hand, no transition code)

> **Done on 2026-12-23.** The owner's Sink was the only one to move, so the steps were removed from `docs/DEPLOY.md` afterwards (they are in the repo's history, PR 311).

### 7.6 Your own Workspace image (critique point 5)
- **Supported:** a Dockerfile that starts `FROM ghcr.io/<owner>/sink-workspace:<version>` and adds whatever you want. Set `SINK_WORKSPACE_IMAGE` to it. **Standard** (OpenHands custom sandbox images, dev container Dockerfiles).
- **Not supported:** any random image without Sink's base, because the service needs Node and Sink's start script. The docs will say this plainly. It is a decision, not a "later".

---

## 8. Every point from GPT, Gemini and the critique

### 8a. Round 0 (the critique and GPT's and Gemini's first answers)

**Critique (an outside critique of the first plan):**
1. *No mandatory root, use sudo:* **Agree.** Section 4.1. Claude Code's root refusal is checked and handled: agents run as `agent`, not root.
2. *The 12-PR count is made up:* **Agree.** Milestones by dependency in section 9, no count.
3. *Keys in the agent box can be stolen:* **Agree**, and it's true **today** too: keys reach agents as environment settings (`connectors/harness-providers.ts`). Fixed by the gateway (section 6).
4. *Package persistence undefined:* **Agree.** Section 7.4 covers how it's recorded, managed, failures, removal, non-apt installs and no auto-keeping.
5. *Bring your own image:* **Agree**, `FROM` Sink's base (section 7.6).
6. *The helper needs authentication, recovery, process management, versions and errors, and could be faked:* **Agree.** Section 5. Corrected after review 1: a fake service can lie to Sink's screens, so Core trusts nothing from it and gives it nothing worth stealing (sections 4.1, 5.2, 5.7).
7. *Network limits by default on Linux and Mac:* **Agree.** An `isolated` internal network plus Squid in Core, proven on Linux and Mac before the firewall box goes (section 4.2, spike S1).
8. *Core must not trust or run agent-writable storage; files through the service:* **Agree.** Sections 3.7 and 5.7. Today Core reads those files itself (with checks); that changes.
9. *Update and recovery, Core and Workspace separately:* **Agree.** Section 7.
10. *Compatibility: each harness, subscriptions, ARM64 and AMD64, Linux and Mac:* **Agree.** Section 6.2 (harnesses), 6.3 (subscriptions), 3.10 (both architectures), 4.2 (Mac networking). Docker Desktop is tested in spikes S1, S2 and S5, and again in M4 and M6.

**GPT's answer:**
- Core plus a workspace service, Coder/OpenHands style: **agree**, this design.
- One normal user for all harnesses: **agree**.
- apt with owner-enabled sudo, **off** by default: **disagree on the default**, section 4.1. (In review 1 GPT accepted sudo on, once the walls are proven.)
- A separate admin terminal: **disagree**, not needed with sudo (section 4.1).
- Hashed password: **already done** on disk (`logins.ts:56`). The setting itself stays in compose (section 6.4).
- Encrypted keys: **disagree**, section 6.4.
- Native logins: **agree, already done** (step 9).
- A model gateway with limited keys: **agree**, section 6.
- An owner-approved package list plus custom images: **agree**, sections 7.4 and 7.6.
- Network limits toward the host and home network, private model servers allowed explicitly: **agree on the limits.** Model servers need no exception, because Core reaches them (section 4.2).
- Red flag "Run Sink Core as root": **agree**, Core runs as a normal user.
- Red flag "invent replacements for package managers": **agree.** Sink uses apt itself; the list only remembers names.

**Gemini's answer:**
- Sink app box plus Sink workspace box, non-root user: **agree.**
- **No** sudo, Homebrew/mise instead: **disagree**, section 4.1. Homebrew and mise still work in the home folder.
- Keys encrypted in the app with a placeholder-key proxy: **agree on the proxy**; disagree on encryption (section 6.4).
- Stock OAuth logins in the home volume: **agree, already done.**
- Never mount the Docker socket: **agree, already true** (no compose file mounts it) and kept.
- Never run root with real keys in its environment: **agree.** The keys leave the Workspace completely.
- Force a password and bind 127.0.0.1: **already done.** No users means every sign-in is refused (`config.ts:202`), passwords must be at least 16 characters (`app.ts:111`), and ports go on `SINK_BIND_ADDRESS`, default 127.0.0.1 (step 6).
- Volumes for everything that matters: **agree**, section 7.1.
- No man-in-the-middle on OAuth: **agree**, section 6.3.

**Your earlier wish for "one box per harness"** (2026-12-16): this design keeps **one** Workspace for all harnesses. Separate boxes would stop agents from setting up each other's tools (your standing rule) and from sharing projects simply. GPT and Gemini both recommend one shared user. In the 2026-12-16 talk you accepted shared logins (as in T3 Code and Paseo). If you still want separate login boxes, that is a different design, and it should be said now.

---

### 8b. Review 1 (GPT findings F01–F08, Gemini traps 1–4)

**GPT:**
- **F01, an internal network still reaches the host:** **Agree, I was wrong.** Docker's page confirms it. The fix is the `isolated` gateway mode, Docker 28+ (section 4.2), proven by spike S1 on Linux and Mac before the firewall box goes.
- **F02, Squid instead of our own gateway:** **Agree.** My reload claim was wrong. Squid runs inside Core, managed by Sink (section 4.2). The open default about the server's own public address: answered in section 4.2 (required VPS step plus a Settings warning). It can't be detected without asking an outside service.
- **F03, the stand-in key is still a usable key:** **Agree.** Section 6.1b: providers, routes, models, destination through `keyMayGoTo`, no redirects, headers, errors through `hideKey`, request limits, renewing the key, and money capped at the provider.
- **F04, sudo risks understated:** **Agree.** Section 4.1 lists them, and the design now treats the Workspace as possibly taken over.
- **F05, the package list's path and the sudo-off contradiction:** **Agree.** Section 7.4: the read-only config volume, start-time sync, removal, status, base-image packages, sudo-off behaviour.
- **F06, Preview isolation:** **Checked, already in place** (its own port as its own origin, Sink's cookie removed, other-origin changes refused, frame rule), with file references in section 3.8. It is kept as is. One open check is added: no Sink GET request may change anything.
- **F07, two kinds of recovery:** **Agree.** Section 7.3 A and B.
- **F08, testing too late, and fakes not enough:** **Agree.** Spikes S1–S5 come before M1, using real accounts on your Mac test Sink and on the VPS. A real-account release test is in M6.

**Gemini:**
- **Trap 1, one connection for everything:** **Agree.** Section 5.1: plain web requests, plain forwarding, one live connection per program.
- **Trap 2, home-made IP blocking:** **Agree with the risk.** Settled with Squid rather than a new IP library (section 4.2). It covers IPv4 hidden in IPv6, 100.64/10, names with mixed addresses, `NO_PROXY` for Core, and connection limits. Squid checks the address it actually connects to; S1 tests name tricks ("DNS rebinding").
- **Trap 3, a fake service can lie:** **Agree.** Sections 4.1, 5.2 and 5.7: the token is no secret from agents, everything is shown as text, the Allow card uses Debian's own page, and Workspace-reported status is labelled.
- **Trap 4, too few box powers breaks apt:** **Agree.** Docker's default set minus `MKNOD` and `NET_RAW`; never `NET_ADMIN`, `SYS_ADMIN` or `SYS_PTRACE` (section 4.1).
- **Note, reading from a byte position:** **Agree.** HTTP `Range` in section 5.1.

---

### 8c. Review 2 (GPT R01–R04, Gemini's four wrinkles)

Both approved the architecture and spikes S1–S5, and you said yes to all four choices in section 10 (2026-12-16). These smaller points are now part of the design.

**GPT R01, the model gateway:**
- *The stand-in key can be stolen:* true. It only works at the gateway, and the gateway listens only on the isolated network, so a stolen copy is useless outside the Workspace. Inside the Workspace, the request limits, route and model lists, Renew and the provider's spending limit are what protect you.
- *Google's own API:* added to the route list (6.1b, rule 2).
- *Headers:* now an allow list (rule 6).
- *Running requests on renewal:* cut off at once (rule 9).

**GPT R02, packages and restarts:**
- **Start order:** compose starts the Workspace only after Core is healthy (`depends_on` with `condition: service_healthy`). Core's health check passes only when the workspace token is written and Squid is listening. That also fixes the first-start race Gemini named.
- **Restart Workspace without the Docker socket:** Core asks the service to exit with a set code. The Workspace runs with `restart: unless-stopped`, so Docker restarts the same box: its files are kept, and the start script runs the list again. This works with sudo on or off, because the service runs as `agent`. Proven in S2.

**GPT R03, Preview:**
- RFC 6265 (the cookie standard) says ports do **not** keep cookies apart. Sink's sign-in cookie is still `HttpOnly` (scripts can't read it) and is removed before the dev server sees it. A hostile page's scripts could set *other* cookies for the same name, or try to shadow Sink's cookie with a different path.
- **Added:** over HTTPS, Sink's cookie gets the `__Host-` prefix, which browsers only accept with `Secure`, `Path=/` and no `Domain`, so no other name under the same domain and no other path can shadow it. (Correction found in M2e: the prefix does not keep ports apart; against another port, `HttpOnly` and Sink's filter of the page's `Set-Cookie` do.) Sink also removes every cookie name Sink itself uses from a Preview answer.
- **For reverse-proxy users**, the docs recommend a separate name for Preview (`preview.example.com`). That is what Codespaces does, and it is the strongest separation.
- **New test (S4 and M2):** a hostile Preview page tries to read Sink's pages, change something, start a live connection, set or shadow Sink's cookie, and frame Sink. All must fail.
- **Pages reaching your home network from your browser:** a Preview page runs in your browser like any website. Chrome now asks before a public page talks to local addresses ("Local Network Access"), but that doesn't help when Sink itself is on a home address. The docs say plainly: Preview is a web page your agent made, so treat it like any unknown website. Sink can't stop a page in your own browser from what any website can do.

**GPT R04, recovery:** the "Core needs no clean-up" line is gone. Recovery B now depends on what may have been reached, and says Git is no clean backup by itself (section 7.3, steps 6 and 7).

**GPT, other notes:**
- **Squid gets its own user** (`proxy`). The Core box's start script, as root for a moment, starts Squid as `proxy` and Sink as `sink`. Sink keeps only the power to signal Squid (`KILL`, which it already has today) for reloads. Squid can't open Core's data folder (mode 700, owned by `sink`). Sink writes the Settings → Network list into a folder Squid can read.
- **The server's public address:** still can't be found from inside a box without asking an outside service. The install guide gives one host command that prints the server's own addresses (`hostname -I`) to paste in, and Settings → Network warns while it is empty.

**Gemini's wrinkles:**
1. **Start order:** as above (health check plus `depends_on`).
2. **Which network is inside:** Core finds its outside network as the one with the default route ("the road to the internet") and the inside one as the one without, never by interface names like `eth0`. Tested in S1, including guessing Core's address from the Workspace.
3. **Squid without root:** started as `proxy` with no disk cache (`cache deny all`), its PID file and logs in folders it can write, and reload tested (S1).
4. **Strict model names:** S3 logs every model name each harness really asks for, including hidden helper models and dated names. Rule 3 (only offered models) is decided from that data. If it would break harnesses, the rule becomes "any model of an allowed provider", with limits and the spending cap doing the protecting.

---

## 9. Spikes and milestones (by real dependency, each with its proof)

### 9a. Spikes first (new after review 1, GPT F08)

A spike is a small, throwaway experiment that answers one risky question before real building starts. Its code is never merged into Sink. Its results go into this document. If a spike fails, the plan changes before any milestone starts.

- **S1, the network wall.** A test stack: a Workspace box on an `internal` network with `isolated` mode, plus a Core stand-in with Squid set up as in section 4.2. Run on Linux (a test stack on the VPS, beside the real one, never touching it) and on Docker Desktop on your Mac. From inside the Workspace, these must fail: the host's bridge address, the host's public address (with `SINK_HOST_ADDRESSES`), a home-network address, `169.254.169.254`, `host.docker.internal`, Core's sign-in page, a name that points to `127.0.0.1`, `::ffff:127.0.0.1`, a `100.64.x` address. These must work: public websites, apt, npm, pip, git over HTTPS, git over SSH with the extra line. Also measured: that the connection limits hold.
- **S2, sudo and apt.** The Workspace with user `agent`, passwordless sudo, the box powers from section 4.1 and `no-new-privileges` off. Must work: `sudo apt install ffmpeg`, plus a few unusual packages (a database, Chromium) through Squid. Claude Code starts in bypass mode as `agent`. With sudo off, `sudo` is refused. Run on Linux and the Mac.
- **S3, real harnesses through a throwaway gateway**, with real accounts on your Mac test Sink:
  - Claude Code, Codex, Pi and one ACP agent each finish a turn with streaming and a tool call, through a small throwaway key-swapping gateway, using your test keys.
  - Claude and ChatGPT **subscription sign-ins** and one turn each, through Squid.
  - It writes down exactly which addresses each harness calls, which become the route lists in section 6.1b.
  - You run it with Codex (computer use is not needed), using a guide and prompt I write, as in the earlier Mac tests.
- **S4, Preview through forwarding.** A real Vite dev server's live reload, forwarded across the two boxes.
- **S5, Mac speed.** Listing and reading a big project folder through plain web requests between boxes on Docker Desktop.

### 9b. Spike results so far (2026-12-16)

Run twice. First on a cloud test machine: Linux, Intel/AMD, Docker Engine 29.9, Ubuntu 24.04 boxes (this machine can't download Debian packages). Then on an ARM Mac by Codex: Docker Desktop 4.102.0, Engine 29.10.1, Debian 13 boxes, test keys and both subscription sign-ins. The scripts were throwaway and never merged. Codex fixed some bugs in my scripts on the Mac (files not marked runnable, a typing mistake, Pi's key setting written wrongly by me); none of them changed what was tested.

**On the Mac, all of it passed:**
- **S1, network:** 30 of 30 checks blocked; Squid, public HTTPS, the allowed-list reload and the connection limit worked as on Linux. One difference: on Docker Desktop, the comparison box on a plain `internal` network could not reach the Mac either (the name `host.docker.internal` doesn't even work there). So Docker Desktop already keeps those boxes away from the Mac, and the Mac run can't show `isolated` mode's own effect. Linux showed it (below), and Linux is where the VPS runs, so `isolated` mode stays required.
- **S2, sudo and apt:** `sudo apt install ffmpeg postgresql chromium jq` from Debian worked in 146 s, and all four ran. Claude Code's skip-permissions mode was accepted as `agent`. sudo off and Restart Workspace behaved as on Linux.
- **S5, speed of files on the Mac:** listing 20,000 files took 0.067 s, reading a small file 0.0015 s, and reading a 200 MB file 0.05 s. Fast enough for the Files Panel and search; no change needed.
- **S3, real harnesses through the gateway:** Claude Code 2.1.348 (Anthropic's format, `/api/v1/messages`) and Codex 0.178.0 (the Responses format, `/api/v1/responses`) ran their tasks through the gateway to OpenRouter, every run OK. The gateway's log showed only the model that was picked: no hidden second "helper" model with these settings. That is the data review 2 asked for before deciding the model rule (section 6.1b).
- **Keys never in the Workspace:** the three real keys were searched for in the whole Workspace box (files, settings and every program's environment): found 0 times.
- **Subscription sign-ins through Squid:** Claude Code's and Codex's own sign-ins both worked and both harnesses answered with them. Squid's log shows where they went: `platform.claude.com` and `api.anthropic.com` (Claude), `auth.openai.com` (Codex), plus the makers' own usage reporting (`http-intake.logs.us5.datadoghq.com`, `ab.chatgpt.com`). All are public addresses, so the design lets them through, as planned.

**Pi: four failures, none caused by the gateway.** I checked each one:
1. **"401, key not valid" at first:** my script's mistake. It wrote the key setting as plain text instead of the name of a setting (Sink's real code writes `$NAME`, `server/src/connectors/pi-models-config.ts`). Codex fixed it; later runs got through.
2. **Google: 400 "Unknown name store":** Pi sent a field that Google refuses. Sink's real code already tells Pi never to send it (`OPENAI_COMPAT`, `server/src/connectors/harness-providers.ts:152`, fixed after the first Mac test). The spike's own settings didn't copy that line.
3. **Google: 400 "Function call is missing a thought_signature"**, on the step after the model used a tool. Google's newer models attach a secret code (a "thought signature") to each tool use, and the next request must send it back. In Google's OpenAI-style language the code rides in an extra field (`extra_content.google.thought_signature`). **Pi doesn't send it back** in that language: I read Pi's own code, in the version Sink uses (1.8.0) and the newest (1.10.0); only Pi's Google-language code handles it. Others hit the same wall (Codex, VS Code, Google's forum; see Sources). **The gateway is not the cause:** I re-ran it on Linux with a stand-in Google that hands out a signature, and the gateway passed the request and the answer through unchanged, signature included, swapping only the key. **This happens in today's Sink too**, with or without the new design, because Sink sets Pi up to speak OpenAI's language to every provider. The fix is for Pi to speak Google's own language to Google (Pi has it built in, as `google-generative-ai`); the gateway already allows Google's own paths (section 6.1b). It is a small Sink fix, separate from the milestones, and it needs your OK because it adds a third language, "Google", next to OpenAI's and Anthropic's in Settings → Providers. (**Built since**, with the owner's OK: `DECISIONS.md`, "Google's own format".)
4. **NVIDIA: 504 after about 5 minutes**, and a back-up model answered **410**: the 504 came from NVIDIA's own server (the gateway has no time limit, and its log records NVIDIA's answer), and 410 means NVIDIA retired that free model. Both are NVIDIA's free service, not Sink.

**Earlier, on the Linux machine:**

**S1, the network wall (Linux): passed.**
- **Proof of the problem (GPT F01):** from a box on a plain `internal` network, the host's service answered (HTTP 200).
- **With `isolated` mode:** the host had no address on that network at all. All 25 break-in checks were blocked. Direct, that covered the host on three addresses, Core's sign-in page on both its addresses, and the internet. Through Squid, it covered the host, Core, `127.0.0.1`, a name pointing to `127.0.0.1`, cloud metadata by name and by number, `10.x`, `192.168.x`, `100.64.x`, IPv4 hidden in IPv6, secure tunnels to private addresses, and odd ports.
- **What still worked:** the one allowed door (Squid), and a public HTTPS site through Squid.
- Squid's own log shows each block as its refusal (`TCP_DENIED/403`), not as a network error.
- A name with one public and one private address was refused.
- An address added to the allowed list worked after a reload, and its neighbour stayed blocked.
- Squid ran as `proxy`. Sink's user could reload it only with the `KILL` power; without it, the reload was refused.
- The connection limit held: 8 tunnels opened, the 9th to 12th were refused.
- Core found its two networks by the road to the internet, not by name. Its stand-in sign-in page listened only on the outside address and couldn't be reached from the Workspace.

**S2, sudo and apt (Linux, Ubuntu packages): passed.**
- As `agent`, through Squid: `sudo apt install ffmpeg nginx postgresql jq` worked in 40 s, with Docker's normal powers minus `MKNOD` and `NET_RAW`. PostgreSQL started and answered.
- nginx's default site failed its own test only because it wants IPv6, which this test network didn't have. That is not a powers problem; the real Workspace network needs a decision on IPv6, noted for M4.
- Claude Code 2.1.348 as `agent` (who has sudo) got past its root check ("Not logged in", as expected without a login). As root it refused: "--dangerously-skip-permissions cannot be used with root/sudo privileges".
- With `no-new-privileges` (sudo off), sudo was refused, as designed.
- **Restart Workspace:** a box whose program exits was started again by Docker's restart rule 3 times. A file written at each start piled up, so it is the same box with its files.
- **Start order:** compose started the Workspace only after Core's health check passed.
- **With Core stopped:** apt failed after about 15 s, but `apt-get update` still ended with "success". The start script must read apt's output, not only its exit code.
- **Lesson:** after a Core restart, Squid didn't come back, because of a leftover process-ID file. Sink must watch Squid, clear that file at start, and restart Squid if it stops. This was already in the design ("started, watched, restarted"); now it is proven necessary.

**S4, Preview (Linux, the current fake Sink, a hostile page on another port of the same name): Sink held, and one small gap was found.**
- The hostile page couldn't see Sink's sign-in cookie, couldn't read Sink's pages, and couldn't sign you out. A changing request was refused, so the layout stayed the same.
- It couldn't open a live connection to Sink, and couldn't put Sink in a frame.
- Its scripts tried to write a fake `sink_session` cookie (path `/` and `/api`); the browser refused both, so Sink's real cookie stayed.
- **Gap:** the page's own server *could* replace Sink's Preview cookie (`sink_preview_port`), because only `sink_session` is filtered today (`server/src/auth-proxy.ts:137`). The effect is small: it changes which port Preview shows, and Sink's own ports stay blocked. It is fixed in M2 by filtering every cookie name Sink uses, as section 8c already planned.
- **Live reload across the two boxes:** a real Vite 6 dev server inside the Workspace, through a stand-in for the service's forwarding and a relay in Core. The page loaded, Vite's live connection opened, and editing the file changed the page.

**Still open after the spikes:**
- dsh and ACP agents through the gateway: not in the spikes; they use the same settings as Pi and are tested in M3.
- **Not tested anywhere yet:** a name whose answer changes between Squid's check and its connection (timed DNS rebinding). Squid checks and connects using the same saved lookup, but no test has shown that yet.

### 9c. Milestones

Each milestone can be several small pull requests. Each ends with a test that must pass before the next starts. None leaves a "later" piece.

**State on 2026-12-23:** M0 to M4 done, M4 live on the owner's VPS (`M4-PLAN.md`); M5 and M6 not started. An extra GPT review comes before M5 (owner, 2026-12-23; `docs/history/2026-12.md`, "The whole plan from here").

**M0. Finish what stands either way.** PR 187 (Debian 13, build cache limit), PR 188 (backups before a new version), branch `-13e` (Preview and dsh behind HTTPS; needs testing, then a PR). These stay valid in the new design.
*Proof:* CI green; a Sink behind an HTTPS proxy opens a Preview.

**M1. The workspace service on its own** (needs S4, S5). New folder `workspace/` in the repository (a fourth npm workspace beside `shared/`, `server/` and `web/`, so it shares the protocol types). Covers: web requests, forwarding, one live connection per program with output numbers and the 4 MB buffer, the token check, the version check, the read-only config volume.
*Proof:* its own tests start it; run programs; cut a live connection mid-output and reconnect without loss; refuse a wrong token and a wrong version; read a file from a byte position; forward a dev server with live reload.

**M2. Core uses the service for everything.** (Steps: `M2-PLAN.md`.) `agents/launch.ts` (the one door) asks the service. So do the Terminal, Run/Test, Git, `sink-tools.ts`, every file feature, the harness session readers, Preview and dsh.
- Claude's chat history is read through Sink's own JSONL reader, because the SDK's file helpers only read local disk (`connectors/claude/connector.ts:483`).
- The fake Sink and the tests always run a service next to Core.
- A new fence in `boundaries.test.ts`: Core code may not touch Workspace paths directly.
- Fixed here, because it belongs to "show Workspace output as text": the parked HTML-in-agent-replies bug, and the GET check from section 3.8.

*Proof:*
- Full `npm test`, the Panel matrix and the browser tests pass with the service in the middle.
- Restart drills: restart Core while a terminal runs (the terminal survives); restart the service mid-turn (the turn stops cleanly and the chat continues).
- A test where a fake service sends page code and too-big answers: Sink shows them as text, or refuses them.

**M3. The model gateway** (needs S3; steps: `M3-PLAN.md`). The workspace key, the key swap, every rule in section 6.1b, and Settings: Agents may use, Renew workspace key, the limits, tokens per day. Every harness's settings point at the gateway.
*Proof:*
- Tests show no real key in any harness's settings or files.
- Each rule has a test: wrong route, wrong model, a redirect, an agent's own `Authorization`, a renewed key, limits.
- Real Claude Code, Codex and Pi finish a turn against stand-in providers through the gateway.

**M4. Two images, the new compose, the network** (needs S1, S2, M2, M3; steps and what counts as done: `M4-PLAN.md`).
- The Core image: small, with Squid managed by Sink.
- Git's short-lived GitHub address (`github-git.ts`, so Git never gets the GitHub token) listens on Core's own loopback today; in two boxes it must listen where the Workspace can reach Core, like the gateway (found in M2e).
- The Workspace image: tools, sudo, start script, box powers. It also carries Sink's own Pi extension (`server/src/connectors/pi-extensions/sink-subagent-bridge`, built) at the same path as in the Core image, because Pi in the Workspace loads it by that path (found in M2d part 4).
- The `isolated` internal network, Settings → Network, the volumes split, arm64 and amd64, one version number.
- Docker 28 or newer required.
- Step 13's image-size question is answered here: one small Workspace image plus the list. That closes the open image-size card.
- The firewall box and `firewall.ts` are removed **only when** this milestone's break-in checks pass on Linux and on the Mac.

*Proof:* the CI "Docker image" check starts the real stack and repeats every S1 and S2 check from inside the Workspace, plus: reading Core's files fails, no real key is found anywhere, and Core's sign-in page can't be reached from the Workspace. The same checks run on your Mac.

**M5. System packages** (needs M4). Everything in section 7.4: the list in Settings, `sink-install`, its Allow card and **Restart Workspace**. Until M5 is built, a program installed with `sudo apt install` lasts until the next update of Sink.
- **Image size:** decided with the owner on 2026-12-24 (see "What changed").

*Proof:* browser test: add, a failure, remove, Workspace restart (removed packages are gone), box replaced (the list comes back), sudo off (saved and installed on restart), Allow card with Debian's link.

**M6. Docs, your move, the real-account release test.** (Steps and order: `M6-PLAN.md`, 2026-12-25.)
- **Already coming with M4's last part**, so check instead of writing again: moving an old Sink, backups, going back, the VPS step.
- **From the old step 13, still to do:** install steps for someone who has never seen Sink (plain Docker, no Dockhand), HTTPS through a reverse proxy with an example, and the note that on a Mac without Docker the agents can read Sink's key file.
- **Set up GitHub in a few clicks** (owner's OK, 2026-12-24; about two pull requests). A button **Set up GitHub** in Settings → General opens GitHub's form already filled in; the user clicks **Create GitHub App**, comes back to Sink, installs the App, and logs in. It uses GitHub's own [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) (looked up on 2026-12-24; Coolify, also self-hosted, recommends the same to its users):
  - GitHub hands Sink the App's ID and secret. Sink keeps them in its own folder, so nothing goes into the stack's settings and nothing is redeployed. The private key that comes along isn't needed and is thrown away at once.
  - The three `SINK_GITHUB_…` settings stay as the manual way, and win where they are set.
  - Known: GitHub's login works with a plain `http://` address on a private network (owner's real test, 2026-12-24). To try first: whether the filled-in form accepts one too.
- Docs: `docs/DEPLOY.md` (new install with the required VPS step, update, going back, backups, recovery A and B, SSH through Squid, your own image, provider spending limits), `SINK-STATUS.md`, `DECISIONS.md`, and `docs/NEW DOCS/` (Settings → Network, System packages, Workspace, the gateway, the sandbox wording).
- **Help pages that agents can read too** (owner's OK, 2026-12-24): [`HELP-PAGES-PLAN.md`](HELP-PAGES-PLAN.md).

*Proof:*
- Your move done on a copy of your volumes.
- The full real-account test on your Mac and on the VPS: every harness, both subscription sign-ins, Preview, packages, an update and a going-back drill.
- Then the GPT checkpoint (review C) and your OK. Step 14 (public cleanup) and step 15 (real releases) follow.

Order: M0 any time. Spikes S1–S5 before M1; they can run side by side. Then M1, M2 and M3 in that order (M3 can overlap M2). M4 needs M2 and M3. M5 needs M4. M6 last.

---

## 10. What you decide

**Decided 2026-12-16: you said yes to all four.** Kept below for the record.

1. **This design as a whole** (two boxes, workspace service, model gateway, spikes first). Recommended: yes. GPT and Gemini: yes.
2. **sudo on by default**, with a setting to turn it off. Recommended: on (section 4.1). GPT: yes, once the walls are proven (spikes S1 and S2, milestone M4). Gemini: yes.
3. **Squid** as a new system program inside the Core box (Debian's `squid` package, licence GPL-2.0 or later, run as its own program). Your rule needs your OK for any new package. Recommended: yes (section 4.2). GPT: Squid. Gemini preferred our own gateway, for reasons that running Squid inside Core answers.
4. **One shared Workspace for all harnesses** (logins readable by all agents), not one box per harness. Recommended: one. GPT and Gemini: one.

(Settled since: the owner's own Intel/AMD runner builds them.) One more question comes at M4, not now: Intel/AMD images can be built for free on GitHub's machines only once the repository is public. Until then the VPS builds arm64, and amd64 would be built emulated, which is slow.

---

## 11. Not verified yet (honest list, with the test that settles each)

- Settled by the spikes (section 9b): the `isolated` network on Linux and Docker Desktop's behaviour; Squid catching private names, mixed names and IPv4 hidden in IPv6; Core's sign-in page out of the Workspace's reach; apt with Docker's default powers minus `MKNOD` and `NET_RAW` (Ubuntu and Debian packages); Claude Code and Codex through the gateway; subscription sign-ins through Squid; live reload through forwarding; file speed on a Mac.
- dsh and ACP agents through the gateway, Pi with the Google-language fix, and the final route lists (M3).
- Subscription token refresh after hours through Squid (only the first sign-in was seen; watched in M3's Mac test).
- git over SSH with the extra line through Squid (M4).
- Real file speed through the workspace service (S5 measured the Mac's shared folder, not the service itself; M2).
- Squid's added size in the Core image (M4).
- Whether Microsoft's ready-made dev container images ship passwordless sudo. Their guide shows the line; I did not confirm the images. The recommendation doesn't depend on it, because OpenHands is confirmed.
- GitHub's free arm64 and amd64 machines for public repositories: announced as generally available in 2025; usable only after the repository is public.
- Codex's own sandbox still can't start inside Docker. Nothing changes: the Workspace box stands in for it, as today.

---

## Sources

- Google, thought signatures (they must be sent back after a tool use; in the OpenAI-style language they sit in `extra_content`): https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures
- The same failure in other tools: https://github.com/openai/codex/issues/7519, https://github.com/microsoft/vscode/issues/296713, https://discuss.ai.google.dev/t/tool-calling-doesnt-work-for-new-gemini-3-6-flash-and-gemini-3-5-flash-lite-models-on-vertex-ai-enterprise-agents-platform-via-openai-compatibility-api/175801

- Docker, port publishing and gateway modes (`internal` networks reach host services; `isolated` mode has no host address): https://docs.docker.com/engine/network/port-publishing/
- Docker Engine 28.0 release notes (`isolated` gateway mode added): https://docs.docker.com/engine/release-notes/28/
- Docker bridge networks: https://docs.docker.com/engine/network/drivers/bridge/
- Claude Code, sandbox environments (root refusal, non-root containers): https://code.claude.com/docs/en/sandbox-environments
- Claude Agent SDK, secure deployment (proxy that injects keys, egress only through a proxy, `NODE_USE_ENV_PROXY`): https://code.claude.com/docs/en/agent-sdk/secure-deployment
- OpenHands runtime set-up, passwordless sudo for the sandbox user: https://huggingface.co/spaces/Backup-bdg/OpenHands/blob/5330c80b0d7b6509bd0253bb7faefc7ae5d756e4/openhands/runtime/utils/runtime_init.py
- OpenHands runtime architecture (a server inside the sandbox): https://docs.openhands.dev/usage/architecture/runtime
- Dev containers, non-root user with sudo: https://code.visualstudio.com/remote/advancedcontainers/add-nonroot-user
- Homebrew support tiers (Linux ARM64): https://docs.brew.sh/Support-Tiers
- Docker Sandboxes, credential proxy with placeholder keys: https://docs.docker.com/ai/sandboxes/security/credentials/
- Coder, reconnecting terminal: https://beta.pkg.go.dev/github.com/coder/coder/v2@v2.11.0/agent/reconnectingpty
- Squid command line (`-k reconfigure`), cited by GPT's review: https://www.squid-cache.org/Doc/man/squid/
- GitHub Codespaces port forwarding, cited by GPT's review: https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace
- GitHub arm64 runners free for public repositories: https://github.blog/changelog/2025-08-07-arm64-hosted-runners-for-public-repositories-are-now-generally-available/
