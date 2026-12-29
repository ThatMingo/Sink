// Settings → Harnesses: a harness's own sign-in (HARNESSES.md "Harness sign-in"; going public, step 9). **Use own
// sign-in**, who is signed in, Log in / Log out, and while a sign-in waits: the link to open on any device, the code
// to type there or a field for the code to paste back, and Cancel. The harness keeps the login; Sink never sees it.
import type { HarnessId, HarnessSignInStatus } from '@sink/shared';
import { useEffect, useState } from 'react';
import { api } from '../../state/api';
import { copyToClipboard } from '../Markdown';
import { SinkButton, SinkIconButton, SinkTextField, SinkToggle } from '../primitives';

type Body = Parameters<typeof api.harnessSignIn>[1];

/** The code to type on the harness's page, with Copy beside it. */
function SignInCode({ code, phone }: { code: string; phone: boolean }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied !== true) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span
        aria-label="Sign-in code"
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 18,
          fontWeight: 700,
          letterSpacing: 2,
          color: 'var(--text-1)',
          userSelect: 'all',
        }}
      >
        {code}
      </span>
      <SinkIconButton
        icon={copied ? 'check' : 'copy'}
        size="S"
        minSize={phone ? 'B' : undefined}
        tone="quiet"
        label={copied ? 'Copied' : 'Copy code'}
        onClick={() => void copyToClipboard(code).then(setCopied)}
      />
      {copied === false ? (
        <span role="alert" style={{ color: 'var(--failed)' }}>
          The browser didn't allow copying. Select the code and copy it.
        </span>
      ) : null}
    </div>
  );
}

function minutesLeft(expiresAt: number, now: number): string {
  const mins = Math.max(0, Math.ceil((expiresAt - now) / 60_000));
  return mins <= 1 ? 'less than a minute' : `${mins} minutes`;
}

export function HarnessSignInPart({
  harnessId,
  harnessName,
  signIn,
  phone = false,
}: {
  harnessId: HarnessId;
  harnessName: string;
  signIn: HarnessSignInStatus;
  /** In Phone Settings: a card on the page, with the phone's text and touch sizes. */
  phone?: boolean;
}) {
  const minSize = phone ? 'B' : undefined;
  const small = phone ? 'var(--phone-type-secondary)' : 12;
  const pending = signIn.pending;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [shownFor, setShownFor] = useState(pending?.expiresAt);
  // A new sign-in starts its time from now, not from when the card opened.
  if (pending?.expiresAt !== shownFor) {
    setShownFor(pending?.expiresAt);
    setNow(Date.now());
  }

  // The time left on the code, once a minute is enough.
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [pending]);

  const run = async (what: string, body: Body) => {
    setBusy(what);
    setError(null);
    try {
      // The card's new state also comes to every open screen.
      await api.harnessSignIn(harnessId, body);
      if (body.action === 'code') setCode('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const who =
    signIn.signedIn === true
      ? `Signed in${signIn.account ? ` as ${signIn.account}` : ''}`
      : signIn.signedIn === false
        ? 'Not signed in'
        : 'Not checked yet';

  return (
    <div
      data-sign-in={harnessId}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: phone ? '14px 16px' : '10px 12px',
        background: phone ? 'var(--surface-3)' : 'var(--surface-4)',
        borderRadius: phone ? 'var(--radius-20)' : 'var(--radius-12)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span
          style={{
            flex: phone ? 1 : undefined,
            fontSize: phone ? 'inherit' : 13,
            fontWeight: phone ? 400 : 600,
            color: 'var(--text-1)',
          }}
        >
          Use own sign-in
        </span>
        <SinkToggle
          checked={signIn.use}
          disabled={busy !== null}
          label={`Use ${harnessName}'s own sign-in`}
          onChange={(use) => void run('use', { action: 'use', use })}
        />
        <span
          style={{
            fontSize: small,
            color: 'var(--text-3)',
            flex: 1,
            minWidth: phone ? '100%' : 120,
          }}
        >
          {who}
        </span>
        {pending ? null : (
          <>
            {/* Not known (not checked yet, or a check failed): both, so Log out can be tried again (review B third
                re-check, 35). */}
            {signIn.signedIn !== false ? (
              <SinkButton
                kind="secondary"
                surface="popup"
                size="S"
                minSize={minSize}
                label={busy === 'log-out' ? 'Logging out…' : 'Log out'}
                disabled={busy !== null}
                onClick={() => void run('log-out', { action: 'log-out' })}
              />
            ) : null}
            {signIn.signedIn !== true ? (
              <SinkButton
                kind="secondary"
                surface="popup"
                size="S"
                minSize={minSize}
                label={busy === 'start' ? 'Starting…' : 'Log in'}
                disabled={busy !== null}
                onClick={() => void run('start', { action: 'start' })}
              />
            ) : null}
          </>
        )}
      </div>

      {pending ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: small }}>
          <span style={{ color: 'var(--text-2)' }}>
            {pending.userCode
              ? 'Open this link on any device, sign in, and type the code:'
              : 'Open this link on any device and sign in. Then paste the code it shows here:'}
          </span>
          <a
            href={pending.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              ...(phone ? { display: 'flex', alignItems: 'center', minHeight: 44 } : {}),
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-2)',
              overflowWrap: 'anywhere',
            }}
          >
            {pending.url}
          </a>
          {pending.userCode ? (
            <SignInCode key={pending.userCode} code={pending.userCode} phone={phone} />
          ) : null}
          {pending.needsCode ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 160, display: 'flex' }}>
                <SinkTextField
                  mono
                  surface="card"
                  value={code}
                  onChange={setCode}
                  placeholder="Paste the code"
                  clearable={false}
                  disabled={pending.checking}
                />
              </div>
              <SinkButton
                kind="secondary"
                surface="popup"
                size="S"
                minSize={minSize}
                label={pending.checking || busy === 'code' ? 'Checking…' : 'Send code'}
                disabled={busy !== null || pending.checking || !code.trim()}
                onClick={() => void run('code', { action: 'code', code })}
              />
            </div>
          ) : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ color: 'var(--text-3)', flex: 1 }}>
              {pending.checking
                ? 'Checking the code…'
                : `Waiting for the sign-in. The code works for ${minutesLeft(pending.expiresAt, now)}.`}
            </span>
            <SinkButton
              kind="secondary"
              surface="popup"
              size="S"
              minSize={minSize}
              label={busy === 'cancel' ? 'Cancelling…' : 'Cancel'}
              disabled={busy === 'cancel'}
              onClick={() => void run('cancel', { action: 'cancel' })}
            />
          </div>
        </div>
      ) : null}

      {error || signIn.message ? (
        <span
          role={error || signIn.messageIsError ? 'alert' : 'status'}
          style={{
            fontSize: small,
            fontWeight: 600,
            color: error || signIn.messageIsError ? 'var(--failed)' : 'var(--connected)',
            overflowWrap: 'anywhere',
          }}
        >
          {error ?? signIn.message}
        </span>
      ) : null}

      <span style={{ fontSize: small, color: 'var(--text-3)', lineHeight: 1.45 }}>
        {signIn.howTo} Its models show in the model picker as their own group, “{harnessName}”.
        Every agent on this Sink can read this sign-in.
      </span>
    </div>
  );
}
