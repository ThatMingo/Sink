// The session manager: sessions, turns, the queue, approvals and harness status. The class keeps the state and
// lists what it does; the work itself is in ./sessions/ (one file per job), and each method there gets the manager
// as `sm`. Its members are not marked private, because those files use them.
import {
  type AddedHarness,
  type AlsoDelete,
  type ApprovalRequest,
  type ApprovalResolution,
  type Attachment,
  type CreateSessionRequest,
  type DiagnosticsReport,
  type EditPreview,
  type ForkMessageRequest,
  type ForkMessageResponse,
  type HarnessId,
  type ImportedChat,
  harnessInfo,
  type HarnessStatus,
  type HarnessUpdateResponse,
  listHarnessIds,
  type MessageVersions,
  type Project,
  type QueuedMessage,
  type ResolveApprovalRequest,
  type RunningHarnessProcess,
  type RunningWorkSummary,
  type SendMessageRequest,
  type Session,
  type SessionTranscriptResponse,
  type Turn,
  type EditMessageRequest,
  type EditMessageResponse,
  type UndoPreview,
  type UpdateQueuedMessageRequest,
  type UpdateSessionRequest,
} from '@sink/shared';
import { ChangeTracker } from './change-tracker.js';
import type { SinkConfig } from './config.js';
import type { HarnessConnectors } from './connectors/index.js';
import type {
  ChatImportFile,
  ConnectorApprovalRequest,
  ConnectorTurnEvent,
  HarnessConnector,
} from './connectors/types.js';
import type { LiteLLMManager } from './litellm.js';
import type { ActiveTurnState, BroadcastFn, PendingApprovalEntry } from './sessions/helpers.js';
import { type SinkStore, StoreError } from './store.js';
import {
  cancelApprovalsForTurn,
  handleApprovalRequest,
  resolveApproval,
  syncSessionApprovalSigns,
} from './sessions/approvals.js';
import {
  addHarness,
  closeHarnessProcess,
  connector,
  enrichRunningProcesses,
  getHarnessStatuses,
  installHarness,
  askModelEffort,
  markPhoneSessionRead,
  markSessionRead,
  refreshHarnessStatuses,
  refreshWaitingHarnesses,
  removeHarness,
  setHarnessProvider,
  runIdleReaperCycle,
  setSessionsReadOnly,
  stopIdleReaper,
  uninstallHarness,
  updateHarness,
} from './sessions/harnesses.js';
import {
  addQueuedMessage,
  interruptSession,
  recordSteeredMessage,
  removeQueuedMessage,
  requeueUndelivered,
  steerSession,
  updateQueuedMessage,
} from './sessions/queue.js';
import {
  type AskedBy,
  assertAttachmentsAccepted,
  closeActiveThinkingItems,
  createSessionAndSend,
  hydrateAttachments,
  persistTurn,
  promotePendingAnswerBeforeWork,
  scheduleTurnPersist,
  type SendOrigin,
  syncLegacyApprovalModeFromPermissionModes,
  validateRequestedPermissionModes,
  sendTurn,
} from './sessions/send.js';
import {
  exportSessionMarkdown,
  getCompactingSessions,
  getDiagnosticsReport,
  getRunningWorkSummary,
  removeProject,
  stopAllRunningWork,
  updateSession,
} from './sessions/session-ops.js';
import {
  getSessionTranscript,
  markProjectHarnessSessionsReadOnly,
  refreshProjectSessions,
} from './sessions/transcripts.js';
import { getTurnPicture } from './sessions/turn-pictures.js';
import { getStepPicture } from './sessions/step-pictures.js';
import { ChatsToDelete } from './sessions/chats-to-delete.js';
import { deleteChat } from './sessions/delete-chat.js';
import { editMessage, previewEditMessage } from './sessions/edit-message.js';
import { messageVersions } from './sessions/versions.js';
import { exportChat } from './sessions/export-chat.js';
import { forkAndSend } from './sessions/fork-and-send.js';
import { forkChat } from './sessions/fork-chat.js';
import { importChats } from './sessions/import-chats.js';
import { backgroundDone, BackgroundWork } from './sessions/background.js';
import type { AgentGit } from './agent-git.js';
import type { PackageRequests } from './package-requests.js';
import type { SettingRequests } from './setting-requests.js';
import { HelperChats } from './sessions/helper-chats.js';
import { LimitHolds } from './limit-holds.js';
import { agentsBoxAway } from './workspace/host.js';
import { runSignInAction, signInChanged, type SignInAction } from './sessions/sign-ins.js';
import { HarnessSignIns } from './harness-sign-ins.js';
import { listenToPrograms } from './sessions/program-news.js';
import { updateLimitHold } from './sessions/limits.js';
import { PlanLimitsAsker, ReportedLimits } from './usage.js';
import { TokenUsage } from './token-usage.js';
import { handleConnectorEvent } from './sessions/turn-events.js';
import {
  applyFollowup,
  armQueueWait,
  drainNextQueuedMessage,
  executeTurn,
  finalizeTurn,
  resumeQueueWaits,
  undoableTurn,
  undoTurn,
} from './sessions/turns.js';

