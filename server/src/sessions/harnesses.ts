// Harnesses for the session manager: which are there, their status, install, update, remove, idle processes, and which session each screen is watching.
import {
  type AddedHarness,
  type HarnessId,
  type HarnessStatus,
  harnessTraits,
  type HarnessUpdateResponse,
  isAcpHarnessId,
  type RunningHarnessProcess,
  type Session,
} from '@sink/shared';
import type { HarnessConnector } from '../connectors/types.js';
import { listenToPrograms } from './program-news.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { failedForAwayBox, agentsBoxAway } from '../workspace/host.js';
import { defaultHarnessStatus } from './helpers.js';
import { lockSession, openHarnessChats, unlockSession } from './locks.js';

export function connector(sm: SessionManager, id: HarnessId): HarnessConnector {
  const connector = sm.connectors[id];
  if (!connector) {
    throw new StoreError(
      `${sm.harnessName(id)} was deleted in Settings, so this session can only be read.`,
      409,
    );
  }
  return connector;
}

export function setSessionsReadOnly(
  sm: SessionManager,
  id: HarnessId,
  reason: string | null,
): void {
  for (const session of sm.store.listSessions()) {
    if (session.harnessId !== id) continue;
    if (reason === null) unlockSession(session);
    else lockSession(session, reason);
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(session) });
  }
}

export async function addHarness(
  sm: SessionManager,
  name: string,
  command: string,
): Promise<AddedHarness> {
  const harness = sm.store.addHarness(name, command);
  sm.connectors[harness.id] = sm.createAcpConnector(harness);
  listenToPrograms(sm, harness.id);
  sm.harnessStatuses.delete(harness.id);
  sm.setSessionsReadOnly(harness.id, null);
  sm.broadcast({ type: 'settings_updated', settings: sm.store.getSettings() });
  await sm.refreshHarnessStatuses(false);
  return harness;
}

/**
 * Chooses an added harness's provider. Its programs close, so each chat starts it again with the new address and key
 * at its next message and continues there (PROVIDERS.md "One").
 */
export async function setHarnessProvider(
  sm: SessionManager,
  id: HarnessId,
  provider: string | null,
): Promise<AddedHarness> {
  const connector = sm.connectors[id];
  if (!isAcpHarnessId(id) || !connector) throw new StoreError(`Unknown harness: ${id}`, 404);
  const working =
    Array.from(sm.activeTurns.values()).some((t) => t.harnessId === id) ||
    connector.listRunningProcesses().some((p) => p.working);
  if (working) {
    throw new StoreError(
      `Cannot change the provider of ${connector.displayName} while a session is actively working`,
      409,
    );
  }
  const harness = sm.store.setHarnessProvider(id, provider);
  await connector.closeAllProcesses();
  sm.connectors[id] = sm.createAcpConnector(harness);
  listenToPrograms(sm, id);
  sm.harnessStatuses.delete(id);
  sm.broadcast({ type: 'settings_updated', settings: sm.store.getSettings() });
  await sm.refreshHarnessStatuses(false);
  return harness;
}

export async function removeHarness(sm: SessionManager, id: HarnessId): Promise<void> {
  const connector = sm.connectors[id];
  if (!isAcpHarnessId(id) || !connector) throw new StoreError(`Unknown harness: ${id}`, 404);
  const working =
    Array.from(sm.activeTurns.values()).some((t) => t.harnessId === id) ||
    connector.listRunningProcesses().some((p) => p.working);
  if (working) {
    throw new StoreError(
      `Cannot delete ${connector.displayName} while a session is actively working`,
      409,
    );
  }
  delete sm.connectors[id];
  sm.harnessStatuses.delete(id);
  sm.store.removeHarness(id);
  await connector.closeAllProcesses();
  sm.setSessionsReadOnly(id, `${connector.displayName} was deleted in Settings`);
  sm.broadcast({ type: 'settings_updated', settings: sm.store.getSettings() });
  sm.broadcast({ type: 'harness_status_updated', harnesses: sm.getHarnessStatuses() });
}

