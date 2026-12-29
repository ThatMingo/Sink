# Themes

A theme changes Sink's colors, and if you like its fonts and corners. It is one `.json` file, which an agent can write.

**For agents:** run `sink-settings load-theme <file>` in your shell, with a file in the project or the name of one attached to the chat ([asking.md](asking.md)). Without that command, tell the user the steps under "By hand".

## Making the file

1. Copy [theme-dark.json](theme-dark.json) or [theme-light.json](theme-light.json) (next to this page) into the project under a new name, such as `harbor.json`. They hold Sink's own colors.
2. Change `name` and the colors. Keep every color role: a file that misses one is refused.

| Key | Value |
|---|---|
| `name` | Up to 60 characters, not `Default`. A theme with a name that is already loaded replaces that one |
| `kind` | `"light"` or `"dark"`. One file is one kind; make two files for both |
| `colors` | Every role in the starting file |
| `textFont`, `codeFont` | Optional. One font installed on the user's device. Otherwise Sink's own shows |
| `corners` | Optional. `"rounded"`, `"soft"` or `"square"`. Otherwise **Corners** in Settings counts |

**Colors** are `#RRGGBB`, `#RRGGBBAA`, `rgb(20, 20, 20)` or `rgba(255, 255, 255, 0.1)`. Color names, `hsl()` and `var()` are refused. Write `surface-2` as `#RRGGBB`.

## What the colors are for

| Roles | Where |
|---|---|
| `surface-0` | The window behind everything |
| `surface-1` | Code, command output, the track behind tabs |
| `surface-2` | Panels |
| `surface-3` | Popups, cards, fields, the message box |
| `surface-4`, `surface-5` | Selected things; secondary buttons and tooltips |
| `text-1` to `text-4` | Main text, icons and rows, quiet text, grayed out |
| `accent…`, `on-accent` | The main button, and the text on it |
| `on-tint-…` | See-through layers on a harness's color. Keep them see-through |
| `secondary-hover-popup` | A secondary button in a popup, pointed at |
| `destructive…`, `on-destructive` | Delete and Deny, and the text on them |
| `warning`, `on-warning`, `failed`, `connected` | Signs: waiting, error, running |
| `git-…` | Changes in Git |
| `code-…` | Code colors, and the background of added and removed lines |
| `outline-…`, `overlay-dim` | Keyboard focus, dashes in Edit Layout, the dimming behind dialogs |
| `knob`, `qr`, `slider-stop-on-fill` | Switches and sliders, the tile behind a QR code |

- **Surfaces are steps:** in a dark theme each is lighter than the one before, in a light theme darker.
- **Readable text:** `text-1`, `text-2` and `text-3` need a contrast of at least 4.5:1 on `surface-0` to `surface-3`. Otherwise Sink shows **Low contrast**; the theme still works.
- **Optional roles:** `track` and `line-on-2` follow `surface-4`, `line-on-1` follows `surface-3`, `line-marker` follows `text-4`. Add one only to change that.
- **Harness colors** (Claude Code, Codex, Pi) are not in a theme. They are in Settings → **Harnesses**.

## Loading it

**With an agent:** attach the file to the chat and say "apply this theme", then press **Allow**. **Undo** is in the notification after it.

**By hand,** on a computer:

1. A file in a project: first right-click it in the File Explorer → **Download**.
2. Settings → **Appearance** → **Load theme…** and pick the file.
3. Pick the theme under **Dark theme** or **Light theme**, by its kind. It shows while Sink's appearance is that kind.

To change a theme, change the file and load it again under the same name. **Remove** is in the list of loaded themes. A phone uses the picked themes too.
