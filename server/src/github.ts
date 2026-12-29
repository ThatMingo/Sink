import crypto from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Committer } from './agents/committer.js';
import { writeFileAtomic } from './fs-utils.js';
import { StoreError } from './store.js';

export interface GitHubStatus {
  configured: boolean;
  account: string | null;
  /** Where Sink has its GitHub App from: the server's settings (which win), or its own folder. */
  app: 'server' | 'saved' | null;
  /** The saved App's name in GitHub's addresses. */
  appSlug?: string;
}

/** GitHub's form for a new App: the browser posts `manifest` to `url`, and GitHub shows it filled in. */
export interface GitHubAppForm {
  url: string;
  manifest: string;
}

export interface GitHubAppConfiguration {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
}

/** A GitHub App that Sink keeps itself, with its name in GitHub's addresses (`github.com/apps/<slug>`). */
export interface SavedGitHubApp extends GitHubAppConfiguration {
  slug: string;
}

interface PendingLogin {
  username: string;
  verifier: string;
  expires: number;
}

interface PendingApp {
  username: string;
  callbackUrl: string;
  expires: number;
}

interface StoredLogin {
  account: string;
  /** The account's number and the name on its profile. Not in a login from before Sink kept them. */
  id?: number;
  name?: string;
  token: string;
  refreshToken?: string;
  expires?: number;
}

type Fetch = typeof globalThis.fetch;

const CALLBACK_PATH = '/api/github/callback';
/** GitHub's own limit for finishing a new App. */
const NEW_APP_MS = 60 * 60_000;

/** The three parts of a GitHub App, when they are all there and the callback address is Sink's own. */
function checkedConfiguration(
  clientId: unknown,
  clientSecret: unknown,
  callback: unknown,
): GitHubAppConfiguration | null {
  if (typeof clientId !== 'string' || typeof clientSecret !== 'string') return null;
  if (typeof callback !== 'string' || !clientId.trim() || !clientSecret.trim()) return null;
  try {
    const url = new URL(callback.trim());
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== CALLBACK_PATH ||
      url.search ||
      url.hash
    )
      return null;
    return {
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim(),
      callbackUrl: url.href,
    };
  } catch {
    return null;
  }
}

/** The GitHub App from the server's settings (the three SINK_GITHUB variables). */
export function gitHubConfiguration(): GitHubAppConfiguration | null {
  return checkedConfiguration(
    process.env.SINK_GITHUB_CLIENT_ID,
    process.env.SINK_GITHUB_CLIENT_SECRET,
    process.env.SINK_GITHUB_CALLBACK_URL,
  );
}

/** The GitHub App Sink keeps in its own folder, which agents can't read, so nothing has to be redeployed. */
export class GitHubAppFile {
  private readonly file: string;

  constructor(
    dataDir: string,
    private readonly report: (message: string) => void = () => undefined,
  ) {
    this.file = path.join(dataDir, 'github-app.json');
  }

  read(): SavedGitHubApp | null {
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.report('Could not read the saved GitHub App.');
      return null;
    }
    try {
      const saved = JSON.parse(text) as Partial<Record<keyof SavedGitHubApp, unknown>> | null;
      const app = checkedConfiguration(saved?.clientId, saved?.clientSecret, saved?.callbackUrl);
      if (app && isAppSlug(saved?.slug)) return { ...app, slug: saved.slug };
    } catch {
      // Reported below, without the file's text: it holds the secret.
    }
    this.report('The saved GitHub App is damaged. Set up GitHub again in Settings → General.');
    return null;
  }

  write(app: SavedGitHubApp): void {
    writeFileAtomic(this.file, JSON.stringify(app, null, 2) + '\n', { mode: 0o600 });
  }

  async remove(): Promise<void> {
    await fs.rm(this.file, { force: true });
  }
}

function isAppSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z\d][a-z\d-]{0,99}$/i.test(value);
}

export function githubRepository(url: string): string | null {
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z\d-]+)\/([\w.-]+?)?(?:\.git)?\/?$/i.exec(
      url.trim(),
    );
  if (!match?.[2] || match[2] === '.' || match[2] === '..') return null;
  return (match[1] + '/' + match[2]).toLowerCase();
}

/** What a login is locked with: the App's own secret, so a login only opens with the App it was made with. */
function loginKey(config: GitHubAppConfiguration): Buffer {
  return crypto
    .createHash('sha256')
    .update('Sink GitHub login')
    .update(config.clientSecret)
    .digest();
}

