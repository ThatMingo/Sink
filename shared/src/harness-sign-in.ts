// A harness's own sign-in (HARNESSES.md "Harness sign-in"; going public, step 9): Claude Code and Codex can each use
// their own login, such as a Claude or ChatGPT subscription. The harness keeps the login in its own folder; Sink only
// starts the harness's own way of signing in, shows its link and code, and asks whether it is signed in.

/**
 * The provider name of a harness sign-in's models: a model is `sink-signin/<model>`. Settings → Providers ids are
 * random UUIDs, so no provider is ever `sink-signin`. A sign-in counts as one provider (PROVIDERS.md).
 */
export const SIGN_IN_PROVIDER = 'sink-signin';

/** A sign-in model's picker name. */
export function signInModelId(model: string): string {
  return `${SIGN_IN_PROVIDER}/${model}`;
}

/** The model's own name when a picker name is a sign-in model, otherwise null. */
export function signInModelName(modelId: string | null | undefined): string | null {
  const id = (modelId ?? '').trim();
  return id.startsWith(`${SIGN_IN_PROVIDER}/`) ? id.slice(SIGN_IN_PROVIDER.length + 1) : null;
}

/** A sign-in that waits for the user: the link to open, and the code to type there or the code to paste back. */
export interface HarnessSignInPending {
  /** The address to open on any device. */
  url: string;
  /** A code the user types on that page (a device code), when the harness gives one. */
  userCode?: string;
  /** Whether the user pastes a code from that page back into Sink. */
  needsCode: boolean;
  /** When the code stops working (ms since 1970). */
  expiresAt: number;
  /** A pasted code is being checked. */
  checking?: boolean;
}

/** The sign-in part of a harness's card in Settings → Harnesses. */
export interface HarnessSignInStatus {
  /** **Use own sign-in**: its models show in the model picker. */
  use: boolean;
  /** Whether the harness says it is signed in; null while Sink hasn't asked yet or couldn't ask. */
  signedIn: boolean | null;
  /** Who is signed in, as the harness says it ("you@example.com · plus"). Never a token. */
  account?: string;
  pending?: HarnessSignInPending;
  /** What the last Log in, Cancel or Log out did, in plain words ("Sign-in cancelled."). */
  message?: string;
  /** Whether that message is an error. */
  messageIsError?: boolean;
  /** How the harness's own sign-in works, for the card's help line. */
  howTo: string;
}
