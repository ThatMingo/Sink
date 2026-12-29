import { useEffect, useState } from 'react';
import type { UpdateStatus } from '@sink/shared';
import { requestJson } from './api';

/** Sink itself asks GitHub at most once a day; this only looks at what it knows, for a page that stays open. */
const LOOK_AGAIN_MS = 60 * 60_000;

/** Whether a newer Sink is released. Asked again when the setting changes; null until Sink answers. */
export function useUpdateStatus(allowed: boolean | undefined): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    if (allowed === undefined) return;
    let active = true;
    const look = () =>
      void requestJson<UpdateStatus>('/api/updates')
        .then((answer) => {
          if (active) setStatus(answer);
        })
        // Not worth an error on the screen: it is asked again in an hour.
        .catch(() => {});
    look();
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [allowed]);
  return status;
}
