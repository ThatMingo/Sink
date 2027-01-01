import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import type { FileReadResponse, FileTreeResponse, Project } from '@sink/shared';
import { api } from '../state/api';
import {
  cancelTransfer,
  clearFinishedTransfers,
  clearTransfer,
  describeTransfer,
  formatBytes,
  refreshTransfers,
  resumePickedUpload,
  retryTransfer,
  saveHeldDownload,
  startDownload,
  startUpload,
  transferPct,
  useTransfers,
} from '../state/transfers';
import { svgPicture } from '../lib/svg-picture';
import { PhoneBackButton } from './PhoneBackButton';
import { PhonePdf } from './PhonePdf';
import { DownloadZipDialog } from './DownloadZipDialog';
import { SinkIcon, SinkIconButton } from './primitives';
import '../styles/phone-files.css';

export type PhoneFileScreen =
  | { kind: 'files'; project: Project; path: string }
  | { kind: 'preview'; project: Project; path: string; size?: number }
  | { kind: 'transfers' };

const TRANSFERS: PhoneFileScreen = { kind: 'transfers' };

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function pickedFiles(event: ChangeEvent<HTMLInputElement>) {
  const files = Array.from(event.currentTarget.files ?? [], (file) => ({
    file,
    relativePath: file.name,
  }));
  event.currentTarget.value = '';
  return files;
}

export function PhoneFilesOverlay({
  screen,
  onOpen,
  onBack,
}: {
  screen: PhoneFileScreen;
  onOpen: (screen: PhoneFileScreen) => void;
  onBack: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [zipFolder, setZipFolder] = useState<{ project: Project; path: string } | null>(null);
  const title =
    screen.kind === 'transfers'
      ? 'Transfers'
      : screen.kind === 'preview'
        ? fileName(screen.path)
        : 'Project files';

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    titleRef.current?.focus();
  }, [screen]);

  return (
    <dialog
      ref={dialog}
      className="sink-phone-files"
      aria-labelledby="sink-phone-files-title"
      onCancel={(event) => {
        event.preventDefault();
        if (zipFolder) setZipFolder(null);
        else onBack();
      }}
    >
      <div className="sink-phone-files-frame" inert={Boolean(zipFolder)}>
        <header className="sink-phone-title-bar sink-phone-files-header">
          <PhoneBackButton onClick={onBack} />
          <h1 id="sink-phone-files-title" ref={titleRef} tabIndex={-1}>
            {title}
          </h1>
          {(screen.kind === 'files' || screen.kind === 'preview') && (
            <SinkIconButton
              icon="download"
              label="Transfers"
              size="B"
              onClick={() => onOpen(TRANSFERS)}
            />
          )}
        </header>
        {screen.kind === 'transfers' && <PhoneTransferList />}
        {screen.kind === 'files' && (
          <PhoneProjectFiles
            key={JSON.stringify([screen.project.id, screen.path])}
            screen={screen}
            onOpen={onOpen}
            onZip={() => setZipFolder(screen)}
          />
        )}
        {screen.kind === 'preview' && (
          <PhoneFilePreview
            key={JSON.stringify([screen.project.id, screen.path])}
            screen={screen}
            onDownload={() => {
              startDownload({
                projectId: screen.project.id,
                path: screen.path,
                name: fileName(screen.path),
                zip: false,
                bytesTotal: screen.size,
              });
              onOpen(TRANSFERS);
            }}
          />
        )}
      </div>
      {zipFolder && (
        <DownloadZipDialog
          buttonMinSize="B"
          folderLabel={fileName(zipFolder.path) || zipFolder.project.name}
          onCancel={() => setZipFolder(null)}
          onDownload={(include) => {
            startDownload({
              projectId: zipFolder.project.id,
              path: zipFolder.path,
              name: (fileName(zipFolder.path) || zipFolder.project.name) + '.zip',
              zip: true,
              include,
            });
            setZipFolder(null);
            onOpen(TRANSFERS);
          }}
        />
      )}
    </dialog>
  );
}

type LoadResult<T> = { data: T } | { error: true } | null;

