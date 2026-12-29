import { UPDATE_COMMAND, releasePage, type UpdateSettingsRequest } from '@sink/shared';
import { saveSetting } from '../../lib/save-setting';
import { UPDATE_COMMAND_NAME } from '../../lib/update-notice';
import { useUpdateStatus } from '../../state/updates';
import { SinkButton, SinkToggle } from '../primitives';
import { SettingRow } from './SettingParts';

export const NEW_VERSIONS_SEARCH_ITEM = {
  id: 'general-new-versions',
  section: 'general',
  label: 'Check for updates',
  keywords: 'new versions release notes available github newest upgrade automatic',
} as const;

/**
 * Settings → General, under Version: whether Sink may ask for its newest release, and how to update when there is one.
 * Nothing shows in a copy of Sink that isn't from an image.
 */
export function NewVersionsSettings({
  allowed,
  highlighted,
  onUpdateSettings,
  onCopyText,
}: {
  allowed: boolean;
  highlighted: boolean;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<unknown>;
  onCopyText: (text: string, label: string) => void;
}) {
  const status = useUpdateStatus(allowed);
  if (!status?.canCheck) return null;
  return (
    <>
      {status.newer ? (
        <div
          id="setting-general-update"
          style={{
            background: 'var(--surface-3)',
            borderRadius: 'var(--radius-16)',
            padding: 12,
            margin: '4px 4px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            fontSize: 13,
            lineHeight: '19px',
            color: 'var(--text-3)',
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
            <span style={{ fontWeight: 600, color: 'var(--text-1)' }}>
              Sink {status.newer} is available
            </span>
            <SinkButton
              kind="secondary"
              surface="popup"
              size="S"
              icon="copy"
              label="Copy"
              onClick={() => onCopyText(UPDATE_COMMAND, UPDATE_COMMAND_NAME)}
            />
          </div>
          <code
            style={{
              padding: '10px 12px',
              background: 'var(--surface-1)',
              borderRadius: 'var(--radius-12)',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              color: 'var(--text-2)',
              wordBreak: 'break-word',
            }}
          >
            {UPDATE_COMMAND}
          </code>
          <span>
            Run this in Sink’s folder, in a terminal on the computer or server Sink runs on, not in
            Sink’s own Terminal. With Dockhand, redeploy the stack instead. An update stops running
            agents.
          </span>
          <a
            href={releasePage(status.newer)}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--text-2)' }}
          >
            What’s new in {status.newer}
          </a>
        </div>
      ) : null}
      <SettingRow
        id={NEW_VERSIONS_SEARCH_ITEM.id}
        highlighted={highlighted}
        label={NEW_VERSIONS_SEARCH_ITEM.label}
        sub="Sink asks GitHub about once a day for its newest version. GitHub sees the internet address Sink runs at, and nothing about you."
        control={
          <SinkToggle
            checked={allowed}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { general: { newVersions: checked } })
            }
            label={NEW_VERSIONS_SEARCH_ITEM.label}
          />
        }
      />
    </>
  );
}
