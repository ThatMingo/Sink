/**
 * The model servers Sink knows (LOCAL-MODELS.md "Ready-made rows"; owner's choice, 2026-12-25): the rows a server starts
 * with, and where its numbers are when they aren't at the standard address. Only data: adding a server is one more entry
 * in `KNOWN_SERVERS`, and a server that isn't here works through the list of numbers.
 *
 * Which server it is comes from the numbers it reports, never from its name or address. Field names checked in each
 * server's own code or docs on 2026-12-25 (oMLX 0.8.9; the others as published that day).
 */
import type { StatsActivityState, StatsRow, StatsFormat, StatsStyle } from './inference.js';
import { labelWords, labelledSamples, metricOf } from './stats-fields.js';

interface ReadyRow {
  name: string;
  field: string;
  format: StatsFormat;
  style?: StatsStyle;
  /** The maximum: a field, or a fixed number. */
  max?: string | number;
  /** One row for each graphics card, when there are several. */
  perCard?: true;
  /** Style Activity: how each state text shows. */
  states?: StatsActivityState[];
}

interface KnownServer {
  name: string;
  /** A field only this server reports. */
  has: string;
  /** Another field that tells it when no server's `has` is reported. */
  orHas?: string;
  /** Where its numbers are when `/metrics` isn't offered. */
  numbersPath?: string;
  /**
   * Where it lists the models it has started, each a program of its own with its own address. Sink reads the loaded
   * model's numbers there, so they follow whichever model is loaded.
   */
  runningPath?: string;
  /**
   * The same address also answers in JSON, with this part about the request it works on now, which its Prometheus text
   * doesn't have. Sink reads that part too, each value by its path (`live.generated`).
   */
  jsonPart?: string;
  /** How many requests it works on now. Without it, Auto can't tell that it works. */
  requestsField?: string;
  /** How many models it has loaded, for a server that runs without one. */
  modelsField?: string;
  rows: ReadyRow[];
}

/** The model a server that starts other model servers has loaded now, as text (`runningPath`). */
export const LOADED_MODEL_FIELD = 'loaded_model';
/** What `LOADED_MODEL_FIELD` says while there is none. */
export const NO_MODEL_LOADED = 'None loaded';

const MODEL_ROW: ReadyRow = { name: 'Model', field: LOADED_MODEL_FIELD, format: 'text' };

/**
 * The first whose `has` is reported counts: a server that also uses another's names comes before that one, and one that
 * starts other servers comes last, so the loaded model's own rows show.
 */
