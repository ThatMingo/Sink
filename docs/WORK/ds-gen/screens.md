## Screens

How each screen is put together from the pieces above. Each part names its boards on the canvas "Sink — Design" and the doc that holds its behavior.

### Window and Containers

Boards: `Chat-Dark`, `Tiles-Dark`, `Breadcrumb-Dark`, `IconPopups-Dark`, `Floatings-Dark`, `PanelIcons-Dark`. Behavior: `LAYOUT.md`.

- The Top Bar and the Bottom Bar are `height-bar` tall on `surface-0`, with no box.
- The Sidebar and the Right Bar are full-height Panels. The Right Bar can be narrow.
- Icon buttons in the Top Bar and the Sidebar foot are size L.
- The breadcrumb in the Top Bar has two parts: the project (SinkSign `letter`, or the project's own icon when it has one) and the session (harness badge xs and the session's name).
- Each breadcrumb part is a 30 tall pill, padding 0 10, with `surface-4` behind it on hover and while its dropdown is open.
- A breadcrumb part's dropdown is a plain popup 6 below the part.
- The breadcrumb's project dropdown lists the projects: letter or own icon, name, and a check on the active project.
- The breadcrumb's session dropdown lists the active project's sessions: harness badge, name, time, and a check on the active session.
- A session working in a worktree shows the worktree's name as a SinkPill tag after the session's name in the breadcrumb.
- A breadcrumb too narrow for its parts cuts the session's name first.
- With no project open, the breadcrumb shows "No project open" in `text-3`.
- The popup of a Panel shown as an icon uses the Panel-in-a-popup frame, with no arrow toward the icon.
- The icon of a Panel shown as an icon keeps its open background while its popup is open.
- The popup of a Panel shown as an icon opens over the main area, on the side facing the middle of the window, its near edge on the main area's edge: under the Top Bar (64 from the window's top), right of the Sidebar, left of the Right Bar, above the Bottom Bar.
- The popup of a Panel shown as an icon lines up with the icon and shifts only to stay inside the window.
- The popup of a Panel shown as an icon resizes from its edges away from the icon.
- A Panel shown as an icon carries its sign as a small badge on the icon's top-right corner, an exception to SinkSign's sizes.
- A count badge on a Panel's icon is a 14 tall `accent` pill with `on-accent` text in micro style.
- The approval, failed and unsaved signs on a Panel's icon are 8 dots in `warning`, `failed` and `accent`.
- The working sign on a Panel's icon is a 12 spinner in `text-3`.
- The new messages sign on a Panel's icon is an 8 dot in `accent`.
- The working outside Sink sign on a Panel's icon is a 12 spinner in `text-3`, the same as the working sign.
- Each badge on a Panel's icon has a 2-wide ring in the color of the place behind it, and the icon button stays 37 tall.
- A Panel's tab shows the Panel's signs inline after the tab's icon.
- A Floating uses the Panel-in-a-popup frame. The Floating's sections are Panels inside the frame, 6 apart.
- A Floating's Close and Hide sit on the frame's top-left corner in a `surface-4` pill: icon buttons S, Close (x) first, then Hide (minus), always shown.
- A Floating too small for its sections shows each section as a row of L icon buttons.
- A Floating's edge shows the resize pointer.
- A Floating's View entry comes before the Tile entries and shows the first Panel's icon and name, plus the count of the other Panels ("Plan +2").
- Hovering a Floating's View entry lists every Panel in the Floating.
- With 4 or more Floatings, the Floatings fold into one SinkPill picker at the start of the View track: the Floating icon and "N Floatings", text 14 (an exception).
- The Floatings picker shows open while its list is open. The list is a plain popup under the picker, with SinkPopupItem rows 4 apart and the shown Floatings chosen with a check.

### Project–Sessions

Board: `Sessions-Dark`. Behavior: `PROJECTS-SESSIONS.md`.

- A project without its own icon shows its name's first letter on `surface-5`.
- A project's own icon is 20 × 20, radius-6, in place of the letter.
- With Group by harness On, a harness row shows a 6 connection dot before the harness badge.
- A pinned session shows the pin before its name.
- A session working in a worktree shows the worktree's name as a branch tag on its row.
- The + on a project or harness row sits 10 from the row's signs.

