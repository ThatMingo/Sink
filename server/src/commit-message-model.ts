// Write message in the Git Module (GIT.md): asks a model for a commit message, through LiteLLM or an OpenAI-compatible
// provider in Settings → Providers (going public, step 7e). Moved out of git-panel.ts (review A: a key never goes
// along a redirect).
import { removeKey } from './provider-keys.js';
import { StoreError } from './store.js';

export async function askModelForCommitMessage(
  /**
   * `chatUrl`: the OpenAI chat completions address to ask, or for Google's format (the Gemini API) the model's
   * `generateContent` address.
   */
  cfg: CommitModelTarget,
  modelId: string,
  diff: string,
  /** How long a model may take to answer (Qwen review N6: a model that never answers no longer holds the ask open). */
  timeoutMs = 180_000,
): Promise<string> {
  try {
    return await ask(cfg, modelId, diff, timeoutMs);
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))
      throw new StoreError('The model took too long to write a commit message.', 504);
    throw err;
  }
}

export interface CommitModelTarget {
  chatUrl: string;
  apiKey: string;
  /** The provider's format: OpenAI-compatible unless said. */
  format?: 'openai' | 'google';
}

const PROMPT =
  'Write a concise, clear Git commit message for the following staged diff. Reply with only the commit message text, no code fences or extra commentary.\n\n';

async function ask(
  cfg: CommitModelTarget,
  modelId: string,
  diff: string,
  timeoutMs: number,
): Promise<string> {
  const google = cfg.format === 'google';
  const resp = await fetch(cfg.chatUrl, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    // A key never goes along a redirect (PROVIDERS.md).
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      // Each format sends the key its own standard way.
      ...(cfg.apiKey
        ? google
          ? { 'x-goog-api-key': cfg.apiKey }
          : { Authorization: `Bearer ${cfg.apiKey}` }
        : {}),
    },
    body: JSON.stringify(
      google
        ? { contents: [{ role: 'user', parts: [{ text: PROMPT + diff }] }] }
        : { model: modelId, messages: [{ role: 'user', content: PROMPT + diff }] },
    ),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    if (resp.status === 400 || resp.status === 413 || /context|too long|token/i.test(body)) {
      throw new StoreError(
        'The staged changes are too large for this model to write a commit message.',
        413,
      );
    }
    throw new StoreError(`Model request failed (${resp.status}).`, 502);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> } }>;
  };
  const msg = (
    google
      ? (data.candidates?.[0]?.content?.parts ?? [])
          // A thinking model's thoughts are not the message.
          .filter((p) => p.thought !== true && typeof p.text === 'string')
          .map((p) => p.text as string)
          .join('')
      : (data.choices?.[0]?.message?.content ?? '')
  ).trim();
  if (!msg) {
    throw new StoreError('Model returned an empty commit message.', 502);
  }
  // A reply that repeats the key it was asked with never becomes the proposed message as it is (review B, finding 3).
  return removeKey(msg, cfg.apiKey || null)
    .replace(/^```[^\n]*\n?/, '')
    .replace(/\n?```$/, '')
    .trim();
}
