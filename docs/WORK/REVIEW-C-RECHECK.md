# Review C recheck at 8e6c0ba

## Summary

I checked the 33 requested items at 8e6c0ba against the guides, the spec and the changes since 767410a. The backup and restore checks passed. The two installations stayed separate after following the guide. One reply was lost twice in a repeatable test. The other new problems I found affect tests on this Mac.

**M6 can't yet be closed because Sink can stop saving a finished reply when it temporarily loses access to the chat folder.**

## Results

[tried] includes existing tests. [read] means I checked the guide or code. Fixed includes B13, which needed no change. I found no other loss of a feature in the areas checked.

| Item | Result | Evidence | What I found |
| --- | --- | --- | --- |
| A1 | Fixed | [tried] | All three archives must pass before restore starts. See the Mac test problem below. |
| A2 | Fixed | [tried] | The second folder showed the first folder twice and all four volumes. Guide tests check the warning. |
| A3 | Fixed | [read] | Install and help now show the Mac address from Docker and the Linux difference. A guide test checks the address. |
| A4 | Fixed | [tried] | The Git test checks whether the second spelling exists before creating it. The test reached the Git operations. |
| A5 | Fixed | [read] | The guide explains the Debian list at startup and when it is off. No wording test found. |
| B1 | Fixed | [tried] | With both boxes gone the four volumes still showed up, and the guide listed the sample project. A guide test checks both lists. |
| B2 | Fixed | [read] | Install rules out a final backslash and a single quote and explains why quotes matter. No password example test found. |
| B3 | Fixed | [tried] | All eight Chrome checks passed, including a failed logout, a successful logout, reload and signing in again. |
| B4 | Fixed | [read] | Install explains who sees the page and warns about Linux firewall limits. No wording test found. |
| B5 | Fixed | [read] | Claude Code’s Default now says most commands, and Chat help explains the exceptions. No matching wording test found. |
| B6 | Fixed | [tried] | Both running boxes had the tested limit of five 10 MB log files each. Older logs roll off. |
| B7 | Fixed | [tried] | The settings and override files matched their copies. The guide and its test cover moving the override to a new computer. |
| B8 | Fixed | [tried] | The required volumes help appeared. The guide test checks that an error never means the name is free. |
| B9 | Fixed | [read] | Both Provider paths now end with Add provider and the guide covers Name and device code authorization. No full wording test found. |
| B10 | Fixed | [read] | Phone help adds the server contact to the iPhone requirements. No test found for all three instructions. |
| B11 | Fixed | [tried] | Chrome checked Uninstall. I read the updated help for updates, hover, Close, Delete and missing folders. |
| B12 | Fixed | [tried] | Control+C left both boxes stopped as warned. Start brought them back. No interruption test found in the suite. |
| B13 | Fixed | [read] | Already covered by the custom build policy and a fresh base on rebuild. No automated update check found. |
| C1 | Fixed | [tried] | Fetch, Pull and Push use the saved permission and matching addresses. The existing Git tests passed for allowed, other and changed destinations. |
| D1 | Fixed | [tried] | Startup tests cover repairing file access and naming an unreadable file when startup has to stop. |
| D2 | Fixed | [tried] | Tests cover unreadable chats and damaged lists. Cleanup checks drafts and kept chats too, and waits a week. |
| D3 | Fixed | [tried] | The tests confirm that unreadable lists cannot be replaced by a save for another project. |
| D4 | Fixed | [tried] | Failed saves leave the previous values in use. Tests cover a later save and reopening Sink. |
| D5 | Fixed | [tried] | Bad entries are set aside with a copy and warning. Tests cover drafts, chats and projects. |
| D6 | Fixed | [tried] | Chrome lost confirmations for new and existing chats and the queue. Each retry counted once and deliberate repeats still worked. |
| D7 | Partly fixed | [tried] | The full-disk test passed, but the retry lost the answer when the folder became inaccessible. See finding 1. |
| D8 | Fixed | [tried] | Tests left undeletable copies listed, reported the failure and removed the other copies. |
| D9 | Fixed | [tried] | Tests confirm the damaged sign-in file stays intact and the startup message explains recovery. |
| D10 | Fixed | [tried] | Tests interrupted removal and reopening at different saves. Sink writes the kept chats and draft first and settles duplicates on startup. |
| D11 | Fixed | [tried] | Tests check the saved size before a damaged attachment can be returned as complete. |
| D12 | Fixed | [tried] | Chrome kept the refused Test command in the dialog, showed a failed Stop and accepted both retries. |
| D13 | Fixed | [tried] | Chrome warned about the unsaved draft, asked before closing and cleared the warning after saving worked again. |
| D16 | Fixed | [tried] | Both files reached disk after rapid edits. Chrome showed a failed save and recovered. Unit tests cover outside edits and Discard. |

## New findings

### Fix before M6 closes

#### 1. High · D7 · A finished reply can disappear after a failed retry [tried]

