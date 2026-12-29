# M4 review for pull request 311

Compared 02d4a91 with e62febc on m4-check.

## Summary

I would hold 311 until the move instructions are corrected. The ordinary move and return worked with a sample project. A supported sign-in setup stopped the move entirely. The optional clean start can discard work. A failed return can leave a partly restored folder that blocks the next attempt.

The restart checks passed. This is a partial review. I did not establish that the wall withstands a hostile Workspace.

**The switch can't go ahead yet because the move can stop on valid old data and the recovery instructions can leave the owner stuck.**

## Fix before the switch

### 1. High · New in M4 · The move can reject a working Sink

The old stack accepts a sign-in secret in its settings. With that setting in place from the first start, Sink never needs to make the file that step 3 requires. See the old compose.playground.yaml line 191, server/src/config.ts lines 106–114, docs/DEPLOY.md lines 28–30 and docker/workspace-start.sh lines 13–17.

I started 02d4a91 with a made-up SINK_SESSION_SECRET of at least 16 characters, signed in, created a project and stopped the box. The project list and settings existed. The move exited with status 1 before making a backup. Its first file check failed. Starting the new Workspace with the old folder still present makes it refuse to start. The original data was intact.

**Smallest fix.** Check the exact old volume and its Sink folder before moving. Accept a saved project list or settings as evidence of an existing installation when the stack supplies the secret. Keep the same secret in the stack. Explain what to do if the check fails.

### 2. High · New in M4 · The empty-start shortcut can delete project work

The shortcut says projects stay. The main project folders do, but the volume it deletes also holds separate working copies made through Git. See docs/DEPLOY.md line 50, the old Dockerfile line 291, Dockerfile line 45 and compose.playground.yaml lines 140–143.

I made a Git project, added a worktree under the configured worktrees folder and wrote an unsaved file there. Git listed the file as untracked. After stopping the stack I checked both volumes. The only copy was under worktrees on the data volume. The projects volume had none. Deleting the data volume would discard that file.

**Smallest fix.** Remove the shortcut or limit it explicitly to throwing away all worktrees, home files, installed tools and harness data. Tell the owner to save unfinished work from those folders first.

### 3. High · New in M4 · A failed return blocks a second try

The return command creates the final folder before copying. See docs/DEPLOY.md lines 52–56. This failure also matters when restoring a separate backup.

I ran the copy with a 2 MiB sample file and a 1 MiB destination. It stopped with a full disk and left a 1 MiB file in the final folder. After reducing the space needed, the second attempt stopped at “File exists” before copying anything. The source was safe. Starting the old box at that point would give it incomplete data.

The forward move also promises too much at lines 32–37 and 48. I simulated interruption after deleting one file during the last removal step. There was no “Moved” message, yet that file was already gone from the source. Repeating step 3 replaced the full backup with one missing the file. The complete copy in Core still held it.

**Smallest fix.** Restore into a fresh temporary folder on the destination volume. Check the copy before renaming it to the final name. Keep the stack down on failure. Give a retry instruction that preserves the first complete backup and checks which copy is complete before repeating any removal. A missing success message does not establish that nothing changed.

## Can wait

### 4. Medium · New in M4 · An early Update can mix versions

docs/DEPLOY.md lines 61–67 promise the previous version if Update is pressed early. The publishing job gives Core the latest name first and Workspace second. See .github/workflows/image.yml lines 225–233 and compose.playground.yaml lines 32 and 111.

I gave the two local images different sample build labels. Both became healthy, the log warned about the mismatch and I could sign in and use a project. server/src/workspace/remote.ts lines 84–95 explain why. This proves that healthy boxes can have different labels. I did not observe a live publication or prove a failure between different releases.

**Smallest fix.** Remove the promise. Keep the instruction to wait for green. If Update was pressed early, redeploy both after green and check that the warning has gone.

## What users could do before M4

I confirmed no other loss in the features I exercised. The move and empty-start risks above affect existing installations. Coverage was incomplete, especially for real harnesses.

## What I tested