export function markPhoneSessionRead(
  sm: SessionManager,
  sessionId: string,
  lastReadTurnId: string,
): void {
  const session = sm.store.getSession(sessionId);
  if (!session || (session.lastReadTurnId === lastReadTurnId && !session.signs.newMessages)) return;

  // A delayed acknowledgement must never clear the sign for a newer reply.
  const lastTurn = sm.store.getSessionTurns(sessionId).at(-1);
  if (lastTurn?.id !== lastReadTurnId || !lastTurn.completedAt) return;

  session.lastReadTurnId = lastReadTurnId;
  session.signs.newMessages = false;
  sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(session) });
}

export function markSessionRead(
  sm: SessionManager,
  sessionId: string,
  lastReadTurnId?: string | null,
): Session | null {
  const session = sm.store.getSession(sessionId);
  if (!session) return null;

  let changed = false;
  if (session.signs.newMessages) {
    session.signs.newMessages = false;
    changed = true;
  }
  if (session.signs.failed && !session.activeTurnId) {
    session.signs.failed = false;
    changed = true;
  }
  if (lastReadTurnId !== undefined && session.lastReadTurnId !== lastReadTurnId) {
    session.lastReadTurnId = lastReadTurnId;
    changed = true;
  }

  if (changed) {
    const updated = sm.store.upsertSession(session);
    sm.broadcast({ type: 'session_updated', session: updated });
    return updated;
  }
  return session;
}

export function stopIdleReaper(sm: SessionManager): void {
  if (sm.idleReaperTimer) {
    clearInterval(sm.idleReaperTimer);
    sm.idleReaperTimer = null;
  }
  for (const timer of sm.rateLimitTimers.values()) {
    clearTimeout(timer);
  }
  sm.rateLimitTimers.clear();
}

