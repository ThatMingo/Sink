# Installing Sink

For someone who has never seen Sink. It takes about 15 minutes, most of it downloading. Updates, backups and what to do when something breaks are in [`KEEP-RUNNING.md`](KEEP-RUNNING.md).

## What you are installing

Sink is a web page for working with coding agents such as Claude Code, Codex and Pi. It runs on your own computer or server, and you open it in a browser. It is two Docker containers side by side, called boxes here:

- **sink:** Sink itself, with your password, your keys and your chats. No agent runs in it.
- **workspace:** the agents' box, with your projects and the Terminal. Agents reach the internet only through Sink, and not your home network unless you allow it.

**An agent installs it for you?** Good idea. Send it this page. The part "For an agent that installs Sink" is written for it.

**You bring your own models:** a Claude or ChatGPT plan, a key from a service such as OpenRouter, or a model server of your own.

## What you need

**One computer, any one of these three:**

- **A Mac:** [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) with Docker 29 or newer. Open it, and leave it running while you use Sink. Its **Settings → Resources** says how much of the Mac's memory Docker may use; 4 GB is the least. A Mac needs nothing else: no WSL and no Linux.
- **A Windows computer:** Docker Desktop too, together with WSL 2, a small Linux that Windows brings along. The steps are in "On Windows, first" below.
- **A Linux computer or server:** [Docker Engine](https://docs.docker.com/engine/install/) 29 or newer. Take it from Docker's own page for your system: the version that comes with Linux is often too old. The Linux kernel must be 5.14 or newer (Debian 12 and Ubuntu 22.04 or newer have that).

**For all three:**

- **Room:** 5 GB of free disk space and 4 GB of memory to begin with. Agents that build big projects need more.
- Intel/AMD and ARM processors both work.

### On Windows, first

**Always with WSL 2 and Docker Desktop, never on Windows itself.** Sink isn't made for Windows' own command line. One person has Sink running this way; we haven't tested it ourselves.

1. **Check your Windows.** Docker needs Windows 10 (22H2) or Windows 11 (23H2) or newer, 8 GB of memory, and "virtualization" turned on in the computer's BIOS. Task Manager → **Performance** → **CPU** says whether it is on.
2. **Install WSL.** Right-click the Start button, open **Terminal (Admin)** or **PowerShell (Admin)**, and run:

   ```sh
   wsl --install
   ```

   Restart the computer. Then open **Ubuntu** from the Start menu. The first time it asks you to make up a name and a password for it.
3. **Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)** and leave it running while you use Sink. In its **Settings → General**, **Use the WSL 2 based engine** must be on. In **Settings → Resources → WSL integration**, turn on Ubuntu.
4. **From here on, type every command into the Ubuntu window,** not into PowerShell. That goes for [`KEEP-RUNNING.md`](KEEP-RUNNING.md) too. Sink itself you open in your normal Windows browser.

### Open the Terminal

On a Mac: press ⌘ and the space bar, type `Terminal`, and press Enter. On Windows, the Terminal is the Ubuntu window. Type or paste each command below into that one window, and press Enter after it. Many commands print nothing when all went well.

Check the version. The first number must be 29 or more:

```sh
docker version --format '{{.Server.Version}}'
```

This one must print a help text that begins with `Usage:  docker compose volumes`:

```sh
docker compose volumes --help
```

If it says "unknown command" or something like it, Docker's **Compose** part is missing or too old. Install Docker again from the page above. Don't go on without it: the checks in these guides that keep two Sinks apart need it.

If Linux answers "permission denied", put `sudo` before each `docker` command on this page.

## Install

**1. Make a folder and download Sink's compose file into it.** The compose file tells Docker what to start. The folder is made where the Terminal is, usually your home folder.

```sh
mkdir sink
cd sink
curl -fsSL -o compose.yaml https://github.com/ThatMingo/Sink/releases/latest/download/compose.yaml
```

**2. Choose your name and password.** Make a file named `.env` in the same folder. `nano` is a small text editor in the Terminal:

```sh
nano .env
```

