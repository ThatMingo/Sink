import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

interface PackageFile {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  author?: string | { name?: string };
  homepage?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
}

/** The folder of the npm package a bundled file comes from, or null for Sink's own files. */
export function packageFolder(file: string): string | null {
  const clean = file.replace(/^\0/, '').split('?')[0].replaceAll('\\', '/');
  return /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(clean)?.[0] ?? null;
}

/** These packages and all they need, because some come with the code of others already inside them. */
export function withDependencies(folders: Iterable<string>): string[] {
  const all = new Set<string>();
  const add = (folder: string) => {
    if (all.has(folder)) return;
    all.add(folder);
    const pkg = JSON.parse(
      fs.readFileSync(path.join(folder, 'package.json'), 'utf8'),
    ) as PackageFile;
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      // Where Node looks: the package's own node_modules, then each one further up.
      for (let at = folder; ; at = path.dirname(at)) {
        const found = path.join(at, 'node_modules', name);
        if (fs.existsSync(path.join(found, 'package.json'))) {
          add(fs.realpathSync(found));
          break;
        }
        if (at === path.dirname(at)) break;
      }
    }
  };
  for (const folder of folders) add(folder);
  return [...all];
}

/** One package's name, license, address and license text, as the notices file shows it. */
export function packageNotice(folder: string): { name: string; text: string } {
  const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')) as PackageFile;
  const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
  const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const source =
    repository
      ?.replace(/^git\+/, '')
      .replace(/^git:\/\//, 'https://')
      .replace(/^(?:github:)?(?=[^/:]+\/[^/]+$)/, 'https://github.com/') ??
    pkg.homepage ??
    `https://www.npmjs.com/package/${pkg.name}`;
  const texts = fs
    .readdirSync(folder)
    .filter((f) => /^(licen[cs]e|notice|copying)/i.test(f))
    .filter((f) => fs.statSync(path.join(folder, f)).isFile())
    .sort()
    .map((f) => fs.readFileSync(path.join(folder, f), 'utf8').trim());
  const name = `${pkg.name} ${pkg.version}`;
  return {
    name,
    text: [
      name,
      `License: ${license ?? 'see the text below'}`,
      ...(author ? [`By: ${author}`] : []),
      `Source: ${source}`,
      '',
      texts.join('\n\n') ||
        'The package has no license file of its own; its license is the one named above.',
    ].join('\n'),
  };
}

/**
 * Writes `third-party-notices.txt` beside the built page: the license of every package whose code is in it. The
 * licenses ask for that, and building the page takes the texts out of the code. Made from what is really built in, so
 * it can't go out of date (THIRD-PARTY.md).
 */
export function thirdPartyNotices(): Plugin {
  return {
    name: 'sink-third-party-notices',
    apply: 'build',
    generateBundle() {
      const folders = new Set<string>();
      for (const id of this.getModuleIds()) {
        const folder = packageFolder(id);
        if (folder && fs.existsSync(path.join(folder, 'package.json'))) folders.add(folder);
      }
      const notices = new Map(
        withDependencies(folders)
          .map(packageNotice)
          .map((n) => [n.name, n.text]),
      );
      const texts = [...notices.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, t]) => t);
      if (texts.length === 0) this.error('third-party notices: no package was found in the page');
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-notices.txt',
        source: `Sink's page contains code from these projects. Sink uses them unchanged.\n\n${texts.join(
          `\n\n${'='.repeat(80)}\n\n`,
        )}\n`,
      });
    },
  };
}
