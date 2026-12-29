# Reliability audit · 26 December 2026

Checked commit `767410a01a3893c8d8c38979d93d25a3cdc85ebc` on audit-reliability. All five requested merges were present.

## Summary

Four interrupted replies each kept their message and exactly one waiting message. Most single saves replace the old file in one step. The three most serious problems can delete an attachment still in use, lose a finished reply, or separate a project from its chats. Desktop retries can also send the same message twice. The phone handled that retry correctly. I found 13 issues to fix before release and four that can wait. The audit was partial. See the coverage limits below.

These findings must be fixed first.

## Fix before public

### 1. High · One unreadable list can keep everyone out [tried]

Remove read permission from settings.json in a stopped test copy. Start it as its ordinary user. It exits before sign-in. It cannot read the file or make a safety copy. A second start has the same problem until someone restores access. I repeated this with projects, sessions, archived sessions and deleted phone chats. No original was overwritten. An empty or cut file that can be copied takes a different path. Sink keeps a copy and reports a warning.

See server/src/data-files.ts lines 21–40 and server/src/store.ts lines 538–625. Keep the refusal to overwrite. For optional lists, open unaffected areas and block changes to the unreadable list until a retry succeeds. For essential settings, give the operator a specific recovery step in the startup log. Do not start with replacement credentials.

### 2. Critical · “Unused attachments” can delete the only copy of a file still in a chat [tried]

The Storage page promises that nothing in Sink uses these files. I saved an attachment, verified it was in use, denied access to just the chat copy, ran the same cleanup and restored access. The message still named the attachment. The file was gone. Restoring access or restarting cannot bring it back. This needs a cleanup action. Merely opening Storage did not delete it.

See server/src/store.ts lines 1410–1469 and 1863–1890, server/src/storage.ts lines 381–391 and 500. The scan skips a chat on any read error, twice. The same check protects shared files when deleting another chat or project. An empty fallback after losing the chat list or drafts also leaves references out of sight. Mark the scan incomplete on any unreadable source, including a list loaded from fallback. Hide the deletion offer and refuse the deletion until a full scan succeeds.

### 3. High · Saving in one project can erase another project's commands and branch records [tried]

I saved a Test command for one project, denied read access to that list, opened the store and saved a second project's command. Only the second survived. I repeated this with worktree records. The actual folders were untouched. Neither path kept a copy or warned that the first list was unavailable. The folder still allowed replacement. An empty or half-written list enters the same path.

See server/src/process-runner.ts lines 37–55 and server/src/git-worktrees.ts lines 44–65. A related case by inspection is harness-sign-ins.ts lines 76–82 and 134, which treats unreadable choices as all off. Treat only a missing file as a new list. Use the existing damaged-file reader for bad contents and refuse writes after a read failure. Keep the error local to that feature.

### 4. High · A rejected change can be saved later without asking [tried]

I made the data folder read-only. Changing a Test command failed. I restored write access and saved a different project's command. Reopening the store showed the rejected command had replaced the original. No retry in that project was needed. Run commands share the same order of operations. See server/src/process-runner.ts lines 92–103. Save a proposed list first and make it current only after the save succeeds. I also confirmed the same problem with Settings. A failed change from 10 to 11 idle minutes left 11 in use. See server/src/store.ts lines 2216–2218, 2290–2297 and, for chat details and drafts, lines 1397–1403 and 1578–1599.

### 5. High · One incompatible draft can prevent every chat from opening [tried]

I put `{"version":999,"future":true}` in drafts/blank-projects.json and started the fake server. Sign-in worked. The request that opens the app returned 500. The file was left unchanged with no safety copy. A second request uses the same bad list. This was simulated unfamiliar data, not a file from a known future release. A plain cut file was handled better. Sink kept a copy and opened.

See server/src/store.ts lines 584–590 and 1602–1608 and server/src/routes/bootstrap.ts line 35. The reader checks the outer object only. The next step expects an attachment list on every entry. Validate each draft on load, keep the original and warn about unusable entries. Allow the other projects to open.

### 6. High · Retrying after a lost confirmation can run a desktop message twice [tried]

Open one existing chat on a computer and phone. In Chrome, let the next send request reach Sink, wait for the 201 reply and drop only that reply with Playwright's route.fetch followed by route.abort. Wait for the answer to finish. Desktop displayed “Failed to fetch” with the original text still in the Composer. Press Enter again. There were two turns with that text. This took a manual retry. On the phone, “Retry send” left one turn. Repeating work could change the project twice.

