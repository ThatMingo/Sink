# Sink — File Explorer

How the File Explorer Module shows the working folder's files and folders and acts on them. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Tree

- File Explorer shows the working folder as a tree of folders and files.
- A folder's contents load only when the folder is opened.
- File Explorer draws only the rows on screen. Very large or fast-changing folders never freeze the tree or make memory grow without limit.
- The tree updates by itself when files change outside File Explorer, without polling.
- File Explorer watches the working folder only while File Explorer is shown in full. When File Explorer is shown in full again, the tree catches up at once.
- Hidden files, whose names start with a dot, are shown by default. A File Explorer Module option hides them in every project.
- Files and folders that Git ignores, such as dependencies and build output, show dimmed.
- Each working folder remembers which folders are open in its tree.
- **Collapse all** closes every open folder in the tree.

## Opening files

- Double-clicking a file opens it the same way a file link in the Chat opens a file (see `CHAT.md`).
- **Open in Code Editor** and **Open in Preview**, on right-click, open the file in that Module whatever the file type, so a file such as an HTML page can be read as code or seen as a page. **Open in Code Editor** isn't offered for PDF, Word and image files. While a Module is Off, or its Panel is in a Container that is Off, its item is grayed out and says why.
- **Open in default app**, on right-click, opens the file in the macOS default app for its file type. **Open in default app** works whatever Modules are On.
- Pressing Space on a selected file shows the macOS Quick Look preview. Quick Look works while the Preview Module is Off.
- **Reveal in File Explorer**, in the Code Editor and in Changed Files, shows the file in the tree, opens the folders above the file, and highlights the file.

## Marks

- Files with unsaved changes show the same unsaved dot as the Code Editor's file strip (see `CODE-EDITOR.md`).
- Files that the active session's agent changed are marked. The marks come from the active session's changed files and work while the Git Module is Off.
- While the Git Module is On, changed files also show Git letters (see `GIT.md`).
- Marks are worked out only for the rows on screen.

## File actions

- **New File** and **New Folder** create an item in the selected folder.
- **Rename**, **Copy**, **Cut**, **Paste** and **Duplicate** work on files and folders.
- Dragging files and folders inside the tree moves them.
- Several items can be selected and acted on at once. A click on the empty part of the tree clears the selection.
- Pasting, duplicating or dropping an item where its name already exists never overwrites. The new item's name gets "copy" added.
- **Delete** asks first, then deletes the items for good. Sink has no Trash. The Delete dialog warns when an item has unsaved changes.
- A file open in the Code Editor stays open when it's renamed or moved in File Explorer.
- **Reveal in Finder** shows the item in Finder.
- **Copy Path** copies the item's full path. **Copy Relative Path** copies the item's path inside the working folder.
- Dropping files from Finder onto a folder in the tree copies them into that folder.
- Dragging files out of the tree to Finder copies them there. Dragging a file to another app hands the file to that app.
- Dragging a file from the tree into the composer adds a reference to that file to the message, the same as choosing the file in the `@` list.

## Download and upload (web only, see `SINK-WEB.md`)

- A drop from Finder uploads in pieces and shows in the Transfers Panel as one row, with progress, Cancel and Retry. A broken-off upload carries on where it stopped; after a reload the row shows as paused, and dropping the same files on the same folder carries it on. Small files go up many at a time. Nothing lands in the project until a file is whole.

- **Download**, on a file's right-click menu, downloads the file. It shows in the Transfers Panel with its progress.
- **Download as zip**, on a folder's right-click menu, downloads the folder as one zip. **Download project as zip**, on the right-click menu of the empty part of the tree, does the same for the working folder. With several items selected, **Download as zip** puts them all in one zip, each under its path from the folder they share, named after that folder with the item count ("notes (3 items).zip"); the skipped-folders dialog shows only when a folder is among them.
- The zip is made while it downloads, so the download starts at once and the server keeps no copy.
- The zip leaves out folders named `node_modules`, `.git`, `dist`, `build`, `.next`, `.nuxt`, `.turbo`, `.cache`, `coverage`, `__pycache__` and `.venv`, at any depth. Before the download starts, a dialog lists them, each with its own tick box to put it in the zip. Sink remembers the ticks in this browser.
- Links are followed only to files inside the working folder. Linked folders are left out, so a link can't make the zip endless. Files that can't be read are left out, and the Transfers Panel says how many.

## Find

- **Find file** narrows the tree to the files whose names match what the user types.
- **Find file** searches only while the user types, with no file index kept.
- **Find file** skips folders that Git ignores.
- Clearing **Find file** brings back the full tree, with the same folders open as before.

A big, Finder-like view of the projects folder and Sink's storage is the Files Panel, the File Explorer Module's second Panel (web only, `SINK-WEB.md` "Files Panel").
