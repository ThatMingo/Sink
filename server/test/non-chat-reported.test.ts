import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { checkProvider, type ProviderFetch } from '../src/provider-checks.js';

// A friend's model picker showed Whisper from an oMLX server (2026-12-30): oMLX names each model's kind in
// `model_type`, which Sink didn't read. The entries are as the newest servers write them, read in their source on
// 2026-12-30: oMLX 0.8.9, llama-swap v287, llama.cpp (tools/server/README.md), LiteLLM 1.117.0-rc.1.

const provider = (extra: Partial<Provider> = {}): Provider => ({
  id: 'p1',
  name: 'Box',
  type: 'own',
  formats: ['openai'],
  address: 'http://box.example.test:8000/v1',
  localModels: true,
  ...extra,
});

/** The models Sink offers from a server that lists these. */
async function offered(data: Array<Record<string, unknown>>, extra: Partial<Provider> = {}) {
  const fetchImpl = (async (url: string) =>
    new URL(url).pathname.endsWith('/models')
      ? Response.json({ object: 'list', data })
      : Response.json({ error: 'not here' }, { status: 404 })) as unknown as ProviderFetch;
  const check = await checkProvider(provider(extra), null, { fetchImpl });
  assert.equal(check.status, 'online');
  return check.models.map((m) => m.id);
}

const omlx = (id: string, model_type: string | null) => ({
  id,
  object: 'model',
  owned_by: 'omlx',
  model_type,
  max_model_len: 262144,
});
const modalities = (id: string, input?: string[], output?: string[], more = {}) => ({
  id,
  object: 'model',
  architecture: {
    ...(input ? { input_modalities: input } : {}),
    ...(output ? { output_modalities: output } : {}),
  },
  ...more,
});

describe('a model its server reports as not a chat model is not offered', () => {
  it('oMLX: by model_type; every chat kind and every unknown kind stays', async () => {
    assert.deepEqual(
      await offered([
        omlx('qwen', 'llm'),
        omlx('qwen-vision', 'vlm'),
        omlx('whisper-large-v3', 'audio_stt'),
        omlx('kokoro', 'audio_tts'),
        omlx('speech-to-speech', 'audio_sts'),
        omlx('bge', 'embedding'),
        omlx('bge-reranker', 'reranker'),
        omlx('clef', 'decision'),
        omlx('markitdown', 'markitdown'),
        omlx('no-kind', null),
        omlx('new-kind', 'something_new'),
        // The program's own family name, as other servers may put it there.
        omlx('family-name', 'qwen4_moe'),
        // oMLX lists a draft as a chat model: Sink can't know, and never guesses from the name.
        omlx('Qwen3.6-27B-DFlash', 'llm'),
      ]),
      ['qwen', 'qwen-vision', 'no-kind', 'new-kind', 'family-name', 'Qwen3.6-27B-DFlash'],
    );
  });

  it('llama-swap, llama.cpp and OpenRouter: by what goes in and what comes out', async () => {
    assert.deepEqual(
      await offered([
        modalities('chat', ['text'], ['text']),
        modalities('vision', ['text', 'image'], ['text']),
        modalities('hears-too', ['text', 'audio'], ['text']),
        modalities('speaks-too', ['text'], ['text', 'audio']),
        modalities('draws-too', ['text'], ['image', 'text']),
        // Written by hand in a settings file, perhaps meant as "pictures too".
        modalities('image-in', ['image'], ['text']),
        modalities('unknown-output', ['text'], ['something_new']),
        modalities('empty', [], []),
        modalities('whisper', ['audio'], ['text'], {
          capabilities: { audio_transcriptions: true },
        }),
        modalities('tts', ['text'], ['audio']),
        modalities('draws', ['text'], ['image']),
        modalities('decides', ['text'], ['decisions']),
        modalities('decides-too', ['text'], ['text', 'decisions']),
        modalities('numbers', ['text'], ['embeddings']),
        { id: 'embed', capabilities: { embeddings: true } },
        { id: 'rerank', capabilities: { reranker: true } },
        modalities('chat-that-embeds', ['text'], ['text'], { capabilities: { embeddings: true } }),
        { id: 'tools', capabilities: { function_calling: true } },
      ]),
      [
        'chat',
        'vision',
        'hears-too',
        'speaks-too',
        'draws-too',
        'image-in',
        'unknown-output',
        'empty',
        'decides-too',
        'chat-that-embeds',
        'tools',
      ],
    );
  });

  it('a chat `mode` wins over every other field, and a model added by name always shows', async () => {
    assert.deepEqual(
      await offered(
        [
          { id: 'chat', mode: 'chat', type: 'audio', model_type: 'audio_stt' },
          { id: 'whisper', mode: 'audio_transcription' },
          omlx('my-model', 'embedding'),
        ],
        { manualModels: ['my-model'] },
      ),
      ['chat', 'my-model'],
    );
  });
});

describe('a provider that wants a key and has none says that the key is missing', () => {
  const refusing = (status: number) =>
    (async () =>
      Response.json(
        { error: { message: 'x-api-key header is required' } },
        { status },
      )) as unknown as ProviderFetch;

  it('Key missing without a key, with the server’s words; the old words with one', async () => {
    for (const [type, withKey] of [
      ['cloud', 'key_not_valid'],
      ['own', 'key_refused'],
    ] as const) {
      for (const status of [401, 403]) {
        const p = provider({ type, address: 'https://models.example.test/v1' });
        const none = await checkProvider(p, null, { fetchImpl: refusing(status) });
        assert.equal(none.status, 'key_missing');
        assert.equal(none.message, 'x-api-key header is required');
        assert.equal(
          (await checkProvider(p, 'k', { fetchImpl: refusing(status) })).status,
          withKey,
        );
      }
    }
  });

  it('a server that needs no key works without one', async () => {
    assert.deepEqual(await offered([{ id: 'qwen' }]), ['qwen']);
  });
});
