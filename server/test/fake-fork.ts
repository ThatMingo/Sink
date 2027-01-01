// The fake harness forks its chats (web/test/fork-browser.mjs, SINK_FAKE_FORKS=on): it remembers what was said in each
// and cuts there. What the real ones do: server/real-agents/agents.test.ts.
import crypto from 'node:crypto';
import type { Turn } from '@sink/shared';
import type { HarnessConnector } from '../src/connectors/types.js';

export function addFakeForks(connector: HarnessConnector): void {
  const chats = new Map<string, Turn[]>();
  const sendTurn = connector.sendTurn.bind(connector);
  connector.sendTurn = async (ctx) => {
    const chat = ctx.externalSessionId ?? `fake-${ctx.sessionId}`;
    const startedAt = new Date().toISOString();
    const turn = {
      id: crypto.randomUUID(),
      sessionId: ctx.sessionId,
      harnessId: connector.id,
      externalTurnId: crypto.randomUUID(),
      userMessage: { text: ctx.text, attachments: [], createdAt: startedAt },
      status: 'completed',
      startedAt,
      preWorkText: '',
      workItems: [],
      answerText: '',
    } as unknown as Turn;
    chats.set(chat, [...(chats.get(chat) ?? []), turn]);
    ctx.onEvent({ type: 'external_turn_id', externalTurnId: turn.externalTurnId! });
    await sendTurn({
      ...ctx,
      onEvent: (event) => {
        if (event.type === 'completed') turn.answerText = event.answerText ?? '';
        ctx.onEvent(
          event.type === 'external_session_id' ? { ...event, externalSessionId: chat } : event,
        );
      },
    });
  };
  connector.loadSessionTranscript = async (_path, chat) => ({
    turns: structuredClone(chats.get(chat) ?? []),
  });
  connector.forkChat = async (_path, chat, { last }) => {
    // Long enough to be seen.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const turns = chats.get(chat) ?? [];
    if (turns[0]?.userMessage.text === 'cannot fork') throw new Error('refused by the fake');
    const externalSessionId = `fake-fork-${crypto.randomUUID()}`;
    const upTo = turns.findIndex((t) => t.externalTurnId === last) + 1;
    chats.set(externalSessionId, structuredClone(turns.slice(0, upTo)));
    return { externalSessionId };
  };
}