export class GitHubService {
  private readonly pending = new Map<string, PendingLogin>();
  private readonly refreshes = new Map<string, Promise<StoredLogin>>();
  /** The App in use now. Another object means another App, also with the same words in it. */
  private config: GitHubAppConfiguration | SavedGitHubApp | null;
  private readonly pendingApps = new Map<string, PendingApp>();
  private source: GitHubStatus['app'];
  /** Called when someone logged in or out. */
  onLogins: (() => void) | null = null;

  /** `config` comes from the server's settings and wins; without it, Sink uses the App in its own folder. */
  constructor(
    private readonly directory: string,
    config: GitHubAppConfiguration | null,
    private readonly request: Fetch = fetch,
    private readonly appFile?: GitHubAppFile,
  ) {
    this.config = config ?? appFile?.read() ?? null;
    this.source = config ? 'server' : this.config ? 'saved' : null;
  }

  private requireConfig(): GitHubAppConfiguration {
    if (!this.config) throw new StoreError('Set up GitHub in Settings → General first.', 503);
    return this.config;
  }

  /** Keeps an App in Sink's folder and uses it at once. A login belongs to the App it was made with, so all end. */
  async saveApp(app: SavedGitHubApp): Promise<void> {
    const config = checkedConfiguration(app.clientId, app.clientSecret, app.callbackUrl);
    if (!config || !isAppSlug(app.slug))
      throw new StoreError('GitHub did not return a complete App.', 502);
    const saved = { ...config, slug: app.slug };
    this.requireOwnApp().write(saved);
    await this.useApp(saved);
  }

  /** Forgets the App in Sink's folder, with every login made with it. The App itself stays on GitHub. */
  async removeApp(): Promise<void> {
    await this.requireOwnApp().remove();
    await this.useApp(null);
  }

  /**
   * GitHub's form for the user's own App, filled in (GitHub's "manifest flow"). `origin` is the address the user has
   * Sink open at. GitHub sends the browser back to `/api/github/app/created` with a code, and after the App is
   * installed to `/api/github/app/installed`.
   */
  startApp(username: string, origin: string): GitHubAppForm {
    this.requireNoApp();
    const base = URL.canParse(origin) ? new URL(origin).origin : '';
    if (!/^https?:/.test(base))
      throw new StoreError('Open Sink in your browser to set up GitHub.', 400);
    const now = Date.now();
    for (const [state, app] of this.pendingApps)
      if (app.expires <= now || app.username === username) this.pendingApps.delete(state);
    const state = crypto.randomBytes(32).toString('base64url');
    const callbackUrl = base + CALLBACK_PATH;
    this.pendingApps.set(state, { username, callbackUrl, expires: now + NEW_APP_MS });
    return {
      url: 'https://github.com/settings/apps/new?state=' + state,
      manifest: JSON.stringify({
        // App names are unique on all of GitHub. The user can change it in the form.
        name: 'Sink ' + crypto.randomBytes(4).toString('hex'),
        url: base,
        redirect_url: base + '/api/github/app/created',
        callback_urls: [callbackUrl],
        setup_url: base + '/api/github/app/installed',
        // GitHub asks for an address even though webhooks are off. This one is reserved for examples (RFC 2606).
        hook_attributes: { url: 'https://example.com/', active: false },
        public: false,
        // Sink starts the login itself, with its own check that the answer belongs to it.
        request_oauth_on_install: false,
        default_events: [],
        default_permissions: {
          contents: 'write',
          repository_creation: 'write',
          workflows: 'write',
        },
      }),
    };
  }

