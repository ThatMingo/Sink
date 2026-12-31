import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACTIVE_PANEL_IDS, CONTAINER_IDS } from '@sink/shared';
import { fileCallsOnWorkspace, usesFileFunctions } from './workspace-fence.js';

// The fence check (docs/WORK/SPILLAGE-PLAN.md, step 1). It keeps Sink's parts from reaching into each other:
//
//   1. Harness names: outside the harness code (server/src/connectors/) and the one harness table
//      (shared/src/harnesses.ts, from step 3) no code compares against a built-in harness name.
//   2. Panel names: the layout code never asks for one Panel by name; how a Panel behaves comes from PANEL_REGISTRY.
//      PanelRegistry.tsx is exempt: it is the list that picks each Panel's content.
//   3. Pixel rules: the shared layout record holds only its own limits; screen-only pixel rules belong in the web
//      layout code.
//   4. Starting programs: only server/src/agents/ (every program an agent can change or that runs agent code),
//      server/src/sink-tools.ts (Sink's own helpers such as du and ps) and the workspace service's
//      workspace/src/programs/ may use node:child_process.
//   5. File size: no source file over 1,500 lines, except the big files listed below, which may only shrink.
//   6. Workspace paths (M2-PLAN.md, step M2f): Core reaches the Workspace's files (projects, worktrees, the harness
//      folders and settings, the agents' home) only through the workspace service, server/src/workspace/. Core's own
//      file functions (node:fs) are for Core's own things: Sink's data folder, uploads on their way, its own code.
//      Each server file that uses them is listed below with what it reads, and none hands them a Workspace path.
//   7. Provider keys (M3): the harness code (server/src/connectors/, server/src/agents/) never reads a provider's key.
//      Harnesses reach providers through Sink's model gateway (server/src/model-gateway.ts) with a pass; the only
//      read allowed is the list of keys to remove from what a harness prints (harness-providers.ts).
//
// Today's breaks are written down in the KNOWN lists. A new break fails the test. A fixed break also fails until
// its line here is updated, so the lists really shrink. Each entry names the plan step that removes it.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir: string): string[] {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...sourceFiles(rel));
    } else if (/\.(ts|tsx|mjs|js|css)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const SOURCE = ['server/src', 'web/src', 'shared/src', 'workspace/src'].flatMap(sourceFiles);

function codeLines(file: string): string[] {
  return fs
    .readFileSync(path.join(root, file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
}

function quoted(names: readonly string[]): string {
  return names.map((name) => name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')).join('|');
}

/** A comparison with one of `names`: `x === 'name'`, `'name' !== x`, `case 'name':`. */
function comparisonPattern(names: readonly string[]): RegExp {
  const q = `['"\`](?:${quoted(names)})['"\`]`;
  return new RegExp(`(?:[!=]==?\\s*${q})|(?:${q}\\s*[!=]==?)|(?:\\bcase\\s+${q}\\s*:)`, 'g');
}

function countPerFile(files: readonly string[], pattern: RegExp): Record<string, number> {
  const out: Record<string, number> = {};
  for (const file of files) {
    let n = 0;
    for (const line of codeLines(file)) n += line.match(pattern)?.length ?? 0;
    if (n > 0) out[file] = n;
  }
  return out;
}

/** Compares what was found with the known list and explains every difference in plain words. */
function checkAgainstKnown(
  rule: string,
  found: Record<string, number>,
  known: Record<string, number>,
): void {
  const problems: string[] = [];
  for (const [file, n] of Object.entries(found)) {
    const allowed = known[file] ?? 0;
    if (n > allowed)
      problems.push(
        `${file}: ${n} (known: ${allowed}). New ${rule}: move it where it belongs instead.`,
      );
    if (n < allowed)
      problems.push(
        `${file}: ${n} (known: ${allowed}). Fewer than known, well done: lower its entry in the known list.`,
      );
  }
  for (const [file, allowed] of Object.entries(known)) {
    if (!(file in found))
      problems.push(
        `${file}: 0 (known: ${allowed}). All gone: remove its entry from the known list.`,
      );
  }
  assert.deepEqual(problems, [], `${rule}:\n${problems.join('\n')}`);
}

// ---- 1. Harness names ------------------------------------------------------------------------------------------

const HARNESS_NAMES = ['claude', 'codex', 'pi', 'dsh'] as const;
const HARNESS_CODE = (file: string) =>
  file.startsWith('server/src/connectors/') || file === 'shared/src/harnesses.ts';

/** Empty since step 3b: outside the harness code, harness differences come from shared/src/harnesses.ts. */
const KNOWN_HARNESS_CHECKS: Record<string, number> = {};

// ---- 2. Panel names in layout code -------------------------------------------------------------------------------

const PANEL_NAMES = ACTIVE_PANEL_IDS.filter(
  (id) => !(CONTAINER_IDS as readonly string[]).includes(id),
);
const LAYOUT_CODE = (file: string) =>
  (file.startsWith('web/src/components/layout/') && !file.endsWith('/PanelRegistry.tsx')) ||
  file.startsWith('web/src/layout/') ||
  file === 'web/src/lib/layout-sizing.ts' ||
  file === 'shared/src/layout.ts' ||
  file.startsWith('shared/src/layout/');

/** Emptied by step 4b: how a Panel behaves comes from PANEL_REGISTRY, never from its name. */
const KNOWN_PANEL_CHECKS: Record<string, number> = {};

// ---- 3. Pixel rules in the shared layout record -------------------------------------------------------------------

const SHARED_LAYOUT = (file: string) =>
  file === 'shared/src/layout.ts' || file.startsWith('shared/src/layout/');
/** Exported names that hold or compute sizes in pixels. */
const PIXEL_EXPORT =
  /^export\s+(?:const|function)\s+([A-Za-z_]*(?:SIZE|_PX|CONSTRAINTS|Rect|Weights|MIN_|MAX_)[A-Za-z_]*)/;

/** Size rules that belong to the saved layout record itself (checked by step 4a): Sink uses them when it checks and
 *  repairs a saved layout, on the server too, so they stay in shared. The Weights ones work on shares, not pixels.
 *  Anything else that looks like a pixel rule belongs in the screen's layout code (web/src/lib/layout-sizing.ts). */
const KNOWN_PIXEL_EXPORTS: Record<string, readonly string[]> = {
  'shared/src/layout/types.ts': [
    'CONTAINER_CONSTRAINTS', // a saved Container size is kept between its minimum and maximum
    'MIN_FLOATING_SIZE', // a saved Floating is never smaller than this
  ],
  'shared/src/layout/migrate.ts': [
    'MAX_TILE_DEPTH', // how deeply saved Tiles may nest (not pixels)
    'normalizePositiveWeights', // shares (not pixels), used by the edits too; not exported from shared
    'normalizeVisibleWeights',
  ],
  'shared/src/layout/edits.ts': [
    'clampFloatingRect', // keeps a saved Floating on screen
    'reclaimSplitWeights', // shares of a split (not pixels), used by updateSplitWeightsByIds
    'getSplitDisplayWeights',
    'updateSplitWeightsByIds',
  ],
};

// ---- 4. Starting programs ----------------------------------------------------------------------------------------

const CHILD_PROCESS =
  /from\s+['"](?:node:)?child_process['"]|require\(\s*['"](?:node:)?child_process['"]\s*\)/g;
const MAY_START_PROGRAMS = (file: string) =>
  file.startsWith('server/src/agents/') ||
  file === 'server/src/sink-tools.ts' ||
  // Squid, Sink's own internet gateway: it runs beside Sink, never an agent's code (docs/WORK/M4-PLAN.md).
  file === 'server/src/internet-gateway.ts' ||
  file.startsWith('workspace/src/programs/');

/** Empty since step 2c: every program start goes through server/src/agents/ or server/src/sink-tools.ts. */
const KNOWN_PROGRAM_STARTS: Record<string, number> = {};

// ---- 6. Workspace paths -------------------------------------------------------------------------------------------

/** The workspace service itself works with the Workspace's files by design. Sink's side of it
 *  (server/src/workspace/) is checked like the rest of Core: it reaches the files only through the service. */
const WORKSPACE_SIDE = (file: string) =>
  file.startsWith('workspace/src/') ||
  // Sink's own Pi add-ons run inside Pi, in the Workspace, not in Core (Pi loads them with `-e`).
  file.startsWith('server/src/connectors/pi-extensions/') ||
  // Started by an added agent, in the Workspace.
  file.startsWith('server/src/connectors/agent-side/');

/** Every Core file that uses node:fs, and the Core-side things it touches. A new one must be added here, with a
 *  reason; one that no longer uses node:fs must go. */
const CORE_OWN_FILES: Record<string, string> = {
  'server/src/attachment-use.ts':
    "reads Sink's own chats and lists, to see which attachments they name",
  'server/src/agents/sink-place.ts':
    "Sink's record of its own folders in the harness folders, in Sink's data folder",
  'server/src/agents/handoff.ts':
    "reads Sink's own copy of a Chat attachment (the copy goes through the service)",
  'server/src/app.ts': "checks that Sink's own web build is there",
  'server/src/backups.ts': "copies Sink's data folder before a new version",
  'server/src/change-tracker.ts': "Sink's record of each turn's file changes, in its data folder",
  'server/src/config.ts': "Sink's data folder, its secret and its own package.json",
  'server/src/workspace/cgroup.ts':
    "the Workspace's control group, in the system's control group folder (not a Workspace file)",
  'server/src/connectors/acp.ts': "reads Sink's own copy of a Chat attachment",
  'server/src/connectors/claude/sdk-loader.ts': "Sink's own copy of the Claude Agent SDK",
  'server/src/connectors/claude/sdk-download.ts':
    "Sink's own copy of the Claude Agent SDK, in its data folder",
  'server/src/connectors/claude/types.ts': "reads Sink's own copy of a Chat attachment",
  'server/src/connectors/codex-mapper.ts': "reads Sink's own copy of a Chat attachment",
  'server/src/connectors/pi/events.ts': "reads Sink's own copy of a Chat attachment",
  'server/src/connectors/pi/install.ts': "finds Sink's own Pi extension in its code",
  'server/src/connectors/pi/processes.ts': "finds Sink's own Pi extension in its code",
  'server/src/data-files.ts': "Sink's saved JSON files, in its data folder",
  'server/src/file-explorer.ts': 'reads a dropped file from its temporary place in the data folder',
  'server/src/files-roots.ts': "where Sink's own data folder really is (kept private)",
  'server/src/fs-utils.ts': "writes Sink's own files whole (temporary file, then rename)",
  'server/src/github.ts': "the GitHub App and the GitHub sign-ins, in Sink's data folder",
  'server/src/logins.ts': "the sign-in records, in Sink's data folder",
  'server/src/phone-push.ts': "phone notification records, in Sink's data folder",
  'server/src/provider-models.ts': "the kept model lists, in Sink's data folder",
  'server/src/provider-plan-usage.ts':
    "what providers' services last said of their plans, in Sink's data folder",
  'server/src/routes/context.ts': 'the temporary folder for dropped files, in the data folder',
  'server/src/routes/files.ts': 'removes uploads cut short from their temporary place',
  'server/src/routes/sessions.ts': "sends Sink's own copy of a Chat attachment",
  'server/src/sink-tools.ts':
    "finds Sink's own helper programs (du, ps, tar) in the system's folders",
  'server/src/token-usage.ts':
    "the tokens each subscription and provider used, in Sink's data folder",
  'server/src/storage.ts':
    "sizes of Sink's own data folder (the Workspace's sizes come from the service)",
  'server/src/user-layouts.ts': "each user's saved layout, in Sink's data folder",
  'server/src/store.ts': "Sink's chats, settings and attachments, in its data folder",
  'server/src/web-files.ts': "Sink's own web build",
  'server/src/workspace/kept-programs.ts':
    "the list of programs that go on when Sink stops, in Sink's data folder",
  'server/src/internet-gateway.ts':
    "the internet gateway's settings, and the addresses allowed in Settings → Network, in Sink's data folder",
  'server/src/setting-requests.ts': "reads Sink's own copy of a Chat attachment",
  'server/src/system-packages.ts':
    "the list of Settings → Workspace, in Sink's data folder and in the settings folder Core shares with the Workspace",
  'server/src/two-boxes.ts':
    "the workspace token, in Sink's data folder and in the settings folder Core shares with the Workspace",
  'server/src/help-pages.ts': "Sink's own help pages, beside its code",
  'server/src/whats-new.ts':
    "Sink's own CHANGELOG.md, and which version's notes were shown, in Sink's data folder",
  'server/src/uploads.ts': 'uploads on their way, in the data folder',
  'server/src/chat-imports.ts': 'chats on their way in, in the data folder',
  'server/src/limit-holds.ts': "the limits that hold chats back now, in Sink's data folder",
  'server/src/usage.ts': "the plan limits each harness last reported, in Sink's data folder",
};

// ---- 5. File size ------------------------------------------------------------------------------------------------

const MAX_LINES = 1500;

/** The big files and their size today. They may only shrink (steps 4d, 5, 6 split them). If a fix truly can't
 *  avoid adding lines to one of them, raise its number in the same pull request and say why there. */
const KNOWN_BIG_FILES: Record<string, number> = {
  // Sizes as of the Prettier reformat (2026-12-08): splitting long lines made these longer, with no code added.
  'server/src/store.ts': 2377,
  'web/src/state/store.tsx': 2303, // +2 for ESLint (2026-12-08): a missing hook dependency, a rule exception
  'web/src/components/Composer.tsx': 2064,
  'web/src/components/FilesPanel.tsx': 1992,
  'shared/src/types.ts': 1785,
  'web/src/components/GitPanel.tsx': 1900,
  'web/src/components/WorkBlock.tsx': 1618,
  'web/src/components/FileExplorerPanel.tsx': 1602, // +1 for ESLint (2026-12-08): a rule exception
};

function lineCount(file: string): number {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/** Fence 7: a provider's key read in harness code (`p.key`, `{ key } = p`). */
const KEY_READ = /\.key\b|\{[^}]*\bkey\b[^}]*\}\s*=/g;
const HARNESS_SIDE = (file: string) =>
  file.startsWith('server/src/connectors/') || file.startsWith('server/src/agents/');
/** The one allowed read: keys to remove from a harness's output, in case a provider echoes one back. */
const KNOWN_KEY_READS: Record<string, number> = { 'server/src/connectors/harness-providers.ts': 2 };

describe('Fence check: the parts of Sink stay in their own places', () => {
  it('finds the source folders', () => {
    assert.ok(SOURCE.length > 100, `only ${SOURCE.length} source files found`);
    assert.ok(PANEL_NAMES.includes('settings') && PANEL_NAMES.includes('edit-layout'));
  });

  it('compares against harness names only in the harness code', () => {
    const files = SOURCE.filter((file) => !HARNESS_CODE(file) && /\.(ts|tsx)$/.test(file));
    checkAgainstKnown(
      'harness name check outside the harness code',
      countPerFile(files, comparisonPattern(HARNESS_NAMES)),
      KNOWN_HARNESS_CHECKS,
    );
  });

  it('never asks for a Panel by name in the layout code', () => {
    const files = SOURCE.filter(LAYOUT_CODE);
    assert.ok(files.length >= 10, `only ${files.length} layout files found`);
    checkAgainstKnown(
      'Panel asked for by name in the layout code',
      countPerFile(files, comparisonPattern(PANEL_NAMES)),
      KNOWN_PANEL_CHECKS,
    );
  });

  it('keeps pixel rules out of the shared layout record', () => {
    const found: Record<string, string[]> = {};
    for (const file of SOURCE.filter(SHARED_LAYOUT)) {
      const names = codeLines(file).flatMap((line) => PIXEL_EXPORT.exec(line)?.[1] ?? []);
      if (names.length) found[file] = names;
    }
    const problems: string[] = [];
    for (const file of new Set([...Object.keys(found), ...Object.keys(KNOWN_PIXEL_EXPORTS)])) {
      const now = new Set(found[file] ?? []);
      const known = new Set(KNOWN_PIXEL_EXPORTS[file] ?? []);
      for (const name of now)
        if (!known.has(name))
          problems.push(`${file}: ${name} is new. Pixel rules belong in the web layout code.`);
      for (const name of known)
        if (!now.has(name))
          problems.push(`${file}: ${name} is gone, well done: remove it from the known list.`);
    }
    assert.deepEqual(
      problems,
      [],
      `Pixel rules in the shared layout record:\n${problems.join('\n')}`,
    );
  });

  it("starts programs only through the agents folder or Sink's own tools", () => {
    const files = SOURCE.filter(
      (file) => !MAY_START_PROGRAMS(file) && /\.(ts|tsx|mjs|js)$/.test(file),
    );
    checkAgainstKnown(
      'program start outside server/src/agents/',
      countPerFile(files, CHILD_PROCESS),
      KNOWN_PROGRAM_STARTS,
    );
  });

  it('touches Workspace files only through the workspace service', () => {
    const problems: string[] = [];
    // Sink's own tools (du, ps) run on Core's side too: they get the same check.
    const users = SOURCE.filter(
      (file) =>
        file.startsWith('server/src/') &&
        !WORKSPACE_SIDE(file) &&
        /\.(ts|mjs|js)$/.test(file) &&
        usesFileFunctions(fs.readFileSync(path.join(root, file), 'utf8')),
    );
    const toolUsers = SOURCE.filter(
      (file) =>
        file.startsWith('server/src/') &&
        !WORKSPACE_SIDE(file) &&
        !users.includes(file) &&
        codeLines(file).some((line) => /\brunSinkTool(?:Async)?\(/.test(line)),
    );
    assert.ok(users.length >= 10, `only ${users.length} files with file functions found`);
    for (const file of [...users, ...toolUsers]) {
      if (users.includes(file) && !(file in CORE_OWN_FILES))
        problems.push(
          `${file} uses node:fs. Workspace files go through server/src/workspace/; if it only touches Sink's own things, add it to CORE_OWN_FILES with what it touches.`,
        );
      for (const call of fileCallsOnWorkspace(fs.readFileSync(path.join(root, file), 'utf8')))
        problems.push(
          `${file}: "${call}" hands a Workspace path to a file function: ask the workspace service instead.`,
        );
    }
    for (const file of Object.keys(CORE_OWN_FILES))
      if (!users.includes(file))
        problems.push(`${file} no longer uses node:fs, well done: remove it from CORE_OWN_FILES.`);
    assert.deepEqual(problems, [], `Workspace paths:\n${problems.join('\n')}`);
  });

  it("never hands a provider's key to a harness: they go through the model gateway", () => {
    const files = SOURCE.filter((file) => HARNESS_SIDE(file) && /\.(ts|tsx|mjs|js)$/.test(file));
    assert.ok(files.length >= 20, `only ${files.length} harness files found`);
    checkAgainstKnown(
      'provider key read in the harness code',
      countPerFile(files, KEY_READ),
      KNOWN_KEY_READS,
    );
  });

  it('keeps files under 1,500 lines, and the known big files from growing', () => {
    const problems: string[] = [];
    for (const file of SOURCE) {
      const lines = lineCount(file);
      const limit = KNOWN_BIG_FILES[file];
      if (limit === undefined && lines > MAX_LINES) {
        problems.push(`${file}: ${lines} lines, over ${MAX_LINES}. Split it into files by job.`);
      } else if (limit !== undefined && lines > limit) {
        problems.push(
          `${file}: ${lines} lines, more than its known ${limit}. Move code out instead of adding to it.`,
        );
      }
    }
    for (const [file, limit] of Object.entries(KNOWN_BIG_FILES)) {
      if (!SOURCE.includes(file)) problems.push(`${file} is gone: remove it from the known list.`);
      else if (lineCount(file) <= MAX_LINES)
        problems.push(
          `${file} is now ${lineCount(file)} lines (known ${limit}): remove it from the known list.`,
        );
    }
    assert.deepEqual(problems, [], `File size:\n${problems.join('\n')}`);
  });
});
