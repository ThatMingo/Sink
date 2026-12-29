import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  debianPageOf,
  harnessInfo,
  findFormProblem,
  settingChangeWords,
  type ApprovalOption,
  type ApprovalRequest,
  type ApprovalResolution,
  type HarnessId,
  type HarnessStatus,
} from '@sink/shared';
import { useCurrentTheme, getHarnessCssVars } from '../lib/theme';
import { SinkButton, SinkIcon, SinkSign, SinkTextField, type SinkButtonKind } from './primitives';
import { ApprovalForm, initialFormAnswers } from './ApprovalForm';
import { keepUnsentAnswer, unsentAnswer } from '../state/approval-answers';
import { DiffView } from './Markdown';
import { DEBIAN_PAGE_LABEL } from '../lib/package-question-notice';

/* ----------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------- */

export function resolveHarnessHex(
  harnessId: HarnessId,
  colors?: Partial<Record<HarnessId, string>>,
): string {
  const custom = colors?.[harnessId];
  if (custom && custom.startsWith('#')) return custom;
  return harnessInfo(harnessId, undefined).dark;
}

export function formatWaitAge(createdAt: string, nowMs: number, compact = false): string {
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start)) return compact ? '0s' : 'just now';
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return compact ? `${min}m` : remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return compact ? `${hr}h` : remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

/** The most an approval's body takes before it scrolls; the header and the answers always stay in view. */
export const APPROVAL_BODY_MAX_HEIGHT = 'min(45vh, 420px)';

function mapOptionStyleToButtonKind(style: ApprovalOption['style'] | string): SinkButtonKind {
  switch (style) {
    case 'harness':
    case 'approve':
      return 'harness';
    case 'destructive':
    case 'deny':
      return 'destructive';
    case 'tinted':
      return 'tinted';
    case 'secondary':
      return 'secondary';
    case 'main':
      return 'main';
    default:
      return 'tinted';
  }
}

function formatToolInputPreview(toolInput: unknown): string | null {
  if (toolInput === undefined || toolInput === null) return null;
  if (typeof toolInput === 'string') return toolInput;
  try {
    const json = JSON.stringify(toolInput, null, 2);
    return json.length > 1200 ? `${json.slice(0, 1200)}\n…` : json;
  } catch {
    return String(toolInput);
  }
}

/* ----------------------------------------------------------------------------
 * SinkApprovalCard
 * ---------------------------------------------------------------------------- */

/** What was filled in before the card went out of view, or else the harness's own defaults. */
function startingAnswers(approval: ApprovalRequest) {
  const kept = unsentAnswer(approval.id);
  return {
    inputValue: kept.inputValue ?? approval.inputSpec?.defaultValue ?? '',
    formAnswers: kept.formAnswers ?? initialFormAnswers(approval.form ?? []),
  };
}

export interface SinkApprovalCardProps {
  place: 'panel' | 'docked';
  buttonMinSize?: 'B';
  approval: ApprovalRequest;
  harness?: HarnessStatus | null;
  /** Optional custom harness hex color (e.g. from settings.harnesses.colors) */
  harnessColor?: string;
  projectName?: string;
  sessionName?: string;
  isKeyboardTarget: boolean;
  onResolve: (id: string, res: ApprovalResolution) => Promise<void>;
  onClickSession?: () => void;
  style?: CSSProperties;
}

export type ApprovalCardProps = SinkApprovalCardProps;

