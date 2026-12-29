# M4: Sink and the agents in two boxes, with a network wall between them

Status: **done, and live on the owner's VPS since 2026-12-23.** All four parts are merged (the last one is PR 311). The owner moved the VPS to the two boxes by the guide, and every check in it worked. The longer reasoning is in `SINK-ARCHITECTURE.md`.

**What was not done, as it is:**
- GPT checked M4 once (`REVIEW-M4.md`). An extra GPT check of the last fixes, made after that one, was **skipped by the owner, on the advice of the coordinating Claude**. So those fixes were checked only by the Claude that made them, by GitHub, and by the owner's own move.
- The full break-in check (`two-boxes.mjs`) runs on GitHub, on both processors. No run of it on the owner's Mac is recorded; GPT tried other parts of M4 there.

## What the owner gets

- **Agents and the Terminal can install system programs again** (`sudo apt install …`), because they have a box of their own in which being root is harmless.
- **An agent can't reach Sink's secrets**, however hard it tries: provider keys, the GitHub sign-in, Sink's password and chats are in another box, on another disk volume, behind a network it can only use for three things.
- **Terminals and Run/Test keep going when Sink restarts.** Chats' turns stop, as before. An update makes both boxes new, so it ends them.
- **An agent can't reach your home network** or the VPS's own services unless you allow an address in Settings → Network.

## The two boxes

| | **Core** (service `sink`) | **Workspace** (service `workspace`) |
|---|---|---|
| Runs | Sink, the model gateway, GitHub for Git, the internet gateway (Squid) | the workspace service, agents, Terminal, Run, Test, Preview's and dsh's servers |
| Holds | Sink's data: keys, sign-ins to Sink, chats, settings | projects, worktrees, harness folders and settings, the agents' home, installed programs until the box is made new |
| Root | no: its start script only, then Sink as `sink` (three powers, for Squid) and Squid as `proxy` (none) | yes, with `sudo` (`SINK_WORKSPACE_SUDO=off` turns it off); without power over the network, devices or raw packets |
| Can change | its own data only: the rest of the box is read-only | everything in it |
| Networks | the normal one, and the inside one | the inside one only: no road out except through Core |

One compose file starts both. Both images are built from one commit, for ARM and Intel/AMD, and carry the same version.

## The wall

- The inside network is a Docker network that is `internal` and `isolated`: no road out, not even to the machine it runs on.
- The Workspace knows Core as `core`. There it finds **only**: the model gateway (needs a pass, gives no key), GitHub for one Git operation at a time (a random address, no token), and the internet gateway.
- **Sink's own pages are not on that network.** Sink listens on each of its other addresses and leaves the inside one out. It finds the inside one by the name `core`, which exists only there, and doesn't start when that network turns out to have a road to the internet.
- The internet gateway passes web, HTTPS and SSH addresses on the public internet, and refuses private and home addresses. Exceptions: Settings → Network.
- Core and the workspace service know each other by a token that Core makes, keeps in its own data and puts in a settings folder the Workspace can only read, root only. With sudo on, an agent can read it; it then controls only its own box, which it already does.

## Starting, stopping, restarting

- Docker starts Core first, then the Workspace once Core is healthy. Core's health check therefore covers Core only; the Workspace has its own. Both start again by themselves after a restart of the server.
- The Workspace doesn't start while Sink's own data is on the agents' volume, as it was in the single box (`docs/DEPLOY.md`, "What healthy means"). The steps for moving an old Sink were removed from the guide on 2026-12-23: the owner's was the only one. They are in the repo's history (`docs/DEPLOY.md` as of PR 311).
- **Sink never starts or stops the Workspace box.** It connects, notices when the Workspace goes and comes back, and says why it isn't there.
- When Sink starts, it first ends what an earlier Sink left running in the Workspace, except the Terminals and Run/Test commands it picks up again. Only then can anything new start.
- When the Workspace restarts, its programs are gone, and the screen says so.

## Without Docker (a Mac for testing, the fake Sink, tests)

Nothing changes: Sink starts the workspace service next to itself. `SINK_WORKSPACE_URL`, set by the compose file, is what turns the two boxes on.

## Steps (one pull request each, merged in this order)

1. **Sink can use a Workspace in another box.** Nothing changes for today's single box.
2. **Terminals and Run/Test survive a restart of Sink.**
3. **The internet gateway and Settings → Network.**
4. **The switch:** two images, the new compose file, sudo, the old firewall box removed. Its CI check starts the real two boxes and tries to break out of the Workspace.

## Done when

- From inside the Workspace, as an agent with sudo: Core's files can't be read, no real key is found anywhere (files, environment, processes), Sink's sign-in page can't be reached, no private address and no other box can be reached. Checked by CI on ARM and Intel/AMD (and, as planned, once on the owner's Mac: see the status at the top).
- `sudo apt install` works, by an agent and in the Terminal.
- A Terminal survives a restart of Sink; after a restart nothing else is left running.
- Every harness works with local models as before.

## How it is checked

`.github/ci/two-boxes.mjs` starts the real two boxes, uses Sink through its web address, and tries about 90 ways out of the agents' box, once as an agent and once as root in it: straight, through the gateway and by tunnels; to Sink's pages, the server by each of its addresses, private and home addresses, cloud secrets, IPv6 and IPv4 hidden in IPv6, names that lead to private addresses. Then `sudo apt install`, SSH, a harness (Pi) answering from a model server on a private network, a search of the whole box for Sink's password and keys, Preview, Stop, restarts of each box, and sudo off. GitHub runs it on ARM and Intel/AMD for every pull request; the same command works on a Mac (`docs/DEPLOY.md`).

## What it costs

- An agent's own program that talks to a home address needs that address in Settings → Network. Before, `SINK_LOCAL_MODEL_SERVERS` opened it for Sink and agents alike. Model servers need nothing.
- Agents reach the public internet on ports 80, 443 and 22 only, unless Settings → Network opens another. Before, every port was open.
- A program that opens raw connections and can't be told of a gateway doesn't get out.

## Not in M4

The kept list of system packages, `sink-install`, its Allow card and the Restart Workspace button are M5. Until then an installed package lasts until the Workspace box is made new (an update).
