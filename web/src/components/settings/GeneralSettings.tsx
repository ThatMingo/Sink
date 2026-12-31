// Settings → General: idle processes, GitHub, signed-in devices, diagnostics and reset.
import { modulesTurningOff } from '../../state/module-runtime';
import { SinkButton, SinkToggle } from '../primitives';
import { ExportImportSettings } from './ExportImportSettings';
import { GITHUB_SEARCH_ITEM, GitHubSettings } from './GitHubSettings';
import {
  NEW_VERSIONS_SEARCH_ITEM,
  NewVersionsSettings,
  WHATS_NEW_SEARCH_ITEM,
  WhatsNewSetting,
} from './NewVersionsSettings';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import {
  LOG_OUT_SEARCH_ITEM,
  LogOutSettings,
  SIGNED_IN_DEVICES_SEARCH_ITEM,
  SignedInDevicesSettings,
} from './SignedInDevicesSettings';
import type { SettingsModalState } from '../SettingsModal';
import { saveSetting } from '../../lib/save-setting';
import { versionText } from '../../lib/version-text';

export function GeneralSettings({ s }: { s: SettingsModalState }) {
  const {
    open,
    settings,
    onClose,
    onUpdateSettings,
    onCopyText,
    sink,
    editLayout,
    activeLayout,
    applyLiveLayout,
    section,
    highlightedId,
    diagnostics,
    diagnosticsLoading,
    setResetConfirmOpen,
    setWhatsNewOpen,
    loadDiagnostics,
    runWithTurnOffCheck,
  } = s;
  return (
    <>
      <SettingRow
        id="general-stop-work"
        highlighted={highlightedId === 'general-stop-work'}
        label="Running work"
        control={
          <SinkButton
            kind="destructive"
            size="S"
            label="Stop all running work"
            onClick={() => {
              onClose();
              editLayout?.openStopWork();
            }}
          />
        }
      />
      <SettingRow
        id="general-log"
        highlighted={highlightedId === 'general-log'}
        label="Detailed log"
        sub="Verbose server diagnostic logging (resets to Off on server restart)"
        control={
          <SinkToggle
            checked={settings.general.detailedLog}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { general: { detailedLog: checked } })
            }
            label="Detailed server log"
          />
        }
      />

      <GitHubSettings
        open={open && section === 'general'}
        highlighted={highlightedId === GITHUB_SEARCH_ITEM.id}
      />

      <SignedInDevicesSettings
        open={open && section === 'general'}
        highlighted={highlightedId === SIGNED_IN_DEVICES_SEARCH_ITEM.id}
      />
      <LogOutSettings highlighted={highlightedId === LOG_OUT_SEARCH_ITEM.id} />

      <SettingRow
        id="general-version"
        highlighted={highlightedId === 'general-version'}
        label="Version"
        sub={diagnostics ? versionText(diagnostics) : 'Loading…'}
        control={
          <SinkButton
            kind="secondary"
            size="S"
            label="What’s new"
            onClick={() => setWhatsNewOpen(true)}
          />
        }
      />
      <NewVersionsSettings
        allowed={settings.general.newVersions}
        highlighted={highlightedId === NEW_VERSIONS_SEARCH_ITEM.id}
        onUpdateSettings={onUpdateSettings}
        onCopyText={onCopyText}
      />
      <WhatsNewSetting
        on={settings.general.whatsNew}
        highlighted={highlightedId === WHATS_NEW_SEARCH_ITEM.id}
        onUpdateSettings={onUpdateSettings}
      />

      <SettingGroupHeader title="Diagnostics" />
      <div
        id="setting-general-diagnostics"
        style={{
          background: 'var(--surface-3)',
          borderRadius: 'var(--radius-16)',
          padding: 12,
          margin: '4px 4px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          boxShadow:
            highlightedId === 'general-diagnostics'
              ? 'inset 0 0 0 2px var(--outline-focus)'
              : undefined,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
            Diagnostics report
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <SinkButton
              kind="secondary"
              surface="popup"
              size="S"
              label={diagnosticsLoading ? 'Loading…' : 'Refresh'}
              disabled={diagnosticsLoading}
              onClick={() => void loadDiagnostics()}
            />
            <SinkButton
              kind="secondary"
              surface="popup"
              size="S"
              icon="copy"
              label="Copy"
              disabled={!diagnostics}
              onClick={() => {
                if (!diagnostics) return;
                onCopyText(JSON.stringify(diagnostics, null, 2), 'Diagnostics report');
              }}
            />
          </div>
        </div>

        {diagnostics ? (
          <pre
            style={{
              margin: 0,
              padding: '10px 12px',
              background: 'var(--surface-1)',
              borderRadius: 'var(--radius-12)',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              lineHeight: 1.6,
              color: 'var(--text-2)',
              maxHeight: 220,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {JSON.stringify(diagnostics, null, 2)}
          </pre>
        ) : (
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
            {diagnosticsLoading ? 'Collecting diagnostics…' : 'Click Refresh to load diagnostics.'}
          </span>
        )}
      </div>

      <SettingRow
        id="general-reset"
        highlighted={highlightedId === 'general-reset'}
        label="Reset all settings"
        sub="Restore Harnesses, Models, Chat, Notifications, Appearance, and General settings to defaults"
        control={
          <SinkButton
            kind="destructive"
            size="S"
            label="Reset all"
            onClick={() => setResetConfirmOpen(true)}
          />
        }
      />
      <ExportImportSettings
        settings={settings}
        layout={activeLayout}
        themes={sink.themes}
        highlightedId={highlightedId}
        applyLayout={applyLiveLayout}
        runWithTurnOffCheck={runWithTurnOffCheck}
        modulesTurningOff={modulesTurningOff}
        onDone={(m) => sink.pushToast(m)}
      />
    </>
  );
}