export function SinkApprovalCard({
  place,
  buttonMinSize,
  approval,
  harness,
  harnessColor,
  projectName,
  sessionName,
  isKeyboardTarget,
  onResolve,
  onClickSession,
  style,
}: SinkApprovalCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [inputValue, setInputValue] = useState(() => startingAnswers(approval).inputValue);
  const [formAnswers, setFormAnswers] = useState(() => startingAnswers(approval).formAnswers);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const start = startingAnswers(approval);
    setInputValue(start.inputValue);
    setFormAnswers(start.formAnswers);
    setSubmittingId(null);
    setSubmitError(null);
    // A new request is a new card; the same request's copies keep what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approval.id]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const isDocked = place === 'docked';
  const harnessMeta = harnessInfo(approval.harnessId, undefined);
  const badgeText = harness?.badge ?? harnessMeta.badge;
  const harnessName = harness?.displayName ?? harnessMeta.displayName;
  const resolvedHex = harnessColor ?? harnessMeta.dark;
  const theme = useCurrentTheme();
  const scopedVars = useMemo(() => getHarnessCssVars(resolvedHex, theme), [resolvedHex, theme]);

  const resolvedProject = projectName ?? approval.projectName;
  const resolvedSession = sessionName ?? approval.sessionTitle;
  const hasDiffs = Boolean(approval.diffs && approval.diffs.length > 0);
  const hasCommand = Boolean(approval.command);
  const toolInputPreview = useMemo(
    () =>
      !hasCommand && !hasDiffs && approval.kind !== 'user_input'
        ? formatToolInputPreview(approval.toolInput)
        : null,
    [hasCommand, hasDiffs, approval.kind, approval.toolInput],
  );

  const handleChooseOption = async (opt: ApprovalOption) => {
    if (submittingId) return;
    if (opt.submitsForm) {
      const problem = findFormProblem(approval.form ?? [], formAnswers);
      if (problem) {
        setSubmitError(problem);
        return;
      }
    }
    if (opt.submitsInput && !inputValue.trim()) {
      setSubmitError('Type an answer first.');
      return;
    }
    setSubmittingId(opt.id);
    setSubmitError(null);
    try {
      await onResolve(approval.id, {
        approvalId: approval.id,
        optionId: opt.id,
        ...(approval.inputSpec ? { inputValue } : {}),
        ...(opt.submitsForm ? { formAnswers } : {}),
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to send response');
      setSubmittingId(null);
    }
  };

  const waitShort = formatWaitAge(approval.createdAt, nowMs, true);
  const waitFull = formatWaitAge(approval.createdAt, nowMs, false);
  const buttonSize = isDocked ? 'L' : 'M';
  const centerButtons = !isDocked && approval.options.length > 2;

  const detailParts: string[] = [];
  if (approval.cwd) detailParts.push(`in ${approval.cwd}`);
  if (approval.detail) detailParts.push(approval.detail);
  if (approval.scopePreview) detailParts.push(`Session scope: ${approval.scopePreview}`);

  return (
    <div
      className="sink-approval-card"
      data-approval-id={approval.id}
      data-keyboard-target={isKeyboardTarget ? 'true' : undefined}
      style={{
        ...scopedVars,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans)',
        color: 'var(--text-1)',
        fontSize: 14,
        lineHeight: 1.5,
        ...(isDocked
          ? {
              minHeight: 0,
              padding: '12px 20px 0 20px',
            }
          : {
              padding: 12,
              borderRadius: 'var(--radius-16)',
              background: 'var(--harness-tint)',
            }),
        ...style,
      }}
    >
      {/* Header */}
      {!isDocked ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <SinkSign kind="badge" size="s" text={badgeText} harness={resolvedHex} />
            {onClickSession ? (
              <button
                type="button"
                onClick={onClickSession}
                title={`${resolvedSession} — ${resolvedProject}`}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  margin: 0,
                  minWidth: 0,
                  fontWeight: 600,
                  color: 'var(--text-1)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  textAlign: 'left',
                }}
              >
                {resolvedSession}
              </button>
            ) : (
              <span
                style={{
                  minWidth: 0,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {resolvedSession}
              </span>
            )}
            <span
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 12,
                color: 'var(--text-3)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {resolvedProject}
            </span>
            <span
              style={{
                fontSize: 12,
                color: 'var(--text-3)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {waitShort}
            </span>
          </div>
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>
            {approval.title}
          </span>
        </>
      ) : (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 }}>
          <span
            style={{
              fontSize: 15,
              fontWeight: 700,
              color: 'var(--text-1)',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {approval.title}
          </span>
          <span
            style={{
              fontSize: 13,
              color: 'var(--text-3)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {harnessName} · waiting {waitFull}
          </span>
        </div>
      )}

      {/* The body scrolls on its own, so a huge command or reason never pushes the answers out of reach. */}
      <div
        data-sink-approval-body
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          minHeight: 0,
          maxHeight: APPROVAL_BODY_MAX_HEIGHT,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
        }}
      >
        {/* Optional agent-supplied description (ONLY when harness sent one) */}
        {approval.agentReason ? (
          <span style={{ fontSize: 14, color: 'var(--text-1)', wordBreak: 'break-word' }}>
            <span style={{ color: 'var(--text-3)' }}>Agent: </span>
            {approval.agentReason}
          </span>
        ) : null}

        {approval.systemPackage ? (
          <span style={{ fontSize: 14, color: 'var(--text-1)' }}>
            It stays installed in the agents’ box, also after updates of Sink.{' '}
            <a
              href={debianPageOf(approval.systemPackage)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'inherit' }}
            >
              {DEBIAN_PAGE_LABEL}
            </a>
          </span>
        ) : null}

        {approval.settingChange ? (
          <div
            data-sink-setting-change
            style={{ display: 'flex', flexDirection: 'column', gap: 4, wordBreak: 'break-word' }}
          >
            <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>
              {settingChangeWords(approval.settingChange)}
            </span>
            {[...(approval.settingChange.notes ?? []), 'You can undo it afterwards.'].map(
              (note) => (
                <span key={note} style={{ fontSize: 13, color: 'var(--text-3)' }}>
                  {note}
                </span>
              ),
            )}
            {approval.settingChange.warning ? (
              <span style={{ fontSize: 13, color: 'var(--warning)' }}>
                {approval.settingChange.warning}
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Command block */}
        {hasCommand ? (
          <div
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              lineHeight: 1.6,
              padding: '8px 12px',
              background: 'var(--on-tint-code)',
              borderRadius: 'var(--radius-12)',
              color: 'var(--text-1)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: 180,
              overflowY: 'auto',
            }}
          >
            {approval.command}
          </div>
        ) : null}

        {/* File diffs */}
        {hasDiffs ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {approval.diffs!.map((diff, idx) => (
              <DiffView key={`${diff.path}-${idx}`} diff={diff} surface="tint" maxLines={16} />
            ))}
          </div>
        ) : null}

        {/* Tool input fallback for tool_use / permissions / other approvals */}
        {toolInputPreview ? (
          <div
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              lineHeight: 1.55,
              padding: '8px 12px',
              background: 'var(--on-tint-code)',
              borderRadius: 'var(--radius-12)',
              color: 'var(--text-2)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: 160,
              overflowY: 'auto',
            }}
          >
            {approval.toolName ? (
              <div style={{ color: 'var(--text-3)', marginBottom: 4 }}>{approval.toolName}</div>
            ) : null}
            {toolInputPreview}
          </div>
        ) : null}

        {/* Detail / working directory / scope preview */}
        {detailParts.length > 0 ? (
          <span
            data-sink-approval-detail
            role="button"
            tabIndex={0}
            aria-expanded={detailOpen}
            title={detailOpen ? undefined : 'Show all'}
            onClick={() => setDetailOpen((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDetailOpen((v) => !v);
              }
            }}
            style={{
              flexShrink: 0,
              fontSize: 13,
              color: 'var(--text-3)',
              wordBreak: 'break-word',
              cursor: 'pointer',
              ...(detailOpen
                ? {}
                : {
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }),
            }}
          >
            {detailParts.join(' · ')}
          </span>
        ) : null}

        {/* What each answer goes on allowing, all of it: a permission is never given unseen */}
        {approval.options.map((opt) =>
          opt.remembers?.length ? (
            <div
              key={opt.id}
              data-sink-approval-remembers={opt.id}
              style={{ flexShrink: 0, fontSize: 13, color: 'var(--text-3)' }}
            >
              “{opt.label}” remembers:
              {opt.remembers.map((what) => (
                <div
                  key={what}
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    color: 'var(--text-2)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    paddingLeft: 12,
                  }}
                >
                  {what}
                </div>
              ))}
            </div>
          ) : null,
        )}

        {/* Blocked warning */}
        {approval.blockedWarning ? (
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--warning)',
            }}
          >
            <SinkIcon icon="retry" size={12} color="var(--warning)" weight={1.6} />
            {approval.blockedWarning}
          </span>
        ) : null}

        {/* Optional freeform input (Pi input/editor or Codex requestUserInput) */}
        {approval.inputSpec ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {approval.inputSpec.title ? (
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)' }}>
                {approval.inputSpec.title}
              </span>
            ) : null}
            <SinkTextField
              kind={approval.inputSpec.kind === 'editor' ? 'area' : 'field'}
              surface="popup"
              value={inputValue}
              onChange={(next) => {
                setInputValue(next);
                keepUnsentAnswer(approval.id, { inputValue: next });
              }}
              placeholder={approval.inputSpec.placeholder ?? 'Enter response…'}
              type={approval.inputSpec.secret ? 'password' : 'text'}
              rows={approval.inputSpec.kind === 'editor' ? 4 : 1}
              disabled={Boolean(submittingId)}
              onKeyDown={(e) => {
                if (approval.inputSpec?.kind !== 'editor' && e.key === 'Enter' && !e.shiftKey) {
                  const submitOpt =
                    approval.options.find((o) => o.submitsInput) ??
                    approval.options.find(
                      (o) => o.role === 'approve' || o.style === 'harness' || o.style === 'main',
                    ) ??
                    approval.options[approval.options.length - 1];
                  if (submitOpt) {
                    e.preventDefault();
                    void handleChooseOption(submitOpt);
                  }
                }
              }}
            />
          </div>
        ) : null}

        {approval.form && approval.form.length > 0 ? (
          <ApprovalForm
            fields={approval.form}
            answers={formAnswers}
            disabled={Boolean(submittingId)}
            onChange={(next) => {
              setFormAnswers(next);
              keepUnsentAnswer(approval.id, { formAnswers: next });
            }}
          />
        ) : null}

        {submitError ? (
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--failed)' }}>
            {submitError}
          </span>
        ) : null}
      </div>

      {/* Action buttons — every harness-native option rendered verbatim */}
      <div
        className="sink-approval-actions"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: centerButtons ? 'center' : 'flex-end',
          gap: 'var(--approval-action-gap, 12px)',
          marginTop: isDocked ? 4 : 2,
        }}
      >
        {approval.options.map((opt) => (
          <SinkButton
            key={opt.id}
            kind={mapOptionStyleToButtonKind(opt.style)}
            size={buttonSize}
            minSize={buttonMinSize}
            surface="panel"
            harness={resolvedHex}
            label={opt.label}
            title={opt.remembers?.join('\n') ?? opt.description}
            disabled={Boolean(submittingId)}
            onClick={() => void handleChooseOption(opt)}
          />
        ))}
      </div>
    </div>
  );
}

export const ApprovalCard = SinkApprovalCard;
