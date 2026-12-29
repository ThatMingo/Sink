import { launchAgentProgram, type AgentProcess } from '../agents/launch.js';

/** What the Claude Agent SDK hands to its `spawnClaudeCodeProcess` option (the SDK's `SpawnOptions`). */
export interface ClaudeSdkSpawnOptions {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string | undefined>;
  signal?: AbortSignal;
}

/**
 * Lets the SDK start the Claude Code program through Sink's agent launcher (server/src/agents/launch.ts) instead of
 * starting it itself. A custom start gets no `stderr` callback from the SDK, so Claude Code's stderr goes to
 * `onStderr` here. A Node child process with piped stdin and stdout is what the SDK needs back.
 */
export function claudeCodeSpawner(
  onStderr: (chunk: string) => void,
  passes: readonly { revoke(): void }[] = [],
): (options: ClaudeSdkSpawnOptions) => AgentProcess {
  return (options) => {
    // The program's model gateway pass ends when the program ends (launch.ts).
    const child = launchAgentProgram(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      signal: options.signal,
      passes,
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', onStderr);
    return child;
  };
}
