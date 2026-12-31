// Settings → Harnesses: the harness list, install, update, colours, capabilities and adding one.
import {
  type AskingSettings,
  CAPABILITY_METADATA,
  type CapabilityState,
  harnessInfo,
  hasChatSessions,
  isAcpHarnessId,
  testedUpTo,
} from '@sink/shared';
import { useState } from 'react';
import { emptiedAfter } from '../../lib/after-save';
import { HARNESS_SWATCHES, normalizeHex } from '../../lib/theme';
import {
  SinkButton,
  SinkIcon,
  SinkIconButton,
  SinkPill,
  SinkPopup,
  type SinkPopupEntry,
  SinkSign,
  SinkTextField,
} from '../primitives';
import { AcpProviderPicker } from './AcpProviderPicker';
import { HarnessRulesFilePart } from './HarnessRulesFilePart';
import { HarnessSignInPart } from './HarnessSignInPart';
import { AskingLimits, HarnessAskingPart } from './AskingSettings';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import type { SettingsModalState } from '../SettingsModal';
import { saveSetting } from '../../lib/save-setting';

const IDLE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 5, label: '5 minutes' },
  { value: 10, label: '10 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '60 minutes' },
  { value: 0, label: 'Never' },
];

function renderCapabilityCell(state: CapabilityState, note?: string) {
  if (state === 'available') {
    return (
      <span title={note ?? 'Available'} style={{ display: 'inline-flex' }}>
        <SinkIcon icon="check" size={14} color="var(--connected)" />
      </span>
    );
  }
  if (state === 'unavailable') {
    return (
      <span title={note ?? 'Unavailable'} style={{ display: 'inline-flex' }}>
        <SinkIcon icon="minus" size={14} color="var(--text-4)" />
      </span>
    );
  }
  return (
    <span
      title={note ?? 'Unknown'}
      style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}
    >
      ?
    </span>
  );
}

/** Adds a harness that speaks ACP: a name and the command that starts it. */
function AddHarnessForm({
  onAdd,
  highlighted,
}: {
  onAdd: (name: string, command: string) => Promise<void>;
  highlighted: boolean;
}) {
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setAdding(true);
    setError(null);
    try {
      await onAdd(name.trim(), command.trim());
      setName((shown) => emptiedAfter(name, shown));
      setCommand((shown) => emptiedAfter(command, shown));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The harness could not be added.');
    } finally {
      setAdding(false);
    }
  };
  return (
    <div
      id="setting-add-harness"
      style={{
        margin: '4px 4px 8px',
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-16)',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <SinkTextField
          surface="popup"
          value={name}
          onChange={setName}
          placeholder="Name"
          width={150}
          clearable={false}
        />
        <div style={{ flex: 1, minWidth: 180, display: 'flex' }}>
          <SinkTextField
            mono
            surface="popup"
            value={command}
            onChange={setCommand}
            placeholder="ACP start command"
            clearable={false}
          />
        </div>
        <SinkButton
          kind="secondary"
          surface="popup"
          size="S"
          label={adding ? 'Adding…' : 'Add'}
          disabled={adding || !name.trim() || !command.trim()}
          onClick={() => void add()}
        />
      </div>
      {error ? (
        <span role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--failed)' }}>
          {error}
        </span>
      ) : (
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
          For a harness that speaks the Agent Client Protocol (ACP). Once added, choose the provider
          whose address and key it gets.
        </span>
      )}
    </div>
  );
}

