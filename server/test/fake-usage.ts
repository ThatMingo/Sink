/**
 * Context usage the way the real harnesses report it, for the fake server and tests.
 *
 * A turn makes several model calls (one per tool step). Each call re-sends the whole
 * conversation, mostly from the model's cache. The harnesses then report:
 * - Claude Code: per call (stream message_start/message_delta), then a turn `result`
 *   whose `usage` / `modelUsage` are the SUM over all calls.
 * - Codex: `thread/tokenUsage/updated` with `last` (this call) and `total` (whole thread).
 * - Pi: per assistant message only (input excludes cached tokens; cacheRead holds them).
 * Tokens used (the Usage Panel): Claude Code's `modelUsage` is the running total of the whole chat, Codex's `total` too,
 * Pi's are per call.
 * Every number goes through Sink's real mapping code, so the fake shows what Sink shows.
 */
import type { ContextUsage, HarnessId, TokenCounts } from '@sink/shared';
import {
  extractContextUsageFromMessageUsage,
  extractContextUsageFromResult,
} from '../src/connectors/claude-utils.js';
import { claudeTokensUsed } from '../src/connectors/claude/usage.js';
import { codexTokenCounts, mapCodexTokenUsage } from '../src/connectors/codex-mapper.js';
import type { CodexTokenUsageBreakdown } from '../src/connectors/codex-rpc.js';

export const FAKE_CONTEXT_WINDOW = 262_144;

export interface FakeCall {
  /** Whole prompt sent on this call (= context in use before the answer). */
  prompt: number;
  /** Part of the prompt read from the model's cache. */
  cached: number;
  output: number;
}

/** Calls of one turn: the context grows a little with every tool step. */
export function fakeCalls(startContext: number, calls: number, growth = 2_000): FakeCall[] {
  return Array.from({ length: calls }, (_, i) => {
    const prompt = startContext + i * growth;
    return { prompt, cached: prompt - growth, output: 400 };
  });
}

function emptyBreakdown(): CodexTokenUsageBreakdown {
  return {
    totalTokens: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
}

/**
 * What Sink's meter gets for each call during the turn, then once more when the turn
 * ends (null when the harness sends nothing at the end).
 */
export function fakeHarnessUsage(
  harness: HarnessId,
  calls: FakeCall[],
  threadTotalBefore: CodexTokenUsageBreakdown = emptyBreakdown(),
): {
  perCall: Array<ContextUsage | null>;
  atEnd: ContextUsage | null;
  threadTotal: CodexTokenUsageBreakdown;
  /** The tokens the harness reports, as its connector passes them on. */
  tokens: Array<{ tokens: TokenCounts; runningTotal?: string }>;
} {
  const perCall: Array<ContextUsage | null> = [];
  const tokens: Array<{ tokens: TokenCounts; runningTotal?: string }> = [];
  const total = { ...threadTotalBefore };
  let lastClaude: Record<string, unknown> | null = null;
  let codexEnd: ContextUsage | null = null;

  for (const c of calls) {
    // The whole chat so far (Codex's `total`; Claude Code keeps the same running total per model).
    total.totalTokens += c.prompt + c.output;
    total.inputTokens += c.prompt;
    total.cachedInputTokens += c.cached;
    total.outputTokens += c.output;
    if (harness === 'claude') {
      // One call's usage once message_start and message_delta are combined.
      lastClaude = {
        input_tokens: c.prompt - c.cached,
        cache_read_input_tokens: c.cached,
        cache_creation_input_tokens: 0,
        output_tokens: c.output,
      };
      perCall.push(extractContextUsageFromMessageUsage(lastClaude, FAKE_CONTEXT_WINDOW));
    } else if (harness === 'codex') {
      const last: CodexTokenUsageBreakdown = {
        totalTokens: c.prompt + c.output,
        inputTokens: c.prompt,
        cachedInputTokens: c.cached,
        outputTokens: c.output,
        reasoningOutputTokens: 0,
      };
      const u = mapCodexTokenUsage({
        last,
        total: { ...total },
        modelContextWindow: FAKE_CONTEXT_WINDOW,
      });
      perCall.push(u);
      codexEnd = u;
      tokens.push({ tokens: codexTokenCounts(total), runningTotal: 'codex-chat' });
    } else {
      // Pi (openai-completions): input = prompt minus cached; totalTokens adds them back.
      const input = c.prompt - c.cached;
      const t = input + c.output + c.cached;
      tokens.push({ tokens: { input, cacheRead: c.cached, cacheWrite: 0, output: c.output } });
      perCall.push({
        usedTokens: t,
        maxTokens: FAKE_CONTEXT_WINDOW,
        percentage: Math.min(100, Math.round((t / FAKE_CONTEXT_WINDOW) * 1000) / 10),
        inputTokens: input,
        outputTokens: c.output,
        cachedTokens: c.cached,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  let atEnd: ContextUsage | null = null;
  if (harness === 'claude') {
    // The turn result: totals over every call of the turn.
    const sum = (f: (c: FakeCall) => number) => calls.reduce((n, c) => n + f(c), 0);
    const result = {
      type: 'result',
      subtype: 'success',
      num_turns: calls.length,
      usage: {
        input_tokens: sum((c) => c.prompt - c.cached),
        cache_read_input_tokens: sum((c) => c.cached),
        cache_creation_input_tokens: 0,
        output_tokens: sum((c) => c.output),
      },
      modelUsage: {
        'mac-oai/demo': {
          inputTokens: sum((c) => c.prompt - c.cached),
          outputTokens: sum((c) => c.output),
          cacheReadInputTokens: sum((c) => c.cached),
          cacheCreationInputTokens: 0,
          contextWindow: FAKE_CONTEXT_WINDOW,
        },
      },
    };
    // The tokens: the result's `modelUsage` as Claude Code sends it, the running total of the whole chat.
    const chat = {
      modelUsage: {
        'mac-oai/demo': {
          inputTokens: total.inputTokens - total.cachedInputTokens,
          outputTokens: total.outputTokens,
          cacheReadInputTokens: total.cachedInputTokens,
          cacheCreationInputTokens: 0,
        },
      },
    };
    for (const used of claudeTokensUsed(chat, () => ({ kind: 'sign-in' })))
      tokens.push({ tokens: used.tokens, runningTotal: used.runningTotal });
    // Same arguments as claude.ts passes at the turn result.
    atEnd = (extractContextUsageFromResult as (...a: unknown[]) => ContextUsage | null)(
      result,
      FAKE_CONTEXT_WINDOW,
      null,
      lastClaude,
    );
  } else if (harness === 'codex') {
    // Codex sends a last update when the turn ends; same numbers as the last call.
    atEnd = codexEnd;
  }
  return { perCall, atEnd, threadTotal: total, tokens };
}
