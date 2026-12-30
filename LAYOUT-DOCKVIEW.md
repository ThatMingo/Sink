# Sink layout on Dockview: rule-by-rule map

Mapping only: no code or settings were changed. Written 2026-12-04 against `docs/NEW DOCS/LAYOUT.md` and the Layout part of `docs/NEW DOCS/FEATURES.md` (lines 51–124), `SINK-WEB.md` and Dockview's official documentation (dockview.dev) for **dockview-react 8.11.1**, the newest version (released 2026-12-03). Line numbers are the lines in those two files today.

## Summary

Every rule was checked one by one: **217 lines of LAYOUT.md** and **73 Layout lines of FEATURES.md**, 290 entries in all.

| Group | LAYOUT.md | FEATURES.md | Total |
|---|---:|---:|---:|
| Dockview does it | 30 | 11 | 41 |
| Built on top of Dockview | 141 | 44 | 185 |
| Works differently in Dockview | 9 | 3 | 12 |
| Replaced by SINK-WEB.md | 37 | 15 | 52 |
| **All** | 217 | 73 | 290 |

What the groups mean:

- **Dockview does it:** Dockview already behaves like the rule. The entry names the Dockview feature.
- **Built on top of Dockview:** Sink's own code does it, using Dockview where it helps. Most of these are Sink's Panels and frame, where Dockview isn't involved at all.
- **Works differently in Dockview:** Dockview behaves in a way you would notice. These are yours to decide; nothing was decided here.
- **Replaced by SINK-WEB.md:** the web brief already replaces the rule (mostly macOS window, Dock, menu bar and Quit). The entry names the part of `SINK-WEB.md` §7.

### The differences to decide, one by one

**Owner's decision, 2026-12-04: accept Dockview's way for all 9.** LAYOUT.md and FEATURES.md are not changed yet; the rules below still say Sink's old behaviour until the docs are updated.

Each one had the same three choices: **adapt** Dockview with its free API so Sink keeps its rule, **accept** Dockview's way, or **drop** the rule. Details, and what you would notice, are in "Works differently: details" at the end.

1. **Hiding or showing a Tile: which Tile gives or takes the space** (LAYOUT 107).
2. **Where you grab a Panel to move it** (LAYOUT 201).
3. **Drop zones on a Tile while dragging** (LAYOUT 204).
4. **Markers on Container and Floating sections while dragging** (LAYOUT 207, FEATURES 76).
5. **Edge markers on the main area while dragging** (LAYOUT 212, FEATURES 77).
6. **Where a Panel dropped as a tab lands** (LAYOUT 214).
7. **How far a Floating can travel** (LAYOUT 239).
8. **What you grab to move a Floating** (LAYOUT 240, FEATURES 71).
9. **Dragging inside a Floating in Edit Layout mode** (LAYOUT 241).

Items 3, 4 and 5 are about the same thing (what you see while dragging a Panel) and can be decided together. Items 8 and 9 are both about moving Floatings.

## Package and licence

- **Package for React:** `dockview-react` (React wrapper; it pulls in `dockview` and `dockview-core`). Install with `npm install dockview-react`; styles come from `dockview-react/dist/styles/dockview.css`. All three are MIT. Sink's `web/package.json` already lists `dockview-react` 8.11.1, from the earlier test.
- **Free vs paid:** Dockview's licence page lists 10 features that are only in the paid **dockview-enterprise** (commercial licence, 30-day trial): advanced tab overflow (search, recent-first), multi-row tabs, pinned tabs, DnD compass, smart guides, auto-hide edge groups, dock to edge groups, layout history (undo/redo), spatial keyboard navigation and keyboard docking. Without the licence these options do nothing.
- **Does Sink need any of them?** No rule in LAYOUT.md needs a paid feature. Sink's auto show/hide for Containers (LAYOUT 128) is different from Dockview's paid auto-hide (that one is a click-driven strip of icons with no hover), so Sink builds its own on its frame. The only place a paid feature comes up is one way to adapt item 3 (the DnD compass); free ways exist too.
- **Everything Sink uses is free:** the grid of groups, tabs with custom tab drawing, floating groups, hiding groups, size limits, drag and drop (including drags from outside Dockview, the drop position resolver and drop overlay shaping), locking, nested instances, header buttons, the tab right-click menu hook, and saving/loading (`toJSON`/`fromJSON`).

## The setup this map assumes

These are technical choices, made only so each rule could be mapped. They don't decide any difference above.

- **Main area:** one Dockview instance (`DockviewReact`). Its groups are the Tiles. Its floating groups are the Floatings.
- **Containers:** Sink's own frame places the Sidebar, Top Bar, Right Bar and Bottom Bar around the main area. Each Container holds its own nested Dockview instance, whose groups are the Container's sections. Dockview's free "edge groups" were not chosen: they hold one section per edge, can't split into several sections, and can't hold a Spacer.
- **Moving Panels between instances** (main area ↔ Containers) uses Dockview's free outside drag-and-drop events; Sink adds the Panel at the target and then removes it from the source.
- **Drag and drop is on only in Edit Layout mode** (`disableDnd` switched live). Dividers between Tiles work at any time; Container sections are `locked` outside Edit Layout mode.
- **Panels-as-icons, popups, signs, the View Panel, Add Panel, Save/Exit and the saved-layout record** are Sink's own code. Dockview has no Panels-as-icons.
- **Dockview extras Sink doesn't have** would be switched off: close buttons on tabs (Sink's own tab drawing has none), maximize, popout browser windows, Shift-drag to float or re-dock, collapsing edge groups, keyboard docking and the empty-layout watermark.

Notes from the earlier Dockview test (`dockview-migration/HANDOFF.md`, same version), still relevant:

- The Top Bar's nested instance rendered at 100 px tall instead of 48 px. That's Dockview's default group minimum (100 × 100 px); it can be lowered per group with group size limits (`constraints` / `api.setConstraints`), which the test report doesn't mention trying. A technical fix, not an owner decision, but it needs a proof.
- A Floating larger than a shrunk page kept its size (it moved but didn't shrink). Sink's rule (LAYOUT 244) only asks it to move.
- A plain restore on **Exit** lost resizes and show/hide made during Edit Layout mode; Sink must re-apply them (LAYOUT 225).

## Sink terms in Dockview

| Sink | Dockview | Notes |
|---|---|---|
| Window / main area | The page; the main area is the root `DockviewReact` element | The browser owns the window (SINK-WEB.md §7). |
| Tile | A **group** in the grid (`DockviewGroupPanel`, location `grid`) | Rows, columns and grids are the grid. Hide/show: group `api.setVisible`. Remove Tile: `api.removeGroup`. |
| Section | A **group** (in a Container's instance, a Floating, or a Tile) | A Tile holds one section, so in the main area Tile = group. |
| Panel | A **panel** (`addPanel({ id, component })`) | One Dockview panel per Sink Panel; the id is the Sink Panel's id. Content comes from Sink's Panel list through `components`. |
| Tab | A panel's **tab** in its group's tab row | Sink draws it with a custom tab renderer (`tabComponents` / `defaultTabComponent`): icon only, name on hover, signs. Reorder by drag in Edit Layout mode only. |
| Containers (Sidebar, Top Bar, Right Bar, Bottom Bar) | No direct match. Sink frame + one **nested Dockview instance** per Container | Closest Dockview feature is **edge groups** (`addEdgeGroup`), free but one section per edge; not used. Paid auto-hide edge groups not used. |
| Floating | A **floating group** (`addFloatingGroup`) | Can hold several sections. Options: `floatingGroupBounds`, `floatingGroupDragHandle`. Hide has no Dockview match (Sink saves and removes it). See items 7–9. |
| Panels shown as icons | No match | Sink draws the icon inside the group when it's smaller than the Panel's minimum; the group's Dockview minimum is one icon. Dockview's collapsed edge-group strip looks similar but isn't used. |
| Spacer | A special Sink panel alone in its own group | Tab row hidden (`group.header.hidden = true`), drops refused (`locked = 'no-drop-target'`), Containers only. |
| Edit Layout mode | No match; a Sink mode that switches Dockview options | Turns on drag and drop (`disableDnd: false`), unlocks Container instances, shows options buttons (header actions) and Add Panel. |
| Add Panel | **Outside drag and drop** (`onUnhandledDragOver`, `onDidDrop`) then `addPanel` | The list itself is Sink's popup. |
| Drop zones / markers | The **drop overlay** (`dropOverlayModel`, `dndEdges`, `onWillShowOverlay`, `dropPositionResolver`) | Dockview shows one preview at a time; see items 3–5. |
| Panel options (options button, right-click) | Header actions (`rightHeaderActionsComponent`) and the tab right-click hook (`getTabContextMenuItems`) | The menu items are Sink's. |
| View Panel | No match; a Sink Panel | Reads Dockview's groups and Floatings, shows/hides with group `api.setVisible`. |
| Popups (dropdowns, pickers, a Panel's icon popup) | No match; Sink transients drawn outside Dockview | Dockview's "popout groups" are separate browser windows, not popups, and aren't used. |
| Saved layout | `api.toJSON()` / `api.fromJSON()` per instance, saved on `onDidLayoutChange` | Plus Sink's own record (Container settings and sizes, hidden Floatings, each Panel's last place, Module-off Panels), saved on the server per user (§7). |
| Reset Layout | `api.clear()` then Sink builds the default layout | Asks first; grayed out in Edit Layout mode. |
| Show in Floating | `api.addFloatingGroup(panel)` or `panel.api.moveTo({ group })` |  |
| Remove from layout | `api.removePanel` | Sink keeps the Panel's last place. |
| Hidden Tile | Group hidden with `api.setVisible(false)` | Dockview keeps its place and size; see item 1 for where the space goes. |

## LAYOUT.md, rule by rule


### Basics

| Line | Rule | Group | How |
|---|---|---|---|
| 9 | "A Panel works the same wherever it's shown: in a Tile, a Container, a Floating or a popup." | Built on top of Dockview | One Sink Panel component per Panel id, rendered through Dockview's `components` map in every Dockview instance (main area, Containers, Floatings) and by Sink's own popup. |
| 10 | "A tab shows only its Panel's icon. Hovering over a tab shows the Panel's name." | Dockview does it | Custom tab renderer (`tabComponents` / `defaultTabComponent`): Sink's tab draws only the icon, with the Panel's name as hover text. |
| 11 | "Every Panel has a minimum size. The exact sizes are part of each Panel's design." | Dockview does it | Panel and group size limits (`minimumWidth`/`minimumHeight` on `addPanel`, group `api.setConstraints`). Sink keeps each Panel's minimum in its Panel list. |
| 12 | "A Panel shown in full always fills its place. The Panel's content adjusts to the size of the place." | Dockview does it | A Dockview panel always fills its group's content area (v8 reports the content size without the tab row). |
| 13 | "Below its minimum size, a Panel turns into an icon (see "Panels as icons")." | Built on top of Dockview | Sink sets each group's Dockview minimum to one icon, watches the Panel's size (`onDidDimensionsChange`) and draws the icon instead of the Panel below the Panel's own minimum. |
| 14 | "A Panel with nothing to show says so in one short line, and says what shows there. Where one action fills the Panel, such as **New shell** in the Terminal Panel, the Panel offers that action." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 15 | "Resizing is live: Panels follow the drag as it happens, apart from the Code Editor, Terminal and Preview Panels." | Dockview does it | Dividers (sashes) resize groups live while dragged. |
| 16 | "While a border is dragged, the Code Editor, Terminal and Preview Panels keep their last picture, stretched, and redraw once when the drag ends. The Code Editor, Terminal and Preview Panels are built so they can follow the drag live later." | Built on top of Dockview | Dockview has no public "resize started/ended" event; Sink watches the pointer on Dockview's dividers, shows a stretched snapshot of these three Panels during the drag and redraws once on release. |
| 17 | "A Panel that isn't shown in full draws nothing and fetches nothing just to show it. A Panel shown as an icon or as a background tab draws only its icon or tab, plus the signs listed in "Signs on tabs and icons"." | Dockview does it | Panel renderer `onlyWhenVisible` (the default): a background tab's content is taken out of the page. The icon, tab and signs are Sink's own tab renderer. "Fetches nothing" stays Sink's job inside each Panel. |
| 18 | "The work behind a Panel that isn't shown in full, such as an agent's turn or a Terminal shell, keeps going." | Built on top of Dockview | The work lives in Sink's store and on the server, not inside the Panel's on-screen part, so unmounting a hidden Panel stops nothing. |

### Panels

| Line | Rule | Group | How |
|---|---|---|---|
| 22 | "The Chat shows the active session. Panels that work on a project always show the working folder. With no active project, those Panels say that no project is open." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 24 | "Opening something shows the Panel it opens in: a session in the Chat, a code file in the Code Editor, a document in Preview. If that Panel's place is hidden, it's shown. If the Panel isn't in the layout, it goes back to its last place." | Built on top of Dockview | Sink remembers each Panel's last place and puts it back with `addPanel` (position next to a reference group) or shows its hidden Tile with group `api.setVisible(true)`. |
| 26 | "If the Panel that something opens in has never been placed, or its last place no longer exists, nothing opens. The action is grayed out and says to place that Panel with Add Panel. Sink never changes the layout by itself to make room for a Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. Sink checks its last-place record before offering the action. |
| 28 | "**Project–Sessions:** the tree of projects and their sessions." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 29 | "**Chat:** the active session's transcript and the composer." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 30 | "**Composer:** the composer on its own. It works on the active session, or on the Blank Chat while the Chat shows one." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 31 | "**Steps:** the steps of every turn in the active session (see `CHAT.md`). The Steps Panel always works on the active session." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 32 | "**Approvals:** every waiting approval, from all sessions and projects." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 33 | "**Usage:** rate limits and usage of every harness side by side, when the harnesses report them. Sink never asks a harness for usage just to fill the Usage Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 34 | "**Running Processes:** processes started from Sink (by agents, the Terminal, Run or Test), such as dev servers and watchers, with their port, RAM use and a Stop button." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 35 | "**Changed Files:** every file the agent changed in the active session, with + and − line counts. Clicking a file opens it in the Code Editor, with the change highlighted in color." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 36 | "**File Explorer:** the working folder's files and folders." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 37 | "**Code Editor:** open, read and edit code files, and see changes in color." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 38 | "**Git:** the working folder's Git status and actions." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 39 | "**Terminal:** the working folder's shells." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 40 | "**Preview:** shows documents and web pages, rendered." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 41 | "**Run:** the project's saved commands, with Start, Stop and their output." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 42 | "**Test:** the project's test command, its output and whether the run passed." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 43 | "**Server Stats:** live numbers from running local model servers (see `LOCAL-MODELS.md`)." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 44 | "**Agent Activity:** every working session across all projects: what each agent is doing, and what's waiting for the user." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 45 | "**Plan:** the active session's plan or to-do list, as a live checklist." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 46 | "**Phone Remote:** pair phones, see the addresses a phone can use, and manage paired phones (see `PHONE-REMOTE.md`)." | Replaced by SINK-WEB.md | §7 "Phone Remote": dropped. Phones use the same web app with a phone layout. |
| 47 | "**View:** one entry per Floating, then one entry per Tile. Clicking an entry shows or hides that Tile or Floating. The entry of a shown Tile or Floating shows the entry's icon and name. The entry of a hidden Tile or Floating shows only the entry's icon." | Built on top of Dockview | Sink's View Panel lists Floatings and Tiles from Dockview (`api.groups`, group location) and shows/hides Tiles with group `api.setVisible`. Floatings: see line 246. |
| 48 | "A Tile's View entry is named after the Panels inside." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 49 | "A Floating's View entry shows the icon and name of the Floating's first Panel, and the number of the Floating's other Panels, such as "Plan +2". Hovering over the entry lists all the Floating's Panels." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 50 | "With 4 or more Floatings, the View Panel shows one entry for all Floatings, with the number of Floatings, in place of one entry per Floating." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 51 | "Clicking the entry for all Floatings opens a list of the Floatings under the entry, in the order the Floatings were made." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 52 | "Clicking a Floating in the list of Floatings shows or hides that Floating. A shown Floating has a check in the list." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 53 | "The list of Floatings stays open until a click outside the list, or Esc." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 54 | "The entry for all Floatings looks selected while any Floating is shown." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 55 | "**Edit Layout:** the Edit Layout button. In Edit Layout mode: Add Panel, Save and Exit." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. Edit Layout mode itself: see the Terms map. |
| 56 | "**Settings:** opens the Settings window." | Replaced by SINK-WEB.md | §7 "Settings window": a Settings overlay in the same tab. |
| 57 | "**Breadcrumb:** shows the active project and session, and the worktree while the active session works in one." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 58 | "Clicking the project in the Breadcrumb opens a list of all projects, in the same order as the Project–Sessions Panel. The active project has a check. Choosing a project works the same as clicking the project's name in the Project–Sessions Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 59 | "Clicking the session in the Breadcrumb opens a list of the active project's sessions, in the same order as the Project–Sessions Panel. The active session has a check. Choosing a session opens it in the Chat." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 60 | "A Breadcrumb list closes on a choice, a click outside the list, or Esc." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 61 | "While the Chat shows a Blank Chat, the Breadcrumb shows only the project." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 62 | "With no active project, the Breadcrumb says that no project is open. Clicking it opens the list of projects." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 63 | "When the Breadcrumb is too narrow, the session's name is cut first, then the project's name." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 64 | "**Spacer:** empty space, for any Container. In the Top Bar, it's space for moving the window. In other Containers, it's a gap. Spacers can't go in Tiles or Floatings. Add Panel always offers a new Spacer. Any number of Spacers can be placed. A Spacer removed from the layout is gone." | Built on top of Dockview | A Spacer is a special Sink Panel alone in its own Container section, with the tab row hidden (`group.header.hidden`) and drops refused (group `locked = 'no-drop-target'`). Sink refuses Spacers in Tiles and Floatings in its drop handling. "Space for moving the window" is true in the installed app in Chrome and Edge; in a browser tab the browser owns the window (§7 "Window, title bar"). |
| 66 | "There is only ever one composer." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 68 | "While the Composer Panel is in the layout and its place is shown, the Chat Panel has no composer, and its transcript runs to the bottom of the Chat Panel." | Built on top of Dockview | Sink decides from Dockview's state (is the Composer panel in the layout, is its group shown) which composer to draw. |
| 69 | "The Chat Panel has no composer even when the Composer Panel is an icon or a background tab." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 70 | "The Chat Panel shows its own composer only when the Composer Panel isn't in the layout, or its place is hidden." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 71 | "Switching between the two composers is instant." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 73 | "While the Steps Panel is in the layout and its place is shown, the Chat Panel shows no steps. The steps show in the Steps Panel." | Built on top of Dockview | Same check as line 68, for the Steps Panel. |
| 74 | "The Chat Panel shows no steps even when the Steps Panel is an icon or a background tab." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 75 | "The Chat Panel shows the steps only when the Steps Panel isn't in the layout, or its place is hidden." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 77 | "While the Changed Files Panel is in the layout and its place is shown, the Chat Panel's replies have no Files changed list. The changed files show in the Changed Files Panel." | Built on top of Dockview | Same check as line 68, for the Changed Files Panel. |
| 78 | "The Chat Panel's replies have no Files changed list even when the Changed Files Panel is an icon or a background tab." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 79 | "The Chat Panel's replies show the Files changed list only when the Changed Files Panel isn't in the layout, or its place is hidden." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 81 | "The typed text and attachments belong to the session, or to the project while the Chat shows a Blank Chat. They never belong to a Panel. Switching between the two composers never loses them." | Built on top of Dockview | Drafts live in Sink's store (by session or project), never in the Panel component, so Dockview unmounting a Panel loses nothing. |

### Default layout

| Line | Rule | Group | How |
|---|---|---|---|
| 85 | "**Sidebar:** Project–Sessions, with File Explorer and Git as tabs in the same section. Settings in its own section at the bottom." | Built on top of Dockview | Sink builds the default layout with Dockview API calls (`addPanel`, `addGroup`) in the Sidebar's Dockview instance. |
| 86 | "**Top Bar:** Breadcrumb on the left. View and Edit Layout at the right end, with View just left of Edit Layout." | Built on top of Dockview | Same, in the Top Bar's instance; the Spacer (line 64) pushes View and Edit Layout to the right end. |
| 87 | "**Main area:** one Tile with the Chat. Code Editor, Preview and Terminal each have a Tile that starts hidden: Code Editor left of the Chat, Preview right of it, Terminal below it." | Built on top of Dockview | Chat added first, then Code Editor, Preview and Terminal next to it with `position: { referenceGroup, direction }`, each then hidden with group `api.setVisible(false)`. |
| 88 | "All other Panels start outside the layout. They are placed with Add Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |

### Interactions

| Line | Rule | Group | How |
|---|---|---|---|

#### Tiles

| Line | Rule | Group | How |
|---|---|---|---|
| 94 | "Tiles can form rows, columns and grids in the main area." | Dockview does it | The Dockview grid: groups in rows and columns. |
| 95 | "Tiles can be split inside each other, to any depth. A column can hold rows, and a row can hold columns." | Dockview does it | The Dockview grid nests rows inside columns to any depth. |
| 96 | "In Edit Layout mode, dropping a Panel on a Tile's left, right, top or bottom drop zone splits that Tile in two, half each. The window doesn't change." | Dockview does it | Drop on a group's edge with `dropSizing: 'split'` (the default) halves the target group. Edit-mode gating: see line 196. |
| 97 | "When a Tile is removed, moved away or closes, its space is handed back the same way as when it's hidden." | Dockview does it | Removing a group and hiding a group hand back space the same way in Dockview. How that way differs from Sink's neighbour rule is item WD-1 (line 107). |
| 98 | "A hidden Tile keeps its place and size. Showing it brings it back there." | Dockview does it | Group `api.setVisible(false)`: the group keeps its place in the grid and Dockview remembers its size for when it's shown again. |
| 99 | "Dragging the border between two Tiles resizes both, at any time. No gaps are left." | Dockview does it | Dividers (sashes) between groups, usable at any time; groups always fill the grid with no gaps. |
| 100 | "Showing a Tile that becomes a whole outer column or row of the main area grows the window on that side." | Replaced by SINK-WEB.md | §7 "Window, title bar, window growing or shrinking": dropped. Showing an outer Tile takes space inside the page. |
| 101 | "Hiding a whole outer column or row shrinks the window back to the size and position it had before." | Replaced by SINK-WEB.md | §7 "Window ... growing or shrinking": dropped. |
| 102 | "When the window grows or shrinks on one side, the window's opposite edge stays in place, and the other Tiles keep their size." | Replaced by SINK-WEB.md | §7 "Window ... growing or shrinking": dropped. |
| 103 | "If the display has no room on that side, the window grows toward the other side instead." | Replaced by SINK-WEB.md | §7 "Window ... growing or shrinking": dropped. |
| 104 | "If the display has no room on either side, the Tiles shrink instead, only as much as needed to fit, never below their minimum sizes." | Replaced by SINK-WEB.md | §7: "the other Tiles shrink, never below their minimum sizes". Dockview does that shrinking (group minimums). |
| 105 | "Whenever the window doesn't fit on its display, the Tiles shrink only as much as needed to fit, never below their minimum sizes." | Replaced by SINK-WEB.md | §7: the browser owns the window. Dockview shrinks groups down to their minimums when the page gets smaller. |
| 106 | "When the window's smallest size is larger than the display, the window keeps its smallest size and extends past the display. Sink says that the layout doesn't fit, and names **Reset Layout**." | Replaced by SINK-WEB.md | §7 drops the window part. The "layout doesn't fit, use Reset Layout" message stays, built by Sink when the page is smaller than the minimums. |
| 107 | "Showing or hiding a Tile inside a column or row doesn't change the window. The neighboring Tile in that column or row gives up or takes back the space." | **Works differently** (item 1) | See item 1: Hiding or showing a Tile: which Tile gives or takes the space. |
| 108 | "When a Tile is too small for its Panel, the Panel turns into an icon. A Tile is never smaller than one icon." | Built on top of Dockview | Same mechanism as line 13: the group's Dockview minimum is one icon, Sink draws the icon below the Panel's minimum. |
| 109 | "The window can't be smaller than its Tiles and Containers at their minimum sizes." | Replaced by SINK-WEB.md | §7: the browser owns the window. Dockview never shrinks groups below their minimums. |
| 110 | "Tiles can be shown and hidden from the View Panel or the View menu, at any time." | Built on top of Dockview | View Panel calls group `api.setVisible`. "View menu" is replaced by §7 (show/hide shortcuts and the View Panel). |
| 111 | "When all Tiles are hidden, the main area stays at its last size, empty." | Built on top of Dockview | The main area is Sink's frame around the Dockview element, so it keeps its size when every group in it is hidden. |
| 112 | "In Edit Layout mode, a whole Tile can be dragged to a new spot. It snaps to the other Tiles." | Dockview does it | Dragging a whole group by the empty part of its tab row moves it; it snaps into the grid at the drop target. |
| 113 | "In Edit Layout mode, **Remove Tile** takes a Tile away. Its Panels leave the layout." | Built on top of Dockview | Panel option calls `api.removeGroup`; Sink marks its Panels as out of the layout. |
| 114 | "When the last Panel leaves a Tile, the Tile closes." | Dockview does it | `closeEmptyGroups` (on by default): an empty group is removed. |

#### Containers

| Line | Rule | Group | How |
|---|---|---|---|
| 118 | "The Sidebar is on the left edge, and the Right Bar on the right edge. Both reach from the top row to the window's bottom edge…" | Built on top of Dockview | Sink's own frame (CSS or Dockview's free Splitview/Gridview component) places the Containers around the main area. |
| 119 | "The Top Bar is on the top edge, across the whole window… The Bottom Bar is on the bottom edge, between the Sidebar and the Right Bar." | Built on top of Dockview | Same frame as line 118. |
| 120 | "A Container's sections can sit side by side, stacked, or both." | Built on top of Dockview | Each Container hosts its own nested Dockview instance ("Nested instances"); its groups are the Container's sections, in rows, columns or both. Dockview's free edge groups hold one section per edge only, so they don't fit this rule. |
| 121 | "A Container's sections don't have to fill it. Sections can sit at either end, with empty space between. Empty space in the Top Bar moves the window." | Built on top of Dockview | Groups always fill their Dockview instance; Sink's Spacer section (line 64) makes the empty space. The window-moving part is replaced by §7. |
| 122 | "In Edit Layout mode, a Spacer can be resized by dragging its edge." | Built on top of Dockview | The Spacer's section has a normal Dockview divider; it's only draggable while the Container instance is unlocked (Edit Layout mode). |
| 123 | "Dragging a Container's edge resizes the Container, at any time. Each Container remembers its size." | Built on top of Dockview | Sink's frame handles the Container's outer edge and stores the size. |
| 124 | "In Edit Layout mode, dragging the border between two sections of a Container resizes those sections." | Built on top of Dockview | Container instances run with Dockview's `locked` option outside Edit Layout mode (no section resizing), unlocked inside it. |
| 125 | "Each Container has three settings, in Settings → Layout → Containers:" | Built on top of Dockview | Settings → Layout; Sink's own code. |
| 126 | "**On / Off:** a Container that's Off takes no space and has no show/hide button or View menu entry. The Sidebar and the Top Bar start On. The Right Bar and the Bottom Bar start Off." | Built on top of Dockview | Off: Sink removes the Container's Dockview instance and keeps its saved state (`toJSON`). |
| 127 | "**Show/hide:** while Show/hide is Off, the Container is always shown. The Container can still be resized, but not hidden, and has no show/hide button. On by default." | Built on top of Dockview | Sink's frame and Settings. |
| 128 | "**Auto show/hide:** the Container hides while not in use and comes back when the mouse reaches its edge. Off by default. Only available while Show/hide is On." | Built on top of Dockview | Sink's frame reveals the Container when the pointer reaches the edge. Dockview's own auto-hide edge groups are Enterprise-only and click-driven, so they aren't used. |
| 129 | "While a Container is Off, Settings → Layout shows only the Container's On / Off setting." | Built on top of Dockview | Settings → Layout; Sink's own code. |
| 130 | "Turning a Container Off takes its Panels out of the window. Turning it On again puts them back where they were." | Built on top of Dockview | Turning On rebuilds the Container's instance from the saved state (`fromJSON`). |
| 131 | "A Container that can be hidden is shown and hidden from the View menu, with a keyboard shortcut, and with its show/hide button." | Built on top of Dockview | Sink's frame, shortcuts and buttons. "View menu" is replaced by §7. |
| 132 | "The show/hide buttons sit together right after the window buttons, in the top-left corner. They stay visible while the Containers are hidden." | Built on top of Dockview | Sink's frame. In a browser tab there are no window buttons, so the buttons sit alone in the top-left corner. In the installed app (Chrome, Edge) they stand right after them (`web/src/lib/title-strip.ts`). |
| 133 | "A setting in Settings → Layout hides all show/hide buttons. The View menu and keyboard shortcuts still work." | Built on top of Dockview | Settings → Layout; Sink's own code. |
| 134 | "Hiding every Container and Tile is allowed. The View menu in the macOS menu bar always brings them back." | Replaced by SINK-WEB.md | §7 "macOS menus": what the View menu brings back is brought back with the show/hide shortcuts and the View Panel. |
| 135 | "An auto-hidden Container shows no sign while hidden. An auto-hidden Container never opens by itself." | Built on top of Dockview | Sink's frame. |
| 136 | "When a Container is too small for its Panels, the Panels turn into icons. A Container is never smaller than one icon." | Built on top of Dockview | Same mechanism as line 13, inside the Container's instance. |

#### Panels as icons

| Line | Rule | Group | How |
|---|---|---|---|
| 140 | "Clicking a Panel's icon opens the Panel in a popup next to the icon, on the side facing the middle of the window." | Built on top of Dockview | Sink's own popup, drawn outside Dockview. Dockview has nothing like Panels-as-icons. |
| 141 | "The popup opens over the main area, starting at the main area's edge, and never covers the icon's own Container." | Built on top of Dockview | Sink's own popup. |
| 142 | "The popup lines up with the icon, and moves only as far as needed to stay inside the window." | Built on top of Dockview | Sink's own popup. |
| 143 | "The Panel works fully in the popup." | Built on top of Dockview | Sink's own popup renders the same Panel component. |
| 144 | "One popup is open at a time." | Built on top of Dockview | Sink's own popup. |
| 145 | "The popup closes on a click outside it, on Esc, or on a second click on the icon." | Built on top of Dockview | Sink's own popup. |
| 146 | "Closing the popup loses nothing." | Built on top of Dockview | Sink's own popup; Panel state lives in Sink's store. |
| 147 | "A Panel turns into an icon when its space gets smaller than its minimum size, and turns back only when the space is a little bigger than that minimum, so it doesn't flicker between icon and full Panel during resizing." | Built on top of Dockview | Sink's icon switch (line 13) uses two thresholds. |
| 148 | "The popup can be resized. It remembers its size for that Panel." | Built on top of Dockview | Sink's own popup. |
| 149 | "The popup is resized by its edges, apart from the edge facing the icon. Those edges show the resize pointer." | Built on top of Dockview | Sink's own popup. |
| 150 | "A popup is never smaller than its Panel's minimum size, and never larger than the window." | Built on top of Dockview | Sink's own popup. |

#### Signs on tabs and icons

| Line | Rule | Group | How |
|---|---|---|---|
| 154 | "These signs show on a Panel's tab and on the Panel's icon:" | Built on top of Dockview | Sink's tab renderer (line 10) and icon draw the signs from Sink's store. |
| 156 | "**Approvals:** the number of waiting approvals. At zero, no number shows." | Built on top of Dockview | Sink's tab renderer and icon. |
| 157 | "**Project–Sessions:** every session sign that any session row shows, each sign once (see `PROJECTS-SESSIONS.md`)." | Built on top of Dockview | Sink's tab renderer and icon. |
| 158 | "**Code Editor:** the unsaved dot, while any file open in the Code Editor has unsaved changes, in any project (see `CODE-EDITOR.md`)." | Built on top of Dockview | Sink's tab renderer and icon. |
| 159 | "**Git:** the number of changed files (see `GIT.md`)." | Built on top of Dockview | Sink's tab renderer and icon. |
| 160 | "**Steps:** the working sign, while the active session is working." | Built on top of Dockview | Sink's tab renderer and icon. |
| 161 | "Any Panel that is Unavailable shows the failed sign." | Built on top of Dockview | Sink's tab renderer and icon. |

#### Window

| Line | Rule | Group | How |
|---|---|---|---|
| 165 | "Sink's window has no title bar. The window is moved by dragging any empty space at its top." | Built on top of Dockview | In the installed app in Chrome and Edge: Sink's frame fills the title strip (`web/src/lib/title-strip.ts`). Elsewhere the browser owns the window (§7 "Window, title bar"). |
| 166 | "The window buttons (close, minimize, full screen) are always usable." | Built on top of Dockview | In the installed app in Chrome and Edge: nothing of Sink lies under them. Elsewhere the browser draws them outside the page. |
| 167 | "The top row runs across the window, in the page background's color, 44 points high. The window buttons, the show/hide buttons, the Top Bar and the browser's own buttons stand in it… Everything else starts under it, at one height…" | Built on top of Dockview | Sink's frame (`web/src/lib/title-strip.ts`, `web/src/App.tsx`), the same in a browser tab and in the installed app. |
| 168 | "While the Top Bar is Off, the window can still be moved by the empty space around the window buttons." | Built on top of Dockview | In the installed app in Chrome and Edge. |
| 169 | "Closing the window doesn't quit Sink. Sink keeps running, and agents keep working." | Replaced by SINK-WEB.md | §7 "Quit Sink": closing the tab stops nothing; agents run on the server. |
| 170 | "While the window is closed or minimized, no Panel counts as shown in full." | Built on top of Dockview | On the web: while the tab is hidden (Page Visibility API), Sink counts no Panel as shown in full. §7 doesn't drop this rule. |
| 171 | "The Dock icon stays while the window is closed." | Replaced by SINK-WEB.md | §7 "Dock icon": the tab title and browser notifications. |
| 172 | "Clicking the Dock icon, or opening Sink again while it runs, brings the window back." | Replaced by SINK-WEB.md | §7 "Dock icon". |
| 173 | "The menu bar icon's menu has **Open Sink**, **Settings**, the running harness programs and **Quit Sink**." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 174 | "Each running harness program in the menu bar icon's menu offers **Close harness** (see `HARNESSES.md`)." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 175 | "**Open Sink** in the menu bar icon's menu brings the window back. **Settings** opens the Settings window." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 176 | "The menu bar icon has three looks: normal, working while any session is working in Sink, and approval waiting while any waiting approval waits." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 177 | "When a session is working and a waiting approval waits at the same time, the menu bar icon shows approval waiting." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 178 | "The menu bar icon never moves. The menu bar icon changes only when a session's state changes, with no polling." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 179 | "The Computer Use icon shows in the menu bar while an agent uses the computer (see `COMPUTER-USE.md`)." | Replaced by SINK-WEB.md | §7 "Computer Use": dropped. |
| 180 | "While an agent uses the computer, the Dock icon's menu offers **Stop** for that session." | Replaced by SINK-WEB.md | §7 "Computer Use" and "Dock icon". |
| 181 | "Sink quits only from **Quit Sink** in the menu bar icon's menu, **Quit** in the Dock icon's menu, or **Quit Sink** in the app menu (⌘Q)." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 182 | "Quitting Sink with running work or unsaved changes asks first. The Quit dialog lists all running work that will stop." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 183 | "With unsaved files, the Quit dialog offers **Save and Quit**, **Discard and Quit**, and **Cancel**. Without unsaved files, the Quit dialog offers **Quit** and **Cancel**." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 184 | "Quitting stops the running work that the Quit dialog lists." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 185 | "Quitting with no running work and no unsaved changes happens at once, without asking." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 186 | "A setting, **Show menu bar icon**, is On by default. While the setting is Off, Sink has no menu bar icon. The Computer Use icon still shows while the setting is Off." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 187 | "While waiting approvals wait, the Dock icon shows how many. The number changes only when a waiting approval arrives, or is answered, canceled or expires." | Replaced by SINK-WEB.md | §7 "Dock icon, number and bounce": the tab title shows the count, e.g. "(2) Sink". |
| 188 | "When a new waiting approval arrives while Sink isn't the front app, the Dock icon bounces once." | Replaced by SINK-WEB.md | §7 "Dock icon, number and bounce": a browser notification while the tab isn't focused. |
| 189 | "A setting, **Open at login**, is Off by default. While the setting is On, Sink starts when the user logs in to the Mac, with the window closed." | Replaced by SINK-WEB.md | §7 "Open at login": dropped. |

#### Edit Layout mode

| Line | Rule | Group | How |
|---|---|---|---|
| 193 | "Edit Layout mode starts from the Edit Layout button, the View menu, or a keyboard shortcut." | Built on top of Dockview | Sink's button and shortcut. "View menu" is replaced by §7. |
| 194 | "Everything that Edit Layout mode draws, such as outlines, markers, drop zones and the Add Panel list, is loaded only while Edit Layout mode is on, and released when Edit Layout mode ends." | Built on top of Dockview | Sink loads its Edit Layout code (overlays, Add Panel list, options menus) only while the mode is on. Dockview's own drag-and-drop code is part of the library and always loaded, but idle. |
| 195 | "Agents, terminals and sessions keep working while Edit Layout mode is on." | Built on top of Dockview | Nothing in Dockview stops Sink's work. |
| 196 | "Changing what is where needs Edit Layout mode: moving Panels and Tiles, Add Panel, Remove from layout, Show in Floating, Remove Tile, reordering tabs, and resizing the sections of a Container." | Built on top of Dockview | Sink turns Dockview's drag and drop on only in Edit Layout mode (`disableDnd` through `api.updateOptions`), and shows Add Panel, Remove, Show in Floating and Remove Tile only then. |
| 197 | "Resizing Tiles and Containers works at any time, with or without Edit Layout mode." | Dockview does it | Dividers work whether drag and drop is on or off. |
| 198 | "Showing and hiding Tiles and Containers works at any time, with or without Edit Layout mode." | Built on top of Dockview | Group `api.setVisible` and Sink's frame work at any time. |
| 199 | "While Edit Layout mode is on, hidden Tiles show in their places, marked as hidden. They stay hidden after Edit Layout mode ends." | Built on top of Dockview | In Edit Layout mode Sink shows hidden groups (`api.setVisible(true)`) with a "Hidden" mark over them and hides them again when the mode ends. Where their space comes from is the same as WD-1. |
| 200 | "Showing hidden Tiles in Edit Layout mode never changes the window's size. The other Tiles make room." | Built on top of Dockview | On the web the window never changes size anyway (§7). Which Tiles make room is the same as WD-1. |
| 201 | "While Edit Layout mode is on, dragging a Panel moves it instead of using it." | **Works differently** (item 2) | See item 2: Where you grab a Panel to move it. |
| 202 | "While a Panel is being dragged, the other Panels stay where they are and keep their last picture, without redrawing. Their work keeps going, and they catch up on the drop. Signs on tabs and icons, the Dock icon and the menu bar icon still update." | Built on top of Dockview | Dockview doesn't redraw other groups during a drag (it only draws a drop preview). Sink pauses its Panels' drawing between `onWillDragPanel`/`onWillDragGroup` and the drop, while signs keep updating. |
| 203 | "While a Panel is being dragged, only the drop zone or marker under the pointer changes. Nothing else in the window moves." | Dockview does it | During a drag Dockview only draws the drop preview; nothing else moves. |
| 204 | "In the main area, the Tile under the pointer shows five drop zones: center, left, right, top and bottom." | **Works differently** (item 3) | See item 3: Drop zones on a Tile while dragging. |
| 205 | "Dropping a Panel on a Tile's center drop zone puts both Panels in one section, as tabs." | Dockview does it | Drop on a group's center: the panel joins that group as a tab. |
| 206 | "Dropping a Panel on a Tile's left, right, top or bottom drop zone creates a new Tile on that side." | Dockview does it | Drop on a group's left, right, top or bottom: a new group on that side. |
| 207 | "While a Panel is being dragged, markers show on all four sides of every section of the Container or Floating under the pointer. Other Containers and Floatings show no markers." | **Works differently** (item 4) | See item 4: Markers on Container and Floating sections while dragging. |
| 208 | "A marker reacts to the pointer in a wider area than the marker is drawn." | Dockview does it | `dropOverlayModel` → `activationSize` sets how close the pointer must be; the drawn size is set separately (`size`). |
| 209 | "Dropping a Panel on a section's marker creates a new section on that side of the section." | Dockview does it | Drop on a section's edge inside the Container's or Floating's instance makes a new group on that side. |
| 210 | "Dropping a Panel on a section of a Container or a Floating adds the Panel to that section as a tab." | Dockview does it | Drop on a section's center: it joins as a tab. |
| 211 | "A Spacer takes no tabs. Dropping a Panel on a Spacer does nothing." | Dockview does it | Group `locked = 'no-drop-target'` on the Spacer's section turns off all its drop zones. |
| 212 | "While a Panel is being dragged over the main area, an edge marker shows on each outer edge of the main area." | **Works differently** (item 5) | See item 5: Edge markers on the main area while dragging. |
| 213 | "Dropping a Panel on an edge marker adds a new Tile across the whole main area: a full-width row at the top or bottom, or a full-height column at the left or right." | Dockview does it | Dropping on the outer edge of the layout (`dndEdges`) makes a full-width row or full-height column. |
| 214 | "A Panel dropped into a section as a tab goes after the section's last tab." | **Works differently** (item 6) | See item 6: Where a Panel dropped as a tab lands. |
| 215 | "Layout changes in Edit Layout mode apply at once, with no animation." | Dockview does it | Dockview has no layout animation. |
| 216 | "While Edit Layout mode is on, each Panel that isn't shown as an icon has an options button." | Built on top of Dockview | A header action (`rightHeaderActionsComponent`) shown only in Edit Layout mode. |
| 217 | "While Edit Layout mode is on, right-clicking a Panel or a Panel's icon opens the Panel's options." | Built on top of Dockview | Tab right-click uses Dockview's free context menu hook (`getTabContextMenuItems`) with Sink's items; right-click on the Panel or its icon is Sink's own. |
| 218 | "**Remove from layout** is a Panel option. The Panel can be placed again with Add Panel." | Built on top of Dockview | Calls `api.removePanel`; Sink records the Panel as out of the layout with its last place. |
| 219 | "**Add Panel** opens a list of all Panels. Panels that aren't in the layout are marked. Dragging a Panel from the list into a place puts it there." | Built on top of Dockview | Sink's Add Panel list as an outside drag source, using Dockview's free external drag and drop (`onUnhandledDragOver`, `onDidDrop`), then `addPanel` at the drop target. |
| 220 | "In the Add Panel list, a Panel whose Module is turned Off is grayed out and says that its Module is Off. It can't be placed until its Module is turned On in Settings." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 221 | "A Panel that has never been in the layout doesn't appear by itself. It is placed with Add Panel." | Built on top of Dockview | Sink never adds a Panel to Dockview except from Add Panel or its last-place record. |
| 222 | "Clicking a tab switches to it, at any time." | Dockview does it | Clicking a tab activates it; Dockview's tab clicks keep working when drag and drop is off. |
| 223 | "In Edit Layout mode, dragging a tab changes the order of the tabs." | Dockview does it | Tab reordering by drag, switched on only in Edit Layout mode (line 196). |
| 224 | "**Save** keeps the changes and ends Edit Layout mode, without asking anything." | Built on top of Dockview | Save sends Dockview's `toJSON()` of every instance, plus Sink's own layout record, to the server. |
| 225 | "Leaving Edit Layout mode any other way, with **Exit** or by quitting Sink, drops every change that needs Edit Layout mode made since the mode started." | Built on top of Dockview | Sink keeps the layout from when the mode started and restores it with `fromJSON`, then re-applies the resizes and show/hide made since (an earlier test found a plain restore loses them). |
| 226 | "Changes waiting in Edit Layout mode never make Quit ask first." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 227 | "Resizing, showing and hiding apply at once and stay after **Exit**." | Built on top of Dockview | Same mechanism as line 225. |
| 228 | "While Edit Layout mode is on, Sink's automatic saving keeps the layout from before Edit Layout mode started, until **Save**." | Built on top of Dockview | Sink's auto-save pauses structural saving during the mode; Dockview is not involved. |
| 229 | "After a crash during Edit Layout mode, Sink starts with the layout from before Edit Layout mode started." | Built on top of Dockview | Server keeps the pre-edit layout until Save (as line 228). |
| 230 | "If saving the layout fails, Sink shows an error and stays in Edit Layout mode. No changes are lost." | Built on top of Dockview | Sink's save code. |
| 231 | "Closing the window doesn't end Edit Layout mode. The changes wait for **Save** or **Exit**." | Built on top of Dockview | On the web, closing the tab means Sink must keep the pending edit on the server to honour this; Dockview is not involved. |
| 232 | "While Edit Layout mode is on, the Edit Layout Panel shows Add Panel, Save and Exit. The View menu shows the same three." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. "View menu" is replaced by §7. |
| 233 | "While Edit Layout mode is off, the Edit Layout Panel shows only the Edit Layout button." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |

#### Floatings

| Line | Rule | Group | How |
|---|---|---|---|
| 237 | "In Edit Layout mode, **Show in Floating** (a Panel option) moves the Panel into a new Floating, or into one that already exists." | Dockview does it | `api.addFloatingGroup(panel)` for a new Floating; `panel.api.moveTo({ group })` for an existing one. |
| 238 | "A Floating can hold several sections and tabs, like a Container." | Dockview does it | A floating group hosts its own nested grid: several groups (sections) with tabs. |
| 239 | "A Floating can be dragged anywhere in the window and resized like a window. It remembers its size and position." | **Works differently** (item 7) | See item 7: How far a Floating can travel. |
| 240 | "A Floating is dragged by its edge, or by the empty space in the top row of any of its sections." | **Works differently** (item 8) | See item 8: What you grab to move a Floating. |
| 241 | "While Edit Layout mode is on, dragging inside a Floating moves a Panel, and the Floating moves only by its edge." | **Works differently** (item 9) | See item 9: Dragging inside a Floating in Edit Layout mode. |
| 242 | "A Floating always shows **Hide** and **Close**." | Built on top of Dockview | Hide and Close as a header action on floating groups (`rightHeaderActionsComponent`). |
| 243 | "A Floating's edge shows the resize pointer." | Dockview does it | Floating groups have resize handles on their edges with the resize pointer. |
| 244 | "When the window shrinks, a Floating moves to stay inside it." | Dockview does it | `floatingGroupBounds: 'boundedWithinViewport'`. An earlier test found that a Floating bigger than the shrunk page keeps its size (it moves but doesn't shrink); Sink's rule only asks it to move. |
| 245 | "When a Floating is too small for its Panels, they turn into icons. A Floating is never smaller than one icon." | Built on top of Dockview | Same mechanism as line 13, inside the Floating. |
| 246 | "**Hide** on a Floating hides it. It stays in the layout, and its entry in the View Panel brings it back." | Built on top of Dockview | Dockview has no hidden Floating. Sink saves the Floating (`serializeGroup`), removes it, and brings it back with `addGroupFromJSON`. |
| 247 | "**Close** on a Floating removes it. Its Panels leave the layout." | Built on top of Dockview | Close calls the group's `api.close()`; Sink marks its Panels as out of the layout. |
| 248 | "Hide and Close on a Floating work at any time." | Built on top of Dockview | Sink's header action works with drag and drop on or off. |
| 249 | "In Edit Layout mode, dragging a Panel out of a Floating into a Tile or a Container moves it there." | Built on top of Dockview | Into a Tile: Dockview does it (same instance). Into a Container (another instance): Sink moves it on `onDidDrop`, adds it at the target and removes it from the Floating. |
| 250 | "When the last Panel leaves a Floating, the Floating closes." | Dockview does it | `closeEmptyGroups`: the empty floating group is removed. |

#### Saved layout

| Line | Rule | Group | How |
|---|---|---|---|
| 254 | "Sink saves the layout by itself, including the window's size and position, and restores it at launch." | Replaced by SINK-WEB.md | §7 "Saved layout and window size": saved on the server per user, the same on every device. Dockview `toJSON` on `onDidLayoutChange` feeds it. |
| 255 | "If the saved layout can't be read at launch, Sink uses the default layout and says so." | Built on top of Dockview | `fromJSON` inside a check; on failure Sink builds the default layout and says so. |
| 256 | "**Reset Layout** (View menu) returns to the default layout, after asking first. It doesn't change any settings." | Built on top of Dockview | Sink rebuilds the default layout (`api.clear()` then line 85–87). "View menu" is replaced by §7. |
| 257 | "While Edit Layout mode is on, **Reset Layout** is grayed out and says to Save or Exit first." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |

#### Modules and the layout

| Line | Rule | Group | How |
|---|---|---|---|
| 261 | "When a Module is turned Off, its Panels leave the window. The layout remembers where they were." | Built on top of Dockview | Sink removes the Module's panels (`api.removePanel`) and keeps their places in its own record. |
| 262 | "When a Module is turned On, its Panels return to where they were." | Built on top of Dockview | Sink re-adds them (`addPanel` next to their recorded place). |
| 263 | "Turning a Module Off never closes a Tile or a Floating. A Tile or a Floating left with only Panels of Modules that are Off leaves the window and the View Panel, and its space is handed back the same way as when it's hidden. It comes back in its place when one of those Modules is turned On." | Built on top of Dockview | Sink hides the group (`api.setVisible(false)`) instead of removing its last Panel, so Dockview's `closeEmptyGroups` never closes it; the View Panel skips it. |
| 264 | "Turning a Module On or Off isn't a layout change. **Exit** in Edit Layout mode never undoes it." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 265 | "Reset Layout keeps the Panels of a Module that's Off out of the window, and gives those Panels their places in the default layout for when the Module is turned On." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |

#### Approvals and the layout

| Line | Rule | Group | How |
|---|---|---|---|
| 269 | "Approvals show in the Approvals Panel while it's shown in full, and in the Chat otherwise." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 270 | "An approval waiting while neither the Chat nor the Approvals Panel is shown in full never opens anything by itself. The approval shows through the approval sign on its session row (see `PROJECTS-SESSIONS.md`), the number on the Approvals Panel's tab and icon, the Dock icon's number and the menu bar icon." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. "Dock icon's number and the menu bar icon" are replaced by §7 (tab title count). |
| 271 | "Clicking an approval's notification brings the window back if it's closed, opens that session, shows the place where approvals show if it was hidden, and brings the approval into view." | Built on top of Dockview | Sink opens the session and shows the place (group `api.setVisible(true)`). "Brings the window back" becomes a browser notification that focuses the tab (§7). |
| 272 | "When neither the Chat nor the Approvals Panel can be shown, the approval sign's hover text and the approval's notification say to place one of them with Add Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |

## FEATURES.md, Layout lines (51–124)

| Line | Rule | Group | How |
|---|---|---|---|
| 52 | "[S1] One window: a main area of Tiles, and four Containers (Sidebar, Top Bar, Right Bar, Bottom Bar)." | Built on top of Dockview | Sink's frame with the main area as the root Dockview instance and one nested instance per Container (LAYOUT 118–120). |
| 53 | "[S1] Every feature shows through Panels." | Built on top of Dockview | Every Sink Panel is a Dockview panel (LAYOUT 9). |
| 54 | "[S3] Panels can be placed anywhere." | Built on top of Dockview | Tiles and Floatings: Dockview does it. Between instances (Containers): Sink moves the Panel on drop (LAYOUT 249). |
| 55 | "[S1] Panels fill their place and adjust to its size." | Dockview does it | A panel fills its group (LAYOUT 12). |
| 56 | "[S1] Empty Panels say what shows there, and offer the action that fills them." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 57 | "[S3] Panels can share a section as tabs." | Dockview does it | Several panels in one group, as tabs. |
| 58 | "[S3] Tabs show icons only, with the Panel's name on hover." | Dockview does it | Custom tab renderer (LAYOUT 10). |
| 59 | "[S3] Tiles form rows, columns and grids, split to any depth." | Dockview does it | The Dockview grid (LAYOUT 94–95). |
| 60 | "[S3] Full-width rows and full-height columns, by dropping a Panel on an outer edge of the main area." | Dockview does it | Outer-edge drop (`dndEdges`). How the edge markers look is WD-5. |
| 61 | "[S3] Showing or hiding a Tile at the edge grows or shrinks the window on that side." | Replaced by SINK-WEB.md | §7 "Window ... growing or shrinking": dropped. |
| 62 | "[S2] Containers can be turned On or Off." | Built on top of Dockview | Sink's frame and Settings (LAYOUT 126). |
| 63 | "[S2] Containers can be fixed in place, with no hiding." | Built on top of Dockview | Sink's frame and Settings (LAYOUT 127). |
| 64 | "[S2] Containers can hide by themselves and come back when the mouse reaches their edge." | Built on top of Dockview | Sink's frame (LAYOUT 128). Dockview's Enterprise auto-hide is not used. |
| 65 | "[S1] Show/hide buttons for the Containers, next to the window buttons." | Built on top of Dockview | Sink's frame; no window buttons on the web (§7). |
| 66 | "[S2] A setting hides all show/hide buttons." | Built on top of Dockview | Settings → Layout. |
| 67 | "[S1] Panels turn into icons when their place is too small." | Built on top of Dockview | LAYOUT 13. |
| 68 | "[S1] Clicking a Panel's icon opens the Panel in a popup." | Built on top of Dockview | Sink's own popup (LAYOUT 140). |
| 69 | "[S2] Popups can be resized and remember their size." | Built on top of Dockview | Sink's own popup (LAYOUT 148). |
| 70 | "[S4] Floatings: movable places above the Tiles and Containers." | Dockview does it | Floating groups. |
| 71 | "[S4] A Floating moves by its edge or by the empty top row of its sections." | **Works differently** (item 8) | Same as LAYOUT 240. See item 8: What you grab to move a Floating. |
| 72 | "[S4] Hide and Close on every Floating." | Built on top of Dockview | Header action on floating groups (LAYOUT 242). |
| 73 | "[S1] Spacers: empty space in Containers. In the Top Bar, space for moving the window." | Built on top of Dockview | Spacer section (LAYOUT 64). The Top Bar window-moving part is replaced by §7. |
| 74 | "[S3] Edit Layout mode, with Save and Exit." | Built on top of Dockview | Sink's mode (Terms map). |
| 75 | "[S3] Drop zones on Tiles: center for a tab, the four sides for a new Tile." | Dockview does it | Five-way group drop (center = tab, sides = new group). How the zones look is WD-3. |
| 76 | "[S3] Drop markers on all four sides of the sections in the Container or Floating under the pointer." | **Works differently** (item 4) | Same as LAYOUT 207. See item 4: Markers on Container and Floating sections while dragging. |
| 77 | "[S3] Edge markers on the main area's outer edges while a Panel is dragged over the main area." | **Works differently** (item 5) | Same as LAYOUT 212. See item 5: Edge markers on the main area while dragging. |
| 78 | "[S3] Edit Layout mode holds no memory while it's off." | Built on top of Dockview | LAYOUT 194. |
| 79 | "[S3] Panels keep their last picture while a Panel is being dragged." | Built on top of Dockview | LAYOUT 202. |
| 80 | "[S3] Hidden Tiles show, marked as hidden, while Edit Layout mode is on." | Built on top of Dockview | LAYOUT 199. |
| 81 | "[S3] The Code Editor, Terminal and Preview redraw once when a resize ends." | Built on top of Dockview | LAYOUT 16. |
| 82 | "[S3] Add Panel: places a Panel in the layout." | Built on top of Dockview | External drag and drop (LAYOUT 219). |
| 83 | "[S3] In Edit Layout mode, Panel options open from an options button or a right-click." | Built on top of Dockview | Header action plus tab context menu (LAYOUT 216–217). |
| 84 | "[S3] Remove from layout: a Panel option." | Built on top of Dockview | `api.removePanel` (LAYOUT 218). |
| 85 | "[S4] Show in Floating: a Panel option." | Dockview does it | `addFloatingGroup` / `moveTo` (LAYOUT 237). |
| 86 | "[S3] Remove Tile, in Edit Layout mode." | Built on top of Dockview | `api.removeGroup` (LAYOUT 113). |
| 87 | "[S3] A whole Tile is moved by dragging, in Edit Layout mode." | Dockview does it | Group drag (LAYOUT 112). |
| 88 | "[S3] Tabs are reordered by dragging, in Edit Layout mode." | Dockview does it | Tab reorder, on only in Edit Layout mode (LAYOUT 223). |
| 89 | "[S3] Dragging the border between Tiles resizes them, at any time." | Dockview does it | Dividers (LAYOUT 99). |
| 90 | "[S1] Dragging a Container's edge resizes the Container, at any time." | Built on top of Dockview | Sink's frame (LAYOUT 123). |
| 91 | "[S4] The Composer can be its own Panel." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. (LAYOUT 66–71). |
| 92 | "[S3] The Steps Panel: the active session's steps, for every turn (see `CHAT.md`)." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 93 | "[S3] The Steps Panel follows the newest step (see `CHAT.md`)." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 94 | "[S4] The Approvals Panel shows waiting approvals from all sessions and projects." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 95 | "[S1] Opening a session shows the Panel it opens in." | Built on top of Dockview | LAYOUT 24. |
| 96 | "[S3] Opening a file or document shows the Panel it opens in." | Built on top of Dockview | LAYOUT 24. |
| 97 | "[S1] The Breadcrumb Panel shows the active project and session." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 98 | "[S4] The Breadcrumb Panel shows the active session's worktree." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 99 | "[S2] The Breadcrumb opens a list of projects to switch the active project." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 100 | "[S2] The Breadcrumb opens a list of the active project's sessions to switch sessions." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 101 | "[S3] The View Panel shows and hides Tiles and Floatings." | Built on top of Dockview | LAYOUT 47; group `api.setVisible`, and LAYOUT 246 for Floatings. |
| 102 | "[S3] The View Panel shows a shown Tile's icon and name, and only the icon of a hidden Tile." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 103 | "[S4] The View Panel lists Floatings before Tiles, each by its first Panel and the number of other Panels." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 104 | "[S4] With 4 or more Floatings, the View Panel folds them into one entry that opens a list." | Built on top of Dockview | Sink's own Panel code; Dockview only hosts the Panel. |
| 105 | "[S1] The Settings Panel opens the Settings window." | Replaced by SINK-WEB.md | §7 "Settings window": a Settings overlay in the same tab. |
| 106 | "[S1] The layout is saved and restored." | Replaced by SINK-WEB.md | §7 "Saved layout and window size": saved on the server per user. Dockview `toJSON` / `fromJSON` feed it. |
| 107 | "[S3] Reset Layout returns to the default layout." | Built on top of Dockview | LAYOUT 256. |
| 108 | "[S1] No title bar. The window is moved by empty space at its top." | Built on top of Dockview | In the installed app in Chrome and Edge (line 165 above). |
| 109 | "[S1] Closing the window keeps Sink and its agents running." | Replaced by SINK-WEB.md | §7 "Quit Sink": closing the tab stops nothing. |
| 110 | "[S1] Sink quits only from the menu bar icon's menu, the Dock icon's menu or the app menu (⌘Q)." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 111 | "[S1] Quitting asks first while there's running work or unsaved changes, and lists what will stop." | Replaced by SINK-WEB.md | §7 "Quit Sink and the Quit dialog": dropped. |
| 112 | "[S2] A menu bar icon with Open Sink and Quit Sink." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 113 | "[S2] The menu bar icon's menu opens Settings." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 114 | "[S2] The menu bar icon's menu lists the running harness programs, each with Close harness." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 115 | "[S2] The menu bar icon changes while an agent works or an approval waits." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 116 | "[S2] A setting hides the menu bar icon." | Replaced by SINK-WEB.md | §7 "Menu bar icon": dropped. |
| 117 | "[S1] The Dock icon shows how many approvals are waiting." | Replaced by SINK-WEB.md | §7 "Dock icon, number and bounce": the tab title shows the count. |
| 118 | "[S1] The Dock icon bounces once when a new approval arrives while Sink isn't in front." | Replaced by SINK-WEB.md | §7 "Dock icon, number and bounce": a browser notification. |
| 119 | "[S4] The Approvals Panel's tab and icon show the number of waiting approvals." | Built on top of Dockview | Sink's tab renderer and icon (LAYOUT 156). |
| 120 | "[S1] The Project–Sessions Panel's tab and icon show the session signs of all sessions." | Built on top of Dockview | Sink's tab renderer and icon (LAYOUT 157). |
| 121 | "[S3] The Code Editor Panel's tab and icon show the unsaved dot." | Built on top of Dockview | Sink's tab renderer and icon (LAYOUT 158). |
| 122 | "[S3] The Steps Panel's tab and icon show the working sign." | Built on top of Dockview | Sink's tab renderer and icon (LAYOUT 160). |
| 123 | "[S3] An Unavailable Panel's tab and icon show the failed sign." | Built on top of Dockview | Sink's tab renderer and icon (LAYOUT 161). |
| 124 | "[S2] Open at login: a setting." | Replaced by SINK-WEB.md | §7 "Open at login": dropped. |

## Works differently: details

### 1. Hiding or showing a Tile: which Tile gives or takes the space

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 107.

**The difference:** Sink's rule: when you hide a Tile inside a row or column, the Tile right next to it takes the space; when you show it again, that same neighbour gives the space back. Dockview's way: the space goes to the **last** Tile in that row or column (the one furthest right, or furthest down), whichever Tile that is. Removing a Tile works the same way in Dockview.

**What you would notice:** With three Tiles side by side, say Code Editor | Chat | Preview, hiding Code Editor makes Preview wider and leaves Chat as it was. Showing Code Editor again takes the space back from Preview, not from Chat.

**Options:**

- **Adapt Dockview:** right after each hide or show, Sink sets the sizes itself (group `api.setSize`) so only the neighbour changes. This uses Dockview's public API and you wouldn't see the extra step. Sink's rule doesn't say which neighbour (left or right) when the Tile sits in the middle, so you would also choose that.
- **Accept Dockview's way:** the last Tile in the row or column always takes or gives the space.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 2. Where you grab a Panel to move it

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 201.

**The difference:** Sink's rule: in Edit Layout mode, dragging a Panel moves it (anywhere on the Panel). Dockview's way: a Panel can only be dragged by its tab or by the empty part of its section's tab row. The Panel's inside is never a handle.

**What you would notice:** In Edit Layout mode you would grab the tab (or the empty top row) to move a Panel. Grabbing the middle of the Panel would do nothing.

**Options:**

- **Adapt Dockview:** in Edit Layout mode Sink lays a see-through cover over each Panel that starts the drag and hands the drop to Dockview (Dockview's free outside drag-and-drop events). This needs a working proof first.
- **Accept Dockview's way:** you move Panels by their tab or the empty top row only.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 3. Drop zones on a Tile while dragging

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 204.

**The difference:** Sink's rule: the Tile under the pointer shows all five drop zones at once (center, left, right, top, bottom), so you see every target before you choose. Dockview's way: it draws only one shaded area, the spot where the Panel will land if you let go now. The area changes as you move the pointer across the Tile; the five zones themselves aren't drawn.

**What you would notice:** While dragging over a Tile you see one shaded half (or the whole Tile for 'as a tab'), not five marked targets.

**Options:**

- **Adapt Dockview:** Sink draws its own five zones over the Tile and tells Dockview which one the pointer is on (free options `dropPositionResolver` and `onWillShowOverlay`). An earlier test listed this as unproven, so it needs a proof. A second way to adapt is Dockview's paid DnD compass (dockview-enterprise, licence needed): it shows aim targets over the Tile, close to Sink's zones but with Dockview's look.
- **Accept Dockview's way:** one shaded preview of where the Panel will land.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 4. Markers on Container and Floating sections while dragging

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 207, FEATURES 76.

**The difference:** Sink's rule: while you drag, every section of the Container or Floating under the pointer shows markers on all four sides at once; other Containers and Floatings show none. Dockview's way: only the one section under the pointer shows its single shaded preview; the other sections in that Container show nothing.

**What you would notice:** Dragging into the Sidebar you'd see one shaded area on the section you're over, instead of markers around every Sidebar section (as in the EditLayout-Sidebar design).

**Options:**

- **Adapt Dockview:** same approach as item 3: Sink draws the markers for every section of that Container or Floating and steers Dockview's drop with the free API. Needs a proof.
- **Accept Dockview's way:** one shaded preview on the section under the pointer.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 5. Edge markers on the main area while dragging

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 212, FEATURES 77.

**The difference:** Sink's rule: as soon as you drag a Panel over the main area, a marker appears on each of its four outer edges. Dockview's way: the outer-edge targets exist (`dndEdges`), but nothing shows until the pointer comes close to an edge; then a shaded strip previews the full-width row or full-height column.

**What you would notice:** You wouldn't see the four edge markers in advance; you discover them by moving close to an edge.

**Options:**

- **Adapt Dockview:** Sink draws the four edge markers itself during a drag over the main area and steers the drop (same free API as items 3 and 4). Needs a proof.
- **Accept Dockview's way:** edge targets appear only near the edge, as a shaded strip.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 6. Where a Panel dropped as a tab lands

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 214.

**The difference:** Sink's rule: a Panel dropped into a section as a tab always goes after the section's last tab. Dockview's way: if you drop it onto the tab row, it goes exactly where you dropped it, which can be between two tabs.

**What you would notice:** A dropped Panel can land in the middle of the tabs instead of at the end.

**Options:**

- **Adapt Dockview:** Sink catches the drop (`onWillDrop`) and places the Panel after the last tab itself (`moveTo` with the last position). Uses the public API.
- **Accept Dockview's way:** the tab lands where you drop it (you can still reorder tabs afterwards in Edit Layout mode).
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 7. How far a Floating can travel

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 239.

**The difference:** Sink's rule: a Floating can be dragged anywhere in the window, over the Containers too. Dockview's way: a Floating can only move inside the Dockview area it belongs to. If the main area is the Dockview area, a Floating can't go over the Sidebar, Top Bar, Right Bar or Bottom Bar.

**What you would notice:** You couldn't drag a Floating on top of the Sidebar or the Top Bar; it would stop at the edge of the main area.

**Options:**

- **Adapt Dockview:** either make one Dockview area cover the whole page with the Containers inside it, or give Floatings their own Dockview layer over the whole page (Sink then moves Panels in and out of it, like it does for Containers). Both need a proof.
- **Accept Dockview's way:** Floatings move and stay over the main area only.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 8. What you grab to move a Floating

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 240, FEATURES 71.

**The difference:** Sink's rule: a Floating is moved by its edge, or by the empty space in the top row of any of its sections. Dockview's way: a Floating's edges only resize it. To move it, Dockview by default adds a separate thin bar above the tabs (a title bar). With a switch (`floatingGroupDragHandle: 'tabbar'`) it uses the empty part of the tab row instead and the extra bar goes away.

**What you would notice:** Grabbing the edge of a Floating would resize it, never move it. Depending on the switch, you'd either see an extra bar on top of each Floating or move it by the empty top row.

**Options:**

- **Adapt Dockview:** use the tab-row switch so there's no extra bar, and add a Sink-drawn band along the edge that moves the Floating. Dockview has a call to place a Floating, but it isn't part of the API object React gets, so the edge band needs a proof.
- **Accept Dockview's way:** move by the empty top row (or by an extra title bar), resize by the edge.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

### 9. Dragging inside a Floating in Edit Layout mode

**Decision (owner, 2026-12-04): accept Dockview's way.**

Rules: LAYOUT 241.

**The difference:** Sink's rule: in Edit Layout mode, dragging inside a Floating moves a Panel, and the Floating itself moves only by its edge. Dockview's way: the Floating's move handle (title bar or empty tab row) moves the whole Floating in every mode. Only the tabs move Panels.

**What you would notice:** In Edit Layout mode, grabbing the empty top row of a Floating would still move the whole Floating instead of picking up the section.

**Options:**

- **Adapt Dockview:** Sink switches the Floating's move handle when Edit Layout mode starts and ends (Dockview's options can be changed live), and moves the Floating only by its edge band from item 8. Depends on item 8 and needs a proof.
- **Accept Dockview's way:** the top row always moves the whole Floating; Panels move by their tabs.
- **Drop the rule:** remove it from LAYOUT.md and FEATURES.md and let Dockview behave as it does.

## Sources

- https://dockview.dev/docs/overview/licence/
- https://dockview.dev/docs/releases/migrating/migrating-to-v8/
- https://dockview.dev/docs/core/groups/edgeGroups/
- https://dockview.dev/docs/core/groups/autoHideEdgeGroups
- https://dockview.dev/docs/core/groups/floatingGroups/
- https://dockview.dev/docs/core/groups/constraints/
- https://dockview.dev/docs/core/panels/add
- https://dockview.dev/docs/core/panels/rendering
- https://dockview.dev/docs/core/dnd/overview
- https://dockview.dev/docs/core/dnd/overlay
- https://dockview.dev/docs/core/dnd/dropPosition
- https://dockview.dev/docs/core/dnd/external
- https://dockview.dev/docs/core/locked
- https://dockview.dev/docs/core/nested
- https://dockview.dev/docs/core/sizing
- https://dockview.dev/docs/core/state/save
- The installed `dockview-core` 8.11.1 type definitions and code (`node_modules/dockview-core`), for option names and for how hidden groups hand back space.
- npm registry: `dockview-react` latest = 8.11.1.

## Decisions log

Every layout rule decided in chat, with its date. Each one is also written into LAYOUT.md (or the doc named).

- 2026-12-04: Rebuild the layout on Dockview (MIT), after three hand-built attempts.
- 2026-12-04: Accept Dockview's way for all 9 "Works differently" items above.
- 2026-12-04: Containers work like Lego: sections pack to the right in the Top and Bottom Bars and to the top in the Sidebar and Right Bar; a Spacer is the only gap; position and size are both set by hand; nothing stretches or crops unless the user does it.
- 2026-12-04: Every Panel behaves the same in every Container. No per-Panel special cases.
- 2026-12-04: A too-small Container: Spacers give up room first, then Panels shrink and turn into icons from the left (or top); everything comes back when room returns.
- 2026-12-04: A Panel made bigger fills the room with its content: View spreads its entries, Breadcrumb shows more text; Settings and Edit Layout have one size.
- 2026-12-04: Spacers always fill the room left over. The edge between two Spacers shares the room; the edge between a Spacer and a Panel resizes the Panel.
- 2026-12-04: View follows its Tiles (grows and shrinks) until resized by hand; dragging it back to its own width makes it follow again.
- 2026-12-04: Keep the full layout system (no fixed presets). Quality over speed.
- 2026-12-04: The Edit Layout Panel moves by dragging its buttons; a press that doesn't move still clicks.
- 2026-12-04: Icons in one section follow the section's shape (row when wide, column when tall, wrapping); a section of only icons has no tabs; Settings and Edit Layout count as icons; a section that mixes full Panels and icons keeps its tabs.
- 2026-12-04: Edit Layout mode never moves an icon or changes a section's size in a Container (outlines draw over the edges). Edit Layout has one size in both modes.
- 2026-12-04: Sections side by side across a Sidebar or Right Bar share the width evenly until resized by hand.
- 2026-12-04: Leaving Edit Layout, Save and reload give exactly the same picture.
- 2026-12-04: Icons sit at the top left of their section with an equal margin by default; each section has its own Align (left/center/right, top/middle/bottom) in its options in Edit Layout mode, saved with the layout.
- 2026-12-04: A Sidebar or Right Bar section of icons is as tall as its icons need; a narrow section wraps them and grows, the same in and out of Edit Layout mode.
- 2026-12-04: Panel options close on a choice, a click outside, or Esc, and only one is open at a time; opening Settings closes any open popup.
- 2026-12-05: In a Sidebar or Right Bar a Panel adds no padding of its own (the Container pads it), the same for every Panel; in Tiles and popups the Panel padding 10 stays.
- 2026-12-30: In a Sidebar or Right Bar too narrow for its Panels, icons sit in the middle across by default (changes the top left of 2026-12-04 there). Align still wins.