function PhoneProjectFiles({
  screen: { project, path },
  onOpen,
  onZip,
}: {
  screen: Extract<PhoneFileScreen, { kind: 'files' }>;
  onOpen: (screen: PhoneFileScreen) => void;
  onZip: () => void;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult<FileTreeResponse>>(null);
  useEffect(() => {
    let current = true;
    setResult(null);
    void api.listFsTree(project.id, path, false).then(
      (data) => {
        if (current) setResult({ data });
      },
      () => {
        if (current) setResult({ error: true });
      },
    );
    return () => {
      current = false;
    };
  }, [project.id, path, attempt]);

  return (
    <div className="sink-phone-files-scroll sink-phone-scroll-under-title sink-phone-below-title sink-soft-edges">
      <div className="sink-phone-files-toolbar">
        <p title={[project.name, path].filter(Boolean).join('/')}>
          {[project.name, path].filter(Boolean).join(' / ')}
        </p>
        <div className="sink-phone-file-actions">
          <button
            type="button"
            className="sink-phone-file-action"
            onClick={() => chooser.current?.click()}
            disabled={!result || 'error' in result}
          >
            <SinkIcon icon="upload" />
            Upload
          </button>
          <button
            type="button"
            className="sink-phone-file-action"
            onClick={onZip}
            disabled={!result || 'error' in result}
          >
            <SinkIcon icon="download" />
            Download as zip
          </button>
        </div>
        <input
          ref={chooser}
          aria-label="Choose photos or files"
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = pickedFiles(event);
            if (!files.length) return;
            void startUpload({ projectId: project.id, targetDir: path, files });
            onOpen(TRANSFERS);
          }}
        />
      </div>
      {!result ? (
        <p role="status">Loading files…</p>
      ) : 'error' in result ? (
        <div className="sink-phone-file-actions">
          <p role="alert">Couldn’t open this folder.</p>
          <button
            type="button"
            className="sink-phone-file-action"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      ) : !result.data.entries.length ? (
        <p>This folder is empty.</p>
      ) : (
        <ul className="sink-phone-file-list">
          {result.data.entries.map((entry) => (
            <li key={entry.path}>
              <button
                className="sink-phone-file-entry"
                type="button"
                onClick={() =>
                  onOpen(
                    entry.isDirectory
                      ? { kind: 'files', project, path: entry.path }
                      : { kind: 'preview', project, path: entry.path, size: entry.size },
                  )
                }
              >
                <SinkIcon icon={entry.isDirectory ? 'folder' : 'file'} />
                <span>{entry.name}</span>
                {entry.isDirectory ? (
                  <SinkIcon icon="chevR" size={14} />
                ) : (
                  entry.size !== undefined && <small>{formatBytes(entry.size)}</small>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|bmp|ico|avif)$/i;

function PhoneFilePreview({
  screen: { project, path },
  onDownload,
}: {
  screen: Extract<PhoneFileScreen, { kind: 'preview' }>;
  onDownload: () => void;
}) {
  const [result, setResult] = useState<LoadResult<FileReadResponse>>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const image = IMAGE_FILE.test(path);
  const pdf = /\.pdf$/i.test(path);
  const svg = /\.svg$/i.test(path);
  const [showCode, setShowCode] = useState(false);
  const rawUrl = api.getFsRawUrl(project.id, path);

  useEffect(() => {
    if (image || pdf) return;
    let current = true;
    void api.readFsFile(project.id, path).then(
      (data) => {
        if (current) setResult({ data });
      },
      () => {
        if (current) setResult({ error: true });
      },
    );
    return () => {
      current = false;
    };
  }, [image, pdf, project.id, path]);

  const text = result && 'data' in result ? result.data.content : undefined;
  const picture = useMemo(() => (svg && text !== undefined ? svgPicture(text) : null), [svg, text]);
  const missing = (result && 'error' in result) || previewFailed;
  let content: ReactNode;
  if (missing) content = <p role="alert">Couldn’t preview this file.</p>;
  else if (image)
    content = (
      <img
        className="sink-phone-file-image"
        src={rawUrl}
        alt={fileName(path)}
        onError={() => setPreviewFailed(true)}
      />
    );
  else if (pdf) content = <PhonePdf url={rawUrl} onFail={() => setPreviewFailed(true)} />;
  else if (!result) content = <p role="status">Loading preview…</p>;
  else if (svg && text !== undefined && !showCode)
    content = picture && (
      <img
        className="sink-phone-file-image"
        src={picture}
        alt={fileName(path)}
        // Not a drawing the browser can show: its code still says something.
        onError={() => setShowCode(true)}
      />
    );
  else if (text !== undefined) content = <pre className="sink-phone-file-text">{text}</pre>;
  else content = <p>Download this file to view it.</p>;

  return (
    <div className="sink-phone-files-scroll sink-phone-scroll-under-title sink-phone-below-title">
      <div className="sink-phone-files-toolbar">
        <p title={path}>{path}</p>
        <div className="sink-phone-file-actions">
          <button type="button" className="sink-phone-file-action" onClick={onDownload}>
            <SinkIcon icon="download" />
            Download
          </button>
          {svg && text !== undefined && (
            <button
              type="button"
              className="sink-phone-file-action"
              onClick={() => setShowCode((on) => !on)}
            >
              {showCode ? 'Show picture' : 'Show code'}
            </button>
          )}
          {pdf && (
            <a
              className="sink-phone-file-action"
              href={rawUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Full screen
            </a>
          )}
        </div>
      </div>
      {content}
    </div>
  );
}

function PhoneTransferList() {
  const rows = useTransfers();
  const chooser = useRef<HTMLInputElement>(null);
  const pendingId = useRef<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);

  useEffect(() => refreshTransfers(), []);

  return (
    <>
      <input
        ref={chooser}
        type="file"
        aria-label="Choose the same files to resume"
        multiple
        hidden
        onChange={(event) => {
          const files = pickedFiles(event);
          if (!files.length || !pendingId.current) return;
          const resumed = resumePickedUpload(pendingId.current, files);
          setResumeError(resumed ? null : 'Choose the same files you selected before the reload.');
        }}
      />
      <div className="sink-phone-files-scroll sink-phone-scroll-under-title sink-phone-below-title sink-soft-edges">
        {rows.some((row) => row.state !== 'running') && (
          <div className="sink-phone-file-actions sink-phone-files-clear">
            <button
              type="button"
              className="sink-phone-file-action"
              onClick={() => {
                setResumeError(null);
                void clearFinishedTransfers();
              }}
            >
              Clear finished
            </button>
          </div>
        )}
        {resumeError && <p role="alert">{resumeError}</p>}
        {rows.length === 0 && <p>No transfers yet.</p>}
        <ul className="sink-phone-file-list">
          {rows.map((row) => {
            const pct = transferPct(row);
            const line = row.resumeByDrop
              ? `Paused by a reload${row.bytesTotal === null ? '' : ` · ${formatBytes(row.bytesDone)} of ${formatBytes(row.bytesTotal)}`}`
              : describeTransfer(row);
            return (
              <li
                className="sink-phone-transfer"
                key={row.id}
                data-sink-phone-transfer={row.id}
                data-state={row.state}
              >
                <SinkIcon icon={row.kind === 'upload' ? 'upload' : 'download'} />
                <div className="sink-phone-transfer-detail">
                  <strong>{row.name}</strong>
                  <span>{line}</span>
                  {(row.state === 'running' || row.resumeByDrop) && (
                    <progress
                      max={100}
                      value={pct ?? undefined}
                      aria-label={`Progress for ${row.name}`}
                    />
                  )}
                </div>
                <div className="sink-phone-file-actions">
                  {row.state === 'running' ? (
                    <button
                      type="button"
                      className="sink-phone-file-action"
                      onClick={() => void cancelTransfer(row.id)}
                    >
                      Cancel
                    </button>
                  ) : (
                    <>
                      {row.readyToSave ? (
                        <button
                          type="button"
                          className="sink-phone-file-action"
                          onClick={() => void saveHeldDownload(row.id)}
                        >
                          Save
                        </button>
                      ) : row.resumeByDrop ? (
                        <button
                          type="button"
                          className="sink-phone-file-action"
                          onClick={() => {
                            pendingId.current = row.id;
                            setResumeError(null);
                            chooser.current?.click();
                          }}
                        >
                          Resume
                        </button>
                      ) : (
                        row.state !== 'done' && (
                          <button
                            type="button"
                            className="sink-phone-file-action"
                            onClick={() => void retryTransfer(row.id, { keepUserGesture: true })}
                          >
                            {row.leavesSink ? 'Open file' : 'Retry'}
                          </button>
                        )
                      )}
                      <SinkIconButton
                        icon="x"
                        size="L"
                        minSize="B"
                        label={`Clear ${row.name}`}
                        onClick={() => {
                          setResumeError(null);
                          void clearTransfer(row.id);
                        }}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
