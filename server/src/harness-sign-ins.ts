// The harnesses' own sign-ins (HARNESSES.md "Harness sign-in"; going public, step 9). Each harness keeps its own login
// in its own folder; this file keeps only what Sink needs around it: whether **Use own sign-in** is On, the sign-in that
// waits for the user (its link and code), who the harness last said is signed in, and the last outcome in plain words.
// The harness's own code (connectors/) starts its programs; nothing here starts one.
import path from 'node:path';
import type { HarnessId, HarnessSignInPending, HarnessSignInStatus } from '@sink/shared';
import {
  HarnessNotInstalledError,
  type HarnessSignIn,
  type HarnessSignInAccount,
  type StartedHarnessSignIn,
} from './connectors/types.js';
import { SavedFile, isPlainObject } from './data-files.js';
import { removeKey } from './provider-keys.js';
import { failedForAwayBox } from './workspace/host.js';

interface Waiting {
  started: StartedHarnessSignIn;
  pending: HarnessSignInPending;
  timer: NodeJS.Timeout;
  /** Set once the user cancelled or the code expired, so the harness's own "failed" isn't shown on top. */
  endedBySink?: string;
}

interface SignInFile {
  use?: Record<string, boolean>;
}

function switchedOn(saved: SignInFile): Record<string, boolean> {
  return Object.fromEntries(Object.entries(saved.use ?? {}).filter(([, on]) => on === true));
}

/** The longest a code may wait, whatever the harness says. */
const MAX_WAIT_MS = 30 * 60 * 1000;
/** The longest a pasted code may take to check. */
const CODE_CHECK_MS = 60 * 1000;
/** How long Cancel waits for the sign-in's program to stop before it answers (the place stays taken after). */
const STOP_WAIT_MS = 20 * 1000;

export class HarnessSignIns {
  private readonly file: SavedFile<SignInFile>;
  private use: Record<string, boolean> = {};
  private readonly accounts = new Map<HarnessId, HarnessSignInAccount | null>();
  private readonly waiting = new Map<HarnessId, Waiting>();
  private readonly messages = new Map<HarnessId, { text: string; error: boolean }>();
  /** Harnesses whose Log in is starting its program: a second Log in waits for nothing and is refused. */
  private readonly starting = new Set<HarnessId>();
  /**
   * Each harness's sign-in program, until it has exited (its `done`): no other one starts before, whether it was
   * cancelled, expired, finished or crashed (review B re-checks, 4, 23 and 32).
   */
  private readonly running = new Map<HarnessId, Promise<void>>();
  /**
   * Every code a harness's sign-ins used since Sink started (the harness's own and the pasted ones): taken out of every
   * text about that harness that Sink shows or logs, also after the sign-in ended (review B third re-check, 31).
   */
  private readonly codes = new Map<HarnessId, Set<string>>();
  /**
   * Counts each login change (a Log in that worked, a Log out, another account seen outside Sink): the harness's login
   * number. Every program a harness starts keeps the number it started on (retireProcesses('login', number)), and an
   * account check that began before a change is dropped (GPT's third M3 re-check: one number for everything).
   */
  private readonly loginVersion = new Map<HarnessId, number>();
  /** Per harness: the number of the last question asked, and of the newest one whose answer was taken. */
  private readonly asked = new Map<HarnessId, number>();
  private readonly taken = new Map<HarnessId, number>();
  private closing = false;

  constructor(
    dataDir: string,
    /**
     * Something changed for this harness: its card and its models need refreshing. `loginChanged`: the harness's
     * login itself changed (a Log in or Log out, or another account outside Sink), so its running programs hold the
     * old one.
     */
    private readonly onChange: (id: HarnessId, loginChanged: boolean) => void,
    private readonly onError: (id: HarnessId, message: string) => void = () => {},
    /** For tests: how long Cancel waits for a sign-in's program to exit before it answers. */
    private readonly options: { stopWaitMs?: number } = {},
    onDataProblem?: (message: string) => void,
  ) {
    this.file = new SavedFile<SignInFile>(
      path.join(dataDir, 'harness-sign-in.json'),
      () => ({}),
      isPlainObject,
      onDataProblem,
    );
    // No file yet: every sign-in is Off.
    this.use = switchedOn(this.file.readOrEmpty());
  }

