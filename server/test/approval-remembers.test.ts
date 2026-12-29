// What an approval's buttons promise is what the harness then remembers (CHAT.md, "Approvals").
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildClaudeApprovalRequest,
  resolveClaudeApprovalToPermissionResult,
} from '../src/connectors/claude/approvals.js';
import type { ClaudePermissionUpdate } from '../src/connectors/claude/sdk-types.js';
import { buildCommandApprovalRequest } from '../src/connectors/codex-mapper.js';

const INPUT = { command: 'node a.mjs | python3 -c 1' };
const rule = (
  ruleContent: string,
  destination: ClaudePermissionUpdate['destination'] = 'localSettings',
  toolName = 'Bash',
): ClaudePermissionUpdate => ({
  type: 'addRules',
  behavior: 'allow',
  destination,
  rules: [{ toolName, ruleContent }],
});
const EDITS: ClaudePermissionUpdate = {
  type: 'setMode',
  mode: 'acceptEdits',
  destination: 'session',
};
const FOLDER: ClaudePermissionUpdate = {
  type: 'addDirectories',
  directories: ['/other'],
  destination: 'session',
};

const ask = (suggestions?: ClaudePermissionUpdate[]) =>
  buildClaudeApprovalRequest({
    approvalId: 'a',
    toolName: 'Bash',
    input: INPUT,
    projectPath: '/p',
    context: { signal: new AbortController().signal, suggestions },
  });
const shown = async (suggestions?: ClaudePermissionUpdate[]) =>
  (await ask(suggestions)).options.map((o) => [o.label, ...(o.remembers ?? [])]);
const saved = async (suggestions: ClaudePermissionUpdate[], optionId: string) => {
  const res = resolveClaudeApprovalToPermissionResult(await ask(suggestions), INPUT, {
    approvalId: 'a',
    optionId,
  });
  return res.behavior === 'allow' ? (res.updatedPermissions ?? null) : 'denied';
};

describe('Claude Code: what an approval remembers', () => {
  it('two parts of one command are one button that lists and saves both', async () => {
    const both = [rule('node a.mjs'), rule('python3 -c 1')];
    assert.deepEqual(await shown(both), [
      ['Approve once'],
      ['Always allow in this project', 'node a.mjs', 'python3 -c 1'],
      ['Deny'],
    ]);
    assert.deepEqual(await saved(both, 'allow_project'), both);
    assert.equal(await saved(both, 'allow'), null, 'Approve once saves nothing');
    assert.equal(await saved(both, 'deny'), 'denied');
  });

  it('permissions that last differently long stay apart, and none is lost', async () => {
    const mixed = [rule('mkdir sub *'), FOLDER, EDITS, rule('ls', 'userSettings')];
    assert.deepEqual(await shown(mixed), [
      ['Approve once'],
      ['Allow all edits for this session', 'Folder /other', 'All file edits'],
      ['Always allow in this project', 'mkdir sub *'],
      ['Always allow in all projects', 'ls'],
      ['Deny'],
    ]);
    assert.deepEqual(await saved(mixed, 'allow_session'), [FOLDER, EDITS]);
    assert.deepEqual(await saved(mixed, 'allow_project'), [mixed[0]]);
    assert.deepEqual(await saved(mixed, 'allow_everywhere'), [mixed[3]]);
  });

  it('a permission for the session never says "always"', async () => {
    assert.deepEqual(await shown([rule('//other/**', 'session', 'Read')]), [
      ['Approve once'],
      ['Allow for this session', 'Read(//other/**)'],
      ['Deny'],
    ]);
  });

  it('without a permission to remember there is only Approve and Deny', async () => {
    assert.deepEqual(await shown(), [['Approve'], ['Deny']]);
    const never = { ...rule('rm *'), behavior: 'deny' as const };
    const forget = { ...rule('rm *'), type: 'removeRules' as const };
    assert.deepEqual(await shown([never, forget]), [['Approve'], ['Deny']]);
  });
});

it('Codex: a rule it saves for good is not called one for the session', () => {
  const request = buildCommandApprovalRequest('a', {
    threadId: 't',
    turnId: 'u',
    itemId: 'i',
    command: 'npm test',
    proposedExecpolicyAmendment: ['npm', 'test'],
  } as Parameters<typeof buildCommandApprovalRequest>[1]);
  assert.equal(request.scopePreview ?? null, null, 'the card calls this one "Session scope"');
  assert.deepEqual(
    request.options.filter((o) => o.remembers).map((o) => [o.role, o.remembers]),
    [['allow_always', ['Every command that starts with npm test, in all projects']]],
  );
});