The answer appeared with an unsaved warning. Sink stopped trying while the chat file was still there. After access returned, reopening the saved chat showed an interrupted answer with no text. I repeated this twice using the real saving code and a fake agent.

1. In a disposable chat, hold the agent’s reply until the first part of the chat has reached disk.
2. Make just that chat file read-only. Let the agent finish. Check that the reply and the warning are present. Retry once with the file still read-only. Sink correctly keeps waiting.
3. For the next retry, take away permission to look inside the sessions folder. Leave the file in place. I used the same immediate retry as the disk-full test.
4. Restore access to both, retry and reopen the saved chat. The reply is empty. Repeat with the folder accessible throughout and the reply comes back complete.

**Cause and smallest repair.** At `server/src/store.ts:1558–1566`, Sink treats a failed file lookup as proof the chat was deleted. It drops the waiting answer. `server/src/save-later.ts:30–38` then counts the retry as successful and `server/src/sessions/send.ts:641–645` clears the warning. Keep waiting on a lookup error. Drop the reply only after a successful save or a confirmed deletion. Check the same distinction when reading and starting a chat copy in `server/src/data-files.ts:262–265,282–303`. I proved the loss on retry only.

Add the two cases above beside `server/test/full-disk-chat.test.ts:85`. That test covers a full disk and a partial write while the folder stays accessible. It passed.

### Can wait

#### 2. Low · Two backup tests reject their own sample on this Mac [tried]

Run the whole-backup and failed-restore checks in `server/test/guides.test.ts:79–85,118–157`. The Mac archive maker adds padding when the stand-in writes straight to a file. The check reports extra bytes and stops before restore. The bad-backup cases can then pass for the wrong reason too. I repeated the stand-in separately to see the hidden error. Packing first and compressing separately passed. Change only the stand-in to do that, checking both steps. Keep the real guide checks intact.

#### 3. Low · Seven tests and one browser check can start in the wrong folder [tried]

Run the tests with the Mac’s usual temporary folder, then repeat the failures with its full resolved location. The project opener rejected the short spelling before the checks reached Storage, saving replies or refusing a project change. All seven passed with the full location. The browser check also failed to open its intended project with the short spelling and passed twice with the full one.

Resolve the temporary folder once in `server/test/test-helpers.ts:94–96` and `web/test/save-failures-browser.mjs:37–39`, as in `server/test/project-moves.test.ts:15`. Check the project opened before clicking Save. Leave Sink’s project checks alone. The affected unit cases start at `deleting-truthfully.test.ts:116,144`, `full-disk-chat.test.ts:56` and `saved-files.test.ts:195` in server/test.

## Local models

I found no change to local model choices, controls or requests in these fixes. The reply loss above affects the shared chat copy, including chats with a local model. I used no real model or account.

## What I tested

- [tried] Both images built from the requested commit. In zsh I backed up a project, a home file and a 17-minute setting. I changed both files and set 23 minutes. With the project archive missing, then cut to 100 bytes, all three changes stayed and both boxes kept running. Restoring the complete backup returned both originals and 17 minutes.
- [tried] Control+C during backup produced no success message. Restore refused that incomplete folder. Control+C during restore left both boxes stopped with no success message. Repeating restore brought back the originals and a 32 MB file whose contents matched the backup.
- [tried] The same-name check caught the live pair and later the volumes alone. After giving the second copy its own name and ports, its projects folder was empty and the first copy retained both files.
- [tried] Chrome passed 8 logout checks, the chat and draft script, and 15 Test and Code Editor checks. The two typing actions began 81 milliseconds apart. Both files changed on disk.
- [tried] Install and build passed. The lockfile stayed unchanged. The full run on Node 26 counted 1,889 tests, with 1,793 passed, 84 skipped by the suite and 12 failed. I reran only those 12 on Node 24 with a resolved temporary folder. Eight passed. Two of the four remaining failures are in finding 2.
- [tried] Formatting passed. Lint found 61 errors, all in earlier browser output outside the repository’s tracked files. It passed with that output excluded. No code, tests or existing guides changed.
- [tried] I stopped the fake server and removed my named Docker boxes, volumes, networks and images. Comparing all five Docker lists before and after, all 39 original entries outside the agreed exclusion matched. No test resources remained in those lists.

## Unproven

- The other two repeat failures were a closed connection at `server/test/agent-door.test.ts:112` and a help-folder check at `server/test/helper-chats.test.ts:134`. The latter expects a path without spaces, although the correct help folder appeared in the answer. I found no link between these failures and the fixes reviewed here.
- I checked B13 by reading the recipe at `docs/KEEP-RUNNING.md:233–244`. It selects a local build and asks for a fresh base. I left out the download step as requested, so I did not independently verify the registry traffic.
- I did not try a second physical computer, an old Compose installation, Linux firewall rules, a real phone alert, a real GitHub login or a real full disk. File access failures were real in the D7 follow-up. Disk-full errors were simulated. I did not check whether a harness could recover a missing reply from its own history.