See web/src/state/store.tsx lines 1541–1617 and web/src/components/PhoneShell.tsx lines 258–300. Desktop also lacks the phone's repeat protection for new chats and queued messages [read]. Reuse the same message identifier on a retry of the same draft, as the phone already does. Say that delivery is uncertain until Sink confirms it.

### 7. Critical · Sink can finish an answer and lose the saved reply when space runs out [tried]

In a fake chat, send a normal message. Just after the send succeeds, make only the writes that add to the chat copy return the disk-full error. Leave the session list writable. After 2.4 seconds the list showed idle and the saved turn still said running with no answer. Restore writes, wait 4.2 seconds and send another message. The new answer saved. The old one stayed empty and running. Restart changed it to interrupted. The lost text did not come back. This test checked Sink's own copy, not recovery from a real harness's private history.

See server/src/sessions/send.ts lines 606–624 and sessions/turns.ts lines 361–390. The first failure sends a general warning, but the last save does not tell the caller it failed. Sink discards the live turn and announces completion. Keep the final reply available for retry, mark it unsaved on that chat and retry after space returns. Do not run the agent again.

The opposite failure also matters. Refuse only the replacement of sessions.json when sending in an existing chat. The request returned 500, but the chat showed working with an active turn and no answer after space returned. A second direct send worked. The extra running entry lasted until restart. The first write in sessions/send.ts lines 512–537 precedes both the session save and the actual start. Undo the in-memory change and mark this incomplete start failed. When even the initial chat write failed, I got 500 with no extra turn.

### 8. High · Storage can say “Deleted” while the file remains [tried]

Make the chat copies folder read-only. Ask the store to remove a copy for a chat the harness still has. The call returned normally and the file remained. The success notice follows from reading the screen code. Restoring permissions by itself does not retry the deletion. Similar ignored errors cover chat and branch files and unused attachments.

See server/src/store.ts lines 1337–1347, 1460–1468 and 1763–1777, server/src/storage.ts lines 458–464 and web/src/components/settings/StorageSettingsSection.tsx lines 56–69. Ignore only an already missing file. Return the other errors and say which items remain after a partial deletion.

### 9. High · A damaged session-secret prevents startup [tried]

Run the normal configuration reader with an empty file, a 24-character fragment, an unreadable file or a short unfamiliar record in place of session-secret. All four stopped configuration loading. A retry leaves the file in place. There is no screen to help. This check used the real configuration reader because the fake server normally supplies its own value.

See server/src/config.ts lines 106–131. Keep the file intact. Give a clear recovery instruction in the log to restore the saved file or correct its permissions. Do not silently replace it.

### 10. Critical · Removing a project and keeping its data can separate it from every chat [tried]

I made a project with one completed chat, chose removal with data kept and stopped Core immediately after it replaced projects.json. After restart the original project was gone but its chat still belonged to the old project number. Opening the same folder gave it a new number, zero chats and no warning. The old chat remained on disk. A harness might rediscover its own history, but that does not restore Sink's draft or queue.

See server/src/store.ts lines 1098–1116, 1164–1187 and 1026–1071 and web/src/components/Sidebar.tsx lines 222–230 and 461. Keep the link between the folder and the original project until its chats and drafts have been safely archived. Finish an interrupted move on startup using the original identifiers. Check the reverse move too, because reopening writes the project before restoring the archive.

### 11. High · A damaged attachment can come back as a successful but incomplete download [tried]

Save a six-byte text attachment. Fetch it normally, then shorten the stored file to three bytes and then zero, keeping its description. Sink returned success all three times, with six, three and zero bytes. Denying read access instead made the request fail and the fake server exit with code 1. Production's crash handler would shut Core down [read]. This affects other chats too. No replacement data is available from the download.

See server/src/store.ts lines 1702–1708, server/src/routes/sessions.ts lines 367–380 and server/src/crash-guard.ts lines 30–37. Sending also trusts that same lookup in sessions/send.ts lines 75–85. Check the description and stored length against the opened file before using it. Handle read failures inside this request and report which attachment needs restoring.

### 12. High · The Test Panel accepts a failed Save and gives no warning if Stop fails [tried]

