# M5: programs you install stay installed

Status: **approved by the owner on 2026-12-24, with box B (without the big special programs). All four parts are built.** The agreed design is `SINK-ARCHITECTURE.md`, section 7.4. This file says how it gets built, what was checked again, and what differs from that design.

**Size: medium.** Four pull requests, one after the other. It doesn't change what Sink is or where it is going. No new npm packages.

## What the owner gets

- **Settings → Workspace → System packages:** a list of programs. Sink installs them at once, and again by itself after every update of Sink.
- **Agents can ask.** An agent runs `sink-install blender`, and an Allow card with that name appears. Allow installs it and puts it on the list. Deny does nothing.
- **Programs installed by hand** with `sudo apt install` still work at once, as today. Settings shows them as "Gone after the next update", each with **Add to list**.
- **Restart Workspace:** a button that restarts the agents' box, also when it is frozen.

Nothing joins the list without the owner's click.

**What it does not do:** it installs programs from Debian's own collection (tens of thousands, such as Blender, Chromium, ffmpeg). It does not install programs that aren't there. Those go in the home folder or `/data/tools`, which survive updates today, or in an image of your own (M6).

## Which programs come with the agents' box? (The owner chose B on 2026-12-24)

Today the box brings every tool with it. With the list, some can move out. Measured on 2026-12-24 by installing the Dockerfile's own list on its own base (`node:24-trixie-slim`, Intel/AMD). Sink's own code and the harnesses are not counted.

| | On the disk | To download | What is in it |
|---|---|---|---|
| **A. As today** | 1.35 GB | 0.42 GB | everything |
| **B. Without the big special ones** (recommended) | 0.73 GB | 0.18 GB | Git, Python, the small tools and the compilers. Out: ffmpeg (video), ImageMagick (pictures), the libraries for building Swift |
| **C. Only the small tools** | 0.41 GB | 0.06 GB | also without the compilers |

- By Debian's own numbers, B saves about 600 MB on ARM too.
- **Why B:** ffmpeg alone is about 400 MB, and only some people need it. Whoever does puts `ffmpeg` on the list once. Compilers stay, because many npm and Python packages build a part of themselves while they install, and would fail without them.
- **What B costs:** after that update, ffmpeg, ImageMagick and the Swift libraries are gone from the owner's Sink until they are on the list. Programs on the list are downloaded again at every update; ffmpeg took 18 seconds in this test, on a fast connection.
- **What is standard:** A is the common way. The clouds of Claude Code and Codex, and Docker Sandboxes, bring a large set of tools. B is in between. Docker Sandboxes also has a "minimal" version, like C.
- Sink itself uses none of the programs that B takes out (searched in the code of all four parts).
- Two images, a small one and a full one, is not proposed: twice the building and checking, and the list does the same job.

## What other tools do now (looked up on 2026-12-24)

| Tool | How system programs are kept |
|---|---|
| Claude Code in the cloud | A setup script that runs as root before Claude starts. Its result is kept as a copy of the disk. What Claude installs in between is not carried over to other sessions. Claude can propose changes to the environment on a card the user accepts |
| Codex in the cloud | A setup script, kept in a cache for up to 12 hours, on an image with many tools |
| Docker Sandboxes ("kits", Early Access, page of 2026-12-17) | Install commands that run as root when the sandbox is made, or an image of your own |
| LinuxServer.io images | A list of package names (`INSTALL_PACKAGES`), installed at every start |
| GitHub Codespaces | Programs outside the project folder survive a restart, not a rebuild. A command in the settings file runs again after a rebuild |
| OpenHands | An image of your own. The guide for its present version no longer mentions a setup script |

So **a list that is installed again whenever the box is new is a common way**, and so is an Allow card for what an agent proposes. None of these offers Sink a ready part to use: they are parts of their own products. The list with buttons in Settings is Sink's own screen for the same thing.

A **setup script** of your own is the other common way. It can do more than a list (programs from outside Debian, settings), but you have to write it. It was only talked about (`HANDOVER.md`, section 5), so it is not in this plan. With M5 built it would be small: one more pull request.