  /** The card's sign-in part. */
  status(id: HarnessId, signIn: HarnessSignIn): HarnessSignInStatus {
    const account = this.accounts.get(id);
    const waiting = this.waiting.get(id);
    const message = this.messages.get(id);
    return {
      use: this.use[id] === true,
      signedIn: account ? account.signedIn : null,
      ...(account?.signedIn && account.account ? this.label(id, account.account) : {}),
      ...(waiting ? { pending: { ...waiting.pending } } : {}),
      ...(message ? { message: message.text, messageIsError: message.error } : {}),
      howTo: signIn.howTo,
    };
  }

  /**
   * Who is signed in, as the card shows it. Only a label of a known plain shape is shown: an email address, optionally
   * followed by " · " and a plan name of one short word, and nothing in it a code a sign-in used. Anything else, from
   * any harness, shows as just "Signed in": an allow-list, not a list of what a secret looks like (review B fourth
   * re-check, 40; fifth, 46).
   */
  private label(id: HarnessId, label: string): { account?: string } {
    return isPlainAccountLabel(label) && this.words(id, label) === label ? { account: label } : {};
  }

  /** The harness's login number now (see {@link loginVersion}). */
  login(id: HarnessId): number {
    return this.loginVersion.get(id) ?? 0;
  }

  /**
   * Who is signed in: null for nobody, undefined until it has been asked. After a Log in the harness couldn't confirm,
   * `{ signedIn: true }` with no account: the card, the Usage Panel and the limits all treat it as an unknown account
   * until the harness names it (GPT's third M3 re-check).
   */
  account(id: HarnessId): HarnessSignInAccount | null | undefined {
    return this.accounts.get(id);
  }

  /** The harnesses whose sign-in is On and signed in: their models are offered. */
  active(): HarnessId[] {
    return [...this.accounts.entries()]
      .filter(([id, a]) => a?.signedIn && this.use[id] === true)
      .map(([id]) => id);
  }

  setUse(id: HarnessId, use: boolean): void {
    // From what is saved now: a file that couldn't be read when Sink started is never saved over as if it were empty.
    const next = switchedOn(this.file.read());
    if (use) next[id] = true;
    else delete next[id];
    this.file.save({ use: next });
    this.use = next;
    this.onChange(id, false);
  }

  /** Asks the harness who is signed in. A failed ask keeps the last answer and is logged. */
  async read(id: HarnessId, signIn: HarnessSignIn, dataDir: string): Promise<void> {
    await this.ask(id, signIn, dataDir);
  }

  /**
   * {@link read}, telling whether the harness answered (and its answer is still current). An answer that differs from
   * the last one is a change of login (someone signed in or out outside Sink): said, unless `quiet` (a Log in or Log
   * out that says it itself, once).
   */
  private async ask(
    id: HarnessId,
    signIn: HarnessSignIn,
    dataDir: string,
    quiet = false,
  ): Promise<boolean> {
    const version = this.loginVersion.get(id) ?? 0;
    const question = (this.asked.get(id) ?? 0) + 1;
    this.asked.set(id, question);
    try {
      const account = await signIn.read({ dataDir });
      // A Log out or a sign-in finished while it asked: this answer is older than what Sink knows (review B, 7). So is
      // an answer to an older question that arrives after a newer one's (review B third re-check, finding 39).
      if ((this.loginVersion.get(id) ?? 0) !== version) return false;
      if ((this.taken.get(id) ?? 0) > question) return false;
      this.taken.set(id, question);
      const before = JSON.stringify(this.accounts.get(id) ?? null);
      this.accounts.set(id, account);
      if (JSON.stringify(account) !== before && !quiet) {
        // Another account outside Sink is a login change like a Log in.
        this.loginChanged(id);
        this.onChange(id, true);
      }
      return true;
    } catch (err) {
      if (!this.accounts.has(id)) this.accounts.set(id, null);
      if (err instanceof HarnessNotInstalledError || failedForAwayBox(err)) return false;
      this.onError(id, `Couldn't ask whether it is signed in: ${this.words(id, errorText(err))}`);
      return false;
    }
  }

