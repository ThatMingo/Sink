# The move to the public repository: exact steps for the owner

**Done on 2026-12-29,** all six parts. Kept as a record; nothing here is left to do. What went differently: "What we learned" at the end of part 6.

Written on 2026-12-29. Do the steps in this order, one at a time. Everything happens on GitHub's website, except parts 5 and 6. About 45 minutes, most of it waiting.

**What happens:** the repository of today becomes a private archive with a new name. A new, public one takes the name **Sink**. It starts with today's files and one single commit, so nothing of the old history is in it.

**Your own Sink keeps running the whole time.** Your chats, projects, settings and logins are on your server, not on GitHub, and no step touches them.

**Until part 5, don't press redeploy or sync in Dockhand, also not after the merge,** and if it syncs by itself, turn that off first. In between there is a time without images to download.

## 1. Before you start

1. Every pull request you want in the first public version is merged. The one named **The last round before Sink is public** (488) is the last.
2. After that merge, **Checks** and **Docker image** turn red on `master`. That is expected: they now ask for GitHub's own machines, and those don't start for your private repository. They work once the repository is public.
3. No agent is still working on Sink. Work that isn't merged stays behind in the old repository.

## 2. Turn the old repository into the archive, and make the new one

1. Open <https://github.com/ThatMingo/Sink/settings>. At **Repository name**, write `Sink-private` and press **Rename**.
2. On the same page, a little below the name, tick **Template repository**.
3. Click **Code** (top left) to go back to the files. Click the green **Use this template**, then **Create a new repository**.
4. Fill in:
   - **Include all branches:** leave it **off**. This matters: the other branches hold the old history.
   - **Repository name:** `Sink`
   - **Description:** for example "Run coding agents in your browser, on your own server."
   - **Private.** Not public yet.
5. Press **Create repository**. After a moment you see the same files, and "1 commit" above them.
6. **Stop here and tell Claude "the new repository is there".** Claude looks through it once more for private things before anyone else can see it. If Claude can't open it: your GitHub picture → **Settings** → **Applications** → **Claude** → **Configure**, and allow the new repository.

## 3. Remove the old images

The old images belong to the old repository. The new one can't publish under the same names while they exist, and they were made before the cleanup.

1. Open <https://github.com/ThatMingo?tab=packages>.
2. Click **sink** → **Package settings** (right side) → at the very bottom **Delete this package**. Type the name it asks for and confirm.
3. The same for **sink-workspace** and **sink-https**, and for any other package there whose name starts with "sink".

**What this costs:** your running Sink isn't affected, because it has its own copy. But your server can't download Sink again until the new images are there (part 4), and going back to a version from before the move no longer works after that. GitHub can bring a deleted package back for 30 days, but only as long as no new one has the same name.

## 4. Make it public

1. Open <https://github.com/ThatMingo/Sink/settings>. At the very bottom, **Danger Zone** → **Change visibility** → **Change to public**, and confirm. **From this moment everyone can see it.** It can be made private again, but what somebody copied meanwhile stays copied.
2. **Settings** → **Actions** → **General**. At "Approval for running fork pull request workflows from contributors", choose **Require approval for all external contributors** and press **Save**. Now nothing a stranger sends runs before you press a button, and then only on GitHub's machines.
3. On the same page under **Runners**: the list must be empty. Never add your VPS or your mini PC there.
4. **Settings** → **Rules** → **Rulesets** → **New ruleset** → **New branch ruleset**. Name it `master`, set **Enforcement status** to **Active**, and at **Target branches** add **Include default branch**. Tick **Restrict deletions**, **Block force pushes** and **Require a pull request before merging** (required approvals: 0, because you can't approve your own). **Create**. Now nobody, no agent either, can change `master` without a pull request.
5. **Settings** → **General** → tick **Automatically delete head branches**.
6. **Settings** → **Advanced Security** (on the left, under "Security and quality") → next to **Private vulnerability reporting** press **Enable**. Now a stranger can tell you about a security problem without everyone reading it. Then open <https://github.com/ThatMingo/Sink/issues/new/choose>: it must show two forms and "A security problem".
7. **Actions** (top) → **Docker image** (left) → **Run workflow** → the green **Run workflow**. Then the same for **Checks** and **Browser tests**.
8. Wait until all three have a green tick. If one is red, stop and tell Claude: this is the first time they run on GitHub's machines, so a small fix may be needed. Your own Sink still runs as before.
9. Open <https://github.com/ThatMingo?tab=packages> again. **sink**, **sink-workspace** and **sink-https** must be there and say **Public**. If one says Private: click it → **Package settings** → **Change visibility** → **Public**. Then open the same address in a private browser window, where you aren't signed in: all three must still be listed.
10. **Make the first release, 0.1.0:** **Actions** → **Release** → **Run workflow**, tick **Only check**, and run it. It publishes nothing and says whether all is ready. When it is green, run it again **without** the tick. The install guide works for others only after this. More about releases: [`docs/RELEASES.md`](../RELEASES.md).
11. **Tell Claude "the release is out".** Claude then installs like a stranger, without any login: it downloads the compose file and all three images, for both kinds of processor, by the words of the install guide. Share the link to Sink only after Claude says that this worked.

## 5. Your own Sink

The address of the repository and the names of the images are the same as before, so your stack in Dockhand stays, with one new setting. **Don't delete it and don't make a new one:** a new stack starts empty.

1. In Dockhand, open the Sink stack's environment and add `SINK_VERSION` with the value `edge`. If `SINK_IMAGE`, `SINK_WORKSPACE_IMAGE` or `SINK_HTTPS_IMAGE` is there, remove it. Then your Sink keeps getting every merge. Without the setting it would only get releases.
2. **Sync** and **redeploy** the stack, as for every update.
3. Open Sink. Your chats and projects are there. At this first start Sink downloads a small library from Anthropic for Claude Code (about 2 MB). Until it is there, Claude Code can say "Not ready" in Settings → **Harnesses**, normally for less than a minute.
4. **If the sync shows an error** (such as "unrelated histories" or "can't fast-forward"): Dockhand still has its old copy of the repository, and the new one starts from zero. Change nothing, and send Claude the message. We couldn't find out beforehand how Dockhand handles this.
5. **If it says "denied" or "unauthorized":** Dockhand → **Settings** → **Registries**: remove the login for `ghcr.io`. Public images need none. Dockhand keeps a second copy of that login in its own container, and still sends it. So also type this in the server's Terminal (`dockhand` is the name of Dockhand's container), and sync again:

   ```sh
   docker exec dockhand docker --config /home/dockhand/.docker logout ghcr.io
   ```

   When all works, you can do the same anyway, and only then delete the login's token on GitHub (**Settings** → **Developer settings** → **Personal access tokens**).

