import { execFile } from 'node:child_process';
import { WorkspaceError } from '../http.js';

/**
 * The small system tools the service asks (du, lsof, ps, apt-mark). They only read. They run as the service's own user,
 * `agent`, who owns the programs and files they look at (SINK-ARCHITECTURE.md, section 5.5). This folder is the
 * only place in the service that starts programs (fence 4 in server/test/boundaries.test.ts).
 */
export function runTool(
  file: 'du' | 'lsof' | 'ps' | 'apt-mark',
  args: readonly string[],
  opts: { timeoutMs: number; maxBytes: number; okExitCodes?: readonly number[] },
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: opts.timeoutMs,
        maxBuffer: opts.maxBytes,
        encoding: 'utf8',
        killSignal: 'SIGKILL',
      },
      (error, stdout) => {
        if (!error) return resolve(stdout);
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
        if (failure.killed)
          return reject(
            new WorkspaceError('timed_out', `${file} took longer than ${opts.timeoutMs / 1000} s`),
          );
        if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
          return reject(new WorkspaceError('too_big', `${file} said too much`));
        if (typeof failure.code === 'number' && opts.okExitCodes?.includes(failure.code))
          return resolve(stdout);
        if (failure.code === 'ENOENT')
          return reject(new WorkspaceError('failed', `${file} is not installed in the Workspace`));
        reject(new WorkspaceError('failed', `${file} failed: ${failure.message}`));
      },
    );
  });
}

/**
 * Swaps the two names `a` and `b` in one step, by the system's own `mv --exchange` (Linux's renameat2; coreutils 9.5
 * or newer, as in Sink's image; Node has no call for it). Where the system or the disk can't, nothing is changed: the
 * caller looks at the disk to see whether the swap happened, never at what mv said.
 */
export function swapNames(a: string, b: string): Promise<void> {
  // macOS's mv has nothing like it.
  if (process.platform !== 'linux') return Promise.resolve();
  return new Promise((resolve) => {
    execFile('mv', ['--exchange', '-T', '--', a, b], { timeout: 10_000 }, () => resolve());
  });
}

/**
 * Moves `from` to the free name `to` in one step that never replaces what stands there, by the system's own
 * `mv --no-clobber` (Linux's renameat2 with "no replace"; coreutils 9.3 or newer for `--no-copy`; Node has no call for
 * it). Tells whether mv says it went well: with the name taken nothing moves, and some versions still say so then.
 */
export function moveToFreeName(from: string, to: string): Promise<boolean> {
  // macOS's mv only checks first and renames after, as the caller can itself.
  if (process.platform !== 'linux') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      'mv',
      ['--no-copy', '--no-clobber', '-T', '--', from, to],
      { timeout: 10_000 },
      (error) => resolve(!error),
    );
  });
}