### Chat

Boards: `Chat-Dark`, `ChatSteps-Dark`, `ChatStates-Dark`. Behavior: `CHAT.md`.

- The transcript has `space-28` on each side and is at most `width-transcript` wide, centered.
- The user's message bubble is `surface-4`, radius-20, padding 12 20, and at most `width-bubble` of the transcript.
- A reply's footer shows its actions first, then the time; the actions are quiet icon buttons.
- Each reply has one Work block above its answer.
- SinkWorkLine sits at the top of the Work block, outside the Work block's line.
- The items under SinkWorkLine have a 2-wide line in the harness color on their left, padding-left 12, 8 apart, and no boxes.
- Text the agent writes before any work sits above SinkWorkLine. A reply that starts with work starts with SinkWorkLine.
- While a turn works, every text of the turn sits inside the Work block.
- After a turn, the answer sits under the Work block in body style.
- Files changed and the reply's footer come after the answer.
- Steps and the text between steps are `text-1`.
- Chevrons follow their text, never the right edge, in step rows ("Read nav.css · 0.1s ›") and in the "N earlier steps" row too.
- The shimmer on working text is a `text-1` band sweeping across `text-3` or `text-2` text in a 2 second loop.
- A link in a reply is in the harness color, with a 15 icon before the agent's link text, 4 apart, in the text font ("Nav.tsx (line 15)").
- A link to a file has the file icon. A link to a web page has the external icon.
- A link that no Module can open is `text-4`, with a SinkTooltip naming the Module.
- A step row's path is a file link in `text-1` that takes the harness color on hover.
- While the Steps Panel is in the layout and its place is shown, each run of steps in the Work block becomes one step-count pill ("1 step →", "2 steps · running →").
- A step-count pill sits at the end of the thinking line when thinking comes right before the steps, and otherwise on its own line in the Work block.
- After Undo turn, SinkFilesChanged's button reads "Turn undone" and the file names turn `text-3`.
- SinkFilesChanged has no View changes button.
- A turn that ended at a rate limit ends its reply with a line in label style and `failed`, with the warning icon: "Limit reached · resets at 17:30".
- Queued messages waiting for a rate limit have the title "Queued · sends when the limit resets at 17:30".
- A read-only session shows a card at the top of the Chat: `surface-3`, radius-16, padding 12, with the lock icon, the reason ("Codex isn’t logged in. This is the session copy.") and, while the harness isn't logged in, Log in (S secondary).
- In a read-only session, the composer shows the reason as its placeholder in `text-3`, and its bottom row at `opacity-dim`.
- The New messages marker is "New messages" in list-title style, `text-1`, with a 1-wide `line-marker` line on each side.
- Jump to latest is a secondary S button with the arrowDown icon, centered, 12 above the composer box.
- Find in the Chat sits at the Chat's top: the field, the count ("2 of 4"), previous, next and close.
- A Find match sits on `surface-4`, radius-match. The current match has the `outline-focus` inner outline.
- A subagent's name is a 20 tall tag on `surface-3`, radius-6, list-title style, `text-2`, after the step's icon. The subagent's text has the same tag before it.
- A handed-off session starts with "Handed off from" in row style, `text-3`, then the original session as a link in that session's harness color with the chat icon.
- The original session ends with "Handed off to" in row style, `text-3`, then the new session as a link in that session's harness color with the chat icon.
- A Mermaid block is `surface-1`, radius-12, with a 40 tall header: "mermaid" in mono, `text-3`; a segmented Diagram / Code choice; and Copy code.
- A Mermaid diagram draws its nodes on `surface-3`, radius-10, with 12 `text-1` text, and its lines 2-wide in `text-4`. The Code view uses the code colors.

### Composer

Boards: `Components-Assembled-Dark` (Composer), `Popups-Dark`, `PhonePage-Dark`. Behavior: `CHAT.md`.

