import type { HarnessStatus } from '@sink/shared';

/** What the Chat place shows while dsh is the chosen harness. */
export type DshPageState = 'unavailable' | 'opening' | 'failed' | 'closed' | 'shown';

/**
 * `startedUrl` is the address the last start answered; `wasRunning` says that Sink has seen that
 * process run since, so its absence now means that it was closed.
 */
export function dshPageState(params: {
  status: HarnessStatus | undefined;
  startedUrl: string | null;
  opening: boolean;
  error: string | null;
  wasRunning: boolean;
}): DshPageState {
  if (params.status && params.status.connectionState !== 'connected') return 'unavailable';
  if (params.opening) return 'opening';
  if (params.error) return 'failed';
  if (!params.startedUrl) return 'opening';
  const runs = (params.status?.runningProcesses.length ?? 0) > 0;
  return params.wasRunning && !runs ? 'closed' : 'shown';
}
