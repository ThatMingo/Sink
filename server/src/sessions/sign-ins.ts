// The harnesses' own sign-ins for the session manager (HARNESSES.md "Harness sign-in"; going public, step 9): Log in,
// the pasted code, Cancel, Log out and **Use own sign-in**, and what each changes on the card and in the model picker.
import type { HarnessId } from '@sink/shared';
import type { HarnessSignIn } from '../connectors/types.js';
import { SignInError } from '../harness-sign-ins.js';
import type { SessionManager } from '../session-manager.js';
import { limitsAccountOf } from '../usage.js';
import { StoreError } from '../store.js';
import { refreshHarness } from './harnesses.js';
import { refreshLimitHolds } from './limits.js';

export type SignInAction =
  | { kind: 'start' }
  | { kind: 'code'; code: string }
  | { kind: 'cancel' }
  | { kind: 'log-out' }
  | { kind: 'use'; use: boolean };

function signInOf(sm: SessionManager, id: HarnessId): HarnessSignIn {
  const signIn = sm.connector(id).signIn;
  if (!signIn) throw new StoreError(`${sm.harnessName(id)} has no sign-in of its own.`, 400);
  return signIn;
}

export async function runSignInAction(
  sm: SessionManager,
  id: HarnessId,
  action: SignInAction,
): Promise<void> {
  const signIn = signInOf(sm, id);
  const dataDir = sm.config.dataDir;
  try {
    switch (action.kind) {
      case 'start':
        return await sm.signIns.start(id, signIn, dataDir);
      case 'code':
        return sm.signIns.sendCode(id, action.code);
      case 'cancel':
        return await sm.signIns.cancel(id);
      case 'log-out':
        return await sm.signIns.logOut(id, signIn, dataDir);
      case 'use':
        return sm.signIns.setUse(id, action.use);
    }
  } catch (err) {
    if (err instanceof SignInError) throw new StoreError(err.message, 400);
    // The harness's own words, without any key Sink knows or anything that looks like a login token.
    throw new StoreError(
      sm.signIns.words(id, sm.store.redact(err instanceof Error ? err.message : String(err))),
      502,
    );
  }
}

/**
 * A sign-in changed: the harness's programs that run now keep the old login, so none is used for another turn, and
 * its card and model list are asked again. That is a new run of its checks, so a check that started before the change
 * changes nothing when it answers (review B third re-check, finding 39).
 */
export function signInChanged(sm: SessionManager, id: HarnessId, loginChanged: boolean): void {
  if (loginChanged) {
    // Every login change, a Log in to an account that looks the same included: the programs that run now keep the old
    // login, and speak for it only. Their login number is the sign-in's own (GPT's third M3 re-check).
    sm.connectors[id]?.retireProcesses?.('login', sm.signIns.login(id));
    // The Usage Panel keeps the plan limits of the account signed in now (finding 16 of the Stop and M3 review). A
    // Log in whose account the harness didn't name is a new, unknown account (`{ signedIn: true }`).
    const account = sm.signIns.account(id);
    if (account !== undefined) sm.reportedLimits.setAccount(id, limitsAccountOf(account));
    // Another account: the last one's subscription limits no longer cover its chats (GPT's third M3 re-check).
    refreshLimitHolds(sm, { harnessId: id });
  } else {
    // The harness named the account a Log in signed in to (asked after the change itself, GPT's fourth M3 re-check):
    // the Usage Panel keeps that account's limits from now on. Only a named account; one it didn't name stays unknown.
    const account = sm.signIns.account(id);
    if (account?.signedIn && account.identity) {
      const before = sm.reportedLimits.generation(id);
      sm.reportedLimits.setAccount(id, limitsAccountOf(account));
      if (sm.reportedLimits.generation(id) !== before) refreshLimitHolds(sm, { harnessId: id });
    }
  }
  void refreshHarness(sm, id, { checkUpdates: false, readSignIn: false });
}
