// Builds components/<Comp>/README.md and preview.html for every Sink piece.
const fs = require('fs');
const path = require('path');
const r = require('./render.js');
const DIR = '/home/claude/canvas/project';
const OUT = '/home/claude/ds/project/components';

const G = {
  Basics: ['SinkIcon', 'SinkSign', 'SinkKeycap'],
  Controls: ['SinkButton', 'SinkIconButton', 'SinkPill', 'SinkToggle', 'SinkCheckbox', 'SinkSlider', 'SinkStepper', 'SinkTextField', 'SinkTabs'],
  Lists: ['SinkRow', 'SinkPopupItem', 'SinkPopup', 'SinkMenu', 'SinkChecklist'],
  Feedback: ['SinkTooltip', 'SinkProgress', 'SinkEmptyState'],
  Panels: ['SinkPanelHeader', 'SinkDialog'],
  Chat: ['SinkComposer', 'SinkApprovalCard', 'SinkWorkLine', 'SinkThinking', 'SinkSteps', 'SinkFilesChanged', 'SinkActivityCard'],
};
const groupOf = {}; for (const g in G) for (const c of G[g]) groupOf[c] = g;

const S = {
  SinkIcon: ['Every icon in Sink: one stroke icon set, drawn from one icon map, in any size and color.', ['Icon sizes come from the `icon-*` tokens.', 'Icons sit on no background of their own.', 'The icon map is the design system's `project/assets/Icons/icons.json`, with its rules in `project/assets/Icons/README.md`.']],
  SinkSign: ['A small mark that shows a state: harness badge, project letter, connection dots, session signs, Git letters, counts, warning, lock and pin.', ['A sign never opens anything and never moves, apart from the working sign and the working outside Sink sign.', 'Harness badges are a colored square with the harness\'s short name, drawn by Sink: xs 19, s 20, m 21, l 23, xl 26. Their letter sizes (9, 9, 10, 10, 11 / 800) belong to the badge only.', 'The project letter: 20, radius-6, surface-5, letter style.', 'A dimmed badge uses opacity-dim.', 'On a Panel shown as an icon, signs show as small badges at the icon\'s top-right (an exception: count pill 14 tall, 8 dots, 12 spinner, each on a 2 ring in the place\'s color).']],
  SinkKeycap: ['A keyboard shortcut shown as a keycap, in Settings → Keyboard and in menus.', ['24 tall, at least 36 wide, radius-10, surface-4, label style.', 'States: rest, empty, typing (2-wide accent ring), refused (2-wide failed ring).']],
  SinkButton: ['A text button: main, secondary, harness, tinted or destructive, in sizes S 28, M 34, L 37, T 40 and B 44.', ['Buttons sit 12 apart.', 'Main: accent with on-accent text; hover accent-hover; pressed accent-pressed.', 'Secondary: surface-4 on a Panel, surface-5 in a popup; hover in a popup secondary-hover-popup.', 'Harness: the harness color with on-harness text, 700.', 'Tinted (on a harness tint): on-tint-fill, hover on-tint-hover-button, pressed on-tint-pressed.', 'Destructive: destructive with on-destructive text. Deny is destructive in every approval card.', 'L is used on the composer\'s docked approval; T and B on the phone (touch sizes, an exception).', 'A grayed button says why, in a short line next to it or on hover.']],
  SinkIconButton: ['A button that is only an icon: S 26 in rows, M 30 in Panel headers and toolbars, L 37 in the Top Bar and the Sidebar foot, R 37 and RL 40 round, C in the composer.', ['No background at rest. A background shows only on hover, while its popup is open, or to show state (selected, shown).', 'Icons text-2 at rest; quiet text-3 (hide buttons, reply footer).', 'Every icon button has a label for its tooltip.']],
  SinkPill: ['A pill: status, tag, picker or dropdown.', ['Status 22 tall, surface-4, micro style.', 'Tag 20 tall, surface-3, tag style.', 'Picker 30 tall with a fixed width set by its longest choice: name left, chevron right, a long name cut with ….', 'Dropdown 34 tall on a harness tint (on-tint-fill, open on-tint-open); 44 tall on the phone. Its chevron points right while closed and up while its list is open.']],
  SinkToggle: ['An On/Off switch.', ['34 × 20, knob 16 (knob color), 2 from the edge.', 'On: connected. Off: surface-5.', 'A grayed toggle says why in amber or red text right after the item\'s name, never in a tooltip.']],
  SinkCheckbox: ['A checkbox for choices that aren\'t On/Off switches, such as Auto show/hide in Settings → Layout.', ['18 square, radius-6.', 'Off: 2-wide text-4 border. On: accent with an on-accent check. Disabled: surface-5.']],
  SinkSlider: ['A slider with one stop per choice, used for effort.', ['S 34, M 40, L 44 (the phone).', 'Track: track on a Panel, on-tint-fill on a tint, harness-*-track-phone on the phone.', 'Knob: knob color with a 3-wide harness border, 3 from the track.', 'Shows one stop per effort level the harness offers for the model.']],
  SinkStepper: ['A − value + control for whole-number settings such as text sizes.', ['30 tall pill on surface-4, padding 2, icon buttons S, value in label style.']],
  SinkTextField: ['A text field: one-line pill, inline rename, or multi-line area.', ['One-line: 32 pill on surface-3 (surface-4 in a popup), padding 0 12, clear button 3 from the edge.', 'Inline: 23 tall, radius-6, inside a tree row.', 'Area: at least 64 tall, radius-12, padding 10 12.', 'An error shows a 2-wide failed ring and a red line under the field.']],
  SinkTabs: ['Tabs: the Sidebar tab strip, the View entries, the segmented choice, the Code Editor's file strip, and the Terminal and Run strips.', ['Icons only in tabs.', 'Sidebar: 50 × 28 tabs on a surface-1 track, padding 4, 2 apart.', 'View: 30 tall entries on a surface-2 track, padding 4, 4 apart; a shown Tile is icon + name, a hidden Tile icon only.', 'Segmented (view, surface panel): track surface-1, padding 2, segments 26, label style.', 'File strip and the Terminal and Run strips: 30 tall; the unsaved dot and close buttons sit in the entry.']],
  SinkRow: ['A row in a list or a tree: tree rows, list rows (project, session, harness) and two-line rows.', ['Tree rows 29 tall, 2 apart, radius-10, 16 indent per level.', 'List rows 37 tall, 4 apart, radius-12. Harness rows start at 20; sessions under a harness at 40.', 'Two-line rows at least 42 tall.', 'Selected: surface-4. Dimmed: text-4.', 'The + on project and harness rows shows on hover and is always the rightmost element.', 'Phone rows are 44 tall (an exception).']],
  SinkPopupItem: ['A row in a popup, menu or list: icon or sign, name, optional second line, check on the chosen row.', ['40 tall (56 with a second line), radius-16, padding 0 12.', 'Chosen: surface-4 (on-tint-fill on a tint) and text-1 600, with the check on the right in the harness color in a session\'s popups, accent elsewhere.', 'Hover: surface-4 (on-tint-hover-row on a tint).', 'Never a separate check column on the left.']],
  SinkPopup: ['A plain popup: a dropdown or a list that picks one item.', ['surface-3, radius-26, padding 12 10 10, rows 2 apart.', 'Content sits one step up from the popup (cards in it are surface-4, radius-16).', 'A Panel in a popup uses a different frame: surface-3, padding 6, radius-26, the Panel inside unchanged.']],
  SinkMenu: ['A menu of commands, such as the right-click menu or a Panel\'s options.', ['Built from SinkPopupItem rows on a SinkPopup.', 'On options show as chosen.']],
  SinkChecklist: ['A live checklist: the agent\'s plan or to-do list, in the Plan Panel and in replies.', ['Rows padding 6 8, radius-10, 2 apart.', 'Done: check on surface-4, text-3 struck through. Doing: spinner in the harness color, row on surface-3, 600. To do: a 16 ring, 2-wide text-4.']],
  SinkTooltip: ['Hover text that explains an element in one line.', ['surface-5, radius-10, padding 6 10, label style, with an 8 arrow toward the element.']],
  SinkProgress: ['A thin bar for a share or a limit.', ['M 6, S 4, radius-pill.', 'Fill text-3. Usage bars: warning from 80%, failed at 100%. Server Stats bars: warning past their marker, failed at their maximum.', 'Track: track, or on-tint-fill on a tint.']],
  SinkEmptyState: ['What a Panel shows when it has nothing to show.', ['The Panel keeps its header; the empty state fills the rest, centered.', 'Title 14 / 600 text-2, one line row style text-3, both centered with balanced lines.', 'An S secondary button only where one action fills the Panel.']],
  SinkPanelHeader: ['The title row every Panel starts with: title, optional count, context, picker chevron and icon buttons.', ['Padding 2 2 4 8 inside the Panel\'s 10, so the title starts 18 from the Panel\'s edge.', 'Title in title style; context on the right in row style text-3.', 'Icon buttons M, 2 apart; an optional S secondary action after them.']],
  SinkDialog: ['A dialog: asks the user to confirm, save or read a warning.', ['surface-3, radius-20, padding 20 20 16 20, items 12 apart; title in dialog-title style.', 'Buttons M, 12 apart, on the right: Cancel secondary, OK main, or destructive when it destroys.', 'A warning is the amber triangle on a box one step up (surface-4, radius-12, padding 10 12).', 'A dialog over a window dims the window with overlay-dim.', 'Rows in a dialog sit 26 to the left so their icon starts where the title starts.']],
  SinkComposer: ['The composer: where the user writes to the active session, with everything that docks above it.', ['Box: surface-3, radius-26, padding 12 10 10 20. It never moves or changes size when something docks.', 'The harness-tint frame shows only while something docks: padding 8, radius-frame; it grows 8 outward on the sides and bottom on the Mac.', 'Docked parts (one at a time): approval, queued messages, approval mode, model and effort, model list, context, @ files, / commands.', 'Send, Stop and Queue in the harness color.', 'Ask/Auto: two B buttons 12 apart, splitting the width.', 'Queued messages: 58 tall, radius-queued, 8 apart.', 'Attachments sit inside the box, 56 tall, 8 apart, at most 220 wide.', 'The phone (place phone): box 8 from the screen\'s sides and 21 from its bottom.']],
  SinkApprovalCard: ['An approval: what the agent wants to do, with the answers.', ['On the harness tint, radius-16, padding 12.', 'Command and diff blocks on on-tint-code, radius-12, mono.', 'The agent\'s own description, when the harness sends one, starts with a muted "Agent:".', 'Three buttons centered, two on the right, 12 apart; on the Mac composer\'s docked approval the buttons sit on the right at size L.', 'The card the keyboard shortcuts answer has the outline-focus inner outline.']],
  SinkWorkLine: ['The top line of a reply\'s Work block: what the agent is doing now, or a summary when the turn ends.', ['24 tall, label style text-2.', 'While working: spinner, the current action shimmering, time, chevron.', 'After the turn: summary by kind, time, failed count in failed, chevron.', 'Chevrons follow the text, not the right edge.']],
  SinkThinking: ['A piece of the agent\'s thinking inside the Work block.', ['No background; all text-3 (label 600, text row style).', 'Live: spinner, "Thinking" shimmering, chevron. Done: "Thought for 4s", chevron.', 'The thought being written ends in a cursor in the harness color.', 'While the Steps Panel is in the layout and its place is shown, one step-count pill replaces each run of steps, at the end of the thinking line when thinking comes right before the steps.']],
  SinkSteps: ['The steps of a turn: one row per tool call.', ['Rows 28 tall, text-1; the path is a file link that takes the link color on hover.', 'A row opens to its details on surface-1, radius-12.', 'Subagent names show as a 20 tall tag on surface-3.']],
  SinkFilesChanged: ['The list of files a turn changed, at the bottom of a reply.', ['surface-3, radius-12, padding 8 12.', 'Header "Files changed · N files" with the total counts and Undo turn (S secondary).', 'Rows 28 tall: folder muted, name bright, counts right after the name in git-added and git-removed.', 'First 3 files, then "Show N more files".']],
  SinkActivityCard: ['One working session in the Agent Activity Panel.', ['surface-3, radius-16, padding 12.', 'Badge, project · harness, turn time in mono; session name in card-title style.', 'The current action: the verb text-2 (warning while waiting), the object in mono.', 'File chips 24 tall on surface-4, radius-6.', 'A 3-tall line in the harness color that moves while working and sits full at opacity-dim while waiting.']],
};

const FALLBACK = { SinkActivityCard: 'AgentActivity-Dark.dc.html', SinkChecklist: 'Plan-Dark.dc.html' };
const BOARDS = ['Components-Small-Dark.dc.html', 'Components-Assembled-Dark.dc.html', 'Components-Dark.dc.html'];
const KEYS = ['kind', 'size', 'state', 'surface', 'place', 'dock', 'tone', 'btn', 'checked', 'on', 'disabled', 'open', 'dim', 'track', 'mode', 'readonly'];
const FONT = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500;600&amp;display=swap">';

function tintOf(h) { const x = (h || '#A391FF').replace('#', ''); const a = [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)); const b = [24, 24, 24]; return 'rgb(' + a.map((v, i) => Math.round(b[i] + (v - b[i]) * 0.16)).join(',') + ')'; }
function ground(attrs) {
  if (attrs.surface === 'popup' || attrs.surface === 'card' || attrs.surface === 'composer') return '#222222';
  if (attrs.surface === 'tint' || attrs.tone === 'tint') return tintOf(attrs.harness);
  if (attrs.place === 'docked') return tintOf(attrs.harness);
  return '#181818';
}
function caption(attrs) {
  const parts = KEYS.filter(k => attrs[k] != null && typeof attrs[k] !== 'object' && attrs[k] !== '').map(k => k + ' ' + attrs[k]);
  return parts.join(' · ') || 'default';
}
function width(hint) { const w = (hint || '').split(',')[0].trim(); return /px$/.test(w) ? w : (w === '100%' ? '420px' : ''); }

const HELMET = fs.readdirSync(DIR).filter(f => /^Sink.*\.dc\.html$/.test(f)).map(f => { const h = (/<helmet>([\s\S]*?)<\/helmet>/.exec(fs.readFileSync(path.join(DIR, f), 'utf8')) || [, ''])[1]; return h.replace(/<link[^>]*>/g, '').replace('<style>body{margin:0}</style>', '').trim(); }).filter(Boolean).join('');
let manifestList = [];
for (const comp of Object.values(G).flat()) {
  const name = comp.replace(/^Sink/, '');
  let imps = [];
  for (const b of BOARDS) imps.push(...r.boardImports(b, comp));
  if (!imps.length && FALLBACK[comp]) imps = r.boardImports(FALLBACK[comp], comp);
  if (!imps.length) imps = [{ attrs: {}, hint: '' }];
  const seen = new Set(); const states = [];
  for (const im of imps) { const k = JSON.stringify(im.attrs); if (seen.has(k)) continue; seen.add(k); states.push(im); }
  const cells = [];
  for (const st of states.slice(0, 30)) {
    let html; try { html = r.renderPiece(comp, st.attrs); } catch (e) { html = '<span style="color:#FF6E6E">render error: ' + e.message + '</span>'; }
    const w = width(st.hint);
    cells.push('<figure style="margin:0;display:flex;flex-direction:column;gap:6px;' + (w ? 'width:' + w + ';' : '') + 'max-width:100%"><figcaption style="font:11px/1.3 \'JetBrains Mono\', ui-monospace, monospace;color:#9A9A9A">' + caption(st.attrs).replace(/</g, '&lt;') + '</figcaption><div style="padding:12px;border-radius:12px;background:' + ground(st.attrs) + ';display:flex;align-items:flex-start;min-width:0">' + html + '</div></figure>');
  }
  const big = ['SinkComposer', 'SinkApprovalCard', 'SinkDialog', 'SinkSteps', 'SinkThinking', 'SinkActivityCard', 'SinkFilesChanged', 'SinkChecklist', 'SinkWorkLine', 'SinkPanelHeader', 'SinkEmptyState', 'SinkPopup', 'SinkMenu'].includes(comp);
  const est = big ? Math.min(4000, 200 + states.length * 260) : Math.min(1600, 120 + Math.ceil(states.length / 4) * 90);
  const preview = '<!-- @dsCard group="' + groupOf[comp] + '" height=' + est + ' subtitle="' + states.length + ' states from the Components boards" -->\n<!doctype html><html><head><meta charset="utf-8">' + FONT + '<style>body{margin:0;background:#0A0A0A;color:#EDEDED;font-family:Inter, system-ui, sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}</style>' + HELMET + '</head><body><div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;padding:16px">' + cells.join('') + '</div></body></html>\n';
  const P = r.load(comp).props;
  const rows = Object.keys(P).filter(k => !k.startsWith('$')).map(k => {
    const d = P[k] || {}; const opts = d.options ? d.options.join(', ') : (d.editor || '');
    let def = d.default; if (typeof def === 'object') def = JSON.stringify(def).slice(0, 60) + (JSON.stringify(def).length > 60 ? '…' : '');
    return '| `' + k + '` | ' + String(opts).replace(/\|/g, '\\|') + ' | ' + (def === '' || def == null ? '' : '`' + String(def).replace(/\|/g, '\\|').replace(/`/g, "'") + '`') + ' |';
  });
  const [sum, rules] = S[comp];
  const readme = '# ' + comp + '\n\n' + sum + '\n\n## Rules\n\n' + rules.map(x => '- ' + x).join('\n') + '\n\n## Props\n\nFrom the piece\'s `data-props` on the canvas (`project/' + comp + '.dc.html`). Kebab-case on the boards (`badge-text`), camelCase here.\n\n| Prop | Values | Default |\n|---|---|---|\n' + rows.join('\n') + '\n';
  fs.mkdirSync(path.join(OUT, comp), { recursive: true });
  fs.writeFileSync(path.join(OUT, comp, 'preview.html'), preview);
  fs.writeFileSync(path.join(OUT, comp, 'README.md'), readme);
  manifestList.push(comp + ':' + states.length);
}
console.log(manifestList.join(' '));
