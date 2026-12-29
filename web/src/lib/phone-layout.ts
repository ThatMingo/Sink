import type { Project, Session } from '@sink/shared';
import { showsWorking } from './session-works';

export const PHONE_BREAKPOINT_PX = 768;

const PHONE_VIEWPORT_QUERY =
  `(max-width: ${PHONE_BREAKPOINT_PX}px) and (hover: none) and (pointer: coarse), ` +
  '(orientation: landscape) and (max-height: 500px) and (hover: none) and (pointer: coarse)';
const phoneViewport =
  typeof window === 'undefined' ? undefined : window.matchMedia?.(PHONE_VIEWPORT_QUERY);
const darkAppearance =
  typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)');

export function getPhoneTheme(): 'dark' | 'light' | null {
  if (!phoneViewport?.matches) return null;
  return darkAppearance?.matches ? 'dark' : 'light';
}

export function subscribeToPhoneTheme(onChange: () => void): () => void {
  phoneViewport?.addEventListener('change', onChange);
  darkAppearance?.addEventListener('change', onChange);
  return () => {
    phoneViewport?.removeEventListener('change', onChange);
    darkAppearance?.removeEventListener('change', onChange);
  };
}

export function isPhoneViewportWidth(width: number): boolean {
  return Number.isFinite(width) && width > 0 && width <= PHONE_BREAKPOINT_PX;
}

export interface PhoneProjectGroup {
  project: Project;
  sessions: Session[];
}

/** Keep the project's order and show pinned sessions before recent sessions. */
export function buildPhoneProjectGroups(
  projects: Project[],
  sessions: Session[],
): PhoneProjectGroup[] {
  return [...projects]
    .sort((a, b) => a.order - b.order)
    .map((project) => ({
      project,
      sessions: sessions
        .filter((session) => session.projectId === project.id)
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
        }),
    }));
}

export function phoneSessionSigns(sessions: Session[]) {
  return [
    sessions.some((session) => session.signs.approval) ? 'approval' : null,
    sessions.some(showsWorking) ? 'working' : null,
    sessions.some((session) => session.signs.workingOutside) ? 'outside' : null,
    sessions.some((session) => session.signs.failed) ? 'failed' : null,
    sessions.some((session) => session.signs.newMessages && !session.signs.failed) ? 'new' : null,
  ] as const;
}

export function formatPhoneShortAge(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}
