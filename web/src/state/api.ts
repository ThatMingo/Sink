import type {
  AlsoDelete,
  ModelLimits,
  ApprovalMode,
  ApprovalResolution,
  Attachment,
  AuthStatusResponse,
  AgentsBoxStatus,
  BootstrapResponse,
  BrowseFoldersResponse,
  CreateSessionRequest,
  DiagnosticsReport,
  NetworkStatus,
  SystemPackagesStatus,
  StorageReport,
  ProviderCheck,
  ProviderView,
  SaveProviderRequest,
  ServerNumbers,
  SinkTheme,
  DiscoveredCommand,
  FileFindResponse,
  FileMarksResponse,
  NamedFilesResponse,
  FileReadResponse,
  FileTreeResponse,
  FileWriteRequest,
  FileWriteResponse,
  GitCommitFile,
  GitCommitFileViewResponse,
  GitCommitSummary,
  GitStatusResponse,
  HarnessId,
  HarnessStatus,
  HarnessUpdateResponse,
  LayoutState,
  LoginResponse,
  MentionFileEntry,
  Project,
  ProjectCommandsConfig,
  ProjectSearchResponse,
  PhoneAlerts,
  PhoneTranscriptPage,
  QueuedMessage,
  ResolveApprovalRequest,
  RunExecutionInfo,
  RunningProcessEntry,
  RunningWorkSummary,
  StopAllWorkResult,
  SavedRunCommand,
  SaveDraftRequest,
  SearchFilesResponse,
  SendMessageRequest,
  Session,
  SessionTranscriptResponse,
  SinkSettings,
  ImportSettingsRequest,
  TerminalShellInfo,
  TestExecutionInfo,
  Turn,
  UpdateQueuedMessageRequest,
  UpdateSessionRequest,
  UpdateSettingsRequest,
  UsageSummaryResponse,
  ChangedFile,
  LineCounts,
  UndoPreview,
  TransferEntry,
  FilesPlacesResponse,
  SignedInDevicesResponse,
  SignOutOthersResponse,
} from '@sink/shared';
import { migrateLayoutState } from '@sink/shared';
import { LayoutConflict } from './layout-sync';

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** The server said no, so nothing was taken. Any other failure leaves open whether the request arrived. */
export function refusedByServer(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 400 && err.status < 500;
}

/** One more word the server sent with an error (such as the key version with ask_keep_key). */
export function apiErrorField(err: unknown, field: string): string | undefined {
  if (!(err instanceof ApiError) || !err.body || typeof err.body !== 'object') return undefined;
  const value = (err.body as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

/** The server's code for an error (such as ask_keep_key), when it gave one. */
export function apiErrorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError) || !err.body || typeof err.body !== 'object') return undefined;
  const code = (err.body as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  options: { skipUnauthorizedHook?: boolean } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  if (res.status === 401 && !options.skipUnauthorizedHook) {
    unauthorizedHandler?.();
  }

  const contentType = res.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

  if (!res.ok) {
    const message =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : data &&
            typeof data === 'object' &&
            'message' in data &&
            typeof (data as { message: unknown }).message === 'string'
          ? (data as { message: string }).message
          : typeof data === 'string' && data.trim()
            ? data.trim()
            : `Request failed (${res.status})`;
    throw new ApiError(res.status, message, data);
  }

  return data as T;
}

/** For an answer that isn't JSON. What went wrong still comes as `{ error }`, or as text. */
async function requestRaw(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  if (res.status === 401) unauthorizedHandler?.();
  if (res.ok) return res;
  let said = await res.text();
  try {
    said = (JSON.parse(said) as { error?: string }).error ?? said;
  } catch {
    // Plain text.
  }
  throw new ApiError(res.status, said || `Request failed (${res.status})`);
}

const requestText = async (path: string, init?: RequestInit): Promise<string> =>
  (await requestRaw(path, init)).text();

/** A change to one model's own settings in Settings → Models: a field set to null goes back to unset. */
export type ModelSettingsPatch = { [K in keyof ModelLimits]?: ModelLimits[K] | null };

export interface ProjectFileSearchItem {
  path: string;
  name: string;
  dir: string;
  isDir: boolean;
}