## How it works

One small **helper** in the agents' box does all of it, as root. It is part of the box's start script.

1. Core keeps the list in Sink's settings, which agents can't write to.
2. Core writes the list to the settings folder that both boxes see and only Core can write. Asking for a restart goes the same way.
3. The helper sees a change there and does it: install, remove or restart.
4. The helper writes down how each program went. The workspace service passes that on to Core, and Settings shows it, marked "as reported by the Workspace".

**At a start of the box** the helper first installs what is missing from the list, then the workspace service starts, so no agent works without its programs. Normally nothing is missing and it takes a moment. Only after an update is everything on the list downloaded again. Meanwhile Sink says that the box is starting and installs its programs. There is a time limit, and a program that fails never keeps the box from starting.

### Two differences from the agreed design (part of the OK)

1. **One way instead of two.** The design installed at once through the workspace service when `sudo` is on, and only after a restart when `sudo` is off. With the helper, both work at once and there is one way to test. Agents still can't give the helper orders: only Core can write in that folder.
2. **Restart works on a frozen box too.** The design asked the service to end itself, which a frozen service can't do. The helper ends it, and Docker starts the box again.

Restarting stays the owner's click. Docker doesn't restart a frozen box by itself either, and an automatic restart that is wrong once ends every agent's work.

### Part 1 as built: what differs from the lines above

- **Not on the phone.** The phone has a few settings of its own, and neither Network nor this section is among them. Phone screens belong to Codex (`AGENTS.md`), so it is on the "Parked for later" list.
- **With what Debian recommends beside a program,** exactly as `sudo apt install` does. So a program is the same before and after an update. The sizes and seconds above were measured without those extras: ffmpeg brings 256 packages instead of 189.
- **A removal is tried once.** When another program needs it, it stays, is off the list, and shows under "Installed by hand" with the reason.
- **The start waits 10 minutes at most.** What isn't installed by then goes on beside the working box.
- **Not in Export and Import,** like Network. On the Parked list.

### Rules that come from trying it (2026-12-24, on the real base image)

- **Each program is installed by itself.** One wrong name in a joint install stopped all the others.
- **Only exact names of existing packages.** apt reads a `-` at the end of a name as "remove this": `mawk-` would have removed a system program, although the name passes Debian's naming rule. So the helper asks apt for a package with exactly this name first.
- **Never remove something else.** An install or removal that would take away a program that came with the box, or another one on the list, is refused with the reason.
- **Removing takes the leftovers too.** Removing ffmpeg alone freed 1 MB and left 188 packages behind; clearing the unused ones freed all 412 MB.
- **An install that was cut off** is repaired before the next one. (Killing one in the middle left no damage in the one try made.)
- **"Installed by hand"** is found by comparing with the programs the box came with, noted when the image is built. The design read apt's history file instead, which also names what was removed since.
- **Two installs at once** (an agent's and Sink's): the second waits for the first.
- **Restarting a frozen box** was tried with a small stand-in: with the program frozen, a changed request file restarted the box within 5 seconds, and its files were kept.

### The Allow card

- It shows the name and a link to Debian's own page about it. Nothing else on it comes from the agents' box.
- It appears in the chat that asked. From the Terminal it appears where the Terminal's other questions would: decided in part 3, with a picture for the owner.
- It appears in every permission mode, also when a chat may do everything, because it changes Sink's own list.
- `sink-install` waits a short while for the answer and then says that the question is still open, so an agent doesn't hang while the owner is away. Allow still works later.

### Part 3 as built (2026-12-24)

