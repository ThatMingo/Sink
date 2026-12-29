# Review C, second half: the network wall

26 December 2026 · `master` at `767410a` · by Claude, in a session that did not do the audit of 24 December.
The check itself changed no code. This covers Part 2 of Review C (points A to F) and the question about faked headers from Part 1.

Marks: **[tried]** I ran it. **[read]** I only read the code. **[not possible here]** this computer could not do it.

## Summary

The wall between the boxes held. As a normal agent and as root, nothing in the agents' box reached Sink's pages, its keys, the server itself, a home address or the cloud's secret address. Faked visitor headers gained nothing. Nobody else can take over the GitHub setup.

One thing is wrong, and it is not in the wall but in the Git Panel. When you press Fetch, Pull or Push, Sink uses your GitHub login for **every** GitHub remote in the project, also for one an agent added and you never allowed. So an agent can read and change another private repository of yours. It needs one press from you, and the repository must be one that your Sink app may use on GitHub.

**Finding 1 has to be fixed before M6 closes.** The other five can wait.

**Update, 26 December 2026:** the owner chose the fix below for finding 1, and it is built in this same pull request. The text of finding 1 describes how it was before.

## Fix before M6 closes

### 1. High · Fetch, Pull and Push lend your GitHub login to remotes you did not allow [tried]

**What you would notice.** Nothing. The Git Panel even says "Agents can't push here yet" beside such a remote.

**How it goes.** An agent runs `git remote add x https://github.com/you/other-private.git`. That is allowed and gives it nothing yet. Later you press **Fetch**.

- **Reading.** Fetch asks all remotes, so the other repository's files land in the project, where every agent can read them (test P1).
- **Writing.** Pull and Push also run the project's Git hooks, which an agent can write. A hook that runs during your Push pushed a new branch to the other repository (test P2). By reading, an agent could also do it without a hook, while the action runs: the short-lived address is in the settings of Git's own process, and all agents share one user.

The login itself never gets out. But Sink asks GitHub for the right to change workflows too, so writing to a repository can also mean reaching the secrets in its GitHub Actions.

**Why.** `server/src/routes/git.ts`, `runGitNetworkAction`, hands over every GitHub address that the project's Git settings name. Agents can write those settings. `withGitHubTransport` (`server/src/github-git.ts`) then opens all of them. The agents' own way (`agent-git.ts`) does check what you allowed. `GIT.md` says agents reach GitHub "only for the project's agent remotes". The audit of 24 December looked at this address and judged that an agent "could only drive it as `git` already can". That missed this.

**Other places of the same kind.** `withGitHubTransport` is used in one more place, Clone. That one is fine: it gets only the address you typed.

**Smallest fix.** Give the login only to remotes that are allowed and still fit (`agentRemotes.find` and `fits`, as the Git Panel already does for its mark). I tried this for a moment: P1 and P2 then pass. I took it out again.

**What it costs.** A GitHub remote you added in the Terminal, or before Sink had "Allow agents", needs one press on **Allow agents** before Fetch, Pull and Push use your login there. The message must say so. This also changes one line in `GIT.md`, so the owner decides.

## Can wait

### 2. Medium · An odd file in a project can stop Sink from opening files [tried]

A program can make a "named pipe": it looks like a file, but opening it waits forever. I made eight of them with picture names and asked Sink for them, as its preview does. After that a normal file in the same project no longer opened, also not when I asked again later. Sink's page itself went on, and Docker still called both boxes healthy. Restarting the agents' box should end it [read].

It is no way out of the box, and Git can't bring such a file along with a repository. So it takes an agent that already runs.

**Cause.** `workspace/src/files.ts:170` opens the file first and only then looks whether it is a plain one. **Smallest fix.** Open it with `O_NONBLOCK`, so that it never waits. The check behind it then refuses it.

### 3. Low · After Remove, the GitHub login can come back by itself [tried with a stand-in for GitHub]

- **By another web page.** The address `/api/github/app/installed` starts a login at a plain visit, from any page (test P6). GitHub may then send the browser straight back without asking, if you approved the app before. I could not check that with the real GitHub. It logs in your own account, never a stranger's. But agents then have their allowed remotes again, although you had removed the login.
- **By bad timing.** Remove, pressed while a login is being finished in another tab, is undone a moment later (test B5).

**Places.** `server/src/routes/auth.ts` (`/github/app/installed`) and `server/src/github.ts` (`complete`, `remove`). **Smallest fix.** Let that address start a login only shortly after this user really made the app here, and let `remove` cancel a login that is being finished.

### 4. Low · "Allow agents" allows what is there now, not what you saw [tried]

The button sends only the remote's name. If an agent changes the address between your look and your press, Sink allows the new address (test P3). The moment is short, because the Git Panel updates by itself. **Smallest fix.** Send the shown address along, and refuse when it is no longer the same (`server/src/routes/git.ts`, `allow-agents`).

### 5. Low · Some long answers hold Sink up for seconds [tried on the functions alone]

- **Text of a tool.** Sink looks for pictures in the output each time a chat opens. Text made for it takes about 1 second for each MB. I found no size limit on the way there, but did not send such a text through a real agent. `server/src/embedded-files.ts:44` (`LONG_BASE64`).
- **Numbers of a model server.** A 3 MB answer with 200,000 numbers takes 2 seconds, and Server Stats asks every second while it shows. Only your own model server could do that. `flattenFields` in `shared/src/inference.ts` stops at 400 numbers, but still walks through all the others.

