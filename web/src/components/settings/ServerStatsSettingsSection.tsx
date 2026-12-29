import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MAX_STATS_ROWS,
  STATS_FORMATS,
  STATS_STYLES,
  needsTotal,
  readyMadeRows,
  statsServers,
  type SinkSettings,
  type StatsActivityIcon,
  type StatsActivityState,
  type StatsFormat,
  type StatsRow,
  type StatsTextColor,
  type UpdateSettingsRequest,
} from '@sink/shared';
import { serverStateTitle, useServerStats } from '../../lib/server-stats';
import { statsFieldList, type StatsField } from '../../lib/stats-field-list';
import { StatsFieldInput } from './StatsFieldInput';
import { ServerStatsNumbers } from './ServerStatsNumbers';
import { ServerStatsOff } from './ServerStatsOff';
import { SinkButton, SinkCheckbox, SinkIconButton, SinkTabs, SinkTextField } from '../primitives';
import { StatsRowView, StatsRows } from '../server-stats/StatsRows';
import { StatsNotice } from '../server-stats/ServerStatsPanel';
import { saveSetting } from '../../lib/save-setting';
import '../../styles/server-stats-settings.css';

export const SERVER_STATS_SEARCH_ITEMS = [
  {
    id: 'server-stats-rows',
    section: 'server-stats' as const,
    label: 'Server Stats rows (live preview)',
    keywords: 'stats rows bar gauge graph format scale metrics prometheus ollama json server stats',
  },
];

const TEXT_COLORS: Array<{ id: StatsTextColor; label: string; css: string }> = [
  { id: 'text-1', label: 'Normal', css: 'var(--text-1)' },
  { id: 'connected', label: 'Green', css: 'var(--connected)' },
  { id: 'warning', label: 'Amber', css: 'var(--warning)' },
  { id: 'failed', label: 'Red', css: 'var(--failed)' },
  { id: 'code-name', label: 'Blue', css: 'var(--code-name)' },
  { id: 'text-3', label: 'Gray', css: 'var(--text-3)' },
];

const ACTIVITY_ICONS: Array<{ id: StatsActivityIcon; label: string }> = [
  { id: 'dot', label: 'Dot' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'spin', label: 'Spinner' },
];

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>{title}</span>
      {children}
    </div>
  );
}

/** A checkbox with its words next to it. */
function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <SinkCheckbox label={label} checked={checked} onChange={onChange} />
      <span
        style={{ fontSize: 13, color: 'var(--text-2)', cursor: 'pointer' }}
        onClick={() => onChange(!checked)}
      >
        {label}
      </span>
    </div>
  );
}

/**
 * Style Activity's states: for each state text the value can hold, the words, color and sign it shows, an optional progress
 * bar (a done field of a total field) and up to four values, each with a format and words before and after it.
 */
