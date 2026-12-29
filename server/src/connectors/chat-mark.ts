import { CHAT_MARK_ENV } from '@sink/shared';
import type { SendTurnContext } from './types.js';

/** What a chat's program carries, so that Sink's own commands run in it ask in this chat (owner-questions.ts). */
export function chatMarkEnv(ctx: Pick<SendTurnContext, 'markChat'>): Record<string, string> {
  return ctx.markChat ? { [CHAT_MARK_ENV]: ctx.markChat() } : {};
}
