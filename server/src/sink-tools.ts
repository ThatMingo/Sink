import { execFile, type ExecFileOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Sink's own small helper programs (ps, du, tar): system tools that never run agent code. ps and du only read; tar unpacks
 * a file Sink has checked (connectors/claude/sdk-download.ts). They run as Sink
 * itself (with read access to every file, for sizes in Settings → Storage). `lsof` runs as the agents' user instead
 * (agents/launch.ts), since only that user sees agents' open ports. Programs an agent can change, or that run agent
 * code, start through ./agents/launch.ts.
 *
 * They are found only in the system's own folders, never through Sink's PATH: in the Docker image that PATH puts
 * folders agents can write first (the installed harnesses, the tools), so a `du` an agent put there would run with
 * Sink's access (review M2, finding 1). And they get only what they need of the environment, never Sink's secrets.
 */
export const SYSTEM_PROGRAM_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'] as const;

/** The system's own copy of a program: its full path, or null when no system folder has it. */
export function systemProgram(name: string): string | null {
  if (name.includes('/')) return null;
  for (const dir of SYSTEM_PROGRAM_DIRS) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // not here
    }
  }
  return null;
}

/** All a helper gets of the environment. */
const TOOL_ENV: NodeJS.ProcessEnv = { PATH: SYSTEM_PROGRAM_DIRS.join(':'), LC_ALL: 'C' };

export type SinkTool = 'ps' | 'du' | 'tar';

export function runSinkTool(
  file: SinkTool,
  args: readonly string[],
  options: Omit<ExecFileOptions, 'env'>,
  callback: (error: Error | null, stdout: string) => void,
): void {
  const program = systemProgram(file);
  if (!program) {
    callback(new Error(`${file} is not installed in the system's folders`), '');
    return;
  }
  execFile(program, args, { ...options, env: TOOL_ENV, encoding: 'utf8' }, (error, stdout) =>
    callback(error, String(stdout ?? '')),
  );
}

/** The same, as a promise of its output; rejects when the tool fails. */
export function runSinkToolAsync(
  file: SinkTool,
  args: readonly string[],
  options: Omit<ExecFileOptions, 'env'>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    runSinkTool(file, args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}
