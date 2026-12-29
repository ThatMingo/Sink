import { modelDisplayName } from '@sink/shared';

/** Says which subagent a step or a text is of. */
export function SubagentTag({ name }: { name: string }) {
  return (
    <span
      style={{
        flexShrink: 0,
        height: 20,
        boxSizing: 'border-box',
        padding: '0 6px',
        borderRadius: 'var(--radius-6)',
        background: 'var(--surface-3)',
        fontSize: 12,
        fontWeight: 600,
        lineHeight: '20px',
        color: 'var(--text-2)',
        whiteSpace: 'nowrap',
        display: 'inline-flex',
        alignItems: 'center',
      }}
    >
      {name}
    </span>
  );
}

/** The model a subagent runs on, in its row; nothing until the harness has said it.
 * Where the row is narrow it gives way to what the subagent does (global.css): its page and its card say it too. */
export function SubagentModel({ model }: { model: string | null | undefined }) {
  if (!model) return null;
  const name = modelDisplayName(model);
  return (
    <span data-subagent-model="" className="sink-subagent-row-model" title={name}>
      · {name}
    </span>
  );
}
