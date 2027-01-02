# Sink — Design

The visual design of Sink: color roles, type, spacing, corners, sizes and the pieces every screen is built from. Terms are defined in `TERMS.md`. Appearance and themes are described in `APP-BASICS.md`.

The design system "Sink — Design System" (claude.ai artifact `1f65aad0-391b-448e-83f8-888629d8330f`) holds the same tokens with a live preview of every piece. The canvas "Sink — Design" (artifact `3ab22ac3-a3bd-4fc2-b2d4-fc222b2cf9de`) holds every drawn screen.

> Each feature's scope is tagged in `FEATURES.md`.

## Rules

- Every color, size, gap and corner in Sink comes from a token in this doc. A screen never uses a raw value.
- A theme sets the value of every color role, and can set the text font, the code font and the corner style. Sizes and gaps are the same in every theme.
- The corner style Rounded uses the corner tokens as listed. Soft uses each corner token at half its value, rounded up to a whole number. Square uses 2 for each corner token.
- In every corner style, `radius-pill`, `radius-phone` and `radius-arrow` stay as listed, `radius-frame` stays `radius-26` plus 8, and `radius-panel-frame` stays `radius-20` plus 6.
- Panels float on the window with gaps between them, rounded and flat, with no borders and no shadows.
- A list that scrolls fades out over 20 at the top and bottom, only on a side with more to scroll. This holds for menus and dialogs too: the rows fade, the box around them doesn't. A page on the phone fades only at the bottom. Code, the Terminal, Preview, tables and what an approval shows keep plain edges, and so does everything while Reduce transparency is on (owner, 2026-12-28).
- Things on a place use a higher surface step than the place: lighter in dark, darker in light.
- Every type size, size, gap, corner and border width is a whole number.
- A size or gap between two steps rounds up to the next step. Any other value is an exception listed on the canvas's Exceptions board.
- An inner corner is the outer corner minus the padding between them.
- An icon button has no background, apart from hover, while its popup is open, and to show state, such as a selected tab or a shown View entry.
- A warning is the amber triangle on a box one step up from its place.
- Panel, section, Tile, popup and Floating sizes follow the window and are not tokens.
- Of all signs, only the working sign and the working outside Sink sign move.
- While Reduce motion is on, the working signs, shimmering text and spinners stand still.

## Color roles

| Role | Dark | Light | Used for |
|---|---|---|---|
| `surface-0` | #0A0A0A | #F7F7F7 | Window, Top Bar, Bottom Bar. Things on it use a higher step. |
| `surface-1` | #141414 | #EDEDED | Inset: code, shell output, Preview's page area, segmented-control track, Sidebar tab track. |
| `surface-2` | #181818 | #E7E7E7 | Panels: Sidebar, Right Bar, Tiles, a Panel inside a popup frame. |
| `surface-3` | #222222 | #D9D9D9 | Popup, card on a Panel, composer box, field, hover on a Panel. |
| `surface-4` | #2C2C2C | #CCCCCC | Selected, chosen, card inside a popup, keycap, stepper. |
| `surface-5` | #3A3A3A | #BABABA | Open, secondary button, tooltip, toggle off. |
| `text-1` | #EDEDED | #171717 | Text, titles, selected. |
| `text-2` | #CACACA | #404040 | Icons at rest, row text. |
| `text-3` | #9A9A9A | #5E5E5E | Muted: second lines, times, captions, quiet icons. |
| `text-4` | #666666 | #8F8F8F | Disabled: grayed text, ignored files, disabled icons. |
| `accent` | #EDEDED | #171717 | Sink's own neutral: white in dark, ink in light. Main button, checkbox on, unsaved and new dots, count badge, soft-limit marker, 2-wide accent ring. |
| `accent-hover` | #FFFFFF | #2E2E2E | Main button hover. |
| `accent-pressed` | #CACACA | #404040 | Main button pressed. |
| `on-accent` | #141414 | #FFFFFF | Text and marks on accent: main button text, checkbox check, count badge text. |
| `knob` | #FFFFFF | #FFFFFF | Toggle knob, slider knob. |
| `qr` | #FFFFFF | #FFFFFF | The tile behind a QR code. |
| `harness-pi` | #A391FF | #654BE7 | Pi's default harness color; the user can change it. Send, Stop, Queue, harness buttons, the Work block line, links, chosen checks in a session's popups. |
| `harness-pi-tint` | #2E2B3D | #D2CEE7 | Pi tint: harness color 16% into surface-2. Approval card, composer frame. |
| `harness-pi-hover` | #AE9EFF | #7761EA | Pi harness button and round button hover: white 12% into the harness color. |
| `harness-pi-pressed` | #8F80E0 | #5942CB | Pi harness button and round button pressed: black 12% into the harness color. |
| `harness-pi-track-phone` | #3C3754 | #C5BEE7 | Pi phone slider track: harness color 26% into surface-2. |
| `harness-codex` | #64A2FF | #1863D2 | Codex's default harness color; the user can change it. Send, Stop, Queue, harness buttons, the Work block line, links, chosen checks in a session's popups. |
| `harness-codex-tint` | #242E3D | #C6D2E4 | Codex tint: harness color 16% into surface-2. Approval card, composer frame. |
| `harness-codex-hover` | #77ADFF | #3476D7 | Codex harness button and round button hover: white 12% into the harness color. |
| `harness-codex-pressed` | #588FE0 | #1557B9 | Codex harness button and round button pressed: black 12% into the harness color. |
| `harness-codex-track-phone` | #2C3C54 | #B1C5E2 | Codex phone slider track: harness color 26% into surface-2. |
| `harness-claude-code` | #F2915F | #AB4B18 | Claude Code's default harness color; the user can change it. Send, Stop, Queue, harness buttons, the Work block line, links, chosen checks in a session's popups. |
| `harness-claude-code-tint` | #3B2B23 | #DDCEC6 | Claude Code tint: harness color 16% into surface-2. Approval card, composer frame. |
| `harness-claude-code-hover` | #F49E72 | #B56134 | Claude Code harness button and round button hover: white 12% into the harness color. |
| `harness-claude-code-pressed` | #D58054 | #964215 | Claude Code harness button and round button pressed: black 12% into the harness color. |
| `harness-claude-code-track-phone` | #51372A | #D7BEB1 | Claude Code phone slider track: harness color 26% into surface-2. |
| `on-harness` | #0A0A0A | #FFFFFF | Text and icons on a harness fill: Send, harness button, badges, the effort word on the slider fill. |
| `on-tint-fill` | rgba(255,255,255,0.10) | rgba(0,0,0,0.06) | On a harness tint: tinted button, dropdown pill, list card, chosen item, queued message, progress and slider tracks, the phone's swiped message. |
| `on-tint-open` | rgba(255,255,255,0.16) | rgba(0,0,0,0.10) | On a harness tint: open. |
| `on-tint-hover-row` | rgba(255,255,255,0.06) | rgba(0,0,0,0.04) | Popup item hover on a harness tint (rest: no background). |
| `on-tint-hover-button` | rgba(255,255,255,0.14) | rgba(0,0,0,0.09) | Tinted button hover (rest: on-tint-fill). |
| `on-tint-pressed` | rgba(255,255,255,0.07) | rgba(0,0,0,0.12) | Tinted button pressed. |
| `on-tint-code` | rgba(0,0,0,0.28) | rgba(0,0,0,0.05) | Command and diff block inside an approval card. |
| `secondary-hover-popup` | #4A4A4A | #ABABAB | Secondary button hover in a popup: white 8% over surface-5 in dark, black 8% over surface-5 in light. |
| `destructive` | #9F1E1E | #9F1E1E | Deny, Delete, Exit and every destructive button; the phone's swipe Delete. |
| `destructive-hover` | #B32424 | #B32424 | Destructive button hover. |
| `destructive-pressed` | #8A1A1A | #8A1A1A | Destructive button pressed. |
| `on-destructive` | #FFFFFF | #FFFFFF | Text and icon on destructive. |
| `warning` | #F0B44C | #915C00 | Approval sign, warnings (the amber triangle), waiting, amber text, Usage bars from 80%, Server Stats bars past their marker. |
| `on-warning` | #1A1206 | #FFFFFF | The "!" on the approval sign. |
| `failed` | #FF6E6E | #C52929 | Failed sign, errors, red text, Usage bars at 100%, Server Stats bars at their maximum, error ring. |
| `connected` | #4BD08A | #197748 | Connection dot, harness dot, running, passed, generating, Git A, capability check. |
| `git-added` | #7CDCA4 | #1B7742 | +N line counts, Git U. |
| `git-removed` | #FF9A9A | #C23030 | −N line counts; the error text of an Unavailable Panel. |
| `git-modified` | #E5C07B | #866200 | Git M. |
| `git-deleted` | #EF8A80 | #B44236 | Git D. |
| `code-plain` | #CACACA | #404040 | Code text. |
| `code-keyword` | #C4A7FF | #7848DA | Keywords. |
| `code-string` | #9FD8A8 | #277636 | Strings. |
| `code-name` | #7FB4FF | #1964CD | Names, tags, links; also Server Stats "processing". |
| `code-attribute` | #E8C07D | #896000 | Attributes. |
| `code-line-number` | #666666 | #8F8F8F | Line numbers. |
| `code-comment` | #9A9A9A | #5E5E5E | Prompts and comments. |
| `code-added-line` | #12301E | #D5E8DB | Background of an added line. |
| `code-removed-line` | #3A1818 | #F0D6D6 | Background of a removed line. |
| `track` | = `surface-4` | = `surface-4` | Progress bar, Mac slider and activity line tracks. |
| `line-on-1` | = `surface-3` | = `surface-3` | 1-wide divider on surface-1 (two steps up), e.g. table rows in Preview. |
| `line-on-2` | = `surface-4` | = `surface-4` | 1-wide divider on surface-2 (two steps up), e.g. the line between turns in the Steps Panel. |
| `line-marker` | = `text-4` | = `text-4` | The New messages line. |
| `outline-focus` | rgba(237,237,237,0.6) | rgba(23,23,23,0.6) | 2-wide inner outline: the keyboard target, the current Find match, the Settings search hit, the chosen row in a preview. |
| `outline-dash` | rgba(237,237,237,0.22) | rgba(23,23,23,0.22) | 2-wide dashes and the insertion markers in Edit Layout mode, the Spacer chip, "Add row", a dragged tab's ghost. |
| `overlay-dim` | rgba(5,5,5,0.62) | rgba(0,0,0,0.30) | Over a window or Panel behind a dialog. |
| `overlay-picture` | rgba(5,5,5,0.97) | rgba(5,5,5,0.97) | Behind a large picture on a computer, in every theme; its buttons and text have the dark theme's colors. On the phone: `surface-2`. |
| `slider-stop-on-fill` | rgba(10,10,10,0.45) | rgba(255,255,255,0.55) | Stop dots on the filled part of a slider. |

