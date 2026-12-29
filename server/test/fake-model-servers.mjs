// Stand-in own servers for Server Stats tests and click-throughs (LOCAL-MODELS.md; going public, step 12). They answer
// only the standard addresses Sink reads, with made-up numbers that change over time. One port serves six servers:
//   Prometheus   http://127.0.0.1:PORT/prom     /prom/metrics (text); with key "prom-key" only (no key: 401)
//   Ollama       http://127.0.0.1:PORT/ollama   /ollama/api/ps (loaded models), /ollama/v1/models; no key
//   JSON         http://127.0.0.1:PORT/json     /json/stats (JSON numbers and a `state` that goes round JSON_STATES,
//                                               typed as the numbers address); no key
//   Words        http://127.0.0.1:PORT/words    /words/metrics answers a web page (no numbers)
//   oMLX         http://127.0.0.1:PORT/omlx     no /metrics; /omlx/api/status as oMLX 0.8.9 answers it; no key
//   Basalt       http://127.0.0.1:PORT/basalt   /basalt/metrics as Basalt answers it: Prometheus text with two cards
//                                               when text is asked for first, else its own page's JSON; no key
//   llama-swap   http://127.0.0.1:PORT/swap     /swap/metrics (the computer) and /swap/running; its two models answer
//                                               as Strata at /modela/metrics and /modelb/metrics; no key
// Each address also answers /v1/models, so the server runs. A test can pin what Ollama has loaded:
//   GET /__fake/ollama?loaded=0|1   (default 1)
// and pin the JSON server's state (it goes round JSON_STATES otherwise):
//   GET /__fake/json?state=loading  (no state: round again)
//   GET /__fake/swap?model=modela|modelb   which model llama-swap has loaded (no model: none; default modela)
//   GET /__fake/strata?state=reading  what both models do now (idle, reading or generating; default idle)
//   GET /__fake/omlx?running=0&models=0   requests oMLX works on and models it has loaded (default 1 and 1)
//   GET /__fake/basalt?running=0&up=0      requests Basalt works on; up=0: it doesn't answer (default 1, up)
//   GET /__fake/log                 what Sink asked for, with which key
// Run alone: node server/test/fake-model-servers.mjs [port]   (default 3097)
import http from 'node:http';

const GiB = 1024 ** 3;

/** The states the JSON stand-in goes round, one per `phaseMs` (for Activity rows). */
export const JSON_STATES = ['idle', 'loading', 'generating'];

