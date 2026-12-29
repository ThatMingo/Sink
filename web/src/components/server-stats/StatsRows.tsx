import { Fragment, useState, type ReactNode } from 'react';
import {
  fieldNumber,
  formatFieldValue,
  rowReading,
  rowValue,
  type StatsActivityState,
  type StatsRow,
  type StatsStyle,
} from '@sink/shared';
import { SinkIcon } from '../primitives';
import { GRAPH_WINDOW_MS, type Fields, type StatsSample } from '../../lib/server-stats';

/** The empty part of a Bar, Gauge or Graph: visible on every surface it is drawn on. */
const TRACK = 'color-mix(in srgb, var(--text-3) 28%, transparent)';
const LEVEL_COLOR = {
  normal: 'var(--text-2)',
  warning: 'var(--warning)',
  failed: 'var(--failed)',
} as const;
const TEXT_COLOR: Record<string, string> = {
  'text-1': 'var(--text-1)',
  connected: 'var(--connected)',
  warning: 'var(--warning)',
  failed: 'var(--failed)',
  'code-name': 'var(--code-name)',
  'text-3': 'var(--text-3)',
};

/** A text value that breaks into lines instead of taking the row's name's room. */
const BREAKS = { minWidth: 0, overflowWrap: 'anywhere', textAlign: 'right' } as const;
/** A number never breaks. */
const WHOLE = { flexShrink: 0, whiteSpace: 'nowrap' } as const;

const filled = (extras: StatsRow['extras']) => extras.filter((e) => e.field !== '');

function Bar({
  value,
  max,
  marker,
  color,
}: {
  value?: number;
  max?: number;
  marker?: number;
  color: string;
}) {
  const part = value !== undefined && max ? Math.max(0, Math.min(1, value / max)) : 0;
  const markerPart = marker !== undefined && max ? Math.max(0, Math.min(1, marker / max)) : null;
  return (
    <div
      style={{
        position: 'relative',
        height: 6,
        borderRadius: 3,
        background: TRACK,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          width: `${part * 100}%`,
          background: color,
          borderRadius: 3,
        }}
      />
      {markerPart !== null ? (
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `calc(${markerPart * 100}% - 1px)`,
            width: 2,
            background: 'var(--text-1)',
            opacity: 0.7,
          }}
        />
      ) : null}
    </div>
  );
}

function Gauge({
  value,
  max,
  marker,
  color,
}: {
  value?: number;
  max?: number;
  marker?: number;
  color: string;
}) {
  const part = value !== undefined && max ? Math.max(0, Math.min(1, value / max)) : 0;
  const r = 20;
  const arc = (p: number) => {
    const a = Math.PI * (1 - p);
    return `${24 + r * Math.cos(a)} ${26 - r * Math.sin(a)}`;
  };
  const markerPart = marker !== undefined && max ? Math.max(0, Math.min(1, marker / max)) : null;
  return (
    <svg width={48} height={30} viewBox="0 0 48 30" aria-hidden style={{ flexShrink: 0 }}>
      <path
        d={`M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(1)}`}
        stroke={TRACK}
        strokeWidth={5}
        fill="none"
        strokeLinecap="round"
      />
      {part > 0 ? (
        <path
          d={`M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(part)}`}
          stroke={color}
          strokeWidth={5}
          fill="none"
          strokeLinecap="round"
        />
      ) : null}
      {markerPart !== null ? (
        <circle
          cx={arc(markerPart).split(' ')[0]}
          cy={arc(markerPart).split(' ')[1]}
          r={2}
          fill="var(--text-1)"
        />
      ) : null}
    </svg>
  );
}

