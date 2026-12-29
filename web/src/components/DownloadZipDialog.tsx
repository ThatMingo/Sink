import { useState } from 'react';
import { ZIP_SKIP_NAMES, type ZipSkipName } from '@sink/shared';
import { loadZipInclude, saveZipInclude } from '../state/transfers';
import { SinkCheckbox, SinkDialog } from './primitives';

/**
 * FILE-EXPLORER.md "Download as zip": lists every folder the zip leaves out,
 * each with its own tick box to put it in. Sink remembers the ticks.
 */
export function DownloadZipDialog({
  folderLabel,
  buttonMinSize,
  onCancel,
  onDownload,
}: {
  folderLabel: string;
  buttonMinSize?: 'B';
  onCancel: () => void;
  onDownload: (include: ZipSkipName[]) => void;
}) {
  const [include, setInclude] = useState<ZipSkipName[]>(() => loadZipInclude());
  const toggle = (name: ZipSkipName, on: boolean) =>
    setInclude((prev) => (on ? [...new Set([...prev, name])] : prev.filter((n) => n !== name)));

  return (
    <SinkDialog
      title={`Download “${folderLabel}” as zip`}
      body="These folders are left out. Tick any you want in the zip."
      okLabel="Download"
      buttonMinSize={buttonMinSize}
      width={400}
      onCancel={onCancel}
      onConfirm={() => {
        saveZipInclude(include);
        onDownload(include);
      }}
    >
      <div
        data-sink-zip-skip-list=""
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '6px 12px',
          marginTop: 4,
        }}
      >
        {ZIP_SKIP_NAMES.map((name) => {
          const checked = include.includes(name);
          return (
            <div
              key={name}
              data-sink-zip-skip={name}
              style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}
            >
              <SinkCheckbox label={name} checked={checked} onChange={(on) => toggle(name, on)} />
              <span
                onClick={() => toggle(name, !checked)}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 13,
                  color: 'var(--text-2)',
                  cursor: 'default',
                  userSelect: 'none',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {name}
              </span>
            </div>
          );
        })}
      </div>
    </SinkDialog>
  );
}