export async function runIdleReaperCycle(sm: SessionManager): Promise<void> {
  const idleMinutes = sm.store.getSettings().harnesses.idleMinutes;
  if (!idleMinutes || idleMinutes <= 0) {
    return; // 0 means Never
  }

  let closedAny = false;
  await Promise.allSettled(
    sm.harnessIds().map(async (id) => {
      try {
        const closed = await sm.connector(id).reapIdle(idleMinutes);
        if (closed.length > 0) {
          closedAny = true;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sm.store.recordError(`reaper:${id}`, msg);
      }
    }),
  );

  if (closedAny) {
    sm.broadcast({
      type: 'harness_status_updated',
      harnesses: sm.getHarnessStatuses(),
    });
  }
}

export function enrichRunningProcesses(
  sm: SessionManager,
  processes: RunningHarnessProcess[],
): RunningHarnessProcess[] {
  const projects = sm.store.listProjects();
  return processes.map((proc) => {
    const matched = projects.find((p) => p.path === proc.projectPath);
    return {
      ...proc,
      projectId: proc.projectId ?? matched?.id,
      projectName: proc.projectName ?? matched?.name,
    };
  });
}

export function getHarnessStatuses(sm: SessionManager): HarnessStatus[] {
  // Each harness says itself whether it has something to run on (a working provider or its own sign-in); LiteLLM is one
  // of the providers like any other (going public, step 10).
  return sm.harnessIds().map((id) => {
    const base = sm.harnessStatuses.get(id) ?? defaultHarnessStatus(sm.connector(id));
    const runningProcesses = sm.enrichRunningProcesses(sm.connector(id).listRunningProcesses());
    const signIn = sm.connectors[id]?.signIn;
    const rulesFile = sm.connectors[id]?.rulesFile;
    return {
      ...base,
      warnings: [...base.warnings],
      runningProcesses,
      ...(signIn ? { signIn: sm.signIns.status(id, signIn) } : {}),
      ...(rulesFile ? { rulesFile: { label: rulesFile.label } } : {}),
    };
  });
}

/** Per Sink and harness, the number of the latest check started: of its card, and of its model list and other lists. */
const runsBySink = new WeakMap<
  SessionManager,
  {
    health: Map<HarnessId, number>;
    lists: Map<HarnessId, number>;
    newest: Map<HarnessId, Promise<void>>;
    updates: Set<HarnessId>;
    waiting: Set<HarnessId>;
  }
>();
function checkRuns(sm: SessionManager): {
  health: Map<HarnessId, number>;
  lists: Map<HarnessId, number>;
  newest: Map<HarnessId, Promise<void>>;
  /** Harnesses whose update check was asked for and hasn't been answered yet (review B fourth re-check, 45). */
  updates: Set<HarnessId>;
  /** Harnesses that couldn't be asked because the agents' box is away: asked again once it answers. */
  waiting: Set<HarnessId>;
} {
  let runs = runsBySink.get(sm);
  if (!runs)
    runsBySink.set(
      sm,
      (runs = {
        health: new Map(),
        lists: new Map(),
        newest: new Map(),
        updates: new Set(),
        waiting: new Set(),
      }),
    );
  return runs;
}

/** Starts a check: the function tells whether it is still the latest one of that kind for that harness. */
function startRun(runs: Map<HarnessId, number>, id: HarnessId): () => boolean {
  const run = (runs.get(id) ?? 0) + 1;
  runs.set(id, run);
  return () => runs.get(id) === run;
}

/**
 * The run of a harness's model list that is current now. A list built from what Sink knew under an older run (a
 * turn's own list, say, started before Use own sign-in was turned off) no longer says which models there are (review B
 * third re-check, finding 39).
 */
export function currentListsRun(sm: SessionManager, id: HarnessId): number {
  return checkRuns(sm).lists.get(id) ?? 0;
}

export async function refreshHarnessStatuses(
  sm: SessionManager,
  checkUpdates = false,
): Promise<HarnessStatus[]> {
  await Promise.allSettled(
    sm.harnessIds().map((id) => refreshHarness(sm, id, { checkUpdates, readSignIn: true })),
  );
  const statuses = sm.getHarnessStatuses();
  sm.broadcast({ type: 'harness_status_updated', harnesses: statuses });
  return statuses;
}

/**
 * Checks one harness again: who is signed in (when asked to), its card, then its lists. One run covers all of it,
 * from the first question to the last save: a newer run (a sign-in change, a provider change, another refresh) makes
 * every later answer of this one change nothing, so an older check never brings back what a newer one hid (review B
 * third re-check, finding 39). It ends once the newest run of that harness has ended, so the card it returns is the
 * newest one.
 */
export async function refreshHarness(
  sm: SessionManager,
  id: HarnessId,
  opts: { checkUpdates: boolean; readSignIn: boolean },
): Promise<void> {
  const { newest, updates } = checkRuns(sm);
  // An update check asked for stays asked for until a run that did it is the one whose card is kept: a newer run (an
  // account answer, a provider change) does it instead of dropping it (review B fourth re-check, 45).
  if (opts.checkUpdates) updates.add(id);
  const run = runOnce(sm, id, { ...opts, checkUpdates: updates.has(id) });
  newest.set(id, run);
  await run;
  // A newer run started while this one ran: wait for it (and for any started while waiting).
  let waited = run;
  for (let next = newest.get(id); next && next !== waited; next = newest.get(id)) {
    waited = next;
    await waited;
  }
}

async function runOnce(
  sm: SessionManager,
  id: HarnessId,
  { checkUpdates, readSignIn }: { checkUpdates: boolean; readSignIn: boolean },
): Promise<void> {
  const connector = sm.connectors[id];
  if (!connector) return;
  const runs = checkRuns(sm);
  // Both are taken before anything is asked: the run starts at the first question, not at the last.
  const latestCard = startRun(runs.health, id);
  const latestLists = startRun(runs.lists, id);
  const latest = () => latestCard() && latestLists();
  runs.waiting.delete(id);
  if (agentsBoxAway()) return waitForBox(sm, id);
  // Who is signed in decides which sign-in models its lists offer: each harness waits for its own sign-in only,
  // never for another harness's (review B second re-check, finding 29).
  if (readSignIn && connector.signIn) {
    await sm.signIns.read(id, connector.signIn, sm.config.dataDir);
    if (!latest()) return;
  }
  const runtimeConfig = sm.litellm.getRuntimeConfig();
  try {
    const { checkAgainMs, ...status } = await connector.checkHealth(runtimeConfig, {
      checkUpdates,
      dataDir: sm.config.dataDir,
      harnessesDir: sm.config.harnessesDir,
    });
    if (!latest()) return;
    // A newer check meanwhile looks for itself.
    if (checkAgainMs)
      setTimeout(() => {
        if (latest()) void refreshHarness(sm, id, { checkUpdates: false, readSignIn: true });
      }, checkAgainMs).unref();
    if (checkUpdates) runs.updates.delete(id);
    sm.harnessStatuses.set(id, {
      ...status,
      runningProcesses: sm.enrichRunningProcesses(
        status.runningProcesses ?? connector.listRunningProcesses(),
      ),
    });
  } catch (err) {
    if (failedForAwayBox(err)) {
      if (latest()) waitForBox(sm, id);
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = sm.store.redact(rawMsg);
    sm.store.recordError(`harness:${id}`, `Health check failed: ${safeMsg}`);
    if (!latest()) return;
    const prev = sm.harnessStatuses.get(id) ?? defaultHarnessStatus(connector);
    sm.harnessStatuses.set(id, {
      ...prev,
      connectionState: 'disconnected',
      statusLabel: 'Health check error',
      disconnectReason: safeMsg,
      lastCheckedAt: new Date().toISOString(),
    });
  }
  sm.broadcast({ type: 'harness_status_updated', harnesses: sm.getHarnessStatuses() });
  if (sm.harnessStatuses.get(id)?.connectionState === 'connected') openHarnessChats(sm, id);
  await saveLists(sm, id, runtimeConfig, latestLists);
}

/** The agents' box is away, so nothing is known of this harness now: not that it is disconnected, nor an error. */
function waitForBox(sm: SessionManager, id: HarnessId): void {
  const connector = sm.connectors[id];
  if (!connector) return;
  checkRuns(sm).waiting.add(id);
  sm.harnessStatuses.set(id, {
    ...(sm.harnessStatuses.get(id) ?? defaultHarnessStatus(connector)),
    connectionState: 'checking',
    statusLabel: 'Waiting for the agents’ box',
    disconnectReason: undefined,
    modelsFrom: undefined,
  });
  sm.broadcast({ type: 'harness_status_updated', harnesses: sm.getHarnessStatuses() });
}

/** The agents' box answers: the harnesses that couldn't be asked while it was away are asked now. */
export async function refreshWaitingHarnesses(sm: SessionManager): Promise<void> {
  const ids = [...checkRuns(sm).waiting];
  await Promise.allSettled(
    ids.map((id) => refreshHarness(sm, id, { checkUpdates: false, readSignIn: true })),
  );
}

/**
 * Asks a harness for its lists (models, effort levels…) without starting a long-lived program, saves them and sends
 * them to the screen, unless a newer run started meanwhile (review B second re-check, 30; third re-check, 39).
 */
async function saveLists(
  sm: SessionManager,
  id: HarnessId,
  runtimeConfig: ReturnType<SessionManager['litellm']['getRuntimeConfig']>,
  latest: () => boolean,
): Promise<void> {
  const connector = sm.connectors[id];
  if (!connector?.getCapabilities) return;
  try {
    const caps = await connector.getCapabilities(runtimeConfig, { dataDir: sm.config.dataDir });
    if (!latest()) return;
    // A probe without a running harness doesn't know the "/" commands yet (they come from a turn),
    // so an empty list from it must not wipe the list saved from the last turn (owner, 2026-12-06).
    const patch = caps.slashCommands?.length ? caps : { ...caps, slashCommands: undefined };
    const merged = sm.store.mergeCapabilities(id, patch);
    sm.broadcast({ type: 'capabilities_updated', harnessId: id, capabilities: merged });
  } catch (err) {
    if (failedForAwayBox(err)) {
      if (latest()) checkRuns(sm).waiting.add(id);
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    sm.store.recordError(`harness:${id}`, `Capability probe failed: ${sm.store.redact(rawMsg)}`);
  }
}

/**
 * The user opened the model and effort picker on a model whose effort levels aren't known yet: the harness is asked
 * for them, and the screens get its lists while it is asked and once it has answered.
 */
export async function askModelEffort(
  sm: SessionManager,
  id: HarnessId,
  model: string,
): Promise<void> {
  const save = () => {
    const run = currentListsRun(sm, id);
    const latest = () => currentListsRun(sm, id) === run;
    return saveLists(sm, id, sm.litellm.getRuntimeConfig(), latest);
  };
  const { dataDir } = sm.config;
  const asked = sm
    .connector(id)
    .askModelEffort?.(model, sm.litellm.getRuntimeConfig(), { dataDir });
  if (!asked) return;
  await save();
  await asked;
  await save();
}

export async function updateHarness(
  sm: SessionManager,
  harnessId: HarnessId,
  confirmed = false,
): Promise<HarnessUpdateResponse> {
  const connector = sm.connectors[harnessId];
  if (!connector) {
    throw new StoreError(`Unknown harness: ${harnessId}`, 404);
  }

  const working = Array.from(sm.activeTurns.values()).some((t) => t.harnessId === harnessId);
  if (working && !confirmed) {
    throw new StoreError(`A ${connector.displayName} session is working.`, 409);
  }
  if (
    harnessTraits(harnessId).ownPage &&
    !confirmed &&
    connector.listRunningProcesses().length > 0
  ) {
    throw new StoreError('dsh is running, and only its own page shows whether it works.', 409);
  }
  for (const proc of connector.listRunningProcesses()) {
    if (!proc.working && !harnessTraits(harnessId).ownPage)
      await connector.closeProcess(proc.processId);
  }

  const result = await connector.updateHarness({
    dataDir: sm.config.dataDir,
    harnessesDir: sm.config.harnessesDir,
  });
  connector.retireProcesses?.('update');
  if (!result.ok && (result.error || result.message)) {
    sm.store.recordError(
      `update:${harnessId}`,
      sm.store.redact(result.error || result.message || 'Update failed'),
    );
  }

  const statuses = await sm.refreshHarnessStatuses(true);
  const updatedStatus = statuses.find((s) => s.id === harnessId);

  return {
    ok: result.ok,
    harnessId,
    previousVersion: result.previousVersion ?? null,
    newVersion: result.newVersion ?? result.version ?? updatedStatus?.version ?? null,
    version: result.version ?? result.newVersion ?? updatedStatus?.version ?? null,
    message: result.message ? sm.store.redact(result.message) : undefined,
    output: result.output ? sm.store.redact(result.output) : undefined,
    error: result.error ? sm.store.redact(result.error) : undefined,
    status: updatedStatus,
  };
}

/** Only the harness that changed: the screen's other Install buttons wait for the answer (one install at a time). */
async function lookAgain(sm: SessionManager, id: HarnessId): Promise<HarnessStatus | undefined> {
  await refreshHarness(sm, id, { checkUpdates: false, readSignIn: true });
  return sm.getHarnessStatuses().find((s) => s.id === id);
}

export async function installHarness(
  sm: SessionManager,
  harnessId: HarnessId,
): Promise<HarnessUpdateResponse> {
  const connector = sm.connectors[harnessId];
  if (!connector) {
    throw new StoreError(`Unknown harness: ${harnessId}`, 404);
  }
  if (!connector.installHarness) {
    throw new StoreError(`${connector.displayName} does not support in-app installation`, 501);
  }

  const first = !sm.getHarnessStatuses().some((s) => s.installed);
  const result = await connector.installHarness({
    dataDir: sm.config.dataDir,
    harnessesDir: sm.config.harnessesDir,
  });
  if (!result.ok && (result.error || result.message)) {
    sm.store.recordError(
      `install:${harnessId}`,
      sm.store.redact(result.error || result.message || 'Install failed'),
    );
  }

  const updatedStatus = await lookAgain(sm, harnessId);
  // The first harness of this Sink becomes the default one (HARNESSES.md).
  if (first && updatedStatus?.installed) {
    sm.store.updateSettings({ harnesses: { defaultHarness: harnessId } });
    sm.broadcast({ type: 'settings_updated', settings: sm.store.getSettings() });
  }

  return {
    ok: result.ok,
    harnessId,
    previousVersion: result.previousVersion ?? null,
    newVersion: result.newVersion ?? result.version ?? updatedStatus?.version ?? null,
    version: result.version ?? result.newVersion ?? updatedStatus?.version ?? null,
    message: result.message ? sm.store.redact(result.message) : undefined,
    output: result.output ? sm.store.redact(result.output) : undefined,
    error: result.error ? sm.store.redact(result.error) : undefined,
    status: updatedStatus,
  };
}

export async function uninstallHarness(
  sm: SessionManager,
  harnessId: HarnessId,
): Promise<HarnessUpdateResponse> {
  const connector = sm.connectors[harnessId];
  if (!connector) {
    throw new StoreError(`Unknown harness: ${harnessId}`, 404);
  }
  if (!connector.uninstallHarness) {
    throw new StoreError(`${connector.displayName} does not support in-app deletion`, 501);
  }

  const hasActiveTurn = Array.from(sm.activeTurns.values()).some(
    (active) => active.harnessId === harnessId,
  );
  const hasWorkingProcess = connector
    .listRunningProcesses()
    .some((proc) => proc.working || harnessTraits(harnessId).ownPage);
  if (hasActiveTurn || hasWorkingProcess) {
    throw new StoreError(
      harnessTraits(harnessId).ownPage
        ? 'Close dsh first: it is running, and only its own page shows whether it works'
        : `Cannot delete ${connector.displayName} while a session is actively working`,
      409,
    );
  }

  await connector.closeAllProcesses();

  const result = await connector.uninstallHarness({
    dataDir: sm.config.dataDir,
    harnessesDir: sm.config.harnessesDir,
  });
  if (!result.ok && (result.error || result.message)) {
    sm.store.recordError(
      `uninstall:${harnessId}`,
      sm.store.redact(result.error || result.message || 'Uninstall failed'),
    );
  }

  const updatedStatus = await lookAgain(sm, harnessId);

  return {
    ok: result.ok,
    harnessId,
    previousVersion: result.previousVersion ?? null,
    newVersion: result.newVersion ?? result.version ?? updatedStatus?.version ?? null,
    version: result.version ?? result.newVersion ?? updatedStatus?.version ?? null,
    message: result.message ? sm.store.redact(result.message) : undefined,
    output: result.output ? sm.store.redact(result.output) : undefined,
    error: result.error ? sm.store.redact(result.error) : undefined,
    status: updatedStatus,
  };
}

/**
 * Closes the harness programs that run only for these chats (they are deleted, or their project is removed): nobody
 * would use them any more. One that another chat shares goes on. What can't be closed is said in the log.
 */
export async function closeProgramsOfChats(
  sm: SessionManager,
  chatIds: ReadonlySet<string>,
): Promise<void> {
  const closing = sm.harnessIds().flatMap((id) => {
    const connector = sm.connector(id);
    return connector
      .listRunningProcesses()
      .filter(
        (p) => p.activeSessionIds.length > 0 && p.activeSessionIds.every((c) => chatIds.has(c)),
      )
      .map(async (p) => {
        try {
          await connector.closeProcess(p.processId);
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          sm.store.recordError(`close:${id}`, sm.store.redact(why));
        }
      });
  });
  if (closing.length === 0) return;
  await Promise.all(closing);
  sm.broadcast({ type: 'harness_status_updated', harnesses: sm.getHarnessStatuses() });
}

export async function closeHarnessProcess(sm: SessionManager, processId: string): Promise<void> {
  for (const id of sm.harnessIds()) {
    const connector = sm.connector(id);
    const proc = connector.listRunningProcesses().find((p) => p.processId === processId);
    if (!proc) continue;
    if (proc.working) {
      throw new StoreError('Cannot close a harness process while it is actively working', 409);
    }
    await connector.closeProcess(processId);
    sm.broadcast({
      type: 'harness_status_updated',
      harnesses: sm.getHarnessStatuses(),
    });
    return;
  }
  throw new StoreError('Running process not found', 404);
}
