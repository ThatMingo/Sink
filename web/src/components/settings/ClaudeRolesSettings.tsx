// Settings → Models: Claude Code's model roles, one list for every Claude Code chat (M3, docs/WORK/M3-PLAN.md). Each
// role is one dropdown with every model Claude Code can use, of every provider, grouped by provider, and Claude Code's
// own sign-in models; at the top, Claude Code's own choice.
import {
  CLAUDE_ROLE_SETTINGS,
  type ClaudeModelRole,
  type HarnessCapabilitiesCache,
  type LiteLLMSettings,
  type Provider,
} from '@sink/shared';
import { useState } from 'react';
import { SinkPill, SinkPopup, type SinkPopupEntry } from '../primitives';
import { CLAUDE_ROLES, ROLE_OWN_CHOICE, ROLE_OWN_CHOICE_NOTE } from './claude-roles';
import { chosenModel, modelEntries } from './model-entries';
import { SettingGroupHeader, SettingRow } from './SettingParts';

export function ClaudeRolesSettings({
  litellm,
  models,
  providers,
  onChange,
}: {
  litellm: LiteLLMSettings;
  /** Claude Code's models as the model picker lists them, by picker name. */
  models: HarnessCapabilitiesCache['models'];
  providers: readonly Provider[];
  onChange: (patch: Partial<LiteLLMSettings>) => void;
}) {
  const [open, setOpen] = useState<ClaudeModelRole | null>(null);
  return (
    <>
      <SettingGroupHeader title="Claude Code role mappings" />
      <div style={{ padding: '0 8px 6px', fontSize: 12, color: 'var(--text-3)' }}>
        For subagents and background jobs. A chat always runs on the model you pick for it.
      </div>
      {CLAUDE_ROLES.map(({ role, label, sub }) => {
        const key = CLAUDE_ROLE_SETTINGS[role];
        const chosen = (litellm[key] ?? '').trim();
        const shown = chosenModel(models, chosen, ROLE_OWN_CHOICE, providers);
        const isOpen = open === role;
        const choose = (id: string) => {
          setOpen(null);
          onChange({ [key]: id });
        };
        const items: SinkPopupEntry[] = [
          {
            id: '__own__',
            label: ROLE_OWN_CHOICE,
            second: ROLE_OWN_CHOICE_NOTE,
            chosen: !chosen,
            onClick: () => choose(''),
          },
          ...modelEntries(models, chosen, choose),
        ];
        return (
          <SettingRow
            key={role}
            label={label}
            sub={sub}
            control={
              <div style={{ position: 'relative', minWidth: 0 }} data-sink-claude-role={role}>
                <SinkPill
                  kind="picker"
                  fit
                  label={shown.label}
                  second={shown.note}
                  title={[shown.label, shown.note].filter(Boolean).join(' · ')}
                  open={isOpen}
                  onClick={() => setOpen(isOpen ? null : role)}
                />
                {isOpen ? (
                  <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                    <SinkPopup
                      width={320}
                      maxHeight={340}
                      ariaLabel={label}
                      onClose={() => setOpen(null)}
                      items={items}
                    />
                  </div>
                ) : null}
              </div>
            }
          />
        );
      })}
    </>
  );
}