function Graph({
  row,
  history,
  max,
  marker,
  color,
}: {
  row: StatsRow;
  history: StatsSample[];
  max?: number;
  marker?: number;
  color: string;
}) {
  const now = Date.now();
  const points = history
    .map((s) => ({ t: s.t, v: rowValue(row, s.fields) }))
    .filter(
      (p): p is { t: number; v: number } => typeof p.v === 'number' && now - p.t <= GRAPH_WINDOW_MS,
    );
  const top = max ?? Math.max(1, ...points.map((p) => p.v));
  const w = 200;
  const h = 32;
  const x = (t: number) => w - ((now - t) / GRAPH_WINDOW_MS) * w;
  const y = (v: number) => h - 2 - Math.max(0, Math.min(1, v / top)) * (h - 4);
  return (
    <svg
      width="100%"
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden
      style={{ display: 'block' }}
    >
      <rect x={0} y={0} width={w} height={h} rx={4} fill={TRACK} opacity={0.5} />
      {marker !== undefined ? (
        <line
          x1={0}
          x2={w}
          y1={y(marker)}
          y2={y(marker)}
          stroke="var(--text-3)"
          strokeDasharray="3 3"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      {points.length > 1 ? (
        <polyline
          points={points.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}

/** An Activity row's state: the one matching the value, or a plain one for a text no state is made for. */
export function activityState(row: StatsRow, text: string): StatsActivityState {
  const states = row.activity?.states ?? [];
  return (
    states.find((s) => s.text === text) ?? {
      text,
      label: text,
      color: 'text-1',
      icon: 'dot',
      extras: [],
    }
  );
}

/** What an Activity row shows now: the state, its progress and its values (a value the server doesn't report is left out). */
export function activityReading(row: StatsRow, fields: Fields | undefined) {
  const value = rowValue(row, fields);
  if (!fields || value === undefined) return null;
  const state = activityState(row, String(value));
  const done = state.progress ? fieldNumber(fields, state.progress.field) : undefined;
  const total = state.progress ? fieldNumber(fields, state.progress.maxField) : undefined;
  const progress =
    done !== undefined && total !== undefined && total > 0
      ? Math.max(0, Math.min(1, done / total))
      : null;
  const parts: string[] = [];
  // The bar's share in words; what the two fields count is the server's own, so the user adds it as a value if wanted.
  if (progress !== null) parts.push(`${Math.floor(progress * 100)}%`);
  for (const e of state.extras) {
    const v = rowValue({ value: { field: e.field } }, fields);
    if (v === undefined) continue;
    parts.push(`${e.prefix ?? ''}${formatFieldValue(e.field, v, e.format)}${e.suffix ?? ''}`);
  }
  return { state, progress, parts };
}

/** The sign before an Activity state's words: a still dot, a pulsing dot or a spinner, in the state's color. */
function ActivitySign({ state }: { state: StatsActivityState }) {
  const color = TEXT_COLOR[state.color] ?? 'var(--text-1)';
  if (state.icon === 'spin') return <SinkIcon icon="spin" size={12} color={color} spin />;
  return (
    <span
      data-sink-activity-sign={state.icon}
      className={state.icon === 'pulse' ? 'sink-pulse' : undefined}
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        background: color,
        flexShrink: 0,
        display: 'inline-block',
      }}
    />
  );
}

/** Style Activity: the live state like a model server's dashboard (sign, words, values, progress bar). */
function ActivityView({
  row,
  fields,
  compact,
  phone,
}: {
  row: StatsRow;
  fields: Fields | undefined;
  compact?: boolean;
  phone?: boolean;
}) {
  const a = activityReading(row, fields);
  if (!a) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: compact ? 12 : 13,
          minWidth: 0,
        }}
      >
        <span
          style={{
            flex: 1,
            minWidth: 0,
            color: 'var(--text-2)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {row.name || 'Unnamed row'}
        </span>
        <span
          data-sink-stats-value
          style={{ color: fields ? 'var(--text-3)' : 'var(--text-1)', fontWeight: 600 }}
        >
          {fields ? 'not available' : '—'}
        </span>
      </div>
    );
  }
  const color = TEXT_COLOR[a.state.color] ?? 'var(--text-1)';
  return (
    <div
      data-sink-activity={a.state.text}
      style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: compact ? 12 : 13,
          minWidth: 0,
          flexWrap: 'wrap',
          rowGap: 2,
        }}
      >
        <span
          // As wide as its words: values that don't fit beside them go to the next line, never over them.
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            flex: '1 1 auto',
            minWidth: 0,
          }}
        >
          <ActivitySign state={a.state} />
          <span
            data-sink-activity-words
            style={{
              color,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: phone ? undefined : 'nowrap',
            }}
          >
            {a.state.label || a.state.text}
          </span>
        </span>
        {a.parts.length ? (
          <span
            data-sink-activity-values
            style={{
              color: 'var(--text-3)',
              fontVariantNumeric: 'tabular-nums',
              textAlign: phone ? 'left' : 'right',
              marginLeft: phone ? undefined : 'auto',
              minWidth: 0,
              overflowWrap: 'anywhere',
              flexBasis: phone ? '100%' : undefined,
            }}
          >
            {a.parts.join(' · ')}
          </span>
        ) : null}
      </div>
      {a.progress !== null ? (
        <div
          data-sink-activity-progress
          style={{
            position: 'relative',
            height: 6,
            borderRadius: 3,
            background: TRACK,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              width: `${a.progress * 100}%`,
              background: color,
              borderRadius: 3,
              transition: 'width 300ms linear',
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** One row, drawn in a given style (Settings → Server Stats draws a row in each style). */
export function StatsRowView({
  row,
  fields,
  history,
  style,
  compact,
  phone,
}: {
  row: StatsRow;
  fields: Fields | undefined;
  history: StatsSample[];
  style?: StatsStyle;
  compact?: boolean;
  phone?: boolean;
}) {
  const drawn = style ?? row.style;
  if (drawn === 'activity')
    return <ActivityView row={row} fields={fields} compact={compact} phone={phone} />;
  const r = rowReading(row, fields);
  const color = LEVEL_COLOR[r.level];
  const textName = row.textAsName && typeof r.value === 'string' ? r.value : null;
  // Next to a text, such as a model's name, the row's name keeps its room (up to 40%) and the text breaks into lines;
  // next to numbers, which are short, a long name is the one to be cut.
  const textValue = !textName && typeof r.value === 'string';
  const textExtras = filled(row.extras).some(
    (e) => fields !== undefined && typeof fields[e.field] !== 'number',
  );
  const besideText = textValue || textExtras;
  const label: ReactNode = textName ? (
    <span style={{ color: TEXT_COLOR[row.textColors?.[textName] ?? 'text-1'], fontWeight: 600 }}>
      {textName}
    </span>
  ) : (
    <span style={{ color: 'var(--text-2)' }}>{row.name || 'Unnamed row'}</span>
  );
  const valueText = textName ? null : (
    <span
      data-sink-stats-value
      style={{
        color: r.value === undefined && fields ? 'var(--text-3)' : 'var(--text-1)',
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
        ...(textValue ? BREAKS : WHOLE),
        // The name stops at 40% beside a text; what follows it still ends at the row's right edge.
        marginLeft: besideText && !r.extras.length ? 'auto' : undefined,
      }}
    >
      {r.text}
    </span>
  );
  const extras = r.extras.length ? (
    <span
      data-sink-stats-extras
      style={{
        color: 'var(--text-3)',
        fontVariantNumeric: 'tabular-nums',
        // Several numbers go under each other before the row's name is cut; each stays whole.
        ...(textExtras ? BREAKS : { flex: '0 1000000 auto', textAlign: 'right' }),
        marginLeft: besideText ? 'auto' : undefined,
      }}
    >
      {r.extras.map((text, i) => (
        // The dot stays with the value before it when the next one goes on to a new line.
        <Fragment key={i}>
          <span style={textExtras ? undefined : WHOLE}>
            {text}
            {i < r.extras.length - 1 ? ' ·' : ''}
          </span>{' '}
        </Fragment>
      ))}
    </span>
  ) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: phone ? '3px 8px' : 8,
          fontSize: compact ? 12 : 13,
          minWidth: 0,
          flexWrap: phone ? 'wrap' : undefined,
        }}
      >
        <span
          data-sink-stats-name
          style={{
            flex: phone || (extras && !besideText) ? '1 1 auto' : besideText ? '1 0 auto' : 1,
            maxWidth: besideText && !phone ? '40%' : undefined,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: phone ? undefined : 'nowrap',
          }}
        >
          {label}
        </span>
        {extras}
        {valueText}
        {drawn === 'gauge' ? (
          <Gauge value={r.numeric} max={r.max} marker={r.marker} color={color} />
        ) : null}
      </div>
      {drawn === 'bar' ? (
        <Bar value={r.numeric} max={r.max} marker={r.marker} color={color} />
      ) : null}
      {drawn === 'graph' ? (
        <Graph row={row} history={history} max={r.max} marker={r.marker} color={color} />
      ) : null}
    </div>
  );
}

/**
 * The Server Stats rows: the Panel and Settings → Server Stats' live preview draw them the same way. In the preview a
 * click chooses a row and a drag reorders the rows.
 */
export function StatsRows({
  rows,
  fields,
  history,
  selectedId,
  onSelect,
  onReorder,
  footer,
  phone,
}: {
  rows: StatsRow[];
  fields: Fields | undefined;
  history: StatsSample[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onReorder?: (fromId: string, toId: string) => void;
  footer?: ReactNode;
  phone?: boolean;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? 20 : 2 }}>
      {rows.map((row) => (
        <div
          key={row.id}
          data-sink-stats-row={row.id}
          role={onSelect ? 'button' : undefined}
          tabIndex={onSelect ? 0 : undefined}
          aria-pressed={onSelect ? selectedId === row.id : undefined}
          aria-label={onSelect ? `Edit row ${row.name}` : undefined}
          draggable={Boolean(onReorder)}
          onClick={onSelect ? () => onSelect(row.id) : undefined}
          onKeyDown={
            onSelect
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(row.id);
                  }
                }
              : undefined
          }
          onDragStart={
            onReorder
              ? (e) => {
                  setDragging(row.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', row.id);
                }
              : undefined
          }
          onDragOver={
            onReorder
              ? (e) => {
                  if (dragging && dragging !== row.id) {
                    e.preventDefault();
                    setOver(row.id);
                  }
                }
              : undefined
          }
          onDragLeave={onReorder ? () => setOver((o) => (o === row.id ? null : o)) : undefined}
          onDrop={
            onReorder
              ? (e) => {
                  e.preventDefault();
                  if (dragging && dragging !== row.id) onReorder(dragging, row.id);
                  setDragging(null);
                  setOver(null);
                }
              : undefined
          }
          onDragEnd={
            onReorder
              ? () => {
                  setDragging(null);
                  setOver(null);
                }
              : undefined
          }
          style={{
            padding: phone ? 0 : '7px 10px',
            borderRadius: 'var(--radius-8, 8px)',
            cursor: onSelect ? 'pointer' : undefined,
            background: selectedId === row.id ? 'var(--surface-5)' : 'transparent',
            boxShadow:
              over === row.id
                ? 'inset 0 2px 0 var(--text-1)'
                : selectedId === row.id
                  ? 'inset 0 0 0 1px var(--outline-focus)'
                  : undefined,
            opacity: dragging === row.id ? 0.5 : 1,
          }}
        >
          <StatsRowView row={row} fields={fields} history={history} phone={phone} />
        </div>
      ))}
      {footer}
    </div>
  );
}

/**
 * LOCAL-MODELS.md "Server Stats": while a chat on the server's models compacts its context, Server Stats says so above
 * the rows and names the chat.
 */
export function StatsCompacting({ names }: { names: string }) {
  return (
    <div
      data-sink-stats-compacting
      title={`Compacting · ${names}`}
      style={{
        padding: '0 10px',
        fontSize: 13,
        fontWeight: 600,
        color: 'var(--warning)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
    >
      {`Compacting · ${names}`}
    </div>
  );
}