**Smallest fix.** Look for long picture data in one pass, and leave the loop at 400.

### 6. Low · Two sentences are missing in the guides [one tried, one read]

- **An extra network breaks the wall without a word [tried].** Someone who gives the `workspace` box a second network in `compose.override.yaml`, for a database say, opens the server and the internet to agents past Sink. Both boxes say healthy. **Fix.** One sentence beside "An agents' box of your own" in `KEEP-RUNNING.md`: never add a network to `workspace`; use Settings → Network.
- **IPv6 [read].** The guide asks only for the server's IPv4 address. If the server also has a public IPv6 address and Docker's IPv6 is on (it is off unless someone turns it on), agents could reach the server's own programs through a name that leads there. **Fix.** One sentence beside `SINK_HOST_ADDRESSES` in `INSTALL.md`. The setting already takes IPv6.

## Point by point

| Point | Result | How |
|---|---|---|
| **A. GitHub for agents** | **Finding 1**, and 4. The agents' own way held: capital letters, `.git` twice, encoded and doubled slashes, `..`, other hosts in the address, LFS and changed addresses never got the login for another repository. It ended at once after Remove on the remote and after logout. | Tried, with the real Git and a stand-in for GitHub. Redirects by the existing tests, submodules only read. |
| **B. Set up GitHub** | Finding 3. A second person can't finish, reuse or replace a setup. Two at the same moment leave one app. A setup that breaks off leaves nothing. The app's private key is never kept. | Tried, with a stand-in |
| **C. Answers of providers and model servers** | Finding 5. The key never went to another address: not by a redirect, a "next page" link, a model's own address or a numbers address elsewhere. A key sent back in an error was cut out. An endless answer was stopped after 0.2 seconds, a list of 300,000 models at 20,000. A llama-swap server can name another port on its own computer, and Sink asks there without the key. That is as built. | Tried, with hostile stand-ins |
| **D. Files, pictures, PDFs, downloads** | Finding 2. Web pages and SVG never open as part of Sink, also not disguised as a picture or PDF. Links out of the project are refused. Odd file names can't add headers. Without signing in, only Sink's own web files are there. | Tried on the real two boxes. The PDF and Word views only read. |
| **E. A stranger's settings** | Finding 6. Details below. | Tried on the real two boxes. IPv6 and an own image only read. |
| **F. Added agents** | They get nothing the built-in ones don't. Their pass for models is for one provider only. Their Git, their way to ask others and their environment are the same. | Read, and the existing tests for added agents ran. Antigravity itself was not run. |

**The settings under E [tried].**

| Setting | What happened |
|---|---|
| `SINK_HOST_ADDRESSES` missing | Agents reach the server's public address on ports 80, 443 and 22. The guide says so, and Settings → Network warns. |
| `SINK_HOST_ADDRESSES` right | Refused, also for root |
| A name in it, or an address with a port | Sink does not start and says which word is wrong |
| `SINK_WORKSPACE_SUDO=off` | No program that Sink starts can become root, and the wall holds |
| `SINK_WORKSPACE_SUDO=OFF` | The agents' box does not start and says why |
| An older compose file (from commit `9c7d493`) with the new images | Works, the wall holds |
| The agents' network opened to the internet | Docker refuses it. When I forced it, Sink did not start and said why. |

**Not tried:** a compose file that is newer than the images, or two boxes of different versions.

## Faked visitor headers [tried, with a real Caddy 2 set up as in the guide]

| Question | Answer |
|---|---|
| New faked addresses to get around the wrong-password limit | No. Five tries, then a wait. Caddy replaces the faked address. |
| Another name in `X-Forwarded-Host` or `Host` to get around the allowed names | No. Caddy replaces the first. For a wrong `Host`, Caddy sends an empty page and Sink never sees it. |
| Another website changing something with your sign-in | No, refused with 403 |
| The cookie | Marked Secure and HttpOnly, also with a faked `X-Forwarded-Proto` |
| Without `SINK_TRUST_PROXY` | Faked addresses are ignored, five tries, then a wait |

**One thing to know.** With `SINK_TRUST_PROXY` on, whoever can reach Sink's own port past Caddy can fake addresses. The limit for all addresses together still stopped it after 100 wrong passwords in an hour. The guide closes that port to everyone but the server itself, so this is no finding. The same limit has a price: a stranger with many addresses can make new sign-ins wait. Devices that are signed in keep working [read].

## What I could not do here

- **This computer has no IPv6 and an older kind of control groups.** So I started the agents' box without that check. The existing two-box check ran for 150 seconds before my time limit ended it. Its failures all came from this computer: no IPv6, control groups, its own certificates on the way to the internet, and file rights in my copy of the code. It did not get to its last parts (an agent asks for a program, Restart Workspace, sudo off, old data). GitHub ran the whole check for this same commit, and it passed.
- **Still needs the two-box check on GitHub, or a real server:** IPv6 switched on. Nobody has tried that yet.
- **The real GitHub, real accounts and real harnesses** were not used.
- The other parts of Review C (typical mistakes while installing, a backup that breaks off, the Linux parts) are not covered here.

Checked against commit `767410a`. 176 existing tests near these parts ran and passed. I did not run all of `npm test`. How to repeat it: `docs/WORK/review-wall-2026-12-26/README.md`.
