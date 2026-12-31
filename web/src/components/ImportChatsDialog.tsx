// Import chats: brings chats of a harness from this computer into a project (PROJECTS-SESSIONS.md, "Sessions").
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  CHAT_PACKAGE_EXTENSION,
  harnessInfo,
  harnessTraits,
  type HarnessId,
  type Project,
} from '@sink/shared';
import { groupChats, readChatFolder, type LocalChat } from '../lib/chat-folder';
import { readChatPackage } from '../lib/chat-package-file';
import { formatDate } from '../lib/file-kinds';
import { importChats, type ChatOutcome } from '../state/chat-import';
import {
  SinkCheckbox,
  SinkDialog,
  SinkIcon,
  SinkIconButton,
  SinkProgress,
  SinkSign,
  SinkTabs,
  SoftBox,
} from './primitives';

type Stage =
  | { at: 'choose' }
  | { at: 'reading'; done: number; total: number }
  | { at: 'tick'; chats: LocalChat[] }
  | { at: 'sending'; chats: LocalChat[]; share: number }
  | { at: 'done'; outcomes: ChatOutcome[] };

const OUTCOME = { added: 'Added', there: 'Already here', refused: 'Not imported' } as const;

const chats = (n: number) => `${n} ${n === 1 ? 'chat' : 'chats'}`;

const LIST_BOX: CSSProperties = {
  maxHeight: 'min(380px, 50vh)',
  background: 'var(--surface-4)',
  borderRadius: 'var(--radius-12)',
};
const CUT: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minWidth: 0,
};
const ROW: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minHeight: 32,
  flexShrink: 0,
  padding: '0 10px',
  cursor: 'default',
  userSelect: 'none',
};

/** How to reach a folder that the computer hides, in its own file window. */
function howToReach(): ReactNode {
  const system = navigator.platform || navigator.userAgent;
  if (/Win/.test(system))
    return 'In the window that opens, click the address bar at the top, paste this, press Enter, then choose the folder.';
  if (/Mac/.test(system))
    return 'Macs hide this folder. In the window that opens, press ⌘⇧G, paste this, press Return, then choose the folder.';
  return 'This folder is hidden. In the window that opens, press Ctrl+L, paste this, then choose the folder.';
}

