import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  parseThemeFile,
  THEME_COLOR_ROLES,
  THEME_FOLLOWING_ROLES,
  themeContrastProblems,
} from '@sink/shared';
import { HELP_IN_BOX, helpPagesFolder } from '../src/help-pages.js';

// The help pages about using Sink (docs/WORK/HELP-PAGES-PLAN.md): what can be checked by a test stays true.
const root = new URL('../../', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, root), 'utf8');
const pages = fs.readdirSync(new URL('docs/help/', root));

describe('The help pages', () => {
  it('are all on the list, and every page they name exists', () => {
    const list = read('docs/help/README.md');
    for (const page of pages) {
      if (page !== 'README.md') assert.ok(list.includes(`](${page})`), `${page} is not listed`);
      for (const [, link] of read(`docs/help/${page}`).matchAll(/\]\(([^):]+)\)/g))
        assert.ok(pages.includes(link!), `${page} names ${link}`);
    }
  });

  it('name every section of Settings and every Module', () => {
    const modal = read('web/src/components/SettingsModal.tsx');
    const sections = [...modal.matchAll(/\{ id: '[\w-]+', label: '([^']+)', icon:/g)].map(
      (m) => m[1],
    );
    assert.ok(sections.length >= 14, 'the sections were found');
    const settings = read('docs/help/settings.md');
    for (const name of sections) assert.ok(settings.includes(`| **${name}** |`), name);
    for (const name of settings.matchAll(/^\| \*\*(.+?)\*\* \|/gm))
      assert.ok(sections.includes(name[1]!), `${name[1]} is no section any more`);

    const modules =
      read('web/src/components/SettingsModal.tsx') + read('shared/src/layout/panels.ts');
    const tools = read('docs/help/tools.md') + read('docs/help/git.md');
    for (const name of [
      'File Explorer',
      'Code Editor',
      'Terminal',
      'Run',
      'Test',
      'Preview',
      'Git',
    ])
      assert.ok(modules.includes(name) && tools.includes(name), name);
  });

  it('are in the agents’ box where agents look for them, and beside the code without a box', () => {
    assert.ok(read('Dockerfile').includes(`COPY docs/help ${HELP_IN_BOX}\n`));
    assert.equal(helpPagesFolder(true), HELP_IN_BOX);
    assert.ok(fs.existsSync(`${helpPagesFolder(false)}/README.md`));
  });

  it('have theme files to start from: Sink’s own colors, which Load theme takes', () => {
    const tokens = read('web/src/styles/tokens.css');
    for (const kind of ['dark', 'light'] as const) {
      const text = read(`docs/help/theme-${kind}.json`);
      const parsed = parseThemeFile(text);
      assert.ok('theme' in parsed, 'error' in parsed ? parsed.error : '');
      assert.equal(parsed.theme.kind, kind);
      assert.deepEqual(themeContrastProblems(parsed.theme), []);
      // Nothing is dropped when Sink reads the file, so it holds no role that Sink doesn't know.
      assert.deepEqual(JSON.parse(text), parsed.theme);
      const from = tokens.indexOf(`[data-theme='${kind}']`);
      const block = tokens.slice(from, tokens.indexOf('\n}', from));
      for (const role of THEME_COLOR_ROLES) {
        const own = new RegExp(`--${role}: ([^;]+);`).exec(block)?.[1];
        assert.equal(parsed.theme.colors[role]?.toLowerCase(), own, `${kind} ${role}`);
      }
    }
  });

  it('say what every color of a theme is for', () => {
    const page = read('docs/help/themes.md');
    const named = [...page.matchAll(/`([a-z0-9-]+)(…?)`/g)];
    const [, first, last] = /`text-(\d)` to `text-(\d)`/.exec(page) ?? [];
    for (const role of [...THEME_COLOR_ROLES, ...Object.keys(THEME_FOLLOWING_ROLES)]) {
      const text = /^text-(\d)$/.exec(role)?.[1];
      const isNamed = text
        ? text >= first! && text <= last!
        : named.some(([, name, more]) => (more ? role.startsWith(name!) : role === name));
      assert.ok(isNamed, role);
    }
  });

  it('stay short, since a local model reads them too', () => {
    for (const page of pages) {
      const words = read(`docs/help/${page}`).split(/\s+/).length;
      assert.ok(words <= 600, `${page} has ${words} words`);
    }
  });
});
