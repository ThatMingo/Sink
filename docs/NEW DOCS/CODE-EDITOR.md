# Sink — Code Editor

How the Code Editor Module opens, shows and edits code files. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Open files

- The Code Editor opens, edits and saves files, with syntax colors.
- Each working folder has its own open files. When the working folder changes, the Code Editor shows that folder's open files.
- Unsaved changes stay when the working folder changes, and are there again on return.
- Each open file keeps its own undo steps, cursor and scroll place. They are the same on return to that file.
- The open files show in a file strip, one entry per file. Clicking an entry shows that file.
- Entries in the file strip can be reordered by dragging and closed one by one.
- An entry with unsaved changes shows the unsaved dot in place of its close button.
- **Back** and **Forward** go to the places in files viewed recently.
- **Split right** shows two files side by side in one Code Editor Panel.
- **Split down** shows two files one above the other in one Code Editor Panel.
- The split button offers **Split right** and **Split down**. The Code Editor remembers the last choice.
- Splitting never changes the Panel's size. The two files share the Panel's space.
- Binary files, and files larger than a limit that the architects set, show a message instead of their content, with **Open in default app**.
- **Open in Preview** opens the current file in Preview. **Open in Preview** is offered for Markdown, HTML and CSV files.

## Saving

- **Save** (⌘S) saves the current file. **Save All** saves every unsaved file.
- No save ever goes over a file that changed on disk after the Code Editor read it. The Code Editor then asks what to keep, as below.
- Closing a file with unsaved changes asks first, with **Save**, **Discard** and **Cancel**.
- Reloading or closing Sink's page with unsaved changes asks first, with the browser's own question.
- If saving fails, Sink shows the error and the changes stay unsaved.
- The Code Editor keeps each file's text encoding and line endings as they are, and shows both.
- **Auto save** is a Code Editor Module option, Off by default. While **Auto save** is On, unsaved changes are saved by themselves shortly after typing stops.
- **Auto save** never overwrites a file that changed on disk after the Code Editor read it.
- If **Auto save** can't save a file, the Code Editor says why above the text and tries again by itself.

## Files changed outside the Code Editor

- Sink watches only the files that are open in the Code Editor.
- An open file without unsaved changes reloads by itself when the file changes on disk.
- **Reload changed files** is a Code Editor Module option, On by default. While **Reload changed files** is Off, the Code Editor says that the file changed on disk and offers **Reload**.
- An open file with unsaved changes never reloads by itself. When the file changes on disk, the Code Editor warns and offers **Keep my changes** and **Load from disk**. After **Keep my changes**, the next save goes over that version, never over a later one.
- After a lost connection, or when its project is shown again, each open file is compared with the disk.
- A file renamed or moved in the File Explorer stays open, and stays the one on the screen.
- An open file that is deleted or renamed outside Sink keeps its content in the Code Editor as unsaved, and the Code Editor says what happened.

## Editing

- New lines are indented by themselves.
- Closing brackets and quotes are added by themselves.
- **Find** and **Replace** work in the current file, with match case, whole words and regular expressions.
- Multiple cursors.
- Code folding.
- **Go to line** moves to a line number.
- A keyboard shortcut comments and uncomments the selected lines.
- Line numbers, word wrap, indent guides and visible whitespace are each a Code Editor Module option. Line numbers and indent guides are On by default. Word wrap and visible whitespace are Off by default.
- The Code Editor's text size is a Code Editor Module option (see `APP-BASICS.md`).
- The Code Editor's font is a Code Editor Module option. The option lists the fonts installed on the Mac. The default is Sink's code font.
- The Code Editor's bottom bar shows the cursor's line and column, the file's text encoding, its line endings and its language.
- An options menu at the right end of the Code Editor's bottom bar turns line numbers, word wrap, indent guides and visible whitespace On and Off, and changes the text size. These are the same Code Editor Module options as in Settings → Modules.

## Changes in color

- Changes show in color: added, removed and changed lines.
- A file opened from Changed Files shows the changes that the active session's agent made to it.
- A file opened from the Git Panel shows its changes since the last commit.
- A change opened from History is read-only.

## Across files

- **Search in all files** searches the contents of the working folder's files, only when the user asks, with no search index. It skips files that Git ignores.
- Choosing a search result opens that file at the match.
- **Quick open** (⌘P) lists the working folder's files whose names match what the user types. Quick open searches only while the user types, with no file index. It opens from anywhere in Sink, and the file it opens has keyboard focus.

## Ask Agent

- **Ask Agent**, on right-click on a selection, adds the selected text to the composer together with the file's path and the line numbers. Nothing is sent.
