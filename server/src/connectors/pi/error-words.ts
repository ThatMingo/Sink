// What a model's server answered, as Pi reports it, in words a person can read. The same live and read back from Pi's
// file, so an error doesn't change after a reload.
import { errorText } from '../../provider-checks.js';
import { providerName } from '../harness-providers.js';
import type { HarnessProvider } from '../types.js';

/** Pi's `401: {"message":"…"}`: the server's status, then its raw answer. */
const RAW_ANSWER = /^(\d{3})\s*:?\s+([\s\S]+)$/;

/**
 * An error from the model's server, saying which provider answered ("Home box: Invalid key"; review B, finding 16). A
 * raw answer is reduced to the server's own words, and a refused key says what to do (the stranger's look, 6).
 */
export function piErrorWords(
  message: string,
  provider: unknown,
  providers: readonly HarnessProvider[] | undefined,
): string {
  const name =
    provider === 'litellm' ? 'LiteLLM' : providers?.find((p) => providerName(p) === provider)?.name;
  const [, status, answer] = RAW_ANSWER.exec(message) ?? [];
  const words = (answer ? errorText(answer, null) : '').trim();
  if (status === '401' && name) {
    const said = words ? `: ${words.replace(/\.$/, '')}` : '';
    return `${name} refused its key${said}. Check the key in Settings → Providers.`;
  }
  const text = words && words !== answer?.trim() ? `${words} (${status})` : message;
  return name && !text.includes(name) ? `${name}: ${text}` : text;
}
