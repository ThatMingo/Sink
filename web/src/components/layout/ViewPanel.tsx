import { useEffect, useMemo, useState } from 'react';
import {
  PANEL_REGISTRY,
  getFloatingDisplayLabel,
  getTileDisplayLabel,
  listAllTiles,
  toggleFloatingVisible,
  toggleTileVisible,
  type ContainerId,
  type PanelId,
} from '@sink/shared';
import { useSink } from '../../state/store';
import {
  SinkPill,
  SinkPopup,
  SinkTabs,
  type SinkIconName,
  type SinkPopupEntry,
  type SinkSignKind,
  type SinkTabItem,
} from '../primitives';
import { useEditLayout } from './EditLayoutContext';
import { computePanelSignMetrics } from './PanelRegistry';

export interface ViewPanelProps {
  inContainer?: ContainerId;
  inPopup?: boolean;
  intrinsic?: boolean;
  sizingOnly?: boolean;
}

/** Around the 30 tall entries: the whole is 34 tall, clear of the window's edge above it (owner, 2026-12-29). */
const TRACK_PAD = 2;

function buildEntrySigns(
  panelIds: PanelId[],
  isHidden: boolean,
  pendingApprovalsCount: number,
  activeSessionWorking: boolean,
  sessions: ReturnType<typeof useSink>['sessions'],
): {
  count?: number;
  wait?: boolean;
  signs?: SinkSignKind[];
} {
  let count: number | undefined;
  let wait = false;
  const signs: SinkSignKind[] = [];

  for (const pid of panelIds) {
    const m = computePanelSignMetrics(pid, {
      pendingApprovalsCount,
      activeSessionWorking,
      sessions,
    });
    if (m.count !== undefined && m.count > 0) {
      count = m.count;
      if (isHidden) wait = true;
    }
    for (const sg of m.tabSigns) {
      if (!signs.includes(sg)) signs.push(sg);
    }
  }

  return {
    count,
    wait: wait || undefined,
    signs: signs.length > 0 ? signs.slice(0, 2) : undefined,
  };
}

