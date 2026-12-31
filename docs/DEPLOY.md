# Running Sink on the VPS (Dockhand)

How Sink gets onto the VPS and how it is updated. Written for the owner: installing and updating need no terminal.

**This page is only for the owner's VPS.** Everyone else: [`INSTALL.md`](INSTALL.md) to install Sink, and [`KEEP-RUNNING.md`](KEEP-RUNNING.md) for updates, backups and trouble. What is the same for everyone stands only there; this page says what is different with Dockhand.

## How it works now

- **GitHub builds Sink, the VPS only downloads it.** When a pull request is merged into `master`, GitHub builds the images and publishes them in GitHub's container registry (`ghcr.io`) under the name `edge`. A release gives them a number and the name `latest` ([`RELEASES.md`](RELEASES.md)). This is the **Docker image** check on GitHub; it takes a few minutes, and much less when only Sink's code changed.
- **Two boxes side by side** (since M4, `docs/WORK/M4-PLAN.md`):
  - **sink** is Sink itself, with your password, your providers' keys and your chats. No agent runs in it.
  - **workspace** is the agents' box: every agent, the Terminal, Run, Test and Git, with your projects. Agents and you can install programs there with `sudo apt install <program>`. It has no way to the internet but through Sink, which refuses private and home addresses unless you allow them in Settings → Network.
