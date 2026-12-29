// Settings → Models: the model limits table (PROVIDERS.md "Model limits"), the same for every provider's models.
import type { ModelAbilities as ReportedAbilities, ModelLimits } from '@sink/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ABILITY_COLUMNS, ModelAbilities, type ModelAbilitiesPatch } from './ModelAbilities';
import '../../styles/model-limits-table.css';

export type ModelLimitField = 'contextWindow' | 'maxOutputTokens' | 'autoCompactWindow';

/** One chat model's row. */
export interface ModelLimitRow {
  id: string;
  name: string;
  /** Whose model it is: the provider's name. */
  tag: string;
  note?: string;
  title?: string;
  /** The numbers the user typed. */
  typed: ModelLimits;
  /** What is used without a typed number, and where it comes from ("Reported by Home box"). */
  base: Partial<Record<ModelLimitField, { value: number; source: string }>>;
  /** What its provider's list says it can do, used where the user set nothing. */
  reported?: ReportedAbilities;
}

const MODEL_LIMIT_COLUMNS: ReadonlyArray<{
  field: ModelLimitField;
  label: string;
  placeholder: string;
}> = [
  { field: 'contextWindow', label: 'Context window', placeholder: 'e.g. 262144' },
  { field: 'maxOutputTokens', label: 'Max output', placeholder: 'e.g. 65536' },
  { field: 'autoCompactWindow', label: 'Auto-compact', placeholder: 'e.g. 131072' },
];

export function formatLimitNumber(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n) || n <= 0) return '—';
  return Math.round(n).toLocaleString('en-US');
}

/**
 * The model limits table of Settings → Models (PROVIDERS.md "Model limits"): one row per chat model, each number
 * changed by clicking it, **Reset** back to what is used without the user's numbers.
 */