export { compactionChange, repeatsCompaction } from './sessions/helpers.js';
export type { BroadcastFn } from './sessions/helpers.js';

export class SessionManager {
  readonly config: SinkConfig;
  readonly store: SinkStore;
  readonly litellm: LiteLLMManager;
  /** The known harnesses plus the added ones; a deleted one is gone from here. */
  readonly connectors: HarnessConnectors;
  readonly createAcpConnector: (harness: AddedHarness) => HarnessConnector;
  readonly broadcast: BroadcastFn;

  readonly harnessStatuses = new Map<HarnessId, HarnessStatus>();
  /** The harnesses' own sign-ins (HARNESSES.md "Harness sign-in"). */
  readonly signIns: HarnessSignIns;
  /** The plan limits each harness last reported (the Usage Panel). */
  readonly reportedLimits: ReportedLimits;
  /** The limits that hold chats back now, each with what it covers (limit-holds.ts). */
  readonly limitHolds: LimitHolds;
  readonly planLimits: PlanLimitsAsker;
  /** The tokens each subscription and provider used (the Usage Panel). */
  readonly tokenUsage: TokenUsage;
  readonly activeTurns = new Map<string, ActiveTurnState>();
  readonly checkedNativeTranscripts = new Set<string>();
  /** What replies that ended still do in the background. */
  readonly background = new BackgroundWork((state) => void backgroundDone(this, state));
  readonly pendingApprovals = new Map<string, PendingApprovalEntry>();
  readonly clientSubscriptions = new Map<string, string | null>();
  readonly rateLimitTimers = new Map<string, NodeJS.Timeout>();
  /** Sessions whose harness reports that it is compacting the context now (LOCAL-MODELS.md: the Context row names them). */
  readonly compactingSessions = new Set<string>();
  /** Chats with a queued message being steered into their running turn now: the queue goes on once that is settled. */
  readonly steeringSessions = new Set<string>();
  /**
   * Queued messages being steered into a running turn now. Each stays in the queue (its one copy) until the harness
   * took it, so a crash meanwhile loses nothing; while it is on its way it can't be edited or sent again.
   */
  readonly steeringItems = new Set<string>();
  /** Chats whose next queued message is on its way (sending it takes a moment): it is never sent twice. */
  readonly drainingQueues = new Set<string>();

  /** Chats in which a turn is being undone or a message edited right now (`holdChat`); nothing is sent to them meanwhile. */
  readonly heldChats = new Map<string, 'undo' | 'edit'>();
  /** Sink is ending: what it stops now is cut off by that, not stopped by the owner. */
  closing = false;
  readonly changes: ChangeTracker;
  readonly chatsToDelete: ChatsToDelete;
  /** Agents asking other agents: their tools, and the chats those run in. */
  readonly helperChats: HelperChats;
  /** Programs agents ask for; null where agents have no box of their own. */
  packageRequests: PackageRequests | null = null;
  /** Changes of Sink's look agents ask for; null in the same places. */
  settingRequests: SettingRequests | null = null;
  /** Git for agents, with the user's GitHub login; set once the GitHub logins are there (routes/context.ts). */
  agentGit: AgentGit | null = null;

  idleReaperTimer: NodeJS.Timeout | null = null;

