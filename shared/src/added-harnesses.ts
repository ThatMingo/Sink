// Harnesses added in Settings → Harnesses with an ACP start command: their saved record.
import type { AcpHarnessId } from './types.js';

/** A harness the owner added in Settings -> Harnesses with an ACP start command. */
export interface AddedHarness {
  id: AcpHarnessId;
  name: string;
  /** Split like a shell would (quotes, backslashes), but never run through a shell. */
  command: string;
  /**
   * The provider from Settings → Providers whose address and key the harness gets (going public, step 7d; an added
   * harness uses one provider at a time). null: none, the harness uses its own settings. Not set: LiteLLM's, as
   * before providers.
   */
  provider?: string | null;
  /** Deleted in Settings: kept only so its old sessions still show its name. */
  removed?: boolean;
}

export function isAcpHarnessId(id: string): id is AcpHarnessId {
  return id.startsWith('acp:');
}

/** The added harnesses in a settings file; entries that aren't whole are left out. */
export function readAddedHarnesses(raw: unknown): AddedHarness[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AddedHarness[] = [];
  for (const entry of raw as Partial<AddedHarness>[]) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, name, command } = entry;
    if (typeof id !== 'string' || !isAcpHarnessId(id) || seen.has(id)) continue;
    if (typeof name !== 'string' || !name || typeof command !== 'string') continue;
    seen.add(id);
    const provider =
      typeof entry.provider === 'string' || entry.provider === null ? entry.provider : undefined;
    out.push({
      id,
      name,
      command,
      ...(provider !== undefined ? { provider } : {}),
      ...(entry.removed === true ? { removed: true } : {}),
    });
  }
  return out;
}
