# The agents' box

On a server, Sink runs in two boxes. Sink itself, with your password, keys and chats, is in one. Agents, the Terminal, Run, Test and Git are in the other, the agents' box. Sink without Docker has no agents' box, and none of this page applies.

## Installing programs

- **To stay:** Settings → **Workspace** → **System packages**: type the name of a Debian package, such as `ffmpeg`, and press **Install**. It is installed again after each update of Sink.
- **An agent, or you in the Terminal:** `sink-install <name>`. You are asked, and **Allow** puts it on the same list.
- **Only until the next update of Sink:** `sudo apt install <name>` in the Terminal. Settings lists those under **Installed by hand**, with **Add to list**.
- Programs from npm, pip, cargo and the like go into the agents' home folder or the project, and stay.

## What stays

Projects, chats, harnesses with their logins, and the home folder stay when Sink is updated or the box restarted. Running commands and open shells end.

## Files and the graphics card of your computer

Agents see only what is in Sink. Whoever installed Sink can add one folder of the computer, only for reading, or an NVIDIA graphics card (not on a Mac). Both are settings of Docker, not of Sink: [the install guide](https://github.com/ThatMingo/Sink/blob/master/docs/INSTALL.md#let-agents-read-a-folder-of-your-computer) says how.

## The network

Agents reach web, HTTPS and SSH addresses on the public internet. They don't reach your home network or the server itself. To allow one address: Settings → **Network**, such as `192.168.1.20:8080`. Your own model servers need no entry there, because Sink asks them itself.

## After an update

"Sink is still starting" is normal for a few minutes, longest when there are programs on the list. You can write a message meanwhile and send it once the box is there. No reload is needed.

"The agents' box did not start" means it is still away after 6 minutes, or 12 with programs on the list. Restart the box **workspace** in Docker (in Dockhand, for example). If it still doesn't come, the log of that box says why.

## When it hangs

Settings → **Workspace** → **Restart Workspace**. It first shows what still runs there.

## When an agent did something you didn't ask for

A restart is not enough then. Follow the guide: Settings → **Workspace** → **Open the guide**.