- Installed the existing dependencies, restored the changed lockfile, built Sink and passed type checking, lint and the formatting check. The Mac used Node 26.15.0. The Docker images used Node 24. The unit suite reported 1,294 passes, 82 skips and no failures.
- Used Chrome with two fresh fake Sinks on the Mac. All 12 Network checks and 10 Usage checks passed. **Test scope exception.** I ran the Usage test before noticing that it configures public addresses and requests a refresh (web/test/provider-plan-usage-browser.mjs lines 54–85 and 96–120). It attempted outside requests with made-up keys. I did not verify which requests reached those services. I used no owner account or real key.
- Built the old image and both new images on ARM. Used only named test volumes. With the default sign-in setup I skipped the move, saw Workspace refuse to start, stopped the stack, moved the data and repeated the move. The second attempt stopped safely. Both boxes then became healthy. I signed in and found the original project, returned to the old version, signed in and found it again. A full forward destination left the original file and archive intact.
- Killed Core with two Run commands active. One continued under the same process number. The other ended while Core was down and returned its text and exit code 3. After another normal Core restart the continuing command appeared once and Stop worked. Restarting Workspace ended a running command and the next command succeeded. The automated restart tests also covered Terminal typing, Test and Stop during shutdown.
- With sudo off, the Workspace service ran as the agents' user with no capabilities available and privilege gains disabled. Killing the internet gateway produced a stop message followed by a running message. A private stand-in model server appeared online and returned its model and 32,768-token context size without a cloud account.
- Removed the audit containers, networks, volumes and image tags. The final name checks were empty.

## Unproven

- I reviewed the separation settings and startup behavior. I did not run the 151-check script, which includes public destinations, or perform a hostile-service or root breakout assessment. I did not verify all browser content, gateway address and connection cases, startup timings or a server reboot. This report does not certify isolation.
- I used local Docker, not Dockhand, the real server or a live update. I simulated partial deletion and different build labels. I did not test a power failure or every instant around Stop.
- I compared the changes with the feature list and ran the unit suite. I did not repeat every workflow in both versions. Files and uploads, GitHub, Preview, dsh, harness installation and login, Server Stats, notifications, and end-to-end local model thinking, output limits, switching, compaction, tools, subagents and streaming still lack a full two-version comparison here. I did not use real accounts or the owner's model servers.

---

# After the review: what was done (Claude, 2026-12-22)

GPT's report above is unchanged. All four findings were right, and all four are fixed in pull request 311.

| Finding | What changed |
|---|---|
| 1. The move rejects a working Sink | It no longer asks for the secret file; it looks for the folder itself. A Sink with `SINK_SESSION_SECRET` in its settings moves. |
| 2. The empty start deletes unfinished work | It now removes only Sink's own folder, never the volume with the worktrees, home and tools. |
| 3. A failed return blocks the next try, and a move cut off while removing can replace the good backup | Both build and check the copy first. The original changes name in one step before it is removed, so a half-removed folder is never taken for the original. A second try carries on. |
| 4. Updating too early mixes versions | The promise is gone; the instructions say what to do. |

Found while fixing 3, and fixed too:
- The first version of these fixes still had the second half of finding 3: a second try could back up and copy a half-removed folder over the complete copy.
- The move could write over a new Sink that was already in use. An agent could cause that by making a folder named `sink` in its own box, because the instructions then said to run the move again. The move now stops, and replaces only when told to, keeping what it replaces.
- File names with spaces or quotes made the check of the copy compare nothing.
- The agents' box now also refuses to start beside what a cut-off move left (`/data/.sink-moved`), which still holds the secrets.

**Tested:** the exact text of `docs/DEPLOY.md` in Docker, 28 cases: the ordinary move and return, odd file names, a Sink without the secret file, the move cut off after every single step and in the middle of copying and removing, a damaged copy, a full disk, folders planted by an agent, a return cut off and tried again. Each compares every file, owner and permission.

**The Usage test that contacted a real service:** the fake Sink now answers for OpenCode itself. Checked by recording every outside address the fake Sink asks for during the test: none.

## The wall: the part GPT didn't do

Done by Claude on throwaway boxes with made-up secrets, as an agent and as root in the agents' box. **Nothing found that has to be fixed before the switch.**

- **Sink's pages** can't be reached from the agents' box, by name or by number, on any of its three ports. Only the model gateway and the internet gateway answer there. The model gateway refuses without a pass, and the internet gateway's own control page is refused.
- **The rules in the running internet gateway** were read back: Sink's own addresses are refused first, before anything the owner allows.
- **A hostile workspace service** (code read, not attacked live): Sink checks the size and shape of every answer and gives every call a time limit. Preview and dsh run on their own addresses, without Sink's sign-in.
- `.github/ci/two-boxes.mjs` tries about 90 more ways out, on every pull request.

Known and accepted:
- While Git talks to GitHub, a small server for it listens on the agents' network. It needs a random pass in its address, and the GitHub key stays in Sink's box. Agents share one user, so one agent could use another's pass while that Git command runs.
- A name the owner allows in Settings → Network is allowed wherever it leads, also to the VPS itself. It is meant for home servers. Sink's own box stays refused.

**Not tested:** flaws in Docker, Linux or Squid themselves, the VPS, Dockhand, and real accounts. This is one check by the side that also built the wall, not a certificate.
