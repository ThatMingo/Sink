# Sink — Layout

How Sink's window is built: the places, what goes in them, and how they're arranged. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Basics

- A Panel works the same wherever it's shown: in a Tile, a Container, a Floating or a popup.
- A tab shows only its Panel's icon. Hovering over a tab shows the Panel's name.
- Every Panel has a minimum size. The exact sizes are part of each Panel's design.
- A Panel shown in full always fills its place. The Panel's content adjusts to the size of the place.
- When a Panel's place gets bigger, the Panel's content uses the room and never leaves empty space on one side. A Panel that's mostly one area makes that area bigger. A Panel that's a row of entries, such as View, spreads them out evenly. A Panel that's a line of text, such as the Breadcrumb, shows more of the text. A Panel that's a single button, such as Settings, has one size. Edit Layout has one size too, in and out of Edit Layout mode.
- Below its minimum size, a Panel turns into an icon (see "Panels as icons").
- A Panel with nothing to show says so in one short line, and says what shows there. Where one action fills the Panel, such as **New shell** in the Terminal Panel, the Panel offers that action.
- Resizing is live: Panels follow the drag as it happens, apart from the Code Editor, Terminal and Preview Panels.
- While a border is dragged, the Code Editor, Terminal and Preview Panels keep their last picture, stretched, and redraw once when the drag ends. The Code Editor, Terminal and Preview Panels are built so they can follow the drag live later.
- A Panel that isn't shown in full draws nothing and fetches nothing just to show it. A Panel shown as an icon or as a background tab draws only its icon or tab, plus the signs listed in "Signs on tabs and icons".
- The work behind a Panel that isn't shown in full, such as an agent's turn or a Terminal shell, keeps going.

## Panels

The Chat shows the active session. Panels that work on a project always show the working folder. With no active project, those Panels say that no project is open.

Opening something shows the Panel it opens in: a session in the Chat, a code file in the Code Editor, a document in Preview. If that Panel's place is hidden, it's shown. If the Panel isn't in the layout, it goes back to its last place.

If the Panel that something opens in has never been placed, or its last place no longer exists, it opens in a standard spot of the main area: the Code Editor in a new Tile on the left, Preview and most others on the right, the Terminal at the bottom, Files in a Floating of its own. From then on that is its place, until it's moved or removed in Edit Layout mode. Only a Panel in a Container that is Off doesn't open: the action is grayed out and says which Container to turn On. Sink adds nothing else to the layout by itself (owner, 2026-12-27; before, nothing opened and a message said to place the Panel first).

