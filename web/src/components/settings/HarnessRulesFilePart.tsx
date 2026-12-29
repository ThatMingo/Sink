// Settings → Harnesses: a harness's own rules file (Pi's rules, read by @pi-kit/permissions), which the owner opens and
// edits here (owner, 2026-12-20). It is the one place Pi's Ask or Deny and the owner's own rules are set: with Follow
// Pi's rules, Pi does what it says. Save writes only over the exact text that was opened; if the file changed
// meanwhile, the save is refused and the new text can be opened again.
import type { HarnessId } from '@sink/shared';
import { useRef, useState } from 'react';
import { afterFileSave } from '../../lib/after-save';
import { api } from '../../state/api';
import { SinkButton, SinkTextField } from '../primitives';

/** What a JSON rules file says is wrong with it, in words, or null. */
function mistake(text: string): string | null {
  if (!text.trim()) return null;
  try {
    const doc = JSON.parse(text) as unknown;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'This is not a JSON object.';
    const mode = (doc as { defaultMode?: unknown }).defaultMode;
    if (mode !== undefined && mode !== 'ask' && mode !== 'deny' && mode !== 'allow')
      return 'defaultMode must be "ask", "deny" or "allow".';
    if (mode === undefined)
      return 'No defaultMode: Pi then allows what no rule covers. Add "defaultMode": "ask" or "deny".';
    return null;
  } catch (err) {
    return `JSON mistake: ${(err as Error).message}`;
  }
}

export function HarnessRulesFilePart({
  harnessId,
  label,
}: {
  harnessId: HarnessId;
  label: string;
}) {
  const [open, setOpen] = useState<{ path: string; base: string | null } | null>(null);
  const [text, showText] = useState('');
  // The box as it is now, also for a save that ends after more was typed.
  const textNow = useRef('');
  const setText = (value: string) => {
    textNow.current = value;
    showText(value);
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = async () => {
    setBusy('open');
    setError(null);
    setSaved(false);
    try {
      const file = await api.harnessRulesFile(harnessId);
      setOpen({ path: file.path, base: file.text });
      setText(file.text ?? '');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!open) return;
    setBusy('save');
    setError(null);
    try {
      const file = await api.saveHarnessRulesFile(harnessId, text, open.base);
      const next = afterFileSave(text, textNow.current, file.text);
      setOpen({ path: file.path, base: next.base });
      if (next.text !== textNow.current) setText(next.text);
      setSaved(next.saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const problem = open ? mistake(text) : null;
  return (
    <div
      data-rules-file={harnessId}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px',
        background: 'var(--surface-4)',
        borderRadius: 'var(--radius-12)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>{label}</span>
        <span style={{ fontSize: 12, color: 'var(--text-3)', flex: 1, minWidth: 120 }}>
          {open
            ? open.path
            : 'With Follow Pi’s rules, this file decides: Ask or Deny, and your own rules.'}
        </span>
        {open ? (
          <>
            <SinkButton
              kind="secondary"
              surface="popup"
              size="S"
              label="Close"
              disabled={busy !== null}
              onClick={() => {
                setOpen(null);
                setError(null);
                setSaved(false);
              }}
            />
            <SinkButton
              kind="main"
              surface="popup"
              size="S"
              label={busy === 'save' ? 'Saving…' : 'Save'}
              disabled={busy !== null || text === (open.base ?? '')}
              onClick={() => void save()}
            />
          </>
        ) : (
          <SinkButton
            kind="secondary"
            surface="popup"
            size="S"
            label={busy === 'open' ? 'Opening…' : 'Open'}
            disabled={busy !== null}
            onClick={() => void load()}
          />
        )}
      </div>
      {open ? (
        <>
          {open.base === null ? (
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
              There is no rules file yet. Sink makes one set to Ask when Pi starts with Follow Pi’s
              rules, or Save makes this one.
            </span>
          ) : null}
          <SinkTextField
            kind="area"
            surface="card"
            mono
            value={text}
            onChange={(v) => {
              setText(v);
              setSaved(false);
            }}
            label={label}
            rows={10}
            error={problem ?? undefined}
          />
          {saved ? <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Saved.</span> : null}
        </>
      ) : null}
      {error ? (
        <span role="alert" style={{ fontSize: 12, color: 'var(--failed)' }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
