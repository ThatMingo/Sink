import { useState, type FormEvent } from 'react';
import { SinkButton, SinkTextField } from './primitives';

export interface LoginScreenProps {
  isPhone: boolean;
  onLogin: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
}

export function LoginScreen({ isPhone, onLogin }: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const result = await onLogin(username.trim(), password);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error ?? 'Invalid username or password.');
    }
  };

  return (
    <main
      className={
        isPhone ? 'sink-viewport sink-sign-in sink-phone-viewport' : 'sink-viewport sink-sign-in'
      }
      style={{
        background: 'var(--surface-0)',
        display: 'flex',
        justifyContent: 'center',
        boxSizing: 'border-box',
      }}
    >
      <div aria-hidden="true" className="sink-window-drag" data-whole-strip />
      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        autoCapitalize={isPhone ? 'none' : undefined}
        style={{
          width: 360,
          maxWidth: '100%',
          background: 'var(--surface-3)',
          borderRadius: 'var(--radius-20)',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
          fontFamily: 'var(--font-sans)',
        }}
      >
        <h1
          style={{
            margin: 0,
            fontSize: 19,
            lineHeight: '30px',
            fontWeight: 800,
            color: 'var(--text-1)',
          }}
        >
          Sign in to Sink
        </h1>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label
            htmlFor="sink-login-username"
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-2)',
              paddingLeft: 4,
            }}
          >
            Username
          </label>
          <SinkTextField
            id="sink-login-username"
            name="username"
            surface="popup"
            value={username}
            onChange={(v) => {
              setUsername(v);
              if (error) setError(null);
            }}
            placeholder="Username"
            clearable={false}
            autoFocus={!isPhone}
            autoComplete="username"
            disabled={submitting}
            error={error && !username.trim() ? error : undefined}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label
            htmlFor="sink-login-password"
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-2)',
              paddingLeft: 4,
            }}
          >
            Password
          </label>
          <SinkTextField
            id="sink-login-password"
            name="password"
            type="password"
            surface="popup"
            value={password}
            onChange={(v) => {
              setPassword(v);
              if (error) setError(null);
            }}
            placeholder="Password"
            clearable={false}
            autoComplete="current-password"
            disabled={submitting}
            error={error && username.trim() ? error : undefined}
          />
        </div>

        <div style={{ marginTop: 4 }}>
          <SinkButton
            type="submit"
            kind="main"
            size="L"
            full
            disabled={submitting}
            label={submitting ? 'Signing in…' : 'Sign in'}
          />
        </div>

        <p style={{ margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--text-2)' }}>
          This browser stays signed in until you haven’t used Sink for a year. On a device that
          isn’t yours, use a private window and close it when you are done.
        </p>
      </form>
    </main>
  );
}
