import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HarnessSignInStatus } from '@sink/shared';

// GPT's third re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-3.md), finding 35: when
// Sink could not confirm a Log out, the card says "Log out again", so it must offer Log out. Failed on master f909fb2.

// The test runner compiles JSX with the classic transform, which reads a global React.
(globalThis as { React?: typeof React }).React = React;
const { HarnessSignInPart } = await import('../src/components/settings/HarnessSignInPart');

const card = (signIn: Partial<HarnessSignInStatus>) =>
  renderToStaticMarkup(
    createElement(HarnessSignInPart, {
      harnessId: 'codex',
      harnessName: 'Codex',
      signIn: { use: false, signedIn: null, howTo: 'how', ...signIn },
    }),
  );

describe('Review B third re-check: the sign-in card (35)', () => {
  it('35: an unknown account offers Log out as well as Log in', () => {
    const html = card({
      signedIn: null,
      message:
        "Sink could not confirm the Log out: the harness didn't say who is signed in. Log out again.",
      messageIsError: true,
    });
    assert.match(html, />Log out</);
    assert.match(html, />Log in</);
  });

  it('35: signed in offers only Log out, signed out only Log in', () => {
    assert.doesNotMatch(card({ signedIn: true }), />Log in</);
    assert.doesNotMatch(card({ signedIn: false }), />Log out</);
  });
});
