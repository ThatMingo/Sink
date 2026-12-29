// Codex's own sign-in (HARNESSES.md "Harness sign-in"; going public, step 9), through its app server's own account
// calls: `account/read`, `account/login/start` with a device code, `account/login/cancel`, `account/logout`. A device
// code works with no browser on the server: the user opens the link on any device and types the code there. Codex
// keeps the login in its own folder (CODEX_HOME/auth.json); Sink never sees it.
import { getCodexHomeDir } from '../codex-rpc.js';
import type { HarnessSignIn, HarnessSignInAccount, StartedHarnessSignIn } from '../types.js';
import type { CodexRuntime } from './runtime.js';

/** How long Codex's device codes work (OpenAI's device codes last 15 minutes). */
export const CODEX_DEVICE_CODE_MS = 15 * 60 * 1000;

interface CodexAccount {
  type?: string;
  email?: string | null;
  planType?: string | null;
}

/**
 * Who Codex says is signed in. Only a ChatGPT sign-in counts: Sink gives keys through Settings → Providers. An answer
 * that isn't Codex's account answer (no `account`, or one without a known type) is no answer: Sink can't tell, so it throws
 * and the account stays unknown (review B third re-check, 34).
 */
export function codexSignInAccount(
  res: { account?: CodexAccount | null } | null | undefined,
): HarnessSignInAccount {
  if (!res || typeof res !== 'object' || !('account' in res))
    throw new Error("Codex's account answer has no account in it.");
  const account = res.account;
  if (account === null) return { signedIn: false };
  if (!account || typeof account !== 'object' || typeof account.type !== 'string')
    throw new Error("Codex's account answer has an account Sink can't read.");
  // Codex's account types: `chatgpt` (its own sign-in) and `apiKey` (a key, which isn't one). Anything else, a blank
  // type included, says nothing Sink can rely on (review B fourth re-check, 42).
  if (account.type === 'apiKey') return { signedIn: false };
  if (account.type !== 'chatgpt')
    throw new Error(
      `Codex's account answer has an account type Sink doesn't know: "${account.type}".`,
    );
  const label = [
    account.email,
    account.planType && account.planType !== 'unknown' ? account.planType : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    signedIn: true,
    ...(label ? { account: label } : {}),
    ...(account.email ? { identity: account.email } : {}),
  };
}

export function createCodexSignIn(codex: CodexRuntime): HarnessSignIn {
  const where = (dataDir: string) => getCodexHomeDir(dataDir);

  return {
    service: 'ChatGPT',
    howTo:
      'Codex shows a link and a code. Open the link on any device, sign in to ChatGPT and type the code. ' +
      'ChatGPT needs "Device code authorization" turned on in its Settings → Security.',

    async read({ dataDir }) {
      return codex.withOneShotClient(
        where(dataDir),
        dataDir,
        async (client) =>
          codexSignInAccount(
            await client.request<{ account?: CodexAccount | null }>(
              'account/read',
              { refreshToken: false },
              15_000,
            ),
          ),
        undefined,
        { privateOutput: true },
      );
    },

    start({ dataDir }) {
      // The app server that asked for the code is the one that waits for the user: it stays open until the sign-in
      // ends (Codex says so with `account/login/completed`), is cancelled, or the code expires. `done` and Cancel end
      // only once that program has exited, so a Log in meanwhile never runs two (review B re-checks, 23 and 32). A
      // program that exits on its own ends the sign-in (third re-check, 33).
      return new Promise<StartedHarnessSignIn>((resolveStart, rejectStart) => {
        let loginId: string | null = null;
        let result: { ok: boolean; error?: string } | null = null;
        let settle: (() => void) | null = null;
        const answered = new Promise<void>((resolve) => {
          settle = resolve;
        });
        const finish = (r: { ok: boolean; error?: string }) => {
          result ??= r;
          settle?.();
          settle = null;
        };
        let cancelNow: (() => Promise<void>) | null = null;
        let programExited: Promise<void> | undefined;

        const run = codex
          .withOneShotClient(
            where(dataDir),
            dataDir,
            async (client) => {
              const res = await client.request<{
                type?: string;
                loginId?: string;
                verificationUrl?: string;
                userCode?: string;
              }>('account/login/start', { type: 'chatgptDeviceCode' }, 30_000);
              if (!res?.loginId || !res.verificationUrl || !res.userCode) {
                throw new Error('Codex did not give a sign-in link and code.');
              }
              loginId = res.loginId;
              programExited = client.exited;
              cancelNow = async () => {
                try {
                  await client.request('account/login/cancel', { loginId }, 10_000);
                } finally {
                  finish({ ok: false, error: 'Sign-in cancelled.' });
                }
              };
              resolveStart({
                url: res.verificationUrl,
                userCode: res.userCode,
                needsCode: false,
                expiresInMs: CODEX_DEVICE_CODE_MS,
                done: closed.then(() => result ?? { ok: false }),
                async cancel() {
                  try {
                    await cancelNow?.();
                  } finally {
                    await closed;
                  }
                },
              });
              await Promise.race([
                answered,
                client.exited.then(() =>
                  finish({
                    ok: false,
                    error: 'Codex stopped before the sign-in finished. Log in again.',
                  }),
                ),
              ]);
            },
            (method, params) => {
              if (method !== 'account/login/completed') return;
              const p = (params ?? {}) as {
                loginId?: string | null;
                success?: boolean;
                error?: string | null;
              };
              if (p.loginId && loginId && p.loginId !== loginId) return;
              finish(p.success ? { ok: true } : { ok: false, error: p.error || undefined });
            },
            // Codex may write the device code in what it logs: none of it reaches Sink's log (re-check, 22).
            { privateOutput: true },
          )
          .catch((err: unknown) => {
            // Before the link came: Log in fails with Codex's own words. After: the sign-in ends with them.
            if (!loginId) rejectStart(err);
            else finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
          });
        // The program has exited: `withOneShotClient` closes it before it returns, and its exit is waited for too.
        const closed: Promise<void> = run.then(() => programExited);
      });
    },

    async logOut({ dataDir }) {
      await codex.withOneShotClient(
        where(dataDir),
        dataDir,
        (client) => client.request('account/logout', undefined, 15_000),
        undefined,
        { privateOutput: true },
      );
    },
  };
}
