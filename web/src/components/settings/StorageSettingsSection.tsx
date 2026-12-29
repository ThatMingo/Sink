import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StorageItem, StorageReport } from '@sink/shared';
import { api } from '../../state/api';
import { useSink } from '../../state/store';
import { SinkButton, SinkDialog, SinkTooltip } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';

/** Bytes as people read them: 0 KB, 12 KB, 3.4 MB, 1.2 GB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const GROUP_ORDER_TAIL = ['Removed projects', 'Harnesses', 'Other'];

/**
 * Settings → Storage (SETTINGS.md "Storage"): everything Sink keeps on disk, each item with its size and
 * Delete, and the total. Sizes are worked out only while this section is shown.
 */
export function StorageSettingsSection({ highlightedId }: { highlightedId?: string | null }) {
  const sink = useSink();
  const [report, setReport] = useState<StorageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<StorageItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const measure = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .getStorage()
      .then(setReport)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not work out the sizes'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    measure();
  }, [measure]);

  const groups = useMemo(() => {
    const byGroup = new Map<string, StorageItem[]>();
    for (const item of report?.items ?? []) {
      const list = byGroup.get(item.group) ?? [];
      list.push(item);
      byGroup.set(item.group, list);
    }
    const names = [...byGroup.keys()];
    const head = names.filter((n) => !GROUP_ORDER_TAIL.includes(n));
    const tail = GROUP_ORDER_TAIL.filter((n) => byGroup.has(n));
    return [...head, ...tail].map((name) => ({ name, items: byGroup.get(name)! }));
  }, [report]);

  const doDelete = async (item: StorageItem) => {
    setDeleting(true);
    try {
      const res = await api.deleteStorageItem(item.id);
      setReport(res.report);
      sink.pushToast({ tone: 'success', title: `Deleted ${item.label}` });
    } catch (e) {
      sink.pushToast({
        tone: 'error',
        title: `Could not delete ${item.label}`,
        body: e instanceof Error ? e.message : undefined,
      });
      measure();
    } finally {
      setDeleting(false);
      setConfirm(null);
    }
  };

  return (
    <>
      <SettingRow
        id="storage-total"
        highlighted={highlightedId === 'storage-total'}
        label="Total"
        sub="Everything Sink keeps on disk, apart from its settings. Harness data isn’t listed: each harness owns its own."
        control={
          <>
            <span
              data-sink-storage-total
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: 'var(--text-1)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {report ? formatBytes(report.totalBytes) : loading ? 'Working out…' : '—'}
            </span>
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label={loading ? 'Working out…' : 'Refresh'}
              disabled={loading}
              onClick={measure}
            />
          </>
        }
      />
      {error ? (
        <span style={{ padding: '4px 8px', fontSize: 13, color: 'var(--failed)' }}>{error}</span>
      ) : null}
      {report && report.items.length === 0 ? (
        <span style={{ padding: '4px 8px', fontSize: 13, color: 'var(--text-3)' }}>
          Sink keeps nothing else on disk yet.
        </span>
      ) : null}
      {groups.map((group) => (
        <div key={group.name} style={{ display: 'contents' }}>
          <SettingGroupHeader title={group.name} />
          {group.items.map((item) => (
            <div key={item.id} data-sink-storage-item={item.id} style={{ display: 'contents' }}>
              <SettingRow
                label={item.label}
                sub={item.detail}
                inlineNote={item.madeOutsideSink ? 'Made outside Sink' : undefined}
                control={
                  <>
                    <span
                      style={{
                        fontSize: 13,
                        color: 'var(--text-2)',
                        fontVariantNumeric: 'tabular-nums',
                        minWidth: 64,
                        textAlign: 'right',
                      }}
                    >
                      {formatBytes(item.sizeBytes)}
                    </span>
                    <SinkTooltip label={item.deleteBlockedReason}>
                      <SinkButton
                        kind="secondary"
                        surface="panel"
                        size="S"
                        label="Delete"
                        disabled={Boolean(item.deleteBlockedReason) || deleting}
                        onClick={() => setConfirm(item)}
                      />
                    </SinkTooltip>
                  </>
                }
              />
            </div>
          ))}
        </div>
      ))}

      <SinkDialog
        open={Boolean(confirm)}
        kind="confirm"
        danger
        title={
          confirm
            ? `Delete ${['session-copies', 'branch-records', 'drafts', 'other'].includes(confirm.kind) ? confirm.label.charAt(0).toLowerCase() + confirm.label.slice(1) : confirm.label}${confirm.group !== 'Other' && confirm.group !== 'Harnesses' ? ` of ${confirm.group}` : ''}?`
            : ''
        }
        body={confirm ? `This frees ${formatBytes(confirm.sizeBytes)}. What is lost:` : undefined}
        okLabel={deleting ? 'Deleting…' : 'Delete'}
        okDisabled={deleting}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void doDelete(confirm)}
      >
        <ul
          style={{
            margin: 0,
            paddingLeft: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            fontSize: 13,
            color: 'var(--text-2)',
          }}
        >
          {(confirm?.loses ?? []).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </SinkDialog>
    </>
  );
}