function ActivityEditor({
  states,
  fields,
  onChange,
}: {
  states: StatsActivityState[];
  fields: StatsField[];
  onChange: (next: StatsActivityState[], now?: boolean) => void;
}) {
  const set = (i: number, patch: Partial<StatsActivityState>, now = false) =>
    onChange(
      states.map((s, j) => (j === i ? { ...s, ...patch } : s)),
      now,
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {states.map((st, i) => (
        <div
          key={i}
          data-sink-activity-state={st.text}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: 8,
            borderRadius: 'var(--radius-8, 8px)',
            background: 'var(--surface-4)',
          }}
        >
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <SinkTextField
              label={`State ${i + 1} text`}
              value={st.text}
              onChange={(v) => set(i, { text: v.slice(0, 80) })}
              mono
              placeholder="state text, such as generating"
              style={{ flex: 1, minWidth: 0 }}
            />
            <SinkTextField
              label={`State ${i + 1} words`}
              value={st.label}
              onChange={(v) => set(i, { label: v.slice(0, 80) })}
              placeholder="what the row shows"
              style={{ flex: 1, minWidth: 0 }}
            />
            <SinkIconButton
              icon="x"
              size="S"
              tone="quiet"
              label={`Remove state ${st.label || i + 1}`}
              onClick={() =>
                onChange(
                  states.filter((_, j) => j !== i),
                  true,
                )
              }
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <SinkTabs
              kind="view"
              surface="panel"
              wrap
              ariaLabel={`Color for ${st.label || st.text}`}
              items={TEXT_COLORS.map((c) => ({
                id: c.id,
                label: c.label,
                text: c.label,
                selected: st.color === c.id,
              }))}
              onSelect={(id) => set(i, { color: id as StatsTextColor }, true)}
            />
            <SinkTabs
              kind="view"
              surface="panel"
              wrap
              ariaLabel={`Sign for ${st.label || st.text}`}
              items={ACTIVITY_ICONS.map((c) => ({
                id: c.id,
                label: c.label,
                text: c.label,
                selected: st.icon === c.id,
              }))}
              onSelect={(id) => set(i, { icon: id as StatsActivityIcon }, true)}
            />
          </div>
          <Check
            label={`Progress bar for ${st.label || st.text}`}
            checked={st.progress !== undefined}
            onChange={(on) =>
              set(i, { progress: on ? { field: '', maxField: '' } : undefined }, true)
            }
          />
          {st.progress ? (
            <>
              <StatsFieldInput
                label={`${st.label || st.text} done field`}
                value={st.progress.field}
                fields={fields}
                onChange={(v) => set(i, { progress: { ...st.progress!, field: v } })}
              />
              <StatsFieldInput
                label={`${st.label || st.text} total field`}
                value={st.progress.maxField}
                fields={fields}
                onChange={(v) => set(i, { progress: { ...st.progress!, maxField: v } })}
              />
            </>
          ) : null}
          {st.extras.map((e, k) => (
            <div
              key={k}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                paddingLeft: 8,
                borderLeft: '2px solid var(--surface-5)',
              }}
            >
              <StatsFieldInput
                label={`${st.label || st.text} value ${k + 1}`}
                value={e.field}
                fields={fields}
                onChange={(v) =>
                  set(i, { extras: st.extras.map((x, j) => (j === k ? { ...x, field: v } : x)) })
                }
              />
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <SinkTabs
                  kind="view"
                  surface="panel"
                  wrap
                  ariaLabel={`${st.label || st.text} value ${k + 1} format`}
                  items={STATS_FORMATS.map((f) => ({
                    id: f.id,
                    label: f.label,
                    text: f.label,
                    selected: e.format === f.id,
                  }))}
                  onSelect={(id) =>
                    set(
                      i,
                      {
                        extras: st.extras.map((x, j) =>
                          j === k ? { ...x, format: id as StatsFormat } : x,
                        ),
                      },
                      true,
                    )
                  }
                />
                <SinkTextField
                  label={`${st.label || st.text} value ${k + 1} before`}
                  value={e.prefix ?? ''}
                  placeholder="before"
                  onChange={(v) =>
                    set(i, {
                      extras: st.extras.map((x, j) =>
                        j === k ? { ...x, prefix: v.slice(0, 20) || undefined } : x,
                      ),
                    })
                  }
                  style={{ width: 80 }}
                />
                <SinkTextField
                  label={`${st.label || st.text} value ${k + 1} after`}
                  value={e.suffix ?? ''}
                  placeholder="after"
                  onChange={(v) =>
                    set(i, {
                      extras: st.extras.map((x, j) =>
                        j === k ? { ...x, suffix: v.slice(0, 20) || undefined } : x,
                      ),
                    })
                  }
                  style={{ flex: 1, minWidth: 110 }}
                />
                <SinkIconButton
                  icon="x"
                  size="S"
                  tone="quiet"
                  label={`Remove ${st.label || st.text} value ${k + 1}`}
                  onClick={() => set(i, { extras: st.extras.filter((_, j) => j !== k) }, true)}
                />
              </div>
            </div>
          ))}
          {st.extras.length < 4 ? (
            <div>
              <SinkButton
                kind="secondary"
                surface="panel"
                size="S"
                icon="plus"
                label={`Add value to ${st.label || st.text}`}
                onClick={() =>
                  set(i, { extras: [...st.extras, { field: '', format: 'num' }] }, true)
                }
              />
            </div>
          ) : null}
        </div>
      ))}
      {states.length < 12 ? (
        <div style={{ display: 'flex', gap: 6 }}>
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            icon="plus"
            label="Add state"
            onClick={() =>
              onChange(
                [...states, { text: '', label: '', color: 'text-1', icon: 'dot', extras: [] }],
                true,
              )
            }
          />
        </div>
      ) : null}
    </div>
  );
}