Each harness color is the user's choice. Its tint, hover, pressed and phone track follow from it: tint = the harness color 16% into `surface-2`; hover = white 12% into the harness color; pressed = black 12% into the harness color; phone track = the harness color 26% into `surface-2`.

The user picks one color per harness. In light, Sink uses the same hue made darker, so text in the harness color reads on `surface-2` at 4.5:1 or more. The light defaults in the table are made this way.

## Type

- Text: Inter, system-ui, sans-serif. Code, output and paths: "JetBrains Mono", ui-monospace, monospace.
- Text sizes: 11, 12, 13, 14, 15, 16, 19.
- Harness badge letters (9, 10, 11) belong to the badge, not to the text sizes. Sink draws each harness badge as a colored square with the harness's short name.
- Lines are 1.5 times the size unless a style says otherwise.

| Style | Size / weight | Font | Used for |
|---|---|---|---|
| `title` | 19 / 800 · line 30px | text | Panel titles, phone page titles. |
| `dialog-title` | 16 / 700 | text | Dialog titles. |
| `card-title` | 15 / 700 | text | Card titles: approvals, agent activity, harness cards. |
| `project` | 15 / 600 | text | Project names. |
| `phone-body` | 15 / 400 · line 1.55 | text | Phone page body text. |
| `body` | 14 / 400 · line 1.5 | text | Chat text, Settings labels, dialog text. |
| `button` | 14 / 600 | text | Buttons M and L, empty state titles, View entries. |
| `effort` | 14 / 700 | text | The effort word on the Mac (16 / 700 on the phone). |
| `row` | 13 / 400 | text | Rows, second lines, notes. |
| `label` | 13 / 600 | text | Captions, field labels, S buttons, tooltips. |
| `picker-second` | 13 / 500 | text | The effort in the model pill. |
| `group` | 13 / 700 | text | Group labels, section names, counts. |
| `meta` | 12 / 400 | text | Details, times in cards, folders. |
| `list-title` | 12 / 600 | text | Docked list titles, step pills, tags. |
| `letter-row` | 12 / 800 | text | A project's first letter in a 24 row avatar. |
| `micro` | 11 / 700 | text | Badges, chips, tab numbers, status pills. |
| `time` | 11 / 400 | text | Row times. |
| `tag` | 11 / 500 | text | Tag pills. |
| `letter` | 11 / 800 | text | A project's first letter in the 20 letter sign. |
| `mono` | 12 / 400 | mono | Code, output, paths. |
| `mono-strong` | 12 / 600 | mono | Code Editor conflict markers. |
| `code-display` | 24 / 600 · spacing 0.2em | mono | Pairing code on the Mac (an exception). |
| `code-phone` | 19 / 600 | mono | Code boxes on the phone pairing page. |
| `badge-xs` | 9 / 800 | text | Letters in 19 and 20 harness badges. Part of the badge, not a text size. |
| `badge-m` | 10 / 800 | text | Letters in 21 and 23 harness badges. Part of the badge, not a text size. |
| `badge-xl` | 11 / 800 | text | Letters in a 26 harness badge. Part of the badge, not a text size. |

## Spacing

