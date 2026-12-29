import { useRef, useState } from 'react';
import { SINK_FIELD_COMPACTING, rowsOfServer, statsServers, type SinkSettings } from '@sink/shared';
import { serverStateTitle, serverStateWord, useServerStats } from '../../lib/server-stats';
import { useEditLayout } from '../layout/EditLayoutContext';
import {
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  type SinkPopupEntry,
} from '../primitives';
import { PANEL_PAD } from '../panelPadding';
import { StatsCompacting, StatsRows } from './StatsRows';

const CHOSEN_KEY = 'sink-server-stats-chosen';

/**
 * The Server Stats Panel (LOCAL-MODELS.md "Server Stats"): one own server at a time, with a server picker (Auto and
 * every server with Server Stats on), the server's rows and Open dashboard. It asks only while it is shown in full:
 * this Panel is mounted only then.
 */
export function ServerStatsPanel({ settings }: { settings: SinkSettings }) {
  const edit = useEditLayout();
  const servers = statsServers(settings.providers);
  const [chosen, setChosenState] = useState<string>(() => {
    try {
      return localStorage.getItem(CHOSEN_KEY) ?? 'auto';
    } catch {
      return 'auto';
    }
  });
  const setChosen = (id: string) => {
    setChosenState(id);
    try {
      localStorage.setItem(CHOSEN_KEY, id);
    } catch {
      // the choice just isn't kept
    }
  };
  const auto = chosen === 'auto' || !servers.some((s) => s.id === chosen);
  const { shown, checks, fields, history, reported } = useServerStats({
    servers,
    chosen,
    active: servers.length > 0,
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  const stateWord = (id: string) => serverStateWord(checks[id]);

  const pickerItems: SinkPopupEntry[] = [
    {
      id: 'auto',
      label: 'Auto',
      second: shown && auto ? `Showing ${shown.name}` : 'The working server',
      chosen: auto,
      onClick: () => {
        setPickerOpen(false);
        setChosen('auto');
      },
    },
    ...servers.map((s) => ({
      id: s.id,
      label: s.name,
      second: stateWord(s.id),
      chosen: !auto && chosen === s.id,
      onClick: () => {
        setPickerOpen(false);
        setChosen(s.id);
      },
    })),
  ];

  const shownCheck = shown ? checks[shown.id] : undefined;
  const rows = shown
    ? rowsOfServer(settings.serverStats.rows, shown.id, reported).filter((r) => !r.hidden)
    : [];
  const compacting = fields?.[SINK_FIELD_COMPACTING];

  let body;
  if (servers.length === 0) {
    body = (
      <SinkEmptyState
        title="No server with Server Stats on"
        line="Turn Server Stats on for one of your own servers in Settings → Providers to see its numbers here."
        action="Open Settings → Providers"
        onAction={() => edit.openSettings('providers')}
      />
    );
  } else if (!shown) {
    body = (
      <SinkEmptyState
        title={
          Object.keys(checks).length < servers.length
            ? 'Checking the servers…'
            : 'None of these servers is running'
        }
        line={
          Object.keys(checks).length < servers.length
            ? undefined
            : 'Server Stats shows a server as soon as one runs.'
        }
      />
    );
  } else if (!shownCheck) {
    body = <SinkEmptyState title={`Checking ${shown.name}…`} />;
  } else if (shownCheck.state !== 'running') {
    body = (
      <SinkEmptyState
        title={serverStateTitle(shown.name, shownCheck)}
        line={
          shownCheck.state === 'key_refused' || shownCheck.state === 'not_supported'
            ? shownCheck.message
            : undefined
        }
      />
    );
  } else {
    body = (
      <div
        className="sink-soft-edges"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {shownCheck.notice ? <StatsNotice text={shownCheck.notice} /> : null}
        {typeof compacting === 'string' && compacting ? (
          <StatsCompacting names={compacting} />
        ) : null}
        {rows.length ? (
          <StatsRows rows={rows} fields={fields} history={history} />
        ) : (
          <div style={{ fontSize: 13, color: 'var(--text-3)', padding: '4px 10px' }}>
            {shown.name} has no rows yet. Tick its numbers in Settings → Server Stats.
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <SinkPanelHeader
        title="Server Stats"
        trailing={
          servers.length ? (
            <div ref={pickerRef} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {shown?.stats?.dashboardAddress ? (
                <SinkIconButton
                  icon="external"
                  label="Open dashboard"
                  onClick={() => window.open(shown.stats?.dashboardAddress, '_blank', 'noopener')}
                />
              ) : null}
              <SinkPill
                label={auto ? (shown ? `Auto · ${shown.name}` : 'Auto') : (shown?.name ?? 'Auto')}
                open={pickerOpen}
                ariaLabel="Server"
                ariaHaspopup="listbox"
                ariaExpanded={pickerOpen}
                limit={180}
                onClick={() => setPickerOpen((v) => !v)}
              />
            </div>
          ) : undefined
        }
      />
      {pickerOpen ? (
        <SinkPopup
          width={260}
          role="listbox"
          ariaLabel="Server"
          anchor={pickerRef.current}
          items={pickerItems}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>{body}</div>
    </div>
  );
}

/** Why some numbers are missing for a running server, such as a numbers address that gives none (amber, plain words). */
export function StatsNotice({ text }: { text: string }) {
  return (
    <div
      data-sink-stats-notice
      style={{
        display: 'flex',
        gap: 8,
        alignItems: 'flex-start',
        padding: '8px 10px',
        borderRadius: 'var(--radius-8, 8px)',
        background: 'var(--surface-3)',
        fontSize: 12,
        color: 'var(--text-2)',
      }}
    >
      <SinkIcon icon="warning" size={14} color="var(--warning)" style={{ marginTop: 1 }} />
      <span style={{ minWidth: 0 }}>{text}</span>
    </div>
  );
}
