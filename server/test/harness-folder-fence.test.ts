// A fence (GPT's third and fourth M3 re-checks, the owner's rules of 2026-12-20): Sink's generated files go to its own
// folder next to the harnesses' folders (server/src/agents/sink-place.ts `addSinkFile`, agents/paths.ts
// `getSinkGeneratedDir`); in a harness's own folder Sink never writes over, moves, copies over or deletes a file. The
// only file Sink puts there is Pi's rules file when there is none (made once, set to Ask); the owner's own Save in
// Settings → Harnesses writes it, only over the exact text they opened. What this does on the disk is checked in
// harness-folders-untouched.test.ts; this list is the reminder of every place that writes.
//
// Every change the harness code and the agents' code makes to the Workspace's files is listed here, file by file,
// with why it is allowed. A new one fails this test until it is added with its reason, so no change to a harness
// folder can slip in unseen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const CALL = /\bclient\s*\.\s*(write|delete|rename|copy)\s*\(/g;

/** file → the changes it makes, in order, and why they are allowed. */
const ALLOWED: Record<string, { calls: string[]; why: string }> = {
  'agents/sink-place.ts': {
    calls: ['write', 'write', 'delete'],
    why:
      "Sink's note in a folder it just made, and addSinkFile: both create-only (exclusive); and Sink's own old lists of " +
      "Codex's models in that folder, never a harness's (owner, 2026-12-30), only with the content their name says",
  },
  'agents/config-files.ts': {
    calls: ['write'],
    why: 'updateHarnessConfigFile: no longer called by Sink since GPT re-check 4 (kept with its own tests)',
  },
  'connectors/pi/install.ts': {
    calls: ['write', 'write'],
    why: "Pi's rules file: made only when there is none (exclusive), and the owner's Save, over the text they opened",
  },
  'agents/handoff.ts': {
    calls: ['write', 'delete', 'delete'],
    why: "a chat's attachments handed to an agent in the project folder, not a harness folder",
  },
  'agents/harness-folder.ts': {
    calls: ['write', 'delete', 'delete'],
    why: "Sink's own install folder for harness programs (npm prefix), not a settings folder",
  },
  'connectors/pi/connector.ts': {
    calls: ['delete'],
    why: "the owner's Delete of a Pi chat: its own session file",
  },
  'connectors/import-files.ts': {
    calls: ['write'],
    why: "a chat the user imports, as a new file (exclusive) among the harness's chats (owner, 2026-12-30)",
  },
  'connectors/pi/import-chats.ts': {
    calls: ['delete'],
    why: "Sink's own upload in its hand-off folder, after Pi made its copy of the chat",
  },
  'connectors/claude/session-store.ts': {
    calls: ['delete'],
    why: "the owner's Delete of a Claude Code chat: its own session file",
  },
};

function sources(dir: string): string[] {
  return fs
    .readdirSync(path.join(SRC, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => path.join(dir, name).split(path.sep).join('/'));
}

describe("Fence: Sink only adds files in a harness's folders", () => {
  it('every change the harness and agent code makes to Workspace files is a listed, allowed one', () => {
    const found: Record<string, string[]> = {};
    for (const file of [...sources('connectors'), ...sources('agents')]) {
      const text = fs.readFileSync(path.join(SRC, file), 'utf8');
      const calls = [...text.matchAll(CALL)].map((match) => match[1]!);
      if (calls.length) found[file] = calls;
    }
    assert.deepEqual(
      found,
      Object.fromEntries(Object.entries(ALLOWED).map(([file, entry]) => [file, entry.calls])),
      'A new write, move, copy or delete in harness or agent code: a harness folder only ever gets new files ' +
        "of Sink's own (sink-place.ts addSinkFile). If this one is somewhere else, list it here with its reason.",
    );
  });

  it('an imported chat never goes over a file that is there', () => {
    const text = fs.readFileSync(path.join(SRC, 'connectors/import-files.ts'), 'utf8');
    const writes = [...text.matchAll(/client\.write\(([\s\S]*?)\);/g)].map((match) => match[1]!);
    assert.equal(writes.length, 1);
    assert.match(writes[0]!, /exclusive: true/);
  });

  it('sink-place.ts only creates (never writes over): each of its writes is exclusive', () => {
    const text = fs.readFileSync(path.join(SRC, 'agents/sink-place.ts'), 'utf8');
    const writes = [...text.matchAll(/client\.write\(([\s\S]*?)\);/g)].map((match) => match[1]!);
    assert.equal(writes.length, 2);
    for (const call of writes) assert.match(call, /exclusive: true/);
    // Its one delete is made only on a file that still holds exactly what Sink put there.
    const deletes = [...text.matchAll(/client\.delete\(([\s\S]*?)\);/g)].map((match) => match[1]!);
    assert.equal(deletes.length, 1);
    assert.match(deletes[0]!, /ifMatch: \{ sha256: /);
  });
});
