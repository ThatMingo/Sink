// Settings → Layout: Containers, their buttons, and resetting the layout.
import {
  CONTAINER_CONSTRAINTS,
  CONTAINER_IDS,
  CONTAINER_LABELS,
  setHideContainerToggleButtons,
  updateContainerConfig,
} from '@sink/shared';
import { SinkButton, SinkCheckbox, SinkToggle } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import type { SettingsModalState } from '../SettingsModal';

export function LayoutSettings({ s }: { s: SettingsModalState }) {
  const {
    onClose,
    editLayout,
    isEditMode,
    activeLayout,
    applyLiveLayout,
    highlightedId,
    setResetLayoutConfirmOpen,
  } = s;
  return (
    <>
      <SettingGroupHeader title="Containers" />
      <div
        id="setting-layout-containers"
        style={{
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          borderRadius: 'var(--radius-12)',
          boxShadow:
            highlightedId === 'layout-containers'
              ? 'inset 0 0 0 2px var(--outline-focus)'
              : undefined,
          padding: highlightedId === 'layout-containers' ? 4 : 0,
        }}
      >
        <div
          style={{
            height: 28,
            display: 'flex',
            alignItems: 'center',
            padding: '0 8px',
            fontSize: 13,
            color: 'var(--text-3)',
          }}
        >
          <span style={{ flex: 1 }}>Container</span>
          <span style={{ width: 116, textAlign: 'center', flexShrink: 0 }}>Auto show/hide</span>
          <span style={{ width: 92, textAlign: 'center', flexShrink: 0 }}>Show/hide</span>
          <span style={{ width: 72, textAlign: 'center', flexShrink: 0 }}>On</span>
        </div>

        {CONTAINER_IDS.map((cid) => {
          const container = activeLayout.containers[cid];
          const label = CONTAINER_LABELS[cid];
          const autoHideDisabled = !container.enabled || !container.canHide;

          return (
            <div
              key={cid}
              style={{
                height: 40,
                display: 'flex',
                alignItems: 'center',
                padding: '0 8px',
                fontSize: 14,
                color: 'var(--text-1)',
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
              <span
                style={{
                  width: 116,
                  flexShrink: 0,
                  display: 'flex',
                  justifyContent: 'center',
                }}
              >
                {container.enabled && CONTAINER_CONSTRAINTS[cid].hideable ? (
                  <SinkCheckbox
                    checked={container.autoHide}
                    disabled={autoHideDisabled}
                    label={`${label} Auto show/hide`}
                    onChange={(checked) =>
                      applyLiveLayout((prev) =>
                        updateContainerConfig(prev, cid, { autoHide: checked }),
                      )
                    }
                  />
                ) : null}
              </span>
              <span
                style={{
                  width: 92,
                  flexShrink: 0,
                  display: 'flex',
                  justifyContent: 'center',
                }}
              >
                {container.enabled && CONTAINER_CONSTRAINTS[cid].hideable ? (
                  <SinkCheckbox
                    checked={container.canHide}
                    label={`${label} Show/hide`}
                    onChange={(checked) =>
                      applyLiveLayout((prev) =>
                        updateContainerConfig(prev, cid, { canHide: checked }),
                      )
                    }
                  />
                ) : null}
              </span>
              <span
                style={{
                  width: 72,
                  flexShrink: 0,
                  display: 'flex',
                  justifyContent: 'center',
                }}
              >
                <SinkToggle
                  checked={container.enabled}
                  label={`${label} On`}
                  onChange={(checked) =>
                    applyLiveLayout((prev) =>
                      updateContainerConfig(prev, cid, { enabled: checked }),
                    )
                  }
                />
              </span>
            </div>
          );
        })}
      </div>

      <SettingGroupHeader title="Show/hide buttons" />
      <SettingRow
        id="layout-hide-buttons"
        highlighted={highlightedId === 'layout-hide-buttons'}
        label="Hide container toggle buttons"
        sub="Keyboard shortcuts still show and hide Containers."
        control={
          <SinkToggle
            checked={activeLayout.hideContainerToggleButtons}
            onChange={(checked) =>
              applyLiveLayout((prev) => setHideContainerToggleButtons(prev, checked))
            }
            label="Hide container toggle buttons"
          />
        }
      />

      <SettingGroupHeader title="Workspace layout" />
      <SettingRow
        id="layout-edit"
        highlighted={highlightedId === 'layout-edit'}
        label="Edit Layout"
        sub="Drag Panels to split, tab, float, or dock them. Shortcut: Alt + Shift + E."
        control={
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            icon="editLayout"
            label="Enter Edit Layout"
            disabled={isEditMode || !editLayout}
            onClick={() => {
              onClose();
              editLayout?.enterEditMode();
            }}
          />
        }
      />

      <SettingRow
        id="layout-reset"
        highlighted={highlightedId === 'layout-reset'}
        label="Reset layout to defaults"
        sub="Restores default Containers, Tiles, and Floatings. Projects and sessions are not affected."
        inlineNote={isEditMode ? 'Save or Exit Edit Layout first' : undefined}
        inlineTone="warn"
        control={
          <SinkButton
            kind="destructive"
            size="S"
            label="Reset layout"
            disabled={isEditMode}
            title={isEditMode ? 'Save or Exit Edit Layout first' : undefined}
            onClick={() => setResetLayoutConfirmOpen(true)}
          />
        }
      />
    </>
  );
}