- The composer's bottom row starts 10 from the box's left edge, matching Send on the right.
- A long model name in the model pill is cut with ….
- In a Panel, the composer's tint frame sits 2 from the Panel's edges.
- The composer box stays `surface-3` with and without the tint frame.
- The approval-mode icon, the context ring and the model pill each open a popup docked in the tint frame above the box. Opening one closes the others.
- An open composer popup takes the docked spot from a waiting approval or the queue until the popup closes.
- While a session has both a waiting approval and queued messages, the approval takes the docked spot. The queue shows again once the approval closes.
- The approval-mode popup shows the mode's one-line note on top ("Asks before acting", "Approves what the harness allows"), then Ask and Auto as two B buttons, radius-16, 12 apart, splitting the width, text centered.
- The chosen Ask or Auto button is `accent` with `on-accent` text.
- The model-and-effort popup is one row split 40:60. The model dropdown fills the 40. The effort word (effort style, harness color, centered, 58 wide) and the slider S fill the 60.
- The effort slider keeps its width when the model changes.
- On the Mac, the model list opens upward above the model-and-effort row. The row stays in view: the model dropdown open (chevron up), the effort word and the slider.
- On the phone, the model list fills the docked part on its own: a title row (icon button M with chevL, "Back to model and effort"; "Model" in label style, `text-3`), 8 above the list card.
- The model list grows upward up to a cap, then scrolls.
- The context popup shows "62% used" in button style on the left and "124k of 200k tokens" in row style, `text-3`, on the right, then SinkProgress M full width on `on-tint-fill`. Padding 8 8 0, inner padding 0 8, items 8 apart.
- The context ring shows `surface-5` behind it while its popup is open. Hovering the context ring shows only its tooltip.
- The @ and / lists dock in the tint frame and grow upward: a title in list-title style, `text-3` ("Files", "Commands"), then the list card: `on-tint-fill`, radius-20, padding 6 0, with SinkPopupItem rows on the tint. The first row shows hovered.
- In the @ list, files and folders are 56 tall rows with the file or folder icon and the folder as a second line.
- In the / list, commands are 40 tall rows with the command's name only.
- Attachments sit inside the composer box above the text, 8 apart, `height-attachment` tall, radius-12.
- An image attachment is a 56 square.
- A file or long-paste attachment is a `surface-4` card, padding 0 14 0 12, at most `width-attachment` wide: a 28 icon in `text-2`, the name in label style, cut with …, and a second line in meta style, `text-3` ("PDF", "142 lines").
- A long paste is named "Pasted text" and has the copy icon.
- Hovering an attachment shows a 20 x circle on `surface-0` at its top right.
- A refused attachment shows its reason under the attachments in label style, `failed`.
- A queued message shows two lines at most. A one-line queued message is centered.
- A queued message on the Mac has X (icon button M, quiet) before Steer, and no swipe.
- Clicking a queued message on the Mac edits it.
- On the phone, the composer box is radius-26, and the home indicator sits midway between the box and the screen's bottom edge.
- On the phone, the model pill is 36 tall and the round button is RL.
- On the phone, the model pill shortens the effort: Medium becomes Med; every other effort is cut to 5 letters.
- On the phone, the tint frame reaches the screen's sides and bottom: padding 8, 21 at the bottom, radius 34 on top and radius-phone at the bottom.
- On the phone, the docked approval's buttons span the composer box's width, centered.
- On the phone, the model popup has three rows: the effort word centered in the harness color (16 / 700); the slider L full width, 10 below; then, 16 below the slider, the model dropdown full width, 44 tall.
- On the phone, a queued message has no X; a swipe deletes it.

### Approvals

Boards: `Approvals-Dark`, `PhonePage-Dark`. Behavior: `CHAT.md`.

- On the phone's Home, an approval card is as wide as the composer box, 8 from the screen's sides, with its buttons spanning the card's width, centered.

### Settings window

Board: `Settings-Dark`. Behavior: `SETTINGS.md`.

