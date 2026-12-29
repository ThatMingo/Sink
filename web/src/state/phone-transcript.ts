import { useCallback, useEffect, useRef, useState } from 'react';
import type { PhoneTranscriptPage } from '@sink/shared';
import { ApiError } from './api';

type PageRange = Pick<PhoneTranscriptPage, 'olderBefore' | 'earlierPlan'>;

interface PageState extends Partial<PageRange> {
  loading?: boolean;
  error?: string;
  connection?: number;
  outsideActivity?: string;
  retryOlder?: boolean;
}

export interface PhoneScrollPosition {
  top: number;
  /** The turn at the top of the view: how far it stood from there, and where it stood in the transcript. */
  anchor?: { turnId: string; offset: number; at: number };
}

export function usePhoneTranscript(
  sessionId: string | null | undefined,
  connected: boolean,
  /** Counts up when what was asked meanwhile has to be asked again (store.tsx). */
  connectedAgain: number,
  outsideActivity: string | undefined,
  loadPage: (id: string, range: { before?: string; refresh?: boolean }) => Promise<PageRange>,
) {
  const [pages, setPages] = useState<Record<string, PageState>>({});
  const pagesRef = useRef(pages);
  const connection = useRef(0);
  useEffect(() => {
    if (connected) connection.current += 1;
  }, [connected, connectedAgain]);

  const positions = useRef(new Map<string, PhoneScrollPosition>());
  const update = useCallback((id: string, page: PageState) => {
    pagesRef.current = { ...pagesRef.current, [id]: page };
    setPages(pagesRef.current);
  }, []);

  const load = useCallback(
    async (id: string, older: boolean, activity?: string) => {
      const current = pagesRef.current[id] ?? {};
      if (current.loading || (older && !current.olderBefore)) return;
      const snapshot = older
        ? current
        : { connection: connection.current, outsideActivity: activity };
      update(id, { ...current, loading: true, error: undefined });
      try {
        const { olderBefore, earlierPlan } = await loadPage(
          id,
          older ? { before: current.olderBefore! } : { refresh: current.olderBefore !== undefined },
        );
        update(id, {
          ...snapshot,
          loading: false,
          error: undefined,
          olderBefore,
          earlierPlan: older ? current.earlierPlan : earlierPlan,
        });
      } catch (error) {
        // If the turn used as a cursor was removed, get a fresh cursor.
        if (older && error instanceof ApiError && error.status === 409) {
          try {
            const refreshed = await loadPage(id, { refresh: true });
            update(id, { ...current, ...refreshed, error: undefined });
            return;
          } catch {
            // The same retry control handles a failed refresh.
          }
        }
        update(id, {
          ...current,
          ...snapshot,
          error: older ? 'Could not load older messages.' : 'Could not load the transcript.',
          retryOlder: older,
        });
      }
    },
    [loadPage, update],
  );

  const page = sessionId ? pages[sessionId] : undefined;
  useEffect(() => {
    if (
      sessionId &&
      connected &&
      !page?.loading &&
      (page?.connection !== connection.current || page?.outsideActivity !== outsideActivity)
    ) {
      void load(sessionId, false, outsideActivity);
    }
  }, [connected, connectedAgain, load, outsideActivity, page, sessionId]);

  const loadOlder = useCallback(() => {
    if (sessionId && connected) void load(sessionId, true);
  }, [connected, load, sessionId]);
  const retry = useCallback(() => {
    if (sessionId && connected)
      void load(sessionId, Boolean(pagesRef.current[sessionId]?.retryOlder), outsideActivity);
  }, [connected, load, outsideActivity, sessionId]);

  return {
    ready: page?.olderBefore !== undefined,
    hasOlder: Boolean(page?.olderBefore),
    earlierPlan: page?.earlierPlan,
    loading: page?.loading,
    error: page?.error,
    positions: positions.current,
    loadOlder,
    retry,
  };
}

export type PhoneTranscriptState = ReturnType<typeof usePhoneTranscript>;
