// The fake message "The menu covers the logo": an agent that says what it will do, works, says how far it is, works on, and ends with
// its answer, with a background subagent that writes too. For looking at the order of a reply (issue #155).
import crypto from 'node:crypto';
import type { SendTurnContext } from '../src/connectors/types.js';

const beat = Number(process.env.SINK_FAKE_NARRATE_MS ?? 300);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();

export async function narratedTurn(ctx: SendTurnContext): Promise<void> {
  const emit = (event: object) => ctx.onEvent(event as never);
  let texts = 0;
  const say = async (text: string) => {
    const itemId = `narrate-text-${++texts}`;
    for (const word of text.split(/(?<= )/)) {
      emit({ type: 'text_delta', itemId, delta: word });
      await sleep(beat / 20);
    }
    emit({ type: 'text_complete', itemId, text });
    await sleep(beat);
  };
  const think = async (text: string) => {
    const itemId = crypto.randomUUID();
    emit({ type: 'thinking_start', itemId, startedAt: now() });
    emit({ type: 'thinking_delta', itemId, delta: text });
    await sleep(beat * 2);
    emit({ type: 'thinking_end', itemId });
  };
  const step = async (kind: string, verb: string, target: string, more: object = {}, beats = 1) => {
    const id = crypto.randomUUID();
    emit({
      type: 'step_start',
      step: {
        id,
        toolCallId: id,
        kind,
        verb,
        target,
        status: 'running',
        startedAt: now(),
        ...more,
      },
    });
    await sleep(beat * beats);
    emit({
      type: 'step_complete',
      stepId: id,
      patch: { status: 'completed', completedAt: now(), output: 'ok' },
    });
    return id;
  };

  await say(
    'I will fix the menu that covers the logo on small screens. First I look at how the header is built, then I change it and run the tests.',
  );
  await think('The header probably has a fixed height. Let me check the styles first.');
  await step('read', 'Read', 'src/components/Header.tsx');
  await step('read', 'Read', 'src/components/Nav.tsx');
  await step('search', 'Searched', 'header-height');
  await step('read', 'Read', 'src/styles/nav.css');
  await say(
    'Found it: the menu is placed at a fixed 48 px from the top, but the header is **64 px** high below 768 px. I will let the menu follow the real height of the header.',
  );
  await step('edit', 'Edited', 'src/styles/nav.css', { additions: 6, deletions: 2 });
  await step('edit', 'Edited', 'src/components/Nav.tsx', { additions: 11, deletions: 4 });
  const agent = await step('subagent', 'Subagent', 'Check the other pages', {
    note: 'general-purpose',
    input: { prompt: 'Look for other pages that use the fixed 48 px.' },
  });
  const sub = { parentToolUseId: agent, subagentId: agent, subagentName: 'general-purpose' };
  await step('search', 'Searched', '48px', sub);
  emit({
    type: 'text_complete',
    itemId: 'narrate-sub',
    text: 'Subagent report: no other page uses the fixed 48 px.',
    ...sub,
  });
  await say('The menu is changed. I am running the tests before I sum it up.');
  await think('Unit tests first, then the build.');
  await step('command', 'Ran', 'npm test', { note: '214 passed' }, 3);
  await say('All tests pass. I check the tablet width too, and then I build it.');
  await step('command', 'Ran', 'npm run screenshots -- --width 820');
  await step('command', 'Ran', 'npm run build', {}, 5);
  const answer =
    'The menu no longer covers the logo.\n\n- **Cause:** the menu had a fixed distance of 48 px from the top, and the header is higher on small screens.\n- **Fix:** the menu now follows the real height of the header, in `nav.css` and `Nav.tsx`.\n- **Tests:** all 214 pass, it looks right on a phone and a tablet, and the build works.';
  await say(answer);
  emit({ type: 'completed', status: 'completed', answerText: answer });
}
