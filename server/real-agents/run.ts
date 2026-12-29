// The nightly check of the newest agents (.github/workflows/newest-agents.yml), inside its throwaway container:
//   node --import tsx server/real-agents/run.ts <folder for result.json> [agent=version …]
// For each agent: install the newest version, as Install in Settings → Harnesses would, and run agents.test.ts with it.
// Only when that fails twice, and the version Sink was tested with still passes right after, is the new version called
// broken. If the tested version fails too, the agent isn't the reason (this machine, the network, or Sink itself).
// `agent=version` checks another version than the newest (to try this check out).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { harnessTraits, type HarnessId } from '@sink/shared';
import { DSH_PACKAGE } from '../src/connectors/dsh.js';
import {
  PI_NPM_PACKAGE,
  PI_PERMISSIONS_PACKAGE,
  PI_SUBAGENTS_PACKAGE,
} from '../src/connectors/pi/types.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Each agent's npm package, and the add-ons Sink installs with it. */
const AGENTS: Record<string, { pkg: string; addOns: string[] }> = {
  claude: { pkg: '@anthropic-ai/claude-code', addOns: [] },
  codex: { pkg: '@openai/codex', addOns: [] },
  pi: { pkg: PI_NPM_PACKAGE, addOns: [PI_SUBAGENTS_PACKAGE, PI_PERMISSIONS_PACKAGE] },
  dsh: { pkg: DSH_PACKAGE, addOns: [] },
};

export interface AgentResult {
  agent: string;
  /** ok: Sink works with it. broken: it doesn't, and with the tested version it does. unchecked: can't be told. */
  state: 'ok' | 'broken' | 'unchecked';
  version: string | null;
  tested: string;
  /** What failed, one line each. */
  failed: string[];
  output: string;
}

function run(command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }) {
  const done = spawnSync(command, args, {
    ...options,
    encoding: 'utf8',
    timeout: 5 * 60_000,
    killSignal: 'SIGKILL',
    maxBuffer: 50 * 1024 * 1024,
  });
  return { ok: done.status === 0, output: `${done.stdout ?? ''}${done.stderr ?? ''}` };
}

function newestVersion(pkg: string): string | null {
  const said = run('npm', ['view', `${pkg}@latest`, 'version'], { cwd: os.tmpdir() });
  const version = said.output.trim().split('\n').at(-1) ?? '';
  return said.ok && /^\d+\.\d+\.\d+[\w.+-]*$/.test(version) ? version : null;
}

function addOnVersion(pkg: string): string {
  const file = path.join(root, 'node_modules', pkg, 'package.json');
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string }).version;
}

/** Installs one version in a folder of its own and runs the checks with it; the folder goes afterwards. */
function check(agent: string, version: string, newestAddOns: boolean) {
  const { pkg, addOns } = AGENTS[agent];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sink-${agent}-`));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}\n');
    const packages = [
      `${pkg}@${version}`,
      ...addOns.map((a) => `${a}@${newestAddOns ? 'latest' : addOnVersion(a)}`),
    ];
    const installed = run('npm', ['install', '--no-audit', '--no-fund', ...packages], { cwd: dir });
    if (!installed.ok) return { ok: false, failed: ['It installs'], output: installed.output };
    const { ok, output } = run(
      process.execPath,
      [
        ...['--import', 'tsx', '--import', './server/test/workspace-for-tests.ts'],
        ...['--test', '--test-reporter=tap', '--test-timeout=180000'],
        'server/real-agents/agents.test.ts',
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          SINK_REAL_AGENT: agent,
          SINK_REAL_HARNESSES: dir,
          SINK_REAL_VERSION: version,
        },
      },
    );
    const failed = [...output.matchAll(/^ {4}not ok \d+ - (.+)$/gm)].map((m) => m[1]);
    return { ok, failed: failed.length || ok ? failed : ['The checks run'], output };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function checkAgent(agent: string, wanted: string | undefined): AgentResult {
  const tested = harnessTraits(agent as HarnessId).testedVersion!;
  const version = wanted ?? newestVersion(AGENTS[agent].pkg);
  const result = { agent, version, tested, failed: [] as string[], output: '' };
  if (!version)
    return { ...result, state: 'unchecked', failed: ['npm says which version is newest'] };
  // Twice: one bad moment (the network, a busy machine) is not a broken agent.
  let last = check(agent, version, true);
  if (!last.ok) last = check(agent, version, true);
  if (last.ok) return { ...result, state: 'ok' };
  const works = check(agent, tested, false).ok;
  return {
    ...result,
    state: works ? 'broken' : 'unchecked',
    failed: last.failed,
    output: last.output.slice(-6000),
  };
}

const [outDir, ...picked] = process.argv.slice(2);
if (!outDir) throw new Error('Give the folder for result.json.');
const wanted = Object.fromEntries(picked.map((p) => p.split('=') as [string, string]));
const results: AgentResult[] = [];
for (const agent of picked.length ? Object.keys(wanted) : Object.keys(AGENTS)) {
  const result = checkAgent(agent, wanted[agent]);
  results.push(result);
  console.log(
    `${agent} ${result.version ?? '?'} (tested: ${result.tested}): ${result.state}` +
      result.failed.map((f) => `\n  failed: ${f}`).join(''),
  );
  if (result.state !== 'ok') console.log(result.output);
}
// Written only at the very end: without it, the run was cut off and says nothing about any agent.
fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(results));
