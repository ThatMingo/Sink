import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { checkProvider } from '../src/provider-checks.js';

// Local-model recovery, PR 10 (item #3): a model the provider names as one of the 12 non-chat kinds isn't offered for
// chat (PROVIDERS.md "Models"); a chat model, a model of a kind Sink doesn't know and a model with no kind stay offered.

const NON_CHAT = [
  'embedding',
  'audio_transcription',
  'audio_speech',
  'image_generation',
  'rerank',
  'ocr',
  'moderation',
  'vector_store',
  'search',
  'batch',
  'file',
  'video_generation',
];

const OTHER_WORDS = [
  'text-to-image',
  'image-to-image',
  'text-to-video',
  'image-to-video',
  'text-to-speech',
  'text-to-audio',
  'speech-to-text',
  'automatic-speech-recognition',
  'feature-extraction',
  'sentence-similarity',
  'text-ranking',
  'textToImage',
  'image editing',
  'multimodal_embedding',
  'embedding-model',
  'text2image',
  'embed',
  'text-embed',
  'embedder',
  'image-feature-extraction',
  'audio_translation',
  'speech-translation',
];

describe('local-model recovery PR 10: the 12 non-chat kinds are not offered for chat', () => {
  let server: http.Server;
  let url = '';
  before(async () => {
    server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') {
        res.end(
          JSON.stringify({
            data: [
              ...NON_CHAT.map((mode) => ({ id: `m-${mode}`, mode })),
              // The same kinds named under `type`, as some servers do.
              { id: 't-ocr', type: 'ocr' },
              { id: 't-search', type: 'search' },
              { id: 'chat', mode: 'chat' },
              { id: 'responses', mode: 'responses' },
              { id: 'completion', mode: 'completion' },
              { id: 'web-search-chat', mode: 'chat_with_search' },
              // Kinds Sink doesn't know stay offered, also when they hold a word of a non-chat kind (GPT review of the
              // recovery, 7).
              { id: 'video-chat', mode: 'video_chat' },
              { id: 'image-chat', mode: 'chat_with_images' },
              { id: 'audio-chat', mode: 'audio_chat' },
              { id: 'ocr-chat', type: 'chat_ocr' },
              // Close spellings of the 12 kinds, and the single words some servers use, are still not chat.
              { id: 'k-embeddings', type: 'embeddings' },
              { id: 'k-image', type: 'image' },
              { id: 'k-audio', type: 'audio' },
              { id: 'k-reranker', type: 'Reranker' },
              { id: 'k-vector-stores', mode: 'vector-stores' },
              { id: 'k-video', type: 'video' },
              // The same kinds in other servers' words (GPT's re-check of the recovery, D): what comes out isn't text.
              ...OTHER_WORDS.map((type, i) => ({ id: `o-${i}`, type })),
              // Chat kinds in the same style: text comes out.
              { id: 'text-chat', type: 'text-generation' },
              { id: 'vision-chat', type: 'image-text-to-text' },
              { id: 'any-chat', type: 'any-to-any' },
              // Text in, text out (GPT's second re-check of the recovery).
              { id: 'translate-chat', type: 'translation' },
              { id: 'unknown-kind', mode: 'something_new' },
              { id: 'no-kind' },
              // No kind named: Sink never guesses from the name.
              { id: 'MarkItDown' },
              { id: 'whisper-large-v3' },
            ],
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{"error":"not here"}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  it('offers only the models that can chat or whose kind Sink does not know', async () => {
    const provider: Provider = {
      id: 'p1',
      name: 'Box',
      type: 'own',
      formats: ['openai'],
      address: url,
      localModels: true,
    };
    const check = await checkProvider(provider, null);
    assert.equal(check.status, 'online');
    assert.deepEqual(
      check.models.map((m) => m.id),
      [
        'chat',
        'responses',
        'completion',
        'web-search-chat',
        'video-chat',
        'image-chat',
        'audio-chat',
        'ocr-chat',
        'text-chat',
        'vision-chat',
        'any-chat',
        'translate-chat',
        'unknown-kind',
        'no-kind',
        'MarkItDown',
        'whisper-large-v3',
      ],
    );
  });
});
