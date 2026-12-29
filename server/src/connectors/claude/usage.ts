// How full the context is, the tokens used, and the text a tool gave back.
import type { ContextUsage } from '@sink/shared';
import { embeddedFileOf } from '../../embedded-files.js';
import type { ConnectorTurnEvent, TokenSourceRef } from '../types.js';

// ============================================================================
// Context Usage Extraction
// ============================================================================

/**
 * Combine usage numbers reported for ONE model call (message_start, then
 * message_delta). Later non-zero numbers win; a zero never wipes a known value.
 */
export function mergeCallUsage(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(prev ?? {}) };
  for (const key of [
    'input_tokens',
    'cache_read_input_tokens',
    'cache_creation_input_tokens',
    'output_tokens',
  ]) {
    const v = next[key];
    if (typeof v === 'number' && (v > 0 || typeof out[key] !== 'number')) out[key] = v;
  }
  return out;
}

/**
 * Context usage at the end of a Claude Code turn.
 *
 * The result message's `usage` and `modelUsage` are TOTALS over every model call
 * in the turn (each tool step re-sends the whole conversation), so they are far
 * bigger than the context in use — e.g. 10 steps at 140k show as 1.4M. We only
 * take the context WINDOW from `modelUsage`; the used count comes from the last
 * main-agent model call (`lastCallUsage`). Without a known last call we only
 * trust the result's usage when the turn made a single model call.
 */
export function extractContextUsageFromResult(
  msg: Record<string, unknown>,
  knownContextWindow?: number | null,
  configuredContextWindow?: number | null,
  lastCallUsage?: Record<string, unknown> | null,
): ContextUsage | null {
  let bestMax = 0;
  const modelUsage = msg.modelUsage as Record<string, Record<string, unknown>> | undefined;
  if (modelUsage && typeof modelUsage === 'object') {
    for (const entry of Object.values(modelUsage)) {
      if (!entry || typeof entry !== 'object') continue;
      const cw = typeof entry.contextWindow === 'number' ? entry.contextWindow : 0;
      if (cw > bestMax) bestMax = cw;
    }
  }

  const maxTokens =
    (configuredContextWindow && configuredContextWindow > 0 ? configuredContextWindow : 0) ||
    bestMax ||
    knownContextWindow ||
    0;
  if (maxTokens <= 0) return null;

  let callUsage: Record<string, unknown> | null = lastCallUsage ?? null;
  if (!callUsage) {
    const numTurns = typeof msg.num_turns === 'number' ? msg.num_turns : null;
    const msgUsage = msg.usage as Record<string, unknown> | undefined;
    if (numTurns === 1 && msgUsage && typeof msgUsage === 'object') callUsage = msgUsage;
  }
  if (!callUsage) return null;
  return extractContextUsageFromMessageUsage(callUsage, maxTokens);
}

/**
 * The tokens a Claude Code turn result reports (the Usage Panel). Its `modelUsage` covers every model call (subagents
 * included), per model, and is the running total of the program's whole conversation (Claude Code: cumulative across
 * turns, continued from the saved total when a chat is reopened, started again by /clear). So each model is one running
 * total, and its calls belong to the place `sourceOf` names. A model whose place can't be told is left out.
 */
export function claudeTokensUsed(
  msg: Record<string, unknown>,
  sourceOf: (model: string) => TokenSourceRef | null,
): Array<Extract<ConnectorTurnEvent, { type: 'tokens_used' }>> {
  const modelUsage = msg.modelUsage;
  if (!modelUsage || typeof modelUsage !== 'object' || Array.isArray(modelUsage)) return [];
  const events: Array<Extract<ConnectorTurnEvent, { type: 'tokens_used' }>> = [];
  for (const [model, entry] of Object.entries(modelUsage as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const source = sourceOf(model);
    if (!source) continue;
    const u = entry as Record<string, unknown>;
    events.push({
      type: 'tokens_used',
      source,
      runningTotal: `claude-model:${model}`,
      tokens: {
        input: num(u.inputTokens),
        cacheRead: num(u.cacheReadInputTokens),
        cacheWrite: num(u.cacheCreationInputTokens),
        output: num(u.outputTokens),
      },
    });
  }
  return events;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function extractContextUsageFromMessageUsage(
  usage: Record<string, unknown> | undefined,
  knownContextWindow: number | null | undefined,
): ContextUsage | null {
  if (!usage || !knownContextWindow || knownContextWindow <= 0) return null;
  const inputTokens = typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
  const cacheRead =
    typeof usage.cache_read_input_tokens === 'number' ? usage.cache_read_input_tokens : 0;
  const cacheCreate =
    typeof usage.cache_creation_input_tokens === 'number' ? usage.cache_creation_input_tokens : 0;
  const outputTokens = typeof usage.output_tokens === 'number' ? usage.output_tokens : 0;
  const usedTokens = inputTokens + cacheRead + cacheCreate;
  if (usedTokens <= 0) return null;

  return {
    usedTokens,
    maxTokens: knownContextWindow,
    percentage: Math.min(100, Math.round((usedTokens / knownContextWindow) * 1000) / 10),
    inputTokens,
    outputTokens,
    cachedTokens: cacheRead + cacheCreate,
    updatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// Tool Result Text Extraction
// ============================================================================

export function extractToolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string') {
        parts.push(block);
      } else if (block && typeof block === 'object') {
        const rec = block as Record<string, unknown>;
        if (rec.type === 'text' && typeof rec.text === 'string') {
          parts.push(rec.text);
        } else if (typeof rec.content === 'string') {
          parts.push(rec.content);
        } else {
          try {
            parts.push(embeddedFileOf(rec) ?? JSON.stringify(rec));
          } catch {
            // ignore
          }
        }
      }
    }
    return parts.join('\n');
  }
  if (content && typeof content === 'object') {
    try {
      return JSON.stringify(content, null, 2);
    } catch {
      return String(content);
    }
  }
  return '';
}
