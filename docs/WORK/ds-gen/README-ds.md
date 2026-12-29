# Sink

The design system of Sink, a native macOS app for building software with AI coding agents. Read this first, then `tokens.json`, then a piece's card before building it. Terms (Panel, Tile, Container, section, Floating, popup, dialog) are defined in the product spec's `TERMS.md`.

Sink has two themes: dark, the first, and light. A theme changes only color values: every color in Sink comes from a named role in `tokens.json`, and a theme sets each role in one place. Never write a raw color, size or radius in a screen; use the token.

## Look

- Style "Soft": floating Panels with gaps between them, rounded and flat. No borders, no shadows.
- Panels are compact and can be placed anywhere, so a Panel has minimal framing of its own. No big paddings.
- Sink's own accent is neutral (`accent`): white in dark, ink in light. Each harness has its own color, chosen by the user; defaults `harness-pi`, `harness-codex`, `harness-claude-code`. The user picks one color per harness; light uses the same hue made darker, so text in that color reads on `surface-2` at 4.5:1 or more.
- "Native" means native code, not a copied Mac look.
- Icon buttons have no background; a background shows only on hover, while the icon's popup is open, or to show state (selected tab, shown View entry).
- Whole numbers only: every type size, size, gap, corner and border width. Sizes and gaps come only from the tokens. A value between steps rounds up to the next step; any other value is an exception on the canvas's Exceptions board.
- Almost every place in the window is resizable. Panel, section, Tile, popup and Floating sizes follow the window and are not tokens. Fixed sizes belong to pieces (a button stays 34 tall in any Panel).

## Color

- **Surfaces, a neutral ladder with no blue:** `surface-0` window and bars, `surface-1` inset (code, output), `surface-2` Panels, `surface-3` popup, card, composer, field and hover, `surface-4` selected, chosen and card in a popup, `surface-5` open and secondary button.
- **Things on a place use a higher step** than the place: lighter in dark, darker in light.
- **Text and icons, four levels:** `text-1` text, titles, selected; `text-2` icons at rest, row text; `text-3` muted; `text-4` disabled. The Work block uses two text levels only (`text-1` and `text-3`).
- **Harness tint** (`harness-*-tint`) is the harness color 16% into `surface-2`; approval cards and the composer frame use it. Anything on the tint uses `on-tint-fill`, and `on-tint-open` when open: white at 10% and 16% in dark, black at 6% and 10% in light.
- **Signs:** `warning` amber, `failed` red, `connected` green. A warning is the amber triangle on a box one step up from its place. No brown anywhere.
- **Destructive** (`destructive`) is red with white text; Deny is destructive in every approval card.
- **Code** uses the `code-*` colors; added and removed lines get `code-added-line` and `code-removed-line` behind them.
- **Lines:** a 1-wide divider is two steps up from its background (`line-on-1`, `line-on-2`); the New messages line is `line-marker`.
- **Outlines:** `outline-focus` (2-wide inner outline) marks the keyboard target and the current match; `outline-dash` (2-wide dashes) marks Edit Layout mode. `overlay-dim` dims a window behind a dialog.

## Type

- Inter for all text; JetBrains Mono for code, output, paths and versions.
- Sizes 11, 12, 13, 14, 15, 16, 19. Each style in `tokens.json` pairs a size and weight with its use: `title` 19 / 800 for Panel titles, `dialog-title` 16 / 700, `card-title` 15 / 700, `project` 15 / 600, `body` 14 / 400, `row` 13 / 400, `label` 13 / 600, `group` 13 / 700, `meta` 12 / 400, `mono` 12, `micro` 11 / 700, `time` 11 / 400.
- Harness badge letters (9, 10, 11 / 800) belong to the badge drawing, not to the text sizes. Sink draws each badge itself: a colored square with the harness's short name.
- The Chat, Code Editor, Terminal, Run and Test have their own text size settings; the boards show the defaults.

## Space and shape

- Spacing steps 2, 4, 6, 8, 10, 12, 16, 20, 28 (`space-*`).
- Corners 6, 10, 12, 16, 20, 26 and pill (`radius-*`). An inner corner is the outer corner minus the padding between them (a Panel in a popup frame: 26 − 6 = 20; the composer frame: 26 + 8 = 34).
- **Window:** `surface-0`, padding 6. The Sidebar, the bars and the Tiles sit 6 apart.
- **Panel:** `surface-2`, radius 20, padding 10, Panels 6 apart. The Sidebar and the Right Bar are full-height Panels. The Top Bar and the Bottom Bar sit on `surface-0` with no box, 48 tall.
- **Card on a Panel:** `surface-3`, radius 16, padding 12. **Card in a popup:** `surface-4`, radius 16.
- **Plain popup** (dropdowns, menus, Add Panel): `surface-3`, radius 26, padding 12 10 10; its content one step up.
- **Panel in a popup** (a Panel shown as an icon, a Floating): a `surface-3` frame, padding 6, radius 26; the Panel inside stays exactly as in a Tile.
- **Dialog:** `surface-3`, radius 20, padding 20 20 16 20; buttons on the right, 12 apart.
- **Transcript:** at most 708 wide (`width-transcript`), centered; the user's message bubble at most 85% of it (`width-bubble`).
- **Phone:** every phone screen keeps 21 from its bottom edge (`space-phone-bottom`); phone rows and buttons use touch sizes 40 and 44.

## Pieces

Each card below is one piece from the canvas "Sink — Design", rendered from the piece's own code with the states drawn on the Components boards. A piece's card lists its rules and its props. Panels, cards and popups are plain boxes built from the Space and shape values above, not pieces.

- **Basics:** SinkIcon, SinkSign, SinkKeycap.
- **Controls:** SinkButton, SinkIconButton, SinkPill, SinkToggle, SinkCheckbox, SinkSlider, SinkStepper, SinkTextField, SinkTabs.
- **Lists:** SinkRow, SinkPopupItem, SinkPopup, SinkMenu, SinkChecklist.
- **Feedback:** SinkTooltip, SinkProgress, SinkEmptyState.
- **Panels:** SinkPanelHeader, SinkDialog.
- **Chat:** SinkComposer, SinkApprovalCard, SinkWorkLine, SinkThinking, SinkSteps, SinkFilesChanged, SinkActivityCard.

## Iconography

- One set of stroke icons, drawn by SinkIcon from one icon map: `assets/Icons/icons.json` in this design system, with its rules in `assets/Icons/README.md`.
- Icon sizes come from the `icon-*` tokens; icon buttons set their own (S 15, M 17, L 18).

## Motion

- Only the working sign and the working outside Sink sign move. Every other sign stands still.
- The shimmer on a working line is a `text-1` band sweeping across `text-3` text, in a 2 second loop.
- Sink follows the macOS Reduce motion, Reduce transparency and Increase contrast settings.
- While Reduce motion is on, the working signs, shimmering text and spinners stand still.

## Where things are

- The drawn screens and pieces live on the canvas "Sink — Design". The Components boards (Basics, Small pieces, Assembled pieces, Exceptions) are the source for these tokens.
- Approved exceptions are listed on the Exceptions board.