export function startFakeModelServers({ port = 3097, host = '127.0.0.1', phaseMs = 3000 } = {}) {
  const started = Date.now();
  const log = [];
  let ollamaLoaded = true;
  let pinnedState = null;
  let swapModel = 'modela';
  let strataState = 'idle';
  const omlxNow = { running: 1, models: 1 };
  const basaltNow = { running: 1, up: true };

  /** A number that goes up and down with time, so Graphs move. */
  const wave = (min, max, periodS = 20) => {
    const t = (Date.now() - started) / 1000;
    return min + ((Math.sin((t / periodS) * 2 * Math.PI) + 1) / 2) * (max - min);
  };
  const seconds = () => Math.floor((Date.now() - started) / 1000);

  const prometheus = () =>
    [
      '# HELP requests_running Requests being answered now.',
      '# TYPE requests_running gauge',
      `requests_running{model="qwen3-8b"} ${Math.round(wave(0, 2))}`,
      `requests_running{model="gemma3-4b"} ${Math.round(wave(0, 1, 13))}`,
      '# HELP requests_waiting Requests waiting.',
      '# TYPE requests_waiting gauge',
      `requests_waiting ${Math.round(wave(0, 3, 9))}`,
      '# HELP prompt_tokens_total Prompt tokens read.',
      '# TYPE prompt_tokens_total counter',
      `prompt_tokens_total ${1_000_000 + seconds() * 512}`,
      `generated_tokens_total ${200_000 + seconds() * 48}`,
      `tokens_per_second ${wave(20, 60).toFixed(1)}`,
      `kv_cache_usage_ratio ${wave(0.1, 0.9).toFixed(3)}`,
      `memory_used_bytes ${Math.round(wave(18, 30) * GiB)}`,
      `memory_total_bytes ${32 * GiB}`,
      `memory_soft_limit_bytes ${26 * GiB}`,
      '# TYPE request_seconds histogram',
      'request_seconds_bucket{le="1"} 3',
      'request_seconds_bucket{le="+Inf"} 5',
      'request_seconds_sum 4.2',
      'request_seconds_count 5',
      '',
    ].join('\n');

  const ps = () => ({
    models: ollamaLoaded
      ? [
          {
            name: 'qwen3:8b',
            model: 'qwen3:8b',
            size: Math.round(6.1 * GiB),
            size_vram: Math.round(5.2 * GiB),
            expires_at: new Date(Date.now() + 4 * 60_000).toISOString(),
            context_length: 32768,
            details: { family: 'qwen3', parameter_size: '8.2B', quantization_level: 'Q4_K_M' },
          },
        ]
      : [],
  });

  const stats = () => ({
    gpu: { busy_percent: Math.round(wave(5, 95)), memory_used: Math.round(wave(4, 11) * GiB) },
    model: 'stand-in-json',
    queue: Math.round(wave(0, 4, 7)),
    state:
      pinnedState ?? JSON_STATES[Math.floor((Date.now() - started) / phaseMs) % JSON_STATES.length],
    progress: ((Date.now() - started) % phaseMs) / phaseMs,
    progress_total: 1,
  });

  const omlx = () => ({
    status: 'ok',
    version: '0.8.9',
    uptime_seconds: seconds(),
    models_loaded: omlxNow.models,
    default_model: null,
    loaded_models: omlxNow.models ? ['Qwen4-35B-A3B'] : [],
    total_requests: 12,
    active_requests: omlxNow.running,
    waiting_requests: 0,
    total_prompt_tokens: 120_000 + seconds() * 90,
    total_completion_tokens: 9_000 + seconds() * 40,
    cache_efficiency: 71.5,
    avg_prefill_tps: 612.4,
    avg_generation_tps: 38.2,
    model_memory_used: Math.round(21.5 * GiB),
    model_memory_max: 48 * GiB,
  });

  const basalt = () =>
    [
      '# HELP basalt_requests_running Number of requests currently running.',
      '# TYPE basalt_requests_running gauge',
      `basalt_requests_running{model_name="qwen"} ${basaltNow.running}`,
      '# HELP basalt_requests_waiting Number of requests waiting to be processed.',
      'basalt_requests_waiting{model_name="qwen"} 0',
      '# HELP basalt_decode_tokens_per_second Current live decode throughput in tokens per second.',
      `basalt_decode_tokens_per_second{model_name="qwen"} ${wave(40, 70).toFixed(1)}`,
      '# HELP basalt_gpu_memory_used_bytes GPU memory used in bytes.',
      ...[0, 1].map(
        (g) => `basalt_gpu_memory_used_bytes{gpu="${g}",name="RTX 5090"} ${(20 + g) * GiB}`,
      ),
      '# HELP basalt_gpu_memory_total_bytes GPU memory total in bytes.',
      ...[0, 1].map((g) => `basalt_gpu_memory_total_bytes{gpu="${g}",name="RTX 5090"} ${32 * GiB}`),
      '',
    ].join('\n');

  /** The JSON Strata gives at /metrics to whoever doesn't ask for text (its code of 2026-12-27), the part Sink reads. */
  const strataJson = (speed) => ({
    engine: { model: 'stand-in', max_context: 65536 },
    live: {
      state: strataState,
      queued: 0,
      prompt_tokens: strataState === 'idle' ? null : 16000,
      prompt_read: strataState === 'reading' ? 3500 : null,
      prompt_total: strataState === 'reading' ? 16000 : null,
      generated: strataState === 'idle' ? null : strataState === 'reading' ? 0 : 812,
      tok_s: strataState === 'generating' ? speed : null,
      prefill_tok_s_mean: strataState === 'idle' ? null : 512,
      reused: strataState === 'idle' ? null : 0,
    },
    history: { gpu_util: [1, 2, 3] },
  });

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}`);
    const auth = req.headers.authorization ?? null;
    if (url.pathname === '/__fake/log') return send(res, 200, log);
    if (url.pathname === '/__fake/ollama') {
      ollamaLoaded = url.searchParams.get('loaded') !== '0';
      return send(res, 200, { loaded: ollamaLoaded });
    }
    if (url.pathname === '/__fake/json') {
      pinnedState = url.searchParams.get('state') || null;
      return send(res, 200, { state: pinnedState });
    }
    if (url.pathname === '/__fake/swap') {
      swapModel = url.searchParams.get('model') || null;
      return send(res, 200, { model: swapModel });
    }
    if (url.pathname === '/__fake/strata') {
      strataState = url.searchParams.get('state') || 'idle';
      return send(res, 200, { state: strataState });
    }
    if (url.pathname === '/__fake/omlx') {
      omlxNow.running = Number(url.searchParams.get('running') ?? 1);
      omlxNow.models = Number(url.searchParams.get('models') ?? 1);
      return send(res, 200, omlxNow);
    }
    if (url.pathname === '/__fake/basalt') {
      basaltNow.running = Number(url.searchParams.get('running') ?? 1);
      basaltNow.up = url.searchParams.get('up') !== '0';
      return send(res, 200, basaltNow);
    }
    log.push({ path: url.pathname, auth });
    const [, base, ...rest] = url.pathname.split('/');
    const path = `/${rest.join('/')}`;
    if (base === 'basalt' && !basaltNow.up) return void res.destroy();
    if (path === '/v1/models')
      return send(res, 200, { object: 'list', data: [{ id: `${base}-model`, object: 'model' }] });
    if (base === 'prom' && path === '/metrics') {
      if (auth !== 'Bearer prom-key') return send(res, 401, { error: 'Unauthorized' });
      return send(res, 200, prometheus(), 'text/plain; version=0.0.4');
    }
    if (base === 'ollama' && path === '/api/ps') return send(res, 200, ps());
    if (base === 'json' && path === '/stats') return send(res, 200, stats());
    if (base === 'omlx' && path === '/api/status') return send(res, 200, omlx());
    if (base === 'basalt' && path === '/metrics')
      return String(req.headers.accept).startsWith('text/plain')
        ? send(res, 200, basalt(), 'text/plain; version=0.0.4')
        : send(res, 200, { history: { speed: [1, 2, 3] } });
    if (base === 'swap' && path === '/metrics')
      return send(
        res,
        200,
        `llamaswap_memory_used_bytes ${20 * GiB}\nllamaswap_memory_total_bytes ${64 * GiB}\n`,
        'text/plain; version=0.0.4',
      );
    if (base === 'swap' && path === '/running')
      return send(res, 200, {
        running: swapModel
          ? [{ model: swapModel, state: 'ready', proxy: `http://localhost:${port}/${swapModel}` }]
          : [],
      });
    if ((base === 'modela' || base === 'modelb') && path === '/metrics') {
      const speed = base === 'modela' ? 41 : 77;
      return String(req.headers.accept).includes('text/plain')
        ? send(
            res,
            200,
            `strata:live_tok_s ${speed}\nvllm:num_requests_running 1\n`,
            'text/plain; version=0.0.4',
          )
        : send(res, 200, strataJson(speed));
    }
    if (base === 'words' && path === '/metrics')
      return send(res, 200, '<html><body>Hello</body></html>', 'text/html');
    send(res, 404, '404 page not found', 'text/plain');
  });

  return new Promise((resolve) => {
    server.listen(port, host, () =>
      resolve({
        url: `http://${host}:${port}`,
        log,
        setOllamaLoaded: (on) => {
          ollamaLoaded = on;
        },
        close: () => new Promise((r) => server.close(() => r())),
      }),
    );
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 3097);
  const s = await startFakeModelServers({ port });
  console.log(
    `Stand-in own servers at ${s.url} (/prom, /ollama, /json, /omlx, /basalt, /swap, /words)`,
  );
}
