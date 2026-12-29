import type { TestExecutionInfo } from '@sink/shared';

/**
 * Applies the HTTP reply of "start tests" without undoing newer live updates.
 * A fast command can finish (and its `test_updated` event arrive over the
 * WebSocket) before the HTTP reply is handled; that reply still says
 * "running", so applying it blindly left the panel stuck on "running".
 */
export function applyStartedTest(
  current: TestExecutionInfo | null,
  started: TestExecutionInfo,
): TestExecutionInfo {
  if (current && current.id === started.id && current.state !== 'running') return current;
  return started;
}

/**
 * Adds the `$ command` header for a newly started run without wiping output
 * that already arrived over the WebSocket before the HTTP reply.
 */
export function withRunHeader(existing: string | undefined, command: string): string {
  return `$ ${command}\n${existing ?? ''}`;
}
