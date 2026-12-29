# Sink — Modules

Which parts of Sink are Modules, which are Core, and how Modules are turned On and Off. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Core

- Core is always on and can't be turned Off.
- Core keeps working whatever state the Modules are in.
- The sandbox and providers are part of Core (see `SANDBOX.md` and `PROVIDERS.md`).
- Core Panels: Project–Sessions, Chat, Composer, Approvals, Usage, Changed Files, Agent Activity, Steps, Plan, Breadcrumb, View, Edit Layout, Settings and Spacer. On the web, Transfers is a Core Panel too (see `SINK-WEB.md`).

## Modules

Each Module, its Panels, and whether it's On at first launch:

- **Code Editor:** the Code Editor Panel. On.
- **File Explorer:** the File Explorer Panel, and the Files Panel (web only, `SINK-WEB.md` "Files Panel"). On.
- **Git:** the Git Panel. On.
- **Terminal:** the Terminal Panel. On.
- **Preview:** the Preview Panel. On.
- **Run:** the Run Panel. Off.
- **Test:** the Test Panel. Off.
- **Server Stats:** the Server Stats Panel. Off.
- **Running Processes:** the Running Processes Panel. Off.
- **Diagrams:** no Panel. On.

## Turning Modules On and Off

- Modules are turned On and Off only in Settings: in Settings → Modules, and by **Restore defaults**, **Reset all settings** and **Import settings** (see `SETTINGS.md`).
- Module On/Off is global: the same in every project.
- Sink remembers each Module's On/Off across launches.
- Turning a Module Off never stops agents. Agents still run commands, use Git and edit files through their harness.
- Turning Off a Module that has running work or unsaved changes asks first. The Turn Off dialog lists what will stop or be lost, such as Terminal shells, Run commands, test runs and unsaved files.
- With unsaved files, the Turn Off dialog offers **Save and Turn Off**, **Discard and Turn Off**, and **Cancel**. Without unsaved files, the Turn Off dialog offers **Turn Off** and **Cancel**.
- Turning Off a Module with no running work and no unsaved changes happens at once, without asking.
- With every Module Off, Core and Settings still work, and any Module can be turned back On.
- Settings always opens from the app menu and with ⌘, even when the Settings Panel isn't in the layout.

## Loading and releasing

- Sink never turns a Module On or Off by itself.
- Sink loads a Module that's On when one of the Module's Panels is shown in full, or when the Module's own doc says that the Module's work is needed, such as Git watching the repository or Diagrams drawing a diagram on screen.
- Sink releases a Module that's On when none of the Module's Panels is shown in full, the Module's own doc says that the Module's work isn't needed, and the Module has no running work and no unsaved changes.
- A Module that's Off or released holds nothing and does nothing: no data, caches, watchers, timers or child processes.
- The memory of a Module that's Off or released is returned to macOS.
- Releasing a Module loses nothing, apart from a web page's scroll position and form input in Preview (see `PREVIEW.md`). When the Module loads again, its Panels come back as they were.

## Between Modules

- A Module never needs another Module to be On.
- An action that needs a Module that's Off is grayed out and says which Module to turn on.
- Menu commands of a Module that's Off are grayed out and say that the Module is Off.
- Keyboard shortcuts of a Module that's Off do nothing.

## Failures

- Slow or busy work in a Module never freezes the Chat or the window.
- A Module that fails never stops Core or the other Modules.
- When a Module fails, its Panels become Unavailable. Each of those Panels shows the error and a **Restart** button.
- **Restart** reloads only the failed Module.
- **Restart** asks first when it would stop running work.
- When a Module fails while none of its Panels is shown in full, Sink shows a macOS notification.
- A setting, **Notify when a Module fails**, is On by default. While the setting is Off, Sink sends no notification for a failed Module, and the failure shows only in the Module's Panels and on their tabs and icons (see `LAYOUT.md`).
- A notification for a failed Module stays in Notification Center until the user clears it.
- Sink never restarts a failed Module by itself.
- If Sink itself crashes, no edits are lost. At the next launch, the last active session opens, the layout comes back, and unsaved changes are recovered.

## Settings → Modules

- Settings has a Modules section. Core isn't listed there.
- The Modules section has one row per Module: its name, a one-line description, its Panels and its On/Off switch.
- A Module's own options sit under its row.
- A Module's options can be changed while the Module is Off.
- A button on each Module's row collapses and opens the Module's options.
- Turning a Module Off collapses its options.
- Choosing a search result inside collapsed options opens them (see `SETTINGS.md`).
- Turning On a Module whose Panels have never been in the layout places nothing. The Module's row says to place its Panels with Edit Layout → Add Panel.
