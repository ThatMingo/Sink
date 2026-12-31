// A chat's file for another Sink, from what the server writes to what the import window reads.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chatPackageStart, type ChatPackageNote } from '@sink/shared';
import { readChatPackage } from '../src/lib/chat-package-file';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pack = (note: Partial<ChatPackageNote>, files: Array<[string, string]>, end = '') =>
  new File(
    [
      chatPackageStart({
        harnessId: 'claude',
        name: 'Größe 🙂',
        renamed: false,
        files: files.map(([relativePath, text]) => ({
          relativePath,
          size: new TextEncoder().encode(text).length,
        })),
        ...note,
      }) as BlobPart,
      ...files.map(([, text]) => text),
      end,
    ],
    'a.sinkchat',
  );
const claude = (n: number) =>
  `${JSON.stringify({ type: 'user', cwd: '/projects/app', sessionId: id(n), message: { role: 'user', content: 'Grüße 🙂' } })}\n`;
const codex = (n: number, from?: number) =>
  [
    {
      type: 'session_meta',
      payload: {
        id: id(n),
        cwd: '/projects/app',
        ...(from ? { forked_from_id: id(from), forked_from_ordinal_exclusive: 3 } : {}),
      },
    },
    { type: 'event_msg', payload: { type: 'user_message', message: `question ${n}` } },
  ]
    .map((l) => `${JSON.stringify(l)}\n`)
    .join('');
const rollout = (n: number) => `rollout-2026-12-0${n}T10-00-00-${id(n)}.jsonl`;

describe('A chat exported for another Sink', () => {
  it('gives back every file as it was, under its name', async () => {
    const side = `${id(1)}/subagents/agent-a.jsonl`;
    const empty = `${id(1)}/tool-results/none.txt`;
    const { harnessId, chat } = await readChatPackage(
      pack({}, [
        [`${id(1)}.jsonl`, claude(1)],
        [side, '{"ä":1}\n'],
        [empty, ''],
      ]),
    );
    assert.equal(harnessId, 'claude');
    assert.deepEqual([chat.title, chat.rename], ['Größe 🙂', undefined]);
    assert.equal(await chat.file.text(), claude(1));
    assert.deepEqual(
      await Promise.all(chat.sideFiles.map(async (s) => [s.relativePath, await s.file.text()])),
      [
        [side, '{"ä":1}\n'],
        [empty, ''],
      ],
    );
  });

  it('takes along what a Codex chat goes on from, and keeps the name the user gave', async () => {
    const { chat } = await readChatPackage(
      pack({ harnessId: 'codex', name: 'Mine', renamed: true }, [
        [rollout(3), codex(3, 2)],
        [`basis/${rollout(2)}`, codex(2, 1)],
        [`basis/${rollout(1)}`, codex(1)],
      ]),
    );
    assert.deepEqual([chat.name, chat.rename], [rollout(3), 'Mine']);
    assert.deepEqual(
      chat.sideFiles.map((s) => s.relativePath),
      [`basis/${rollout(2)}`, `basis/${rollout(1)}`],
    );
  });

  it('says what is wrong with any other file', async () => {
    const good: Array<[string, string]> = [[`${id(1)}.jsonl`, claude(1)]];
    const whole = pack({}, good);
    for (const [file, why] of [
      [new File(['# Notes\n'], 'a'), /not a chat that Sink exported/],
      [new File([''], 'a'), /not a chat that Sink exported/],
      [new File(['sink-chat 2 10\n{}'], 'a'), /newer Sink/],
      [new File(['sink-chat 1 3\n{}\n'], 'a'), /damaged/],
      [new File([whole.slice(0, -3)], 'a'), /not whole/],
      [pack({}, good, 'more'), /not whole/],
      [pack({ harnessId: 'dsh' }, good), /No chat that this Sink knows/],
      [pack({}, [['notes.txt', 'x']]), /No chat that this Sink knows/],
    ] as const)
      await assert.rejects(readChatPackage(file), why);
  });
});