  constructor(params: {
    config: SinkConfig;
    store: SinkStore;
    litellm: LiteLLMManager;
    connectors: HarnessConnectors;
    createAcpConnector?: (harness: AddedHarness) => HarnessConnector;
    broadcast: BroadcastFn;
  }) {
    this.config = params.config;
    this.changes = new ChangeTracker(params.config.dataDir);
    this.chatsToDelete = new ChatsToDelete(this);
    this.store = params.store;
    this.litellm = params.litellm;
    this.connectors = { ...params.connectors };
    this.createAcpConnector =
      params.createAcpConnector ??
      (() => {
        throw new StoreError('Added harnesses are not supported here', 501);
      });
    this.broadcast = params.broadcast;
    this.helperChats = new HelperChats(this);
    this.reportedLimits = new ReportedLimits(params.config.dataDir);
    this.limitHolds = new LimitHolds(params.config.dataDir);
    this.tokenUsage = new TokenUsage(params.config.dataDir);
    this.planLimits = new PlanLimitsAsker(
      () => Object.entries(this.connectors) as Array<[HarnessId, HarnessConnector | undefined]>,
      this.reportedLimits,
    );
    this.signIns = new HarnessSignIns(
      params.config.dataDir,
      (id, loginChanged) => signInChanged(this, id, loginChanged),
      (id, message) => this.store.recordError(`harness:${id}`, message),
      {},
      this.store.reportDataProblem,
    );

    for (const harness of this.store.getSettings().harnesses.added) {
      if (!harness.removed && params.createAcpConnector) {
        this.connectors[harness.id] = params.createAcpConnector(harness);
      }
    }
    for (const id of Object.keys(this.connectors) as HarnessId[]) listenToPrograms(this, id);
  }

  /** Every harness there is a connector for, in the order the pickers show. */
  harnessIds(): HarnessId[] {
    return listHarnessIds(this.store.getSettings().harnesses.added).filter(
      (id) => this.connectors[id],
    );
  }

  hasHarness(id: string): id is HarnessId {
    return (this.harnessIds() as string[]).includes(id);
  }

  connector(id: HarnessId): HarnessConnector {
    return connector(this, id);
  }

  harnessName(id: HarnessId): string {
    return (
      this.connectors[id]?.displayName ??
      harnessInfo(id, this.store.getSettings().harnesses.added).displayName
    );
  }

  setSessionsReadOnly(id: HarnessId, reason: string | null): void {
    return setSessionsReadOnly(this, id, reason);
  }

  addHarness(name: string, command: string): Promise<AddedHarness> {
    return addHarness(this, name, command);
  }

  setHarnessProvider(id: HarnessId, provider: string | null): Promise<AddedHarness> {
    return setHarnessProvider(this, id, provider);
  }

  /** A harness's own sign-in: Log in, the pasted code, Cancel, Log out, **Use own sign-in**. */
  signInAction(id: HarnessId, action: SignInAction): Promise<void> {
    return runSignInAction(this, id, action);
  }

  removeHarness(id: HarnessId): Promise<void> {
    return removeHarness(this, id);
  }

  // --------------------------------------------------------------------------
  // Client Subscription Tracking (for New messages sign & notifications)
  // --------------------------------------------------------------------------

  setClientSubscription(clientId: string, sessionId: string | null): void {
    this.clientSubscriptions.set(clientId, sessionId);
    if (sessionId) {
      this.markSessionRead(sessionId);
    }
  }

  removeClient(clientId: string): void {
    this.clientSubscriptions.delete(clientId);
  }

  isSessionViewedByAnyClient(sessionId: string): boolean {
    for (const subscribed of this.clientSubscriptions.values()) {
      if (subscribed === sessionId) return true;
    }
    return false;
  }

  markPhoneSessionRead(sessionId: string, lastReadTurnId: string): void {
    return markPhoneSessionRead(this, sessionId, lastReadTurnId);
  }

  markSessionRead(sessionId: string, lastReadTurnId?: string | null): Session | null {
    return markSessionRead(this, sessionId, lastReadTurnId);
  }

  // --------------------------------------------------------------------------
  // Idle Reaper Timer
  // --------------------------------------------------------------------------

  startIdleReaper(): void {
    if (this.idleReaperTimer) return;
    this.idleReaperTimer = setInterval(() => {
      void this.runIdleReaperCycle();
    }, 60_000);
    this.idleReaperTimer.unref();
  }

  stopIdleReaper(): void {
    return stopIdleReaper(this);
  }

  runIdleReaperCycle(): Promise<void> {
    return runIdleReaperCycle(this);
  }

  // --------------------------------------------------------------------------
  // Harness Health, Capabilities, Processes & Updates
  // --------------------------------------------------------------------------

