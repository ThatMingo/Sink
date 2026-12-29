import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  THEME_COLOR_ROLES,
  contrastRatio,
  parseThemeFile,
  themeContrastProblems,
} from '../src/themes.js';

// APP-BASICS.md "Themes": a theme file holds a name, light or dark, a value for every color role, and optionally fonts
// and a corner style; a file that misses a role or holds an unreadable value is refused, saying what is wrong.

const full = (over: Record<string, unknown> = {}) => ({
  name: 'Night',
  kind: 'dark',
  colors: Object.fromEntries(
    THEME_COLOR_ROLES.map((r) => [r, r.startsWith('text') ? '#EDEDED' : '#101010']),
  ),
  ...over,
});

describe('theme files', () => {
  it('reads a complete theme with fonts and corners', () => {
    const res = parseThemeFile(
      JSON.stringify(full({ textFont: 'IBM Plex Sans', codeFont: 'Fira Code', corners: 'soft' })),
    );
    assert.ok('theme' in res);
    assert.equal(res.theme.kind, 'dark');
    assert.equal(res.theme.corners, 'soft');
    assert.equal(res.theme.textFont, 'IBM Plex Sans');
  });

  it('refuses a file that misses a color role and names it', () => {
    const t = full();
    delete (t.colors as Record<string, string>)['surface-3'];
    const res = parseThemeFile(JSON.stringify(t));
    assert.ok('error' in res);
    assert.match(res.error, /surface-3/);
  });

  it('refuses a value Sink cannot read, naming the role', () => {
    const t = full();
    (t.colors as Record<string, string>)['accent'] = 'blueish';
    const res = parseThemeFile(JSON.stringify(t));
    assert.ok('error' in res);
    assert.match(res.error, /accent/);
  });

  it('accepts rgba values and refuses a theme named Default or without a kind', () => {
    const t = full();
    (t.colors as Record<string, string>)['overlay-dim'] = 'rgba(5,5,5,0.62)';
    assert.ok('theme' in parseThemeFile(JSON.stringify(t)));
    assert.ok('error' in parseThemeFile(JSON.stringify(full({ name: 'default' }))));
    assert.ok('error' in parseThemeFile(JSON.stringify(full({ kind: 'sepia' }))));
    assert.ok('error' in parseThemeFile('not json'));
  });

  it('refuses a font name that could end the CSS value', () => {
    assert.ok(
      'error' in parseThemeFile(JSON.stringify(full({ textFont: 'x"; } body { color: red' }))),
    );
  });

  it('warns when text-1..3 has less than 4.5:1 contrast on surface-0..3', () => {
    assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
    const ok = parseThemeFile(JSON.stringify(full()));
    assert.ok('theme' in ok && themeContrastProblems(ok.theme).length === 0);
    const t = full();
    (t.colors as Record<string, string>)['text-3'] = '#222222';
    const weak = parseThemeFile(JSON.stringify(t));
    assert.ok('theme' in weak);
    assert.ok(themeContrastProblems(weak.theme).some((p) => p.startsWith('text-3 on surface-0')));
  });
});
