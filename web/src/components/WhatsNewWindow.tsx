import { useCallback, useEffect, useState } from 'react';
import { CHANGELOG_PAGE, type VersionNotes, type WhatsNew } from '@sink/shared';
import { reportError } from '../lib/report-error';
import { requestJson } from '../state/api';
import { Markdown } from './Markdown';
import { SinkDialog, SinkIconButton, SoftBox } from './primitives';

/** One version needs no heading, because the window's title names it. */
const asText = (notes: VersionNotes[]): string =>
  notes.length === 1
    ? notes[0]!.text
    : notes.map((n) => `## ${n.version}\n\n${n.text}`).join('\n\n');

function NotesWindow({
  notes,
  foot,
  phone,
  onClose,
}: {
  notes: VersionNotes[];
  foot?: string;
  phone?: boolean;
  onClose: () => void;
}) {
  return (
    <SinkDialog
      width={620}
      buttonMinSize={phone ? 'B' : undefined}
      title={notes[0] ? `What’s new in Sink ${notes[0].version}` : 'What’s new'}
      titleAction={
        <SinkIconButton
          icon="external"
          size="M"
          minSize={phone ? 'B' : undefined}
          label="Open on GitHub"
          onClick={() => window.open(CHANGELOG_PAGE, '_blank', 'noopener')}
        />
      }
      hideCancel
      okLabel="Done"
      onCancel={onClose}
      onConfirm={onClose}
      style={{ maxHeight: '100%' }}
    >
      <SoftBox
        padding="14px 16px"
        box={{
          background: 'var(--surface-4)',
          borderRadius: 'var(--radius-12)',
          maxHeight: '60vh',
        }}
      >
        <Markdown
          phone={phone}
          content={notes.length ? asText(notes) : 'This copy of Sink came without its notes.'}
        />
      </SoftBox>
      {foot ? (
        <span style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text-3)' }}>{foot}</span>
      ) : null}
    </SinkDialog>
  );
}

/** "What's new" from the button in Settings: every version's notes, newest first. */
export function WhatsNewWindow({ phone, onClose }: { phone?: boolean; onClose: () => void }) {
  const [news, setNews] = useState<WhatsNew | null>(null);
  useEffect(() => {
    let active = true;
    requestJson<WhatsNew>('/api/whats-new').then(
      (answer) => active && setNews(answer),
      (err: unknown) => {
        if (!active) return;
        reportError('Could not load what’s new', err);
        onClose();
      },
    );
    return () => {
      active = false;
    };
  }, [onClose]);
  return news ? <NotesWindow notes={news.notes} phone={phone} onClose={onClose} /> : null;
}

/**
 * "What's new" by itself, the first time Sink opens after an update: only the versions that came with it. Sink remembers
 * that it was closed, so it comes once, on whichever device is first.
 */
export function WhatsNewAfterUpdate({ phone }: { phone?: boolean }) {
  const [notes, setNotes] = useState<VersionNotes[]>([]);
  useEffect(() => {
    let active = true;
    requestJson<WhatsNew>('/api/whats-new')
      .then((news) => {
        if (active) setNotes(news.notes.slice(0, news.unseen));
      })
      // Not worth an error on the screen: it comes the next time Sink opens.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const close = useCallback(() => {
    setNotes([]);
    // Without an answer the window opens once more next time.
    void requestJson('/api/whats-new/seen', { method: 'POST' }).catch(() => {});
  }, []);
  if (!notes.length) return null;
  return (
    <NotesWindow
      notes={notes}
      foot={`To stop this window after updates: Settings → General${phone ? ', on a computer' : ''}.`}
      phone={phone}
      onClose={close}
    />
  );
}
