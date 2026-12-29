import type { Provider } from '@sink/shared';
import { SinkButton } from '../primitives';

/**
 * Settings → Server Stats' one line about the own servers that have no tab because their Server Stats is Off
 * (LOCAL-MODELS.md "Rows"). The switches themselves are only on the servers' cards in Settings → Providers.
 */
export function ServerStatsOff({
  providers,
  onOpenProviders,
}: {
  providers: readonly Provider[];
  onOpenProviders: () => void;
}) {
  const own = providers.filter((p) => p.type === 'own');
  const off = own.filter((p) => !p.stats);
  if (own.length && !off.length) return null;
  const line = { fontSize: 13, color: 'var(--text-3)', overflowWrap: 'anywhere' } as const;
  const names = off.map((p) => p.name).join(', ');
  // Nothing else to show then, so the way to Providers is a button, not a word in a line.
  if (off.length === own.length)
    return (
      <div
        data-sink-stats-off
        style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
      >
        <span style={line}>
          {own.length
            ? `Server Stats is off for all your servers: ${names}. Turn it on in Providers.`
            : 'You have no servers of your own yet. Add one in Providers.'}
        </span>
        <SinkButton
          kind="secondary"
          surface="panel"
          size="S"
          label="Open Providers"
          onClick={onOpenProviders}
        />
      </div>
    );
  return (
    <div data-sink-stats-off style={line}>
      {`Off: ${names}. `}
      <button
        type="button"
        onClick={onOpenProviders}
        style={{
          padding: 0,
          border: 0,
          background: 'none',
          font: 'inherit',
          color: 'var(--code-name)',
          textDecoration: 'underline',
          cursor: 'pointer',
        }}
      >
        Turn on in Providers
      </button>
    </div>
  );
}