export function ViewPanel({
  inContainer,
  inPopup,
  intrinsic = false,
  sizingOnly = false,
}: ViewPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const [floatingsAnchor, setFloatingsAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (sizingOnly) setFloatingsAnchor(null);
  }, [sizingOnly]);

  const activeSessionWorking = Boolean(
    sink.activeSession && (sink.activeSession.signs.working || sink.activeSession.activeTurnId),
  );
  const pendingApprovalsCount = useMemo(
    () => sink.pendingApprovals.filter((a) => a.status === 'pending').length,
    [sink.pendingApprovals],
  );

  // Floatings in creation order (Floatings listed BEFORE Tiles per Floatings-Dark.dc.html)
  const orderedFloatings = useMemo(
    () => [...edit.layout.floatings].sort((a, b) => a.createdAt - b.createdAt),
    [edit.layout.floatings],
  );

  const allTiles = useMemo(() => listAllTiles(edit.layout.mainTiles), [edit.layout.mainTiles]);

  const manyFloatings = orderedFloatings.length >= 4;
  const anyFloatingVisible = orderedFloatings.some((f) => f.visible);

  const tabItems = useMemo<SinkTabItem[]>(() => {
    const items: SinkTabItem[] = [];

    if (!manyFloatings) {
      for (const fl of orderedFloatings) {
        const display = getFloatingDisplayLabel(fl);
        const primaryMeta = display.primaryPanelId ? PANEL_REGISTRY[display.primaryPanelId] : null;
        const tooltipLabel =
          display.panelIds.length > 0
            ? display.panelIds.map((id) => PANEL_REGISTRY[id].label).join(', ')
            : display.label;
        const entrySigns = buildEntrySigns(
          display.panelIds,
          !fl.visible,
          pendingApprovalsCount,
          activeSessionWorking,
          sink.sessions,
        );

        items.push({
          id: `floating:${fl.id}`,
          label: tooltipLabel,
          text: fl.visible ? display.label : undefined,
          icon: (primaryMeta?.icon ?? 'floating') as SinkIconName,
          selected: fl.visible,
          count: entrySigns.count,
          wait: entrySigns.wait,
          signs: entrySigns.signs,
        });
      }
    }

    for (const tile of allTiles) {
      const display = getTileDisplayLabel(tile);
      const primaryMeta = display.primaryPanelId ? PANEL_REGISTRY[display.primaryPanelId] : null;
      const tooltipLabel =
        display.panelIds.length > 0
          ? display.panelIds.map((id) => PANEL_REGISTRY[id].label).join(', ')
          : display.label;
      const entrySigns = buildEntrySigns(
        display.panelIds,
        !tile.visible,
        pendingApprovalsCount,
        activeSessionWorking,
        sink.sessions,
      );

      items.push({
        id: `tile:${tile.id}`,
        label: tooltipLabel,
        text: tile.visible ? display.label : undefined,
        icon: (primaryMeta?.icon ?? 'view') as SinkIconName,
        selected: tile.visible,
        count: entrySigns.count,
        wait: entrySigns.wait,
        signs: entrySigns.signs,
      });
    }

    return items;
  }, [
    manyFloatings,
    orderedFloatings,
    allTiles,
    pendingApprovalsCount,
    activeSessionWorking,
    sink.sessions,
  ]);

  const handleSelectTab = (id: string) => {
    if (id.startsWith('floating:')) {
      const fid = id.slice('floating:'.length);
      edit.commitLiveLayout((prev) => toggleFloatingVisible(prev, fid));
      return;
    }
    if (id.startsWith('tile:')) {
      const tid = id.slice('tile:'.length);
      edit.commitLiveLayout((prev) => toggleTileVisible(prev, tid));
    }
  };

  if (tabItems.length === 0 && !manyFloatings) {
    return (
      <div
        style={{
          height: 34,
          padding: '0 12px',
          borderRadius: 'var(--radius-pill)',
          background: 'var(--surface-2)',
          display: 'inline-flex',
          alignItems: 'center',
          fontSize: 13,
          color: 'var(--text-4)',
          whiteSpace: 'nowrap',
        }}
      >
        No tiles
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        minWidth: 0,
        flex: intrinsic ? undefined : 1,
        maxWidth: intrinsic ? undefined : '100%',
        padding: inPopup ? 8 : 0,
      }}
    >
      {manyFloatings ? (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding:
              tabItems.length > 0 ? `${TRACK_PAD}px 0 ${TRACK_PAD}px ${TRACK_PAD}px` : TRACK_PAD,
            background: 'var(--surface-2)',
            borderRadius: 'var(--radius-pill)',
            gap: 2,
            minWidth: 0,
            maxWidth: intrinsic ? undefined : '100%',
            flex: intrinsic ? undefined : 1,
          }}
        >
          <SinkPill
            kind="picker"
            icon="floating"
            label={`${orderedFloatings.length} Floatings`}
            textSize={14}
            open={Boolean(floatingsAnchor) || anyFloatingVisible}
            ariaLabel={`Floatings (${orderedFloatings.length})`}
            onClick={(event) => {
              const anchor = event.currentTarget;
              setFloatingsAnchor((current) => (current ? null : anchor));
            }}
          />
          {tabItems.length > 0 ? (
            <span
              style={{ display: 'inline-flex', margin: `-${TRACK_PAD}px 0`, minWidth: 0, flex: 1 }}
            >
              <SinkTabs
                kind="view"
                ariaLabel="Visible tiles"
                items={tabItems}
                fill={!intrinsic && !inPopup}
                style={
                  intrinsic || !inPopup
                    ? { padding: TRACK_PAD }
                    : {
                        padding: TRACK_PAD,
                        maxWidth: '100%',
                        overflowX: 'auto',
                        scrollbarWidth: 'none',
                      }
                }
                onSelect={handleSelectTab}
              />
            </span>
          ) : null}
        </span>
      ) : (
        <SinkTabs
          kind="view"
          ariaLabel="Visible floatings and tiles"
          items={tabItems}
          fill={!intrinsic && !inPopup}
          style={
            intrinsic || !inPopup
              ? { padding: TRACK_PAD }
              : { padding: TRACK_PAD, maxWidth: '100%', overflowX: 'auto', scrollbarWidth: 'none' }
          }
          onSelect={handleSelectTab}
        />
      )}

      {manyFloatings && floatingsAnchor && !sizingOnly ? (
        <SinkPopup
          width={240}
          maxHeight={360}
          ariaLabel="Floatings"
          anchor={floatingsAnchor}
          preferAbove={inContainer === 'bottomBar'}
          onClose={() => setFloatingsAnchor(null)}
          items={orderedFloatings.map((fl): SinkPopupEntry => {
            const display = getFloatingDisplayLabel(fl);
            const primaryMeta = display.primaryPanelId
              ? PANEL_REGISTRY[display.primaryPanelId]
              : null;
            return {
              id: fl.id,
              icon: (primaryMeta?.icon ?? 'floating') as SinkIconName,
              label: display.label,
              chosen: fl.visible,
              role: 'menuitemcheckbox',
              onClick: () => {
                edit.commitLiveLayout((prev) => toggleFloatingVisible(prev, fl.id));
              },
            };
          })}
        />
      ) : null}
    </div>
  );
}
