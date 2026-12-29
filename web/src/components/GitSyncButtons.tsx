// Fetch, Pull and Push at the top of the Git Panel (GIT.md "Remotes").
import type { GitStatusResponse } from '@sink/shared';
import { SinkIconButton, SinkSign, SinkTooltip } from './primitives';

export function GitSyncButtons({
  status,
  busyAction,
  onFetch,
  onPull,
  onPush,
}: {
  status: GitStatusResponse;
  busyAction: string | null;
  onFetch: () => void;
  onPull: () => void;
  onPush: () => void;
}) {
  // A grayed-out Fetch, Pull or Push always says why (GIT.md "Remotes"; APP-BASICS.md: a command that can't be used says why).
  const reason =
    status.remotes.length === 0
      ? 'Add a remote first.'
      : busyAction
        ? `Wait for ${busyAction} to finish.`
        : undefined;
  const pullReason =
    status.remotes.length > 0 && !status.upstream
      ? 'Push first to create a remote branch.'
      : reason;
  const pullLabel = status.behind > 0 ? `Pull (${status.behind} behind)` : 'Pull';
  const pushLabel = status.ahead > 0 ? `Push (${status.ahead} ahead)` : 'Push';
  return (
    <>
      <SinkTooltip label={reason ?? 'Fetch'}>
        <SinkIconButton
          icon="retry"
          size="S"
          label="Fetch"
          disabled={Boolean(reason)}
          onClick={onFetch}
        />
      </SinkTooltip>
      <SinkTooltip label={pullReason ?? pullLabel}>
        <SinkIconButton
          icon="arrowDown"
          size="S"
          label={pullLabel}
          disabled={Boolean(pullReason)}
          onClick={onPull}
          {...waiting(status.behind)}
        />
      </SinkTooltip>
      <SinkTooltip label={reason ?? pushLabel}>
        <SinkIconButton
          icon="arrowUp"
          size="S"
          label={pushLabel}
          disabled={Boolean(reason)}
          onClick={onPush}
          {...waiting(status.ahead)}
        />
      </SinkTooltip>
    </>
  );
}

/** The number of commits waiting, next to the arrow; nothing when there are none. */
function waiting(count: number) {
  if (count <= 0) return {};
  return {
    badge: (
      <SinkSign kind="count" text={count > 99 ? '99+' : String(count)} color="var(--text-1)" />
    ),
    style: { width: 'auto', paddingRight: 4 },
  };
}
