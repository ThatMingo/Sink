import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { askModelForCommitMessage } from '../src/commit-message-model.js';
import { withoutV1 } from '@sink/shared';
import { classifyResponsesProbeStatus } from '../src/provider-checks.js';

// Second local review of review A's re-check (Qwen, 2026-12-10): the claims that reproduced on the current code.

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

describe('Qwen review: what reproduced', () => {
  it('N9: Claude Code takes /v1 off the path only, never off the computer name', () => {
    assert.equal(withoutV1('http://v1'), 'http://v1');
    assert.equal(withoutV1('http://box.lan:4000/v1/'), 'http://box.lan:4000');
    assert.equal(withoutV1(''), '');
  });

  it('N5: an empty success is no Responses API', () => {
    assert.equal(classifyResponsesProbeStatus(200, '{}'), null);
    assert.equal(classifyResponsesProbeStatus(200, '{"id":"resp_1","output":[]}'), true);
  });

  it('N6: Write message stops waiting for a model that never answers', async () => {
    const silent = await listen(() => {
      /* never answers */
    });
    try {
      await assert.rejects(
        askModelForCommitMessage(
          { chatUrl: `${silent.url}/v1/chat/completions`, apiKey: '' },
          'm',
          'diff',
          300,
        ),
        /took too long/,
      );
    } finally {
      await silent.close();
    }
  });
});