const newRowId = () => `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Settings → Server Stats (LOCAL-MODELS.md "Rows"): one server's rows at a time, next to a live preview of the
 * whole Server Stats Panel. Click a row in the preview to edit it, drag to reorder, Add row at the end, hidden rows by
 * name under the preview. Changes show in the preview at once and are saved right after.
 */
export function ServerStatsSettingsSection({
  settings,
  highlightedId,
  onUpdateSettings,
  onOpenProviders,
}: {
  settings: SinkSettings;
  highlightedId?: string | null;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
  onOpenProviders: () => void;
}) {
  const servers = useMemo(() => statsServers(settings.providers), [settings.providers]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const server = servers.find((s) => s.id === chosenId) ?? servers[0] ?? null;
  const serverId = server?.id ?? '';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ serverId: string; rows: StatsRow[] } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { shown, checks, fields, history, reported } = useServerStats({
    servers,
    chosen: serverId,
    active: Boolean(server),
    about: true,
  });
  // Until the user changes something, a known server's rows are the ready-made ones, shown but not saved.
  const saved = settings.serverStats.rows[serverId];
  const ready = useMemo(() => readyMadeRows(reported), [reported]);
  const savedRows = saved ?? ready;
  const rows = draft && draft.serverId === serverId ? draft.rows : savedRows;

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const change = (next: StatsRow[], now = false) => {
    if (!serverId) return;
    setDraft({ serverId, rows: next });
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const id = serverId;
    // The answer to a save ends its draft, so what another device saves next shows here too. Kept: a newer draft, and one
    // with a part that has no field yet, which Sink leaves out of what it saves (cleanStatsRow).
    const update = async (patch: UpdateSettingsRequest) => {
      const answer = await onUpdateSettings(patch);
      if (JSON.stringify(answer.serverStats.rows[id]) === JSON.stringify(next))
        setDraft((now) => (now?.rows === next ? null : now));
    };
    const save = () => saveSetting(update, { serverStats: { rows: { [id]: next } } });
    if (now) save();
    else saveTimer.current = setTimeout(save, 350);
  };

  const selected = rows.find((r) => r.id === selectedId) ?? null;
  const updateRow = (patch: Partial<StatsRow>, now = false) => {
    if (!selected) return;
    change(
      rows.map((r) => (r.id === selected.id ? { ...r, ...patch } : r)),
      now,
    );
  };

  const visible = rows.filter((r) => !r.hidden);
  const hidden = rows.filter((r) => r.hidden);

  const reorder = (fromId: string, toId: string) => {
    const list = [...rows];
    const from = list.findIndex((r) => r.id === fromId);
    const to = list.findIndex((r) => r.id === toId);
    if (from < 0 || to < 0) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    change(list, true);
  };

  const missingReady = saved
    ? ready.filter((r) => !rows.some((x) => x.value.field === r.value.field))
    : [];
  const addReady = () =>
    change(
      [...rows, ...missingReady.map((r) => ({ ...r, id: newRowId() }))].slice(0, MAX_STATS_ROWS),
      true,
    );

  const addRow = () => {
    const row: StatsRow = {
      id: newRowId(),
      name: 'New row',
      value: { field: '' },
      extras: [],
      format: 'num',
      style: 'number',
      scale: {},
    };
    change([...rows, row], true);
    setSelectedId(row.id);
  };

  const serverPickerItems = servers.map((s) => ({
    id: s.id,
    label: s.name,
    text: s.name,
    selected: serverId === s.id,
  }));
  const shownCheck = shown ? checks[shown.id] : undefined;
  const about = shownCheck?.about;
  const fieldList = useMemo(() => statsFieldList(fields, about), [fields, about]);

  const maxKind: 'none' | 'field' | 'number' =
    selected?.scale.maxNumber !== undefined
      ? 'number'
      : selected?.scale.maxField !== undefined
        ? 'field'
        : 'none';
  const textValues = selected?.textColors ? Object.entries(selected.textColors) : [];
  const [newText, setNewText] = useState('');

  return (
    <div
      id="setting-server-stats-rows"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '4px 8px',
        containerType: 'inline-size',
        borderRadius: 'var(--radius-12)',
        boxShadow:
          highlightedId === 'server-stats-rows'
            ? 'inset 0 0 0 2px var(--outline-focus)'
            : undefined,
      }}
    >
      {server ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <SinkTabs
            kind="view"
            surface="panel"
            wrap
            ariaLabel="Server"
            items={serverPickerItems}
            onSelect={(id) => {
              setChosenId(id);
              setSelectedId(null);
            }}
          />
          <span
            data-sink-stats-preview-state
            style={{ fontSize: 12, color: 'var(--text-3)', overflowWrap: 'anywhere' }}
          >
            {shownCheck?.state === 'running'
              ? `Numbers from ${server.name}`
              : shownCheck
                ? `${shownCheck.message ?? `${serverStateTitle(server.name, shownCheck)}.`} The preview shows the rows without values.`
                : 'Checking the server…'}
          </span>
          {shownCheck && (shownCheck.state !== 'running' || shownCheck.notice) ? (
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label="Open Providers"
              onClick={onOpenProviders}
            />
          ) : null}
        </div>
      ) : null}
      <ServerStatsOff providers={settings.providers} onOpenProviders={onOpenProviders} />

      {server ? (
        <div className="sink-stats-settings">
          {/* The live preview: the whole Panel, as the Panel shows it. It stays in view while rows are edited. */}
          <div
            className="sink-stats-settings-preview"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              data-sink-stats-preview
              style={{
                background: 'var(--surface-2)',
                borderRadius: 'var(--radius-16, 16px)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: 'var(--text-1)',
                  padding: '2px 10px 4px',
                }}
              >
                Server Stats
              </div>
              {shownCheck?.state === 'running' && shownCheck.notice ? (
                <StatsNotice text={shownCheck.notice} />
              ) : null}
              <StatsRows
                rows={visible}
                fields={fields}
                history={history}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onReorder={reorder}
                footer={
                  <div
                    style={{ padding: '6px 10px 2px', display: 'flex', gap: 6, flexWrap: 'wrap' }}
                  >
                    <SinkButton
                      kind="secondary"
                      surface="panel"
                      size="S"
                      icon="plus"
                      label="Add row"
                      onClick={addRow}
                    />
                    {missingReady.length ? (
                      <SinkButton
                        kind="secondary"
                        surface="panel"
                        size="S"
                        label="Add ready-made rows"
                        onClick={addReady}
                      />
                    ) : null}
                  </div>
                }
              />
            </div>
            {hidden.length ? (
              <div
                data-sink-hidden-rows
                style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 4px' }}
              >
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>
                  Hidden rows
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {hidden.map((r) => (
                    <SinkButton
                      key={r.id}
                      kind="secondary"
                      surface="panel"
                      size="S"
                      icon="eye"
                      label={r.name || 'Unnamed row'}
                      onClick={() => {
                        change(
                          rows.map((x) => (x.id === r.id ? { ...x, hidden: undefined } : x)),
                          true,
                        );
                        setSelectedId(r.id);
                      }}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* The chosen row's six parts. */}
          <div
            data-sink-row-editor
            className="sink-stats-settings-editor"
            style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            {!selected ? (
              <ServerStatsNumbers
                key={serverId}
                serverName={server.name}
                fields={fields}
                about={shownCheck?.about}
                rows={rows}
                newRowId={newRowId}
                onChange={(next) => change(next, true)}
              />
            ) : (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <SinkButton
                    kind="secondary"
                    surface="panel"
                    size="S"
                    label="All numbers"
                    onClick={() => setSelectedId(null)}
                  />
                  <SinkButton
                    kind="secondary"
                    surface="panel"
                    size="S"
                    icon="eyeOff"
                    label="Hide row"
                    onClick={() => {
                      updateRow({ hidden: true }, true);
                      setSelectedId(null);
                    }}
                  />
                  <SinkButton
                    kind="destructive"
                    surface="panel"
                    size="S"
                    icon="trash"
                    label="Remove row"
                    onClick={() => {
                      change(
                        rows.filter((r) => r.id !== selected.id),
                        true,
                      );
                      setSelectedId(null);
                    }}
                  />
                </div>
                <Part title="Name">
                  <SinkTextField
                    label="Name"
                    value={selected.name}
                    onChange={(v) => updateRow({ name: v.slice(0, 80) })}
                  />
                </Part>
                <Part title="Value">
                  <StatsFieldInput
                    label="Value field"
                    value={selected.value.field}
                    fields={fieldList}
                    onChange={(v) => updateRow({ value: { ...selected.value, field: v } })}
                  />
                  <Check
                    label="Divide by another field, shown as a percentage"
                    checked={selected.value.divideBy !== undefined}
                    onChange={(on) =>
                      updateRow(
                        {
                          value: on
                            ? { ...selected.value, divideBy: '' }
                            : { field: selected.value.field },
                          format: on ? 'percent' : selected.format,
                        },
                        true,
                      )
                    }
                  />
                  {selected.value.divideBy !== undefined ? (
                    <StatsFieldInput
                      label="Divide by"
                      value={selected.value.divideBy}
                      fields={fieldList}
                      onChange={(v) => updateRow({ value: { ...selected.value, divideBy: v } })}
                    />
                  ) : null}
                </Part>
                {selected.style !== 'activity' ? (
                  <Part title="Extra values">
                    {selected.extras.map((x, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          padding: 8,
                          borderRadius: 'var(--radius-8, 8px)',
                          background: 'var(--surface-4)',
                        }}
                      >
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <StatsFieldInput
                            label={`Extra value ${i + 1}`}
                            value={x.field}
                            fields={fieldList}
                            onChange={(v) =>
                              updateRow({
                                extras: selected.extras.map((e, j) =>
                                  j === i ? { ...e, field: v } : e,
                                ),
                              })
                            }
                          />
                          <SinkIconButton
                            icon="x"
                            size="S"
                            tone="quiet"
                            label={`Remove extra value ${i + 1}`}
                            onClick={() =>
                              updateRow({ extras: selected.extras.filter((_, j) => j !== i) }, true)
                            }
                          />
                        </div>
                        <SinkTabs
                          kind="view"
                          surface="panel"
                          wrap
                          ariaLabel={`Extra value ${i + 1} format`}
                          items={STATS_FORMATS.map((f) => ({
                            id: f.id,
                            label: f.label,
                            text: f.label,
                            selected: x.format === f.id,
                          }))}
                          onSelect={(id) =>
                            updateRow(
                              {
                                extras: selected.extras.map((e, j) =>
                                  j === i ? { ...e, format: id as StatsFormat } : e,
                                ),
                              },
                              true,
                            )
                          }
                        />
                      </div>
                    ))}
                    {selected.extras.length < 2 ? (
                      <div>
                        <SinkButton
                          kind="secondary"
                          surface="panel"
                          size="S"
                          icon="plus"
                          label="Add extra value"
                          onClick={() =>
                            updateRow(
                              { extras: [...selected.extras, { field: '', format: 'num' }] },
                              true,
                            )
                          }
                        />
                      </div>
                    ) : null}
                  </Part>
                ) : null}
                {selected.style !== 'activity' ? (
                  <Part title="Format">
                    <SinkTabs
                      kind="view"
                      surface="panel"
                      wrap
                      ariaLabel="Format"
                      items={STATS_FORMATS.map((f) => ({
                        id: f.id,
                        label: f.label,
                        text: f.label,
                        selected: selected.format === f.id,
                      }))}
                      onSelect={(id) => updateRow({ format: id as StatsFormat }, true)}
                    />
                    {needsTotal(selected, fields) ? (
                      <div
                        data-sink-needs-total
                        style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-3)' }}
                      >
                        A percentage needs a total. Choose the field that holds it as Maximum under
                        Scale.
                      </div>
                    ) : null}
                  </Part>
                ) : null}
                <Part title="Style">
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 6,
                    }}
                  >
                    {STATS_STYLES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        data-sink-style-choice={st.id}
                        aria-pressed={selected.style === st.id}
                        aria-label={`Style ${st.label}`}
                        onClick={() =>
                          updateRow(
                            st.id === 'activity' && !selected.activity
                              ? {
                                  style: st.id,
                                  format: 'text',
                                  activity: { states: [] },
                                }
                              : { style: st.id },
                            true,
                          )
                        }
                        style={{
                          textAlign: 'left',
                          border: 'none',
                          cursor: 'pointer',
                          padding: 8,
                          borderRadius: 'var(--radius-8, 8px)',
                          background:
                            selected.style === st.id ? 'var(--surface-5)' : 'var(--surface-4)',
                          boxShadow:
                            selected.style === st.id
                              ? 'inset 0 0 0 1px var(--outline-focus)'
                              : undefined,
                          color: 'inherit',
                          font: 'inherit',
                        }}
                      >
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: 'var(--text-3)',
                            marginBottom: 4,
                          }}
                        >
                          {st.label}
                        </div>
                        <StatsRowView
                          row={selected}
                          fields={fields}
                          history={history}
                          style={st.id}
                          compact
                        />
                      </button>
                    ))}
                  </div>
                </Part>
                {selected.style === 'activity' ? (
                  <Part title="Activity states">
                    <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                      The value field holds the state text. Each state shows its words, color and
                      sign, a progress bar when it has one, and the values the server reports at
                      that moment.
                    </span>
                    <ActivityEditor
                      states={selected.activity?.states ?? []}
                      fields={fieldList}
                      onChange={(next, now) => updateRow({ activity: { states: next } }, now)}
                    />
                  </Part>
                ) : null}
                {selected.style !== 'activity' ? (
                  <Part title="Scale">
                    <div
                      style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
                    >
                      <span style={{ fontSize: 12, color: 'var(--text-2)', width: 64 }}>
                        Maximum
                      </span>
                      <SinkTabs
                        kind="view"
                        surface="panel"
                        wrap
                        ariaLabel="Maximum"
                        items={[
                          { id: 'none', label: 'None', text: 'None', selected: maxKind === 'none' },
                          {
                            id: 'field',
                            label: 'Field',
                            text: 'Field',
                            selected: maxKind === 'field',
                          },
                          {
                            id: 'number',
                            label: 'Number',
                            text: 'Number',
                            selected: maxKind === 'number',
                          },
                        ]}
                        onSelect={(id) => {
                          const { maxField: _f, maxNumber: _n, ...rest } = selected.scale;
                          updateRow(
                            {
                              scale:
                                id === 'field'
                                  ? { ...rest, maxField: '' }
                                  : id === 'number'
                                    ? { ...rest, maxNumber: 100 }
                                    : rest,
                            },
                            true,
                          );
                        }}
                      />
                    </div>
                    {maxKind === 'field' ? (
                      <StatsFieldInput
                        label="Maximum field"
                        value={selected.scale.maxField ?? ''}
                        fields={fieldList}
                        onChange={(v) => updateRow({ scale: { ...selected.scale, maxField: v } })}
                      />
                    ) : null}
                    {maxKind === 'number' ? (
                      <SinkTextField
                        label="Maximum number"
                        value={String(selected.scale.maxNumber ?? '')}
                        onChange={(v) => {
                          const n = Number(v);
                          if (v.trim() !== '' && Number.isFinite(n))
                            updateRow({ scale: { ...selected.scale, maxNumber: n } });
                        }}
                        mono
                      />
                    ) : null}
                    <StatsFieldInput
                      label="Marker field"
                      value={selected.scale.markerField ?? ''}
                      fields={fieldList}
                      placeholder="marker field (optional)"
                      onChange={(v) => {
                        const { markerField: _m, ...rest } = selected.scale;
                        updateRow({ scale: v ? { ...rest, markerField: v } : rest });
                      }}
                    />
                  </Part>
                ) : null}
                {selected.style !== 'activity' ? (
                  <Part title="Text">
                    <Check
                      label="Show the text value in place of the name"
                      checked={Boolean(selected.textAsName)}
                      onChange={(on) => updateRow({ textAsName: on || undefined }, true)}
                    />
                    {textValues.map(([text, color]) => (
                      <div key={text} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            minWidth: 90,
                            fontSize: 13,
                            color: TEXT_COLORS.find((c) => c.id === color)?.css,
                            fontWeight: 600,
                          }}
                        >
                          {text}
                        </span>
                        <SinkTabs
                          kind="view"
                          surface="panel"
                          wrap
                          ariaLabel={`Color for ${text}`}
                          items={TEXT_COLORS.map((c) => ({
                            id: c.id,
                            label: c.label,
                            text: c.label,
                            selected: color === c.id,
                          }))}
                          onSelect={(id) =>
                            updateRow(
                              {
                                textColors: {
                                  ...(selected.textColors ?? {}),
                                  [text]: id as StatsTextColor,
                                },
                              },
                              true,
                            )
                          }
                        />
                        <SinkIconButton
                          icon="x"
                          size="S"
                          tone="quiet"
                          label={`Remove color for ${text}`}
                          onClick={() => {
                            const { [text]: _drop, ...rest } = selected.textColors ?? {};
                            updateRow(
                              { textColors: Object.keys(rest).length ? rest : undefined },
                              true,
                            );
                          }}
                        />
                      </div>
                    ))}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <SinkTextField
                        label="Text to color"
                        value={newText}
                        onChange={(v) => setNewText(v.slice(0, 80))}
                        placeholder="a text, such as generating"
                        style={{ flex: 1 }}
                      />
                      <SinkButton
                        kind="secondary"
                        surface="panel"
                        size="S"
                        label="Add color"
                        disabled={!newText.trim() || Boolean(selected.textColors?.[newText.trim()])}
                        onClick={() => {
                          updateRow(
                            {
                              textColors: {
                                ...(selected.textColors ?? {}),
                                [newText.trim()]: 'connected',
                              },
                            },
                            true,
                          );
                          setNewText('');
                        }}
                      />
                    </div>
                  </Part>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
