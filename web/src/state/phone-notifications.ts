import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_PHONE_ALERTS, type PhoneAlerts } from '@sink/shared';
import { api } from './api';

function unavailableReason(): string | null {
  if (!window.isSecureContext) return 'Phone notifications need HTTPS.';
  if (
    /iPhone|iPad|iPod/.test(navigator.userAgent) &&
    !window.matchMedia('(display-mode: standalone)').matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone
  ) {
    return 'Open Sink from your iPhone Home Screen to turn on notifications.';
  }
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'This browser does not support phone notifications.';
  }
  return null;
}

type NotificationSetup = {
  registration: ServiceWorkerRegistration;
  publicKey: string;
  subscription: PushSubscription | null;
};

export function usePhoneNotifications() {
  const [unavailable, setUnavailable] = useState(unavailableReason);
  const [setup, setSetup] = useState<NotificationSetup | null>(null);
  const [status, setStatus] = useState({ enabled: false, busy: false, error: '' });
  const [alerts, setAlertsState] = useState<PhoneAlerts>(DEFAULT_PHONE_ALERTS);
  const changing = useRef(false);

  useEffect(() => {
    if (unavailable) return;
    let cancelled = false;
    const load = async () => {
      try {
        const { publicKey, endpoint, alerts: saved } = await api.phoneNotifications();
        if (cancelled) return;
        if (!publicKey) {
          setUnavailable('Phone notifications are not set up on this server.');
          return;
        }
        await navigator.serviceWorker.register('/phone-notifications.js');
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (cancelled) return;
        setSetup({ registration, publicKey, subscription });
        setAlertsState(saved);
        setStatus({
          enabled: Boolean(
            subscription &&
            endpoint === subscription.endpoint &&
            Notification.permission === 'granted',
          ),
          busy: false,
          error: '',
        });
      } catch {
        if (!cancelled)
          setUnavailable('Could not set up phone notifications. Reload Sink to try again.');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [unavailable]);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      if (!setup || changing.current) return;
      changing.current = true;
      setStatus((previous) => ({ ...previous, busy: true, error: '' }));
      try {
        if (enabled) {
          if (Notification.permission === 'denied') throw new Error('Notifications blocked.');
          const subscription =
            setup.subscription ??
            (await setup.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: setup.publicKey,
            }));
          setSetup({ ...setup, subscription });
          await api.enablePhoneNotifications(subscription.toJSON(), alerts);
        } else {
          await api.disablePhoneNotifications();
          const removed = await setup.subscription?.unsubscribe().catch(() => false);
          if (removed) setSetup({ ...setup, subscription: null });
          const alerts = await setup.registration.getNotifications().catch(() => []);
          alerts.forEach((alert) => alert.close());
        }
        setStatus({ enabled, busy: false, error: '' });
      } catch (error) {
        const message =
          Notification.permission === 'denied'
            ? 'Allow notifications for Sink in your device settings, then try again.'
            : error instanceof Error
              ? error.message
              : 'Could not change notifications.';
        setStatus((previous) => ({ ...previous, busy: false, error: message }));
      } finally {
        changing.current = false;
      }
    },
    [setup, alerts],
  );

  /** Which news this phone gets; saved on the server, which sends them. */
  const setAlerts = useCallback(
    async (next: PhoneAlerts) => {
      if (!setup?.subscription || changing.current) return;
      changing.current = true;
      setStatus((previous) => ({ ...previous, busy: true, error: '' }));
      let error = '';
      try {
        await api.enablePhoneNotifications(setup.subscription.toJSON(), next);
        setAlertsState(next);
      } catch (err) {
        error = err instanceof Error ? err.message : 'Could not change notifications.';
      }
      setStatus((previous) => ({ ...previous, busy: false, error }));
      changing.current = false;
    },
    [setup],
  );

  const clearClosedApprovals = useCallback(
    async (pendingIds: ReadonlySet<string>) => {
      if (!setup) return;
      const alerts = await setup.registration.getNotifications().catch(() => []);
      for (const alert of alerts) {
        if (
          alert.tag.startsWith('approval:') &&
          !pendingIds.has(alert.tag.slice('approval:'.length))
        )
          alert.close();
      }
    },
    [setup],
  );

  const stopAlertsAfterLogout = useCallback(async () => {
    if (!setup) return;
    await setup.subscription?.unsubscribe().catch(() => false);
    const alerts = await setup.registration.getNotifications().catch(() => []);
    alerts.forEach((alert) => alert.close());
  }, [setup]);

  return {
    ...status,
    ready: Boolean(setup),
    unavailable,
    alerts,
    setAlerts,
    setEnabled,
    clearClosedApprovals,
    stopAlertsAfterLogout,
  };
}