- The Settings window is `surface-0` with padding 6. The section list Panel and the content Panel sit 6 apart.
- The section list Panel is 212 wide: the window buttons, a SinkTextField search, then the sections as SinkRow tree rows, 37 tall and 4 apart, the chosen section on `surface-4`.
- Search results in the section list are 29 tall tree rows, with the chosen result selected.
- With its 12 sections, the section list is 586 tall, and every Settings window is at least 598 tall.
- Settings → Inference's section icon is `layers`.
- The content Panel starts with SinkPanelHeader and Restore defaults as its action, apart from Inference and Storage. Harnesses adds Refresh (retry icon), whose tooltip reads "Refresh and check for updates". Inference has Add server, a + icon button M, as its only action. Storage shows the total size as the header's context.
- A setting's row sits on the Panel: 44 tall with one line, 50 tall with a second line in row style, `text-3`; padding 0 8; the label in body style with line height 20; rows 2 apart.
- A group label is 32 tall, in group style, `text-3`, at the bottom of its 32, with an S secondary button on the right where the group has an action (Add port).
- Settings controls are SinkToggle, SinkCheckbox, SinkPill picker (30 tall, fixed width), SinkStepper, the segmented SinkTabs, S secondary buttons and the harness color swatch.
- A grayed control's reason, a warning and a refusal are label style in `warning` or `failed`, on the same line right after the item's name, never in a tooltip and never between controls.
- The controls on the right of a setting's row never move when a reason, a warning or a refusal shows.
- Harness, Module and server cards are `surface-3`, radius-16, padding 12.
- In Settings → Inference and Settings → Modules, the first card sits 10 below the Panel header.
- Settings → Harnesses starts with Default harness and Harness idle time as one-line 44 tall rows.
- Under them, the group "Harnesses" holds one card per installed harness, 10 apart.
- A harness card's top row shows the harness badge xl, the name in card-title style, the connection dot and the status in row style, `text-3` ("Connected", "Not logged in", "· Update available", "· 2 running"), and the warning count in label style, `warning` ("· 2 warnings").
- On the right of a harness card's top row sit the harness color swatch, 20 round, then the chevron, a quiet SinkIconButton S. The swatch opens the macOS color panel. The rest of the row opens and closes the card.
- A harness card's top row shows no version and no status pill.
- The user's own copy of a harness, while Sink's copy is also found, shows an External SinkPill tag after the harness's name.
- While a harness card is open, Uninstall (S destructive) sits left of the swatch, only on the card of a harness that Sink installed.
- An open harness card's details are indented 20, in this order: the actions row, the details line, the not-connected reason, the warnings, then the running harness programs.
- The actions row holds Update to the new version, such as "Update to 0.32.0", or Log in, as S secondary buttons, 6 below the top row and 8 above the details line. A card with nothing to do has no actions row.
- The details line shows the version in mono, then "· Installed by Sink" or "· Installed outside Sink".
- A harness card shows the harness's whole reason why the harness isn't connected, wrapped onto as many lines as the reason needs, never cut.
- A harness card's warnings are lines in label style, `warning`: "Untested version: …", "Pi may ask twice: …", "Update: …" for a grayed Update, and "Uninstall: …" for a grayed Uninstall.
- A grayed button in Settings, such as Update on a harness card, says why the same way as other grayed controls, never on hover.
- An open harness card's running harness programs sit under "Running", one 28 tall row each: the project · worktree, the grayed reason in `warning` where there is one, and Close harness on the right, a SinkIconButton S with the x icon in tone danger.
- The group "Available to install" holds one card per harness that Sink can install: the badge, the name and Install, with no chevron and no swatch.
- "Compare capabilities ›" sits under the harness groups, after "Available to install", in the style of a Module's "Options · N" row, and opens the capability table and its legend inline.
- With no harness installed, Default harness shows the picker "None", grayed out, with "No harness installed" in `warning` after its name. Harness idle time is grayed out with no reason of its own. "Available to install" and "Compare capabilities ›" follow right under them.
- A Module's options are 38 tall rows, indented 20.
- A Module that's Off shows "Options · N" with a chevron.
- The note "Place its Panel with Edit Layout → Add Panel" is 32 tall on `surface-4`, radius-10.
- Settings → Layout's Containers table has the columns Container, Auto show/hide (SinkCheckbox), Show/hide and On (toggles), with 40 tall rows.
- In the Containers table, the Auto show/hide cell is empty while Show/hide is Off.
- In the Containers table, a Container that's Off shows only its On toggle.
- The capability table has a 28 tall header and 32 tall rows, with a legend. Its marks are a check in `connected`, a minus in `text-4` and a ? in `text-3`.
- Settings → Inference has no group label above its server cards.
- A closed server card shows the server's name, address, server type tag, state and chevron, and no harness badges.
- An open server editor sits in its card: 38 tall rows with a 110 wide label column; the Name, Address and Key fields, 446 wide on the popup surface, with the Key's show button after its field; the Harnesses picker; and Remove server as S destructive.
- The server's Harnesses picker is a SinkPill picker, 180 wide like the Server type control, showing the chosen harnesses as s badges with no names.
- The Harnesses picker's popup lists every harness that has a card, the chosen ones with the check. A harness that can't use the server is grayed out, with its reason as the second line ("Not installed").
- Settings → Keyboard has 32 tall rows, grouped by menu.
- Every Keyboard row has a fixed 16 status slot and a fixed 64 keycap column, so nothing moves when a sign shows.
- A shortcut that macOS uses shows "macOS uses ⌃→ for itself" in `warning` right after the command's name.
- A refused shortcut shows "⌘N is used by New Session" in `failed` right after the command's name, with the refused keycap.
- Hovering a Keyboard row shows Remove shortcut (x) or Add shortcut left of the status slot.
- Settings → Storage has a 96 wide size column that never wraps, then Delete.
- A grayed Delete's reason is `warning` text right after the item's name.
- A Settings search hit is `surface-4` with the `outline-focus` inner outline.
- A changes dialog lists rows "Section · Setting", old › new on a `surface-4` box, with a toggle or a note per row, and a foot in 13 with line height 18.
- A dialog whose OK destroys something uses a destructive OK.
- Add port, the dialog for processes with older access, and Turn Off a Module (three buttons, 480 wide) are plain dialog boxes with the SinkDialog values.
- Settings → Server Stats has a toolbar 12 under the header: "Rows for" (segmented oMLX / Sushi / Other) and "Server" (picker). The body starts 4 under the toolbar.
- Settings → Server Stats shows, on the left in a 300 wide column, the Server Stats Panel at full size (288 wide) in the Panel-in-a-popup frame, with every shown Stats row and live numbers.
- The chosen Stats row in the preview has a 2-wide `outline-focus` outline, 6 outside the row.
- The preview's card ends with a dashed "Add row": 32 tall, 2-wide `outline-dash` dashes, radius-10.
- Under the preview's frame, "Hidden" lists each hidden Stats row as a SinkPill status chip with the eyeOff icon.
- Under the preview, the hint reads "Click a row to edit it. Drag a row to move it."
- On the right, in a 302 wide column beside the preview, the chosen Stats row's card: `surface-3`, radius-16, padding 12, blocks 16 apart, titled "Editing" and the row's name.
- Each block in the Stats row's card has a label in label style, `text-2`, with no hint text, then its controls.
- The Stats row's card has these blocks: Name; Value (a 170 wide field with the live value, and a 100 wide format picker on the same row); Style; Maximum; Marker; Extra values; "Show the text as the name" with a toggle; then Hide row (S secondary) and Remove row (S destructive).
- The format picker offers Num., MB, GB, Tok, Tok/s, %, Text.
- The Style block shows four 56 tall tiles in a 2 × 2 grid, each drawing a small Number, Bar, Gauge or Graph. The chosen tile is `surface-5` with a 2-wide `accent` ring.
- The Maximum block has a segmented Field / Fixed choice on the label's row, on the right, and the field under it.