export const KNOWN_SERVERS: readonly KnownServer[] = [
  {
    name: 'oMLX',
    has: 'avg_generation_tps',
    requestsField: 'active_requests',
    modelsField: 'models_loaded',
    numbersPath: '/api/status',
    rows: [
      { name: 'Model', field: 'loaded_models.0', format: 'text' },
      { name: 'Average speed', field: 'avg_generation_tps', format: 'tok_s' },
      { name: 'Average reading speed', field: 'avg_prefill_tps', format: 'tok_s' },
      { name: 'Requests running', field: 'active_requests', format: 'num' },
      { name: 'Requests waiting', field: 'waiting_requests', format: 'num' },
      {
        name: 'Model memory',
        field: 'model_memory_used',
        format: 'gb',
        style: 'bar',
        max: 'model_memory_max',
      },
      { name: 'Read from cache', field: 'cache_efficiency', format: 'percent' },
    ],
  },
  {
    // Strata also reports its requests and context under vLLM's names.
    name: 'Strata',
    has: 'strata:live_tok_s',
    requestsField: 'vllm:num_requests_running',
    // Checked in Strata's code of 2026-12-27 (`/metrics` in terminal/serve/server.py).
    jsonPart: 'live',
    rows: [
      MODEL_ROW,
      {
        name: 'Activity',
        field: 'live.state',
        format: 'text',
        style: 'activity',
        states: [
          { text: 'unloaded', label: 'Not loaded', color: 'text-3', icon: 'dot', extras: [] },
          { text: 'idle', label: 'Idle', color: 'text-3', icon: 'dot', extras: [] },
          {
            text: 'reading',
            label: 'Reading',
            color: 'warning',
            icon: 'spin',
            progress: { field: 'live.prompt_read', maxField: 'live.prompt_total' },
            extras: [
              { field: 'live.prompt_read', format: 'num', suffix: ' read' },
              { field: 'live.prompt_tokens', format: 'tok' },
              { field: 'live.prefill_tok_s_mean', format: 'tok_s' },
            ],
          },
          {
            text: 'generating',
            label: 'Writing',
            color: 'connected',
            icon: 'pulse',
            extras: [
              { field: 'live.generated', format: 'tok' },
              { field: 'live.tok_s', format: 'tok_s' },
            ],
          },
        ],
      },
      { name: 'Speed', field: 'strata:live_tok_s', format: 'tok_s', style: 'graph' },
      { name: 'Reading speed', field: 'strata:live_prefill_tok_s_mean', format: 'tok_s' },
      { name: 'Requests running', field: 'vllm:num_requests_running', format: 'num' },
      { name: 'Requests waiting', field: 'vllm:num_requests_waiting', format: 'num' },
      {
        name: 'Context',
        field: 'vllm:kv_cache_usage_perc',
        format: 'ratio',
        style: 'bar',
        max: 1,
      },
      {
        name: 'GPU use',
        field: 'strata:gpu_util',
        format: 'percent',
        style: 'bar',
        max: 100,
        perCard: true,
      },
      {
        name: 'GPU memory',
        field: 'strata:gpu_mem_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'strata:gpu_mem_total_bytes',
        perCard: true,
      },
      {
        name: 'RAM',
        field: 'strata:ram_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'strata:ram_total_bytes',
      },
    ],
  },
  {
    // Basalt-Ada reports the same names.
    name: 'Basalt',
    has: 'basalt_requests_running',
    requestsField: 'basalt_requests_running',
    rows: [
      MODEL_ROW,
      {
        name: 'Speed',
        field: 'basalt_decode_tokens_per_second',
        format: 'tok_s',
        style: 'graph',
      },
      { name: 'Reading speed', field: 'basalt_prefill_tokens_per_second', format: 'tok_s' },
      { name: 'Requests running', field: 'basalt_requests_running', format: 'num' },
      { name: 'Requests waiting', field: 'basalt_requests_waiting', format: 'num' },
      {
        name: 'Context',
        field: 'basalt_kv_cache_used_tokens',
        format: 'tok',
        style: 'bar',
        max: 'basalt_kv_cache_capacity_tokens',
      },
      {
        name: 'GPU use',
        field: 'basalt_gpu_utilization_ratio',
        format: 'ratio',
        style: 'bar',
        max: 1,
        perCard: true,
      },
      {
        name: 'GPU memory',
        field: 'basalt_gpu_memory_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'basalt_gpu_memory_total_bytes',
        perCard: true,
      },
      {
        name: 'RAM',
        field: 'basalt_ram_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'basalt_ram_total_bytes',
      },
    ],
  },
  {
    name: 'llama.cpp',
    has: 'llamacpp:requests_processing',
    requestsField: 'llamacpp:requests_processing',
    rows: [
      MODEL_ROW,
      { name: 'Average speed', field: 'llamacpp:predicted_tokens_seconds', format: 'tok_s' },
      { name: 'Average reading speed', field: 'llamacpp:prompt_tokens_seconds', format: 'tok_s' },
      { name: 'Requests running', field: 'llamacpp:requests_processing', format: 'num' },
      { name: 'Requests waiting', field: 'llamacpp:requests_deferred', format: 'num' },
      { name: 'Tokens written', field: 'llamacpp:tokens_predicted_total', format: 'tok' },
    ],
  },
  {
    name: 'SGLang',
    has: 'sglang:num_running_reqs',
    requestsField: 'sglang:num_running_reqs',
    rows: [
      MODEL_ROW,
      { name: 'Speed', field: 'sglang:gen_throughput', format: 'tok_s', style: 'graph' },
      { name: 'Requests running', field: 'sglang:num_running_reqs', format: 'num' },
      { name: 'Requests waiting', field: 'sglang:num_queue_reqs', format: 'num' },
    ],
  },
  {
    name: 'vLLM',
    has: 'vllm:num_requests_running',
    requestsField: 'vllm:num_requests_running',
    rows: [
      MODEL_ROW,
      { name: 'Requests running', field: 'vllm:num_requests_running', format: 'num' },
      { name: 'Requests waiting', field: 'vllm:num_requests_waiting', format: 'num' },
      {
        name: 'Context cache',
        field: 'vllm:kv_cache_usage_perc',
        format: 'ratio',
        style: 'bar',
        max: 1,
      },
      { name: 'Tokens read', field: 'vllm:prompt_tokens_total', format: 'tok' },
      { name: 'Tokens written', field: 'vllm:generation_tokens_total', format: 'tok' },
    ],
  },
  {
    name: 'Ollama',
    has: 'ps.models.0.name',
    rows: [
      { name: 'Model', field: 'ps.models.0.name', format: 'text' },
      { name: 'GPU memory', field: 'ps.models.0.size_vram', format: 'gb' },
      { name: 'Context size', field: 'ps.models.0.context_length', format: 'tok' },
    ],
  },
  {
    // The computer's numbers; the loaded model's own come from its address in `/running` (checked in llama-swap v286).
    name: 'llama-swap',
    has: 'llamaswap_memory_used_bytes',
    orHas: LOADED_MODEL_FIELD,
    runningPath: '/running',
    rows: [
      MODEL_ROW,
      {
        name: 'GPU use',
        field: 'llamaswap_gpu_util_percent',
        format: 'percent',
        style: 'bar',
        max: 100,
        perCard: true,
      },
      {
        name: 'GPU memory',
        field: 'llamaswap_gpu_memory_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'llamaswap_gpu_memory_total_bytes',
        perCard: true,
      },
      {
        name: 'GPU temperature (°C)',
        field: 'llamaswap_gpu_temperature_celsius',
        format: 'num',
        perCard: true,
      },
      {
        name: 'RAM',
        field: 'llamaswap_memory_used_bytes',
        format: 'gb',
        style: 'bar',
        max: 'llamaswap_memory_total_bytes',
      },
    ],
  },
];