export function ModelLimitsTable({
  id,
  rows,
  hiddenNonChatCount = 0,
  empty,
  footer,
  resetTitle,
  highlighted,
  onEditingChange,
  onSet,
  onSetAbilities,
  onReset,
}: {
  id?: string;
  rows: ModelLimitRow[];
  hiddenNonChatCount?: number;
  empty: ReactNode;
  footer?: ReactNode;
  resetTitle: string;
  highlighted: boolean;
  onEditingChange: (editing: boolean) => void;
  onSet: (row: ModelLimitRow, field: ModelLimitField, value: number | null) => Promise<void>;
  /** What the model can do (Thinks, Levels, Sees images). */
  onSetAbilities: (row: ModelLimitRow, patch: ModelAbilitiesPatch) => Promise<void>;
  onReset: (row: ModelLimitRow) => Promise<void>;
}) {
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    field: ModelLimitField;
  } | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [hoveredRowId, setHoveredRowId] = useState<string | null>(null);
  const [hoveredCellKey, setHoveredCellKey] = useState<string | null>(null);
  const [hoveredResetId, setHoveredResetId] = useState<string | null>(null);
  const cancelBlurRef = useRef(false);

  useEffect(() => {
    onEditingChange(editingCell !== null);
    return () => onEditingChange(false);
  }, [editingCell, onEditingChange]);

  const beginEdit = (rowId: string, field: ModelLimitField, currentVal: number | undefined) => {
    cancelBlurRef.current = false;
    setEditingCell({ rowId, field });
    setDraftValue(currentVal !== undefined ? String(currentVal) : '');
  };

  const cancelEdit = () => {
    cancelBlurRef.current = true;
    setEditingCell(null);
    setDraftValue('');
  };

  const commitEdit = async (row: ModelLimitRow, field: ModelLimitField) => {
    if (cancelBlurRef.current) {
      cancelBlurRef.current = false;
      return;
    }
    const raw = draftValue.replace(/[,\s_]/g, '').trim();
    setEditingCell(null);
    setDraftValue('');
    const prevTyped = row.typed[field];
    if (raw === '') {
      if (prevTyped === undefined) return;
      await onSet(row, field, null);
      return;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    if (prevTyped === parsed) return;
    await onSet(row, field, parsed);
  };

  return (
    <div
      id={id}
      className="sink-model-limits"
      style={{
        flexShrink: 0,
        margin: '4px 4px 6px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        borderRadius: 'var(--radius-16)',
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
        padding: highlighted ? 4 : 0,
        minWidth: 0,
      }}
    >
      {rows.length === 0 ? (
        <div
          style={{
            background: 'var(--surface-3)',
            borderRadius: 'var(--radius-16)',
            padding: '12px 14px',
            fontSize: 13,
            color: 'var(--text-3)',
          }}
        >
          {empty}
        </div>
      ) : (
        <>
          {/* Column Header */}
          <div
            className="sink-model-limits-grid"
            style={{
              padding: '2px 12px',
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--text-3)',
              alignItems: 'center',
            }}
          >
            <span>Model</span>
            {ABILITY_COLUMNS.map((name) => (
              <span key={name} className="sink-model-ability-heading">
                {name}
              </span>
            ))}
            {MODEL_LIMIT_COLUMNS.map((col) => (
              <span key={col.field} style={{ textAlign: 'right' }}>
                {col.label}
              </span>
            ))}
            <span />
          </div>

          {/* Canonical Model Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {rows.map((row) => {
              const hasAnyOverride = Object.values(row.typed).some((v) => v !== undefined);
              const isRowHovered = hoveredRowId === row.id;
              return (
                <div
                  key={row.id}
                  data-sink-model-row={row.name}
                  className="sink-model-limits-grid"
                  onMouseEnter={() => setHoveredRowId(row.id)}
                  onMouseLeave={() => setHoveredRowId((cur) => (cur === row.id ? null : cur))}
                  style={{
                    background: isRowHovered ? 'var(--surface-4)' : 'var(--surface-3)',
                    borderRadius: 'var(--radius-14)',
                    padding: '9px 12px',
                    alignItems: 'center',
                    transition: 'background 120ms ease',
                    minWidth: 0,
                  }}
                >
                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span
                      title={row.title ?? row.name}
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--text-1)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {row.name}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          flexShrink: 0,
                          height: 17,
                          padding: '0 6px',
                          borderRadius: 'var(--radius-6)',
                          background: isRowHovered ? 'var(--surface-3)' : 'var(--surface-2)',
                          fontSize: 10,
                          fontWeight: 600,
                          lineHeight: '17px',
                          color: 'var(--text-3)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {row.tag}
                      </span>
                      {row.note ? (
                        <span
                          style={{
                            fontSize: 11,
                            color: 'var(--text-3)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {row.note}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <ModelAbilities
                    model={row.name}
                    typed={row.typed}
                    reported={row.reported}
                    provider={row.tag}
                    onChange={(patch) => void onSetAbilities(row, patch)}
                  />

                  {MODEL_LIMIT_COLUMNS.map((col) => {
                    const overrideVal = row.typed[col.field];
                    const isOverridden = overrideVal !== undefined;
                    const base = row.base[col.field];
                    const effectiveVal = overrideVal ?? base?.value;
                    const isEditing =
                      editingCell?.rowId === row.id && editingCell?.field === col.field;
                    const cellKey = `${row.id}:${col.field}`;
                    const isCellHovered = hoveredCellKey === cellKey;

                    if (isEditing) {
                      return (
                        <input
                          key={col.field}
                          type="text"
                          inputMode="numeric"
                          autoFocus
                          aria-label={`${row.name} ${col.label}`}
                          placeholder={col.placeholder}
                          value={draftValue}
                          onChange={(e) => setDraftValue(e.target.value)}
                          onBlur={() => void commitEdit(row, col.field)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitEdit(row, col.field);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              cancelEdit();
                            }
                          }}
                          style={{
                            width: '100%',
                            height: 28,
                            boxSizing: 'border-box',
                            padding: '0 8px',
                            border: 'none',
                            outline: 'none',
                            borderRadius: 'var(--radius-8)',
                            background: 'var(--surface-1)',
                            boxShadow: 'inset 0 0 0 2px var(--outline-focus)',
                            color: 'var(--text-1)',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12,
                            textAlign: 'right',
                          }}
                        />
                      );
                    }

                    const baseSource = base
                      ? `${base.source}: ${formatLimitNumber(base.value)}`
                      : null;

                    const cellTooltip = isOverridden
                      ? `Custom override: ${formatLimitNumber(overrideVal)}${
                          baseSource ? ` (${baseSource})` : ''
                        } · Click to edit, clear to reset`
                      : baseSource
                        ? `${baseSource} · Click to edit`
                        : 'Not set · Click to edit';

                    return (
                      <button
                        key={col.field}
                        type="button"
                        title={cellTooltip}
                        onMouseEnter={() => setHoveredCellKey(cellKey)}
                        onMouseLeave={() =>
                          setHoveredCellKey((cur) => (cur === cellKey ? null : cur))
                        }
                        onClick={() => beginEdit(row.id, col.field, effectiveVal)}
                        style={{
                          width: '100%',
                          height: 28,
                          boxSizing: 'border-box',
                          padding: '0 8px',
                          border: 'none',
                          borderRadius: 'var(--radius-8)',
                          background: isCellHovered
                            ? 'var(--surface-5)'
                            : isRowHovered
                              ? 'var(--surface-3)'
                              : 'var(--surface-2)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'flex-end',
                          gap: 5,
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          fontWeight: isOverridden ? 600 : 400,
                          color: isOverridden
                            ? 'var(--text-1)'
                            : effectiveVal !== undefined
                              ? 'var(--text-2)'
                              : 'var(--text-4)',
                          cursor: 'text',
                        }}
                      >
                        {isOverridden ? (
                          <span
                            aria-hidden="true"
                            style={{
                              width: 5,
                              height: 5,
                              borderRadius: '50%',
                              background: 'var(--accent)',
                              flexShrink: 0,
                            }}
                          />
                        ) : null}
                        <span>{formatLimitNumber(effectiveVal)}</span>
                      </button>
                    );
                  })}

                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    {hasAnyOverride ? (
                      <button
                        type="button"
                        title={resetTitle}
                        onMouseEnter={() => setHoveredResetId(row.id)}
                        onMouseLeave={() =>
                          setHoveredResetId((cur) => (cur === row.id ? null : cur))
                        }
                        onClick={() => void onReset(row)}
                        style={{
                          height: 24,
                          padding: '0 10px',
                          border: 'none',
                          borderRadius: 'var(--radius-pill)',
                          background:
                            hoveredResetId === row.id
                              ? 'var(--surface-5)'
                              : isRowHovered
                                ? 'var(--surface-3)'
                                : 'var(--surface-4)',
                          color: 'var(--text-2)',
                          fontFamily: 'var(--font-sans)',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {hiddenNonChatCount > 0 ? (
        <span style={{ margin: '2px 6px 0', fontSize: 12, color: 'var(--text-3)' }}>
          {hiddenNonChatCount} non-chat {hiddenNonChatCount === 1 ? 'model' : 'models'} hidden
        </span>
      ) : null}

      {footer ? (
        <p
          style={{
            margin: '2px 6px 6px',
            fontSize: 12,
            lineHeight: 1.5,
            color: 'var(--text-3)',
          }}
        >
          {footer}
        </p>
      ) : null}
    </div>
  );
}