export const api = {
  // ---- Auth ----
  getAuthStatus(): Promise<AuthStatusResponse> {
    return requestJson<AuthStatusResponse>('/api/auth/status', {}, { skipUnauthorizedHook: true });
  },

  login(username: string, password: string): Promise<LoginResponse> {
    return requestJson<LoginResponse>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      },
      { skipUnauthorizedHook: true },
    );
  },

  logOut(): Promise<{ ok: boolean }> {
    return requestJson('/api/auth/logout', { method: 'POST' });
  },

  signedInDevices(): Promise<SignedInDevicesResponse> {
    return requestJson<SignedInDevicesResponse>('/api/auth/logins');
  },

  signOutOtherDevices(): Promise<SignOutOthersResponse> {
    return requestJson<SignOutOthersResponse>('/api/auth/logins/sign-out-others', {
      method: 'POST',
    });
  },

  phoneNotifications(): Promise<{
    publicKey: string | null;
    endpoint: string | null;
    alerts: PhoneAlerts;
  }> {
    return requestJson('/api/phone/notifications');
  },

  enablePhoneNotifications(
    subscription: PushSubscriptionJSON,
    alerts: PhoneAlerts,
  ): Promise<{ ok: boolean }> {
    return requestJson('/api/phone/notifications', {
      method: 'PUT',
      body: JSON.stringify({ ...subscription, alerts }),
    });
  },

  disablePhoneNotifications(): Promise<{ ok: boolean }> {
    return requestJson('/api/phone/notifications', { method: 'DELETE' });
  },

  // ---- Bootstrap ----
  getBootstrap(): Promise<BootstrapResponse> {
    return requestJson<BootstrapResponse>('/api/bootstrap');
  },

  lookAgain(): Promise<Pick<BootstrapResponse, 'projects' | 'sessions'>> {
    return requestJson('/api/bootstrap/look-again', { method: 'POST' });
  },

  // ---- Changed files ----
  changedFiles(sessionId: string): Promise<{ files: ChangedFile[] }> {
    return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/changed-files`);
  },

  changedFileCounts(
    sessionId: string,
    paths: string[],
  ): Promise<{ counts: Record<string, LineCounts> }> {
    return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/changed-files/counts`, {
      method: 'POST',
      body: JSON.stringify({ paths }),
    });
  },

  previewUndoTurn(sessionId: string, turnId: string): Promise<UndoPreview> {
    return requestJson(
      `/api/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/undo`,
    );
  },

  undoTurn(sessionId: string, turnId: string): Promise<{ turn: Turn; undone: UndoPreview }> {
    return requestJson(
      `/api/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/undo`,
      { method: 'POST' },
    );
  },

  // ---- Projects ----
  listProjects(): Promise<{ projects: Project[] } | Project[]> {
    return requestJson<{ projects: Project[] } | Project[]>('/api/projects');
  },

  setProjectIcon(projectId: string, icon: string | null): Promise<{ project: Project }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/icon`, {
      method: 'PATCH',
      body: JSON.stringify({ icon }),
    });
  },

  setProjectDshOpened(projectId: string, opened: boolean): Promise<{ project: Project }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/dsh`, {
      method: 'PATCH',
      body: JSON.stringify({ opened }),
    });
  },

  async createProject(name: string, parentPath?: string): Promise<Project> {
    const res = await requestJson<Project | { project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'new',
        name,
        ...(parentPath ? { parentPath, relativePath: parentPath } : {}),
      }),
    });
    return 'project' in res ? res.project : res;
  },

  /** Clones a repository into a new project. The answer comes in lines while Git works; aborting stops Git. */
  async cloneRepository(
    url: string,
    name: string,
    opts: { signal: AbortSignal; onProgress: (text: string) => void },
  ): Promise<Project> {
    const res = await fetch('/api/projects/clone', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, name }),
      signal: opts.signal,
    });
    if (res.status === 401) unauthorizedHandler?.();
    if (!res.ok || !res.body) {
      const answer = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, answer?.error ?? `Request failed (${res.status})`);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error('The connection to Sink was lost, so the clone was stopped.');
      const lines = (rest + value).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const news = JSON.parse(line) as { progress?: string; project?: Project; error?: string };
        if (news.error) throw new Error(news.error);
        if (news.project) return news.project;
        if (news.progress) opts.onProgress(news.progress);
      }
    }
  },

  async openFolder(relativePath: string): Promise<Project> {
    const res = await requestJson<Project | { project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'open',
        relativePath,
        path: relativePath,
      }),
    });
    return 'project' in res ? res.project : res;
  },

  async reorderProjects(projectIds: string[]): Promise<Project[]> {
    const res = await requestJson<Project[] | { projects: Project[] }>('/api/projects/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ projectIds }),
    });
    return Array.isArray(res) ? res : res.projects;
  },

  removeProject(projectId: string, deleteSinkData: boolean): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}?deleteSinkData=${deleteSinkData ? 'true' : 'false'}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ deleteSinkData }),
      },
    );
  },

  browseFolders(path?: string): Promise<BrowseFoldersResponse> {
    const qs = path ? `?path=${encodeURIComponent(path)}` : '';
    return requestJson<BrowseFoldersResponse>(`/api/projects/browse${qs}`);
  },

  async searchProjectFiles(projectId: string, q: string): Promise<ProjectFileSearchItem[]> {
    const res = await requestJson<SearchFilesResponse | { files?: MentionFileEntry[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/files?q=${encodeURIComponent(q)}`,
    );
    const rawEntries =
      'entries' in res && Array.isArray(res.entries)
        ? res.entries
        : 'files' in res && Array.isArray(res.files)
          ? res.files
          : [];
    return rawEntries.map((entry) => {
      const e = entry as MentionFileEntry & {
        path?: string;
        dir?: string;
        isDir?: boolean;
      };
      return {
        path: e.relativePath ?? e.path ?? e.name,
        name: e.name,
        dir: e.directory ?? e.dir ?? '',
        isDir: Boolean(e.isDirectory ?? e.isDir),
      };
    });
  },

  // ---- Sessions & Turns ----
  getSession(sessionId: string, turnId?: string): Promise<SessionTranscriptResponse> {
    const query = turnId ? '?' + new URLSearchParams({ turnId }) : '';
    return requestJson<SessionTranscriptResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}${query}`,
      turnId ? { signal: AbortSignal.timeout(30000) } : {},
    );
  },

  getPhoneTranscript(
    sessionId: string,
    range: { before?: string; from?: string },
  ): Promise<PhoneTranscriptPage> {
    const query = new URLSearchParams({ phone: '1', ...range });
    return requestJson<PhoneTranscriptPage>(
      `/api/sessions/${encodeURIComponent(sessionId)}?${query}`,
    );
  },

  createSession(req: CreateSessionRequest): Promise<{ session: Session; turn?: Turn }> {
    return requestJson<{ session: Session; turn?: Turn }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(req),
      ...(req.phoneMessageId?.startsWith('phone') ? { signal: AbortSignal.timeout(30_000) } : {}),
    });
  },

  sendTurn(
    sessionId: string,
    req: SendMessageRequest,
  ): Promise<{ turn?: Turn; queuedMessage?: QueuedMessage; session?: Session }> {
    return requestJson<{ turn?: Turn; queuedMessage?: QueuedMessage; session?: Session }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/turns`,
      {
        method: 'POST',
        body: JSON.stringify(req),
        ...(req.phoneMessageId?.startsWith('phone') ? { signal: AbortSignal.timeout(30_000) } : {}),
      },
    );
  },

  interruptSession(sessionId: string, turnId?: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/interrupt`,
      { method: 'POST', ...(turnId ? { body: JSON.stringify({ turnId }) } : {}) },
    );
  },

  steerSession(sessionId: string, text: string, queueItemId?: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/steer`, {
      method: 'POST',
      body: JSON.stringify({
        text,
        ...(queueItemId ? { queueItemId } : {}),
      }),
    });
  },

  async updateSession(sessionId: string, patch: UpdateSessionRequest): Promise<Session> {
    const res = await requestJson<Session | { session: Session }>(
      `/api/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
    return 'session' in res ? res.session : res;
  },

  deleteSession(sessionId: string, also: AlsoDelete): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}?helpers=${Number(also.helpers)}&forks=${Number(also.forks)}`,
      { method: 'DELETE' },
    );
  },

  exportSessionMarkdown(sessionId: string): Promise<string> {
    return requestText(`/api/sessions/${encodeURIComponent(sessionId)}/export`);
  },

  async exportChat(sessionId: string, signal: AbortSignal): Promise<Blob> {
    const path = `/api/sessions/${encodeURIComponent(sessionId)}/export-chat`;
    return (await requestRaw(path, { signal })).blob();
  },

  // ---- Drafts ----
  saveSessionDraft(sessionId: string, draft: SaveDraftRequest): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/draft`, {
      method: 'PUT',
      body: JSON.stringify(draft),
    });
  },

  saveProjectDraft(projectId: string, draft: SaveDraftRequest): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/draft`, {
      method: 'PUT',
      body: JSON.stringify(draft),
    });
  },

  /** Saves a draft while the page is closing; the browser finishes the request on its own. */
  saveDraftOnLeave(
    target: { kind: 'session' | 'project'; id: string },
    draft: SaveDraftRequest,
  ): Promise<{ ok: boolean }> {
    const collection = target.kind === 'session' ? 'sessions' : 'projects';
    return requestJson<{ ok: boolean }>(
      `/api/${collection}/${encodeURIComponent(target.id)}/draft`,
      { method: 'PUT', body: JSON.stringify(draft), keepalive: true },
    );
  },

  // ---- Queue ----
  enqueueMessage(
    sessionId: string,
    payload: {
      phoneMessageId?: string;
      text: string;
      attachments?: Attachment[];
      model?: string;
      effort?: string;
      approvalMode?: ApprovalMode;
      extraControlValues?: Record<string, string | boolean>;
    },
  ): Promise<{ item?: QueuedMessage; queue?: QueuedMessage[]; session?: Session }> {
    return requestJson<{ item?: QueuedMessage; queue?: QueuedMessage[]; session?: Session }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/queue`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  updateQueuedMessage(
    sessionId: string,
    itemId: string,
    payload: UpdateQueuedMessageRequest,
  ): Promise<{ item?: QueuedMessage; queue?: QueuedMessage[]; session?: Session }> {
    return requestJson<{ item?: QueuedMessage; queue?: QueuedMessage[]; session?: Session }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
  },

  deleteQueuedMessage(
    sessionId: string,
    itemId: string,
  ): Promise<{ ok: boolean; queue?: QueuedMessage[]; session?: Session }> {
    return requestJson<{ ok: boolean; queue?: QueuedMessage[]; session?: Session }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' },
    );
  },

  // ---- Attachments ----
  async uploadAttachment(file: File): Promise<Attachment> {
    const form = new FormData();
    form.append('file', file, file.name);
    const res = await requestJson<Attachment | { attachment: Attachment }>('/api/attachments', {
      method: 'POST',
      body: form,
    });
    return 'attachment' in res ? res.attachment : res;
  },

  async uploadPastedText(textContent: string): Promise<Attachment> {
    const res = await requestJson<{ attachment: Attachment }>('/api/attachments', {
      method: 'POST',
      body: JSON.stringify({ name: 'Pasted text', textContent, mimeType: 'text/plain' }),
    });
    return res.attachment;
  },

  getAttachmentUrl(attachmentId: string): string {
    return `/api/attachments/${encodeURIComponent(attachmentId)}`;
  },

  readAttachmentText(attachmentId: string, signal?: AbortSignal): Promise<string> {
    return requestText(api.getAttachmentUrl(attachmentId), { signal });
  },

  // ---- Approvals ----
  resolveApproval(
    approvalId: string,
    resolution: ResolveApprovalRequest | ApprovalResolution,
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/approvals/${encodeURIComponent(approvalId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({
          optionId: resolution.optionId,
          ...(resolution.inputValue !== undefined ? { inputValue: resolution.inputValue } : {}),
          ...(resolution.formAnswers !== undefined ? { formAnswers: resolution.formAnswers } : {}),
          ...(resolution.updatedInput !== undefined
            ? { updatedInput: resolution.updatedInput }
            : {}),
        }),
      },
    );
  },

  // ---- Harnesses ----
  async getHarnesses(checkUpdates = false): Promise<HarnessStatus[]> {
    const res = await requestJson<HarnessStatus[] | { harnesses: HarnessStatus[] }>(
      `/api/harnesses?checkUpdates=${checkUpdates ? 'true' : 'false'}`,
    );
    return Array.isArray(res) ? res : res.harnesses;
  },

  addHarness(name: string, command: string): Promise<{ harnesses: HarnessStatus[] }> {
    return requestJson('/api/harnesses/added', {
      method: 'POST',
      body: JSON.stringify({ name, command }),
    });
  },

  /** An added harness's provider: a provider's id, or null for none (going public, step 7d). */
  setHarnessProvider(
    harnessId: HarnessId,
    provider: string | null,
  ): Promise<{ harnesses: HarnessStatus[] }> {
    return requestJson(`/api/harnesses/added/${encodeURIComponent(harnessId)}/provider`, {
      method: 'PUT',
      body: JSON.stringify({ provider }),
    });
  },

  /** A harness's own sign-in (HARNESSES.md "Harness sign-in"): Log in, the pasted code, Cancel, Log out, Use. */
  harnessSignIn(
    harnessId: HarnessId,
    body:
      | { action: 'start' | 'cancel' | 'log-out' }
      | { action: 'code'; code: string }
      | { action: 'use'; use: boolean },
  ): Promise<{ harnesses: HarnessStatus[] }> {
    return requestJson(`/api/harnesses/${encodeURIComponent(harnessId)}/sign-in`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  /** Asks the harness for this model's effort levels; they arrive with its lists. */
  askModelEffort(harnessId: HarnessId, model: string): Promise<unknown> {
    return requestJson(`/api/harnesses/${encodeURIComponent(harnessId)}/model-effort`, {
      method: 'POST',
      body: JSON.stringify({ model }),
    });
  },

  /** A harness's own rules file (Pi's rules): its path and text (null: there is none yet). */
  harnessRulesFile(harnessId: HarnessId): Promise<{ path: string; text: string | null }> {
    return requestJson(`/api/harnesses/${encodeURIComponent(harnessId)}/rules-file`);
  },

  /** Saves the owner's edit of a harness's rules file, only over the text it was opened with (`base`). */
  saveHarnessRulesFile(
    harnessId: HarnessId,
    text: string,
    base: string | null,
  ): Promise<{ path: string; text: string | null }> {
    return requestJson(`/api/harnesses/${encodeURIComponent(harnessId)}/rules-file`, {
      method: 'PUT',
      body: JSON.stringify({ text, base }),
    });
  },

  removeHarness(harnessId: HarnessId): Promise<{ harnesses: HarnessStatus[] }> {
    return requestJson(`/api/harnesses/added/${encodeURIComponent(harnessId)}`, {
      method: 'DELETE',
    });
  },

  /** Starts dsh's own page when needed. */
  /** Where Preview's frame loads a page on Sink's own machine (it comes through Sink). */
  openPreview(url: string): Promise<{ url: string }> {
    return requestJson('/api/preview/open', { method: 'POST', body: JSON.stringify({ url }) });
  },

  openDsh(): Promise<{ url: string }> {
    return requestJson('/api/harnesses/dsh/open', { method: 'POST', body: '{}' });
  },

  installHarness(harnessId: HarnessId): Promise<HarnessUpdateResponse> {
    return requestJson<HarnessUpdateResponse>(
      `/api/harnesses/${encodeURIComponent(harnessId)}/install`,
      { method: 'POST' },
    );
  },

  uninstallHarness(harnessId: HarnessId): Promise<HarnessUpdateResponse> {
    return requestJson<HarnessUpdateResponse>(
      `/api/harnesses/${encodeURIComponent(harnessId)}/uninstall`,
      { method: 'POST' },
    );
  },

  updateHarness(harnessId: HarnessId, confirmed = false): Promise<HarnessUpdateResponse> {
    return requestJson<HarnessUpdateResponse>(
      `/api/harnesses/${encodeURIComponent(harnessId)}/update`,
      { method: 'POST', body: JSON.stringify({ confirmed }) },
    );
  },

  closeHarnessProcess(processId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/harnesses/processes/${encodeURIComponent(processId)}/close`,
      { method: 'POST' },
    );
  },

  // ---- Settings ----
  getSettings(): Promise<SinkSettings> {
    return requestJson<SinkSettings>('/api/settings');
  },

  async updateSettings(patch: UpdateSettingsRequest): Promise<SinkSettings> {
    const res = await requestJson<SinkSettings | { settings: SinkSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return 'settings' in res ? res.settings : res;
  },

  async resetSettings(): Promise<SinkSettings> {
    const res = await requestJson<SinkSettings | { settings: SinkSettings }>(
      '/api/settings/reset',
      { method: 'POST' },
    );
    return 'settings' in res ? res.settings : res;
  },

  // ---- Layout ----
  async saveLayout(
    layout: LayoutState,
    opts: { baseRevision: number; saveId: string; keepalive?: boolean },
  ): Promise<LayoutState> {
    try {
      const res = await requestJson<{ layout: LayoutState }>('/api/layout', {
        method: 'PUT',
        body: JSON.stringify({ layout, baseRevision: opts.baseRevision, saveId: opts.saveId }),
        keepalive: opts.keepalive,
      });
      return migrateLayoutState(res.layout).layout;
    } catch (err) {
      const newer =
        err instanceof ApiError && err.status === 409
          ? (err.body as { layout?: LayoutState } | null)?.layout
          : undefined;
      if (newer) throw new LayoutConflict(migrateLayoutState(newer).layout);
      throw err;
    }
  },

  resetLayout(): Promise<{ layout: LayoutState }> {
    return requestJson<{ layout: LayoutState }>('/api/layout/reset', {
      method: 'POST',
    });
  },

  // ---- Running Work & Stop All ----
  getRunningWork(): Promise<RunningWorkSummary> {
    return requestJson<RunningWorkSummary>('/api/running-work');
  },

  stopAllWork(): Promise<StopAllWorkResult> {
    return requestJson<StopAllWorkResult>('/api/stop-all', { method: 'POST' });
  },

  // ---- Files Panel ----
  getFilesPlaces(): Promise<FilesPlacesResponse> {
    return requestJson<FilesPlacesResponse>('/api/files/places');
  },

  // ---- File Explorer ----
  listFsTree(projectId: string, relPath = '', showHidden?: boolean): Promise<FileTreeResponse> {
    const qs = new URLSearchParams();
    if (relPath) qs.set('path', relPath);
    if (showHidden !== undefined) qs.set('showHidden', showHidden ? '1' : '0');
    const q = qs.toString();
    return requestJson<FileTreeResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/tree${q ? `?${q}` : ''}`,
    );
  },

  findFsFiles(projectId: string, query: string, showHidden?: boolean): Promise<FileFindResponse> {
    const qs = new URLSearchParams({ q: query });
    if (showHidden !== undefined) qs.set('showHidden', showHidden ? '1' : '0');
    return requestJson<FileFindResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/find?${qs.toString()}`,
    );
  },

  namedFiles(projectId: string, names: string[]): Promise<NamedFilesResponse> {
    return requestJson<NamedFilesResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/named`,
      { method: 'POST', body: JSON.stringify({ names }) },
    );
  },

  getFsMarks(projectId: string, paths: string[]): Promise<FileMarksResponse> {
    return requestJson<FileMarksResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/marks`,
      { method: 'POST', body: JSON.stringify({ paths }) },
    );
  },

  createFsEntry(
    projectId: string,
    parentPath: string,
    name: string,
    kind: 'file' | 'folder',
  ): Promise<{ path: string; name: string; isDirectory: boolean }> {
    return requestJson<{ path: string; name: string; isDirectory: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/create`,
      { method: 'POST', body: JSON.stringify({ parentPath, name, kind }) },
    );
  },

  renameFsEntry(
    projectId: string,
    relPath: string,
    newName: string,
  ): Promise<{ oldPath: string; newPath: string }> {
    return requestJson<{ oldPath: string; newPath: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/rename`,
      { method: 'POST', body: JSON.stringify({ path: relPath, newName }) },
    );
  },

  moveFsEntries(
    projectId: string,
    paths: string[],
    targetDir: string,
  ): Promise<{ moves: Array<{ from: string; to: string }> }> {
    return requestJson<{ moves: Array<{ from: string; to: string }> }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/move`,
      { method: 'POST', body: JSON.stringify({ paths, targetDir }) },
    );
  },

  copyFsEntries(
    projectId: string,
    paths: string[],
    targetDir: string,
  ): Promise<{ copies: Array<{ from: string; to: string }> }> {
    return requestJson<{ copies: Array<{ from: string; to: string }> }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/copy`,
      { method: 'POST', body: JSON.stringify({ paths, targetDir }) },
    );
  },

  deleteFsEntries(projectId: string, paths: string[]): Promise<{ deleted: string[] }> {
    return requestJson<{ deleted: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/delete`,
      { method: 'POST', body: JSON.stringify({ paths }) },
    );
  },

  /** Copies dropped files (and the files of dropped folders, with their paths) into a folder. */
  uploadFsFiles(
    projectId: string,
    targetDir: string,
    files: Array<File | { file: File; relativePath: string }>,
    emptyDirs: string[] = [],
  ): Promise<{ files: Array<{ name: string; path: string }> }> {
    const form = new FormData();
    // Fields first: the server reads them alongside the files.
    form.append('targetDir', targetDir);
    const list = files.map((f) => (f instanceof File ? { file: f, relativePath: f.name } : f));
    form.append('relPaths', JSON.stringify(list.map((f) => f.relativePath)));
    form.append('emptyDirs', JSON.stringify(emptyDirs));
    for (const f of list) {
      form.append('files', f.file, f.file.name);
    }
    return requestJson<{ files: Array<{ name: string; path: string }> }>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/upload`,
      { method: 'POST', body: form },
    );
  },

  getFsDownloadUrl(projectId: string, relPath: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/fs/download?path=${encodeURIComponent(relPath)}`;
  },

  getFsZipUrl(
    projectId: string,
    relPath: string,
    include: readonly string[],
    transferId?: string,
    paths?: readonly string[],
  ): string {
    const q = new URLSearchParams({ path: relPath });
    // A selection zip: every chosen item (the server zips them from the folder they share).
    for (const p of paths ?? []) q.append('paths', p);
    if (include.length > 0) q.set('include', include.join(','));
    if (transferId) q.set('transferId', transferId);
    return `/api/projects/${encodeURIComponent(projectId)}/fs/zip?${q.toString()}`;
  },

  // ---- Transfers ----
  finishUploadBatch(
    batchId: string,
    projectId: string,
    targetDir: string,
    emptyDirs: string[],
  ): Promise<{ folders: Array<{ name: string; path: string }> }> {
    return requestJson(`/api/upload-batches/${encodeURIComponent(batchId)}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, targetDir, emptyDirs }),
    });
  },

  listTransfers(): Promise<{ transfers: TransferEntry[] }> {
    return requestJson<{ transfers: TransferEntry[] }>('/api/transfers');
  },

  cancelTransfer(id: string): Promise<{ transfers: TransferEntry[] }> {
    return requestJson<{ transfers: TransferEntry[] }>(
      `/api/transfers/${encodeURIComponent(id)}/cancel`,
      {
        method: 'POST',
      },
    );
  },

  clearTransfer(id: string): Promise<{ transfers: TransferEntry[] }> {
    return requestJson<{ transfers: TransferEntry[] }>(`/api/transfers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  clearFinishedTransfers(): Promise<{ transfers: TransferEntry[] }> {
    return requestJson<{ transfers: TransferEntry[] }>('/api/transfers', { method: 'DELETE' });
  },

  getFsRawUrl(projectId: string, relPath: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/fs/raw?path=${encodeURIComponent(relPath)}`;
  },

  // ---- Code Editor ----
  readFsFile(
    projectId: string,
    relPath: string,
    opts?: { diff?: boolean },
  ): Promise<FileReadResponse> {
    const qs = new URLSearchParams({ path: relPath });
    if (opts?.diff) qs.set('diff', '1');
    return requestJson<FileReadResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/file?${qs.toString()}`,
    );
  },

  async writeFsFile(projectId: string, req: FileWriteRequest): Promise<FileWriteResponse> {
    try {
      return await requestJson<FileWriteResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/fs/file`,
        { method: 'PUT', body: JSON.stringify(req) },
      );
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.body &&
        typeof err.body === 'object'
      ) {
        return err.body as FileWriteResponse;
      }
      throw err;
    }
  },

  searchFsContent(
    projectId: string,
    query: string,
    opts?: { matchCase?: boolean; wholeWord?: boolean; regex?: boolean; showHidden?: boolean },
  ): Promise<ProjectSearchResponse> {
    const qs = new URLSearchParams({ q: query });
    if (opts?.matchCase) qs.set('matchCase', '1');
    if (opts?.wholeWord) qs.set('wholeWord', '1');
    if (opts?.regex) qs.set('regex', '1');
    if (opts?.showHidden !== undefined) qs.set('showHidden', opts.showHidden ? '1' : '0');
    return requestJson<ProjectSearchResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/fs/search?${qs.toString()}`,
    );
  },

  // ---- Git ----
  getGitStatus(projectId: string, opts?: { worktrees?: boolean }): Promise<GitStatusResponse> {
    const qs = opts?.worktrees ? '?worktrees=1' : '';
    return requestJson<GitStatusResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/git/status${qs}`,
    );
  },

  initGitRepo(projectId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/git/init`, {
      method: 'POST',
    });
  },

  stageGitFiles(
    projectId: string,
    /** `resolved`: a file of the project (not of the repository) whose conflicts were resolved in the Code Editor. */
    payload: { paths?: string[]; all?: boolean; resolved?: string },
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/stage`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  unstageGitFiles(
    projectId: string,
    payload: { paths?: string[]; all?: boolean },
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/unstage`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  commitGit(projectId: string, message: string): Promise<{ ok: boolean; output: string }> {
    return requestJson<{ ok: boolean; output: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/commit`,
      { method: 'POST', body: JSON.stringify({ message }) },
    );
  },

  discardGitFile(
    projectId: string,
    repoPath: string,
    untracked: boolean,
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/discard`,
      { method: 'POST', body: JSON.stringify({ repoPath, untracked }) },
    );
  },

  createGitBranch(projectId: string, name: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/branch/create`,
      { method: 'POST', body: JSON.stringify({ name }) },
    );
  },

  switchGitBranch(projectId: string, name: string, isRemote = false): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/branch/switch`,
      { method: 'POST', body: JSON.stringify({ name, isRemote }) },
    );
  },

  fetchGit(projectId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/fetch`,
      { method: 'POST' },
    );
  },

  pullGit(projectId: string): Promise<{ ok: boolean; conflicted: boolean; output: string }> {
    return requestJson<{ ok: boolean; conflicted: boolean; output: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/pull`,
      { method: 'POST' },
    );
  },

  pushGit(projectId: string, remote?: string): Promise<{ ok: boolean; output: string }> {
    return requestJson<{ ok: boolean; output: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/push`,
      { method: 'POST', body: JSON.stringify({ remote }) },
    );
  },

  mergeGitBranch(
    projectId: string,
    branch: string,
  ): Promise<{ ok: boolean; conflicted: boolean; output: string }> {
    return requestJson<{ ok: boolean; conflicted: boolean; output: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/merge`,
      { method: 'POST', body: JSON.stringify({ branch }) },
    );
  },

  abortGit(projectId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/abort`,
      { method: 'POST' },
    );
  },

  saveGitStash(projectId: string, message?: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/stash/save`,
      { method: 'POST', body: JSON.stringify({ message }) },
    );
  },

  applyGitStash(projectId: string, ref: string): Promise<{ ok: boolean; conflicted: boolean }> {
    return requestJson<{ ok: boolean; conflicted: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/stash/apply`,
      { method: 'POST', body: JSON.stringify({ ref }) },
    );
  },

  dropGitStash(projectId: string, ref: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/stash/drop`,
      { method: 'POST', body: JSON.stringify({ ref }) },
    );
  },

  addGitRemote(projectId: string, name: string, url: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/remotes/add`,
      { method: 'POST', body: JSON.stringify({ name, url }) },
    );
  },

  setGitRemoteUrl(projectId: string, name: string, url: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/remotes/set-url`,
      { method: 'POST', body: JSON.stringify({ name, url }) },
    );
  },

  removeGitRemote(projectId: string, name: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/remotes/remove`,
      { method: 'POST', body: JSON.stringify({ name }) },
    );
  },

  getGitHistory(projectId: string, limit = 50): Promise<{ commits: GitCommitSummary[] }> {
    return requestJson<{ commits: GitCommitSummary[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/history?limit=${limit}`,
    );
  },

  getGitCommitFiles(projectId: string, hash: string): Promise<{ files: GitCommitFile[] }> {
    return requestJson<{ files: GitCommitFile[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/commit-files?hash=${encodeURIComponent(hash)}`,
    );
  },

  getGitCommitFileView(
    projectId: string,
    hash: string,
    repoPath: string,
  ): Promise<GitCommitFileViewResponse> {
    const qs = new URLSearchParams({ hash, path: repoPath });
    return requestJson<GitCommitFileViewResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/git/commit-file?${qs.toString()}`,
    );
  },

  createGitWorktree(
    projectId: string,
    name: string,
  ): Promise<{ worktree: { path: string; branch: string; baseBranch: string } }> {
    return requestJson<{ worktree: { path: string; branch: string; baseBranch: string } }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/worktrees/create`,
      { method: 'POST', body: JSON.stringify({ name }) },
    );
  },

  mergeGitWorktree(
    projectId: string,
    wtPath: string,
    targetBranch?: string,
  ): Promise<{ ok: boolean; conflicted: boolean; targetBranch: string; branch: string }> {
    return requestJson<{ ok: boolean; conflicted: boolean; targetBranch: string; branch: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/worktrees/merge`,
      { method: 'POST', body: JSON.stringify({ path: wtPath, targetBranch }) },
    );
  },

  deleteGitWorktree(
    projectId: string,
    wtPath: string,
  ): Promise<{ ok: boolean; branchDeleted: boolean; branch: string | null }> {
    return requestJson<{ ok: boolean; branchDeleted: boolean; branch: string | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/worktrees/delete`,
      { method: 'POST', body: JSON.stringify({ path: wtPath }) },
    );
  },

  writeGitCommitMessage(projectId: string, model?: string): Promise<{ message: string }> {
    return requestJson<{ message: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/git/write-message`,
      { method: 'POST', body: JSON.stringify({ model }) },
    );
  },

  // ---- Terminal ----
  listTerminalShells(projectId?: string): Promise<{ shells: TerminalShellInfo[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return requestJson<{ shells: TerminalShellInfo[] }>(`/api/terminal/shells${qs}`);
  },

  createTerminalShell(params: {
    projectId: string | null;
    cols?: number;
    rows?: number;
  }): Promise<{ shell: TerminalShellInfo }> {
    return requestJson<{ shell: TerminalShellInfo }>('/api/terminal/shells', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  closeTerminalShell(shellId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/terminal/shells/${encodeURIComponent(shellId)}`, {
      method: 'DELETE',
    });
  },

  stopAllTerminalShells(): Promise<{ ok: boolean; closed: number }> {
    return requestJson<{ ok: boolean; closed: number }>('/api/terminal/stop-all', {
      method: 'POST',
    });
  },

  // ---- Run, Test & Running Processes ----
  getProjectCommands(
    projectId: string,
    opts?: { discover?: boolean },
  ): Promise<{ config: ProjectCommandsConfig; discovered: DiscoveredCommand[] }> {
    const qs = opts?.discover ? '?discover=1' : '';
    return requestJson<{ config: ProjectCommandsConfig; discovered: DiscoveredCommand[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/commands${qs}`,
    );
  },

  saveProjectRunCommands(
    projectId: string,
    commands: SavedRunCommand[],
  ): Promise<{ config: ProjectCommandsConfig }> {
    return requestJson<{ config: ProjectCommandsConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/commands/run`,
      { method: 'PUT', body: JSON.stringify({ commands }) },
    );
  },

  saveProjectTestCommand(
    projectId: string,
    command: string | null,
  ): Promise<{ config: ProjectCommandsConfig }> {
    return requestJson<{ config: ProjectCommandsConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/commands/test`,
      { method: 'PUT', body: JSON.stringify({ command }) },
    );
  },

  listRunExecutions(projectId?: string): Promise<{ executions: RunExecutionInfo[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return requestJson<{ executions: RunExecutionInfo[] }>(`/api/run/executions${qs}`);
  },

  startRun(payload: {
    projectId: string;
    command: string;
    label?: string;
    commandId?: string;
  }): Promise<{ execution: RunExecutionInfo; alreadyRunning: boolean }> {
    return requestJson<{ execution: RunExecutionInfo; alreadyRunning: boolean }>('/api/run/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getRunOutput(runId: string): Promise<{ output: string }> {
    return requestJson<{ output: string }>(`/api/run/${encodeURIComponent(runId)}/output`);
  },

  stopRun(runId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/run/${encodeURIComponent(runId)}/stop`, {
      method: 'POST',
    });
  },

  restartRun(runId: string): Promise<{ execution: RunExecutionInfo }> {
    return requestJson<{ execution: RunExecutionInfo }>(
      `/api/run/${encodeURIComponent(runId)}/restart`,
      { method: 'POST' },
    );
  },

  dismissRun(runId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/run/${encodeURIComponent(runId)}`, {
      method: 'DELETE',
    });
  },

  stopAllRuns(): Promise<{ ok: boolean; stopped: number }> {
    return requestJson<{ ok: boolean; stopped: number }>('/api/run/stop-all', { method: 'POST' });
  },

  getTestExecution(
    projectId: string,
  ): Promise<{ execution: TestExecutionInfo | null; output: string }> {
    return requestJson<{ execution: TestExecutionInfo | null; output: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/test`,
    );
  },

  startTest(projectId: string, command?: string): Promise<{ execution: TestExecutionInfo }> {
    return requestJson<{ execution: TestExecutionInfo }>(
      `/api/projects/${encodeURIComponent(projectId)}/test/start`,
      { method: 'POST', body: JSON.stringify({ command }) },
    );
  },

  stopTest(projectId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/test/stop`,
      { method: 'POST' },
    );
  },

  stopAllTests(): Promise<{ ok: boolean; stopped: number }> {
    return requestJson<{ ok: boolean; stopped: number }>('/api/test/stop-all', { method: 'POST' });
  },

  listRunningProcesses(): Promise<{ processes: RunningProcessEntry[] }> {
    return requestJson<{ processes: RunningProcessEntry[] }>('/api/processes');
  },

  stopRunningProcess(
    stopKind: RunningProcessEntry['stopKind'],
    targetId: string,
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>('/api/processes/stop', {
      method: 'POST',
      body: JSON.stringify({ stopKind, targetId }),
    });
  },

  // ---- Usage ----
  getUsage(): Promise<UsageSummaryResponse> {
    return requestJson<UsageSummaryResponse>('/api/usage');
  },

  /** Asks running chats where their plans' limits stand (the Usage Panel opening, or its Refresh), then the usage. */
  refreshUsage(): Promise<UsageSummaryResponse> {
    return requestJson<UsageSummaryResponse>('/api/usage/refresh', { method: 'POST' });
  },

  // ---- Diagnostics ----
  getDiagnostics(): Promise<DiagnosticsReport> {
    return requestJson<DiagnosticsReport>('/api/diagnostics');
  },

  /** Load theme (APP-BASICS.md "Themes"): the server reads the file and says what is wrong with it. */
  loadTheme(text: string): Promise<{ themes: SinkTheme[]; theme: SinkTheme; replaced: boolean }> {
    return requestJson('/api/themes', { method: 'POST', body: JSON.stringify({ text }) });
  },

  removeTheme(name: string): Promise<{ themes: SinkTheme[] }> {
    return requestJson(`/api/themes/${encodeURIComponent(name)}`, { method: 'DELETE' });
  },

  /** Settings → Network: the internet gateway and the addresses it lets agents reach. */
  getNetwork(): Promise<NetworkStatus> {
    return requestJson<NetworkStatus>('/api/network');
  },

  saveNetwork(allowed: string[]): Promise<NetworkStatus> {
    return requestJson('/api/network', { method: 'PUT', body: JSON.stringify({ allowed }) });
  },

  /** Settings → Workspace: the system packages of the agents' box. */
  getSystemPackages(): Promise<SystemPackagesStatus> {
    return requestJson<SystemPackagesStatus>('/api/system-packages');
  },

  /** Restarts the agents' box; how it goes comes as `agents_box_updated`. */
  restartWorkspace(): Promise<AgentsBoxStatus> {
    return requestJson<AgentsBoxStatus>('/api/workspace/restart', { method: 'POST' });
  },

  /** Answers a program asked for outside a chat; the questions left come as `package_questions_updated`. */
  async answerPackageQuestion(id: string, allow: boolean): Promise<void> {
    await requestJson(`/api/package-questions/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: JSON.stringify({ allow }),
    });
  },

  /** A change of Sink's look an agent asked for: the answer to a question from outside a chat, or Undo of the last. */
  async answerSettingAsk(
    which: 'questions' | 'undo',
    id: string,
    answer: { allow: boolean | null } | { undo: boolean },
  ): Promise<void> {
    const body = JSON.stringify(answer);
    await requestJson(`/api/setting-${which}/${encodeURIComponent(id)}`, { method: 'POST', body });
  },

  /** One change at a time, so two open Settings can't undo each other's. */
  changeSystemPackages(
    action: 'add' | 'remove' | 'retry',
    name: string,
  ): Promise<SystemPackagesStatus> {
    return requestJson(`/api/system-packages/${action}`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  /** Settings → Storage: works out every item's size now (only while the section is shown). */
  getStorage(): Promise<StorageReport> {
    return requestJson<StorageReport>('/api/storage');
  },

  deleteStorageItem(id: string): Promise<{ ok: boolean; report: StorageReport }> {
    return requestJson('/api/storage/delete', { method: 'POST', body: JSON.stringify({ id }) });
  },

  // Settings → Providers (PROVIDERS.md). Keys stay on the server: the list only says whether a provider has one.
  listProviders(): Promise<{ providers: ProviderView[] }> {
    return requestJson('/api/providers');
  },

  addProvider(
    req: SaveProviderRequest,
  ): Promise<{ provider: ProviderView; providers: ProviderView[] }> {
    return requestJson('/api/providers', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Answers 409 with code `ask_keep_key` when the address changed and Sink has a key: send again with keepKey. */
  updateProvider(
    id: string,
    req: SaveProviderRequest,
  ): Promise<{ provider: ProviderView; providers: ProviderView[] }> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(req),
    });
  },

  removeProvider(id: string): Promise<{ providers: ProviderView[] }> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  moveProvider(id: string, toIndex: number): Promise<{ providers: ProviderView[] }> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}/move`, {
      method: 'POST',
      body: JSON.stringify({ toIndex }),
    });
  },

  /** The show button: the key Sink keeps for a provider. */
  getProviderKey(id: string): Promise<{ key: string | null }> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}/key`);
  },

  checkProvider(id: string): Promise<ProviderCheck> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}/check`);
  },

  /** The latest check of every provider, with its models; `fresh` checks again what is older than half a minute. */
  providerModels(fresh = false): Promise<{ checks: ProviderCheck[] }> {
    return requestJson(`/api/providers/models${fresh ? '?fresh=1' : ''}`);
  },

  /**
   * Settings → Models: one model's own settings (a number null = the provider's number; Thinks, Levels or Sees images
   * null = not set); `limits: null` is Reset.
   */
  setProviderModelLimits(
    id: string,
    model: string,
    limits: ModelSettingsPatch | null,
  ): Promise<{ provider: ProviderView; providers: ProviderView[] }> {
    return requestJson(`/api/providers/${encodeURIComponent(id)}/model-limits`, {
      method: 'PUT',
      body: JSON.stringify({ model, limits }),
    });
  },

  /** Import settings as one request: the server checks it whole before it saves anything (SETTINGS.md). */
  importSettings(req: ImportSettingsRequest): Promise<SinkSettings> {
    return requestJson('/api/settings/import', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Server Stats: an own server's live numbers, from its standard addresses (LOCAL-MODELS.md). */
  serverNumbers(id: string, about = false): Promise<ServerNumbers> {
    return requestJson(
      `/api/providers/${encodeURIComponent(id)}/numbers${about ? '?about=1' : ''}`,
    );
  },
};