Open Test with no command set. In Chrome, answer the request to save the custom command with 503. I saved a harmless five-second wait. The dialog closed, the command appeared and Run tests became available. I ran it and answered the Stop request with 503 too. The Panel continued to show Running, then Passed. Only the browser's error log said the service was unavailable. Reload showed Set test command again.

See web/src/components/TestPanel.tsx lines 158–162, 237, 412, 467 and 484. Save before changing the displayed command. Keep the edit on failure and show the error. Check Stop's reply as well as a failed connection. The Run Panel already reports a rejected Stop at RunPanel.tsx line 440.

### 13. High · An unsaved desktop draft can look safe while the server is full [tried]

Make saves of sessions.json fail with no space left. Type a new draft in an existing chat. I saw two 500 replies in 4.65 seconds with no warning beside the text. A reload while Core still ran showed the draft because it was in server memory. The saved file still held an empty draft. Closing the page while writes still failed, stopping Core, restoring writes and opening a fresh desktop browser left the Composer empty. On the phone a normal reload in the same browser retained its separate draft. A new browser has no access to that local copy.

See web/src/state/store.tsx lines 361–380 and 409–413, web/src/state/draft-helpers.ts lines 218–238 and server/src/store.ts lines 1578–1599. Connect the existing save-failed notice, keep it visible until a successful retry and warn before leaving with unsaved text. Do not publish a rejected draft as saved. The same missing failure notice applies to blank desktop chats.

## Can wait

### 14. Medium · The internet gateway can show Running while frozen [tried]

I paused only the gateway process. Four seconds later the Network response still said running with no problem. The Settings page uses that answer and only polls again while it says stopped [read]. After resuming and then ending the process, I got the correct failure and it restarted automatically. See server/src/internet-gateway.ts lines 197–203 and 233–273 and web/src/components/settings/NetworkSettingsSection.tsx lines 33–38 and 78–86. Check an actual response when refreshing status, and keep refreshing while the section is open. An open listening socket alone cannot confirm progress.

### 15. Medium · A memory failure only says “Killed” [tried]

I limited just the audit Workspace to 160 MB with no extra swap and ran a program that requested 180 MB. Run failed with “Killed”. The container recorded one memory kill. A separate attempt to start 90 short-lived threads under a limit of 80 failed with a program error. The service survived both and the next command succeeded. See server/src/process-runner.ts lines 440–464 and 611–638. When the system confirms a memory kill for the affected program, say so and suggest running less at once. Do not guess from the exit signal alone.

### 16. Medium · Code Editor can silently stop saving automatically [read]

With automatic saving on, a rejected save leaves the contents marked unsaved, but the reason returned by the store is discarded. Making room by itself does not schedule another attempt. The single timer also lets typing in another tab cancel the first pending save. See web/src/components/CodeEditorPanel.tsx lines 181–200 and web/src/state/code-editor-store.ts lines 357–400. Use the existing manual-save error display. Keep a separate timer for each open file and retry only if the file is unchanged on disk. I did not prove loss on closing the editor.

### 17. Low · An interrupted clone or upload can leave files behind [tried]

I let a local Git stand-in close the connection. Sink reported the error and removed the partial copy. When I stopped Core during a second, stalled clone, its hidden working folder remained after restart. The destination was never shown as a finished project. Stopping between writing attachment bytes and the description left one unpaired file. Stopping after a chat left the list also left its chat file. See server/src/git-clone.ts lines 61–81, server/src/store.ts lines 1497–1503 and 1660–1685. Keep a record of pending operations and finish cleanup on restart only for files Sink can prove it made. Never delete a folder based on its name.

## Faults tried

“Screen” below includes what the server returned for a screen to show. I used a real browser for the Composer and Test cases. The file table below gives the individual file faults and the model table gives every provider response. No test used a real account.