- **One compose file:** `compose.playground.yaml`. It has the two boxes, the wall between them and the limits.
- **Every pull request is checked** before you merge it: build, typecheck, unit tests (**Checks**), and the two boxes are started for real, used, and attacked from inside the agents' box (**Docker image**). A red cross means: don't merge yet.
- **Harness sign-ins:** Claude Code's and Codex's own logins are kept by the harness, in its folder in the agents' box, so every agent on this Sink can read them (on purpose, `docs/NEW DOCS/HARNESSES.md`; Settings → Harnesses says so next to **Log in**).
- **What stays when:** projects, chats, settings, harnesses with their sign-ins, the home folder and `/data/tools` are on volumes and stay. Programs on the list in Settings → Workspace → System packages (also those you allowed when an agent asked with `sink-install <program>`) are installed again by themselves after an update; the first start then takes longer. Programs installed with `sudo apt install` stay only until the next update of Sink, because an update makes the agents' box new. An update also closes open Terminals and running commands; restarting only the **sink** box doesn't.
- **What the agents' box brings:** Git, Python, Node, compilers (C and C++), and small tools such as curl, jq, ripgrep and SQLite. Since 2026-12-24 without three big sets that only some people need. Put what you need on the list in Settings → Workspace → System packages, one name at a time, or ask an agent to do it with `sink-install`:
  - video and sound: `ffmpeg`
  - pictures: `imagemagick`
  - building Swift programs: `binutils-gold`, `libcurl4-openssl-dev`, `libedit-dev`, `libicu-dev`, `libncurses-dev`, `libsqlite3-dev`, `libxml2-dev`, `uuid-dev` (what swift.org names for Debian 13 and the box doesn't have; looked up on 2026-12-24 for Swift 6.4.4)
  - a build that says a file ending in `.h` is missing needs a package ending in `-dev`, for example `libssl-dev` for OpenSSL.
- Both boxes start again by themselves after a restart of the VPS.

## Updating Sink (every time)

**Which version your Sink gets** is `SINK_VERSION` in the stack's environment. `edge` is every merge, as you had it before there were releases. Without it, or with `latest`, it gets only what you released. The steps below are for `edge`.

1. Merge the pull request on GitHub.
2. Wait for the green tick of **Docker image** on `master` (GitHub → the repository → **Actions**, or the tick next to the latest commit). GitHub builds on its own machines (`docs/CI-RUNNER.md`).
3. In Dockhand, **redeploy** the Sink stack (the same button you use today). Dockhand downloads the new images and starts both boxes from them.

Wait for the green tick before you redeploy. If you redeploy too early, the two boxes can end up on different versions (Core is published a moment before Workspace). They still start, and Sink's log warns about it; redeploy both once the tick is green and the warning goes away.

**Going back to an older version:** set `SINK_VERSION` in the stack's environment to a release, such as `0.1.0`, or to one merge by its commit, such as `sha-1a2b3c4` (Settings → General → **Version** shows these 7 letters and digits, except in a release; the Diagnostics report always has them), and redeploy. It counts for all boxes at once. If `SINK_IMAGE` or `SINK_WORKSPACE_IMAGE` is set from before, remove it: it wins over `SINK_VERSION`. Set `SINK_VERSION` back to `edge` to follow the newest merge again.

**Your settings when you go back and forward again.** An older Sink doesn't know newer settings (for example providers or models you added by hand). If it saves the settings, it leaves those out, and they are gone when you come back to the newer version. So each new version, the first time it starts, copies Sink's settings, keys and lists first, into `/data/sink/backups/<previous version>-<date and time>/` (the last 5 copies are kept; chats are not copied, they are big and stay as they are). To put a copy back, after going forward again:

1. In Dockhand, open a console in the **sink** container **as root** (not the Terminal in Sink: Sink's folder isn't in the agents' box, on purpose).
2. `ls /data/sink/backups` lists the copies. Pick the one made just before you went back (its date says when).
3. `cp -a /data/sink/backups/<that copy>/. /data/sink/` puts its files back.
4. **Restart the stack.**

## When something goes wrong

[`KEEP-RUNNING.md`](KEEP-RUNNING.md) says what the messages mean ("When Sink does not start or hangs") and what to do **when an agent did something you didn't ask for**. With Dockhand, these steps are different:

- **Logs, stop, restart:** use Dockhand's buttons on the containers **sink** and **workspace** in place of `docker compose logs`, `stop` and `restart`.
- **Saving a project from a stopped agents' box:** on the VPS, `docker cp <workspace container's full name>:/projects/<project> .`
- **Throwing the agents' box away:** remove the container **workspace** of the Sink stack, then this stack's two volumes ending in `_sink_data` and `_sink_projects`. Look at the start of the names: another Sink on the same server has volumes with the same endings. Leave `_sink_core`: it has your chats, settings and keys. Then deploy the stack again.
- **A new `SINK_PASS`:** in the stack's environment, then redeploy.

## Removing old copies of Codex's model list

Sink 0.1.0 saved Codex's model list again with each message in a Codex chat; with hundreds of models each copy is about 12 MB. Newer versions save it once and delete old lists by themselves, but the copies from before that stay in `/data/harness-config/sink-generated` until you remove them. Paste this into Sink's Terminal:

```sh
cd /data/harness-config/sink-generated && used=$(cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\0' '\n' | grep -o 'model-catalog-[0-9a-f]*\.json' | sort -u) && find . -type f -path './sink-*/model-catalog-*.json' -mmin +60 | grep -vF "${used:-none}" | xargs -r rm -- ; du -sh .
```

It removes only these copies, only when older than an hour, and keeps each one that a running Codex was started with: without it, that Codex can't open a new chat. Codex chats can stay open. Your chats, settings and logins are elsewhere and aren't touched. The last line shows how big the folder is now.

## Claude Code's role mappings became one list (one time, M3, 2026-12-19)

Before M3 each provider had its own Claude Code role list (Opus, Sonnet, Haiku, Helper). Now Settings → Models has one list, where each role can be any provider's model. At the first start Sink moved **one** old list into it: LiteLLM's, or, if LiteLLM had none, the first provider's that had one. Other providers' old role choices were not moved (they stay in the settings file, so an older Sink still reads them). Nothing to do if you only used LiteLLM's list. Otherwise open Settings → Models once and check each role. A role whose provider or model is not offered right now works as if it were unset, and Settings says "not offered now" next to it.

## Setting up a new stack

1. **Make the stack** from the GitHub repository `https://github.com/ThatMingo/Sink`. The repository and the images are public, so Dockhand needs no login for them. Use the compose file path `compose.playground.yaml`, and set its environment:
   - `SINK_USER` and `SINK_PASS`: required.
   - `SINK_VERSION`: `edge` for every merge, or leave it out for releases only ("Updating Sink", above).
   - `SINK_BIND_ADDRESS`: the private address Sink opens on, such as the VPS's WireGuard address. Without it Sink opens only on the VPS itself.
   - `SINK_HOST_ADDRESSES`: the VPS's public address (several separated by commas). **Needed on a server with a public address**: without it agents could reach the server's own services (SSH, Dockhand, other containers) through it. Settings → Network warns while it is missing.
   - Optional: `SINK_MEM_LIMIT` (default `12g`, for all agents together), `SINK_PIDS_LIMIT` (default `4096` processes and threads), `SINK_CORE_MEM_LIMIT` (default `2g`, for Sink itself), `SINK_WORKSPACE_SUDO=off` (nothing in the agents' box can become root; then nothing can be installed with `apt`), `LITELLM_BASE_URL` and `LITELLM_API_KEY` (a limited key, below; they fill in a LiteLLM provider at the first start only, after that Settings → **Providers** decides).
   - Optional, for an `https://` address: the four settings in [`INSTALL.md`](INSTALL.md), "On a private network, with HTTPS". Mark `SINK_HTTPS_TOKEN` as a secret.
2. **Deploy the stack.** The first download is about 400 MB; later updates only download what changed.
3. **Check:** both boxes are healthy, Sink opens, and in Sink's Terminal `curl -m 5 http://<the VPS's public address>/` answers "Access Denied" from the gateway.

**Important:** a new stack gets new, empty volumes (no projects, no chats). To change something, change the existing one.

**If the redeploy says it can't download the image** ("denied", "unauthorized" or "not found"), it is one of these:

- **"not found":** the **Docker image** check on `master` most likely hasn't finished yet.
- **"denied" or "unauthorized":** Dockhand still sends an old login for `ghcr.io` that ran out or was deleted. Public images need none. Remove it under **Settings** → **Registries**. Dockhand keeps a second copy in its own container, so also type this on the server (`dockhand` is the container's name), and redeploy:

  ```sh
  docker exec dockhand docker --config /home/dockhand/.docker logout ghcr.io
  ```

**If it says "no matching manifest for linux/arm64"**: the image was built without the ARM version your VPS needs. Fixed on 2026-12-07; it should not come back (a test guards it). What happened, the measured build times and the planned speed-up: `docs/IMAGE-BUILDS.md`.

**If Dockhand redeploys by itself after every merge** (automatic sync from GitHub): that redeploy usually runs before GitHub has finished the new image, so it brings up the previous version. Either turn the automatic sync off and redeploy by hand after the green tick, or redeploy once more after the tick.

## GitHub login (optional)

With it, Fetch, Pull, Push, Clone and Create on GitHub work with your GitHub account. You make a small GitHub App of your own once; only you use it.

**The easy way**

1. Open Sink at the address you always use. **Settings → General → Set up GitHub.**
2. GitHub opens with everything filled in. Click **Create GitHub App**.
3. Choose the repositories Sink may use, and click **Install**.
4. Approve the login. You are back in Sink, logged in. Nothing has to be redeployed.

Later, **Choose repositories** in the same place opens GitHub to add or remove some. If you open Sink at another address from now on, use **Remove GitHub App** and set it up again.

**By hand**

Only if you want the App in the stack's settings. Those win over an App made the easy way. Done with a real account on 2026-12-24.

**On GitHub**

1. Open Sink in your browser. Copy the address from `http` (or `https`) up to just before the first `/` after it, and add `/api/github/callback`. That is your **callback address**, such as `http://YOUR_SINK_ADDRESS:3088/api/github/callback`. A plain `http://` address on a private network works.
2. Open [New GitHub App](https://github.com/settings/apps/new) and fill in:
   - **GitHub App name:** any free name, such as `Sink` and your GitHub name.
   - **Homepage URL:** any address, such as your GitHub page.
   - **Redirect URI** (GitHub's docs call it **Callback URL**): your callback address.
   - **Expire user authorization tokens:** on.
   - **Request user authorization (OAuth) during installation**, **Enable Device Flow:** off. **Setup URL:** empty.
   - **Webhook → Active:** off.
   - **Repository permissions:** **Contents**, **Repository creation** and **Workflows**, each **Read and write**. Leave the rest. Without Workflows, GitHub refuses a push that changes files in `.github/workflows`.
   - **Where can this GitHub App be installed?** Only on this account.
3. **Create GitHub App.** Copy the **Client ID** (not the App ID).
4. **Generate a new client secret** and copy it. GitHub shows it only once.
5. If GitHub asks for a **private key** before you can install the App, click **Generate a private key**. A file downloads. Sink doesn't need it: delete the file, and never give it to anyone.
6. **Install App** → **Install** next to your name → choose the repositories Sink may use → confirm.

**In Dockhand**

7. Add to the stack's environment, then redeploy (this ends running agents):
   - `SINK_GITHUB_CLIENT_ID`: the Client ID
   - `SINK_GITHUB_CLIENT_SECRET`: the client secret
   - `SINK_GITHUB_CALLBACK_URL`: the callback address, exactly as on GitHub

**In Sink**

8. Open Sink at the same address as in step 1. **Settings → General → Log in to GitHub**, and approve on GitHub.

**Good to know**

- Sink opened at another address later? Change it on GitHub and in `SINK_GITHUB_CALLBACK_URL`.
- "Repository not found" for a private repository: the App isn't allowed to use it. On GitHub: **Settings → Applications → Installed GitHub Apps → Configure**.
- With a new client secret, log in to GitHub again: the old secret also locked the saved login.
- **Agents** push, fetch and pull with this login too, but never see it, and only for the remotes you add in the Git Panel or allow there: **Git Panel → Remotes → Allow agents**. Repositories you bring in with **Clone** are allowed too. A remote that was there before has to be allowed once.
- **Your own Fetch, Pull and Push** in the Git Panel use this login only for those same remotes. Any other GitHub remote gets your own Git logins from the Terminal, if there are any.
- Agents no longer use other GitHub logins you set up in the Terminal, such as an SSH key. The Terminal itself still does.

## Local models through LiteLLM: keep Claude Code's thinking levels

**The problem:** many setups list a whole server in LiteLLM with one wildcard entry, such as `my-server/*`. For a model behind such an entry on LiteLLM's Anthropic route (`anthropic/*`), LiteLLM removes the thinking level Claude Code sends. Low and Max then reach the model as the same thing: no level. Claude Code and Sink show no error; only LiteLLM's log says "Dropping adaptive". The OpenAI route (`openai/*`), which Pi, dsh and Codex use, isn't affected.

**The fix:** give each model you use in Claude Code its own entry in LiteLLM's config, next to the wildcard entry, with `supports_adaptive_thinking: true`. That line on the wildcard entry itself does nothing.

```yaml
model_list:
  # The whole server. Keep it: it still brings in every other model.
  - model_name: "my-server/*"
    litellm_params:
      model: "anthropic/*"
      api_base: http://YOUR_SERVER_ADDRESS:8000
      api_key: YOUR_SERVER_KEY
  # One entry like this for each model you use in Claude Code.
  - model_name: "my-server/my-model"
    litellm_params:
      model: "anthropic/my-model"
      api_base: http://YOUR_SERVER_ADDRESS:8000
      api_key: YOUR_SERVER_KEY
    model_info:
      supports_adaptive_thinking: true
```

**To add another model:** copy the last entry (from `- model_name:` to `supports_adaptive_thinking: true`), paste it below with the same spaces at the start of each line, and change the model's name in **two** places: after `my-server/` and after `anthropic/`. Write the name exactly as the server lists it, capital letters included. If the model runs on another server, change the address and the key too. If your wildcard entry has more lines under `model_info` (such as `supports_vision: true`), copy those as well. Then restart LiteLLM. When its config sits inside a compose file, redeploy so the container is made anew; a plain restart can keep the old config.

**Good to know**

- The model still shows once in Sink, under the same name, so your picks and roles stay.
- The entry only lets the level through. Which levels a model really has is up to the model and its server.
- Thinking switched off by a program that says so (`thinking: disabled`) gets through without this.
- **Fix LiteLLM's version** in your compose file (a tag such as `v1.114.2`). `main-stable` moves by itself, so a redeploy can bring in a new version unasked.
- **Without LiteLLM** the problem doesn't exist: add the server itself in Settings → Providers → Add provider → Your own server, with the Anthropic format, if the server speaks it. Its models then have another provider, so pick them again in your chats and roles. A server at home needs no other setting.

Checked on 2026-12-22 with the real Claude Code, LiteLLM 1.114.2 and 1.115.0, and a stand-in model server: Low, Medium, High, XHigh and Max all arrived with the entry, and none without it (that last part on 1.114.2). A later LiteLLM may behave differently.

## A limited LiteLLM key for agents

Since M3 no harness gets the key: harnesses reach LiteLLM through Sink's model gateway, which adds the key and passes only model calls on. A limited key is still the safer choice: if Sink itself were ever broken into, the **master key** would open LiteLLM's admin functions (make keys, change models, read the setup). So give Sink a key that can only use models.

1. Open LiteLLM's admin page (`http://<VPS WireGuard address>:4000/ui`) and sign in.
2. **Virtual Keys** → **+ Create New Key**.
   - **Owned By:** You.
   - **Key Name:** "Sink agents".
   - **Models:** the models Sink should use (or all of them).
   - **Key Type:** **AI API** ("can call only AI API routes"). This is the important part: the key can use models and read the model list, but none of LiteLLM's admin functions. (Depending on your LiteLLM version the field may sit under **Optional Settings**.)
   - Optional: **Max Budget** and **Budget Duration**, if you want a spending cap (only matters for paid models).
3. **Create Key**, copy the key (shown only once).
4. In Sink: Settings → **Providers** → LiteLLM, put this key in **Key**. (Before Sink's very first start you can set it as the stack's `LITELLM_API_KEY` instead. Later changes there do nothing.)
5. Check in Sink: Settings shows LiteLLM as connected and the models with their context sizes, and a chat with each harness works.
6. Keep the master key out of Sink. It stays only in LiteLLM's own setup.

One thing you lose: the Usage view can't show LiteLLM's spending numbers for this key (a key of type "AI API" isn't allowed to ask LiteLLM about itself). LiteLLM's own admin page still shows them under **Virtual Keys**.

Checked against LiteLLM 1.112 (its rules: a key of type "AI API" may call the model routes, including the model list and model details Sink reads, and no management routes). Not tried on your LiteLLM; step 5 is the check.

## Backups

Three of the stack's four volumes are worth keeping: `…_sink_core` (Sink's own data, with your keys), `…_sink_projects`, and `…_sink_data` (harnesses, their sign-ins, the home folder, tools). `…_sink_config` is made anew by itself. The stack's environment in Dockhand is worth a copy too.

**Stop the stack** in Dockhand. On the VPS, `docker volume ls` lists the names. Take the ones of this stack, with their whole names, and run this for each of the three:

```sh
v=<whole volume name>
(umask 077; docker run --rm -v "$v:/from:ro" alpine:3.22 tar cz -C /from . > "$v.tgz") && tar tzf "$v.tgz" > /dev/null && echo "$v is good"
```

Each run must end with **is good**. If one doesn't, that file isn't whole: look at the message, delete the file and run it again.

`umask 077` makes the file readable only for you. Keep the copies private: they hold your keys and sign-ins. Start the stack again when all three are there.

**To put one back:** deploy the stack once, so Docker makes its volumes, and stop it. This replaces what is in the volume:

```sh
v=<whole volume name>
docker run --rm -i -v "$v:/to" alpine:3.22 sh -c 'find /to -mindepth 1 -delete && tar xz -C /to' < "$v.tgz"
```

## Running the images on your Mac (for testing)

Not needed day to day. In the repository, with Docker Desktop (Docker 29 or newer) running:

```sh
docker build --target core -t sink-check:local .
docker build --target workspace -t sink-workspace-check:local .
SINK_IMAGE=sink-check:local SINK_WORKSPACE_IMAGE=sink-workspace-check:local node .github/ci/two-boxes.mjs
```

The last line is the same check GitHub runs: it starts the two boxes, uses them, tries to break out, and removes them again. To use them yourself, run `docker compose -f compose.playground.yaml up --pull never` with the same two settings plus `SINK_USER` and `SINK_PASS`; Sink opens on `http://127.0.0.1:3088`. Most testing uses the fake Sink instead (see [`BUILD-AND-TEST.md`](agents/BUILD-AND-TEST.md)).