- **From the Terminal** (or Run, Test, dsh's own page) the question is a notification with **Deny** and **Allow**, and a row in Settings → Workspace while it is open. The Terminal has no questions of its own to put it beside, and its tab may be closed. It sends no push to a locked phone; a question from a chat does, like every approval.
- **The wait is 90 seconds,** for the answer and the installation together. After that the command ends with code 75 and says to run it again. Claude Code 2.1.358 ends a command after 2 minutes unless told otherwise (its docs, 2026-12-24), so the command must end before that.
- **Which chat asked** is a mark in the environment of the chat's program (`SINK_CHAT`), which only Core can read. Codex runs one program for several chats, so it gets the mark per chat (`shell_environment_policy.set`); what the owner set there stays. Tried with the real Claude Code 2.1.358, Codex 0.180.0 and Pi 1.11.0, and part of the nightly check now.
- **Asked twice is one question.** Deny holds for 10 minutes, and at most 10 questions wait, so an agent can't flood the screen. A wrong name is refused in the agents' box, before the owner is asked.
- **In a chat set to ask,** the harness first asks whether it may run the command, as for any command; Sink's card comes after that.
- **Helper chats** can use the command, but aren't told of it: they get none of Sink's instructions.
- **Open questions end when Sink restarts.** The agent runs the command again.
- **Correction (2026-12-24):** at first Pi's model was never told of the command, nor the other sentences Sink says about its tools: Pi doesn't show its model what an MCP server says about itself. Sink's add-on now puts them into Pi's system prompt (`pi-extensions/sink-agents.ts`). An added agent may or may not show them; that is up to that agent.

### Part 4 as built (2026-12-24)

Measured with and without the programs, on the same day:

| The agents' box | On the disk | To download |
|---|---|---|
| ARM, before | 1.32 GB | 0.47 GB |
| ARM, now | 0.77 GB | 0.26 GB |
| Intel/AMD, before | 1.35 GB | 0.49 GB |
| Intel/AMD, now | 0.77 GB | 0.27 GB |

(ARM in an emulator, without Sink's own small part. "To download" is packed with gzip; GitHub's own number can differ a little.)

- **Two things stay that the measurement of B above had left out**, about 40 MB: Python's headers (`libpython3-dev`), because Python packages that build a part of themselves need them, and `gnupg`, because adding another program source to apt needs it. Both had come in with Swift's list.
- **Tried in the smaller box:** building an npm package (better-sqlite3) and a Python package (MarkupSafe) from their source.
- **What else went:** the libraries those programs brought along, such as OpenSSL's headers (`libssl-dev`). Whoever builds against them puts them on the list (`docs/DEPLOY.md`).

## The four parts

| Part | What | Done when |
|---|---|---|
| 1 (built) | The helper, the list and Settings → Workspace → System packages | add, a wrong name, remove, and a box made new that gets its list back, all in the real two boxes; the same with `sudo` off |
| 2 (built) | **Restart Workspace**, and a line in Sink while the box starts or doesn't answer | restart in the real two boxes, once normally and once frozen; the button names what is still running before it restarts |
| 3 (built) | `sink-install` and its Allow card | every harness can use it; Allow, Deny, no answer, a wrong name, the same program asked for twice |
| 4 (built) | The box without the big programs (if the owner picks B or C), the guide in `docs/DEPLOY.md` and the spec in `docs/NEW DOCS/` | the size measured on both processors; the full check of the two boxes |

Parked items that belong here and are taken along: a frozen agents' box (part 2).

**Local models:** nothing changes for them. The agents' instructions grow by a sentence or two about `sink-install`, for every model.

**Without Docker** (Sink straight on a Mac) there is no agents' box, so neither the list nor the button is shown.

Afterwards it is covered by Review C (`docs/history/2026-12.md`, "The whole plan from here").

## Sources (2026-12-24)

- Claude Code: code.claude.com/docs/en/cloud-environments
- Codex: learn.chatgpt.com/docs/environments/cloud-environment
- Claude Code's time limits for commands: code.claude.com/docs/en/env-vars
- Docker Sandboxes: docs.docker.com/ai/sandboxes/customize/kits and `/templates`
- LinuxServer.io: docs.linuxserver.io/selkies/user-guide/installing-apps
- Codespaces: docs.github.com, "Rebuilding the container in a codespace"
- OpenHands: docs.openhands.dev, "Custom sandbox guide"
- Docker and frozen boxes: virtualizationhowto.com, June 2026
- Sizes: Debian 13.8 packages, Docker 29.10.2