  enrichRunningProcesses(processes: RunningHarnessProcess[]): RunningHarnessProcess[] {
    return enrichRunningProcesses(this, processes);
  }

  getHarnessStatuses(): HarnessStatus[] {
    return getHarnessStatuses(this);
  }

  refreshHarnessStatuses(checkUpdates = false): Promise<HarnessStatus[]> {
    return refreshHarnessStatuses(this, checkUpdates);
  }

  /** The agents' box answers: asks the harnesses that couldn't be asked while it was away. */
  refreshWaitingHarnesses(): Promise<void> {
    return refreshWaitingHarnesses(this);
  }

  /** Asks a harness for a model's effort levels before its first message (CHAT.md, the effort picker). */
  askModelEffort(harnessId: HarnessId, model: string): Promise<void> {
    return askModelEffort(this, harnessId, model);
  }

  /** Update never stops running work; it asks first while there is some (HARNESSES.md). */
  updateHarness(harnessId: HarnessId, confirmed = false): Promise<HarnessUpdateResponse> {
    return updateHarness(this, harnessId, confirmed);
  }

  installHarness(harnessId: HarnessId): Promise<HarnessUpdateResponse> {
    return installHarness(this, harnessId);
  }

  uninstallHarness(harnessId: HarnessId): Promise<HarnessUpdateResponse> {
    return uninstallHarness(this, harnessId);
  }

  closeHarnessProcess(processId: string): Promise<void> {
    return closeHarnessProcess(this, processId);
  }

  // --------------------------------------------------------------------------
  // External Session Discovery & Transcript Loading (NEVER spawns long-lived process)
  // --------------------------------------------------------------------------

  refreshProjectSessions(projectId: string): Promise<Session[]> {
    return refreshProjectSessions(this, projectId);
  }

  markProjectHarnessSessionsReadOnly(
    projectId: string,
    harnessId: HarnessId,
    reason: string,
    cause: Session['readOnlyCause'],
  ): void {
    return markProjectHarnessSessionsReadOnly(this, projectId, harnessId, reason, cause);
  }

  async refreshAllProjectsSessions(): Promise<void> {
    if (agentsBoxAway()) return;
    await this.store.refreshProjectFolders();
    const projects = this.store.listProjects().filter((p) => !p.missing);
    await Promise.allSettled(projects.map((p) => this.refreshProjectSessions(p.id)));
  }

  importChats(
    projectId: string,
    harnessId: HarnessId,
    files: ChatImportFile[],
  ): Promise<ImportedChat[]> {
    return importChats(this, projectId, harnessId, files);
  }

  previewEditMessage(sessionId: string, turnId: string): Promise<EditPreview> {
    return previewEditMessage(this, sessionId, turnId);
  }

  /** The chat goes on from before this message with another one; as it was, it stays as its older version. */
  editMessage(
    sessionId: string,
    turnId: string,
    req: EditMessageRequest,
  ): Promise<EditMessageResponse> {
    return editMessage(this, sessionId, turnId, req);
  }

  messageVersions(sessionId: string): MessageVersions[] {
    return messageVersions(this, sessionId);
  }

  /** A new chat with everything up to the end of this turn. */
  forkChat(sessionId: string, turnId: string): Promise<Session> {
    return forkChat(this, sessionId, turnId);
  }

  forkAndSend(
    sessionId: string,
    turnId: string,
    message: ForkMessageRequest,
  ): Promise<ForkMessageResponse> {
    return forkAndSend(this, sessionId, turnId, message);
  }

  getStepPicture(sessionId: string, stepId: string, index: number) {
    return getStepPicture(this, sessionId, stepId, index);
  }

  getTurnPicture(sessionId: string, turnId: string, index: number) {
    return getTurnPicture(this, sessionId, turnId, index);
  }

  getSessionTranscript(sessionId: string): Promise<SessionTranscriptResponse> {
    return getSessionTranscript(this, sessionId);
  }

  // --------------------------------------------------------------------------
  // Pure Pass-Through Session Creation & Turn Streaming
  // --------------------------------------------------------------------------

  /** CHAT.md: "An attachment the harness or the model can't take is refused, with the reason." */
  assertAttachmentsAccepted(
    harnessId: HarnessId,
    attachments: Attachment[],
    modelId?: string | null,
  ): void {
    return assertAttachmentsAccepted(this, harnessId, attachments, modelId);
  }

  hydrateAttachments(attachments: Attachment[] | undefined): Attachment[] {
    return hydrateAttachments(this, attachments);
  }

