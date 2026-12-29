import { Fragment } from 'react';
import type { GitRemoteInfo } from '@sink/shared';
import { SinkButton, SinkTreeRow } from './primitives';

/** The Git Panel's remotes. One on GitHub that agents may not use yet says so and offers Allow agents (GIT.md). */
export function GitRemoteRows({
  remotes,
  onChange,
  onRemove,
  onAllowAgents,
}: {
  remotes: GitRemoteInfo[];
  onChange: (remote: GitRemoteInfo) => void;
  onRemove: (remote: GitRemoteInfo) => void;
  onAllowAgents: (remote: GitRemoteInfo) => void;
}) {
  return remotes.map((r) => (
    <Fragment key={r.name}>
      <SinkTreeRow
        icon="branch"
        label={r.name}
        detail={r.url}
        actions={[
          { icon: 'pencil', label: 'Change address', onClick: () => onChange(r) },
          { icon: 'trash', label: 'Remove remote', onClick: () => onRemove(r) },
        ]}
      />
      {r.agents === false ? (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            // Under the remote's name, past the row's arrow and icon.
            padding: '0 10px 6px 49px',
            fontSize: 12,
            color: 'var(--text-3)',
          }}
        >
          Agents can't push here yet.
          <SinkButton
            kind="secondary"
            size="S"
            label="Allow agents"
            onClick={() => onAllowAgents(r)}
          />
        </div>
      ) : null}
    </Fragment>
  ));
}
