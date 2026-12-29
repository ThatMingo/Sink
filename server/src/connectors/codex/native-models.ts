// Codex's own model list: its built-in list (`codex debug models --bundled`), read in an empty folder. It holds Codex's
// own instructions (SINK-10) and the models of Codex's own sign-in (going public, step 9), shown as Codex gives them;
// when an account can't use one, the chat shows OpenAI's own words.
//
// Not read in Codex's own folder with its login (PR 176 tried): there Codex 0.177 answered with the models Sink itself
// gave it (the providers' models) mixed into its list, still listed gpt-5.5 for a ChatGPT login, and when the reading
// failed it took Codex's instructions, and with them every Codex model, along (owner's second Mac test). The built-in
// list depends on nothing Sink wrote, on no login and on no network.
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import { withAgentTempFolder } from '../../agents/harness-folder.js';
import { runAgentProgram } from '../../agents/launch.js';
import type { CodexCatalogModelEntry } from '../codex-rpc.js';
import { codexWords } from './words.js';

/** One entry of Codex's own model list, exactly as Codex wrote it (model_catalog.json takes the same shape). */
export type CodexNativeModel = CodexCatalogModelEntry & Record<string, unknown>;

/** Codex's list, or why Codex couldn't give it, in its own words (owner rule: show the real error). */
export type CodexNativeList = { models: CodexNativeModel[] } | { error: string };

const SECONDS = 10;

// Read once per Codex program (by its path), so a reading of one program never answers for another: Sink starts a
// reading in the background when it starts or settings change, and a turn may start meanwhile.
const byBin = new Map<string, Promise<CodexNativeList>>();

/** Codex was installed or updated: forget every reading, also ones still running. */
export function resetCodexNativeModels(): void {
  byBin.clear();
}

function parseList(stdout: string): CodexNativeModel[] {
  const start = stdout.indexOf('{');
  if (start === -1) throw new Error('Codex printed no model list.');
  const parsed = JSON.parse(stdout.slice(start)) as { models?: unknown };
  const list = Array.isArray(parsed.models) ? parsed.models : [];
  return list.filter((m): m is CodexNativeModel => Boolean(m) && typeof m === 'object');
}

/** What went wrong, in Codex's own words where it gave any. */
function wordsOf(err: unknown): string {
  const e = err as { stderr?: unknown; killed?: boolean };
  if (e?.killed) return `Codex did not answer within ${SECONDS} seconds.`;
  const said = typeof e?.stderr === 'string' ? codexWords(e.stderr) : '';
  if (said) return said;
  return err instanceof Error ? err.message : String(err);
}

async function read(bin: string, dataDir: string | undefined): Promise<CodexNativeList> {
  try {
    // On the agents' side: Codex runs as the agents' user and must be able to write there.
    return await withAgentTempFolder(dataDir, 'sink-codex-models-probe', async (probe) => {
      const { stdout } = await runAgentProgram(bin, ['debug', 'models', '--bundled'], {
        timeout: SECONDS * 1000,
        maxBuffer: 16 * 1024 * 1024,
        env: buildAllowlistedHarnessEnv({ extra: { CODEX_HOME: probe } }),
      });
      return { models: parseList(stdout) };
    });
  } catch (err) {
    return { error: wordsOf(err) };
  }
}

/** Codex's built-in list. Only a real answer is kept: after a failure the next ask reads again. */
export function loadCodexNativeList(
  bin: string,
  dataDir: string | undefined,
): Promise<CodexNativeList> {
  const known = byBin.get(bin);
  if (known) return known;
  const reading = read(bin, dataDir);
  byBin.set(bin, reading);
  void reading.then((found) => {
    if ('error' in found && byBin.get(bin) === reading) byBin.delete(bin);
  });
  return reading;
}

/** Codex's own instructions (SINK-10): never written by Sink; null if its list has none. */
export function instructionsOf(list: readonly CodexNativeModel[]): string | null {
  const has = (m: CodexNativeModel) =>
    typeof m.base_instructions === 'string' && m.base_instructions.trim().length > 0;
  const found = list.find((m) => m.slug === 'gpt-5.4' && has(m)) ?? list.find(has);
  return found ? found.base_instructions : null;
}
