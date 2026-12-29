import type { PlanChecklistItem } from '@sink/shared';
import { SinkIcon } from './primitives';

export function SinkChecklist({ items, harness }: { items: PlanChecklistItem[]; harness: string }) {
  return (
    <div
      role="list"
      style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 14, lineHeight: 1.5 }}
    >
      {items.map((item, i) => {
        const over = item.status === 'completed' || item.status === 'cancelled';
        const doing = item.status === 'in_progress';
        return (
          <div
            key={item.id ?? i}
            role="listitem"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '6px 8px',
              borderRadius: 'var(--radius-10)',
              background: doing ? 'var(--surface-3)' : undefined,
            }}
          >
            <span
              style={{ display: 'inline-flex', flexShrink: 0, width: 16, height: 16, marginTop: 3 }}
            >
              {over ? (
                <span
                  role="img"
                  aria-label={item.status === 'cancelled' ? 'Cancelled' : 'Done'}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: '50%',
                    background: 'var(--surface-4)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <SinkIcon
                    icon={item.status === 'cancelled' ? 'x' : 'check'}
                    size={12}
                    color="var(--text-3)"
                  />
                </span>
              ) : doing ? (
                <span role="img" aria-label="In progress" style={{ display: 'inline-flex' }}>
                  <SinkIcon icon="spin" size={16} color={harness} spin />
                </span>
              ) : (
                <span
                  role="img"
                  aria-label="To do"
                  style={{
                    width: 16,
                    height: 16,
                    boxSizing: 'border-box',
                    borderRadius: '50%',
                    border: '2px solid var(--text-4)',
                  }}
                />
              )}
            </span>
            <span
              style={{
                minWidth: 0,
                overflowWrap: 'anywhere',
                color: over ? 'var(--text-3)' : doing ? 'var(--text-1)' : 'var(--text-2)',
                fontWeight: doing ? 600 : undefined,
                textDecoration: over ? 'line-through' : undefined,
              }}
            >
              {item.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