| Fault [tried] | Work affected | Screen or result | After the cause ended | Verdict |
|---|---|---|---|---|
| Force stop during a waiting reply | Reply interrupted | One interrupted turn, one waiting message | Opened on restart | Good |
| Force stop during a question | Question interrupted | Same result, no automatic send | Opened on restart | Good |
| Force stop during compaction | Reply interrupted | One interrupted turn, one waiting message | Opened on restart | Good for fake chat |
| Force stop 300 ms into a short stream | Incomplete answer | One interrupted turn, one waiting message | Still one after 1.8 s | Good |
| Clean stop with 15 more active fake chats | No timeout | Exit in 17 ms | Fake stop path only | Partial |
| Clean stop of real Core, idle | None seen | Shutdown complete in log | Within Docker allowance | Good |
| Stop Core while editor temporary file existed | No partial contents | Request failed although all 4 MiB survived | Full file readable after restart | Check file before retry |
| Stop after writing attachment data | Missing description | Request failed | Stray file remained | Poor |
| Stop after saving chat deletion | Chat removed as requested | Connection lost | Unlisted chat file remained | Poor |
| Stop during project removal with Keep | Lost project link | Reopened with no chats | Old chat stayed separate | Bad |
| Stop during stalled Git clone | No finished project | Connection lost | Hidden folder remained | Poor |
| Git peer closed without sending data | No project added | Git reported empty reply | Partial folder removed | Good |
| Real Pi suspended 3.2 s during a request | None | One answer | Completed on resume | Good |
| Real Pi killed during request | Reply lost | Failed, Pi process exited unexpectedly | No stuck turn | Good |
| Workspace service suspended 12 s during Run | Result delayed | Running at check, service log recorded timeout | Start and end each arrived once | Good recovery |
| Entire Workspace paused 17 s during Run | Output delayed | Running | Command succeeded, both lines returned | Good |
| Workspace service killed during Run | Command stopped | Failed, output explained Workspace restart | New command succeeded | Good |
| Squid frozen | Gateway unavailable | Network still reported running | Resumed manually | Poor |
| Squid killed | Brief outage | Not running with reason | Running by 6.5 s | Good |
| Terminal shell frozen, then resumed and killed | Shell ended | Running then exited | Core still answered | Good |
| Run child frozen, then resumed and killed | Command ended | Running then failed | Core still answered | Good |
| Test child frozen, then resumed and killed | Test ended | Running then failed | Core still answered | Good |
| Desktop and phone offline 1 second, same chat | Nothing lost | Both drafts stayed distinct | Desktop saved after reconnect | Good |
| Both offline 60 seconds | Nothing lost | Both drafts remained | Desktop saved after reconnect | Good |
| Desktop confirmation lost | Manual retry duplicated turn | Failed to fetch | Two copies after Enter | Bad |
| Phone confirmation lost | No duplicate | Retry send | One copy after retry | Good |
| Desktop draft requests rejected, then reload | Text survived this reload | No save warning | Later leave request could still succeed | Partial |
| Clock moved ahead 15 s then back 15 s relative to start in a 10 s sign-in test | No files changed by clock adjustment | Sign-in check went live, expired, live | Rechecked current time | Clock dependent |
| Disk full on first chat write | No new message stored | Internal server error | Retried when writable | Poor wording |
| Disk full on later reply writes | Final answer missing | Idle chat, running entry | Never repaired by next turn | Bad |
| Disk full on session list while sending | Extra running entry | Internal server error | Restart marked interrupted | Bad |
| Disk full on session list while typing | Desktop draft absent on disk | No nearby warning | Retry while page remains open | Bad if closed |
| Disk full on settings | Rejected change applied in memory | Error, then 32 idle minutes instead of 10 | Memory and disk disagreed | Bad |
| No space writing key | No provider added | Write failed | Retry worked | Good |
| No space writing provider after key | No provider added | Write failed | Retry worked and survived restart | Good in this test |
| No space writing attachment bytes | No new file | Write failed | New upload worked | Good |
| No space writing attachment description | One unpaired file | Write failed | New upload worked, stray remained | Poor |
| No space creating temporary save in project root | Original intact | 413, disk full | Retried and got 200 | Good |
| Same error in second Workspace root | Original intact | 413, disk full | Retried and got 200 | Good for file service only |
| 80 process and thread limit | New thread refused | Test program failed to start another thread | Service and later Run worked | Good isolation |
| 160 MB memory limit | Allocating program killed | Failed, “Killed” | Later Run worked | Poor explanation |
| Read failed before Storage cleanup | File lost | Attachment counted as unused | Did not recover | Bad |
| Read failed before saving commands or worktrees | First project's records lost | Second save succeeded | Did not recover | Bad |
| Read-only command folder | Rejected change persisted later | Failed first save | Another project saved it | Bad |
| Read-only session copy folder | File still present | Deletion returned normally | No retry | Bad |
| Test command save refused | Choice lost on reload | Appeared selected | Reload exposed failure | Bad |
| Test Stop refused | Command kept running | Running, then Passed | No warning | Bad |

