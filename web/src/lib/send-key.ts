import type { EnterBehaviorSetting } from '@sink/shared';

/** Whether a key sends what is written (Settings → Chat): Enter alone, or ⌘/Ctrl with Enter. */
export function isSendKey(
  e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean },
  behavior: EnterBehaviorSetting,
): boolean {
  if (e.key !== 'Enter') return false;
  return behavior === 'send'
    ? !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
    : e.metaKey || e.ctrlKey;
}
