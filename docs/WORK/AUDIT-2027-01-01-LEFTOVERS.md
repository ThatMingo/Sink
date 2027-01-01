# What is left of the audit of 2027-01-01

Gemini looked at everything merged since 0.1.0 (pull requests 3 to 58) and found 37 things. The 16 that had to go before 0.3.0 are in three pull requests: Fork, Edit and Retry (1, 5 to 9, 13, 14), pictures and the Terminal (2, 11, 29, 30), and export, import and helpers (3, 4, 10, 18). The other 21 wait for the owner's pick.

**These are the audit's findings, not checked again.** "Tried" means the audit made it happen in a test, "read" that it only followed the code. Play each one through on the code of that day first. The causes of the 16 were right, but the suggested fix was not always the best one. Two of the 21 (23 and 26) get their text here only together with their fix, because this page is public; the owner has the whole audit.

## Fork, Edit and Retry

- **12. Earlier versions go out of reach after clearing "Session copies"** in Settings → Storage (medium, tried). The arrows are gone, though Sink and the harness still have the versions. `messageVersions` (`sessions/versions.ts`) reads only Sink's copy, which comes back only for the version in the list. Idea: load a missing copy from the harness.
- **15. Helpers stay with the version they were moved to** (medium, tried). Go back to an earlier version and write there: the agent no longer finds the helpers of the messages both versions share, their **Open chat** is gone, and **Back to chat** leads to the other version. `putInList` in `sessions/versions.ts`, `becomeOlderVersions` in `sessions/edit-message.ts`.
- **16. Codex chats that wait to be deleted can wait for ever** (medium, tried), when Codex no longer has the chat or the project's folder is gone: one more error in the log at each try. Two deletions at once can also lose an entry. `sessions/chats-to-delete.ts`, `deleteSession` in `connectors/codex/connector.ts`.
- **17. The message box stays in the wrong state** (medium). Edit one message, then press **Retry** on another: the first version stays in "Editing a sent message" (tried). Fork a chat that waits for a limit onto a local model: the button says **Queue**, not **Send** (read). On the phone, a message that failed to send shows its **Retry send** in Edit and Fork too, and after a reload a fork from an old reply shows the wrong part of a long chat (read). `EditMessage.tsx`, `ForkChat.tsx`, `PhoneShell.tsx`, `Composer.tsx`, `state/store.tsx`.
- **34. A copy stays in the harness** when the chat or project is deleted while the fork is being made (low, tried). `sessions/edit-message.ts`, `sessions/fork-chat.ts`.
- **35. The old name stays** when you edit a later message first and the first message afterwards (low, tried): Sink takes the name it kept itself for one you gave. `sessions/edit-message.ts`, `customLabel`.

## Import and export

- **19. Codex chats with long instructions aren't found while Codex doesn't run** (medium, tried). `scanCodexSessionsOnDisk` reads 32 KB of a file's start, `readCodexSessionMetas` 256 KB; the first line can be longer than 32 KB. Both in `connectors/codex/session-files.ts`.
- **20. Codex import says "Already here" when it isn't** (medium, tried): import a forked chat, and the one it came from can't be imported later. For a chat that is here, Sink doesn't say which one it is. An archived file can also win over the active one with the same id (read). `inProject` in `connectors/codex/import-chats.ts`.
- **21. A refused import leaves files behind** (medium, tried): for Codex the earlier chats, for Claude Code some side files. A folder where Claude Code's file should go stops the import of all the chats after it. Idea: check everything first, then write. `connectors/codex/import-chats.ts`, `connectors/claude/import-chats.ts`.
- **22. Export doesn't wait for helpers in the background** (medium, tried): the reply is done, but Claude Code's subagents still write their files. The check in `sessions/export-chat.ts` leaves out `sm.background`.
- **24. Exports have no limit for the whole** (medium, read): each file has one, all together don't. The list in front can get bigger than Import reads, and the browser keeps the whole file in memory while it saves. `connectors/export-files.ts`, `sessions/export-chat.ts`, `exportChat` in `web/src/state/api.ts`.
- **37. Small things in the import window** (low): a Codex chat that lies in two folders sends its earlier chats twice (tried); with two chats that share an earlier one the progress stops before 100% (read); closing the window at the very end loses the name you gave the chat (read). `web/src/lib/chat-folder.ts`, `web/src/state/chat-import.ts`, `ImportChatsDialog.tsx`.
- **Seen while fixing 18, not from the audit:** a Codex or Pi chat in which you only ever sent pictures, without a word, counts as empty and can't be imported (`codexUserText` and `piUserText` in `shared/src/`).

## Helpers and harness programs

- **25. Sink can delete a model list that Codex still uses** (medium, tried), when that Codex survived a restart of Sink and its command line is longer than 1,000 characters: Sink looks for the list's name there and sees only the start. Also, when a folder takes a file's place at the moment Sink deletes the file, the folder can stay behind under another name (read). `agents/sink-place.ts`, `workspace/src/system.ts`, `deleteIfMatch` in `workspace/src/files.ts`.
- **27. Words for helpers can reach an ordinary Pi chat** (medium, read), or be missing in a helper, when Pi may not ask other agents: both kinds take the same waiting Pi program, which got its words at its start. `findReusableWarmProcess` in `connectors/pi/processes.ts`. It touches the rule that Sink adds no prompts.
- **28. "Allow everything" doesn't answer a question that is already open** in Pi (medium, read): you still have to press **Allow once**. `setPermissionModes` in `connectors/pi/connector.ts`.
- **31. A Codex program stays open** after its project is removed, when one of its chats was deleted before (medium, tried): the deleted chat still counts as using it. `entry.chats` in `connectors/codex/processes.ts`.
- **36. Pi chats from before 2026-12-20** with Ask or Deny saved can't start a Pi helper under **Same as the main chat** (low, tried). `modesLikeBoss` in `sessions/helper-chats.ts`; `PI_OLD_RULE_MODES` should count as `rules`.

## The screen

- **32. An older setting can win over a newer one** (medium) when two saves overlap and the first answers last (tried), or after the connection comes back (read). `web/src/state/live-settings.ts`, `applyBootstrapData` in `state/store.tsx`.
- **33. File names in replies make Sink look through the project again and again** (medium, read), up to 20,000 files each time, while a reply comes in and whenever files change. `server/src/named-files.ts`, `web/src/lib/named-files.ts`, `ReplyRows.tsx`.