### Server Stats Panel

Board: `LocalModelMonitor-Dark`. Behavior: `LOCAL-MODELS.md`.

- The Server Stats Panel's header shows the server's name in title style as a picker with a chevron, an "Auto" pill while Auto is chosen, and Open dashboard (external icon) on the right.
- All Stats rows sit in one card: `surface-3`, radius-16, padding 12, rows 20 apart.
- A Stats row is its label line, then its bar 4 below.
- The state row shows its label in the state's color, weight 600: generating in `connected`, processing in `code-name`, idle in `text-3`.
- Stats bars are SinkProgress M. A soft limit is a 2 × 10 `accent` marker on the bar.
- A graph is 40 tall on `surface-1`, radius-10, with "5 min ago" and "now" in time style, `text-3`, under it.
- A gauge is a 96 × 52 half ring, `stroke-8` wide, its track `surface-4`, the value centered under it.
- A value that isn't available is row style, `text-4`.

### Code, shell and output

Boards: `CodeEditor-Dark`, `Terminal-Dark`, `Run-Dark`, `Test-Dark`, `Tiles-Dark`. Behavior: `CODE-EDITOR.md`, `TERMINAL.md`, `RUN.md`.

- Code, shell, Run and Test output sit on `surface-1`, edge to edge under the Panel's header.
- Terminal, Run and Test output text has padding 12 10, so the text sits 10 from the edge like the Panel's content.
- The Code Editor shows a line-number column.