  /** **Log in**: starts the harness's own sign-in; its link and code show on the card until it ends. */
  async start(id: HarnessId, signIn: HarnessSignIn, dataDir: string): Promise<void> {
    if (this.waiting.has(id) || this.starting.has(id))
      throw new SignInError('A sign-in is already waiting. Cancel it first.');
    if (this.running.has(id))
      throw new SignInError('The last sign-in is still stopping. Try again in a moment.');
    // Taken before the program starts, so two Log in at the same moment start one sign-in (review B, finding 4).
    this.starting.add(id);
    this.messages.delete(id);
    let started: StartedHarnessSignIn;
    try {
      started = await signIn.start({ dataDir });
    } finally {
      this.starting.delete(id);
    }
    if (started.userCode) this.remember(id, started.userCode);
    // Its place is taken until its program has exited, however the sign-in ends.
    const exited = started.done.then(
      () => undefined,
      () => undefined,
    );
    this.running.set(id, exited);
    void exited.then(() => {
      if (this.running.get(id) === exited) this.running.delete(id);
    });
    if (this.closing) {
      await started.cancel();
      return;
    }
    const waitMs = Math.min(Math.max(started.expiresInMs, 1000), MAX_WAIT_MS);
    const waiting: Waiting = {
      started,
      pending: {
        url: started.url,
        ...(started.userCode ? { userCode: started.userCode } : {}),
        needsCode: started.needsCode,
        expiresAt: Date.now() + waitMs,
      },
      timer: setTimeout(() => {
        void this.end(id, 'The code expired before the sign-in finished. Log in again.', waiting);
      }, waitMs),
    };
    this.waiting.set(id, waiting);
    this.onChange(id, false);
    void started.done.then(
      (result) => this.finished(id, waiting, signIn, dataDir, result),
      (err: unknown) =>
        this.finished(id, waiting, signIn, dataDir, { ok: false, error: errorText(err) }),
    );
  }

  /** The code the user copied from the harness's page (Claude Code). */
  sendCode(id: HarnessId, code: string): void {
    const waiting = this.waiting.get(id);
    if (!waiting) throw new SignInError('No sign-in is waiting. Log in again.');
    if (!waiting.started.needsCode || !waiting.started.sendCode)
      throw new SignInError('This sign-in needs no code here: finish it on the page.');
    const trimmed = code.trim();
    if (!trimmed || trimmed.length > 4096 || /\s/.test(trimmed))
      throw new SignInError('Paste the whole code, as the page shows it.');
    if (waiting.pending.checking) throw new SignInError('The code is being checked.');
    waiting.pending.checking = true;
    this.remember(id, trimmed);
    waiting.started.sendCode(trimmed);
    // A code that is never answered doesn't leave the card waiting.
    clearTimeout(waiting.timer);
    waiting.timer = setTimeout(() => {
      void this.end(id, 'The code was not checked in time. Log in again.', waiting);
    }, CODE_CHECK_MS);
    this.onChange(id, false);
  }

  /** **Cancel**. */
  async cancel(id: HarnessId): Promise<void> {
    const waiting = this.waiting.get(id);
    if (waiting) await this.end(id, 'Sign-in cancelled.', waiting, false);
  }

  /** **Log out**: the harness's own log out; its models leave the picker. */
  async logOut(id: HarnessId, signIn: HarnessSignIn, dataDir: string): Promise<void> {
    await this.cancel(id);
    await signIn.logOut({ dataDir });
    this.loginChanged(id);
    // Unknown until the harness answers: its models leave the picker meanwhile, and "Logged out." is said only once
    // the harness says signed out (review B re-check, 20; second re-check, 24).
    this.accounts.set(id, null);
    this.onChange(id, true);
    const answered = await this.ask(id, signIn, dataDir, true);
    const account = this.accounts.get(id);
    this.messages.set(
      id,
      !answered || !account
        ? {
            text: "Sink could not confirm the Log out: the harness didn't say who is signed in. Log out again.",
            error: true,
          }
        : account.signedIn
          ? { text: 'Log out did not finish: the harness still says it is signed in.', error: true }
          : { text: 'Logged out.', error: false },
    );
    this.onChange(id, true);
  }