| Token | Value | Used for |
|---|---|---|
| `space-2` | 2px | Hairline gaps, rows in a tree 2 apart. |
| `space-4` | 4px | List rows 4 apart, small inner gaps. |
| `space-6` | 6px | Tight groups; the main gap between Sidebar, bars and Tiles; window padding; popup frame padding. |
| `space-8` | 8px | Icon to text. |
| `space-10` | 10px | Panel padding. |
| `space-12` | 12px | Card padding; buttons 12 apart. |
| `space-16` | 16px | Indent per tree level; larger groups. |
| `space-20` | 20px | Dialog padding. |
| `space-28` | 28px | Transcript side padding. |
| `space-phone-bottom` | 21px | Space from the phone screen's bottom edge on every phone screen. |
| `space-attachment-end` | 14px | Attachment card right padding. |
| `space-dialog-rows` | 26px | Rows in a dialog sit 26 to the left, so their icon starts where the title starts. |
| `space-nudge` | 3px | Icon nudged down to align with text; count badge side padding. |
| `space-markdown-indent` | 18px | Markdown list indent in Preview. |
| `space-markdown-page` | 24px | Markdown page side padding in Preview. |

## Corners

| Token | Value | Used for |
|---|---|---|
| `radius-6` | 6px | Tags, letters, badges. |
| `radius-10` | 10px | Tree rows, tooltip, keycap, small blocks. |
| `radius-12` | 12px | List rows, code blocks, attachments, Files changed, window corner. |
| `radius-16` | 16px | Cards, B buttons, popup items. |
| `radius-20` | 20px | Panels, dialogs, list cards. |
| `radius-26` | 26px | Popups, composer box. |
| `radius-pill` | 999px | Pills, round buttons, bars and markers with round ends. |
| `radius-frame` | 34px | Composer frame (26 + 8 padding). |
| `radius-panel-frame` | 26px | Frame round Panels: the Settings window, a Floating, a Panel shown as an icon (20 + 6 padding). |
| `radius-queued` | 18px | Queued message. |
| `radius-match` | 4px | Find matches. |
| `radius-phone` | 62px | Phone screen corners. |
| `radius-arrow` | 2px | Tooltip arrow. |

## Heights

| Token | Value | Used for |
|---|---|---|
| `height-badge-xs` | 19px | Harness badge xs (s 20, m 21, l 23, xl 26). |
| `height-tag` | 20px | Tag pill, subagent tag, letter sign. |
| `height-status` | 22px | Status pill. |
| `height-inline-field` | 23px | Rename field inside a tree row. |
| `height-line` | 24px | Thinking and work lines, step pill, keycap, file chips. |
| `height-icon-button-s` | 26px | Icon button S (rows). |
| `height-button-s` | 28px | Button S. |
| `height-step-row` | 28px | Step rows, Files changed rows, dialog change rows. |
| `height-tree-row` | 29px | Tree rows, 2 apart. |
| `height-control` | 30px | Pickers, stepper, Panel header row, icon button M, view and file tabs. |
| `height-field` | 32px | One-line field, icon button RC. |
| `height-button-m` | 34px | Button M, model dropdown, slider S. |
| `height-button-l` | 37px | Button L, icon button L and R, list rows (4 apart). |
| `height-option-row` | 38px | Module option rows, server editor rows. |
| `height-button-t` | 40px | Button T, icon button RL, popup item, slider M. |
| `height-twoline` | 42px | Two-line rows. |
| `height-button-b` | 44px | Button B, slider L, one-line Settings row (50 with a second line), phone rows. |
| `height-bar` | 48px | Top Bar, Bottom Bar. |
| `height-attachment` | 56px | Attachments; popup item with a second line. |
| `height-picture` | 180px | Small pictures in a chat (150 on the phone: `height-picture-phone`). |
| `height-queued` | 58px | Queued message. |
| `height-progress-m` | 6px | Progress bar M (S 4). |

## Strokes

| Token | Value | Used for |
|---|---|---|
| `stroke-1` | 1px | Dividers: line-on-1, line-on-2, line-marker. |
| `stroke-2` | 2px | Outlines, rings, dashes, the Work block line, checkbox and ring borders, Panel-icon badge ring. |
| `stroke-3` | 3px | Slider knob border, activity line, agent bar. |
| `stroke-8` | 8px | Server Stats gauge ring. |

## Icon sizes

| Token | Value | Used for |
|---|---|---|
| `icon-10` | 10px | Small chevrons. |
| `icon-11` | 11px | Chevrons. |
| `icon-12` | 12px | Pin, small marks, Panel-icon spinner. |
| `icon-13` | 13px | Lock sign. |
| `icon-15` | 15px | Rows, links, icon button S. |
| `icon-16` | 16px | Two-line rows, view tabs, checklist, button icons, icon button RC. |
| `icon-17` | 17px | Icon buttons M and R, Sidebar tabs. |
| `icon-18` | 18px | Icon button L, popup items. |
| `icon-19` | 19px | Icon button RL (phone). |
| `icon-20` | 20px | Composer icon button C; Settings cog and Projects + (exceptions). |
| `icon-21` | 21px | Context ring. |
| `icon-28` | 28px | Attachment card icon. |

## Widths

| Token | Value | Used for |
|---|---|---|
| `width-transcript` | 850px | Most the Mac transcript is wide, centered; a narrower Chat fills its width. The Composer is the same width. |
| `width-bubble` | 85% | Most the user's message bubble is wide, of the transcript's width, Mac and phone. |
| `width-attachment` | 220px | Most an attachment card is wide. |
| `width-toggle` | 34px | Toggle (20 tall, knob 16). |
| `width-toggle-phone` | 50px | Toggle on the phone (30 tall, knob 26). |
| `width-checkbox` | 18px | Checkbox, square. |

## Opacity

| Token | Value | Used for |
|---|---|---|
| `opacity-dim` | 0.4 | Dimmed badge, read-only composer row, waiting activity line. |

## Places

- Window: `surface-0`, padding `space-6`. The Sidebar, the bars and the Tiles sit `space-6` apart.
- Panel: `surface-2`, corner `radius-20`, padding `space-10`. Panels sit `space-6` apart.
- In a Sidebar or Right Bar, the Container's own padding is the Panel padding: a Panel there adds none, so every Panel in it starts the same distance from the edge.
- The Sidebar and the Right Bar are Panels from the top row down. The Top Bar and the Bottom Bar sit on `surface-0` with no box, `height-bar` tall.
- Card on a Panel: `surface-3`, corner `radius-16`, padding `space-12`.
- Card in a popup: `surface-4`, corner `radius-16`.
- Plain popup (dropdown, menu, Add Panel): `surface-3`, corner `radius-26`, padding 12 10 10. Its content sits one step up.
- Panel in a popup (a Panel shown as an icon, a Floating): a `surface-3` frame, padding `space-6`, corner `radius-panel-frame`. The Panel inside looks exactly as in a Tile.
- Settings window: a `surface-0` frame round its two Panels, padding `space-6`, corner `radius-panel-frame`.
- Dialog: `surface-3`, corner `radius-20`, padding 20 20 16 20. Its buttons sit on the right, `space-12` apart. A dialog over a window dims the window with `overlay-dim`.
- Transcript: at most `width-transcript` wide, centered. The user's message bubble is at most `width-bubble` of the transcript.
- Phone page: every screen keeps `space-phone-bottom` from its bottom edge. Every screen below Projects has its Back (or Close) button at the same place, the title right beside it on the left, and no line under the title bar.

## Pieces

Every screen is built from these pieces. The design system shows each piece in every drawn state, with its rules and its props.

### SinkIcon

Every icon in Sink: one stroke icon set, drawn from one icon map, in any size and color.

- Icon sizes come from the `icon-*` tokens.
- Icons sit on no background of their own.
- The icon map is the design system's `project/assets/Icons/icons.json`, with its rules in `project/assets/Icons/README.md`.

