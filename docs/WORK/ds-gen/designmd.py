import json, re
T = json.load(open('/home/claude/ds/project/tokens.json'))
themes = [t['id'] for t in T['color']['themes']]
names = {t['id']: t['name'] for t in T['color']['themes']}

def cval(tok, th):
    v = tok['value']
    v = v.get(th, v.get(themes[0])) if isinstance(v, dict) else v
    return v

def ref(v):
    return '= `' + v[1:-1] + '`' if isinstance(v, str) and v.startswith('{') else v

L = []
L.append('# Sink — Design')
L.append('')
L.append('The visual design of Sink: color roles, type, spacing, corners, sizes and the pieces every screen is built from. Terms are defined in `TERMS.md`. Appearance and themes are described in `APP-BASICS.md`.')
L.append('')
L.append('The design system "Sink — Design System" (claude.ai artifact `1f65aad0-391b-448e-83f8-888629d8330f`) holds the same tokens with a live preview of every piece. The canvas "Sink — Design" (artifact `3ab22ac3-a3bd-4fc2-b2d4-fc222b2cf9de`) holds every drawn screen.')
L.append('')
L.append('> Each feature\'s scope is tagged in `FEATURES.md`.')
L.append('')
L.append('## Rules')
L.append('')
for x in [
 'Every color, size, gap and corner in Sink comes from a token in this doc. A screen never uses a raw value.',
 'A theme sets the value of every color role, and can set the text font, the code font and the corner style. Sizes and gaps are the same in every theme.',
 'The corner style Rounded uses the corner tokens as listed. Soft uses each corner token at half its value, rounded up to a whole number. Square uses 2 for each corner token.',
 'In every corner style, `radius-pill`, `radius-phone` and `radius-arrow` stay as listed, and `radius-frame` stays `radius-26` plus 8.',
 'Panels float on the window with gaps between them, rounded and flat, with no borders and no shadows.',
 'Things on a place use a higher surface step than the place: lighter in dark, darker in light.',
 'Every type size, size, gap, corner and border width is a whole number.',
 'A size or gap between two steps rounds up to the next step. Any other value is an exception listed on the canvas\'s Exceptions board.',
 'An inner corner is the outer corner minus the padding between them.',
 'An icon button has no background, apart from hover, while its popup is open, and to show state, such as a selected tab or a shown View entry.',
 'A warning is the amber triangle on a box one step up from its place.',
 'Panel, section, Tile, popup and Floating sizes follow the window and are not tokens.',
 'Of all signs, only the working sign and the working outside Sink sign move.',
 'While Reduce motion is on, the working signs, shimmering text and spinners stand still.',
 ]:
    L.append('- ' + x)
L.append('')
L.append('## Color roles')
L.append('')
L.append('| Role | ' + ' | '.join(names[t] for t in themes) + ' | Used for |')
L.append('|---|' + '---|' * len(themes) + '---|')
for t in T['color']['tokens']:
    L.append('| `' + t['name'] + '` | ' + ' | '.join(ref(cval(t, th)) for th in themes) + ' | ' + t['usage'] + ' |')
L.append('')
L.append('Each harness color is the user\'s choice. Its tint, hover, pressed and phone track follow from it: tint = the harness color 16% into `surface-2`; hover = white 12% into the harness color; pressed = black 12% into the harness color; phone track = the harness color 26% into `surface-2`.')
L.append('')
L.append("The user picks one color per harness. In light, Sink uses the same hue made darker, so text in the harness color reads on `surface-2` at 4.5:1 or more. The light defaults in the table are made this way.")
L.append('')
L.append('## Type')
L.append('')
L.append('- Text: ' + T['type']['families']['sans'] + '. Code, output and paths: ' + T['type']['families']['mono'] + '.')
L.append('- Text sizes: 11, 12, 13, 14, 15, 16, 19.')
L.append('- Harness badge letters (9, 10, 11) belong to the badge, not to the text sizes. Sink draws each harness badge as a colored square with the harness\'s short name.')
L.append('- Lines are 1.5 times the size unless a style says otherwise.')
L.append('')
L.append('| Style | Size / weight | Font | Used for |')
L.append('|---|---|---|---|')
for g in T['type']['groups']:
    for s in g['styles']:
        fam = s.get('family', g['family'])
        extra = (' · line ' + str(s['lineHeight'])) if 'lineHeight' in s else ''
        extra += (' · spacing ' + s['letterSpacing']) if 'letterSpacing' in s else ''
        L.append('| `' + s['name'] + '` | ' + s['fontSize'].replace('px', '') + ' / ' + str(s['fontWeight']) + extra + ' | ' + ('mono' if fam == 'mono' else 'text') + ' | ' + s['usage'] + ' |')
