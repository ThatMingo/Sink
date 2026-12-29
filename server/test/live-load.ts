import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { SendTurnContext } from '../src/connectors/types.js';

// The test parent opens the chat before filling it and measures only after
// the browser has received all the work. Real harness events throughout.
export async function liveLoad(ctx: SendTurnContext, size: number) {
  const now = () => new Date().toISOString();
  await once(process, 'message');
  for (let i = 0; i < size; i++) {
    ctx.onEvent({
      type: 'step_start',
      step: {
        id: 'cmd' + i,
        kind: 'command',
        status: 'completed',
        verb: 'Run',
        target: 'example',
        startedAt: now(),
        completedAt: now(),
        output: 'x'.repeat(1024 * 1024 - 1024),
      },
    });
    await delay(30);
  }
  ctx.onEvent({ type: 'text_delta', itemId: 'answer', delta: 'Ready to stream. ' });
  await once(process, 'message');
  for (let i = 0; i < 40; i++) {
    ctx.onEvent({ type: 'text_delta', itemId: 'answer', delta: 'word' + i + ' ' });
    if (i === 5 || i === 25)
      ctx.onEvent({
        type: 'plan_updated',
        plan: { items: [{ text: 'Next step ' + i, status: 'pending' }], updatedAt: now() },
      });
    await delay(100);
  }
  await once(process, 'message');
  ctx.onEvent({ type: 'completed', status: 'completed' });
  process.once('message', () => {
    for (let i = 0; i < 2; i++)
      ctx.onEvent({
        type: 'harness_event',
        inWork: true,
        event: { id: 'late' + i, type: 'notice', label: 'Late report ' + i, timestamp: now() },
      });
  });
}