From now on an update works as before: merge, wait for the green tick, redeploy.

## 6. Switch off what is no longer needed

**The two runners** (the programs on your VPS and on the mini PC that did GitHub's work). Do this **before** archiving the old repository:

1. Open <https://github.com/ThatMingo/Sink-private/settings/actions/runners>. Click the runner of the VPS → **Remove**. GitHub shows a command that starts with `./config.sh remove --token`. Leave the page open.
2. Log in to the VPS with Terminal, as always, and type these one at a time. In the third line, put GitHub's command between `&&` and the last `'`:

   ```sh
   sudo bash -c 'cd /home/github-runner/actions-runner && ./svc.sh stop'
   sudo bash -c 'cd /home/github-runner/actions-runner && ./svc.sh uninstall'
   sudo -iu github-runner bash -c 'cd actions-runner && PUT-GITHUBS-COMMAND-HERE'
   sudo -iu github-runner docker buildx rm sink-builder
   sudo userdel --remove github-runner
   ```

   The fourth line also frees the disk space of the old builds. None of them touches your Sink.
3. The same for the other runner, on the mini PC.

**The old repository:** <https://github.com/ThatMingo/Sink-private/settings> → at the very bottom **Archive this repository**. It stays private and readable, and its nightly checks stop. Don't delete it: the whole history is only there.

**The Sink folder on your Mac** (the one you use with Codex) still belongs to the old repository. **Never push from it again:** that would send the old history to the public one. Rename the folder to `Sink-old`. Then open Terminal in the folder where it lies and type:

```sh
git -C Sink-old remote set-url origin https://github.com/ThatMingo/Sink-private.git
git clone https://github.com/ThatMingo/Sink.git
```

The first line makes the old folder point at the private archive, so a push by mistake can't reach the public one. The second makes a fresh folder **Sink**. Open that one in Codex from now on.

**Agents' chats from before the move** have the old history too. Start a new thread for new work on Sink; don't let an old one push.

### What we learned

- **GitHub's `./config.sh remove` answered 404.** Most likely the runner still had the repository's old address, which now belongs to the new one. **Force remove** on GitHub's page of runners took it off the list instead.
- **Never stop programs by their user's number on a machine with Docker.** The runner's user had the number 1001, and so do programs inside Sink's box. To the machine they look like the same user, so "end everything of this user" (`pkill -u`, `killall -u`) would have stopped the real Sink too. Look at each program first (`ps -o pid,user,cgroup,args`): one in a box has `docker` in its `cgroup`.
- **The sync in Dockhand worked** although the repository started anew.
- **A deleted token still stopped the download.** With the token gone and `ghcr.io` removed under **Registries**, the sync said "denied", although the images are public: Dockhand still sent the copy of the login in its container (`/home/dockhand/.docker/config.json`). The command in part 5, step 5 fixed it. The repository is read without a login now too.
- **The browser tests started by hand are all of them,** about 20 minutes, not the few of a pull request.

## If you change your mind

Up to part 4, step 1, nothing is public. Delete the new repository, rename `Sink-private` back to `Sink`, and undo the last merge (Claude does that), and all is as before. The packages can be restored for 30 days.

## What was looked up (2026-12-29)

- A repository made from a template starts with a single commit, and only the default branch is copied unless "Include all branches" is on ([GitHub](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-repository-from-a-template)).
- After a rename GitHub sends the old address on to the new name, until a new repository takes the old name ([GitHub](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)).
- Deleting and restoring packages: [GitHub](https://docs.github.com/en/packages/learn-github-packages/deleting-and-restoring-a-package). A package first published by a workflow takes over the visibility of its repository ([GitHub](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions)), which is why the first images are built after the repository is public. Another page of GitHub's says new packages are private at first, so part 4 has you look.
- Issues can't move from a private to a public repository ([GitHub](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository)). The open ones are copied in [`OLD-ISSUES.md`](OLD-ISSUES.md).
- Reporting a security problem privately is offered only for public repositories ([GitHub](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository)), so it is switched on after the move.
- Not tried: these steps as a whole. Button names can differ a little from what is written here.