- **Project–Sessions:** the tree of projects and their sessions.
- **Chat:** the active session's transcript and the composer.
- **Composer:** the composer on its own. It works on the active session, or on the Blank Chat while the Chat shows one.
- **Steps:** the steps of every turn in the active session (see `CHAT.md`). The Steps Panel always works on the active session.
- **Approvals:** every waiting approval, from all sessions and projects.
- **Usage:** one card per subscription (a harness's own sign-in, or a provider whose service reports its plan), side by side, with its limits when they are reported. When the Usage Panel opens and when its **Refresh** is pressed, Sink asks a harness chat that is already running where its plan's limits stand (owner, 2026-12-19). Never on a timer, and Sink never starts a harness to fill the Usage Panel. At the same moments it asks a provider's own service how much of its plan is left, where the provider was added as such a service (OpenCode Go; `CHAT.md` "Usage"). Each card also shows the tokens its chats used in Sink today and over the last seven days; a provider with no such service shows as a card once its chats used tokens.
- **Running Processes:** processes started from Sink (by agents, the Terminal, Run or Test), such as dev servers and watchers, with their port, RAM use and a Stop button.
- **Changed Files:** every file the agent changed in the active session, with + and − line counts. Clicking a file opens it in the Code Editor, with the change highlighted in color.
- **File Explorer:** the working folder's files and folders.
- **Code Editor:** open, read and edit code files, and see changes in color.
- **Git:** the working folder's Git status and actions.
- **Terminal:** the working folder's shells.
- **Preview:** shows documents and web pages, rendered.
- **Run:** the project's saved commands, with Start, Stop and their output.
- **Test:** the project's test command, its output and whether the run passed.
- **Server Stats:** live numbers from running local model servers (see `LOCAL-MODELS.md`).
- **Agent Activity:** every working session across all projects: what each agent is doing, and what's waiting for the user.
- **Plan:** the active session's plan or to-do list, as a live checklist.
- **View:** one entry per Floating, then one entry per Tile. Clicking an entry shows or hides that Tile or Floating. The entry of a shown Tile or Floating shows the entry's icon and name. The entry of a hidden Tile or Floating shows only the entry's icon.
- A Tile's View entry is named after the Panels inside.
- A Floating's View entry shows the icon and name of the Floating's first Panel, and the number of the Floating's other Panels, such as "Plan +2". Hovering over the entry lists all the Floating's Panels.
- With 4 or more Floatings, the View Panel shows one entry for all Floatings, with the number of Floatings, in place of one entry per Floating.
- Clicking the entry for all Floatings opens a list of the Floatings under the entry, in the order the Floatings were made.
- Clicking a Floating in the list of Floatings shows or hides that Floating. A shown Floating has a check in the list.
- The list of Floatings stays open until a click outside the list, or Esc.
- The entry for all Floatings looks selected while any Floating is shown.
- **Edit Layout:** the Edit Layout button. In Edit Layout mode: Add Panel, Save and Exit.
- **Settings:** opens the Settings window.
- **Breadcrumb:** shows the active project and session, and the worktree while the active session works in one.
- Clicking the project in the Breadcrumb opens a list of all projects, in the same order as the Project–Sessions Panel. The active project has a check. Choosing a project works the same as clicking the project's name in the Project–Sessions Panel.
- Clicking the session in the Breadcrumb opens a list of the active project's sessions, in the same order as the Project–Sessions Panel. The active session has a check. Choosing a session opens it in the Chat.
- A Breadcrumb list closes on a choice, a click outside the list, or Esc.
- While the Chat shows a Blank Chat, the Breadcrumb shows only the project.
- With no active project, the Breadcrumb says that no project is open. Clicking it opens the list of projects.
- When the Breadcrumb is too narrow, the session's name is cut first, then the project's name.
- **Spacer:** empty space, for any Container. In the Top Bar, it's space for moving the window. In other Containers, it's a gap. Spacers can't go in Tiles or Floatings. Add Panel always offers a new Spacer. Any number of Spacers can be placed. A Spacer removed from the layout is gone.

There is only ever one composer.

- While the Composer Panel is in the layout and its place is shown, the Chat Panel has no composer, and its transcript runs to the bottom of the Chat Panel.
- The Chat Panel has no composer even when the Composer Panel is an icon or a background tab.
- The Chat Panel shows its own composer only when the Composer Panel isn't in the layout, or its place is hidden.
- Switching between the two composers is instant.

- While the Steps Panel is in the layout and its place is shown, the Chat Panel shows no steps. The steps show in the Steps Panel.
- The Chat Panel shows no steps even when the Steps Panel is an icon or a background tab.
- The Chat Panel shows the steps only when the Steps Panel isn't in the layout, or its place is hidden.

- While the Changed Files Panel is in the layout and its place is shown, the Chat Panel's replies have no Files changed list. The changed files show in the Changed Files Panel.
- The Chat Panel's replies have no Files changed list even when the Changed Files Panel is an icon or a background tab.
- The Chat Panel's replies show the Files changed list only when the Changed Files Panel isn't in the layout, or its place is hidden.

- The typed text and attachments belong to the session, or to the project while the Chat shows a Blank Chat. They never belong to a Panel. Switching between the two composers never loses them.

## Default layout

- **Sidebar:** Project–Sessions, with File Explorer and Git as tabs in the same section. Settings in its own section at the bottom.
- **Top Bar:** Breadcrumb on the left, then a Spacer that fills the room left over. Transfers, View and Edit Layout at the right end, in that order, with View just left of Edit Layout (Transfers is web only, see `SINK-WEB.md`).
- **Main area:** one Tile with the Chat. Code Editor, Preview and Terminal each have a Tile that starts hidden: Code Editor left of the Chat, Preview right of it, Terminal below it. Files waits in its own hidden Floating, shown from its View entry (Files is web only, see `SINK-WEB.md`).
- All other Panels start outside the layout. They are placed with Add Panel, or by opening something in them.

## Interactions

### Tiles

- Tiles can form rows, columns and grids in the main area.
- Tiles can be split inside each other, to any depth. A column can hold rows, and a row can hold columns.
- In Edit Layout mode, dropping a Panel on a Tile's left, right, top or bottom drop zone splits that Tile in two, half each. The window doesn't change.
- When a Tile is removed, moved away or closes, its space is handed back the same way as when it's hidden.
- A hidden Tile keeps its place and size. Showing it brings it back there.
- Dragging the border between two Tiles resizes both, at any time. No gaps are left.
- Showing a Tile that becomes a whole outer column or row of the main area grows the window on that side.
- Hiding a whole outer column or row shrinks the window back to the size and position it had before.
- When the window grows or shrinks on one side, the window's opposite edge stays in place, and the other Tiles keep their size.
- If the display has no room on that side, the window grows toward the other side instead.
- If the display has no room on either side, the Tiles shrink instead, only as much as needed to fit, never below their minimum sizes.
- Whenever the window doesn't fit on its display, the Tiles shrink only as much as needed to fit, never below their minimum sizes.
- When the window's smallest size is larger than the display, the window keeps its smallest size and extends past the display. Sink says that the layout doesn't fit, and names **Reset Layout**.
- Showing or hiding a Tile inside a column or row doesn't change the window. The neighboring Tile in that column or row gives up or takes back the space.
- When a Tile is too small for its Panel, the Panel turns into an icon. A Tile is never smaller than one icon.
- The window can't be smaller than its Tiles and Containers at their minimum sizes.
- Tiles can be shown and hidden from the View Panel or the View menu, at any time. A Tile that shows its Panel in full also has a close button (x) in its top right corner. It hides the whole Tile, also one with tabs, the same as its View entry: the Tile keeps its place and size, unsaved code stays, and shells keep running. Edit Layout mode shows the options button there instead (owner, 2026-12-27).
- When all Tiles are hidden, the main area stays at its last size, empty.
- In Edit Layout mode, a whole Tile can be dragged to a new spot. It snaps to the other Tiles.
- In Edit Layout mode, a Panel's options can take away a whole Tile with several Panels: **Remove Tile with all 3 Panels**, or **with both Panels** for two. Its Panels leave the layout. With one Panel in the Tile, removing that Panel does it (owner, 2026-12-31).
- When the last Panel leaves a Tile, the Tile closes.

### Containers

- The Sidebar is on the left edge, and the Right Bar on the right edge. Both reach from the top row to the window's bottom edge. While there is no top row, they have the full window height (owner, 2026-12-28).
- The Top Bar is on the top edge, across the whole window, above every other Container and the main area (owner, 2026-12-28). The Bottom Bar is on the bottom edge, between the Sidebar and the Right Bar.
- A Container's sections can sit side by side, stacked, or both.
- A Container's sections sit one after another, like bricks, with no gaps. In the Top Bar and the Bottom Bar they're packed to the right end. In the Sidebar and the Right Bar they're packed to the top.
- Sections side by side across a Sidebar or Right Bar share its width evenly, until one is resized by hand.
- A Spacer is the only way to put empty space between sections. Empty space in the Top Bar moves the window.
- A Spacer always fills the room that's left over, so the sections on either side of it stay at their ends, in every mode and at every window size. Several Spacers share that room; dragging the edge between two Spacers changes their shares. Dragging the edge between a Spacer and a Panel resizes the Panel.
- A Panel section either has the size it was given, or its Panel's own size. A View that hasn't been resized grows and shrinks with its entries. Dragging a section back to its Panel's own size lets it follow its content again. In the default layout, the Sidebar's Project–Sessions section fills the room left over.
- Nothing grows, shrinks, stretches or moves unless the user resizes it, apart from a Panel that follows its own content and when the Container gets too small (see below).
- With nothing that fills the room left over, the empty room sits at the far end, on the left in the Top Bar and the Bottom Bar, at the bottom in the Sidebar and the Right Bar.
- Dragging a Container's edge resizes the Container, at any time. Each Container remembers its size.
- In Edit Layout mode, every section of a Container is resized the same way, by dragging its edge, whatever Panel is in it, apart from a Panel that has one size. A section can't be made smaller than its Panel's icon. The sections further along move with the edge, and a Spacer that fills the room left over gives or takes the space.
- Each Container has three settings, in Settings → Layout → Containers:
  - **On / Off:** a Container that's Off takes no space and has no show/hide button or View menu entry. The Sidebar and the Top Bar start On. The Right Bar and the Bottom Bar start Off.
  - **Show/hide:** while Show/hide is Off, the Container is always shown. The Container can still be resized, but not hidden, and has no show/hide button. On by default. The Top Bar has neither this setting nor Auto show/hide: it can't be hidden, only turned Off (owner, 2026-12-28).
  - **Auto show/hide:** the Container hides while not in use and comes back when the mouse reaches its edge. Off by default. Only available while Show/hide is On.
- While a Container is Off, Settings → Layout shows only the Container's On / Off setting.
- Turning a Container Off takes its Panels out of the window. Turning it On again puts them back where they were.
- A Container that can be hidden is shown and hidden from the View menu, with a keyboard shortcut, and with its show/hide button.
- The show/hide buttons sit together right after the window buttons, in the top-left corner. They stay visible while the Containers are hidden.
- A setting in Settings → Layout hides all show/hide buttons. The View menu and keyboard shortcuts still work.
- Hiding every Container and Tile is allowed. The View menu in the macOS menu bar always brings them back.
- An auto-hidden Container shows no sign while hidden. An auto-hidden Container never opens by itself.
- When a Container gets too small for its sections, Spacers give up their space first. Then Panels shrink toward their minimum size, starting from the left (or the top), and then turn into icons, starting from the left (or the top).
- When the room comes back, every section goes back to the size it was given. Nothing is saved while a Container is too small.
- A Container is never smaller than one icon.

### Panels as icons

- Clicking a Panel's icon opens the Panel in a popup next to the icon, on the side facing the middle of the window.
- The popup opens over the main area, starting at the main area's edge, and never covers the icon's own Container.
- The popup lines up with the icon, and moves only as far as needed to stay inside the window.
- The Panel works fully in the popup.
- One popup is open at a time.
- The popup closes on a click outside it, on Esc, or on a second click on the icon.
- Closing the popup loses nothing.
- A Panel turns into an icon when its space gets smaller than its minimum size, and turns back only when the space is a little bigger than that minimum, so it doesn't flicker between icon and full Panel during resizing.
- The popup can be resized. It remembers its size for that Panel.
- The popup is resized by its edges, apart from the edge facing the icon. Those edges show the resize pointer.
- A popup is never smaller than its Panel's minimum size, and never larger than the window.
- A Panel that has one size, such as Settings or Edit Layout, opens a popup exactly as big as the Panel. That popup can't be resized.
- When every Panel in a section shows as an icon, the section has no tabs: it shows all the icons at once, and each opens its own popup. Settings and Edit Layout count as icons here, because each is a button. The icons follow the section's shape: side by side when the section is wider than tall, one under another when it's taller than wide, and onto the next line when there's no more room. Resizing the section rearranges them. In a Sidebar or Right Bar, a section of icons is as tall as its icons need, so a narrow section grows to fit them and none is cut off. A section that mixes a Panel shown in full with icons keeps its tabs.
- In Edit Layout mode, clicking the Edit Layout Panel's icon opens Add Panel, Save and Exit in its popup.
- Icons sit a small, equal margin from their section's edges. By default they sit at the top left. In a Sidebar or Right Bar that is too narrow for its Panels and shows only icons, they sit in the middle across by default. **Align**, in a section's options in Edit Layout mode, places them left, center or right, and top, middle or bottom. Each section keeps its own Align, saved with the layout.
- Edit Layout mode never moves an icon or changes the size of a section in a Container. Its outlines draw over the edges that are already there.

### Signs on tabs and icons

These signs show on a Panel's tab and on the Panel's icon:

- **Approvals:** the number of waiting approvals. At zero, no number shows.
- **Project–Sessions:** every session sign that any session row shows, each sign once (see `PROJECTS-SESSIONS.md`).
- **Code Editor:** the unsaved dot, while any file open in the Code Editor has unsaved changes, in any project (see `CODE-EDITOR.md`).
- **Git:** the number of changed files (see `GIT.md`).
- **Steps:** the working sign, while the active session is working and doesn't wait for an answer.
- Any Panel that is Unavailable shows the failed sign.

### Window

- Sink's window has no title bar. The window is moved by dragging any empty space at its top. A double-click there does what the computer does with a double-click on a title bar.
- The window buttons (close, minimize, full screen) are always usable.
- The top row runs across the window, in the page background's color, 44 points high. The window buttons, the show/hide buttons, the Top Bar and the browser's own buttons stand in it, in its middle. Everything else starts under it, at one height, and nothing in it moves when a bar is hidden. It is the same in a browser tab and in Sink installed as an app. With the Top Bar Off, the row stays only where the window's own buttons need it; elsewhere the show/hide buttons sit at the top of the Sidebar, or of the main area while the Sidebar is hidden, and those leave room for them (owner, 2026-12-28).
- While the Top Bar is Off, the window can still be moved by the empty space around the window buttons.
- Closing the window doesn't quit Sink. Sink keeps running, and agents keep working.
- While the window is closed or minimized, no Panel counts as shown in full.
- The Dock icon stays while the window is closed.
- Clicking the Dock icon, or opening Sink again while it runs, brings the window back.
- The menu bar icon's menu has **Open Sink**, **Settings**, the running harness programs and **Quit Sink**.
- Each running harness program in the menu bar icon's menu offers **Close harness** (see `HARNESSES.md`).
- **Open Sink** in the menu bar icon's menu brings the window back. **Settings** opens the Settings window.
- The menu bar icon has three looks: normal, working while any session is working in Sink, and approval waiting while any waiting approval waits.
- When a session is working and a waiting approval waits at the same time, the menu bar icon shows approval waiting.
- The menu bar icon never moves. The menu bar icon changes only when a session's state changes, with no polling.
- The Computer Use icon shows in the menu bar while an agent uses the computer (see `COMPUTER-USE.md`).
- While an agent uses the computer, the Dock icon's menu offers **Stop** for that session.
- Sink quits only from **Quit Sink** in the menu bar icon's menu, **Quit** in the Dock icon's menu, or **Quit Sink** in the app menu (⌘Q).
- Quitting Sink with running work or unsaved changes asks first. The Quit dialog lists all running work that will stop.
- With unsaved files, the Quit dialog offers **Save and Quit**, **Discard and Quit**, and **Cancel**. Without unsaved files, the Quit dialog offers **Quit** and **Cancel**.
- Quitting stops the running work that the Quit dialog lists.
- Quitting with no running work and no unsaved changes happens at once, without asking.
- A setting, **Show menu bar icon**, is On by default. While the setting is Off, Sink has no menu bar icon. The Computer Use icon still shows while the setting is Off.
- While waiting approvals wait, the Dock icon shows how many. The number changes only when a waiting approval arrives, or is answered, canceled or expires.
- When a new waiting approval arrives while Sink isn't the front app, the Dock icon bounces once.
- A setting, **Open at login**, is Off by default. While the setting is On, Sink starts when the user logs in to the Mac, with the window closed.

### Edit Layout mode

- Edit Layout mode starts from the Edit Layout button, the View menu, or a keyboard shortcut.
- Everything that Edit Layout mode draws, such as outlines, markers, drop zones and the Add Panel list, is loaded only while Edit Layout mode is on, and released when Edit Layout mode ends.
- Agents, terminals and sessions keep working while Edit Layout mode is on.
- Changing what is where needs Edit Layout mode: moving Panels and Tiles, Add Panel, removing Panels, Tiles and Floatings, Show in Floating, reordering tabs, and resizing the sections of a Container.
- Resizing Tiles and Containers works at any time, with or without Edit Layout mode.
- Showing and hiding Tiles and Containers works at any time, with or without Edit Layout mode.
- While Edit Layout mode is on, hidden Tiles show in their places, marked as hidden. They stay hidden after Edit Layout mode ends.
- Showing hidden Tiles in Edit Layout mode never changes the window's size. The other Tiles make room.
- While Edit Layout mode is on, dragging a Panel moves it instead of using it.
- The Edit Layout Panel is moved the same way, by dragging any of its buttons. A press that doesn't move still clicks the button.
- While a Panel is being dragged, the other Panels stay where they are and keep their last picture, without redrawing. Their work keeps going, and they catch up on the drop. Signs on tabs and icons, the Dock icon and the menu bar icon still update.
- While a Panel is being dragged, only the drop zone or marker under the pointer changes. Nothing else in the window moves.
- In the main area, the Tile under the pointer shows five drop zones: center, left, right, top and bottom.
- Dropping a Panel on a Tile's center drop zone puts both Panels in one section, as tabs.
- Dropping a Panel on a Tile's left, right, top or bottom drop zone creates a new Tile on that side.
- While a Panel is being dragged, markers show on all four sides of every section of the Container or Floating under the pointer. Other Containers and Floatings show no markers.
- A marker reacts to the pointer in a wider area than the marker is drawn.
- Dropping a Panel on a section's marker creates a new section on that side of the section.
- Dropping a Panel on a section of a Container or a Floating adds the Panel to that section as a tab.
- A Spacer takes no tabs. Dropping a Panel on a Spacer does nothing.
- While a Panel is being dragged over the main area, an edge marker shows on each outer edge of the main area.
- Dropping a Panel on an edge marker adds a new Tile across the whole main area: a full-width row at the top or bottom, or a full-height column at the left or right.
- A Panel dropped into a section as a tab goes after the section's last tab.
- Layout changes in Edit Layout mode apply at once, with no animation.
- While Edit Layout mode is on, each Panel that isn't shown as an icon has an options button. It sits in the row of the Panel's title, or in the row of the tabs when there are any, and has no row of its own (owner, 2026-12-28).
- While Edit Layout mode is on, right-clicking a Panel or a Panel's icon opens the Panel's options.
- A Panel's options close on a choice, a click outside them, or Esc. Opening another Panel's options closes the first: one is open at a time.
- Opening Settings closes any open popup.
- **Remove** with the Panel's name, such as **Remove Terminal**, is a Panel option. It takes only that Panel out of the layout. The Panel can be placed again with Add Panel (owner, 2026-12-31).
- **Add Panel** opens a list of all Panels. Panels that aren't in the layout are marked. Dragging a Panel from the list into a place puts it there.
- In the Add Panel list, a Panel whose Module is turned Off is grayed out and says that its Module is Off. It can't be placed until its Module is turned On in Settings.
- A Panel that has never been in the layout doesn't appear by itself. It is placed with Add Panel, or by opening something in it (see "Panels").
- Clicking a tab switches to it, at any time.
- In Edit Layout mode, dragging a tab changes the order of the tabs.
- **Save** keeps the changes and ends Edit Layout mode, without asking anything.
- Leaving Edit Layout mode any other way, with **Exit** or by quitting Sink, drops every change that needs Edit Layout mode made since the mode started.
- Changes waiting in Edit Layout mode never make Quit ask first.
- Resizing, showing and hiding apply at once and stay after **Exit**.
- While Edit Layout mode is on, Sink's automatic saving keeps the layout from before Edit Layout mode started, until **Save**.
- After a crash during Edit Layout mode, Sink starts with the layout from before Edit Layout mode started.
- If saving the layout fails, Sink shows an error and stays in Edit Layout mode. No changes are lost.
- Closing the window doesn't end Edit Layout mode. The changes wait for **Save** or **Exit**.
- While Edit Layout mode is on, the Edit Layout Panel shows Add Panel, Save and Exit. The View menu shows the same three.
- While Edit Layout mode is off, the Edit Layout Panel shows only the Edit Layout button.

### Floatings

- In Edit Layout mode, **Show in Floating** (a Panel option) moves the Panel into a new Floating, or into one that already exists.
- A Floating can hold several sections and tabs, like a Container.
- A Floating can be dragged anywhere in the window and resized like a window. It remembers its size and position.
- A Floating is dragged by its edge, or by the empty space in the top row of any of its sections.
- While Edit Layout mode is on, dragging inside a Floating moves a Panel, and the Floating moves only by its edge.
- A Floating always shows **Close** (x).
- A Floating's edge shows the resize pointer.
- When the window shrinks, a Floating moves to stay inside it.
- When a Floating is too small for its Panels, they turn into icons. A Floating is never smaller than one icon.
- **Close** on a Floating hides it, like the x of a Tile. It stays in the layout, and its entry in the View Panel, or opening something in it, brings it back (owner, 2026-12-27).
- In Edit Layout mode, a Panel's options can take away a whole Floating with several Panels: **Remove Floating with all 3 Panels**. Its Panels leave the layout. With one Panel in the Floating, removing that Panel does it (owner, 2026-12-31).
- Close on a Floating works at any time.
- In Edit Layout mode, dragging a Panel out of a Floating into a Tile or a Container moves it there.
- When the last Panel leaves a Floating, the Floating closes.

### Saved layout

- Sink saves the layout by itself, including the window's size and position, and restores it at launch.
- If the saved layout can't be read at launch, Sink uses the default layout and says so.
- **Reset Layout** (View menu) returns to the default layout, after asking first. It doesn't change any settings.
- While Edit Layout mode is on, **Reset Layout** is grayed out and says to Save or Exit first.

### Modules and the layout

- When a Module is turned Off, its Panels leave the window. The layout remembers where they were.
- When a Module is turned On, its Panels return to where they were.
- Turning a Module Off never closes a Tile or a Floating. A Tile or a Floating left with only Panels of Modules that are Off leaves the window and the View Panel, and its space is handed back the same way as when it's hidden. It comes back in its place when one of those Modules is turned On.
- Turning a Module On or Off isn't a layout change. **Exit** in Edit Layout mode never undoes it.
- Reset Layout keeps the Panels of a Module that's Off out of the window, and gives those Panels their places in the default layout for when the Module is turned On.

### Approvals and the layout

- Approvals show in the Approvals Panel while it's shown in full, and in the Chat otherwise.
- An approval waiting while neither the Chat nor the Approvals Panel is shown in full never opens anything by itself. The approval shows through the approval sign on its session row (see `PROJECTS-SESSIONS.md`), the number on the Approvals Panel's tab and icon, the Dock icon's number and the menu bar icon.
- Clicking an approval's notification brings the window back if it's closed, opens that session, shows the place where approvals show if it was hidden, and brings the approval into view.
- When neither the Chat nor the Approvals Panel can be shown, the approval sign's hover text and the approval's notification say to place one of them with Add Panel.