### Code Editor

Board: `CodeEditor-Dark`. Behavior: `CODE-EDITOR.md`.

- The split button opens a menu with Split right and Split down.
- The bottom bar's options menu lists Line numbers, Word wrap, Indent guides and Visible whitespace, then Text size: Bigger, Smaller, Default Size. Options that are On show chosen.
- Find and Replace sit under the file strip: the find field, the count ("2 of 4"), the Aa, W and .* toggles (26 square, radius-10, selected on `surface-4`), previous, next and close; under it the replace field with Replace and Replace all (S secondary).
- Code Editor matches sit on `surface-4`, radius-match. The current match has the `outline-focus` inner outline.
- A split Code Editor shows two `surface-1` panes 2 apart, both shown files selected in one strip, and the split button selected.
- A merge conflict shows Keep mine, Keep theirs and Keep both (S secondary) above the conflict, and the marker lines on `surface-3` in `text-3`, mono-strong style.
- A file changed on disk while unsaved shows a `surface-3` card, radius-16, with the warning triangle, Load from disk (S secondary) and Keep my changes (S main).
- A binary file shows SinkEmptyState with Open in default app, on `surface-1`.

### Terminal

Board: `Terminal-Dark`. Behavior: `TERMINAL.md`.

- With one shell, the Terminal has no strip: its toolbar has New shell (plus icon), and Open in Terminal app (reveal icon) on the right.
- With several shells, the Terminal shows the SinkTabs strip.
- Find in the Terminal sits under the toolbar: the field, the count, previous, next and close. Matches look as in the Code Editor.
- Closing a shell that runs a command shows SinkDialog with a destructive OK over the Panel, dimmed with `overlay-dim`.
- A shell that ended, or closed for being idle, shows a line under the output in row style, `text-1`, with New shell (S secondary), padding 10 10 16.

### Preview

Board: `Preview-Dark`. Behavior: `PREVIEW.md`.

- A web page's toolbar has Reload, the address field in mono, the size picker (SinkPill) and Open on iPhone.
- The size picker lists Fit, Phone 390, Tablet 820, Desktop 1440 and Custom….
- At Phone width, the page is 390 wide, centered on `surface-1`.
- An address that can't load shows SinkEmptyState on `surface-1` ("Can't reach localhost:5174", "Nothing answers at this address.").
- A document's toolbar has the file icon and name (label style), the zoom picker ("100%"), then Open in Code Editor (code icon) where offered, and no size picker.
- An HTML file gets the size picker in place of the zoom picker.
- The zoom picker opens a menu with Bigger ⌘+, Smaller ⌘−, Default Size ⌘0.
- Markdown shows in Sink's colors on `surface-1`.
- A PDF shows as white sheets on `surface-1`.
- A CSV shows as a read-only table: 32 tall rows, the header on `surface-3`, tabular figures, `line-on-1` between rows.

### Run, Test and Running Processes

Boards: `Run-Dark`, `Test-Dark`, `RunningProcesses-Dark`. Behavior: `RUN.md`.

