import type { TurnStatus } from './types.js';

/** What a phone is told about (Phone Settings → Notifications); each phone has its own choice. */
export interface PhoneAlerts {
  finished: boolean;
  failed: boolean;
  approval: boolean;
}

/** Failed starts Off, as in Settings → Notifications. */
export const DEFAULT_PHONE_ALERTS: PhoneAlerts = { finished: true, failed: false, approval: true };

/** A saved or sent choice, or null when it isn't one. */
export function readPhoneAlerts(value: unknown): PhoneAlerts | null {
  const { finished, failed, approval } = (value ?? {}) as Partial<PhoneAlerts>;
  return typeof finished === 'boolean' &&
    typeof failed === 'boolean' &&
    typeof approval === 'boolean'
    ? { finished, failed, approval }
    : null;
}

/** How a turn that ended is told: not one the user stopped, nor one that still waits for its background agents. */
export function endedAlert(status: TurnStatus, waits?: boolean): 'finished' | 'failed' | null {
  if (status === 'completed') return waits ? null : 'finished';
  return status === 'failed' || status === 'rate_limited' ? 'failed' : null;
}

export const ENDED_ALERT_TITLE = { finished: 'Turn finished', failed: 'Turn failed' } as const;