### SinkSign

A small mark that shows a state: harness badge, project letter, connection dots, session signs, Git letters, counts, warning, lock and pin.

- A sign never opens anything and never moves, apart from the working sign and the working outside Sink sign.
- Harness badges are a colored square with the harness's short name, drawn by Sink: xs 19, s 20, m 21, l 23, xl 26. Their letter sizes (9, 9, 10, 10, 11 / 800) belong to the badge only.
- The project letter: 20, radius-6, surface-5, letter style.
- A dimmed badge uses opacity-dim.
- On a Panel shown as an icon, signs show as small badges at the icon's top-right (an exception: count pill 14 tall, 8 dots, 12 spinner, each on a 2 ring in the place's color).

### SinkKeycap

A keyboard shortcut shown as a keycap, in Settings → Keyboard and in menus.

- 24 tall, at least 36 wide, radius-10, surface-4, label style.
- States: rest, empty, typing (2-wide accent ring), refused (2-wide failed ring).

### SinkButton

A text button: main, secondary, harness, tinted or destructive, in sizes S 28, M 34, L 37, T 40 and B 44.

- Buttons sit 12 apart.
- Main: accent with on-accent text; hover accent-hover; pressed accent-pressed.
- Secondary: surface-4 on a Panel, surface-5 in a popup; hover in a popup secondary-hover-popup.
- Harness: the harness color with on-harness text, 700.
- Tinted (on a harness tint): on-tint-fill, hover on-tint-hover-button, pressed on-tint-pressed.
- Destructive: destructive with on-destructive text. Deny is destructive in every approval card.
- L is used on the composer's docked approval; T and B on the phone (touch sizes, an exception).
- A grayed button says why, in a short line next to it or on hover.
- No button label ends with an ellipsis (…).

### SinkIconButton

A button that is only an icon: S 26 in rows, M 30 in Panel headers and toolbars, L 37 in the Top Bar and the Sidebar foot, R 37, RC 32 and RL 40 round, C in the composer. RC is Send on the computer, RL Send on the phone.

- No background at rest. A background shows only on hover, while its popup is open, or to show state (selected, shown).
- Icons text-2 at rest; quiet text-3 (hide buttons, reply footer); danger `failed`, text-4 when disabled (Close harness on a running harness program).
- Every icon button has a label for its tooltip.

### SinkPill

A pill: status, tag, picker or dropdown.

- Status 22 tall, surface-4, micro style.
- Tag 20 tall, surface-3, tag style.
- Picker 30 tall with a fixed width set by its longest choice: name left, chevron right, a long name cut with ….
- A picker can show harness badges (s 20, 4 apart) in place of its label, such as the harnesses that use a local model server.
- Dropdown 34 tall on a harness tint (on-tint-fill, open on-tint-open); 44 tall on the phone. Its chevron points right while closed and up while its list is open.

### SinkToggle

An On/Off switch.

- 34 × 20, knob 16 (knob color), 2 from the edge. On the phone 50 × 30, knob 26 (a touch size, an exception).
- On: connected. Off: surface-5.
- A grayed toggle says why in amber or red text right after the item's name, never in a tooltip.

### SinkCheckbox

A checkbox for choices that aren't On/Off switches, such as Auto show/hide in Settings → Layout.

- 18 square, radius-6.
- Off: 2-wide text-4 border. On: accent with an on-accent check. Disabled: surface-5.

### SinkSlider

A slider with one stop per choice, used for effort.

- S 34, M 40, L 44 (the phone).
- Track: track on a Panel, on-tint-fill on a tint, harness-*-track-phone on the phone.
- Knob: knob color with a 3-wide harness border, 3 from the track.
- Shows one stop per effort level the harness offers for the model.

### SinkStepper

A − value + control for whole-number settings such as text sizes.

- 30 tall pill on surface-4, padding 2, icon buttons S, value in label style. On the phone 44 tall, no padding, buttons B, value at the page's text size.

### SinkTextField

A text field: one-line pill, inline rename, or multi-line area.

- One-line: 32 pill on surface-3 (surface-4 in a popup), padding 0 12, clear button 3 from the edge. 44 tall on the phone.
- Inline: 23 tall, radius-6, inside a tree row.
- Area: at least 64 tall, radius-12, padding 10 12.
- An error shows a 2-wide failed ring and a red line under the field.

### SinkTabs

Tabs: the Sidebar tab strip, the View entries, the segmented choice, the Code Editor's file strip, and the Terminal and Run strips.

- Icons only in tabs.
- Sidebar: 50 × 24 tabs on a surface-1 track, padding 3, 2 apart (owner, 2026-12-27: less tall, for more room). The same strip is used wherever Panels share a place. In the Files Panel's toolbar such tabs stay 28 tall, padding 4, beside the other buttons.
- In a Sidebar or Right Bar the tab track has 4 above it; in a Tile or Floating 8.
- View: 30 tall entries on a surface-2 track, padding 4, 4 apart; a shown Tile is icon + name, a hidden Tile icon only. In the View Panel the track's padding is 2, so it is 34 tall and stays clear of the window's edge (owner, 2026-12-29).
- Segmented (view, surface panel): track surface-1, padding 2, segments 26, label style.
- File strip and the Terminal and Run strips: 30 tall; the unsaved dot and close buttons sit in the entry.

### SinkRow

A row in a list or a tree: tree rows, list rows (project, session, harness) and two-line rows.

- Tree rows 29 tall, 2 apart, radius-10, 16 indent per level.
- List rows 37 tall, 4 apart, radius-12. Harness rows start at 20; sessions under a harness at 40.
- Two-line rows at least 42 tall.
- Selected: surface-4. Dimmed: text-4.
- The + on project and harness rows shows on hover and is always the rightmost element.
- Phone rows are 44 tall (an exception).

### SinkPopupItem

A row in a popup, menu or list: icon or sign, name, optional second line, check on the chosen row.

- 40 tall (56 with a second line), radius-16, padding 0 12.
- Chosen: surface-4 (on-tint-fill on a tint) and text-1 600, with the check on the right in the harness color in a session's popups, accent elsewhere.
- Hover: surface-4 (on-tint-hover-row on a tint).
- In a popup that's surface-4 (surface card), chosen and hover are surface-5.
- Never a separate check column on the left.

### SinkPopup

A plain popup: a dropdown or a list that picks one item.

- surface-3, radius-26, padding 12 10 10, rows 2 apart.
- Content sits one step up from the popup (cards in it are surface-4, radius-16).
- A popup that opens over a card is surface-4 (place card), and its items use SinkPopupItem's card surface.
- A Panel in a popup uses a different frame: surface-3, padding 6, radius-26, the Panel inside unchanged.

### SinkMenu

A menu of commands, such as the right-click menu or a Panel's options.

- Built from SinkPopupItem rows on a SinkPopup.
- On options show as chosen.

### SinkChecklist

A live checklist: the agent's plan or to-do list, in the Plan Panel and in replies.

- Rows padding 6 8, radius-10, 2 apart.
- Done: check on surface-4, text-3 struck through. Doing: spinner in the harness color, row on surface-3, 600. To do: a 16 ring, 2-wide text-4.

### SinkTooltip

Hover text that explains an element in one line.

