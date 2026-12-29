# Sink — App basics

Keyboard shortcuts and menus, first launch, appearance and themes, language and diagnostics. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Keyboard focus

- A command that several Panels use acts on the Panel with keyboard focus: **Find**, **Find Next**, **Find Previous**, **Bigger**, **Smaller**, **Default Size** and **Close**.
- The Composer Panel and the Steps Panel count as the Chat for these commands.
- When no Panel has keyboard focus, these commands act on the Chat.
- When the Panel with keyboard focus has no use for a command, the command is grayed out in the menu.
- **Find** searches the Chat's conversation, the Code Editor's current file, the Terminal's shown shell, or the File Explorer's tree with **Find file**.
- **Close** closes the current file while the Code Editor has keyboard focus. Anywhere else, **Close** closes the window (see `LAYOUT.md`).

## Text size

- The Chat, the Code Editor, the Terminal, Run and Test each have their own text size.
- Preview has its own zoom instead of a text size.
- Every other Panel uses Sink's standard text size.
- A text size is set in points, from 9 to 32 pt.
- Preview's zoom scales the shown document, from 50% to 200%. Web pages and HTML files have no zoom.
- Preview's zoom steps are 50, 67, 75, 80, 90, 100, 110, 125, 150, 175 and 200%.
- **Bigger** and **Smaller** change the text size of the Panel with keyboard focus by 1 pt, or Preview's zoom by one step while Preview shows a document.
- **Default Size** brings the Panel with keyboard focus back to its default text size, or Preview's zoom back to 100% while Preview shows a document.
- Each Panel's default text size is part of the Panel's design.
- The Chat's text size is a setting in Settings → Chat (see `CHAT.md`). The text sizes of the other Panels, and Preview's zoom, are options of each Panel's Module.

## Keyboard shortcuts

- The user can change and remove every keyboard shortcut in Settings → Keyboard.
- Settings → Keyboard lists every command that can have a keyboard shortcut, with the command's menu and current shortcut. A command with no shortcut can get one.
- A shortcut that another Sink command already uses is refused, and Sink names the command that uses it.
- A shortcut that macOS uses for itself shows a warning.
- **Restore defaults** in Settings → Keyboard brings back the default shortcuts (see `SETTINGS.md`).
- Menus always show the current shortcuts.
- **Keyboard Shortcuts** in the Help menu lists the current shortcuts.
- Keyboard shortcuts of a Module that's Off do nothing (see `MODULES.md`).
- Shortcuts named in other docs are the default shortcuts.

Default shortcuts:

| Command | Default |
|---|---|
| Settings | ⌘, |
| Hide | ⌘H |
| Quit Sink | ⌘Q |
| Close | ⌘W |
| New Session | ⌘N |
| New Project | ⇧⌘N |
| Open Folder | ⌘O |
| Next session | ⌥⌘↓ |
| Previous session | ⌥⌘↑ |
| Go to composer | ⌘L |
| Stop | ⌘. |
| Approve | ⌃⌘Y |
| Deny | ⌃⌘N |
| Find | ⌘F |
| Find Next | ⌘G |
| Find Previous | ⇧⌘G |
| Bigger | ⌘+ |
| Smaller | ⌘− |
| Default Size | ⌘0 |
| Save | ⌘S |
| Save All | ⌥⌘S |
| Quick open | ⌘P |
| Search in all files | ⇧⌘F |
| Find and Replace | ⌥⌘F |
| Go to line | ⌃G |
| Comment lines | ⌘/ |
| Back | ⌃⌘← |
| Forward | ⌃⌘→ |
| New shell | ⌃⌘T |
| Show/hide Sidebar | ⌃⌘S |
| Show/hide Right Bar | ⌃⌘R |
| Show/hide Bottom Bar | ⌃⌘B |
| Edit Layout | ⌃⌘E |
| Full screen | ⌃⌘F |

- **Next session** and **Previous session** move through the sessions in the order the Project–Sessions Panel shows them.
- **Go to composer** puts keyboard focus in the composer.
- On a computer, **New Session** and choosing a session put keyboard focus in the composer too. On a touch screen they don't.
- **Stop** ends the active session's turn. **Approve** and **Deny** answer the oldest waiting approval on screen (see `CHAT.md`).

## Menus