- The Run Panel's header shows the project as context.
- The Run Panel has the command picker (SinkPill), then Start (run icon), Stop and Restart (retry icon) as icon buttons M. Stop and Restart are grayed out while nothing runs.
- The Run Panel's strip is the SinkTabs strip, with a close button on unselected entries.
- Each Run strip entry shows its command's state: starting, a spinner in `text-2`; running, a `connected` dot; stopped, the stop icon in `text-3`; ended and succeeded, a check in `text-3`; ended with an error or failed to start, an x in `failed`.
- Run output reaches the Panel's bottom edge.
- A local address in Run output gets Open in Preview (eye icon) and Open on iPhone (qr icon) as icon buttons S.
- The Run command list is SinkPopup, 6 under the picker: Saved (the default marked "Default" on the right), Found in this project (with where each was found) and Add command.
- A command that failed to start shows the `failed` x and the reason in the text font above the output.
- The Test Panel has the command picker (34 tall), and Run tests (main M, grayed out while running) and Stop (icon button M) on the right.
- A test result card is `surface-3`, radius-16, padding 12: a 20 sign (an x in `failed`, a check in `connected`, the stop icon on `surface-5`, or the spinner in `text-2`), the state in weight 700, the end time · duration in meta style, `text-3`, and Ask Agent (secondary M) on a failed run.
- Running Processes has the column labels Process, Port and RAM.
- A Running Processes row is 42 tall: the process name in mono with project · source under it in meta style, `text-3`; the port in mono with Open in Preview (eye), Open on iPhone (qr) and Never let agents reach this (lock) as icon buttons S; the RAM right-aligned; then Stop (S).
- A grayed icon button in Running Processes shows SinkTooltip on hover.

### Git

Board: `Git-Dark`. Behavior: `GIT.md`.