- surface-5, radius-10, padding 6 10, label style, with an 8 arrow toward the element.

### SinkProgress

A thin bar for a share or a limit.

- M 6, S 4, radius-pill.
- Fill text-3. Usage bars: warning from 80%, failed at 100%. Server Stats bars: warning past their marker, failed at their maximum.
- Track: track, or on-tint-fill on a tint.
- No known share (compacting the context): a 30% fill slides along the track; with Reduce motion it stands still, full width at half opacity.

### SinkEmptyState

What a Panel shows when it has nothing to show.

- The Panel keeps its header; the empty state fills the rest, centered.
- Title 14 / 600 text-2, one line row style text-3, both centered with balanced lines.
- An S secondary button only where one action fills the Panel.

### SinkPanelHeader

The title row every Panel starts with: title, optional count, context, picker chevron and icon buttons.

- Padding 2 2 4 8 inside the Panel's 10, so the title starts 18 from the Panel's edge.
- Title in title style; context on the right in row style text-3.
- Icon buttons M, 2 apart; an optional S secondary action after them.

### SinkDialog

A dialog: asks the user to confirm, save or read a warning.

- surface-3, radius-20, padding 20 20 16 20, items 12 apart; title in dialog-title style.
- Buttons M, 12 apart, on the right: Cancel secondary, OK main, or destructive when it destroys.
- In New project on the phone page, Create project is on the left and Cancel is on the right.
- A warning is the amber triangle on a box one step up (surface-4, radius-12, padding 10 12).
- A dialog over a window dims the window with overlay-dim.
- Rows in a dialog sit 26 to the left so their icon starts where the title starts.

### SinkComposer

The composer: where the user writes to the active session, with everything that docks above it.

- Box: surface-3, radius-26, padding 12 10 10 20. It never moves or changes size when something docks.
- The harness-tint frame shows only while something docks: padding 8, radius-frame; it grows 8 outward on the sides and bottom on the Mac.
- Docked parts (one at a time): approval, queued messages, approval mode, model and effort, model list, context, @ files, / commands.
- Send, Stop and Queue in the harness color.
- Ask/Auto: two B buttons 12 apart, splitting the width.
- Queued messages: 58 tall, radius-queued, 8 apart.
- Attachments sit inside the box, 56 tall, 8 apart, at most 220 wide.
- The phone (place phone): box 8 from the screen's sides and 21 from its bottom.

### SinkApprovalCard

An approval: what the agent wants to do, with the answers.

- On the harness tint, radius-16, padding 12.
- Command and diff blocks on on-tint-code, radius-12, mono.
- The agent's own description, when the harness sends one, starts with a muted "Agent:".
- Three buttons centered, two on the right, 12 apart; on the Mac composer's docked approval the buttons sit on the right at size L.
- The card the keyboard shortcuts answer has the outline-focus inner outline.

### SinkWorkLine

The top line of a Work block: what the agent is doing now, or a summary when that stretch of Work is done.

- 24 tall, label style text-2.
- While working: spinner, the current action shimmering, time, chevron. While the chat waits for the owner's answer: "Waiting for your answer", with no spinner and no shimmer.
- Done: summary by kind, time, failed count in failed, chevron.
- Chevrons follow the text, not the right edge.

### SinkThinking

A piece of the agent's thinking inside the Work block.

- No background; all text-3 (label 600, text row style).
- Live: spinner, "Thinking" shimmering, chevron. Done: "Thought for 4s", chevron.
- The thought being written ends in a cursor in the harness color.
- While the Steps Panel is in the layout and its place is shown, one step-count pill replaces each run of steps, at the end of the thinking line when thinking comes right before the steps.

### SinkSteps

The steps of a turn: one row per tool call.

- Rows 28 tall, text-1; the path is a file link that takes the link color on hover.
- A row opens to its details on surface-1, radius-12.
- Subagent names show as a 20 tall tag on surface-3.

### SinkFilesChanged

The list of files a turn changed, at the bottom of a reply.

- surface-3, radius-12, padding 8 12.
- Header "Files changed · N files" with the total counts and Undo turn (S secondary).
- Rows 28 tall: folder muted, name bright, counts right after the name in git-added and git-removed.
- First 3 files, then "Show N more files".

### SinkActivityCard

One working session in the Agent Activity Panel.

- surface-3, radius-16, padding 12.
- Badge, project · model · provider on one line, cut short at the end (the project takes half of it at most), turn time in mono; session name in card-title style.
- The current action: the verb text-2 (warning while waiting), the object in mono.
- File chips 24 tall on surface-4, radius-6, in one row: the newest first, as many as fit whole, then "+N more" in 12, text-3. Only the newest is ever cut short.
- A 3-tall line in the harness color that moves while working and sits full at opacity-dim while waiting.

## Screens

How each screen is put together from the pieces above. Each part names its boards on the canvas "Sink — Design" and the doc that holds its behavior.

### Window and Containers

Boards: `Chat-Dark`, `Tiles-Dark`, `Breadcrumb-Dark`, `IconPopups-Dark`, `Floatings-Dark`, `PanelIcons-Dark`. Behavior: `LAYOUT.md`.

- The Top Bar and the Bottom Bar are `height-bar` tall on `surface-0`, with no box.
- The Sidebar and the Right Bar are full-height Panels. The Right Bar can be narrow.
- Icon buttons in the Top Bar and the Sidebar foot are size L.
- The top row is 44 tall across the window. The show/hide buttons in it are size M, 4 apart, 16 from the window's left (or right after the window's own buttons) and 7 from its top, in line with the Top Bar. They stay there whatever is hidden (owner, 2026-12-28). Each shows the window with a line on the side where its Container is (owner, 2026-12-31). In a browser tab with the Top Bar Off they are 15 from the top.
- The breadcrumb in the Top Bar has two parts: the project (SinkSign `letter`, or the project's own icon when it has one) and the session (harness badge xs and the session's name).
- Each breadcrumb part is a 30 tall pill, padding 0 10, with `surface-4` behind it on hover and while its dropdown is open.
- A breadcrumb part's dropdown is a plain popup 6 below the part.
- The breadcrumb's project dropdown lists the projects: letter or own icon, name, and a check on the active project.
- The breadcrumb's session dropdown lists the active project's sessions: harness badge, name, time, and a check on the active session.
- A session working in a worktree shows the worktree's name as a SinkPill tag after the session's name in the breadcrumb.
- The breadcrumb is as wide as its names, up to half of the Top Bar. Too narrow for its parts, it cuts the session's name first.
- With no project open, the breadcrumb shows "No project open" in `text-3`.
- The popup of a Panel shown as an icon uses the Panel-in-a-popup frame, with no arrow toward the icon.
- The icon of a Panel shown as an icon keeps its open background while its popup is open.
- The popup of a Panel shown as an icon opens over the main area, on the side facing the middle of the window, its near edge on the main area's edge: under the Top Bar (44 from the window's top), right of the Sidebar, left of the Right Bar, above the Bottom Bar.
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
- A Floating's Close (x) sits on the frame's top-left corner in a `surface-4` pill: icon button S, always shown. It hides the Floating.
- A Tile's Close (x) is a quiet icon button M, 10 from the top and the right edge. The Panel's top row leaves 34 free for it (owner, 2026-12-27).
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
- With Group by harness On, a harness row shows a 6 harness dot before the harness badge, and each session row shows one before its name.
- A pinned session shows the pin before its name.
- A session working in a worktree shows the worktree's name as a branch tag on its row. Without a branch there is no tag: it never says HEAD (owner, 2026-12-27).
- A project's arrow, letter and name start a little left of its chats' dot, badge and name (owner, 2026-12-27): the name at 52, a chat's at 56.
- The "helper chats" row and the helper chats under it start on one line, 8 to the right of the chat they belong to, so their names keep their room (owner, 2026-12-27).
- The + on a project or harness row sits 10 from the row's signs.

