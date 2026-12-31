import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PlanLimitsCheck,
  ProviderPlanCheck,
  SinkSettings,
  TokenCounts,
  TokenHour,
  UsageLimitBar,
  UsageSource,
  UsageSummaryResponse,
} from '@sink/shared';
import { resetTime } from '../lib/rate-limit-words';
import { api } from '../state/api';
import { resolveHarnessHex } from './ApprovalCard';
import { SinkEmptyState, SinkPanelHeader, SinkProgress, SinkSign } from './primitives';
import { PANEL_PAD } from './panelPadding';

/** The cards' text sizes. The phone sets both from its own text size (phone-readonly-views.css). */
const TEXT = 'var(--usage-text, 13px)';
const SMALL = 'var(--usage-small, 12px)';

export interface UsagePanelProps {
  settings: SinkSettings;
}

export function formatRelativeAge(iso: string | null | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

/** A plan's limits, each with its bar and when it starts again. */
function LimitRows({ limits }: { limits: UsageLimitBar[] }) {
  return (
    <>
      {limits.map((lim) => {
        const at = lim.percent >= 100;
        const when = resetTime(lim.resetsAt);
        const resets = when ? `Resets ${when}` : '';
        return (
          <div key={lim.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ flex: 1, color: 'var(--text-2)', fontSize: TEXT }}>{lim.label}</span>
              <span style={{ fontWeight: 600, fontSize: TEXT, color: 'var(--text-1)' }}>
                {Math.round(lim.percent)}%
              </span>
            </div>
            <SinkProgress pct={lim.percent} />
            <span style={{ fontSize: SMALL, color: at ? 'var(--failed)' : 'var(--text-3)' }}>
              {at ? `Limit reached${when ? ` · resets ${when}` : ''}` : resets}
            </span>
          </div>
        );
      })}
    </>
  );
}

const NO_TOKENS: TokenCounts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

/**
 * The tokens used today and over the last seven days (today and the six days before it), in the viewer's own time.
 * Null when none were used in the last seven days.
 */
export function tokenTotals(
  hours: TokenHour[] | undefined,
  nowMs = Date.now(),
): { today: TokenCounts; week: TokenCounts } | null {
  if (!hours?.length) return null;
  const midnight = new Date(nowMs);
  midnight.setHours(0, 0, 0, 0);
  const todayFrom = midnight.getTime();
  const weekStart = new Date(midnight);
  weekStart.setDate(weekStart.getDate() - 6);
  const weekFrom = weekStart.getTime();
  const today = { ...NO_TOKENS };
  const week = { ...NO_TOKENS };
  let any = false;
  for (const { hour, tokens } of hours) {
    const at = Date.parse(hour);
    if (!Number.isFinite(at) || at < weekFrom) continue;
    for (const k of Object.keys(NO_TOKENS) as Array<keyof TokenCounts>) {
      week[k] += tokens[k];
      if (at >= todayFrom) today[k] += tokens[k];
    }
    any = true;
  }
  return any ? { today, week } : null;
}

const tokenSum = (t: TokenCounts) => t.input + t.cacheRead + t.cacheWrite + t.output;

/** What a token count is made of, in plain words. */
export function tokenParts(t: TokenCounts): string {
  const parts = [
    `${formatCompactTokens(t.input)} new input`,
    `${formatCompactTokens(t.cacheRead)} read from the model's cache`,
  ];
  if (t.cacheWrite > 0) parts.push(`${formatCompactTokens(t.cacheWrite)} written to the cache`);
  parts.push(`${formatCompactTokens(t.output)} output`);
  return parts.join(', ');
}

/**
 * The tokens a subscription or provider used in Sink: today, and the last seven days. Pointing at a count says what it
 * is made of; a phone has nothing to point with, so there it stands under the count.
 */
