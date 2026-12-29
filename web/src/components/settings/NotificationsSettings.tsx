// Settings → Notifications: what Sink tells you about, and how.
import { SinkButton, SinkToggle } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import type { SettingsModalState } from '../SettingsModal';
import { saveSetting } from '../../lib/save-setting';

export function NotificationsSettings({ s }: { s: SettingsModalState }) {
  const {
    settings,
    notificationSupport,
    onUpdateSettings,
    onRequestNotificationPermission,
    highlightedId,
  } = s;
  return (
    <>
      <SettingRow
        id="notif-permission"
        highlighted={highlightedId === 'notif-permission'}
        label="Browser notifications"
        sub={
          notificationSupport === 'granted'
            ? 'System browser notifications are enabled for background tabs.'
            : notificationSupport === 'denied'
              ? 'Blocked in browser site settings. In-tab banners and tab title badge stay active.'
              : notificationSupport === 'unsupported'
                ? 'Unavailable in non-HTTPS context (e.g. HTTP over WireGuard). Sink falls back to in-tab banners and the (N) Sink tab title.'
                : 'Allow browser notifications to be alerted when the Sink tab is in the background.'
        }
        inlineNote={
          notificationSupport === 'granted'
            ? 'Allowed'
            : notificationSupport === 'denied'
              ? 'Blocked'
              : notificationSupport === 'unsupported'
                ? 'In-tab fallback'
                : 'Not requested'
        }
        inlineTone={
          notificationSupport === 'granted'
            ? 'muted'
            : notificationSupport === 'denied'
              ? 'failed'
              : 'warn'
        }
        control={
          notificationSupport === 'default' ? (
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label="Enable notifications"
              onClick={() => void onRequestNotificationPermission()}
            />
          ) : null
        }
      />

      <SettingGroupHeader title="Alert me when" />

      <SettingRow
        id="notif-approval"
        highlighted={highlightedId === 'notif-approval'}
        label="Agent needs approval"
        sub="Tab title always shows waiting approval count even when off"
        control={
          <SinkToggle
            checked={settings.notifications.agentNeedsApproval}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, {
                notifications: { agentNeedsApproval: checked },
              })
            }
            label="Notify when agent needs approval"
          />
        }
      />

      <SettingRow
        id="notif-finished"
        highlighted={highlightedId === 'notif-finished'}
        label="Agent finished"
        control={
          <SinkToggle
            checked={settings.notifications.agentFinished}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { notifications: { agentFinished: checked } })
            }
            label="Notify when agent finishes"
          />
        }
      />

      <SettingRow
        id="notif-failed"
        highlighted={highlightedId === 'notif-failed'}
        label="Agent failed"
        control={
          <SinkToggle
            checked={settings.notifications.agentFailed}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { notifications: { agentFailed: checked } })
            }
            label="Notify when agent fails"
          />
        }
      />

      <SettingRow
        id="notif-active"
        highlighted={highlightedId === 'notif-active'}
        label="Notify for active session"
        sub="Show alerts even when you are already viewing the session"
        control={
          <SinkToggle
            checked={settings.notifications.notifyActiveSession}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, {
                notifications: { notifyActiveSession: checked },
              })
            }
            label="Notify for active session"
          />
        }
      />

      <SettingGroupHeader title="Modules" />
      <SettingRow
        id="notif-module-failed"
        highlighted={highlightedId === 'notif-module-failed'}
        label="Notify when a Module fails"
        sub="Only while none of its Panels is shown in full."
        control={
          <SinkToggle
            checked={settings.notifications.moduleFailed}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, {
                notifications: { moduleFailed: checked },
              })
            }
            label="Notify when a Module fails"
          />
        }
      />
    </>
  );
}