### Chat

Boards: `Chat-Dark`, `ChatSteps-Dark`, `ChatStates-Dark`. Behavior: `CHAT.md`.

- The transcript has `space-28` on each side and is at most `width-transcript` wide, centered.
- The user's message bubble is `surface-4`, radius-20, padding 12 20, and at most `width-bubble` of the transcript.
- A steered message is the same bubble and keeps 20 from the text above and below it, as a user's message does (owner, 2026-12-06).
- A reply's footer shows its actions first, then the time; the actions are quiet icon buttons.
- A reply is a column of messages and Work blocks in the order they happened, 10 apart. Messages are in body style and have no box (owner, 2026-12-23).
- SinkWorkLine sits at the top of the Work block, outside the Work block's line.
- The items under SinkWorkLine have a 2-wide line in the harness color on their left, 8 apart, and no boxes. The line runs down the middle of the spinner above it, and the items start where the Work line's text starts (owner, 2026-12-05). A subagent's work sits under its step row on its own `surface-3` card, radius-12, padding 8 12, 6 between items (owner, 2026-12-07).
- While a turn works, SinkWorkLine with what the agent does now is the last line of the reply, under the text being written.
- Files changed and the reply's footer come after the answer.
- Steps and messages are `text-1`.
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
- Find in the Chat sits at the Chat's top: the field, the count ("2 of 4"), previous, next and close. The button that opens it is a quiet icon button M, as big as the Tile's x and in line with it, 4 beside it (owner, 2026-12-29).
- A Find match sits on `surface-4`, radius-match. The current match has the `outline-focus` inner outline.
- A subagent's name is a 20 tall tag on `surface-3`, radius-6, list-title style, `text-2`, after the step's icon. The subagent's text has the same tag before it.
- On a subagent's own card the rows have no name tag: the step row above names the subagent. The card starts with "Prompt ›" and ends with "Report ›", in list-title style, `text-3`; each opens its text in an inset box.
- On a subagent's card a finished thought is one line of its own words in `text-3`, after the sparkle icon in `text-4`, cut with an ellipsis; one click shows the whole thought. Back-to-back thoughts show as one (owner, 2026-12-07).
- A folded subagent's step row shows the number of its steps and how long it worked ("Subagent Read two UI files · general-purpose · 3 steps · 2m"). While it works, a line under the row says what it does, with the shimmer.
- A handed-off session starts with "Handed off from" in row style, `text-3`, then the original session as a link in that session's harness color with the chat icon.
- The original session ends with "Handed off to" in row style, `text-3`, then the new session as a link in that session's harness color with the chat icon.
- A sent message has quiet Reply and Copy buttons (M) under its bubble, at the right end, always in view, like those under a reply. They stand 6 under the bubble, also under a steered message (owner, 2026-12-31).
- **Reply** for marked words is a secondary button with the reply icon, 8 above the words on the desktop. On the phone it is 44 tall at the right edge of the transcript, 12 above the message box, or 8 under the title bar when the words are low on the screen: iOS draws its own menu beside the words, over the page.
- A code block's header shows the language in mono, `text-3`, then the Wrap button and Copy code, both quiet icon buttons. The Wrap button shows chosen while **Wrap code** is On.
- A Mermaid block is `surface-1`, radius-12, with a 40 tall header: "mermaid" in mono, `text-3`; a segmented Diagram / Code choice; and Copy code.
- A Mermaid diagram draws its nodes on `surface-3`, radius-10, with 12 `text-1` text, and its lines 2-wide in `text-4`. The Code view uses the code colors.

### Composer

Boards: `Components-Assembled-Dark` (Composer), `Popups-Dark`, `PhonePage-Dark`. Behavior: `CHAT.md`.