The first editor save attempt completed before I could interrupt it. I repeated with a 4 MiB file and watched for the temporary file. The old file still had three bytes when I sent the stop. This shows why losing a reply cannot tell the browser whether a save happened.

## Saved files

A safe single replacement here means writing beside the original and renaming, or creating a new name only after all bytes are there. This is about process death. It does not promise survival of a power failure or make two separate writes happen together. Core's common writer is server/src/fs-utils.ts lines 6–19. The Workspace checks size and flushes before replacing a file in workspace/src/files.ts lines 340–410.

I ran 100 separate fake starts, four per file for 25 files. Each started with a fresh copy of the same data. The four changes were empty, half the bytes, no read permission and a made-up future-format object. For files the fake had not created, I used a sample object for the cut and unreadable cases. A future object tests an unknown shape, not compatibility with a specific release. “Unchanged” means through sign-in and initial page data, not through the next edit. Some optional services do not run in the fake. I checked additional files directly with the readers.

| File or family | Safe replacement? | Damage and recovery |
|---|---|---|
| settings.json | Yes | [tried] Empty and cut kept copies and warned. No read prevented startup. Future object opened, rewritten without a damaged copy in the fake. |
| projects.json | Yes | [tried] Copies for empty, cut and future. The fake then stopped trying to recreate an existing demo folder. That last part is fake-only. No read stopped loading. |
| sessions.json, including queues and chat drafts | Yes for list | [tried] Empty, cut and future gave warning and copy, list empty. No read stopped startup. Chat files remained. |
| sessions/each chat.json | Whole save yes, live changes appended | [tried] Four bad starting records stayed intact. Opening that chat returned 500, other page data loaded. [read] An incomplete last append is copied aside and cut back to the last complete save, data-files.ts lines 119–130. |
| archived-sessions.json | Yes | [tried] Empty and cut copied with warning. No read stopped startup. Future object remained. |
| deleted-phone-chats.json | Yes | [tried] Empty, cut and future copied with warning. No read stopped startup. |
| drafts/archived-projects.json | Yes | [tried] Empty and cut copied, no read stopped startup, future object stayed. |
| drafts/blank-projects.json | Yes | [tried] Same except future object broke page loading, finding 5. |
| themes.json | Yes | [tried] Empty, cut and future copied with warning. No read stopped startup. |
| local-server-keys.json | Yes, separate from settings | [tried] Empty and cut copied with warning. No read stopped startup. Future object stayed, no check of a real key. |
| capabilities.json | Yes | [tried] Rebuilt in all four cases, no damage copy. |
| usage-limits.json | Yes | [tried] Empty, cut and future replaced, denied file stayed in this run. [read] Falls back to no reports. |
| provider-models.json | Yes | [tried] Rebuilt in all four cases by fake model discovery. |
| logins.json | Yes | [tried] Replaced in all four cases after sign-in. [read] Bad data means sign in again. |
| agent-remotes.json | Yes | [tried] Empty, cut and future copied with warning. No read prevented start. |
| worktrees.json | Yes | [tried] All four allowed startup. Next save after a read failure lost earlier records. |
| project-commands.json | Yes | [tried] Same as worktrees. A future object was left in place at startup. |
| harness-sign-in.json | Yes | [tried] All four allowed startup. [read] Missing choices default to off. |
| token-usage.json | Yes | [tried] All four stayed as supplied. [read] Bad counts start over. |
| limit-holds.json | Yes | [tried] All four stayed as supplied. [read] Missing usable refusals mean no hold until new information. |
| provider-plan-usage.json | Yes | [tried] All four stayed. [read] Missing usable data means no previous plan reading. |
| phone-push.json | Yes | [tried] All four stayed. [read] Invalid keys disable alerts and report a problem. |
| github-app.json | Yes | [tried] All four stayed. [read] Damaged setup is reported and needs setting up again. |
| system-packages.json | Yes | [tried] All four stayed in fake startup. [read] Real Core blocks changes and logs the bad list. |
| workspace-programs.json | Yes | [tried] Four files stayed on fake startup. [read] In two boxes an unreadable list is reported and running programs cannot be picked up. |
| layouts/each user.json | Yes | [tried] Empty, cut and future copied then reset. Unreadable stayed. All set the layout warning. |
| attachments/each file.meta.json | Yes | [tried] Empty, cut and denied appeared missing. Future object passed the lookup. |
| attachments/each file.bin | Yes, separate from description | [tried] All four passed lookup. Opening short, empty and unreadable files gave finding 11. |
| session-secret | Yes, linked into place | [tried] Short or unreadable stopped normal configuration loading. |
| workspace-token and shared copy | Yes separately | [tried] Short values replaced, read denial stopped the sharing call. Reconnection after replacement untested. |
| network.json and squid.conf | Yes, trial file direct | [read] Unreadable list logged, no extra addresses allowed. Configuration generated on start. |
| litellm-key-address.json | No, direct write | [read] Read error logged. Previous approval unavailable. Only the server address remains approved by default. |
| github-logins/each user.json | Yes | [read] Unreadable saved login cannot supply a connection. No account used. |
| changes/each chat/turns.json and file copies | Yes separately | [read] Change history and Undo depend on these. Copies limited to 10 MiB per file. Recovery from a damaged pair untested. |
| harness-places.json and MADE-BY-SINK.txt | Yes separately | [read] A lost record or unconfirmed place leads to a fresh folder. Old files left alone. Also covered by the existing suite. |
| Generated model lists, configuration, add-ons and attachment handoffs | Workspace file placement | [read] New generated files reuse matching contents or take a fresh name. Handoff copies use a size check. No complete corruption test across harnesses. |
| Pi rules and user-saved harness settings | Workspace file placement | [read] Saved through the file service. Individual harness recovery untested. |
| Upload parts and descriptions, batch scratch files | In progress by design | [read] Incomplete uploads expire. Batch progress in memory does not survive Core. Final placement uses the Workspace. |
| Project files, editor saves and file copies | Yes for individual saves | [tried] Disk-full refusal left old contents. Interrupted save left complete new contents. Folder operations involve multiple steps. |
| Shared packages.json and restart.json | Yes | [read] Unusable package request causes no install or removal. Restart is a request, not the project data. |
| Workspace installed-by-list.json and packages-report.json | Yes, .new then rename | [read] Unreadable ownership treated as empty. Report written again during reconciliation. See workspace/src/programs/packages.ts lines 69–73, 321–337 and 355–373. |
| last-build and backups | Marker direct, copies separate | [read] Missing marker treated as unknown build. Five backup directories retained. Review C covers backup completeness. |
| Damaged copies and temporary siblings | Mixed | [read] Safety copies kept for recovery. A process killed during a write can leave a temporary sibling. |

