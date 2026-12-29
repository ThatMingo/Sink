# Keeping Sink running

Updates, backups, and what to do when something goes wrong. For a Sink installed as in [`INSTALL.md`](INSTALL.md).

**Before every command on this page:** open the Terminal (on Windows, the Ubuntu window) and go to the folder with Sink's `compose.yaml` and `.env`. If you followed the guide in your home folder, that is:

```sh
cd ~/sink
```

If Linux answers "permission denied", put `sudo` before `docker`.

## Is it the right Sink?

Only matters when there is, or was, a second Sink on the same computer. Docker knows a Sink by the **name** of its folder, not by the place: two folders that are both called `sink` are one and the same Sink to Docker, wherever they are. So check before you delete or replace anything:

```sh
pwd
docker compose ps -a --format '{{.Label "com.docker.compose.project.working_dir"}}'
docker compose volumes -q
```

The first line is the folder you are in. The next two (one for each box) say which folder the Sink was started from that your commands will touch. The last four are its volumes, where its projects and chats are.

- **The folders are all the same:** it is the right one.
- **Another folder:** stop. Your commands would hit the Sink of that other folder. Go there if that is the one you mean. (It is also another folder when you moved Sink's folder yourself since its last start.)
- **No second folder, but volumes:** careful. A Sink with this name has no boxes now, for example after `docker compose down`, but its projects and chats are still there, and nothing says which folder it belongs to. This lists its projects:

  ```sh
  docker compose run --rm -T --no-deps --pull missing --entrypoint ls workspace /projects
  ```

  Go on only when you know that they are this folder's. Otherwise stop: a restore or a removal would delete another Sink's work.
- **Nothing after the first line:** there is no Sink with this folder's name, as on a new computer.
- **An error:** solve it first. It doesn't mean that there is no Sink.

How to give a second Sink a name of its own: [`INSTALL.md`](INSTALL.md), "A second Sink on the same computer".

## Update

When a new version is out, Sink says so, with a link to what is new and a **Copy** button for the lines below. All versions: [the releases](https://github.com/ThatMingo/Sink/releases).

**Make a backup first** (see "Backup") if you couldn't do without what is in Sink.

```sh
curl -fsSL -o compose.yaml https://github.com/ThatMingo/Sink/releases/latest/download/compose.yaml
docker compose pull
docker compose up -d
```

The first line brings the newest compose file, which now and then changes too. Your settings are in `.env` and stay. If you changed something in `compose.yaml` yourself, put it in a file `compose.override.yaml` instead: Docker reads it by itself, and an update leaves it alone.

- An update ends running agents, open Terminals and running commands. Projects, chats, settings, harnesses with their sign-ins and the agents' home folder stay.
- Programs on the list in Settings → Workspace → **System packages** are installed again, so the first start can take some minutes. Programs installed only with `sudo apt install` are gone.
- Settings → General → **Version** shows which version runs, and says so if the two boxes differ. Then run the last two lines again.

## Stop and start

```sh
docker compose stop
docker compose start
```

After a restart of the computer Sink starts by itself, but not if you had stopped it: then use `start`. On a Mac, Docker Desktop has to run.

**Never type `docker compose down -v`** unless you want everything gone: `-v` deletes your projects, chats and keys.

## Backup

Sink is stopped while you copy, so nothing changes halfway. Paste all of it at once:

```sh
docker compose stop && mkdir -m 700 backup && (
  umask 077
  docker compose run --rm -T --no-deps --pull missing --entrypoint tar sink cz -C /data/sink . > backup/sink.tgz &&
  docker compose run --rm -T --no-deps --pull missing --entrypoint tar workspace cz -C /projects . > backup/projects.tgz &&
  docker compose run --rm -T --no-deps --pull missing --entrypoint tar workspace cz -C /data . > backup/data.tgz &&
  cp .env compose*.yaml backup/
) && ( cd backup && ls .env compose.yaml > /dev/null && for part in sink projects data; do
    gzip -t $part.tgz && list=$(tar tzf $part.tgz) && [ -n "$list" ] || exit 1
  done
) && echo "The backup is good"
docker compose start
```

It must say **The backup is good**. It only does when every part was copied without an error and can be read. If it doesn't, look at the message in its place. "File exists" means that there is an older folder `backup`: rename that one. After any other message, delete the new folder `backup`. Then try again. If you broke it off yourself with Control+C, Sink can still be stopped: `docker compose ps` shows it, and `docker compose start` starts it.

Files of your own beside them, such as a `Caddyfile` or `Dockerfile.workspace`, you copy yourself.

When it is good, rename the folder, for example to `backup-may-1`, and copy it to another computer or disk.

| File | What is in it |
|---|---|
| `sink.tgz` | Sink's settings, chats and **your providers' keys** |
| `projects.tgz` | Your projects |
| `data.tgz` | The harnesses with **their sign-ins**, and the agents' home folder |
| `.env` | Your name and **password** for Sink. Finder and `ls` hide it, because its name starts with a dot |

A fourth volume, `_sink_config`, isn't in the backup and needn't be. It holds only what Sink's box tells the agents' box, such as the list of system packages, and Sink writes it again at every start.

**Keep the folder private.** Only your user can open it (that is what `700` and `umask 077` do), but a copy on another disk or in a cloud may be open to others.

## Put a backup back

This **replaces** what is in Sink now. **Did you give Sink a folder of your computer** in `compose.override.yaml`, with a `target` in `/projects` or `/data`? Take it out first, or the files in it are deleted too. Outside those two, as [`INSTALL.md`](INSTALL.md) says, nothing happens to it. The backup is in the folder `backup`.

**On a new computer,** first make the folder and put these files from the backup in it: `.env`, `compose.yaml`, and `compose.override.yaml` if there is one, with every file it needs, such as `Dockerfile.workspace`. Without it, Sink starts without your own changes, and nothing says so. Look through `.env` too: an address such as `SINK_BIND_ADDRESS` can be another one here.

**On the same computer,** Sink keeps the `.env` and compose files that are in its folder now. The ones in the backup are only there in case you need them.

First check that it is the right Sink (see "Is it the right Sink?", above).

Then paste all of this at once. It checks that the backup is whole, empties this Sink and fills it from the backup:

```sh
( cd backup && ls .env compose.yaml > /dev/null && for part in sink projects data; do
    gzip -t $part.tgz && list=$(tar tzf $part.tgz) && [ -n "$list" ] || exit 1
  done
) && docker compose stop &&
docker compose run --rm -T --no-deps --pull missing --entrypoint sh sink -c 'find /data/sink -mindepth 1 -delete && tar xz -C /data/sink' < backup/sink.tgz &&
docker compose run --rm -T --no-deps --pull missing --entrypoint sh workspace -c 'find /projects -mindepth 1 -delete && tar xz -C /projects' < backup/projects.tgz &&
docker compose run --rm -T --no-deps --pull missing --entrypoint sh workspace -c 'find /data -mindepth 1 -delete && tar xz -C /data' < backup/data.tgz &&
docker compose up -d && echo "The backup is back"
```

It must end with **The backup is back**. If it doesn't, it stopped at the first error, and the message says which. Before the first long line nothing was changed. After it, a part may be empty or half full, and Sink stays stopped: keep the backup, solve what the message says (often a full disk), and paste it all again, also when you broke it off yourself. If all three parts went back and only the start failed, `docker compose up -d` is enough.

Each of the three long lines first empties one part, then fills it from the backup. Leave a line out to keep that part as it is now.

## Go back to an older version

Put the version in `.env`, then run `docker compose up -d`. [The releases](https://github.com/ThatMingo/Sink/releases) lists the numbers:

```sh
SINK_VERSION='0.1.0'
```

Sink stays at that version, also when you update. Remove the line to follow the newest one again.

`SINK_VERSION='edge'` is the other way round: every change to Sink as soon as it is merged, before it is released. For people who want to try things early and can live with a fault.

**Your settings when you go back and forward again.** An older Sink doesn't know newer settings. If it saves the settings, it leaves those out, and they are gone when you come back to the newer version. So each new version copies Sink's settings, keys and lists before it first starts, and keeps the last 5 copies. Chats aren't copied. To put a copy back:

1. `docker compose exec -u root sink ls /data/sink/backups` lists the copies. Pick the one from just before you went back: its name ends with the date.
2. `docker compose exec -u root sink sh -c 'cp -a /data/sink/backups/<that copy>/. /data/sink/'` puts it back.
3. `docker compose restart`

## When Sink does not start or hangs

`docker compose ps` shows both boxes. **healthy** is good. **health: starting** means wait: usually some seconds, longer after an update that installs programs. `docker compose logs --tail 30` says what happens.

- **sink keeps restarting:** its log says why. "The network the agents are on has a road to the internet" or "doesn't lead to this box" means that the compose file isn't Sink's own. Download it again (see "Update").
- **"Sink can't start, because it can't read its own file":** the log names the file. Nothing was changed. Usually the file belongs to another user after it was copied or edited by hand, or the disk is full. In Docker, make room if the disk is full, then `docker compose restart sink`: the box gives Sink's own lists back to Sink when it starts. Without Docker, make the file readable and writable for the user Sink runs as. If it still fails, put the file back from a backup.
- **"its own file … session-secret is damaged":** this file only keeps people signed in. Put it back from a backup, or delete only this file: Sink makes a new one and everybody signs in again. In Docker: `docker compose run --rm --no-deps --entrypoint rm sink /data/sink/session-secret`, then `docker compose restart sink`.
- **workspace keeps restarting:** look for a line starting `Workspace start:`. "No control group" means that Docker is older than 29, or Linux is older than 5.14 or has no control groups version 2.
- **"Sink's own data is in the agents' volume":** there is a folder `/data/sink` or `/data/.sink-moved` in the agents' box. Sink's passwords and keys belong only in Sink's own box, so the agents' box refuses to start beside them. An old backup put back in the wrong place can cause it. Look at what is in the folder before you remove anything.
- **"The agents' box doesn't answer":** press **Restart Workspace** there, or in Settings → Workspace. What runs in the box stops; projects, chats and installed programs stay. If the button doesn't help: `docker compose restart workspace`.

## When an agent did something you didn't ask for

For example: a repository or a web page tricked an agent, or you see changes, programs or costs nobody asked for. Then **Restart Workspace** and an update are **not** enough: something harmful can sit in the agents' home folder, in the harnesses or in your projects, and those stay.

What agents can't reach is Sink's own box, with your Sink password, your providers' keys, your GitHub login and your chats.

**1. Stop the agents' box.** First check that it is the right Sink (see "Is it the right Sink?", above). Then:

```sh
docker compose stop workspace
```

**2. Cancel what the agents could use.** Do this from another browser tab or device. Treat every login in the agents' box as stolen:

- **Claude:** on claude.ai, **Settings → Account → Log out of all devices**. It also ends Claude Code's logins ([Claude's help](https://support.claude.com/en/articles/10310342-how-do-i-log-out-of-all-active-sessions)).
- **ChatGPT:** **Settings → Security → Log out all**. It can take up to 30 minutes ([OpenAI's help](https://help.openai.com/en/articles/9243857-how-do-i-log-out-of-all-of-my-devices)). OpenAI's page doesn't say whether that ends Codex logins too. So also look at your usage over the next days.
- **Other logins, SSH keys and tokens** you put into the Terminal, a project or a harness: remove them at each service.
- **Your providers and GitHub:** look at their usage pages, and at the latest commits of your repositories on GitHub. Agents never see those keys, but they can use your models and push through Sink.

**3. Save project work that is only in Sink.** Skip this when everything is on GitHub. The first line lists the project folders. The last one copies one of them out, without running anything in it:

```sh
docker compose run --rm -T --no-deps --pull missing --entrypoint ls workspace /projects
mkdir saved
docker compose cp workspace:/projects/<project> saved/
```

Look through the copy before you use it again, above all at files that run by themselves, such as `package.json`, `.git/hooks` and `.git/config`.

**4. Throw the agents' box and its volumes away.** This deletes the harnesses with their logins, the agents' home folder, every program installed there and **all projects in this Sink**. It can't be undone.

```sh
docker compose rm -f workspace
docker compose volumes -q
```

The second line lists this Sink's own four volumes. Delete the two that end in `_sink_data` and `_sink_projects`, with their whole names. **Leave the other two:** `_sink_core` has your chats, settings and keys, and `_sink_config` only what Sink's box tells the agents' box, such as the list of system packages. Agents can't change either of them.

```sh
docker volume rm <name>_sink_data <name>_sink_projects
```

**5. Start again** with `docker compose up -d`. Then install your harnesses again (Settings → Harnesses), log in to them, and bring your projects back with **Clone repository**. The list in Settings → Workspace → **System packages** installs itself again. A project you haven't brought back yet has a warning sign in the Projects Panel (point at its name: "Folder missing"). The chats made in Sink can still be read, but an agent no longer remembers them.

**6. If you aren't sure about Sink's own box either** (its log shows errors from that time, or you see logins you don't know): make new keys at your providers and put them into Sink, change `SINK_PASS` in `.env` and run `docker compose up -d`, and in Settings → General use **Sign out other devices** and **Remove** your GitHub login.

**Your repositories on GitHub:** if an agent pushed something you don't want, go back to a commit from before it. Branch protection on GitHub stops a push straight to your main branch.

## Good habits

- **Spending limits.** Set one at every provider that charges per use, on the provider's own page. An agent that runs in circles costs money, and Sink has no limit of its own. OpenRouter lets you set a limit for each key.
- **SSH from the agents' box.** SSH to public servers works, port 22 only. Servers at home or on a private network need an entry in Settings → Network, such as `192.168.1.20:22`. A key you put into the agents' box can be read by every agent, so make one only for that server and use it nowhere else.

## More settings

These go into `.env`, then `docker compose up -d`. Copy the names from here: Docker ignores a name with a typing mistake and says nothing.

- `SINK_MEM_LIMIT`: memory for all agents together, `12g` at first. `SINK_CORE_MEM_LIMIT`: for Sink itself, `2g`.
- `SINK_PIDS_LIMIT`: how many processes the agents' box may have, `4096` at first. Don't set it to `-1`: that means no limit.
- `SINK_WEB_PUSH_CONTACT='you@example.com'`: needed for notifications on a locked phone, with an email address that works. Apple and Google get it with each notification, so they can write to you if something goes wrong. The phone also needs Sink at an `https://` address ([`INSTALL.md`](INSTALL.md), "On a private network, with HTTPS").
- `SINK_WORKSPACE_SUDO='off'` (only `on` or `off`): nothing in the agents' box can become its administrator. Then nothing can be installed there with `apt`.

**Docker's logs:** Sink's compose file keeps at most about 50 MB for each box, and Docker deletes the oldest lines by itself.

**What Sink fetches by itself:** at each start the agents' box gets the newest list of Debian's programs from Debian's server, so that `sudo apt install` works right away. With sudo off it doesn't. About once a day, while Sink is open in a browser, it asks GitHub for its newest version. GitHub sees the internet address Sink runs at; the question itself holds nothing about you. Settings → General → **Tell me about new versions** turns it off. Sink sends nothing about you or your use to anyone.

**An agents' box of your own.** For Debian programs the list in Settings → Workspace is enough. When you need more, build your own box on top of Sink's. Put two files next to `compose.yaml`:

`Dockerfile.workspace`:

```dockerfile
FROM ghcr.io/thatmingo/sink-workspace:latest
RUN echo "your own steps here"
```

`compose.override.yaml`, which Docker reads by itself:

```yaml
services:
  workspace:
    image: my-sink-workspace
    pull_policy: build
    build:
      context: .
      dockerfile: Dockerfile.workspace
      pull: true
```

`docker compose up -d` then builds and starts it. Leave out a line `USER`: the box has to start as root. Update as always, so both boxes keep the same version. With `SINK_VERSION` in `.env`, write that version here too in place of `latest`.

## Remove Sink

This deletes everything in this Sink: projects, chats, settings, keys. Make a backup first if you want to keep anything, and check that it is the right Sink (see "Is it the right Sink?", above).

```sh
docker compose down -v
```

Then delete the folder.
