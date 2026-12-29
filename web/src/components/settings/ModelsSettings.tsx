// Settings → Models: the computers the own servers run on, each provider's model limits, Claude Code's one role list,
// and the default models for Codex and Pi. Settings of a harness that isn't installed are hidden, and kept.
import { harnessTraits, machineState, modelMachines } from '@sink/shared';
import { useProviderChecks } from '../../lib/commit-message-models';
import { SinkSign } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import type { SettingsModalState } from '../SettingsModal';
import { saveSetting } from '../../lib/save-setting';
import { ProviderModelsSettings } from './ProviderModelsSettings';
import { ClaudeRolesSettings } from './ClaudeRolesSettings';
import type { ModelRole } from './model-roles';
import { shownHarnessIds } from '../../lib/shown-harnesses';
import { useSink } from '../../state/store';

const DEFAULT_MODELS = {
  codex: { name: 'Codex', key: 'defaultCodexModel' },
  pi: { name: 'Pi', key: 'defaultPiModel' },
} as const satisfies Record<ModelRole, { name: string; key: string }>;

export function ModelsSettings({ s }: { s: SettingsModalState }) {
  const {
    settings,
    onUpdateSettings,
    highlightedId,
    setEditingModelLimit,
    modelRoles,
    renderModelRoleSelector,
  } = s;
  const sink = useSink();
  const providers = settings.providers ?? [];
  // One set of checks for the whole section (every provider, own servers again every minute: PROVIDERS.md "Models").
  const checks = useProviderChecks(providers.length > 0);
  const machines = modelMachines(providers, checks ?? []);
  return (
    <>
      {machines.length ? (
        <SettingRow
          id="model-machines"
          highlighted={highlightedId === 'model-machines'}
          label="Model machines"
          sub={
            machines.some((m) => m.online === false)
              ? 'A computer that is off keeps its models in the lists, marked offline. Sink checks again every minute.'
              : 'The computers your own servers run on. Sink checks them every minute.'
          }
          control={
            <div
              data-sink-model-machines=""
              style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 12 }}
            >
              {machines.map((m) => (
                <span
                  key={m.host}
                  data-sink-model-machine={m.host}
                  data-online={m.online === null ? 'unknown' : String(m.online)}
                  title={`${m.host}: ${m.servers.join(', ')}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    color:
                      m.online === false
                        ? 'var(--failed)'
                        : m.online && !m.notRunning.length
                          ? 'var(--connected)'
                          : 'var(--text-3)',
                  }}
                >
                  <SinkSign kind={m.online === false ? 'dotOff' : 'dotOn'} />
                  {m.servers.join(', ')} {machineState(m)}
                </span>
              ))}
            </div>
          }
        />
      ) : null}

      <ProviderModelsSettings
        providers={providers}
        checks={checks}
        highlighted={highlightedId === 'model-limits'}
        onEditingChange={setEditingModelLimit}
      />

      {shownHarnessIds(settings.harnesses.added, sink.harnesses)
        .filter((id) => harnessTraits(id).hasModelRoles)
        .map((id) => (
          <ClaudeRolesSettings
            key={id}
            litellm={settings.litellm}
            models={sink.capabilities[id]?.models ?? []}
            providers={providers}
            onChange={(patch) => saveSetting(onUpdateSettings, { litellm: patch })}
          />
        ))}

      {modelRoles.length > 0 ? (
        <SettingGroupHeader
          title={`Default ${modelRoles.length === 1 ? 'model' : 'models'} for ${modelRoles.map((role) => DEFAULT_MODELS[role].name).join(' & ')}`}
        />
      ) : null}
      {modelRoles.map((role) => {
        const { name, key } = DEFAULT_MODELS[role];
        return renderModelRoleSelector(
          role,
          `Default ${name} model`,
          `Used for new ${name} sessions`,
          settings.litellm[key] ?? '',
          (val) => saveSetting(onUpdateSettings, { litellm: { [key]: val } }),
        );
      })}
    </>
  );
}
