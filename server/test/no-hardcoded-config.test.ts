import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// The owner's rule: no real addresses, keys or passwords in Sink's source. They come from
// environment variables (Dockhand) or saved Settings only.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx|js|mjs|css|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  ...['server/src', 'web/src', 'shared/src'].flatMap((d) => sourceFiles(path.join(root, d))),
  ...[
    'Dockerfile',
    'compose.playground.yaml',
    ...fs.readdirSync(path.join(root, '.github/workflows')).map((f) => `.github/workflows/${f}`),
  ].map((f) => path.join(root, f)),
].filter((f) => fs.existsSync(f));

// A private-network address used as a value (URL or host:port), not a firewall range.
const PRIVATE_ADDRESS =
  /(?:https?:\/\/|["'`]|\s)(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?::|\/(?!\d)|["'`])/;
const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['API key (sk-…)', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

describe('No hard-coded addresses or secrets in source', () => {
  it('has no private-network address as a built-in value', () => {
    const hits: string[] = [];
    for (const file of files) {
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|#)/.test(line)) return; // comments may give examples
          if (PRIVATE_ADDRESS.test(line))
            hits.push(`${path.relative(root, file)}:${i + 1}: ${line.trim()}`);
        });
    }
    assert.deepEqual(hits, []);
  });

  it('has no API keys, tokens or private keys', () => {
    const hits: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const [label, re] of SECRET_PATTERNS) {
        if (re.test(text)) hits.push(`${path.relative(root, file)}: ${label}`);
      }
    }
    assert.deepEqual(hits, []);
  });

  it('no file names a home folder of a real person (the repository is public)', () => {
    // Made-up names and those of machines and boxes. Anything else is somebody's own computer.
    const MADE_UP = /^(you|me|user|u|agent|node|sink|github-runner|dockhand|claude|name|sample)$/i;
    const own = path.relative(root, fileURLToPath(import.meta.url));
    const listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
    const hits: string[] = [];
    for (const file of listed.split('\0').filter((f) => f && f !== own)) {
      const full = path.join(root, file);
      if (!fs.existsSync(full)) continue;
      const text = fs.readFileSync(full, 'latin1');
      if (text.includes('\0')) continue; // a picture or a font
      for (const m of text.matchAll(/(?<![\w.}/-])\/(?:Users|home)\/([A-Za-z][\w.-]*)/g))
        if (!MADE_UP.test(m[1]!)) hits.push(`${file}: ${m[0]}`);
    }
    assert.deepEqual(hits, []);
  });

  it('starts with no LiteLLM address when none is configured', async () => {
    const { DEFAULT_SETTINGS } = await import('@sink/shared');
    assert.ok(!('baseUrl' in DEFAULT_SETTINGS.litellm));
  });
});