## Local models and dropped replies

I found no shorter Sink deadline for a slow local reply than for a cloud reply in the path tested. The gateway waits for the harness to stop or disconnect (server/src/model-gateway.ts lines 355–370 and 859–879). A check for a list of models has its own 20-second limit (provider-checks.ts line 134). That is separate from generating an answer. The tests do not establish an unlimited wait in every harness or networking library.

On 26 December 2026 I ran the real programs against a loopback stand-in using the connector setup in server/real-agents/agents.test.ts. Installed versions came from the temporary packages. Counts are total requests the stand-in saw, including the first one. “Stopped” means the test interrupted the request after 12 seconds and the connector returned interrupted. Those counts are observations up to Stop, not maximum retries. I captured the connector result, not screenshots of these provider messages. No actual project task was given to a model.

| Stand-in fault [tried] | Pi 1.11.0 | Claude Code 2.1.358 | Codex 0.180.0 | Result |
|---|---|---|---|---|
| Normal reply | 1 completed | 1 completed | 1 completed | Good control |
| Silence until stopped | 1 stopped | 1 stopped | 1 stopped | Stop worked. Natural end unknown |
| Delayed first byte 30 seconds | 1 completed | 1 completed | 1 completed | Good |
| Delayed first byte 123 seconds | 1 completed in about 126 s | Untested | Untested | Good for Pi |
| First text then clean end without final event | 3 stopped, missing finish reason | 3 failed, malformed reply | 6 failed, stream disconnected | No false completion |
| Connection broke during an event | 3 stopped with errors | 5 stopped | 6 failed | No complete reply |
| Web page in place of data | 3 stopped, missing finish reason | 2 failed, named HTML | 6 failed, stream disconnected | Messages vary |
| 429 | 3 stopped | 5 stopped | 1 rate limited | Different retry behavior |
| 500 | 3 stopped, server error | 5 stopped | 19 stopped | Repeated requests |
| 502 | 3 stopped, server error | 5 stopped | 18 stopped | Repeated requests |
| 503 | 3 stopped, server error | 5 stopped | 19 stopped | Repeated requests |