function TokenRows({ hours, phone }: { hours: TokenHour[] | undefined; phone: boolean }) {
  const totals = tokenTotals(hours);
  if (!totals) return null;
  const rows: Array<[string, TokenCounts]> = [
    ['Tokens today', totals.today],
    ['Tokens, last 7 days', totals.week],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? 10 : 4 }}>
      {rows.map(([label, t]) => (
        <div
          key={label}
          data-sink-usage-tokens={label}
          title={phone ? undefined : tokenParts(t)}
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: phone ? '2px 8px' : 8,
            flexWrap: phone ? 'wrap' : undefined,
          }}
        >
          <span style={{ flex: 1, color: 'var(--text-2)', fontSize: TEXT }}>{label}</span>
          <span style={{ fontWeight: 600, fontSize: TEXT, color: 'var(--text-1)' }}>
            {formatCompactTokens(tokenSum(t))}
          </span>
          {phone && tokenSum(t) > 0 ? (
            <span style={{ flexBasis: '100%', fontSize: SMALL, color: 'var(--text-3)' }}>
              {tokenParts(t)}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Why a provider's bars are missing or may be behind, after asking its service; null when it answered. */
export function providerCheckNote(
  check: ProviderPlanCheck | undefined,
  hasLimits: boolean,
  phone = false,
): string | null {
  const last = hasLimits ? ' These are its last numbers.' : '';
  switch (check) {
    case undefined:
      return hasLimits ? null : 'Press Refresh to ask the service how much is left.';
    case 'answered':
      return hasLimits ? null : 'The service named no limits.';
    case 'no-answer':
      return `The service didn't answer.${last}`;
    case 'not-asked':
      return `Sink doesn't send this provider's key there yet.${last}`;
    case 'no-key':
      return `Add the key in Settings → Providers${phone ? ' on a computer' : ''} to see how much is left.`;
    case 'key-refused':
      return `The service refused the key.${last}`;
    case 'no-plan':
      return `This key has no plan the service can report on.${last}`;
  }
}

/**
 * Why a sign-in's bars are missing or may be behind, after asking its harness's running chats; null when there is
 * nothing to say. `harness` is the harness's name ("Claude Code").
 */
export function signInCheckNote(
  check: PlanLimitsCheck | undefined,
  hasLimits: boolean,
  harness: string,
): string | null {
  if (check === 'no-chat')
    return hasLimits
      ? `No ${harness} chat is open, so these are the last numbers.`
      : `The plan's limits show once a ${harness} chat reports them.`;
  if (check === 'no-answer')
    return `${harness} didn't say where the plan stands.${hasLimits ? ' These are the last numbers.' : ''}`;
  return hasLimits ? null : `The plan's limits show once a ${harness} chat reports them.`;
}

/**
 * What the Usage Panel and the phone's Usage view show. Opening either, and Refresh, also ask running chats where their
 * plans' limits stand; in between, it only reads what Sink already knows.
 */
export function useUsage() {
  const [data, setData] = useState<UsageSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [checked, setChecked] = useState<UsageSummaryResponse['checked']>(undefined);
  const [checkedProviders, setCheckedProviders] =
    useState<UsageSummaryResponse['checkedProviders']>(undefined);
  const [asking, setAsking] = useState(false);

  // What Sink already knows: harnesses report their limits with their replies, so this changes without a click here.
  const refresh = useCallback(async () => {
    try {
      const next = await api.getUsage();
      setData(next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Opening the panel and Refresh also ask running chats where their plans' limits stand (use made outside Sink).
  const ask = useCallback(async () => {
    setAsking(true);
    try {
      const next = await api.refreshUsage();
      setData(next);
      setFailed(false);
      setChecked(next.checked);
      setCheckedProviders(next.checkedProviders);
    } catch {
      setFailed(true); // the next look shows what Sink knows
    } finally {
      setAsking(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void ask();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [ask, refresh]);

  return { data, loading, failed, asking, checked, checkedProviders, ask };
}

export const usageSourceKey = (source: UsageSource) =>
  source.kind === 'sign-in' ? `sign-in:${source.harnessId}` : `provider:${source.providerId}`;

/**
 * One card per subscription (owner, 2026-12-20): a harness's own sign-in (its plan) or a provider whose service says how
 * much of its plan is left.
 */
export function UsageCard({
  source,
  usage: { data, checked, checkedProviders },
  settings,
  phone = false,
}: {
  source: UsageSource;
  usage: ReturnType<typeof useUsage>;
  settings: SinkSettings;
  phone?: boolean;
}) {
  const signIn = source.kind === 'sign-in' ? source : null;
  const harness = signIn ? data?.harnesses.find((h) => h.harnessId === signIn.harnessId) : null;
  const harnessName = harness?.displayName ?? signIn?.harnessId ?? '';
  // A provider shown only for its tokens (no service that reports a plan) has no bars to explain.
  const note = signIn
    ? signInCheckNote(checked?.[signIn.harnessId], signIn.limits.length > 0, harnessName)
    : source.kind === 'provider' && source.reportsPlan
      ? providerCheckNote(checkedProviders?.[source.providerId], source.limits.length > 0, phone)
      : null;
  return (
    <div
      data-sink-usage-source={usageSourceKey(source)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 12,
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-16)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {signIn && harness ? (
          <SinkSign
            kind="badge"
            size="s"
            harness={resolveHarnessHex(signIn.harnessId, settings.harnesses.colors)}
            text={harness.badge}
          />
        ) : null}
        <span style={{ fontWeight: 600, color: 'var(--text-1)' }}>
          {signIn ? signIn.service : source.kind === 'provider' ? source.name : ''}
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: SMALL, color: 'var(--text-3)', flexShrink: 0 }}>
          {formatRelativeAge(source.reportedAt)}
        </span>
      </div>
      {signIn?.account ? (
        <span
          style={{
            marginTop: -8,
            fontSize: SMALL,
            color: 'var(--text-3)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: phone ? undefined : 'nowrap',
          }}
        >
          {signIn.account} · {harnessName}
        </span>
      ) : null}
      <LimitRows limits={source.limits} />
      <TokenRows hours={source.tokens} phone={phone} />
      {note ? <span style={{ fontSize: SMALL, color: 'var(--text-3)' }}>{note}</span> : null}
    </div>
  );
}

export function UsagePanel({ settings }: UsagePanelProps) {
  const usage = useUsage();
  const { data, loading, failed, asking, ask } = usage;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isWide, setIsWide] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setIsWide((el.clientWidth || 0) >= 520);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasAnyUsage = Boolean(data?.sources.length);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <SinkPanelHeader
        title="Usage"
        buttons={[
          {
            icon: 'retry',
            label: 'Refresh',
            onClick: () => void ask(),
            disabled: asking,
            spin: asking,
          },
        ]}
      />

      {failed && data ? (
        <span role="status" style={{ padding: '0 8px', fontSize: SMALL, color: 'var(--text-3)' }}>
          Could not refresh Usage.{hasAnyUsage ? ' These are the last numbers.' : ''}
        </span>
      ) : null}

      {loading && !data ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-3)',
            fontSize: 13,
          }}
        >
          Loading usage…
        </div>
      ) : !data ? (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="Could not load Usage"
            line="Sink did not answer."
            action="Retry"
            onAction={() => void ask()}
          />
        </div>
      ) : !hasAnyUsage ? (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No subscriptions yet"
            line="Sign in to Claude or ChatGPT in Settings → Harnesses, or add OpenCode Go in Settings → Providers."
          />
        </div>
      ) : (
        <div
          className="sink-soft-edges"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: isWide ? 'grid' : 'flex',
            ...(isWide
              ? {
                  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                  alignContent: 'start',
                  gap: 10,
                  alignItems: 'start',
                }
              : {
                  flexDirection: 'column',
                  gap: 10,
                }),
          }}
        >
          {data?.sources.map((source) => (
            <UsageCard
              key={usageSourceKey(source)}
              source={source}
              usage={usage}
              settings={settings}
            />
          ))}
        </div>
      )}
    </div>
  );
}