- The composer's bottom row starts 10 from the box's left edge, matching Send on the right.
- On the computer, Send (also Stop and Queue) is 32 and sits 10 from the box's right and bottom edges, so with Rounded corners it follows the box's corner exactly: 16 + 10 = 26 (owner, 2026-12-28). On the phone it stays 40.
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
- On the phone, the model list fills the docked part on its own: a title row (icon button M with chevL, "Back to model and effort", or "Back to message box" for a model without effort levels; "Model" in label style, `text-3`), 8 above the list card.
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
- In a sent message, a long paste is text in the bubble, in the bubble's own style, 8 under the typed words. **Show more** and **Show less** are words under it in 13, semibold, `text-2`, without a box; its length follows in `text-3` (owner, 2026-12-25).
- Hovering an attachment shows a 20 x circle on `surface-0` at its top right.
- A refused attachment shows its reason under the attachments in label style, `failed`.
- A queued message shows two lines at most. A one-line queued message is centered.
- A queued message on the Mac has X (icon button M, quiet) before Steer, and no swipe.
- Clicking a queued message on the Mac edits it.
- On the phone, the composer box is radius-26, and the home indicator sits midway between the box and the screen's bottom edge.
- On the phone, the model pill is 36 tall and the round button is RL.
- On the phone, the model pill shortens the effort: Medium becomes Med; every other effort is cut to 5 letters.
- On the phone, the tint frame surrounds the message box and its docked part as one surface. It reaches the screen's sides and bottom: padding 8, 21 at the bottom, and `radius-phone` at the bottom corners. Above the keyboard, the frame has 8 bottom padding and square bottom corners, so the tint fills the page down to the keyboard; in the Home Screen app the window behind the keyboard takes the tint too (owner, 2026-12-28).
- While a phone popup is open, the tint frame's top corners use `radius-26`, the same token as the message box. A waiting approval or the queue uses `radius-frame` at the top corners.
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
- The scroll bars of the section list and of the content stand 4 from their Panel's edge, not against the rows (owner, 2026-12-29).
- Search results in the section list are 29 tall tree rows, with the chosen result selected.
- With its 13 sections, the section list is 627 tall, and every Settings window is at least 639 tall.
- Settings → Providers' section icon is `layers`.
- The content Panel starts with SinkPanelHeader and Restore defaults as its action, apart from Providers and Storage. Harnesses adds Refresh (retry icon), whose tooltip reads "Refresh and check for updates". Providers has Refresh (retry icon, see PROVIDERS.md "Status") and Add provider, a + icon button M. Storage shows the total size as the header's context.
- A setting's row sits on the Panel: 44 tall with one line, 50 tall with a second line in row style, `text-3`; padding 0 8; the label in body style with line height 20; rows 2 apart.
- A group label is 32 tall, in group style, `text-3`, at the bottom of its 32, with an S secondary button on the right where the group has an action (Add port).
- Settings controls are SinkToggle, SinkCheckbox, SinkPill picker (30 tall, fixed width), SinkStepper, the segmented SinkTabs, S secondary buttons and the harness color swatch.
- A grayed control's reason, a warning and a refusal are label style in `warning` or `failed`, on the same line right after the item's name, never in a tooltip and never between controls.
- The controls on the right of a setting's row never move when a reason, a warning or a refusal shows.
- Harness, Module and server cards are `surface-3`, radius-16, padding 12.
- In Settings → Providers and Settings → Modules, the first card sits 10 below the Panel header.
- Settings → Harnesses starts with Default harness and Harness idle time as one-line 44 tall rows.
- Under them, the group "Harnesses" holds one card per installed harness, 10 apart.
- A harness card's top row shows the harness badge xl, the name in card-title style, the connection dot and the status in row style, `text-3` ("Connected", "Not logged in", "· Update available", "· 2 running"), and the warning count in label style, `warning` ("· 2 warnings").
- On the right of a harness card's top row sit the harness color swatch, 20 round, then the chevron, a quiet SinkIconButton S. The swatch opens the macOS color panel. The rest of the row opens and closes the card.
- A harness card's top row shows no version and no status pill.
- The user's own copy of a harness, while Sink's copy is also found, shows an External SinkPill tag after the harness's name.
- While a harness card is open, Uninstall (S destructive) sits left of the swatch, only on the card of a harness that Sink installed.
- An open harness card's details are indented 20, in this order: the actions row, the details line, the not-connected reason, the warnings, then the running harness programs.
- The actions row holds Update to the new version, such as "Update to 0.32.0", or Log in, as S secondary buttons, 6 below the top row and 8 above the details line. A card with nothing to do has no actions row.
- The details line shows the version in mono, then "· Installed by Sink" or "· Installed outside Sink", then "· Tested up to 1.11.0" when the version is newer than the tested one.
- A harness card shows the harness's whole reason why the harness isn't connected, wrapped onto as many lines as the reason needs, never cut.
- A harness card's warnings are lines in label style, `warning`: "Pi may ask twice: …", "Update: …" for a grayed Update, and "Uninstall: …" for a grayed Uninstall.
- A grayed button in Settings, such as Update on a harness card, says why the same way as other grayed controls, never on hover.
- An open harness card's running harness programs sit under "Running", one 28 tall row each: the project · worktree, the grayed reason in `warning` where there is one, and Close harness on the right, a SinkIconButton S with the x icon in tone danger.
- The group "Available to install" holds one card per harness that Sink can install: the badge, the name and Install, with no chevron and no swatch.
- "Compare capabilities ›" sits under the harness groups, after "Available to install", as a quiet line of text with its chevron right after it, and opens the capability table and its legend inline. The window scrolls to what it opened (owner, 2026-12-30).
- With no harness installed, Default harness shows the picker "None", grayed out, with "No harness installed" in `warning` after its name. Harness idle time is grayed out with no reason of its own. "Available to install" and "Compare capabilities ›" follow right under them.
- A Module's options are 38 tall rows, indented 20.
- A Module's row has one chevron, left of its switch, which opens and closes its options. A closed row shows only its name and description (owner, 28 December 2026).
- The note "Place its Panel with Edit Layout → Add Panel" is 32 tall on `surface-4`, radius-10.
- Settings → Layout's Containers table has the columns Container, Auto show/hide (SinkCheckbox), Show/hide and On (toggles), with 40 tall rows.
- In the Containers table, the Auto show/hide cell is empty while Show/hide is Off.
- In the Containers table, a Container that's Off shows only its On toggle.
- The capability table has a 28 tall header and 32 tall rows, with a legend. Its marks are a check in `connected`, a minus in `text-4` and a ? in `text-3`.
- Settings → Providers has no group label above its provider cards.
- A closed server card shows the server's name, address, state and chevron, and no harness badges.
- An open server editor sits in its card: 38 tall rows with a 110 wide label column; the Name, Address and Key fields, 446 wide on the popup surface, with the Key's show button after its field; the Harnesses picker; and Remove server as S destructive.
- The server's Harnesses picker is a SinkPill picker, 180 wide, showing the chosen harnesses as s badges with no names.
- The Harnesses picker's popup lists every harness that has a card, the chosen ones with the check. A harness that can't use the server is grayed out, with its reason as the second line ("Not installed").
- Settings → Models has the group "Model limits" with one 44 tall row per provider: the name in body style, the type and the counts in 13 `text-3`, and an 11 chevron right after the text (right while closed, down while open). Its models open under the row. The last row, Cloud, holds the cloud providers' rows, indented 20.
- A model has one row: its name with the provider under it, then the columns Thinks, Sees images, Context window, Max output and Auto-compact, then Reset. While it thinks, its Levels are a line below. Where the list is narrower than 920, Thinks and Sees images go under the numbers with their names (owner, 28 December 2026).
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
- Settings → Server Stats starts with a toolbar: "Server" (segmented, one tab per server with Server Stats On) and the preview's state in 12 `text-3`, with "Open Providers" (S secondary) when something is wrong. Under it, one line in 13 `text-3` names the servers that are Off, ending in the link "Turn on in Providers" in `code-name`, underlined.
- Settings → Server Stats shows, on the left in a 300 wide column, the Server Stats Panel at full size (288 wide) in the Panel-in-a-popup frame, with every shown Stats row and live numbers.
- The chosen Stats row in the preview has a 2-wide `outline-focus` outline, 6 outside the row.
- The preview's card ends with a dashed "Add row": 32 tall, 2-wide `outline-dash` dashes, radius-10.
- Under the preview's frame, "Hidden" lists each hidden Stats row as a SinkPill status chip with the eyeOff icon.
- Under the preview, the hint reads "Click a row to edit it. Drag a row to move it."
- On the right, in a 302 wide column beside the preview, the chosen Stats row's card: `surface-3`, radius-16, padding 12, blocks 16 apart, titled "Editing" and the row's name.
- Each block in the Stats row's card has a label in label style, `text-2`, with no hint text, then its controls.
- The Stats row's card has these blocks: Name; Value (a 170 wide field with the live value, and a 100 wide format picker on the same row); Style; Maximum; Marker; Extra values; "Show the text as the name" with a toggle; then Hide row (S secondary) and Remove row (S destructive).
- The format picker offers Num., MB, GB, Tok, Tok/s, %, 0–1 as %, Time, Text.
- While no Stats row is chosen, the same column holds the list of numbers: a hint, a search field, then per number a SinkCheckbox, its name in 13 `text-1`, its description in 12 `text-3` and the live value on the right.
- The Style block shows four 56 tall tiles in a 2 × 2 grid, each drawing a small Number, Bar, Gauge or Graph. The chosen tile is `surface-5` with a 2-wide `accent` ring.
- The Maximum block has a segmented Field / Fixed choice on the label's row, on the right, and the field under it.

### Server Stats Panel

Board: `LocalModelMonitor-Dark`. Behavior: `LOCAL-MODELS.md`.