I did not see multiple chat turns from those provider retries. They are separate from the desktop delivery problem. dsh 0.3.0-rc.5 passed its real discovery, start and web page check. It uses its own page. I did not verify its retry behavior or an added agent's. No comparison with a real cloud account was made. The stand-in was local but the Mac still had internet access.

## Unproven and coverage limits

- **Build and existing tests [tried].** An isolated copy of the exact commit, Node 26.15.0, npm install, npm run build and npm test. Build, repository formatting check and lint completed without reported errors in temporary copies. Of 1,811 tests, 1,727 passed, 83 were skipped by the existing suite and one failed. That was the Mac Git fixture already documented in Review C, server/test/agent-git.test.ts line 227. No test was changed. The six new checks below failed separately. No tracked lockfile changed.
- **Real boxes [tried].** Both requested images built. I used the repository's Compose file directly with test-only settings and loopback ports. I did not run the full two-box security exercise. One test server at a time. The 15-chat stop uses fake-server.ts, which has a shorter shutdown path. Production has a ten-second forced exit inside Docker's 15 seconds (server/src/index.ts lines 194–238). I did not prove a busy production shutdown always saves every chat.
- **Fault method [tried].** I used fresh files, denied reads, stopped verified test processes, and made selected file operations throw the no-space error. For finding 7 I used a temporary Node preload that refused appendFileSync on the test chat, or writeFileSync on temporary siblings of sessions.json. Other writes continued. For finding 10 I paused the test writer immediately after the rename of projects.json, stopped the verified Core process, restarted and opened the folder again. This isolates the failure point. It does not simulate every consequence of a physically full volume.
- **What grows [read and measured].** Nineteen small chat files occupied 76 KiB of allocated space in one run. That is not a forecast. Chat copies, waiting messages, saved attachments, change records, damaged copies and distinct generated configurations have no common age limit I could verify. See server/src/data-files.ts lines 132–159, sessions/queue.ts lines 206–235, agents/sink-place.ts lines 162–193 and change-tracker.ts lines 141–149. Diagnostic errors stop at 100 in store.ts lines 2317–2321. Run and Test retain 5,000 lines each per output buffer. Upload expiration is 24 hours with hourly cleanup (uploads.ts lines 17, 155 and 198). Token history keeps 32 days of hours and 90 days of inactive totals. I did not measure Docker log rotation or weeks of real use.
- **Clock [tried and read].** I changed the clock only inside a test process. A check of the same in-memory sign-in followed the wall clock in both directions (logins.ts line 231). Queue timers reconsider the time at least once per hour when running (sessions/turns.ts lines 426–470). A forward correction can leave a timer waiting for the old delay. I did not measure a real queue, displayed times or a sleeping device under clock changes.
- **Silent errors [read].** I enumerated all three source trees with the TypeScript parser. It found 421 void expressions, 97 catch blocks with no statements and 218 promise catch calls, including ones with real handlers. I screened these for user-facing saves, deletes, sends and buttons. A count is not a count of bugs. I followed selected paths through to the screen or disk. I did not establish the outcome of every callback or event source. In particular I did not complete all sockets, watchers, timers or invalid live messages.
- **Other gaps.** No independent crash mid-install or mid-push, language server failure, real Git process freeze, live harness upgrade, very large or unknown harness event, one-hour outage, device sleep, background phone, version change under an open page or fully offline machine. I did not finish the full combinations of failures with approvals, searches, editor conflicts, resumable transfers and Git. No physical phone. I used desktop Chrome and its iPhone 15 emulation. I did not repeat the already covered offline model case. The file inventory groups generated and third-party files. Optional files and the real two-box startup were not all exercised under every kind of damage.
- **Cleanup observation [tried].** One local test Workspace process was still listening after its parent had gone, with parent number 1. I verified the executable arguments and temporary source folder and stopped that process. I could not tie it to one particular test or show that an agent survived. The local parent check starts in workspace/src/main.ts lines 80–84. This is not a confirmed two-box fault.
- **Cleanup [tried].** Removed the two audit containers, four volumes, two networks and both image tags individually. All five Docker listings matched the saved starting inventory. Both sink-big boxes remained running and healthy, as did both sinktest boxes. No owner project or data volume was opened.

