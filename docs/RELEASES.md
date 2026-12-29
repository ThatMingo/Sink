# Releasing a version of Sink

A merged pull request is not a release. It changes only `edge`, the version for whoever wants every change at once. Everybody else gets what you release.

| Name of an image | What it is |
|---|---|
| `latest` | The newest release. What people get when they set nothing |
| `1.4.0` | That release, always the same |
| `edge` | The newest merge to `master`, checked but not released |
| `sha-1a2b3c4` | One merge, by its commit |

Which one a Sink runs: `SINK_VERSION` in its `.env` (in Dockhand: in the stack's environment).

## When to release

The owner doesn't have to keep track (agreed with the owner, 2026-12-29): agents collect the notes in [`changes/`](../changes/README.md), say when a release makes sense, and prepare it. The owner presses the button.

- **Right away:** something is broken for people, work could get lost, or it is about security.
- **About once a week:** small fixes, collected.
- **When it is ready:** a new feature worth showing.

**First a day at the owner's:** the owner's own Sink runs `edge`, so it gets every merge first. What ran well there for about a day can go out. Only "right away" doesn't wait. The button always takes everything merged so far, so on that last day merge nothing else but the pull request with the version.

## The steps

1. **An agent prepares the next version** when it is time, or when you ask: "Prepare the next release of Sink, see `docs/RELEASES.md`." It opens a pull request with the number and the notes.
2. **Read the notes in it** (`CHANGELOG.md`). Everybody sees them. Merge it when they are right.
3. **Wait for two green ticks** on `master`: **Checks** and **Docker image**.
4. **Press the button:** on GitHub, **Actions** → **Release** → **Run workflow** → **Run workflow**. With **Only check** ticked it says whether everything is ready and publishes nothing.
5. When it is green, the release is out. Within about a day, every Sink with an older version says so.

The button takes the newest commit on `master`. It builds nothing: it gives the images that were already checked their number. If something is missing, it stops before it changes anything and says why.

**If it stops halfway,** run it again. Giving an image the same name twice does no harm, and nobody is told before the last step.

**A release has a bad fault?** Don't delete it: people may run it already. Fix the fault and release the next number. Until then, people can go back ([`KEEP-RUNNING.md`](KEEP-RUNNING.md), "Go back to an older version").

## For the agent that prepares a release

1. **Choose the number** ([semantic versioning](https://semver.org)), compared with the newest release.

   **Before 1.0.0** (owner, 2026-12-29: the first public version is 0.1.0). The 0 in front says "early, use it, but expect faults and changes":
   - last number up (`0.1.0` → `0.1.1`): only faults fixed;
   - middle number up (`0.1.1` → `0.2.0`): something new, or something people must do by hand when they update, or something they used is gone. Say in the notes what to do. After `0.9.0` comes `0.10.0`, not `1.0.0`.
   - `1.0.0` only when the owner says that Sink is solid.

   **From 1.0.0 on:**
   - last number up (`1.4.0` → `1.4.1`): only faults fixed;
   - middle number up (`1.4.0` → `1.5.0`): something new;
   - first number up (`1.4.0` → `2.0.0`): people must do something by hand when they update, or something they used is gone. Say in the notes what to do.
2. **Set it:** `npm version 1.5.0 --no-git-tag-version` in the repository's main folder. Only that `package.json` counts; the numbers in `server/`, `web/`, `shared/` and `workspace/` mean nothing.
3. **Write the notes** in `CHANGELOG.md`, under a new heading `## 1.5.0` above the older ones. Take them from the files in [`changes/`](../changes/README.md), and delete those files in the same pull request, all but its `README.md`. Then check that nothing is missing. GitHub lists what was merged since the last release:

   ```sh
   gh api repos/ThatMingo/Sink/releases/generate-notes -f tag_name=v1.5.0 -f target_commitish=master --jq .body
   ```

   Write for people who use Sink, not for programmers: what they notice, the most important first, short sentences. Leave out what nobody notices. Links must be whole (`https://…`), because the notes are also shown on the release's page, where GitHub adds the full list of pull requests below them by itself.
4. **Open the pull request.** Never press the button yourself, and never make a release or a tag another way.