export function knownServer(fields: Record<string, unknown> | null): KnownServer | undefined {
  if (!fields) return undefined;
  return (
    KNOWN_SERVERS.find((s) => s.has in fields) ??
    KNOWN_SERVERS.find((s) => s.orHas && s.orHas in fields)
  );
}

/**
 * The rows a known server starts with, only for what it reports; none for a server Sink doesn't know. The same fields
 * always give the same rows and ids, so they can be shown without being saved.
 */
export function readyMadeRows(fields: Record<string, unknown>): StatsRow[] {
  const known = knownServer(fields);
  if (!known) return [];
  const samples = labelledSamples(fields);
  const rows: StatsRow[] = [];
  const add = (r: ReadyRow, field: string, name: string) => {
    const labels = field.slice(metricOf(field).length);
    const max = typeof r.max === 'string' ? `${r.max}${labels}` : r.max;
    rows.push({
      id: `ready-${rows.length + 1}`,
      name: name.slice(0, 80),
      value: { field },
      extras: [],
      format: r.format,
      style: r.style ?? 'number',
      scale:
        typeof max === 'number'
          ? { maxNumber: max }
          : max !== undefined && fields[max] !== null && max in fields
            ? { maxField: max }
            : {},
      ...(r.states ? { activity: { states: structuredClone(r.states) } } : {}),
    });
  };
  for (const r of known.rows) {
    const cards = r.perCard ? samples.get(r.field) : undefined;
    if (cards) for (const f of cards) add(r, f, `${r.name} · ${labelWords(f, cards)}`);
    else if (r.field in fields && fields[r.field] !== null) add(r, r.field, r.name);
  }
  return rows;
}

/**
 * A server's rows: the user's own once anything was changed (also none, when all were removed), else the ready-made
 * ones for what the server has reported.
 */
export function rowsOfServer(
  saved: Record<string, StatsRow[]>,
  serverId: string,
  reported: Record<string, unknown>,
): StatsRow[] {
  return saved[serverId] ?? readyMadeRows(reported);
}