  validateRequestedPermissionModes(
    harnessId: HarnessId,
    permissionModes: Record<string, string> | undefined,
    model: string | null | undefined,
  ): void {
    return validateRequestedPermissionModes(this, harnessId, permissionModes, model);
  }

  createSessionAndSend(
    req: CreateSessionRequest,
    origin: { askedBy?: AskedBy } = {},
  ): Promise<{ session: Session; turn: Turn }> {
    return createSessionAndSend(this, req, origin);
  }

  sendTurn(
    sessionId: string,
    req: SendMessageRequest,
    origin: SendOrigin = {},
  ): Promise<{
    session: Session;
    turn?: Turn;
    queued?: QueuedMessage;
    steered?: boolean;
  }> {
    return sendTurn(this, sessionId, req, origin);
  }

  scheduleTurnPersist(state: ActiveTurnState, immediate = false): void {
    return scheduleTurnPersist(this, state, immediate);
  }

  /** Writes the turn into the session copy. Never throws: a damaged or full disk must not stop the turn. */
  persistTurn(state: ActiveTurnState): void {
    return persistTurn(this, state);
  }

  promotePendingAnswerBeforeWork(turn: Turn): boolean {
    return promotePendingAnswerBeforeWork(this, turn);
  }

  syncLegacyApprovalModeFromPermissionModes(session: Session): void {
    return syncLegacyApprovalModeFromPermissionModes(this, session);
  }

  closeActiveThinkingItems(turn: Turn): void {
    return closeActiveThinkingItems(this, turn);
  }

  handleConnectorEvent(state: ActiveTurnState, event: ConnectorTurnEvent): void {
    return handleConnectorEvent(this, state, event);
  }

  async updateFilesSoFar(state: ActiveTurnState): Promise<void> {
    const files = await this.changes.filesSoFar(state.turnId).catch(() => null);
    if (!files || state.completed) return;
    state.turn.filesChanged = files;
    this.broadcast({ type: 'turn_updated', sessionId: state.sessionId, turn: state.turn });
  }

  /** The turns that are going now, so a page that just opened knows what each agent does. */
  listActiveTurns(): Turn[] {
    const all = [...this.background.all(), ...this.activeTurns.values()];
    return [...new Map(all.map((s) => [s.turnId, s.turn])).values()];
  }

  undoableTurn(sessionId: string, turnId: string): { session: Session; turn: Turn } {
    return undoableTurn(this, sessionId, turnId);
  }

  async previewUndoTurn(sessionId: string, turnId: string): Promise<UndoPreview> {
    this.undoableTurn(sessionId, turnId);
    const preview = await this.changes.previewUndo(sessionId, turnId);
    if (!preview) throw new StoreError('Sink has no record of what this turn changed', 404);
    return preview;
  }

  undoTurn(sessionId: string, turnId: string): Promise<{ turn: Turn; undone: UndoPreview }> {
    return undoTurn(this, sessionId, turnId);
  }

  executeTurn(state: ActiveTurnState, session: Session, projectPath: string): Promise<void> {
    return executeTurn(this, state, session, projectPath);
  }

  applyFollowup(state: ActiveTurnState, event: ConnectorTurnEvent): Promise<void> {
    return applyFollowup(this, state, event);
  }

  finalizeTurn(state: ActiveTurnState): Promise<void> {
    return finalizeTurn(this, state);
  }

  armQueueWait(sessionId: string): void {
    return armQueueWait(this, sessionId);
  }

  resumeQueueWaits(): void {
    return resumeQueueWaits(this);
  }

  drainNextQueuedMessage(sessionId: string): void {
    return drainNextQueuedMessage(this, sessionId);
  }

  /** Whether a limit holds this chat's queue back right now (an automatic send asks this as it takes the message). */
  queueHeldBack(sessionId: string): boolean {
    return Boolean(updateLimitHold(this, sessionId)?.limitHold);
  }

  // --------------------------------------------------------------------------
  // Approval Coordinator (Global, First-Answer-Wins, Zero Sink Timeout)
  // --------------------------------------------------------------------------

  handleApprovalRequest(
    state: ActiveTurnState,
    req: ConnectorApprovalRequest,
  ): Promise<ApprovalResolution> {
    return handleApprovalRequest(this, state, req);
  }

  syncSessionApprovalSigns(sessionId: string): void {
    return syncSessionApprovalSigns(this, sessionId);
  }

