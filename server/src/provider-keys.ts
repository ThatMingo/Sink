import crypto from 'node:crypto';

/**
 * The rules for a provider's key that every part of Sink follows (PROVIDERS.md "Keys"), in one place, so the
 * Providers check, live Server Stats and anything later can't each have their own:
 *
 * - The key goes only to the provider's own scheme, computer and port (`keyMayGoTo`). The one exception is the user's
 *   own choice for Server Stats' numbers, on the same computer (`numbersKeyMayGoTo`).
 * - A redirect is never followed while a key is attached (every caller asks with `redirect: 'manual'`).
 * - Text that came back from a provider is shown only with the key removed (`hideKey`), and a value that contains
 *   the key is dropped (`containsKey`).
 */

/**
 * Which account a key is, without the key: a SHA-256 hash of it ('' for no key). Whatever Sink keeps from a provider's
 * answer (a model list, a context size) is kept with this, and used again only with the same key (review B re-checks,
 * 25, 36 and 37). It is kept only in Sink's own data folder, beside the keys themselves.
 */
export function accountOf(key: string | null | undefined): string {
  return key ? crypto.createHash('sha256').update(key).digest('hex') : '';
}

/** The longest error text kept from one answer. */
export const MAX_DETAIL = 500;

/**
 * A key shorter than this can't be cut out of text cleanly (a key "4011" inside "x4011y" or every "401"): text that
 * holds one anywhere is withheld whole (review A re-check, findings 4 and 5). Longer keys are cut out.
 */
const SHORT_KEY = 12;

/** What shows instead of provider text that held a short key. */
export const WITHHELD = '(Hidden: the text held the key.)';