## Failing checks

New file for reproduction only, `server/test/sinkcheck.test.ts`. Use a normal non-root account on a file system that enforces read and write permissions. The tests create their own temporary data.

```sh
node --import tsx --import ./server/test/workspace-for-tests.ts --test server/test/sinkcheck.test.ts
```

All six assertions failed. In order, the attachment was absent, the saved commands contained only the second project, the saved worktree list contained only the second project, the command was “new” instead of “old”, the supposedly deleted file existed, and the idle time was 11 instead of 10. The other findings use the reproduction steps above. The existing Git fixture belongs to the checked commit and was not a new audit test.

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestWorkspace } from './test-helpers.js';
import { ProjectCommandsStore } from '../src/process-runner.js';
import { WorktreeMetadataStore } from '../src/git-worktrees.js';

test('cleanup leaves an attachment alone if a chat cannot be checked', t => {
  const {store, cleanup} = createTestWorkspace();
  t.after(cleanup);
  const a = store.saveAttachmentFile({
    originalName:'note.txt', mimeType:'text/plain', buffer:Buffer.from('only copy')
  });
  store.upsertSession({id:'s',projectId:'p',harnessId:'claude'} as any);
  store.saveSessionTurns('s', [{id:'t',sessionId:'s',
    userMessage:{text:'note',attachments:[a]}} as any]);
  assert.ok(!store.unusedAttachmentIds().includes(a.id));
  const file = store.sessionCopyPath('s');
  fs.chmodSync(file,0);
  try { store.deleteUnusedAttachments(); } finally { fs.chmodSync(file,0o600); }
  assert.equal(store.getSessionTurns('s')[0].userMessage.attachments[0].id,a.id);
  assert.equal(fs.existsSync(a.storagePath),true);
});

for (const name of ['project-commands','worktrees']) {
  test(name+' survives one failed read and another project saving', t => {
    const {dataDir, cleanup} = createTestWorkspace();
    t.after(cleanup);
    function save(id:string) {
      if(name==='project-commands') new ProjectCommandsStore(dataDir).setTestCommand(id,'run');
      else new WorktreeMetadataStore(dataDir).upsert({path:id,projectId:id} as any);
    }
    save('first');
    const file = path.join(dataDir,name+'.json');
    fs.chmodSync(file,0);
    try { save('second'); } catch {} finally { fs.chmodSync(file,0o600); }
    assert.match(fs.readFileSync(file,'utf8'), /first/);
  });
}

test('a failed command save cannot leak into a later save', t => {
  const {dataDir, cleanup} = createTestWorkspace();
  t.after(cleanup);
  const c = new ProjectCommandsStore(dataDir);
  c.setTestCommand('first','old');
  fs.chmodSync(dataDir,0o500);
  try { assert.throws(()=>c.setTestCommand('first','new')); }
  finally { fs.chmodSync(dataDir,0o700); }
  c.setTestCommand('second','ok');
  assert.equal(new ProjectCommandsStore(dataDir).get('first').testCommand,'old');
});
test('deleting a copy reports a refused deletion', t => {
  const {store,cleanup} = createTestWorkspace();
  t.after(cleanup);
  store.upsertSession({id:'s',projectId:'p',harnessId:'claude'} as any);
  store.saveSessionTurns('s', []);
  const file=store.sessionCopyPath('s');
  fs.chmodSync(path.dirname(file),0o500);
  try {
    try { store.deleteSessionCopy('s',true); } catch { return; }
    assert.equal(fs.existsSync(file),false);
  } finally { fs.chmodSync(path.dirname(file),0o700); }
});

test('refused settings do not replace the current values', t => {
  const {store,dataDir,cleanup}=createTestWorkspace();
  t.after(cleanup);
  const old=store.getSettings().harnesses.idleMinutes;
  fs.chmodSync(dataDir,0o500);
  try { assert.throws(()=>store.updateSettings({harnesses:{idleMinutes:old+1}})); }
  finally { fs.chmodSync(dataDir,0o700); }
  assert.equal(store.getSettings().harnesses.idleMinutes,old);
});
```