  listPendingApprovals(): ApprovalRequest[] {
    return Array.from(this.pendingApprovals.values())
      .filter((e) => !e.resolved)
      .map((e) => ({ ...e.request }))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  resolveApproval(
    approvalId: string,
    req: ResolveApprovalRequest,
    resolvedBy: string,
  ):
    | { ok: true; resolution: ApprovalResolution }
    | { ok: false; statusCode: number; error: string } {
    return resolveApproval(this, approvalId, req, resolvedBy);
  }

  cancelApprovalsForTurn(sessionId: string, turnId?: string): void {
    return cancelApprovalsForTurn(this, sessionId, turnId);
  }

  // --------------------------------------------------------------------------
  // Interrupt, Steer & Queue Management
  // --------------------------------------------------------------------------

  interruptSession(sessionId: string, expectedTurnId?: string): Promise<void> {
    return interruptSession(this, sessionId, expectedTurnId);
  }

  steerSession(
    sessionId: string,
    text: string,
    attachments?: Attachment[],
    queueItemId?: string,
  ): Promise<boolean> {
    return steerSession(this, sessionId, text, attachments, queueItemId);
  }

  /** Puts steered messages the agent never took back at the front of the queue. */
  requeueUndelivered(state: ActiveTurnState, steerIds: string[]): void {
    return requeueUndelivered(this, state, steerIds);
  }

  /** Keeps a steered message in the session copy: it belongs to the running turn. */
  recordSteeredMessage(
    state: ActiveTurnState,
    id: string,
    text: string,
    attachments: Attachment[],
  ): void {
    return recordSteeredMessage(this, state, id, text, attachments);
  }

  addQueuedMessage(
    sessionId: string,
    text: string,
    attachments: Attachment[] = [],
    phoneMessageId?: string,
  ): Promise<{ item: QueuedMessage; session: Session }> {
    return addQueuedMessage(this, sessionId, text, attachments, phoneMessageId);
  }

  updateQueuedMessage(
    sessionId: string,
    itemId: string,
    req: UpdateQueuedMessageRequest,
  ): { item: QueuedMessage; session: Session } {
    return updateQueuedMessage(this, sessionId, itemId, req);
  }

  removeQueuedMessage(sessionId: string, itemId: string): Session {
    return removeQueuedMessage(this, sessionId, itemId);
  }

  // --------------------------------------------------------------------------
  // Session Metadata Update, Delete & Markdown Export
  // --------------------------------------------------------------------------

  updateSession(sessionId: string, req: UpdateSessionRequest): Promise<Session> {
    return updateSession(this, sessionId, req);
  }

  /** With its versions from before an edit, and what else the user chose. */
  deleteSession(sessionId: string, also?: Partial<AlsoDelete>): Promise<void> {
    return deleteChat(this, sessionId, also);
  }

  removeProject(projectId: string, deleteSinkData: boolean): Promise<Project[]> {
    return removeProject(this, projectId, deleteSinkData);
  }

  hasActiveWorkInProject(projectId: string): boolean {
    return [...this.activeTurns.values(), ...this.background.all()].some(
      (s) => s.projectId === projectId,
    );
  }

  /** The folders of the projects where agents work now. */
  foldersAtWork(): string[] {
    return this.store
      .listProjects()
      .filter((p) => this.hasActiveWorkInProject(p.id))
      .map((p) => p.path);
  }

  exportChat(sessionId: string): ReturnType<typeof exportChat> {
    return exportChat(this, sessionId);
  }

  exportSessionMarkdown(sessionId: string): Promise<{ filename: string; markdown: string }> {
    return exportSessionMarkdown(this, sessionId);
  }

  // --------------------------------------------------------------------------
  // Stop All Running Work & Diagnostics
  // --------------------------------------------------------------------------

  getRunningWorkSummary(): RunningWorkSummary {
    return getRunningWorkSummary(this);
  }

  stopAllRunningWork(): Promise<RunningWorkSummary> {
    return stopAllRunningWork(this);
  }

  /** The sessions compacting their context now, with the name and model each shows (for Server Stats' Context row). */
  getCompactingSessions(): Array<{ sessionId: string; name: string; model: string | null }> {
    return getCompactingSessions(this);
  }

  getDiagnosticsReport(): DiagnosticsReport {
    return getDiagnosticsReport(this);
  }
}