export function HarnessesSettings({ s }: { s: SettingsModalState }) {
  const {
    settings,
    onUpdateSettings,
    onCloseHarnessProcess,
    sink,
    installHarnessFn,
    highlightedId,
    expandedHarnesses,
    setExpandedHarnesses,
    capabilitiesOpen,
    setCapabilitiesOpen,
    openPicker,
    setOpenPicker,
    colorPickerHarness,
    setColorPickerHarness,
    customHex,
    setCustomHex,
    updatingHarness,
    installingHarness,
    setInstallingHarness,
    deletingHarness,
    setDeleteConfirmHarness,
    updateFeedback,
    setUpdateFeedback,
    runUpdate,
    harnessMap,
    installedHarnessIds,
    availableToInstallIds,
    workingHarnessIds,
    getHarnessColor,
  } = s;
  const saveAsking = (asking: Partial<AskingSettings>) =>
    saveSetting(onUpdateSettings, { harnesses: { asking } });
  // Never throws: a failed install is shown under the harness.
  const runInstall = async (hid: (typeof availableToInstallIds)[number]) => {
    const displayName = harnessInfo(hid, settings.harnesses.added).displayName;
    setInstallingHarness(hid);
    setUpdateFeedback((prev) => {
      const next = { ...prev };
      delete next[hid];
      return next;
    });
    try {
      const res = await installHarnessFn(hid);
      if (res.ok) {
        setExpandedHarnesses((prev) => ({ ...prev, [hid]: true }));
      }
      const installedVer = res.newVersion ?? res.version;
      setUpdateFeedback((prev) => ({
        ...prev,
        [hid]: {
          ok: res.ok,
          message: res.ok
            ? installedVer
              ? `Installed v${installedVer}`
              : res.message || `Installed ${displayName}`
            : res.error || res.message || 'Install failed.',
        },
      }));
    } catch (err) {
      setUpdateFeedback((prev) => ({
        ...prev,
        [hid]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Install failed.',
        },
      }));
    } finally {
      setInstallingHarness(null);
    }
  };
  const askingLimits = (
    <AskingLimits
      asking={settings.harnesses.asking}
      highlightedId={highlightedId}
      onChange={saveAsking}
    />
  );

  return (
    <>
      <SettingRow
        id="default-harness"
        highlighted={highlightedId === 'default-harness'}
        label="Default harness"
        sub="Used first when starting a new session"
        inlineNote={installedHarnessIds.length === 0 ? 'No harness installed' : undefined}
        inlineTone={installedHarnessIds.length === 0 ? 'warn' : 'muted'}
        control={
          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              width={160}
              disabled={installedHarnessIds.length === 0}
              label={
                installedHarnessIds.length === 0
                  ? 'None'
                  : settings.harnesses.defaultHarness &&
                      installedHarnessIds.includes(settings.harnesses.defaultHarness)
                    ? harnessInfo(settings.harnesses.defaultHarness, settings.harnesses.added)
                        .displayName
                    : 'Ask each time'
              }
              open={openPicker === 'default-harness'}
              onClick={() =>
                setOpenPicker(openPicker === 'default-harness' ? null : 'default-harness')
              }
            />
            {openPicker === 'default-harness' && installedHarnessIds.length > 0 ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={220}
                  ariaLabel="Default harness"
                  onClose={() => setOpenPicker(null)}
                  items={[
                    {
                      id: 'none',
                      label: 'Ask each time',
                      chosen: settings.harnesses.defaultHarness === null,
                      onClick: () => {
                        setOpenPicker(null);
                        saveSetting(onUpdateSettings, {
                          harnesses: { defaultHarness: null },
                        });
                      },
                    },
                    ...installedHarnessIds.map((hid): SinkPopupEntry => ({
                      id: hid,
                      sign: 'badge',
                      signText: harnessInfo(hid, settings.harnesses.added).badge,
                      harness: getHarnessColor(hid),
                      label: harnessInfo(hid, settings.harnesses.added).displayName,
                      chosen: settings.harnesses.defaultHarness === hid,
                      onClick: () => {
                        setOpenPicker(null);
                        saveSetting(onUpdateSettings, {
                          harnesses: { defaultHarness: hid },
                        });
                      },
                    })),
                  ]}
                />
              </div>
            ) : null}
          </div>
        }
      />

      <SettingRow
        id="idle-time"
        highlighted={highlightedId === 'idle-time'}
        label="Harness idle time"
        sub="Close idle harness processes after inactivity"
        control={
          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              width={160}
              disabled={installedHarnessIds.length === 0}
              label={
                IDLE_OPTIONS.find((o) => o.value === settings.harnesses.idleMinutes)?.label ??
                `${settings.harnesses.idleMinutes} minutes`
              }
              open={openPicker === 'idle-time'}
              onClick={() => setOpenPicker(openPicker === 'idle-time' ? null : 'idle-time')}
            />
            {openPicker === 'idle-time' && installedHarnessIds.length > 0 ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={180}
                  ariaLabel="Harness idle time"
                  onClose={() => setOpenPicker(null)}
                  items={IDLE_OPTIONS.map((opt) => ({
                    id: String(opt.value),
                    label: opt.label,
                    chosen: settings.harnesses.idleMinutes === opt.value,
                    onClick: () => {
                      setOpenPicker(null);
                      saveSetting(onUpdateSettings, {
                        harnesses: { idleMinutes: opt.value },
                      });
                    },
                  }))}
                />
              </div>
            ) : null}
          </div>
        }
      />

      {installedHarnessIds.length > 0 ? askingLimits : null}

      {/* Installed Harnesses */}
      {installedHarnessIds.length > 0 ? (
        <>
          <SettingGroupHeader title="Harnesses" />

          <div
            id="setting-harness-cards"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '4px 4px 8px',
            }}
          >
            {installedHarnessIds.map((hid) => {
              const meta = harnessInfo(hid, settings.harnesses.added);
              const status = harnessMap.get(hid);
              const color = getHarnessColor(hid);
              const isExpanded = expandedHarnesses[hid];
              const connected = status?.connectionState === 'connected';
              const warnings = status?.warnings ?? [];
              const testedVersion = testedUpTo(hid, status?.version);
              const processes = status?.runningProcesses ?? [];
              const updateInfo = status?.updateInfo;
              const hasUpdate = Boolean(updateInfo?.updateAvailable && updateInfo.latestVersion);
              const fb = updateFeedback[hid];
              const isHarnessWorking = workingHarnessIds.has(hid);
              const canUninstall = status?.canUninstall !== false;
              // An added harness is only a name and a command in Sink: there is nothing to uninstall.
              const removeWord = isAcpHarnessId(hid) ? 'Delete' : 'Uninstall';
              const deleteDisabled = deletingHarness !== null || isHarnessWorking || !canUninstall;
              const deleteDisabledReason = isHarnessWorking
                ? `A session of ${meta.displayName} is working`
                : !canUninstall
                  ? status?.uninstallDisabledReason ||
                    `${meta.displayName} was installed outside Sink and cannot be deleted here`
                  : undefined;

              const statusSummaryParts = [
                status?.statusLabel ?? 'Checking…',
                hasUpdate ? 'Update available' : null,
                !isExpanded && processes.length > 0 ? `${processes.length} running` : null,
              ].filter(Boolean);

              return (
                <div
                  key={hid}
                  style={{
                    background: 'var(--surface-3)',
                    borderRadius: 'var(--radius-16)',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    boxShadow:
                      highlightedId === 'harness-cards'
                        ? 'inset 0 0 0 2px var(--outline-focus)'
                        : undefined,
                  }}
                >
                  {/* Top row (28px) */}
                  <div
                    style={{
                      minHeight: 28,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHarnesses((prev) => ({
                          ...prev,
                          [hid]: !prev[hid],
                        }))
                      }
                      style={{
                        flex: 1,
                        minWidth: 0,
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        textAlign: 'left',
                      }}
                    >
                      <SinkSign
                        kind="badge"
                        size="xl"
                        text={meta.badge}
                        harness={color}
                        dim={!connected}
                      />
                      <span
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: 'var(--text-1)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {meta.displayName}
                      </span>
                      {!canUninstall ? (
                        <span
                          style={{
                            height: 20,
                            padding: '0 7px',
                            borderRadius: 'var(--radius-pill)',
                            background: 'var(--surface-4)',
                            fontSize: 11,
                            fontWeight: 600,
                            lineHeight: '20px',
                            color: 'var(--text-3)',
                            flexShrink: 0,
                          }}
                        >
                          External
                        </span>
                      ) : null}
                      <SinkSign kind={connected ? 'dotOn' : 'dotOff'} />
                      <span
                        style={{
                          fontSize: 13,
                          color: 'var(--text-3)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {statusSummaryParts.join(' · ')}
                      </span>
                      {warnings.length > 0 ? (
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            color: 'var(--warning)',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                        >
                          · {warnings.length} {warnings.length === 1 ? 'warning' : 'warnings'}
                        </span>
                      ) : null}
                    </button>

                    {/* Uninstall, or Delete for an added harness (HARNESSES.md; shown when card is open) */}
                    {isExpanded ? (
                      <SinkButton
                        kind="destructive"
                        size="S"
                        label={
                          deletingHarness !== hid
                            ? removeWord
                            : removeWord === 'Delete'
                              ? 'Deleting…'
                              : 'Uninstalling…'
                        }
                        disabled={deleteDisabled}
                        title={deleteDisabledReason ?? `${removeWord} ${meta.displayName}`}
                        onClick={() => setDeleteConfirmHarness(hid)}
                      />
                    ) : null}

                    {/* Color swatch */}
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        aria-label={`Choose color for ${meta.displayName}`}
                        title="Harness color"
                        onClick={() => {
                          if (colorPickerHarness === hid) {
                            setColorPickerHarness(null);
                          } else {
                            setCustomHex(color);
                            setColorPickerHarness(hid);
                          }
                        }}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          border: 'none',
                          background: color,
                          padding: 0,
                          flexShrink: 0,
                        }}
                      />

                      {colorPickerHarness === hid ? (
                        <div
                          style={{
                            position: 'absolute',
                            top: 28,
                            right: 0,
                            zIndex: 260,
                          }}
                        >
                          <SinkPopup
                            place="card"
                            width={230}
                            ariaLabel={`${meta.displayName} color`}
                            onClose={() => setColorPickerHarness(null)}
                          >
                            <span
                              style={{
                                fontSize: 12,
                                fontWeight: 600,
                                color: 'var(--text-3)',
                                padding: '2px 6px 6px',
                              }}
                            >
                              Harness color
                            </span>
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: 8,
                                padding: '0 6px 8px',
                              }}
                            >
                              {HARNESS_SWATCHES.map((sw) => {
                                const chosen = normalizeHex(color) === normalizeHex(sw);
                                return (
                                  <button
                                    key={sw}
                                    type="button"
                                    aria-label={`Select color ${sw}`}
                                    onClick={() => {
                                      setCustomHex(sw);
                                      saveSetting(onUpdateSettings, {
                                        harnesses: {
                                          colors: {
                                            ...settings.harnesses.colors,
                                            [hid]: sw,
                                          },
                                        },
                                      });
                                      setColorPickerHarness(null);
                                    }}
                                    style={{
                                      width: 24,
                                      height: 24,
                                      borderRadius: '50%',
                                      border: 'none',
                                      background: sw,
                                      boxShadow: chosen
                                        ? '0 0 0 2px var(--surface-4), 0 0 0 4px var(--text-1)'
                                        : undefined,
                                    }}
                                  />
                                );
                              })}
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '0 4px 2px',
                              }}
                            >
                              <SinkTextField
                                kind="field"
                                surface="popup"
                                mono
                                value={customHex}
                                onChange={setCustomHex}
                                placeholder="#A391FF"
                                clearable={false}
                              />
                              <SinkButton
                                kind="secondary"
                                surface="popup"
                                size="S"
                                label="Apply"
                                onClick={() => {
                                  const norm = normalizeHex(customHex, color);
                                  saveSetting(onUpdateSettings, {
                                    harnesses: {
                                      colors: {
                                        ...settings.harnesses.colors,
                                        [hid]: norm,
                                      },
                                    },
                                  });
                                  setColorPickerHarness(null);
                                }}
                              />
                            </div>
                          </SinkPopup>
                        </div>
                      ) : null}
                    </div>

                    <SinkIconButton
                      icon={isExpanded ? 'chevD' : 'chevR'}
                      size="S"
                      tone="quiet"
                      iconSize={12}
                      label={
                        isExpanded ? `Collapse ${meta.displayName}` : `Expand ${meta.displayName}`
                      }
                      onClick={() =>
                        setExpandedHarnesses((prev) => ({
                          ...prev,
                          [hid]: !prev[hid],
                        }))
                      }
                    />
                  </div>

                  {/* Expanded Body */}
                  {isExpanded ? (
                    <div
                      style={{
                        paddingLeft: 20,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      {/* Update button (ONLY shown when Check for updates found a newer version) */}
                      {hasUpdate ? (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10,
                          }}
                        >
                          <SinkButton
                            kind="secondary"
                            surface="popup"
                            size="S"
                            disabled={
                              updatingHarness === hid ||
                              (updateInfo ? !updateInfo.canUpdate : false)
                            }
                            label={
                              updatingHarness === hid
                                ? 'Updating…'
                                : `Update to ${updateInfo!.latestVersion}`
                            }
                            onClick={() => void runUpdate(hid)}
                          />
                          {updateInfo?.disabledReason ? (
                            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                              {updateInfo.disabledReason}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Version & Install source */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                          fontSize: 12,
                          color: 'var(--text-3)',
                        }}
                      >
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            color: 'var(--text-2)',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {isAcpHarnessId(hid)
                            ? status?.installSource
                            : status?.version
                              ? `v${status.version}`
                              : 'Version unknown'}
                        </span>
                        {isAcpHarnessId(hid) ? null : (
                          <span>
                            ·{' '}
                            {canUninstall
                              ? 'Installed by Sink'
                              : status?.installSource || 'Installed outside Sink'}
                          </span>
                        )}
                        {testedVersion ? <span>· Tested up to {testedVersion}</span> : null}
                      </div>

                      {(() => {
                        const added = settings.harnesses.added.find((h) => h.id === hid);
                        return added ? (
                          <AcpProviderPicker harness={added} providers={settings.providers} />
                        ) : null;
                      })()}

                      {status?.signIn ? (
                        <HarnessSignInPart
                          harnessId={hid}
                          harnessName={meta.displayName}
                          signIn={status.signIn}
                        />
                      ) : null}

                      {status?.rulesFile ? (
                        <HarnessRulesFilePart harnessId={hid} label={status.rulesFile.label} />
                      ) : null}

                      {hasChatSessions(hid) ? (
                        <HarnessAskingPart
                          harnessId={hid}
                          harnessName={meta.displayName}
                          asking={settings.harnesses.asking}
                          models={sink.capabilities[hid]?.models ?? []}
                          permissionModeGroups={sink.capabilities[hid]?.permissionModeGroups ?? []}
                          providers={settings.providers ?? []}
                          onChange={saveAsking}
                        />
                      ) : null}

                      {isHarnessWorking ? (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: 'var(--warning)',
                          }}
                        >
                          {removeWord}: a session of {meta.displayName} is working.
                        </span>
                      ) : !canUninstall ? (
                        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                          {status?.uninstallDisabledReason ||
                            'Installed outside Sink — delete it from the host environment.'}
                        </span>
                      ) : null}

                      {fb ? (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: fb.ok ? 'var(--connected)' : 'var(--failed)',
                          }}
                        >
                          {fb.message}
                        </span>
                      ) : null}

                      {status?.disconnectReason ? (
                        <div
                          style={{
                            fontSize: 13,
                            color: 'var(--failed)',
                            lineHeight: 1.45,
                            wordBreak: 'break-word',
                          }}
                        >
                          {status.disconnectReason}
                        </div>
                      ) : null}

                      {warnings.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {warnings.map((w) => (
                            <div
                              key={w.id}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 8,
                                padding: '8px 10px',
                                background: 'var(--surface-4)',
                                borderRadius: 'var(--radius-12)',
                              }}
                            >
                              <span style={{ marginTop: 2, display: 'inline-flex' }}>
                                <SinkSign kind="warning" />
                              </span>
                              <div
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 2,
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: 13,
                                    fontWeight: 600,
                                    color: 'var(--warning)',
                                  }}
                                >
                                  {w.title}
                                </span>
                                {w.detail ? (
                                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                                    {w.detail}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Running processes */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: 'var(--text-3)',
                          }}
                        >
                          Running ({processes.length})
                        </span>
                        {processes.length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--text-4)' }}>
                            No active processes
                          </span>
                        ) : (
                          processes.map((proc) => (
                            <div
                              key={proc.processId}
                              style={{
                                height: 28,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '0 6px',
                                borderRadius: 'var(--radius-10)',
                                background: 'var(--surface-4)',
                              }}
                            >
                              <SinkSign kind={proc.working ? 'working' : 'dotOn'} />
                              <span
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  fontSize: 12,
                                  fontFamily: 'var(--font-mono)',
                                  color: 'var(--text-2)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {proc.projectName || proc.projectPath}
                              </span>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: proc.working ? 600 : 400,
                                  color: proc.working ? 'var(--warning)' : 'var(--text-3)',
                                }}
                              >
                                {proc.working ? 'A session is working' : 'Idle'}
                              </span>
                              <SinkIconButton
                                icon="x"
                                size="S"
                                tone="danger"
                                iconSize={12}
                                disabled={proc.working}
                                label={
                                  proc.working
                                    ? 'Cannot close while a session is working'
                                    : 'Close harness process'
                                }
                                onClick={() => void onCloseHarnessProcess(proc.processId)}
                              />
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      {/* Available to install (uninstalled harnesses) */}
      {availableToInstallIds.length > 0 ? (
        <>
          <SettingGroupHeader title="Available to install" />
          <div
            id={installedHarnessIds.length === 0 ? 'setting-harness-cards' : undefined}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '4px 4px 8px',
            }}
          >
            {availableToInstallIds.map((hid) => {
              const meta = harnessInfo(hid, settings.harnesses.added);
              const color = getHarnessColor(hid);
              const isInstalling = installingHarness === hid;
              const fb = updateFeedback[hid];

              return (
                <div
                  key={hid}
                  style={{
                    background: 'var(--surface-3)',
                    borderRadius: 'var(--radius-16)',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      minHeight: 28,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <SinkSign kind="badge" size="xl" text={meta.badge} harness={color} />
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: 'var(--text-1)',
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      {meta.displayName}
                    </span>
                    <SinkButton
                      kind="secondary"
                      surface="popup"
                      size="S"
                      label={isInstalling ? 'Installing…' : 'Install'}
                      disabled={installingHarness !== null || deletingHarness !== null}
                      onClick={() => void runInstall(hid)}
                    />
                  </div>
                  {fb ? (
                    <span
                      style={{
                        paddingLeft: 36,
                        fontSize: 12,
                        fontWeight: 600,
                        color: fb.ok ? 'var(--connected)' : 'var(--failed)',
                      }}
                    >
                      {fb.message}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      <SettingGroupHeader title="Add harness" />
      <AddHarnessForm onAdd={sink.addHarness} highlighted={highlightedId === 'add-harness'} />

      {/* Expandable Compare capabilities matrix (installed harnesses only) */}
      {installedHarnessIds.length > 0 ? (
        <div id="setting-capabilities" style={{ padding: '4px 4px 12px' }}>
          <button
            type="button"
            aria-expanded={capabilitiesOpen}
            onClick={(e) => {
              setCapabilitiesOpen((v) => !v);
              if (capabilitiesOpen) return;
              // The table opens below the window's edge: bring it into view once it is there.
              const part = e.currentTarget.parentElement;
              requestAnimationFrame(() =>
                part?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
              );
            }}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'var(--text-2)',
              fontSize: 13,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 4px',
            }}
          >
            <span>Compare capabilities</span>
            <SinkIcon icon={capabilitiesOpen ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
          </button>

          {capabilitiesOpen ? (
            <div
              style={{
                marginTop: 6,
                background: 'var(--surface-3)',
                borderRadius: 'var(--radius-16)',
                padding: '8px 12px',
                overflowX: 'auto',
                boxShadow:
                  highlightedId === 'capabilities'
                    ? 'inset 0 0 0 2px var(--outline-focus)'
                    : undefined,
              }}
            >
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 13,
                }}
              >
                <thead>
                  <tr style={{ height: 28, color: 'var(--text-3)', fontSize: 12 }}>
                    <th style={{ textAlign: 'left', fontWeight: 700 }}>Capability</th>
                    {installedHarnessIds.map((hid) => (
                      <th
                        key={hid}
                        style={{
                          textAlign: 'center',
                          fontWeight: 700,
                          width: 84,
                        }}
                      >
                        {harnessInfo(hid, settings.harnesses.added).displayName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CAPABILITY_METADATA.map((cap) => (
                    <tr
                      key={cap.key}
                      style={{
                        height: 32,
                        borderTop: '1px solid var(--line-on-2)',
                      }}
                    >
                      <td style={{ color: 'var(--text-2)' }} title={cap.description}>
                        {cap.label}
                      </td>
                      {installedHarnessIds.map((hid) => {
                        const h = harnessMap.get(hid);
                        const st: CapabilityState = h?.capabilities[cap.key] ?? 'unknown';
                        const note = h?.capabilityNotes?.[cap.key];
                        return (
                          <td key={hid} style={{ textAlign: 'center' }}>
                            {renderCapabilityCell(st, note)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* With none installed, Available to install follows right under Harness idle time (DESIGN.md). */}
      {installedHarnessIds.length > 0 ? null : askingLimits}
    </>
  );
}