export function ImportChatsDialog({
  project,
  harnesses,
  defaultHarness,
  onCopyText,
  onClose,
}: {
  project: Project;
  /** The harnesses that can take in chats: at least one. */
  harnesses: ReadonlyArray<{ id: HarnessId; name: string }>;
  /** Chosen at first, when it is one of them. */
  defaultHarness: HarnessId | null;
  onCopyText: (text: string, label: string) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(defaultHarness);
  const { id: harnessId, name: harnessName } =
    harnesses.find((h) => h.id === chosen) ?? harnesses[0]!;
  const format = harnessTraits(harnessId).chatFiles;
  const [stage, setStage] = useState<Stage>({ at: 'choose' });
  const [warning, setWarning] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const pickRef = useRef<HTMLInputElement>(null);
  const pickFileRef = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const listed = stage.at === 'tick' || stage.at === 'sending' ? stage.chats : null;
  const groups = useMemo(
    () => (listed ? groupChats(listed, project.path) : []),
    [listed, project.path],
  );
  if (!format) return null;

  const read = async (picked: File[]) => {
    if (picked.length === 0) return;
    const stop = new AbortController();
    running.current = stop;
    setWarning(null);
    setStage({ at: 'reading', done: 0, total: 0 });
    const found = await readChatFolder(
      picked.map((file) => ({ path: file.webkitRelativePath || file.name, file })),
      format,
      (done, total) => {
        if (!stop.signal.aborted) setStage({ at: 'reading', done, total });
      },
      stop.signal,
    );
    if (stop.signal.aborted) return;
    if (found.length === 0) {
      setWarning(`No ${harnessName} chats were found in that folder.`);
      setStage({ at: 'choose' });
      return;
    }
    const first = groupChats(found, project.path)[0]!;
    setOpen(new Set([first.folder]));
    setTicked(new Set());
    setStage({ at: 'tick', chats: found });
  };

  /** A chat from another Sink: it says itself which harness it is of. */
  const readExported = async (file: File | undefined) => {
    if (!file) return;
    const stop = new AbortController();
    running.current = stop;
    setWarning(null);
    try {
      const { harnessId: of, chat } = await readChatPackage(file);
      if (stop.signal.aborted) return;
      if (!harnesses.some((h) => h.id === of))
        throw new Error(
          `This is a chat of ${harnessInfo(of, undefined).displayName}, which isn't installed in this Sink.`,
        );
      setChosen(of);
      setOpen(new Set([chat.folder]));
      setTicked(new Set([chat.name]));
      setStage({ at: 'tick', chats: [chat] });
    } catch (err) {
      if (!stop.signal.aborted)
        setWarning(err instanceof Error ? err.message : 'The file could not be read.');
    }
  };

  const send = async (all: LocalChat[]) => {
    const stop = new AbortController();
    running.current = stop;
    setWarning(null);
    setStage({ at: 'sending', chats: all, share: 0 });
    try {
      const outcomes = await importChats({
        projectId: project.id,
        harnessId,
        chats: all.filter((c) => ticked.has(c.name)),
        onProgress: (share) => {
          if (!stop.signal.aborted) setStage({ at: 'sending', chats: all, share });
        },
        signal: stop.signal,
      });
      setStage({ at: 'done', outcomes });
    } catch (err) {
      if (stop.signal.aborted) return;
      setWarning(err instanceof Error ? err.message : 'The chats could not be imported.');
      setStage({ at: 'tick', chats: all });
    }
  };

  const tick = (names: string[], on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      for (const name of names) {
        if (on) next.add(name);
        else next.delete(name);
      }
      return next;
    });
  const fold = (folder: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });

  if (stage.at === 'done') {
    const count = (status: ChatOutcome['status']) =>
      stage.outcomes.filter((o) => o.status === status).length;
    return (
      <SinkDialog
        title="Import chats"
        body={
          count('added') > 0
            ? `${chats(count('added'))} added to “${project.name}”. Open ${count('added') === 1 ? 'it' : 'them'} in the Projects Panel to go on.`
            : 'No new chats were added.'
        }
        width={560}
        okLabel="Done"
        hideCancel
        onCancel={onClose}
        onConfirm={onClose}
      >
        <SoftBox box={LIST_BOX} padding={6} data-sink-import-results="">
          {stage.outcomes.map(({ chat, status, message }) => (
            <div
              key={chat.name}
              data-sink-import-result={status}
              style={{ padding: '6px 10px', flexShrink: 0 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {status === 'refused' ? (
                  <SinkSign kind="warning" />
                ) : (
                  <SinkIcon icon="check" size={14} color="var(--text-3)" />
                )}
                <span title={chat.title} style={{ ...CUT, flex: 1 }}>
                  {chat.title}
                </span>
                <span style={{ fontSize: 13, color: 'var(--text-3)', flexShrink: 0 }}>
                  {OUTCOME[status]}
                </span>
              </div>
              {message ? (
                <div style={{ fontSize: 13, color: 'var(--text-2)', paddingLeft: 22 }}>
                  {message}
                </div>
              ) : null}
            </div>
          ))}
        </SoftBox>
      </SinkDialog>
    );
  }

  if (stage.at === 'tick' || stage.at === 'sending') {
    const sending = stage.at === 'sending';
    return (
      <SinkDialog
        title="Import chats"
        body={`Tick the chats to bring into “${project.name}”. Only these are sent to Sink.`}
        width={560}
        warning={warning ?? undefined}
        okLabel={
          sending ? 'Importing…' : ticked.size > 0 ? `Import ${chats(ticked.size)}` : 'Import'
        }
        okDisabled={sending || ticked.size === 0}
        // Once Sink adds them, closing the window no longer stops it.
        cancelLabel={sending && stage.share >= 1 ? 'Close' : 'Cancel'}
        onCancel={onClose}
        onConfirm={() => void send(stage.chats)}
      >
        <SoftBox box={LIST_BOX} padding={6} data-sink-import-list="">
          {groups.map((group) => {
            const names = group.chats.map((c) => c.name);
            const all = names.every((n) => ticked.has(n));
            const isOpen = open.has(group.folder);
            return (
              <div
                key={group.folder}
                data-sink-import-folder={group.name}
                style={{ flexShrink: 0 }}
              >
                <div style={ROW}>
                  <SinkCheckbox
                    label={`All chats of ${group.name}`}
                    checked={all}
                    disabled={sending}
                    onChange={(on) => tick(names, on)}
                  />
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    title={group.folder}
                    onClick={() => fold(group.folder)}
                    style={{
                      ...ROW,
                      flex: 1,
                      minWidth: 0,
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      font: 'inherit',
                      textAlign: 'left',
                    }}
                  >
                    <SinkIcon icon={isOpen ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
                    <span style={{ ...CUT, fontWeight: 600, flexShrink: 0, maxWidth: '60%' }}>
                      {group.name}
                    </span>
                    <span style={{ ...CUT, flex: 1, fontSize: 12, color: 'var(--text-3)' }}>
                      {group.folder}
                    </span>
                    <span style={{ fontSize: 13, color: 'var(--text-3)', flexShrink: 0 }}>
                      {chats(names.length)}
                    </span>
                  </button>
                </div>
                {isOpen
                  ? group.chats.map((chat) => (
                      <div
                        key={chat.name}
                        data-sink-import-chat={chat.name}
                        style={{ ...ROW, paddingLeft: 34 }}
                      >
                        <SinkCheckbox
                          label={chat.title}
                          checked={ticked.has(chat.name)}
                          disabled={sending}
                          onChange={(on) => tick([chat.name], on)}
                        />
                        <span
                          title={chat.title}
                          onClick={() => {
                            if (!sending) tick([chat.name], !ticked.has(chat.name));
                          }}
                          style={{ ...CUT, flex: 1 }}
                        >
                          {chat.title}
                        </span>
                        <span style={{ fontSize: 13, color: 'var(--text-3)', flexShrink: 0 }}>
                          {formatDate(chat.lastUsedAt)}
                        </span>
                      </div>
                    ))
                  : null}
              </div>
            );
          })}
        </SoftBox>
        {sending ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <SinkProgress
              pct={stage.share * 100}
              indeterminate={stage.share >= 1}
              color="var(--text-3)"
              ariaLabel="Import"
            />
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>
              {stage.share >= 1 ? `Adding to ${harnessName}…` : 'Sending the chats to Sink…'}
            </span>
          </div>
        ) : null}
      </SinkDialog>
    );
  }

  const path = /Win/.test(navigator.platform) ? format.windowsFolder : format.folder;
  const reading = stage.at === 'reading';
  return (
    <SinkDialog
      title="Import chats"
      body={`Brings ${harnessName} chats from this computer into “${project.name}”, to go on with them there. A chat holds the conversation, not the project's files: those must be in Sink already.`}
      width={480}
      warning={warning ?? undefined}
      okLabel={reading ? 'Looking for chats…' : 'Choose folder…'}
      okDisabled={reading}
      secondaryAction={{
        label: 'Choose exported file…',
        kind: 'secondary',
        disabled: reading,
        onClick: () => pickFileRef.current?.click(),
      }}
      onCancel={onClose}
      onConfirm={() => pickRef.current?.click()}
    >
      {harnesses.length > 1 ? (
        <SinkTabs
          kind="view"
          ariaLabel="Chats of"
          fill
          items={harnesses.map((h) => ({
            id: h.id,
            label: h.name,
            text: h.name,
            selected: h.id === harnessId,
            disabled: reading,
          }))}
          onSelect={(id) => {
            setWarning(null);
            setChosen(id as HarnessId);
          }}
        />
      ) : null}
      <div style={{ color: 'var(--text-2)' }}>{howToReach()}</div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '4px 6px 4px 12px',
          background: 'var(--surface-4)',
          borderRadius: 'var(--radius-12)',
        }}
      >
        <span style={{ ...CUT, flex: 1, fontFamily: 'var(--font-mono)', fontSize: 13 }}>
          {path}
        </span>
        <SinkIconButton
          icon="copy"
          label="Copy the folder's path"
          onClick={() => onCopyText(path, 'Folder path')}
        />
      </div>
      <span style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text-3)' }}>
        Your browser may ask whether to upload everything in the folder. Sink only makes a list of
        the chats, here in your browser. Nothing is sent before you tick chats and press Import.
      </span>
      <span style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text-3)' }}>
        A chat from another Sink comes as a file, made there with “Export for another Sink”.
      </span>
      {reading && stage.total > 0 ? (
        <SinkProgress
          pct={(stage.done / stage.total) * 100}
          color="var(--text-3)"
          ariaLabel="Looking for chats"
        />
      ) : null}
      <input
        ref={pickFileRef}
        type="file"
        hidden
        accept={CHAT_PACKAGE_EXTENSION}
        data-sink-import-pick-file=""
        onChange={(ev) => {
          const file = ev.target.files?.[0];
          ev.target.value = '';
          void readExported(file);
        }}
      />
      <input
        ref={pickRef}
        type="file"
        multiple
        hidden
        data-sink-import-pick=""
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(ev) => {
          const picked = Array.from(ev.target.files ?? []);
          ev.target.value = '';
          void read(picked);
        }}
      />
    </SinkDialog>
  );
}