- The Server Stats Panel's header shows the server's name in title style as a picker with a chevron, an "Auto" pill while Auto is chosen, and Open dashboard on the right, a SinkIconButton with the external icon and no words.
- All Stats rows sit in one card: `surface-3`, radius-16, padding 12, rows 20 apart.
- A Stats row is its label line, then its bar 4 below.
- Next to a text value, such as a model's name, the row's name keeps its room (up to 40%) and the text breaks into lines, on the right. Next to numbers, a long name is cut with an ellipsis.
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
- A document's toolbar has the file icon and name (label style), Close document (x icon, S) right behind the name, then at the right end the zoom picker ("100%") and Open in Code Editor (code icon) where offered, and no size picker.
- An HTML file gets the size picker in place of the zoom picker.
- The zoom picker opens a menu with Bigger ⌘+, Smaller ⌘−, Default Size ⌘0.
- Markdown shows in Sink's colors on `surface-1`.
- A PDF shows as white sheets on `surface-1`.
- A CSV shows as a read-only table: 32 tall rows, the header on `surface-3`, tabular figures, `line-on-1` between rows.

### Transfers (web only)

No board; drawn like Running Processes. Behavior: `SINK-WEB.md` "Transfers".

- The header shows "Transfers" with the number of running transfers, and **Clear finished** on the right while any row is finished.
- A row is 48 tall at least, radius-10, `surface-3` on hover: the download or upload icon (16, `text-3`; `failed` for a failed row), then the name in row style, SinkProgress S while running or failed, and the second line in meta style, `text-3` (`failed` for a failed row): "12 MB of 40 MB · 4.2 MB/s · 8s left", "Done · 40 MB", "Canceled" or "Failed: <reason>".
- While the total isn't known yet, the bar shows a 4% sliver and the line says "Listing files…".
- On the right, icon buttons S: Cancel (x) while running; Retry (retry) on a failed or canceled row; Clear (x) on a finished row.
- An upload's name is the file's name, "assets (120 files)" for a folder, or "12 files".
- The empty Panel shows SinkEmptyState: "No transfers", "Downloads and uploads show here while they run."
- The Download as zip dialog is SinkDialog, 400 wide: the title "Download “<folder>” as zip", the line "These folders are left out. Tick any you want in the zip.", then the skipped folders as SinkCheckbox rows in two columns, 6 apart, and Cancel and Download.

### Files (web only)

No board; drawn with the existing primitives, like Finder. Behavior: `SINK-WEB.md` "Files Panel".

- Places list on the left, 176 wide, a hairline (`stroke-1`) on its right: the heading "Places" in meta style, then rows 28 tall, radius-10, icon 15 (`text-3`; `accent` for the open place) and name 13; the open place on `surface-4`.
- Toolbar, 8 in from the edges: icon buttons S for Back and Forward, the path (parts in 13, the open folder in 600 `text-1`, the others `text-3`, a chevron 10 between), a SinkTextField with a search icon, the view switch as sidebar tabs (grid, list, columns icons), then icon buttons S for New Folder, Upload, Download and More.
- Icons: cells 108 wide and 112 tall, radius-10, a 60 thumbnail (images and PDF pages fit inside with radius 4 and a `stroke-1` ring; others the file or folder icon), the name in 12 below, two lines at most. A link that opens elsewhere has a small round badge with the external icon. A selected cell is `surface-4`; a folder under a drag is `accent`.
- List: a sticky header (11, 600; the sort column `text-1` with an arrow), rows 24 tall, radius 6, every other row `surface-2`; Name with a 15 icon, Date Modified, Size (right-aligned) and Kind, in 12, `text-3` but the name. Columns drop off as the Panel narrows: Kind below 620, Date below 420.
- Columns: columns 220 wide with a hairline between, rows 24 tall, a chevron on folders, the open folder's row on `surface-4`; a chosen file adds a 260-wide preview column (200 thumbnail, name in 13 600, kind, size and date in 12 `text-3`).
- A status line 26 tall at the bottom, a hairline above: "12 items · 2 selected · 4.1 MB" in 11 `text-3`; a message in `warning` with Dismiss.
- Quick Look covers the Panel on `overlay-dim`: a `surface-3` card, radius-16, the name and Download and Close buttons on top, the file below.
- Dialogs are SinkDialog: New Folder (a field), and the asks before Delete, Rename and Move, which list full paths.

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
- Running Processes has the column labels Process, Port and RAM, with a line 1 wide in `outline-dash` before Port and RAM, `text-3` under the pointer. By itself Port is as wide as what stands in it, at most 124, and RAM is 56. In a narrow Panel Port gives up room first, and the name keeps at least 88 (owner, 2026-12-31).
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
- File Explorer's right-click menu on a file starts with Open (file icon), Open in Code Editor (code icon) and Open in Preview (eye icon).
- Deleting from File Explorer asks with SinkDialog, with the unsaved warning when the file has unsaved changes.
- A Finder drop target shows a 2-wide `accent` outline and a SinkPill with the file count ("2 files").
- Changed Files rows show their line counts on the right before the actions, the note "new" or "deleted", deleted names struck through, and Reveal in File Explorer (reveal icon) on hover.
- With the Code Editor Off, every Changed Files row is dimmed, with SinkTooltip.

### Plan, Agent Activity and Usage

Boards: `Plan-Dark`, `AgentActivity-Dark`, `Usage-Dark`, `Usage-Popup`. Behavior: `CHAT.md`.

- The Plan Panel shows SinkChecklist and the progress ("3 of 6 done") with SinkProgress S.
- A reply that shows the plan uses SinkChecklist.
- The Agent Activity Panel groups its cards under "Waiting for you" and "Working", in group style, `text-3`, with the count. While nothing waits there are no group names: the count of working agents stands beside the Panel's title (owner, 2026-12-31).
- An Agent Activity card for work outside Sink shows the working outside Sink sign and no line.
- A Usage card is `surface-3`, radius-16, padding 12: for a sign-in, the badge of the harness that holds it, the plan's name (Claude, ChatGPT) and the last report's time, then who is signed in and the harness's name in `text-3`, 12; then each limit with SinkProgress M and its reset time; then, in `text-3`, why the numbers are missing or old, when they are.
- With no card at all, the panel shows the empty state "No subscriptions yet", saying where to sign in or add one.
- A provider's Usage card is the same card without a badge: the provider's name, the last answer's time, each limit, and under them, in `text-3`, why the numbers are missing or old, when they are.
- A limit at 100% shows a `failed` bar and "Limit reached · resets at …" in `failed`.

### Phone page

Boards: `PhonePage-Dark`, `PhoneChat-Dark`. Behavior: `PHONE-REMOTE.md`.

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

- An empty state has its S secondary button only for New project (where no project is open), the missing step in an empty Chat (Open Harness Settings, Open Provider Settings), Add command, Set test command, New shell, Initialize repository and Open in default app.
- An Unavailable Panel keeps its header with the "Unavailable" pill. Under it, centered and 10 apart: the title ("The Code Editor stopped") in button style, `text-2`; the error in mono, `git-removed`, on `surface-1` (padding 8 12, radius-10); and Restart (S secondary, retry icon).
- A Restart that would stop running work asks first, with SinkDialog (300 wide) over the Panel dimmed with `overlay-dim`: "Restart the Terminal?", "Restarting stops this running work:", one row per running command (terminal icon, the command, "Running in shell N"), Cancel, and Restart as destructive.
- The Quit dialog is a plain dialog box with the SinkDialog values, 440 wide, over the window dimmed with `overlay-dim`: "Quit Sink?", one line, then a SinkRow tree row for each running work and each unsaved file.
- The Quit dialog's buttons are M, 12 apart, on the right: with an unsaved file, Cancel (secondary), Discard and Quit (destructive) and Save and Quit (main); without one, Cancel and Quit (main).
