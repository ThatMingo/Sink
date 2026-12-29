import type { HarnessStatus, RunningHarnessProcess, Session } from '@sink/shared';
import { works } from './session-works';

type Chat = Pick<Session, 'id' | 'harnessId' | 'signs'>;

/** The harness program that runs for this chat, or null while its harness is off. Never another chat's program. */
export function programOfChat(
  chat: Pick<Session, 'id' | 'harnessId'>,
  harnesses: readonly HarnessStatus[],
): RunningHarnessProcess | null {
  const harness = harnesses.find((h) => h.id === chat.harnessId);
  return harness?.runningProcesses.find((p) => p.activeSessionIds.includes(chat.id)) ?? null;
}

/**
 * What Close says under its name for this program, and whether it is grayed out: never while one of its chats works
 * (HARNESSES.md "Harness programs").
 */
export function closeNote(
  chat: Pick<Session, 'id'>,
  program: RunningHarnessProcess,
  chats: readonly Chat[],
): { disabled: boolean; second?: string } {
  const runsFor = chats.filter((c) => program.activeSessionIds.includes(c.id));
  if (runsFor.some((c) => c.id === chat.id && works(c)))
    return { disabled: true, second: 'This chat is working' };
  if (runsFor.some(works))
    return { disabled: true, second: 'Another chat that shares it is working' };
  const others = runsFor.filter((c) => c.id !== chat.id).length;
  if (others === 0) return { disabled: false };
  return { disabled: false, second: `Also for ${others} other ${others === 1 ? 'chat' : 'chats'}` };
}

/** What the dot next to a harness icon says: whether the harness is on here, and why it can't be used. */
export function dotLabel(name: string, on: boolean, status: HarnessStatus | undefined): string {
  if (on) return `${name} is on`;
  if (status?.connectionState === 'connected') return `${name} is off`;
  return `${name} isn't connected: ${status?.disconnectReason || status?.statusLabel || 'not available'}`;
}
