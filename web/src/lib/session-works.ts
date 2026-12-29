import { createContext } from 'react';
import type { Session } from '@sink/shared';

/**
 * Whether a chat works: also while its reply ended and only its background agents go on. They change files too, and Stop
 * ends them, so everything that waits for a chat, or stops it, asks this (the server's rule is the same: `undoableTurn`).
 */
export const works = ({ signs }: Pick<Session, 'signs'>): boolean =>
  signs.working || Boolean(signs.agentsWorking);

/**
 * Whether a chat shows the turning sign: it works, and doesn't wait for the owner's answer. The approval sign says that
 * alone (PROJECTS-SESSIONS.md "Session signs"; owner, 2026-12-27).
 */
export const showsWorking = (session: Pick<Session, 'signs'>): boolean =>
  works(session) && !session.signs.approval;

/** True under a chat that waits for the owner's answer: its lines then stand still. */
export const WaitsForOwnerContext = createContext(false);
