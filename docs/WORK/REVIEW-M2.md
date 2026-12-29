# Sink M2 review

## When M2 closes (owner, 2026-12-18)

M2 closes when a review finds **no lost edits** and **no program left running** after Stop, Terminal close or shutdown.

These don't keep M2 open; they go on the "Parked for later" list in SINK-STATUS.md:

- false warnings (Stop says a program may still run when it ended),
- Mac-only quirks,
- the accepted immediate-exit launcher limit on a Mac (fourth check).

The real fix for stopping programs is M4: agents run in their own container, and stopping the container stops everything in it.

**Sixth check's findings (after #250):** both are fixed on the branch after #251. Stop now asks the system about the one process after the forced stop instead of reading the whole list, and says "may still run" only when even that can't be answered. The two Mac tests now ask `ps` whether the process ended.

## Status after #253 (master 22a5b86)

**M2 is closed under the owner’s criteria.** I reviewed all six files in #253 line by line. I found no lost edits and no program left running outside the accepted Mac launcher limit.

### Verified on Mac

- **Saves and copies.** Exactly one save succeeded in each of 120 simultaneous pairs. The file always held the winning edit. I checked the file number before every pair, with 30 pairs each for the same path, a folder link, a case change and `σ.txt` versus `ς.txt`. Both refused copies of read-only `Docs` into a folder containing `docs` left the contents intact and no hidden duplicates.
- **Stop on one program.** In all three trials with the process list unavailable for 1.4 seconds just after the forced stop, the program was gone before Sink reported success. No false warning appeared. All three trials with a 400 ms outage during the forced stop also passed.
- **Both previously failing Mac tests passed** in the full run and in isolation. I repeated their setup and confirmed with the Mac’s process list that the selected program had ended while its parent still held its number. During the longer outage, Sink warned while the program was still running and stopped it when the list returned.
- **Run, Test, Terminal and shutdown.** Run, Test and both manual and idle Terminal closure stopped known background programs with the list available and after a 400 ms outage. All four warned during a longer outage and stopped the programs when the list returned. Workspace shutdown also stopped a known background program.

### Already parked

On Mac, when the launcher exited immediately, the separate background program survived all four actions and three direct shutdowns. This is the documented exception. I cleaned up the test programs.

Apple silicon Mac, Node 26.15.0. Build, types and lint passed. Unit tests passed 971, failed 0 and skipped 78. All five individual Stop tests passed again in isolation. I tested the actions directly. Docker was unavailable. No Linux, VPS, real harness, browser or phone run.

**Is M2 closed? Yes.**

## Status after #250 (master 9ef1f23)

**Keep M2 open.** Both fifth-review failures are fixed. I reviewed #250 line by line and found two new problems. Neither left a selected program running.

### Medium

- **Stop can say an ended program still runs.** I made the process list unavailable for 1.4 seconds immediately after the forced stop. In all three trials, the selected program was already gone when Workspace answered “it was stopped by force, but still runs”. The final check waits one second and treats a missing list as proof the program is running. Check whether it has ended and report uncertainty if that cannot be confirmed. See workspace/src/programs/registry.ts:473–479.

### Low

- **Two new Stop tests fail on Mac.** Both failed in the full run and again in isolation. I repeated their setup and checked the system’s process list. After the brief outage, the selected program had ended by the time Stop answered. After the longer outage, it ended once the list came back. In both cases the parent kept the ended child’s number around. The tests count that as running on Mac. Check the actual state as the service does. See workspace/test/programs.test.ts:32–38, 895, 932 and 960.

### Passed

- **Stop on one selected program.** With the list unavailable from 1.3 to 1.7 seconds after Stop, the program was gone before success in all three trials. No outage and a 400 ms outage at the start also passed. A longer outage returned a warning and the retry stopped the program when the list returned.
- **Refused copies.** Twice I used File Explorer’s copy action to copy read-only `Docs` into a folder containing `docs`. Both attempts were refused. No hidden copies remained. The source stayed read-only and both folders kept their contents. The test for a name taken during copying also passed.
- **Earlier checks.** Exactly one edit won in each of 120 simultaneous save pairs, including 30 Greek filename pairs. Run, Test and manual and idle Terminal closure stopped known background programs, recovered from a brief outage and warned during a longer one. The immediate-exit launcher still escaped all four actions and three direct shutdowns. This is the accepted Mac limit. I cleaned up the test programs.

