// Claude Code's own sign-in (HARNESSES.md "Harness sign-in"; going public, step 9), through its own commands:
// `claude auth status --json`, `claude auth login --claudeai` and `claude auth logout`. On a server with no browser,
// `claude auth login` prints a link and waits for a code: the user opens the link on any device, signs in, and pastes
// the code that page shows into Sink, which hands it to Claude Code. Claude Code keeps the login in its own folder;
// Sink never sees it.
import os from 'node:os';
import { launchAgentProgram, runAgentProgram } from '../../agents/launch.js';
import {
  HarnessNotInstalledError,
  type HarnessSignIn,
  type HarnessSignInAccount,
  type StartedHarnessSignIn,
} from '../types.js';
import { askClaudeModels } from './ask-models.js';
import type { ClaudeRuntime } from './runtime.js';
import type { ClaudeSdkModelInfo } from './sdk-types.js';
import { buildClaudeSubprocessEnv } from './types.js';

/** How long Sink waits for the pasted code (Claude's sign-in codes are short-lived). */
export const CLAUDE_SIGN_IN_MS = 10 * 60 * 1000;
/** How long Claude Code may take to stop when asked, before it is made to stop. */
const STOP_WAIT_MS = 3000;

/**
 * Who Claude Code says is signed in, from `claude auth status --json`. Any of its own logins counts. An answer without
 * a yes or no in `loggedIn` is no answer: Sink can't tell, so it throws and the account stays unknown (review B third
 * re-check, 34).
 */
export function claudeSignInAccount(status: unknown): HarnessSignInAccount {
  const s = (status ?? {}) as Record<string, unknown>;
  if (typeof s.loggedIn !== 'boolean')
    throw new Error("Claude Code's account answer doesn't say whether it is signed in.");
  if (!s.loggedIn) return { signedIn: false };
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const identity = text(s.email) ?? text(s.emailAddress) ?? text(s.account);
  const label = [identity, text(s.subscriptionType) ?? text(s.plan)].filter(Boolean).join(' · ');
  return {
    signedIn: true,
    ...(label ? { account: label } : {}),
    ...(identity ? { identity } : {}),
  };
}

/** The sign-in link in what `claude auth login` printed, once it has printed it. */
export function claudeSignInLink(output: string): string | null {
  const found = /https:\/\/\S+/.exec(output.slice(output.search(/visit|open|browser/i)));
  return found ? found[0] : null;
}

/** Claude Code's own words about a failed sign-in: its last line that says something. */
function lastWords(output: string): string | undefined {
  const lines = output
    // eslint-disable-next-line no-control-regex -- terminal colour codes start with the escape character
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^.*Paste code here if prompted >\s*/, '').trim())
    .filter(Boolean);
  return lines.at(-1);
}

export function createClaudeSignIn(claude: ClaudeRuntime): HarnessSignIn & {
  /** Claude Code's model list with its own sign-in, as it lists them (the SDK's `supportedModels()`). */
  listSignInModels(dataDir: string): Promise<ClaudeSdkModelInfo[]>;
} {
  // Only what Claude Code needs to find its own login: no address, no key, no model settings.
  async function program(dataDir: string) {
    const found = await claude.resolveClaudeExecutable(dataDir);
    const exe = found || 'claude';
    const env = buildClaudeSubprocessEnv({
      harnessesBin: await claude.resolveHarnessesBinDir(dataDir),
      localModels: false,
    });
    return { found, exe, env, cwd: env.HOME || os.homedir() };
  }

  return {
    service: 'Claude',
    howTo:
      'Claude Code shows a link. Open it on any device, sign in to Claude, and paste the code it shows here.',

    async read({ dataDir }) {
      const { found, exe, env, cwd } = await program(dataDir);
      try {
        const { stdout } = await runAgentProgram(exe, ['auth', 'status', '--json'], {
          env,
          cwd,
          timeout: 15_000,
        });
        return claudeSignInAccount(JSON.parse(stdout.slice(stdout.indexOf('{'))));
      } catch (err) {
        // Claude Code answers "not signed in" with a failing exit and the same JSON.
        const out = (err as { stdout?: string }).stdout ?? '';
        if (out.includes('{')) return claudeSignInAccount(JSON.parse(out.slice(out.indexOf('{'))));
        if (!found && (err as NodeJS.ErrnoException).code === 'ENOENT')
          throw new HarnessNotInstalledError('Claude Code is not installed.');
        throw err;
      }
    },

    async start({ dataDir }) {
      const { exe, env, cwd } = await program(dataDir);
      const child = launchAgentProgram(exe, ['auth', 'login', '--claudeai'], { env, cwd });
      let output = '';
      let settled = false;
      const done = new Promise<{ ok: boolean; error?: string }>((resolve) => {
        child.on('close', (code) => {
          settled = true;
          resolve(code === 0 ? { ok: true } : { ok: false, error: lastWords(output) });
        });
        child.on('error', (err) => {
          settled = true;
          resolve({ ok: false, error: err.message });
        });
      });
      // Asked to stop, then made to stop: a Claude Code that ignores the polite stop never leaves Cancel waiting
      // (review B, finding 6). Resolves once the program has ended.
      const stop = async () => {
        if (settled) return done;
        child.kill('SIGTERM');
        const ended = await Promise.race([
          done.then(() => true),
          new Promise<false>((r) => setTimeout(() => r(false), STOP_WAIT_MS).unref()),
        ]);
        if (!ended && !settled) child.kill('SIGKILL');
        return done;
      };
      return new Promise<StartedHarnessSignIn>((resolveStart, rejectStart) => {
        let started = false;
        const onData = (chunk: string) => {
          output += chunk;
          const url = started ? null : claudeSignInLink(output);
          if (!url || !/Paste code|paste/i.test(output)) return;
          started = true;
          clearTimeout(noLink);
          resolveStart({
            url,
            needsCode: true,
            expiresInMs: CLAUDE_SIGN_IN_MS,
            done,
            sendCode(code) {
              child.stdin.write(`${code}\n`);
            },
            async cancel() {
              await stop();
            },
          });
        };
        child.stdout.setEncoding('utf8').on('data', onData);
        child.stderr.setEncoding('utf8').on('data', onData);
        const noLink = setTimeout(() => {
          void stop().then(() =>
            rejectStart(new Error(lastWords(output) || 'Claude Code did not give a sign-in link.')),
          );
        }, 30_000);
        void done.then((r) => {
          clearTimeout(noLink);
          if (!started)
            rejectStart(new Error(r.error || 'Claude Code did not give a sign-in link.'));
        });
      });
    },

    async logOut({ dataDir }) {
      const { exe, env, cwd } = await program(dataDir);
      await runAgentProgram(exe, ['auth', 'logout'], { env, cwd, timeout: 15_000 });
    },

    async listSignInModels(dataDir) {
      const { env } = await program(dataDir);
      return askClaudeModels(claude, dataDir, { env });
    },
  };
}