Put these two lines in it, with your own name and a long password between the quotes. 16 characters or more is good. Any character works but a `'`, also `$` and `#`; only the last one can't be a `\`. Keep both quotes: without them Docker can cut the password off at a `$` or a `#`, and Sink then starts with a shorter one.

```sh
SINK_USER='your-name'
SINK_PASS='your-long-password'
```

Save with **Control**+O and Enter, and leave with **Control**+X (on a Mac too, not ⌘). The file's name starts with a dot, so Finder doesn't show it. Then let only your own user read the file:

```sh
chmod 600 .env
```

**Only on a rented server with a public address** (a VPS), add one more line with that address. Skip this at home: your computer is behind a router there. Without it, agents could reach the server's own services, such as SSH:

```sh
SINK_HOST_ADDRESSES='203.0.113.7'
```

`203.0.113.7` is an example. `curl -4 https://ifconfig.me` prints yours. For several addresses, put commas between them.

**Only if there is, or was, another Sink on this computer:** see "A second Sink on the same computer" below before you start this one.

**3. Start it.**

```sh
docker compose up -d
```

The first time downloads about 400 MB. It is ready when this shows both boxes as `healthy`. If one says `health: starting`, wait 15 seconds and run it again:

```sh
docker compose ps
```

**4. Open Sink:** <http://localhost:3088>, on the same computer. Sign in with the name and password from `.env`. The browser then stays signed in until you haven't used Sink for a year. On a device that isn't yours, use a private window and close it when you are done. Or press **Log out** in Settings → **General**. If you forgot: Settings → **General** → **Sign out other devices**, from a device of your own.

Sink can only be opened on the computer it runs on. To open it from somewhere else, see "Open Sink from other devices" below.

## Your first ten minutes

1. **Give it a model.** One of these is enough:
   - **A Claude or ChatGPT plan:** the gear at the bottom left → **Harnesses**. Press **Install** for Claude Code or Codex, then turn on **Use own sign-in** and press **Log in**. ChatGPT first needs **Device code authorization** turned on in its own Settings → Security; the card says so too.
   - **A key:** the gear → **Providers** → **+** (Add provider) → **Cloud**. Pick the service, paste the key, and press **Add provider**.
   - **Your own model server:** the gear → **Providers** → **+** (Add provider) → **Your own server**. Give it a name, its address and the formats it speaks, and press **Add provider**. If it runs on the same computer as Sink, see "A model server on the same computer" below.
2. **Install a harness** if you haven't: the gear → **Harnesses** → **Install**. A harness is the agent program. Take the one that fits your model:

   | You have | Take |
   |---|---|
   | A Claude plan, or a key from Anthropic | **Claude Code** |
   | A ChatGPT plan, or a key from OpenAI | **Codex** |
   | A key from OpenRouter, Google or another service, or your own model server | **Pi** |

   You can add the others later. **dsh** is one with a page of its own; leave it for later. Which formats each one speaks is in [the help page about harnesses](help/harnesses.md).