  /** Gets the new App from GitHub and keeps it. Returns the address where the user installs it. */
  async completeApp(username: string, state: string, code: string): Promise<string> {
    const pending = this.pendingApps.get(state);
    if (!pending || pending.username !== username || pending.expires <= Date.now() || !code)
      throw new StoreError('This GitHub setup expired or belongs to another browser session.', 400);
    this.pendingApps.delete(state);
    this.requireNoApp();
    const response = await this.request(
      'https://api.github.com/app-manifests/' + encodeURIComponent(code) + '/conversions',
      {
        method: 'POST',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Sink' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new StoreError('GitHub refused to hand over the new App.', 502);
    // The private key (`pem`) that comes along opens every repository of the App. Sink doesn't need it: it is dropped
    // here, never kept or logged.
    const app = (await response.json()) as {
      client_id?: string;
      client_secret?: string;
      slug?: string;
    };
    // Another browser may have finished its setup meanwhile.
    this.requireNoApp();
    await this.saveApp({
      clientId: app.client_id ?? '',
      clientSecret: app.client_secret ?? '',
      callbackUrl: pending.callbackUrl,
      slug: app.slug ?? '',
    });
    return 'https://github.com/apps/' + app.slug + '/installations/new';
  }

  private requireNoApp(): void {
    this.requireOwnApp();
    if (this.config) throw new StoreError('Sink already has a GitHub App. Remove it first.', 409);
  }

  private requireOwnApp(): GitHubAppFile {
    if (this.source === 'server')
      throw new StoreError("The GitHub App is set in the server's settings. Change it there.", 409);
    if (!this.appFile) throw new StoreError('Sink has no place to keep a GitHub App.', 503);
    return this.appFile;
  }

  private async useApp(config: SavedGitHubApp | null): Promise<void> {
    // From here on, `save` refuses a login that was still under way with the App before.
    this.config = config;
    this.source = config ? 'saved' : null;
    this.pending.clear();
    this.pendingApps.clear();
    this.refreshes.clear();
    await fs.rm(this.directory, { recursive: true, force: true });
    this.onLogins?.();
  }

  private file(username: string): string {
    return path.join(this.directory, Buffer.from(username).toString('base64url') + '.json');
  }

  private async read(username: string): Promise<StoredLogin | null> {
    if (!this.config) return null;
    const key = loginKey(this.config);
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(this.file(username));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new StoreError('Could not read the GitHub login.', 500);
    }

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(username));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'),
      );
    } catch {
      return null;
    }
  }

  /** `config` is the App the login was made with. */
  private save(username: string, login: StoredLogin, config: GitHubAppConfiguration): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', loginKey(config), iv);
    cipher.setAAD(Buffer.from(username));
    const body = Buffer.concat([cipher.update(JSON.stringify(login), 'utf8'), cipher.final()]);
    // Nothing waits between this check and the write, so no login is left behind for an App that is gone.
    if (this.config !== config)
      throw new StoreError('The GitHub App changed. Log in to GitHub again.', 409);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file(username), Buffer.concat([iv, cipher.getAuthTag(), body]), {
      mode: 0o600,
    });
  }

  async status(username: string): Promise<GitHubStatus> {
    const login = await this.read(username);
    return {
      configured: this.config !== null,
      account: login?.account ?? null,
      app: this.source,
      ...(this.config && 'slug' in this.config ? { appSlug: this.config.slug } : {}),
    };
  }

  start(username: string): string {
    const config = this.requireConfig();
    const now = Date.now();
    for (const [state, login] of this.pending) {
      if (login.expires <= now || login.username === username) this.pending.delete(state);
    }
    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    this.pending.set(state, { username, verifier, expires: now + 10 * 60_000 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      state,
      code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    }).toString();
    return url.href;
  }

  private async exchange(
    config: GitHubAppConfiguration,
    fields: Record<string, string>,
  ): Promise<{
    token: string;
    refreshToken?: string;
    expires?: number;
  }> {
    const response = await this.request('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        ...fields,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    const result = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!response.ok || !result.access_token)
      throw new StoreError('GitHub refused the login. Log in to GitHub again.', 403);
    return {
      token: result.access_token,
      refreshToken: result.refresh_token,
      expires: result.expires_in ? Date.now() + result.expires_in * 1000 : undefined,
    };
  }

  async complete(username: string, state: string, code: string): Promise<void> {
    const config = this.requireConfig();
    const pending = this.pending.get(state);
    if (!pending || pending.username !== username || pending.expires <= Date.now() || !code) {
      throw new StoreError('This GitHub login expired or belongs to another browser session.', 400);
    }
    this.pending.delete(state);
    const credential = await this.exchange(config, {
      code,
      redirect_uri: config.callbackUrl,
      code_verifier: pending.verifier,
    });
    this.save(username, { ...credential, ...(await this.account(credential.token)) }, config);
    this.onLogins?.();
  }

  /** Who a login is, as GitHub says. */
  private async account(token: string): Promise<Pick<StoredLogin, 'account' | 'id' | 'name'>> {
    const user = await this.api<{ login: string; id?: number; name?: string | null }>(
      token,
      '/user',
    );
    if (!user.login) throw new StoreError('GitHub did not return an account name.', 502);
    return {
      account: user.login,
      ...(Number.isSafeInteger(user.id) ? { id: user.id } : {}),
      ...(user.name?.trim() ? { name: user.name.trim() } : {}),
    };
  }

  /**
   * Whose commits the agents' box makes: the one GitHub login there is. Null without one, and when several of Sink's
   * users have one: a commit must not carry someone else's name. The address is the one GitHub itself gives every
   * account for this, so nobody's real address is shown.
   */
  async committer(usernames: readonly string[]): Promise<Committer | null> {
    const found: Array<[string, StoredLogin]> = [];
    for (const username of usernames) {
      const login = await this.read(username);
      if (login) found.push([username, login]);
    }
    if (found.length !== 1) return null;
    const [username, saved] = found[0];
    let who: Pick<StoredLogin, 'account' | 'id' | 'name'> = saved;
    if (saved.id === undefined) {
      const config = this.requireConfig();
      const login = await this.login(username);
      who = await this.account(login.token);
      // Not over a login that ended or changed meanwhile.
      if ((await this.read(username))?.token === login.token)
        this.save(username, { ...login, ...who }, config);
    }
    if (who.id === undefined) return null;
    return {
      name: who.name ?? who.account,
      email: `${who.id}+${who.account}@users.noreply.github.com`,
    };
  }

  async remove(username: string): Promise<void> {
    for (const [state, login] of this.pending)
      if (login.username === username) this.pending.delete(state);
    await this.refreshes.get(username)?.catch(() => undefined);
    await fs.rm(this.file(username), { force: true });
    this.onLogins?.();
  }

  private async login(username: string): Promise<StoredLogin> {
    const config = this.requireConfig();
    const existing = await this.read(username);
    if (!existing) throw new StoreError('Log in to GitHub in Settings → General.', 403);
    if (!existing.expires || existing.expires > Date.now() + 30_000) return existing;
    const pending = this.refreshes.get(username);
    if (pending) return pending;
    const refresh = (async () => {
      if (!existing.refreshToken)
        throw new StoreError('Log in to GitHub again in Settings → General.', 403);
      const refreshed = await this.exchange(config, {
        grant_type: 'refresh_token',
        refresh_token: existing.refreshToken,
      });
      const { account, id, name } = existing;
      const login = { ...refreshed, account, id, name };
      this.save(username, login, config);
      return login;
    })();
    this.refreshes.set(username, refresh);
    try {
      return await refresh;
    } finally {
      if (this.refreshes.get(username) === refresh) this.refreshes.delete(username);
    }
  }

  private async api<T>(token: string, endpoint: string, body?: object): Promise<T> {
    const response = await this.request('https://api.github.com' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Sink',
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    const result = (await response.json()) as T & {
      message?: string;
      errors?: Array<{ message?: string }>;
    };
    if (!response.ok) {
      const detail = Array.isArray(result.errors)
        ? result.errors
            .map((error) => error.message)
            .filter(Boolean)
            .join(' ')
        : '';
      const message = [result.message, detail].filter(Boolean).join(' ');
      throw new StoreError(
        message.replaceAll(token, '[redacted]') || 'GitHub refused the request.',
        response.status === 401 ? 403 : response.status,
      );
    }
    return result;
  }

  async tokenForGit(username: string): Promise<string | null> {
    if (!(await this.read(username))) return null;
    return (await this.login(username)).token;
  }

  async createRepository(username: string, name: string, isPrivate: boolean): Promise<string> {
    if (!/^[\w.-]{1,100}$/.test(name) || name === '.' || name === '..') {
      throw new StoreError(
        'Enter a GitHub repository name using letters, numbers, periods, underscores, or hyphens.',
        400,
      );
    }
    const login = await this.login(username);
    const result = await this.api<{ clone_url: string }>(login.token, '/user/repos', {
      name,
      private: isPrivate,
      auto_init: false,
    });
    if (
      !result.clone_url?.startsWith('https://github.com/') ||
      !githubRepository(result.clone_url)
    ) {
      throw new StoreError('GitHub did not return a valid repository address.', 502);
    }
    return result.clone_url;
  }
}