Apple silicon Mac, Node 26.15.0. Build, types and lint passed. Unit tests passed 967, failed 2 and skipped 78. I tested the actions directly. Docker was unavailable. No Linux, VPS, real harness, browser or phone run.

**Is M2 closed? No.**

## Status after #248 (master 131ab73)

**Keep M2 open.** I reviewed both merged changes (#245 and #248) line by line and repeated the fourth review’s checks on an Apple silicon Mac. The lost edits are fixed. Two issues remain.

### Medium

1. **Stop can still silently leave one selected program running (#248).** I tested the Workspace request behind Stop in Running Processes. I targeted a child that ignored the first request to quit. Sink reported success. I made the process list unavailable from 1.3 to 1.7 seconds after Stop, covering the forced stop at 1.5 seconds. The child was still running at 3.7 seconds in all three trials. It stopped normally with no outage and with the same 400 ms outage at the start. Sink retries the first lookup, but gives up on the forced stop if that lookup fails. This affects a known program with its launcher still running. Retry the lookup, check it is still the same program and warn if Stop cannot finish. See workspace/src/programs/registry.ts:742–763.
2. **A refused folder copy can leave hidden copies behind (#245, new).** I used File Explorer’s copy action twice to copy a read-only folder named `Docs` into a folder containing `docs`. The Mac treats those names as equal. Both attempts said the name was taken and left the existing folder intact. Each also left a hidden temporary folder containing the source file. Previously Sink checked the destination first. Now it copies before checking and ignores cleanup failures. Check before copying, check again before placing the copy and handle cleanup of read-only copies. See workspace/src/files.ts:471–501.

### Passed

- **Simultaneous saves (#245).** I verified both paths had the same file number before every pair. For `σ.txt` and `ς.txt`, exactly one save succeeded in all 30 pairs, down from 13 double successes in the fourth review. The same path, a folder link and a case change each passed 30 more pairs. In all 120 pairs the file held the winning edit and the other save reported a conflict.
- **Stopping a whole command or shell (#248).** Run, Test and manual and idle Terminal closure stopped known background programs with the list available and with a 400 ms outage. None remained at 1.9 seconds. A longer outage gave a warning in all four cases and the programs stopped once the list returned.

### Accepted Mac limit

When the launcher exited immediately, the separate background program survived all four actions and all three direct Workspace shutdowns. Each shutdown reported nothing left. This matches the documented Mac limit and does not count against M2. I cleaned up the test programs and copies.

Node 26.15.0. Build, types and lint passed. Unit tests passed 965, failed 0 and skipped 78. Docker was unavailable, so I did not repeat the Linux checks. No VPS, real harness, browser or phone run.

**Is M2 closed? No.**

## Status after #243 (master 2f85b4f)

**Keep M2 open. Fix lost edits first.** I reviewed all six changes in #238–#243 and repeated the third review’s checks on an Apple silicon Mac.

### High

- **Two saves can still lose an edit (#238).** Exactly one edit won in all 30 pairs using the same path, all 30 through a folder and its link, and all 30 with a change of case. But the Mac treated `σ.txt` and `ς.txt` as the same file. I verified the file number before each pair. With both saves based on the same original contents, both reported success in 13 of 30 pairs. Only one edit survived. Lowercasing leaves those names different, so Sink lets the saves overlap. See workspace/src/path-lock.ts:44–45.
- **Stop can miss a background program on Mac (#239).** The original case passed. A program already seen in Running Processes stayed listed after its parent ended and shutdown stopped it. Run, Test and both manual and idle Terminal closure also stopped a known background program. But when a helper launched a separate background program and exited immediately, all four missed it even with the command or shell still open. Shutdown reported nothing left. I also repeated the quick exit directly in Workspace and the program survived all three shutdowns. I cleaned up the survivors. HARNESSES.md allows missing an agent’s detached program. RUN.md requires Stop to end everything the Run command started. The once-a-second check can miss that link. See workspace/src/programs/registry.ts:379–409.

### Medium

- **A failed process lookup can silently defeat Stop (#239, #240).** I simulated a failed lookup for 400 milliseconds. Run accepted Stop and Terminal removed the shell, but their programs were still running after 1.9 seconds. Shutdown later stopped them. The lookup fails before Sink can even signal the original group. The failure goes unreported and there is no retry. See workspace/src/programs/registry.ts:663–669, server/src/workspace/child.ts:241–252 and server/src/terminal.ts:467–478.

### Passed

- **Short commands (#240)** appeared in Running Processes while active. Shutdown stopped the command and its background program. The recovery list checks passed.
- **Timed-out starts (#241)** left nothing running in three delayed requests and three delayed replies.
- **Large images (#242)** passed the 5 MB transfer. All 80 oversized messages across the full run and three separate runs closed with the correct reason (1009). Workspace and the other program stayed up.
- **Recovery list writes (#243)** failed safely with the list folder removed. Workspace refused and stopped both kinds of start and kept answering.

Node 26.15.0. Build, types and lint passed. Unit tests passed 962, failed 0 and skipped 65. Docker was unavailable. No Linux, VPS, real harness, browser, phone or full-disk test.

**Is M2 closed? No.**

## Status after #236 (master d072323)

**M2 is still open. Fix lost edits first.** I reviewed #230 through #236 and rechecked the seven findings below.

### High

- **Competing saves (#230) — partial.** With one path, exactly one save won in all 30 pairs. Through a folder and a link to that folder, both saves reported success in 15 of 30 pairs. One edit was lost each time. The service takes turns by path spelling. Save, Undo and moves need to agree on the same destination. See workspace/src/files.ts:362 and path-lock.ts:26.
- **Stopping programs (#233, #236) — partial.** Terminal and several agents still send a signal only to the original group. On Mac I saw a separate background process listed before that signal. It disappeared from the list when its parent ended, survived shutdown and left a clean report. Linux can find it by an inherited mark, but this Stop path never checks the mark. Test explicit Stop separately from automatic restarts and idle closure, which HARNESSES.md says must preserve agent work. See server/src/terminal.ts:476, server/src/workspace/child.ts:216 and workspace/src/program-routes.ts:126.
- **Shutdown misses active short commands (#233, #235, #236).** I confirmed a running command was absent from Running Processes. Git and similar commands join the list only after they finish and leave helpers. Shutdown can clear the recovery list before checking them. Also, a failed system process lookup looks like an empty list. Keep the records until cleanup is verified. See workspace/src/programs/registry.ts:364–390, 430–435, 521–524 and processes.ts:89, 153.

### Medium

- **Timed-out starts (#235) — partial.** New starts during shutdown are refused. Early disconnects are covered. When I delayed delivery of a successful reply past Core’s time limit, the program kept running. Sending a reply does not prove Core received the program number. See workspace/src/program-routes.ts:84–105.
- **Large Chat images (#231) — crash fixed, new test fails.** A 5 MB line arrived intact. After an oversized message, both programs stayed alive and Workspace answered. The connection reported an abrupt close (1006) instead of “too large” (1009) in the full run and three separate runs. See workspace/src/program-socket.ts:102 and workspace/test/programs.test.ts:429.
- **Recovery errors (#233).** If writing the recovery list fails when a short command starts, the error escapes the start handler and can end Workspace with the command already running. Code review only. See workspace/src/programs/run.ts:74–77 and registry.ts:371–374.

### Passed

- **Restart secret (#232), Preview shutdown (#235) and file range test (#234).** The new secret and old-port check passed. An open Preview connection no longer held shutdown open. The range test passed with the huge folder test isolated. The original intermittent failure’s cause remains unconfirmed.

Mac, Node 26.15.0. Build, types and lint passed. Unit tests passed 953, failed 1 and skipped 57. Linux was reviewed in code only. Docker was unavailable. No VPS, real harness, browser or phone run.

## Status after #228 (master 5dd9a68)

**Keep M2 open. Fix competing saves first.** I reviewed master before comparing it with the original findings below. I found no direct Core access to Workspace files in the paths checked. The automatic check still cannot follow a path passed between files or through a function parameter (server/test/workspace-fence.ts:1–6).

### High

- **2 partly fixed. Two saves can both report success.** The service checks the expected version, then replaces or deletes the file in a separate step. In 3 of 10 pairs of simultaneous saves using the same original file hash, both succeeded and only one edit survived. Undo has the same gap by inspection. Code Editor also accepts times up to 5 milliseconds apart. See workspace/src/files.ts:247–264, 358–366, 460–470 and server/src/code-editor.ts:240–268.
- **4 partly fixed. Programs can still outlive Workspace.** Restart now stops recorded groups. I saw a background sleep survive a reported clean shutdown after its shell exited. Sink forgets ended programs even if their helpers still run. Short commands such as Git are never recorded. A restart also clears the list even when some groups fail to stop. See server/src/workspace/child.ts:188–193 and workspace/src/programs/registry.ts:123–138, 282–292, run.ts:21–30 and leftovers.ts:55–62.
- **New. A large Chat image can interrupt every running program.** Sink accepts 20 MiB attachments. Pi sends the image as text in one message, encoded again for Workspace. Even a 1 MiB image exceeds the 1 MiB message limit. The receiving connection has no error handler, so the error can end the service. Code review only. See server/src/store.ts:68, server/src/connectors/pi/connector.ts:948–962, server/src/workspace/live.ts:349–362 and workspace/src/program-socket.ts:22–27, 99–124.

### Medium

- **New. A timed-out start can leave an unattended program.** Once Core gives up, the service can still start the program without checking whether anyone received its number. Shutdown also accepts new starts after sending stop requests. Code review only. See workspace/src/program-routes.ts:59–75, workspace/src/server.ts:202–211 and server/src/workspace/client.ts:224–256, 576–580.
- **New. Preview can hold shutdown open.** With a live forwarded connection to a separate local app, shutdown waited past the grace period and finished when I closed the connection. Core forces a stop after seven seconds. See workspace/src/forward.ts:136–151, workspace/src/server.ts:202–211 and server/src/workspace/local.ts:252.
- **Remaining security concern.** Live connections retry the old address while the service is down. Core reuses the same secret on restart. A different listener there could receive a still-valid secret. I did not demonstrate disclosure. See server/src/workspace/live.ts:98–105, 204–222 and local.ts:58, 186, 212–224. Provider keys still reach harnesses pending M3. Separate box startup remains outside this check.
- **10. The four old machine-sensitive cases passed here.** A different test lost its connection reading a file after a 50,000-entry folder test (workspace/test/files.test.ts:129–142). All 23 file tests passed separately. Cause unconfirmed.

### Other original findings

The reported cases in **1, 3, 5, 6, 7, 8 and 9** look fixed. Core uses trusted tools, reads have limits, Preview port changes require permission, Workspace creates its folders, uploads check byte counts, failed waits are cleaned up and one refused stop no longer blocks the rest. The new Preview issue concerns an already open connection.

Mac, Node 26.15.0. Build, types and lint passed. Full suite passed 938, failed 1 and skipped 55. No Docker, VPS, browser, phone or real harness tests in this recheck.

## Original review

Reviewed 6578ba9, through PR #209, against both supplied plans. Only this local report was added. No fixes, commits or pushes.

**Recommendation** — Keep M2 open. Fix the way Core finds programs first. Then address data loss, unchecked replies and restart handling before relying on the separation.

## Findings

### 1. Core can run a program supplied by an agent — High

Dockerfile:225–241, 285–297 and final CMD. server/src/sink-tools.ts:9–16 and storage.ts:39–46.

Docker searches agent-writable folders before system folders. Core starts by name, and Settings also starts the disk-size tool by name with Core’s environment. A replacement could run with Core’s access to passwords and logins. This exposure predates M2 and remains on the Core side.

**Evidence** — Confirmed the search order inside Docker. The installed programs currently resolved to system copies. I did not replace them or demonstrate a leak.

**Fix** — Give Core a trusted search path from the start, use fixed system locations for its programs and pass helpers only the settings they need.

### 2. Undo and Save can overwrite a newer edit — High

server/src/change-tracker.ts:521–536, 575–620 and code-editor.ts:240–261.

If someone edits a new file during Undo, Sink can notice the different contents on its last read and still delete the file. The Code Editor also checks the previous version separately from saving.

**Evidence** — With simulated reads, I changed the file between the Undo check and restore. Sink requested deletion and reported success. I reviewed the editor case in code.

**Fix** — Send the expected version with each change. Have the service refuse the write or deletion if the file changed or its current state cannot be checked.

### 3. A small read can become an unlimited wait or fill memory — High

server/src/workspace/client.ts:156–164, 287–310, 446–459. server/src/git-panel.ts:220–225, connectors/claude/session-store.ts:39–49, 81–84, 147–173, connectors/pi/session-files.ts:81–94, 197–199 and connectors/codex/session-files.ts:49–51.

Core stops its timer when the reply starts. It accepts a different section of a file than requested and can rely on the sender’s own size limit. Git and chat readers collect the results in memory. Whole histories can also be too large. Downloads and zips can stall indefinitely.

**Evidence** — A simulated service answered a one-byte request with the wrong starting point and six bytes after 163 ms. Core accepted all six despite a 30 ms limit. I did not exhaust memory.

**Fix** — Check the returned range and count bytes against Core’s request. Limit history reads and simultaneous reads. Stop stalled transfers and cancel the upstream request.

### 4. A program can outlive the service that lost it — High

workspace/src/programs/registry.ts:168–179, server/src/workspace/child.ts:138–147 and server/test/workspace-restart-turn.test.ts:39–55.

A service crash loses the list of programs. Sink tells the user the program stopped. It may still be editing files or holding a port when the user starts another copy.

**Evidence** — I started a five-second sleep, abruptly stopped the service, waited for its replacement and confirmed the original process still existed. The restart test checks Sink’s message, without checking that process.

**Fix** — Arrange for independent cleanup of program groups after a crash. Until confirmed, say Sink lost contact. Test the original process and its children.

### 5. Preview can change its own destination — Medium

server/src/preview-proxy.ts:37–41, 79–108, auth-proxy.ts:111–114 and web/test/preview-hostile-browser.mjs:58–63.

Opening a Preview address sets the browser’s shared port cookie on a GET. A displayed page can request that address for another allowed port. Another tab’s next request can then go to the wrong application. The test tries a blocked Sink port and direct cookie writes.

**Evidence** — Code review. In Chrome both Sink cookies were hidden from page scripts. I found no sign-in cookie disclosure. The destination change uses Sink’s own cookie setter.

**Fix** — Require a short-lived authorization from Core tied to the selected destination. Test two allowed ports and separate tabs.

### 6. Startup still touches Workspace folders and the fence misses it — Medium

server/src/workspace/index.ts:19–44, workspace/local.ts:85–96, workspace/src/paths.ts:17–22 and server/test/boundaries.test.ts:169–173, 233–234, 321–349.

Core creates every root before starting the service. An inaccessible folder can stop startup before retries begin. The service expects those folders to exist. The fence excludes the entire client folder and recognizes selected names on one line. A renamed helper, a computed path or a call split across lines can escape it.

**Evidence** — I recorded the creation calls for two simulated roots. Both came from Core. The fence passed. I reviewed the other gaps in code.

**Fix** — Have the service prepare its folders from a safe starting location. Restrict direct file access to reviewed Core helpers and test the boundary with indirect calls.

### 7. A partial upload can be accepted as complete — High

workspace/src/files.ts:252–273 and server/src/file-explorer.ts:320–327.

The service writes each piece once and ignores how many bytes reached disk. For a streamed upload without a declared length, a short write can leave a truncated file. Core then removes the temporary original.

**Evidence** — Code review. The length check protects requests carrying a size. I did not simulate a disk fault.

**Fix** — Finish writing each piece and verify the total against the original before removing the temporary copy. Test a partial write without a declared length.

### 8. Failed connections can accumulate or stay open — Medium

server/src/workspace/local.ts:110–124, 180–183, live.ts:92–112, 149–176 and auth-proxy.ts:126–141, 170–200, 219–257.

Timed-out requests remain on the waiting list until recovery or shutdown. A live connection can answer pings without ever greeting Sink. Forwarding has no Core deadline for the first reply, and an interrupted error reply can leave an uncaught failure.

**Evidence** — All ten simulated timed-out waits remained registered. The other cases are from code review.

**Fix** — Remove expired waits immediately. Set deadlines for greetings and initial replies, handle interrupted replies and close both ends on failure.

### 9. One failed stop interrupts shutdown — Medium

workspace/src/programs/registry.ts:131–147, 219–221, workspace/src/server.ts:195–204 and main.ts:33–38.

When the Mac refuses a stop request, the service can abandon the rest of the shutdown list. Other programs may remain running.

**Evidence** — The program tests hit a permission error during cleanup on Node 26 and 24. I did not establish why macOS refused it.

**Fix** — Handle each stop separately, continue cleanup and report any surviving programs.

### 10. Several tests depend on the machine — Medium

server/test/harness-programs-workspace.test.ts:64–76, server/src/connectors/codex-rpc.ts:805–838, server/test/workspace-client.test.ts:237–264, workspace/test/forward.test.ts:194–260 and workspace/test/watch.test.ts:103–114.

Installed Homebrew Codex won over the test copy. The parent test uses Linux process files and fails before stopping its helper on macOS. Live reload timed out. A folder change was missed once.

**Evidence** — The Mac run reported 886 passed, 3 failed, 1 cancelled and 55 skipped, plus the cleanup error in finding 9. I stopped the stuck helper and two stalled workers. On Node 24, the folder test passed, while Codex lookup, live reload and cleanup still had problems.

**Fix** — Isolate program lookup, use a portable process check and always clean up after failed assertions. Wait for the watcher to be ready and capture where live reload stalls.

## Docker test on Mac

Removed the old sinktest installation, both volumes, both Sink images and the 66 MB folder. Built the ARM64 image from this checkout. Used port 3189, Preview on 3190, separate data and project folders, a throwaway password and no real accounts.

- Signed in with Playwright. Bash 5.2 opened in the project. File Explorer, Code Editor save and Git Panel staging and commit worked. Preview showed the page started in Terminal.
- Through the signed-in browser’s requests, verified downloaded text, zip signature and filename, worktree creation, Run output and a passing Test. Git Panel showed the worktree. Settings showed 12 KB for it, matching the disk check. I did not unpack the zip or click every control.
- After restart the project, edit, commit and worktree remained. The Terminal Panel returned with “No shell open.” A fresh Bash shell worked. Keeping the original shell alive is deferred to M4 in DECISIONS.md:1198. No live chat was tested.
- Docker logs showed clean startup and shutdown, no errors and no apparent credentials. The Terminal environment check found no password, key, token or secret variable names.
- Removed the test container, image, temporary copy and data. Docker reported **7.262 GB reclaimed by cache pruning**, including new build files. Old volumes accounted for another 1.52 GB. Docker’s final figures showed zero containers and volumes, eight unrelated images and 643.6 MB of cache. These figures do not measure net free space on the Mac.

## What checked out

- Normal file operations, Git and program launches use the service in the paths reviewed. Tests covered wrong tokens, incompatible versions, malformed replies, ordinary link escapes, interrupted uploads and reconnecting output. Agent replies show page code as text.
- The service receives its token through standard input. Ordinary programs do not inherit it automatically. GitHub uses a temporary link. Preview filters Sink cookie names in both directions.
- Claude uses the SDK with a service-backed reader. That differs from the planned custom reader but keeps these reads in the Workspace.

## Limits and remaining gaps

- Core reuses its service token across service restarts until Core restarts (server/src/workspace/local.ts:59, 145, 171). Anyone holding it can control Workspace files and programs. It does not sign them into Sink. I did not prove an ordinary agent can extract it. Treat it as exposed to a compromised Workspace.
- Real provider keys still reach harness programs through the service. For example, see server/src/connectors/claude/types.ts:146–147, acp.ts:217–221 and pi/processes.ts:136–159. The model gateway belongs to M3. Subscription logins remain shared by design.
- I found no external Workspace address selection in server/src/workspace/index.ts:36–46. M2a mentions it. Only local startup was tested.
- I did not use real harnesses, provider accounts, GitHub sign-in, dsh or HTTPS. I did not run the full Panel matrix, every browser test or a pre-M2 comparison. I cannot certify that every new test fails before its step. The restart and Preview examples above show why passing tests alone do not prove those guarantees.