3. **Make a project:** the **+** in the Projects Panel. **New project** makes an empty folder, **Clone repository** brings one from GitHub or elsewhere, and **Open folder** opens one that is in Sink already.
4. **Send a message** in the Chat. The button in the message box picks the model. With several harnesses, the **+** next to a project (it shows when you point at the project) starts a chat with another one.
5. **Answer when the agent asks.** Before it changes a file or runs a command, an agent may ask you, above the message box, and it waits until you answer. Not before every command: which ones run by themselves is [up to each harness](help/chat.md#what-runs-without-asking). The buttons are the harness's own. In Pi, **Allow for this session** allows exactly this command for the rest of the chat, and **Allow commands starting with "…"** every command that begins that way. The hand in the message box chooses how much an agent may do without asking.

A harness's own sign-in is kept in the agents' box, so every agent there can read it. Sink says so next to **Log in**. Keys in **Providers** stay in Sink's box.

## A model server on the same computer

Inside Docker, `localhost` is Sink's own box, not your computer. Your computer is called `host.docker.internal` there. Use the port and path your server says, and only change the name:

| Your server says | Type into Sink |
|---|---|
| `http://localhost:11434` (Ollama) | `http://host.docker.internal:11434/v1` |
| `http://127.0.0.1:8000/v1` | `http://host.docker.internal:8000/v1` |

- **On a Mac** that is all.
- **On Linux** the server must also listen where Docker can reach it. Many listen on `localhost` only. Let it listen on Docker's own address, usually `172.17.0.1` (for Ollama: `OLLAMA_HOST=172.17.0.1`). Don't use `0.0.0.0` on a server with a public address, because then everyone can use your models. If Sink says "No answer", a firewall such as `ufw` is most likely in between.
- **Without Docker** `localhost` works as always.

## Let agents read a folder of your computer

Agents see only what is in Sink, not the rest of your computer. You can give them one folder more, for example your pictures and 3D models, so that an agent can look through them and copy what fits into a project.

1. In Sink's folder, make a file `compose.override.yaml` (`nano compose.override.yaml`). Docker reads it by itself, and an update of Sink leaves it alone. Put this in it, with your own folder after `source:`

   ```yaml
   services:
     workspace:
       volumes:
         - type: bind
           source: '/Users/you/Assets'
           target: /assets
           read_only: true
           bind:
             create_host_path: false
   ```

   On Windows, drive `C:` is called `/mnt/c` here and `E:` is `/mnt/e`, so `E:\Assets` becomes `/mnt/e/Assets`.
2. Run `docker compose up -d`. "bind source path does not exist" means that the folder's name is wrong.
3. Tell the agent: "My files are in `/assets`. Copy what you need into the project." You can look there too, in Sink's Terminal. The Files Panel doesn't show it.

- **Agents can read everything in that folder,** and what they read can go to their model or the internet. `read_only` means that they can't change or delete it.
- **Give one folder, never the whole computer or your home folder.** Your browser's logins, your SSH keys, private documents and Sink's own password file are there.
- **Leave `target` outside `/projects` and `/data`.** A backup would copy the whole folder too, and putting a backup back empties those two first: without `read_only`, your own files would be deleted.
- **On Linux,** agents can read only files that every user may read, or that belong to the user with the number 1000 (`id -u` prints yours).

## A graphics card for agents

Without this, programs in the agents' box, such as Blender, calculate on the processor. That works, but it is slow.

- **On a Mac it isn't possible.** Docker can't pass the Mac's graphics card on, and WSL is only for Windows. Blender on the Mac itself, outside Sink, uses the card as always.
- **On Windows and Linux, with an NVIDIA card,** it is. On Windows you need NVIDIA's newest Windows driver and `wsl --update`; put no driver into Ubuntu. On Linux you need NVIDIA's driver and its [Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).
- **Other cards:** Docker Desktop on Windows passes on only NVIDIA's. On Linux there are other ways, which we haven't tried.

Put this into `compose.override.yaml` in Sink's folder. If the file is there already, add only the part from `deploy:` on, under the same `workspace:`

```yaml
services:
  workspace:
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]
```

Run `docker compose up -d`, then type `nvidia-smi` into Sink's Terminal: it shows the card. In Blender, choose **Cycles** with **CUDA** and the **GPU**, or ask the agent to. This is Docker's own setting, and we haven't tried it with a card ourselves. It is for calculating; programs that draw with OpenGL may still not find the card, above all on Windows.

"could not select device driver" means that Docker finds no NVIDIA card or toolkit. Delete the part again, and Sink starts as before.

Agents then reach the card and its driver too, so the wall around them gets a little thinner. That is why it is off until you add it.

## A second Sink on the same computer

Docker knows a Sink by the **name** of its folder, not by the place. Two folders called `sink`, one in your home folder and one elsewhere, are the same Sink to Docker: starting the second one would take over the first. Capital letters and spaces don't make a difference either.

So after step 2 of "Install", in the new folder, check that the name is free:

```sh
docker compose ps -aq
docker compose volumes -q
```

If both print nothing at all, it is free. An error is no free name: solve it first. If something else is printed, a Sink with this name exists already. Then add a name of its own to the new `.env`, with small letters, digits and dashes, and check again:

```sh
COMPOSE_PROJECT_NAME='sink-two'
```

**You started the second one already, with the same name?** Then it opened the first Sink's projects and chats. Nothing is lost, and what was made since then is in the first Sink. To part them:

1. In the new folder, put `COMPOSE_PROJECT_NAME` and the ports (see below) into `.env`, but don't start it yet.
2. Go to the first Sink's folder and run `docker compose up -d --force-recreate`. The first Sink has its own settings again.
3. Go to the new folder, run the two checks above, and start it when both print nothing.

Never change this name later: Sink would start empty, because its projects and chats are kept under the old one. A second Sink also needs ports of its own; see "If something doesn't work".

## Open Sink from other devices

Choose one way. Never set the address to `0.0.0.0` (it means "every network this computer is on") on a server with a public address: Sink would then be open to everyone, and passwords would cross the internet unprotected.

### On a private network (the simple way)

A private network such as [Tailscale](https://tailscale.com/kb/1017/install) or [WireGuard](https://www.wireguard.com/quickstart/) connects your devices with each other. At home, your own network does the same.

**Every device that can reach the address sees Sink's sign-in page:** at home everyone in your Wi-Fi, guests too, and in a private network everyone you let into it. They still need the name and password. On Linux, the firewall `ufw` doesn't keep anyone out here, because [Docker opens its ports before `ufw` looks](https://docs.docker.com/engine/network/packet-filtering-firewalls/). To let in fewer devices, use the private network's own rules, such as Tailscale's access controls.

1. Find the computer's address on that network, such as `100.64.0.5` or `192.168.1.20`. Tailscale shows it in its own menu, and `tailscale ip -4` prints it. At home on a Mac: System Settings → Wi-Fi → **Details** beside your network → **IP address**, or with a cable System Settings → Network → **Ethernet**. On Linux, `hostname -I` prints it.
2. Add it to `.env`:

   ```sh
   SINK_BIND_ADDRESS='100.64.0.5'
   ```

3. Run `docker compose up -d` again, and open `http://100.64.0.5:3088` on your other device.

Now Sink opens only at that address, no longer at `localhost`. So do the two pages that have a port of their own: **Preview** (Sink's Panel that shows a web page you are building) and the page of the harness **dsh**.

A home router can give the computer another address later, and a laptop gets another one in every Wi-Fi. Sink then doesn't start until you change the line. Without the line, Sink opens at `localhost` again. A Tailscale address stays the same, so it is the better choice for a laptop.

### On a private network, with HTTPS

For whoever wants more than a page in the browser: Chrome installs Sink as an app, and phones get notifications, only at an `https://` address. Sink stays on your private network, and **no port is opened to the internet**. You need the private network from the part above, a computer or server whose address on it stays the same, and a name.

**The name** is one of these two. Both work the same afterwards:

- **Free:** a name such as `my-sink.duckdns.org` from [DuckDNS](https://www.duckdns.org).
- **A domain of your own,** if its DNS is at [Cloudflare](https://developers.cloudflare.com/dns/).

What outsiders can see: anyone can look up the name and the private address behind it, and the name is written into the [public lists of certificates](https://letsencrypt.org/docs/ct-logs/). They still can't reach the address without being on your private network.

1. **Point the name at the private address,** such as `100.64.0.5`, never at your public one.
   - DuckDNS: sign in, add a name, put the private address into **current ip**, and press **update ip**. Copy the **token** at the top of the page.
   - Cloudflare: in your domain's **DNS**, add an **A** record with the private address and turn **Proxy status** off. Then make an [API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) for this one domain with the permissions **Zone / Zone / Read** and **Zone / DNS / Edit**.

   The token is a password: whoever has it can point your name somewhere else. Put it only into `.env`, never into a chat.
2. **Add to Sink's `.env`,** with your own name, private address and token:

   ```sh
   COMPOSE_PROFILES='https'
   SINK_HTTPS_NAME='my-sink.duckdns.org'
   SINK_HTTPS_ADDRESS='100.64.0.5'
   SINK_HTTPS_TOKEN='your-token'
   ```

   For a name at Cloudflare, add one more line:

   ```sh
   SINK_HTTPS_DNS='cloudflare'
   ```

3. Run `docker compose up -d`. A third small box, **https**, starts beside the two others. In it, [Caddy](https://caddyserver.com/docs/automatic-https), a free program, gets the certificate, renews it by itself, and passes what comes in on to Sink.
4. Wait a minute or two, then open `https://my-sink.duckdns.org` with your own name. Sign in again: a new address is a new place for the browser. If you had Sink as an app or on a Home Screen, remove it and add it again from the new address.
5. **When it works, close the old address:** take the line `SINK_BIND_ADDRESS` out of `.env`, if you have it, and run `docker compose up -d` again.

If it doesn't open:

- **The browser says the name can't be found.** Many home routers hide names that point to a private address ("DNS rebind protection"). Add your name as an exception there. On a FRITZ!Box: **Home Network → Network → Network Settings**, further settings, **DNS Rebind Protection** ([FRITZ!'s page](https://en.fritz.com/service/knowledge-base/dok/FRITZ-Box-7590/3565_The-FRITZ-Box-reports-Your-DNS-rebind-protection-rejected-your-query-for-reasons-of-security)).
- **The browser finds it but shows an error.** `docker compose logs https` says why, such as a wrong token.
- **"port is already allocated"** when starting: another program uses port 443 on that address. Add `SINK_HTTPS_PORT='3443'` and open `https://my-sink.duckdns.org:3443`. Preview uses 8443 and dsh's page 8444; `SINK_PREVIEW_PUBLIC_PORT` and `SINK_DSH_PUBLIC_PORT` change those.

To go back: run `docker compose rm --stop --force https`, take these lines out of `.env` again, and run `docker compose up -d`.

**A domain at another service, or a proxy you have already?** Leave these settings out and put your own proxy in front of Sink. The next part shows with Caddy what it has to pass on.

### On the internet, with HTTPS (advanced, only for a Linux server)

You need a server with a public address and a domain name of your own. [Caddy](https://caddyserver.com/docs/automatic-https) is a free program that stands in front of Sink and gets the HTTPS certificate by itself.

Everyone on the internet can then see Sink's sign-in page. Use a long password that you use nowhere else.

1. **Point a name at the server.** At your domain's provider, add an **A** record, such as `sink.example.com`, with the server's public address.
2. **Open these ports** in the server's firewall, and at your server's provider if it has a firewall of its own: 80 and 443 for Sink, 8443 for **Preview**, and 8444 for the page of the harness **dsh**, which you only need if you use it.
3. **Add to Sink's `.env`,** with your own name. Leave `SINK_BIND_ADDRESS` out, so that only Caddy reaches Sink, and keep `SINK_HOST_ADDRESSES` from "Install":

   ```sh
   SINK_TRUST_PROXY='true'
   SINK_ALLOWED_HOSTS='sink.example.com'
   SINK_PREVIEW_PUBLIC_PORT='8443'
   SINK_DSH_PUBLIC_PORT='8444'
   ```

   Then run `docker compose up -d`.
4. **Make a file named `Caddyfile`** in the same folder (`nano Caddyfile`), with your own name in all three places:

   ```caddyfile
   sink.example.com {
   	reverse_proxy 127.0.0.1:3088
   }

   sink.example.com:8443 {
   	reverse_proxy 127.0.0.1:3090
   }

   sink.example.com:8444 {
   	reverse_proxy 127.0.0.1:3089
   }
   ```

5. **Start Caddy,** in the same folder:

   ```sh
   docker run -d --name caddy --restart unless-stopped --network host \
     -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -v caddy_data:/data \
     caddy:2
   ```

6. Open `https://sink.example.com`. If it doesn't open, `docker logs caddy` says why. Most often the name doesn't point to the server yet, or port 80 or 443 is closed.

After a change in the `Caddyfile`: `docker restart caddy`. To stop and remove Caddy: `docker rm -f caddy`. To update it: remove it, run `docker pull caddy:2`, and start it as in step 5.

## Without Docker, only to try Sink out

**Not on Windows,** and not as a way out when Docker doesn't work: solve that instead.

Sink also runs straight on a Mac or Linux computer, with [Node 24](https://nodejs.org/en/download) and Git (`node --version` must say `v24` and more numbers, `git --version` any version). **There is no wall then:** agents can read your Sink password, your providers' keys and everything your user can. Use it for a quick look, not for daily work.

```sh
git clone https://github.com/ThatMingo/Sink.git
cd Sink
npm install
npm run build
```

Next, choose a name and a password. Paste these two lines, then type the password and press Enter. It stays invisible, and the Terminal doesn't keep it in its history.

```sh
export SINK_USER='your-name'
printf 'Password: '; read -rs SINK_PASS; export SINK_PASS; echo
```

Then start Sink:

```sh
npm start
```

Then open <http://localhost:3001>. The port is another one than with Docker. Sink runs until you press Control+C or close the Terminal. To start it again, use the last two steps again in the same folder. Its data is in `server/.sink-data`; the harnesses that Sink installs are there too. Deleting the folder `Sink` removes them all. What an agent wrote elsewhere on your computer stays.

## For an agent that installs Sink

You are a coding agent, and someone asked you to install Sink. Follow this page from the top, and these rules:

1. **Use Docker.** Never switch to "Without Docker" by yourself because Docker is missing or fails: it has no wall, so agents could read the person's password, keys and files. If Docker is missing, say so and help the person install it.
2. **On Windows, work inside WSL 2** with Docker Desktop. Don't install Node or Git on Windows for Sink, and don't repair its `PATH`.
3. **On a Mac, only Docker Desktop is needed.** No WSL, no Linux, no graphics card setup.
4. **Let the person write the name and password** into `.env`. Don't make them up, don't ask for them in the chat, and don't read or print `.env` afterwards. `docker compose config` prints them too.
5. **Ask before anything that needs an administrator, a restart, or a change to a program they already have.** Installers with windows of their own are for the person to click through.
6. **Leave `SINK_BIND_ADDRESS` out** unless the person wants to open Sink from other devices. Never set `0.0.0.0`.
7. **Don't change `compose.yaml`.** Changes go into `compose.override.yaml`, and only what the person asked for. Never give agents the whole computer or the home folder.
8. **Never run** `docker compose down -v`, `docker system prune` or anything else that deletes Docker's data. First check whether another Sink is there: "A second Sink on the same computer".
9. **It is done** when `docker compose ps` shows both boxes as `healthy` and <http://localhost:3088> shows the sign-in page. Tell the person the address, in which folder Sink's files are, and that "Your first ten minutes" comes next.
10. **When a step fails,** read the message, look at "If something doesn't work", and tell the person what happened. Don't work around it in a way this page doesn't name.

## If something doesn't work

- **`docker compose up` says "Set SINK_USER" or "Set SINK_PASS":** `.env` isn't in this folder, its name is another one (such as `.env.txt`), or a line is missing.
- **"unterminated quoted value":** a quote is missing in `.env`, or the password or name ends with a `\`. The message can show your password: leave that out when you ask someone for help.
- **"port is already allocated" or "address already in use":** another program uses port 3088, 3089 or 3090. Put another number for that one in `.env`, such as `SINK_PORT='4088'`: `SINK_PORT` is 3088 (Sink), `SINK_DSH_PORT` is 3089 (dsh's page), `SINK_PREVIEW_PORT` is 3090 (Preview). Run `docker compose up -d` again, and open Sink at the new port, here `http://localhost:4088`.
- **A box keeps restarting:** `docker compose logs --tail 20` says why. What the messages mean: [`KEEP-RUNNING.md`](KEEP-RUNNING.md), "When Sink does not start or hangs".
- **"No models yet"** on a harness's card in Settings → **Harnesses**: no provider with a model that this harness can use, and it isn't signed in. See "Your first ten minutes", step 1.