export function originOf(address: string): string | null {
  try {
    const u = new URL(address.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** True when an address is on the provider's own scheme, computer and port, so its key may go there. */
export function keyMayGoTo(url: string, providerAddress: string): boolean {
  const at = originOf(url);
  return at !== null && at === originOf(providerAddress);
}

/**
 * True when a Numbers key (LOCAL-MODELS.md) may go to an address: another port of the provider's own computer, reached
 * the same way (http or https), so a key never leaves an encrypted connection. Only after the user chose such a key.
 */
export function numbersKeyMayGoTo(url: string, providerAddress: string): boolean {
  const at = originOf(url);
  const own = originOf(providerAddress);
  if (at === null || own === null) return false;
  const [a, b] = [new URL(at), new URL(own)];
  return a.protocol === b.protocol && a.hostname === b.hostname;
}

/**
 * The forms a key can take inside text a server sends back: as typed, as it looks inside a web address, and as it looks
 * inside a JSON string (review M3, finding 2: `/` may be written `\/`, and `"`, `\` and control characters escaped).
 */
function keyForms(key: string): string[] {
  const forms = new Set<string>([key]);
  const encoded = encodeURIComponent(key);
  forms.add(encoded);
  forms.add(encoded.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  forms.add(encodeURI(key));
  forms.add(encodeURIComponent(encoded));
  const inJson = JSON.stringify(key).slice(1, -1);
  forms.add(inJson);
  forms.add(inJson.replace(/\//g, '\\/'));
  return [...forms].filter(Boolean);
}

/**
 * A model gateway pass as Sink makes them (`ModelGateway.issue`: `sink-pass-` and 43 random characters). Passes are
 * found by their shape, so any text can be cleaned of every pass, also one Sink no longer knows (review M3, finding 13).
 */
const PASS_PATTERN = /sink-pass-[A-Za-z0-9_-]{20,}/g;

/** Text without any gateway pass in it (logs, errors, Diagnostics): the one rule for passes, as `removeKey` for keys. */
export function hidePasses(text: string): string {
  return text.replace(PASS_PATTERN, '[pass removed]');
}

/** What replaces a key in an answer that streams. */
const REMOVED = '[key removed]';

/**
 * Removes a provider's key, in each of its forms, from an answer as it streams through (the model gateway, review M3,
 * finding 2): a provider that writes the key back into a reply never hands it to the harness. Works on the bytes as
 * they come; only a tail that could be the start of the key is held back until the next piece (or the end), so a
 * reply isn't slowed down. A key too short to cut out cleanly (`SHORT_KEY`) is left: cutting it would change ordinary
 * text, and such a key is not a secret worth a changed reply (an own server's "none").
 */
export function keyScrubber(key: string | null): {
  push(chunk: Uint8Array): Buffer;
  end(): Buffer;
} {
  if (!key || key.length < SHORT_KEY) {
    return { push: (chunk) => Buffer.from(chunk), end: () => Buffer.alloc(0) };
  }
  // Byte for byte as text (latin1), so a key is found whatever the bytes around it are.
  const forms = keyForms(key).map((f) => Buffer.from(f, 'utf8').toString('latin1'));
  const pattern = new RegExp(forms.map(escape).join('|'), 'g');
  const longest = Math.max(...forms.map((f) => f.length));
  let carry = '';
  const heldBack = (text: string): number => {
    for (let k = Math.min(longest - 1, text.length); k > 0; k--) {
      const tail = text.slice(text.length - k);
      if (forms.some((f) => f.startsWith(tail))) return k;
    }
    return 0;
  };
  return {
    push(chunk) {
      const text = (carry + Buffer.from(chunk).toString('latin1')).replace(pattern, REMOVED);
      const keep = heldBack(text);
      carry = text.slice(text.length - keep);
      return Buffer.from(text.slice(0, text.length - keep), 'latin1');
    },
    end() {
      const rest = carry.replace(pattern, REMOVED);
      carry = '';
      return Buffer.from(rest, 'latin1');
    },
  };
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds the key in any of its forms, anywhere in the text. */
function keyPattern(key: string): RegExp {
  return new RegExp(keyForms(key).map(escape).join('|'), 'g');
}

/**
 * The text with every percent escape undone, once and twice, whatever case and whichever characters were escaped
 * (a web address may escape "~" as %7E, or write %2f for "/"). Keys are plain printable characters, so undoing
 * escapes byte by byte is enough, and text with a stray "%" still decodes (review A re-check 2, finding 4).
 */
function unescaped(text: string): string[] {
  const once = text.replace(/%([0-9a-f]{2})/gi, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
  if (once === text) return [];
  const twice = once.replace(/%([0-9a-f]{2})/gi, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
  return twice === once ? [once] : [once, twice];
}

/** True when the text holds the key as written in the text itself (in one of its usual forms). */
function holdsAsWritten(text: string, key: string): boolean {
  return keyPattern(key).test(text);
}

/** True when the text holds the key in any form, anywhere (also inside a longer word, or escaped in any way). */
export function containsKey(text: string, key: string | null): boolean {
  if (!key) return false;
  return holdsAsWritten(text, key) || unescaped(text).some((t) => t.includes(key));
}

/**
 * The text with the key, in any of its usual forms, replaced; nothing else changed. Text holding a short key, or the
 * key only in an unusual escaped form that can't be cut out cleanly, is withheld whole.
 */
export function removeKey(text: string, key: string | null): string {
  if (!key || !containsKey(text, key)) return text;
  if (key.length < SHORT_KEY) return WITHHELD;
  const cut = text.replace(keyPattern(key), '[key removed]');
  return containsKey(cut, key) ? WITHHELD : cut;
}

/**
 * Text from a provider as it may be shown: the key removed (as typed or as it looks in a web address), anything sent
 * as a bearer token removed, the provider's own wording and line breaks kept (other control characters become
 * spaces), and long text shortened with a mark that says so.
 */
export function hideKey(text: string, key: string | null): string {
  let out = removeKey(text, key);
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=%-]{8,}/gi, '$1[key removed]');
  out = out
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- removing control characters (not line breaks or tabs) is the point
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .trim();
  return out.length > MAX_DETAIL ? `${out.slice(0, MAX_DETAIL)}… (shortened)` : out;
}

/**
 * A copy of a value from a provider (numbers, model lists) without any text that holds the key: such strings are
 * dropped from lists and objects, so the browser never gets the key without "Show key".
 */
export function withoutKey<T>(value: T, key: string | null): T {
  if (!key) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return containsKey(v, key) ? undefined : v;
    if (Array.isArray(v)) return v.map(walk).filter((x) => x !== undefined);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        if (containsKey(k, key)) continue;
        const kept = walk(x);
        if (kept !== undefined) out[k] = kept;
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}