L.append('')
for fam, title in [('spacing', 'Spacing'), ('radius', 'Corners'), ('height', 'Heights'), ('stroke', 'Strokes'), ('icon', 'Icon sizes'), ('width', 'Widths'), ('opacity', 'Opacity')]:
    L.append('## ' + title)
    L.append('')
    L.append('| Token | Value | Used for |')
    L.append('|---|---|---|')
    for t in T[fam]['tokens']:
        L.append('| `' + t['name'] + '` | ' + t['value'] + ' | ' + t['usage'] + ' |')
    L.append('')
L.append('## Places')
L.append('')
for x in [
 'Window: `surface-0`, padding `space-6`. The Sidebar, the bars and the Tiles sit `space-6` apart.',
 'Panel: `surface-2`, corner `radius-20`, padding `space-10`. Panels sit `space-6` apart.',
 'The Sidebar and the Right Bar are full-height Panels. The Top Bar and the Bottom Bar sit on `surface-0` with no box, `height-bar` tall.',
 'Card on a Panel: `surface-3`, corner `radius-16`, padding `space-12`.',
 'Card in a popup: `surface-4`, corner `radius-16`.',
 'Plain popup (dropdown, menu, Add Panel): `surface-3`, corner `radius-26`, padding 12 10 10. Its content sits one step up.',
 'Panel in a popup (a Panel shown as an icon, a Floating): a `surface-3` frame, padding `space-6`, corner `radius-26`. The Panel inside looks exactly as in a Tile.',
 'Dialog: `surface-3`, corner `radius-20`, padding 20 20 16 20. Its buttons sit on the right, `space-12` apart. A dialog over a window dims the window with `overlay-dim`.',
 'Transcript: at most `width-transcript` wide, centered. The user\'s message bubble is at most `width-bubble` of the transcript.',
 'Phone page: every screen keeps `space-phone-bottom` from its bottom edge.',
 ]:
    L.append('- ' + x)
L.append('')
L.append('## Pieces')
L.append('')
L.append('Every screen is built from these pieces. The design system shows each piece in every drawn state, with its rules and its props.')
L.append('')
import os
CD = '/home/claude/ds/project/components'
order = ['SinkIcon','SinkSign','SinkKeycap','SinkButton','SinkIconButton','SinkPill','SinkToggle','SinkCheckbox','SinkSlider','SinkStepper','SinkTextField','SinkTabs','SinkRow','SinkPopupItem','SinkPopup','SinkMenu','SinkChecklist','SinkTooltip','SinkProgress','SinkEmptyState','SinkPanelHeader','SinkDialog','SinkComposer','SinkApprovalCard','SinkWorkLine','SinkThinking','SinkSteps','SinkFilesChanged','SinkActivityCard']
for c in order:
    md = open(os.path.join(CD, c, 'README.md')).read()
    summ = md.split('\n')[2]
    rules = re.search(r'## Rules\n\n(.*?)\n\n## Props', md, re.S).group(1)
    L.append('### ' + c)
    L.append('')
    L.append(summ)
    L.append('')
    L.append(rules)
    L.append('')
L.append(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'screens.md')).read().rstrip())
open('/home/claude/out/DESIGN.md', 'w').write('\n'.join(L).rstrip() + '\n')
print(len('\n'.join(L)))