- Sink has the standard macOS menus, with Sink's commands in them:
  - **Sink:** About Sink, Settings, Hide, Quit Sink.
  - **File:** New Session, New Project, Open Folder, Quick open, New shell, Save, Save All, Close, Export as Markdown.
  - **Edit:** Undo, Redo, Cut, Copy, Paste, Select All, Find, Find Next, Find Previous, Find and Replace, Search in all files, Go to line, Comment lines, and the macOS spelling and dictation commands.
  - **View:** show and hide the Containers and Tiles, Edit Layout, Reset Layout, Bigger, Smaller, Default Size, Back, Forward, Full screen, and Add Panel, Save and Exit while Edit Layout mode is on.
  - **Session:** Go to composer, Stop, Approve, Deny, approval mode, Undo turn, Hand off, Add folder, Next session, Previous session, Rename, Pin.
  - **Window:** the standard macOS Window menu.
  - **Help:** Keyboard Shortcuts, Diagnostics.
- Every command that has a keyboard shortcut is also in a menu.
- A menu command that can't be used right now is grayed out and says why.
- **About Sink** shows Sink's version and build date.

## First launch

- At first launch, Sink opens with the default layout, the default settings and no projects.
- Sink shows no welcome screen, tour or setup wizard.
- Sink asks for a macOS permission only when the user turns on something that needs the permission, such as notifications. Sink asks for no permission at launch.

## Appearance

- **Appearance** is a setting in Settings → Appearance: **System**, **Light** or **Dark**. **System** is the default.
- While **Appearance** is **System**, Sink follows the macOS light or dark appearance, and changes at once when macOS changes.
- Sink follows the macOS settings **Reduce motion**, **Reduce transparency** and **Increase contrast**.
- While **Reduce motion** is on, the working sign, the working outside Sink sign, shimmering text and spinners stand still.

## Themes

- Every color in Sink comes from a named color role (see `DESIGN.md`). A theme sets the value of every color role.
- A theme is either a light theme or a dark theme.
- **Light theme** and **Dark theme** are settings in Settings → Appearance. **Light theme** lists the light themes. **Dark theme** lists the dark themes.
- Sink uses the chosen **Light theme** while the appearance is light, and the chosen **Dark theme** while the appearance is dark.
- Sink has one built-in light theme and one built-in dark theme, both named **Default**. They are the defaults.
- A theme can also set the text font, the code font and the corner style. A theme that doesn't set them uses Sink's own fonts and the **Rounded** corner style.
- The corner style is **Rounded**, **Soft** or **Square**. `DESIGN.md` sets the corners of each corner style.
- A theme never changes the harness colors (see `HARNESSES.md`).
- **Load theme** in Settings → Appearance adds a theme from a theme file that the user chooses. A loaded theme shows in **Light theme** or **Dark theme**, by its kind.
- An agent can ask to load a theme file, and the user allows it (see `SETTINGS.md`, "Agents asking for a change").
- A theme file holds the theme's name, whether the theme is light or dark, a value for every color role, and the fonts and the corner style where the theme sets them.
- A theme file that misses a color role, or holds a value that Sink can't read, is refused, and Sink says what is wrong.
- A loaded theme with the same name as an earlier loaded theme replaces the earlier theme. A loaded theme is never named **Default**.
- When a theme's font isn't installed on the Mac, Sink uses its own font in its place, and Settings → Appearance says so.
- When **text-1**, **text-2** or **text-3** has less than 4.5:1 contrast on **surface-0** to **surface-3**, Settings → Appearance shows a warning on the theme. The theme still works.
- **Remove** on a loaded theme in Settings → Appearance removes the theme. A removed theme that was chosen is replaced by the built-in theme of its kind.

## Signs

- A sign shows a state. A sign never opens anything by itself, never moves the keyboard focus, never plays a sound, and never approves or denies anything.
- Hovering over a sign says what the sign means.
- A sign changes only when its state changes, with no polling.
- Only the working sign and the working outside Sink sign move (see `PROJECTS-SESSIONS.md`). Every other sign stands still.
- Sink plays no sounds of its own. A macOS notification from Sink plays the sound that macOS sets for Sink.

## Language

- Sink's interface is in English.
- Dates, times and numbers follow the Mac's region format.

## Diagnostics

- Sink keeps a log of its own events on the Mac: errors, failures and harness connections.
- The log never holds message text, file contents, keys, tokens or passwords.
- Sink never sends the log or any report anywhere.
- The log has a size limit. When the log is full, the oldest entries go. The log shows in Settings → Storage (see `SETTINGS.md`).
- **Detailed log** is a setting in Settings → General, Off by default. While **Detailed log** is On, Sink logs more events. **Detailed log** turns Off when Sink quits.
- **Diagnostics** in the Help menu shows a report: the versions of Sink, macOS and each harness, the Mac's model and memory, which Modules are On, and the latest errors from the log.
- The Diagnostics report follows the same rules as the log. The report offers **Copy** and **Show log in Finder**.
- After Sink quits unexpectedly, Sink says so at the next launch and offers the Diagnostics report.