- The Git Panel's header shows the branch as a title with a chevron, then Fetch (retry icon), Pull (arrowDown), Push (arrowUp) and More.
- The commit box is SinkTextField area with Write message (sparkle icon) inside, then a full-width main Commit.
- A Git section's row is 29 tall: chevron, the name in group style, the count, the actions.
- A changed file's row is a SinkRow tree row with its Git letter, and Discard (undo icon) and Stage (plus icon) on hover.
- Switch branch is a popup: `surface-3`, radius-26, with the Find branch field, Create branch, Branches (the current one chosen, a branch that a worktree has checked out grayed out with the worktree's name) and Remote branches.
- A remote agents can't reach shows the lock line in `warning` and Allow agents (S).
- A worktree made outside Sink says "Made outside Sink".
- Merge conflicts show a `surface-3` block with the merge icon in `warning` and Abort (S). Conflicted rows show the warning sign, and a reason line for a conflict Sink can't resolve.
- During merge conflicts, Commit is grayed out, with SinkTooltip.
- A folder with no repository shows SinkEmptyState with Initialize repository.
- Add remote switches between its two modes with the segmented SinkTabs.

### File Explorer and Changed Files

Boards: `FileExplorer-Dark`, `ChangedFiles-Dark`. Behavior: `FILE-EXPLORER.md`, `CHAT.md`.

- File Explorer rows are SinkRow tree rows: folders with chevrons and the folderOpen or folder icon, the agent bar in the harness color, the unsaved dot, Git letters, a 5 dot on a folder holding changes, ignored items in `text-4`, and the selected file on `surface-4`.
- Find file is a SinkTextField under the header, with the search icon button shown open.
- New File is an inline SinkTextField in the tree.
- Deleting from File Explorer asks with SinkDialog, with the unsaved warning when the file has unsaved changes.
- A Finder drop target shows a 2-wide `accent` outline and a SinkPill with the file count ("2 files").
- Changed Files rows show their line counts on the right before the actions, the note "new" or "deleted", deleted names struck through, and Reveal in File Explorer (reveal icon) on hover.
- With the Code Editor Off, every Changed Files row is dimmed, with SinkTooltip.

### Plan, Agent Activity and Usage

Boards: `Plan-Dark`, `AgentActivity-Dark`, `Usage-Dark`, `Usage-Popup`. Behavior: `CHAT.md`.

- The Plan Panel shows SinkChecklist and the progress ("3 of 6 done") with SinkProgress S.
- A reply that shows the plan uses SinkChecklist.
- The Agent Activity Panel groups its cards under "Waiting for you" and "Working", in group style, `text-3`, with the count.
- An Agent Activity card for work outside Sink shows the working outside Sink sign and no line.
- A Usage card is `surface-3`, radius-16, padding 12: the harness badge, the name, the last report's time, then each limit with SinkProgress M and its reset time.
- A harness that reports no usage gets a one-line card: "Reports no usage".
- A limit at 100% shows a `failed` bar and "Limit reached · resets at …" in `failed`.

### Phone Remote and the phone page

Boards: `PhoneRemote-Dark`, `PhonePage-Dark`, `PhoneChat-Dark`. Behavior: `PHONE-REMOTE.md`.

- The Phone Remote Panel's header has an unlabeled SinkToggle, or the "Pairing open" pill in its place.
- Pair phone is a full-width main button.
- The Phone Remote Panel's group labels are "Addresses" and "Paired phones", in group style, `text-3`.
- An address is a 24 tall row in mono.
- A paired phone is a SinkRow two-line row with the phone icon, and Rename (pencil) and Remove (trash) on hover.
- While pairing is open, the Panel shows, in place of Pair phone and the addresses: the address in mono; the QR code on a `qr` tile (padding 12, radius-16) with 8 extra above and below; the code in code-display style on `surface-3`, radius-12; "Closes in m:ss"; and Close pairing (S).
- A taken port shows the warning on `surface-3`, and Pair phone grayed out.
- With Phone access Off, the header's context reads "Phone access is off", and Pair phone is grayed out with SinkTooltip.
- Phone page screens sit on `surface-2`.
- Phone rows are SinkRow 44 tall, with their actions always shown.
- Phone buttons are SinkButton T (40) and B (44).
- On the phone page, a file link is `text-1` with the file icon, and a web link is in the harness color.

### Edit Layout and Add Panel

Boards: `EditLayout-Dark`, `AddPanel-Dark`. Behavior: `LAYOUT.md`.

- While a Panel is being dragged in Edit Layout mode, the other Panels keep their last picture.
- In Edit Layout mode, a hidden Tile shows a Hidden pill and its Panel's icon and name.
- In Edit Layout mode, every Panel that isn't shown as an icon has an options button: icon button M on `surface-5`.
- In Edit Layout mode, dashes and markers are `outline-dash`; the zone or marker under the pointer is `accent`.
- Drop zones are 80, radius-20, 16 apart. The main area's edges show edge markers.
- Add Panel (L), Save (floppy disk) and Exit (`destructive`, x) are 37 tall, 2 from the section's dashed outline.
- A drop shows no preview of where it lands.
- A dragged element sits under the pointer where it was grabbed. A dragged Panel leaves a dashed slot in its strip.
- The Add Panel list is a plain popup in two columns of SinkPopupItem: 8 apart for card rows, 4 apart for plain rows.
- In the Add Panel list, a Panel not in the layout is a card (`surface-4`, no check), which is also how a dragged item looks; a placed Panel shows at rest; a Panel whose Module is Off is grayed out with "Off".
- In the Add Panel list, the Spacer is a dashed chip.

### Empty, Unavailable and Quit

Boards: `EmptyStates-Dark`, `QuitDialog-Dark`. Behavior: `LAYOUT.md`, `MODULES.md`.

- An empty state has its S secondary button only for Open Folder, Add command, Set test command, New shell, Pair phone, Initialize repository and Open in default app.
- An Unavailable Panel keeps its header with the "Unavailable" pill. Under it, centered and 10 apart: the title ("The Code Editor stopped") in button style, `text-2`; the error in mono, `git-removed`, on `surface-1` (padding 8 12, radius-10); and Restart (S secondary, retry icon).
- A Restart that would stop running work asks first, with SinkDialog (300 wide) over the Panel dimmed with `overlay-dim`: "Restart the Terminal?", "Restarting stops this running work:", one row per running command (terminal icon, the command, "Running in shell N"), Cancel, and Restart as destructive.
- The Quit dialog is a plain dialog box with the SinkDialog values, 440 wide, over the window dimmed with `overlay-dim`: "Quit Sink?", one line, then a SinkRow tree row for each running work and each unsaved file.
- The Quit dialog's buttons are M, 12 apart, on the right: with an unsaved file, Cancel (secondary), Discard and Quit (destructive) and Save and Quit (main); without one, Cancel and Quit (main).
