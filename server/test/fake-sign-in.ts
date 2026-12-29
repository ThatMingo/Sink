// A fake harness sign-in for the fake Sink (going public, step 9), shaped like the real ones: Codex's device code
// (a link and a code to type there; it ends when the harness says so) and Claude Code's code to paste back. While a
// device-code sign-in waits, the file `<dataDir>/fake-sign-in-<harness>-ok` makes it succeed and `-fail` makes it
// fail. A pasted code "good-code" works; any other is refused with Claude Code's own words.
import fs from 'node:fs';
import path from 'node:path';
import type { HarnessSignIn, HarnessSignInAccount } from '../src/connectors/types.js';

export function fakeSignIn(harness: string, kind: 'device-code' | 'paste-code'): HarnessSignIn {
  let account: HarnessSignInAccount = { signedIn: false };
  const expiresInMs = Number(process.env.SINK_FAKE_SIGNIN_EXPIRE_MS) || 15 * 60 * 1000;
  return {
    // The plan's service, as the real sign-ins name it.
    service: harness === 'claude' ? 'Claude' : 'ChatGPT',
    howTo:
      kind === 'device-code'
        ? 'Fake: a link and a code to type there.'
        : 'Fake: a link, then paste the code it shows.',
    async read() {
      return { ...account };
    },
    async start({ dataDir }) {
      let finish: (r: { ok: boolean; error?: string }) => void = () => {};
      const done = new Promise<{ ok: boolean; error?: string }>((resolve) => (finish = resolve));
      const signedIn = (r: { ok: boolean; error?: string }) => {
        if (r.ok) account = { signedIn: true, account: 'you@example.com · plus' };
        finish(r);
      };
      const ok = path.join(dataDir, `fake-sign-in-${harness}-ok`);
      const fail = path.join(dataDir, `fake-sign-in-${harness}-fail`);
      const poll =
        kind === 'device-code'
          ? setInterval(() => {
              if (fs.existsSync(ok)) {
                fs.rmSync(ok);
                signedIn({ ok: true });
              } else if (fs.existsSync(fail)) {
                fs.rmSync(fail);
                signedIn({ ok: false, error: 'Device code authorization is turned off.' });
              }
            }, 200)
          : null;
      void done.then(() => poll && clearInterval(poll));
      return {
        url: `https://sign-in.example.test/${harness}/device`,
        ...(kind === 'device-code' ? { userCode: 'ABCD-1234' } : {}),
        needsCode: kind === 'paste-code',
        expiresInMs,
        done,
        ...(kind === 'paste-code'
          ? {
              sendCode(code: string) {
                setTimeout(
                  () =>
                    signedIn(
                      code === 'good-code'
                        ? { ok: true }
                        : {
                            ok: false,
                            error:
                              "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.",
                          },
                    ),
                  300,
                );
              },
            }
          : {}),
        async cancel() {
          finish({ ok: false, error: 'Sign-in cancelled.' });
        },
      };
    },
    async logOut() {
      account = { signedIn: false };
    },
  };
}

/** Codex's own models, as `codex debug models` describes them (the fields the picker reads). */
export const FAKE_CODEX_OWN_MODELS = [
  {
    slug: 'gpt-fake-codex',
    display_name: 'GPT Fake Codex',
    description: 'Fast, go-to model for coding.',
    visibility: 'list',
    default_reasoning_level: 'low',
    supported_reasoning_levels: [
      { effort: 'low', description: 'Fast' },
      { effort: 'high', description: 'Deep' },
    ],
    context_window: 272000,
  },
  {
    slug: 'gpt-fake-hidden',
    display_name: 'Hidden',
    visibility: 'hide',
    supported_reasoning_levels: [],
  },
];

/** Claude Code's own models with its sign-in, as its SDK lists them (`supportedModels()`). */
export const FAKE_CLAUDE_OWN_MODELS = [
  {
    value: 'default',
    displayName: 'Default (recommended)',
    // As long as real ones: wider than a phone.
    description: 'The newest Opus · For complex work and everyday tasks, with the largest context',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
  },
  {
    value: 'sonnet',
    displayName: 'Sonnet',
    description: 'Efficient for routine tasks',
    supportsAutoMode: true,
  },
  {
    value: 'claude-haiku-4-5',
    displayName: 'Haiku 4.5',
    description: 'Fastest for quick answers',
  },
];