  /** Stops every waiting sign-in (Sink is closing). */
  async closeAll(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.waiting].map(([id, w]) => this.end(id, '', w, false, true)));
  }

  /** Ends this sign-in, and only this one: a timer of an earlier one never ends a later one (review B, finding 4). */
  private async end(
    id: HarnessId,
    message: string,
    waiting: Waiting,
    error = true,
    quiet = false,
  ): Promise<void> {
    if (this.waiting.get(id) !== waiting) return;
    waiting.endedBySink = message;
    clearTimeout(waiting.timer);
    this.waiting.delete(id);
    if (!quiet) this.messages.set(id, { text: message, error });
    // The wait starts with Cancel itself: a harness that waits for its program inside cancel() doesn't hold Cancel
    // longer than this (review B fourth re-check, 41). The program's place stays taken until it has exited (32).
    const exited = this.running.get(id) ?? Promise.resolve();
    const cancelled = waiting.started.cancel().catch((err: unknown) => {
      this.onError(id, `Couldn't stop the sign-in: ${this.words(id, errorText(err))}`);
    });
    const stopped = await Promise.race([
      Promise.all([cancelled, exited]).then(() => true),
      new Promise<false>((r) =>
        setTimeout(() => r(false), this.options.stopWaitMs ?? STOP_WAIT_MS).unref(),
      ),
    ]);
    if (!stopped && !quiet) {
      const stuck = {
        text: "The sign-in's program has not stopped yet. Log in works again once it has.",
        error: true,
      };
      this.messages.set(id, stuck);
      // Once it has exited, that warning goes (unless something newer replaced it).
      void exited.then(() => {
        if (this.messages.get(id) !== stuck) return;
        this.messages.set(id, { text: message, error });
        this.onChange(id, false);
      });
    }
    if (!quiet) this.onChange(id, false);
  }

  /**
   * A harness's words about its sign-in, as Sink shows or logs them: without any code its sign-ins used, and without
   * anything that looks like a login token (review B, 5, and its re-checks). Every such text goes through here.
   */
  words(id: HarnessId, text: string): string {
    return signInWords(text, ...(this.codes.get(id) ?? []));
  }

  private remember(id: HarnessId, code: string): void {
    const codes = this.codes.get(id) ?? new Set<string>();
    codes.add(code);
    this.codes.set(id, codes);
  }

  private loginChanged(id: HarnessId): void {
    this.loginVersion.set(id, (this.loginVersion.get(id) ?? 0) + 1);
  }

  private async finished(
    id: HarnessId,
    waiting: Waiting,
    signIn: HarnessSignIn,
    dataDir: string,
    result: { ok: boolean; error?: string },
  ): Promise<void> {
    // Cancelled or expired: that message stays.
    if (waiting.endedBySink !== undefined || this.waiting.get(id) !== waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(id);
    if (!result.ok) {
      this.messages.set(id, {
        text: this.words(id, result.error ?? '') || 'The sign-in did not finish.',
        error: true,
      });
      this.onChange(id, false);
      return;
    }
    // A Log in that worked is a new login, whatever the harness answers about it: two accounts can look the same (the
    // same plan, no address). All of it changes in one step, before any wait (GPT's fourth M3 re-check, high 4): the
    // login number, the account (unknown until the harness names it, so the last one's address is never shown for the
    // new login), its programs retired, the Usage Panel on a new, empty account. Only then is the harness asked who it
    // is. Nothing waits for that answer: other providers and local models never do.
    this.loginChanged(id);
    this.accounts.set(id, { signedIn: true });
    const checking = { text: 'Signed in. Checking which account…', error: false };
    this.messages.set(id, checking);
    // Logging in is asking to use it: **Use own sign-in** turns On (the user can turn it Off again).
    if (this.use[id] !== true) this.setUse(id, true);
    this.onChange(id, true);
    await this.ask(id, signIn, dataDir, true);
    // Whoever answered (this check, or another one that saw the change itself), the check is over; a newer message
    // (another Log in, a Log out) stays.
    if (this.messages.get(id) === checking)
      this.messages.set(id, { text: 'Signed in.', error: false });
    this.onChange(id, false);
  }
}

/**
 * A harness's own words about its sign-in, as they may be shown (review B, finding 5): the harness's wording stays (the
 * real error), the pasted code and anything that looks like a login token are removed.
 */
export function signInWords(text: string, ...codes: Array<string | undefined>): string {
  return codes
    .reduce<string>((out, code) => (code ? removeKey(out, code) : out), text)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=%-]{8,}/gi, '$1[removed]')
    .replace(/[A-Za-z0-9._~+=%#-]{32,}/g, '[removed]')
    .trim()
    .slice(0, 500);
}

/** An email address, optionally followed by " · " and a plan name of one short word (re-check 5, 46). */
export function isPlainAccountLabel(label: string): boolean {
  const [email, plan, ...more] = label.split(' · ');
  if (more.length || email.length > 254) return false;
  if (
    !/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}$/.test(
      email,
    )
  )
    return false;
  return plan === undefined || /^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(plan);
}

/** A refusal the user should read as it is (a 400, not a server error). */
export class SignInError extends Error {}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
