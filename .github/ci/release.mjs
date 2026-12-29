// What the Release button checks before it publishes anything (.github/workflows/release.yml, docs/RELEASES.md).
//
//   node .github/ci/release.mjs check <commit> <notes file>   may this commit become a release? Writes its notes, and
//                                                             prints version=<number>
//   node .github/ci/release.mjs image <name:tag> <commit>     is this image there for both processors, built from it?
//
// It needs `gh` (GH_TOKEN, GH_REPO) and `docker buildx`. It only reads.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const NUMBER = /^(\d+)\.(\d+)\.(\d+)$/;

/** The part of CHANGELOG.md under `## <version>`, or null when there is none or nothing is in it. */
export function notesOf(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim() || null;
}

/** Whether the version `a` is higher than `b`. */
export function isHigher(a, b) {
  const [x, y] = [a, b].map((v) => NUMBER.exec(v).slice(1).map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}

/** Why this version can't be released, or null. `released`: every release's tag so far, such as `v1.4.0`. */
export function whyNot({ version, changelog, released }) {
  if (!NUMBER.test(version)) return `"${version}" in package.json is not a version such as 1.4.0.`;
  const lower = released
    .map((tag) => tag.replace(/^v/, ''))
    .filter((tag) => NUMBER.test(tag))
    .find((old) => !isHigher(version, old));
  if (lower)
    return `${lower} is released already, and package.json still says ${version}. First merge a pull request with the next number and its notes.`;
  if (!notesOf(changelog, version)) return `CHANGELOG.md has no notes under "## ${version}".`;
  return null;
}

/** Why an image can't be released, or null. `image`: what `docker buildx imagetools inspect` says of it. */
export function whyNotImage(image, commit) {
  for (const processor of ['linux/amd64', 'linux/arm64']) {
    const half = image?.[processor];
    if (!half) return `it has no ${processor} half`;
    const from = half.config?.Labels?.['org.opencontainers.image.revision'];
    if (from !== commit) return `its ${processor} half was built from ${from}, not from ${commit}`;
  }
  return null;
}

function stop(message) {
  console.error(`Nothing was released. ${message}`);
  process.exit(1);
}

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' });

function check(commit, notesFile) {
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
  const releases = JSON.parse(
    run('gh', ['release', 'list', '--limit', '1000', '--json', 'tagName']),
  );
  const problem = whyNot({ version, changelog, released: releases.map((r) => r.tagName) });
  if (problem) stop(problem);
  for (const workflow of ['checks.yml', 'image.yml']) {
    const args = ['run', 'list', '--workflow', workflow, '--commit', commit];
    const runs = JSON.parse(run('gh', [...args, '--json', 'conclusion']));
    if (!runs.some((r) => r.conclusion === 'success'))
      stop(`${workflow} is not green for this commit (${commit}). Wait until it is, or fix it.`);
  }
  fs.writeFileSync(notesFile, `${notesOf(changelog, version)}\n`);
  console.log(`version=${version}`);
}

function checkImage(name, commit) {
  const format = ['--format', '{{json .Image}}'];
  const problem = whyNotImage(
    JSON.parse(run('docker', ['buildx', 'imagetools', 'inspect', name, ...format])),
    commit,
  );
  if (problem) stop(`${name}: ${problem}.`);
  console.log(`${name} is there for both processors.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [what, first, second] = process.argv.slice(2);
  if (what === 'check' && second) check(first, second);
  else if (what === 'image' && second) checkImage(first, second);
  else stop('Use: check <commit> <notes file>, or image <name:tag> <commit>');
}
