import fs from 'node:fs';
import path from 'node:path';
import {
  generateVAPIDKeys,
  sendNotification,
  type PushSubscription,
  type VapidKeys,
} from 'web-push';
import {
  DEFAULT_PHONE_ALERTS,
  ENDED_ALERT_TITLE,
  endedAlert,
  readPhoneAlerts,
  type PhoneAlerts,
  type ServerEvent,
} from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';

type Login = { id: string; user: { username: string } };
type Subscription = {
  loginId: string;
  username: string;
  expiresAt: number;
  push: PushSubscription;
  /** What this phone wants to hear; missing in a file from before 2026-12-25. */
  alerts?: PhoneAlerts;
};
type PushState = { keys: VapidKeys; subscriptions: Subscription[] };
export type PhonePushSender = typeof sendNotification;

function isKey(value: unknown, length: number): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_-]+$/.test(value) &&
    Buffer.from(value, 'base64url').length === length
  );
}

export function parsePhoneSubscription(value: unknown): PushSubscription | null {
  if (!value || typeof value !== 'object') return null;
  const { endpoint, keys } = value as Partial<PushSubscription>;
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > 4096 ||
    !keys ||
    !isKey(keys.auth, 16) ||
    !isKey(keys.p256dh, 65) ||
    Buffer.from(keys.p256dh, 'base64url')[0] !== 4
  )
    return null;
  try {
    const url = new URL(endpoint);
    // The browser supplies its push provider. Keep the server from making requests to other hosts.
    const host = url.hostname;
    const provider =
      host.endsWith('.push.apple.com') ||
      host === 'fcm.googleapis.com' ||
      host === 'updates.push.services.mozilla.com' ||
      host.endsWith('.notify.windows.com');
    if (
      !provider ||
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      url.hash
    )
      return null;
    return { endpoint: url.href, keys: { auth: keys.auth, p256dh: keys.p256dh } };
  } catch {
    return null;
  }
}

const alertsOf = (entry?: Subscription): PhoneAlerts =>
  readPhoneAlerts(entry?.alerts) ?? DEFAULT_PHONE_ALERTS;

export class PhonePush {
  private readonly file: string;
  private state: PushState | null = null;
  private readonly vapidDetails?: VapidKeys & { subject: string };

  constructor(
    private readonly options: {
      dataDir: string;
      contact?: string;
      cookieTtlMs: number;
      users: Record<string, string>;
      report: (message: string) => void;
      send?: PhonePushSender;
      /** False once the sign-in that turned alerts on has ended. */
      isLoginLive?: (loginId: string) => boolean;
    },
  ) {
    this.file = path.join(options.dataDir, 'phone-push.json');
    const contact = options.contact ?? '';
    const canSend = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
    if (contact && !canSend) {
      options.report(
        'Set SINK_WEB_PUSH_CONTACT to an email address to enable phone notifications.',
      );
    }
    try {
      if (fs.existsSync(this.file)) {
        const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as PushState;
        if (
          !isKey(saved.keys?.publicKey, 65) ||
          !isKey(saved.keys?.privateKey, 32) ||
          !Array.isArray(saved.subscriptions)
        )
          throw new Error('Invalid phone push state');
        this.state = {
          keys: saved.keys,
          subscriptions: saved.subscriptions.filter(
            (entry) =>
              entry &&
              typeof entry.loginId === 'string' &&
              typeof entry.username === 'string' &&
              Number.isFinite(entry.expiresAt) &&
              parsePhoneSubscription(entry.push),
          ),
        };
      } else if (canSend) {
        this.write({ keys: generateVAPIDKeys(), subscriptions: [] });
      }
      if (canSend && this.state)
        this.vapidDetails = { ...this.state.keys, subject: 'mailto:' + contact };
    } catch {
      this.state = null;
      options.report('Sink could not read or save its phone notification keys.');
    }
  }

  status(login: Login) {
    if (!this.vapidDetails)
      return { publicKey: null, endpoint: null, alerts: DEFAULT_PHONE_ALERTS };
    const subscription = this.state?.subscriptions.find(
      (entry) =>
        entry.loginId === login.id &&
        entry.username === login.user.username &&
        entry.expiresAt > Date.now(),
    );
    if (subscription && subscription.expiresAt - Date.now() < this.options.cookieTtlMs * 0.9) {
      this.replace(login, subscription.push, alertsOf(subscription));
    }
    return {
      publicKey: this.vapidDetails.publicKey,
      endpoint: subscription?.push.endpoint ?? null,
      alerts: alertsOf(subscription),
    };
  }

  replace(login: Login, push: PushSubscription, alerts = DEFAULT_PHONE_ALERTS): void {
    if (!this.state) return;
    const subscriptions = this.state.subscriptions.filter(
      (entry) =>
        entry.loginId !== login.id &&
        entry.push.endpoint !== push.endpoint &&
        entry.expiresAt > Date.now(),
    );
    subscriptions.push({
      loginId: login.id,
      username: login.user.username,
      expiresAt: Date.now() + this.options.cookieTtlMs,
      push,
      alerts,
    });
    this.write({ keys: this.state.keys, subscriptions });
  }

  remove(loginId: string): void {
    if (!this.state?.subscriptions.some((entry) => entry.loginId === loginId)) return;
    this.write({
      keys: this.state.keys,
      subscriptions: this.state.subscriptions.filter((entry) => entry.loginId !== loginId),
    });
  }

  notify(event: ServerEvent, visible: (loginId: string) => boolean, targetUsername?: string): void {
    if (!this.vapidDetails || !this.state?.subscriptions.length) return;
    let kind: keyof PhoneAlerts;
    let data: { title: string; sessionId: string; tag: string };
    if (event.type === 'approval_requested') {
      const { id, sessionId } = event.approval;
      kind = 'approval';
      data = { title: 'Approval needed', sessionId, tag: 'approval:' + id };
    } else if (event.type === 'turn_completed') {
      const { turn, sessionId } = event;
      // One that waits for its background subagents isn't finished; it is told when it is (sessions/background.ts).
      const ended = endedAlert(turn.status, turn.waitsForAgents);
      if (!ended) return;
      kind = ended;
      data = { title: ENDED_ALERT_TITLE[ended], sessionId, tag: 'turn:' + turn.id };
    } else return;
    const send = this.options.send ?? sendNotification;
    for (const entry of this.state.subscriptions) {
      if (
        !alertsOf(entry)[kind] ||
        visible(entry.loginId) ||
        entry.expiresAt <= Date.now() ||
        (this.options.isLoginLive && !this.options.isLoginLive(entry.loginId)) ||
        !Object.hasOwn(this.options.users, entry.username) ||
        (targetUsername && entry.username !== targetUsername)
      )
        continue;
      void send(entry.push, JSON.stringify(data), {
        vapidDetails: this.vapidDetails,
        TTL: kind === 'approval' ? 60 : 3600,
        urgency: kind === 'approval' ? 'high' : 'normal',
        timeout: 10_000,
      }).catch((error: unknown) => {
        const statusCode = (error as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          // A phone can turn alerts back on while an old delivery is still in flight.
          if (this.state?.subscriptions.includes(entry)) {
            try {
              this.remove(entry.loginId);
            } catch {
              this.options.report(
                'Sink could not remove an expired phone notification subscription.',
              );
            }
          }
        } else {
          this.options.report('Phone notification delivery failed.');
        }
      });
    }
  }

  private write(state: PushState): void {
    writeFileAtomic(this.file, JSON.stringify(state), { mode: 0o600 });
    this.state = state;
  }
}
