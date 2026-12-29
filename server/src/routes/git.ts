// Git: status, history, branches, worktrees, remotes and GitHub.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import type { GitStatusResponse, SaveDraftRequest } from '@sink/shared';
import {
  abortGitOperation,
  addGitRemote,
  applyGitStash,
  commitGitChanges,
  createGitBranch,
  discardGitFile,
  dropGitStash,
  fetchGit,
  generateCommitMessageViaLiteLLM,
  getGitCommitFiles,
  getGitCommitFileView,
  getGitHistory,
  getGitStatus,
  initGitRepository,
  mergeGitBranch,
  pullGit,
  pushGit,
  removeGitRemote,
  saveGitStash,
  setGitRemoteUrl,
  stageGitFiles,
  stageResolvedFile,
  switchGitBranch,
  unstageGitFiles,
  listGitRemotes,
} from '../git-panel.js';
import { cloneRepository } from '../git-clone.js';
import { createGitWorktree, deleteGitWorktree, mergeGitWorktree } from '../git-worktrees.js';
import { fits } from '../agent-remotes.js';
import { githubGitRemotes, lacksGitHubLogin, withGitHubTransport } from '../github-git.js';
import { githubRepository } from '../github.js';
import { StoreError } from '../store.js';
import { isWorkspaceCallError } from '../workspace/errors.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerGitRoutes(router: Router, ctx: RouteContext): void {
  const { store, litellm, sessionManager, broadcast, github, getProjectOrThrow, worktreeStore } =
    ctx;
  const { agentRemotes } = ctx;

  // ---- Clone: a new project from a repository's address ----

  // The answer comes in lines while Git works, how far it is and at last the project or what went wrong. A big
  // repository takes minutes, and a browser gives up on an answer that stays silent that long.
  router.post(
    '/projects/clone',
    asyncRoute(async (req, res) => {
      const { url, name } = (req.body ?? {}) as { url?: unknown; name?: unknown };
      if (typeof url !== 'string' || typeof name !== 'string')
        throw new StoreError('Enter an address and a folder name.', 400);
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      let progress = '';
      const say = (line: object) => {
        if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(line) + '\n');
      };
      say({ progress });
      const beat = setInterval(() => say({ progress }), 1_000);
      try {
        const project = await cloneRepository(store, {
          url,
          name,
          githubToken: () => github.tokenForGit(req.user!.username),
          signal: gone.signal,
          onProgress: (text) => (progress = text),
        });
        // The user brought this repository in, so agents may use it at once, as after Add remote (GIT.md "GitHub"). For
        // an address that isn't on GitHub this does nothing.
        agentRemotes.allow(project.id, 'origin', url.trim(), req.user!.username);
        broadcast({ type: 'projects_updated', projects: store.listProjects() });
        void sessionManager.refreshProjectSessions(project.id);
        say({ project });
      } catch (err) {
        if (!(err instanceof StoreError) && !isWorkspaceCallError(err))
          store.recordError('git', err instanceof Error ? err.message : 'Clone failed');
        say({ error: err instanceof Error ? err.message : 'Clone failed.' });
      } finally {
        clearInterval(beat);
        res.end();
      }
    }),
  );

  // ---- Git Module endpoints ----

  router.get(
    '/projects/:id/git/status',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const includeWorktrees = parseBoolParam(req.query.worktrees);
      const status = await getGitStatus(project.path, {
        includeWorktrees,
        worktreeStore,
        store,
        foldersAtWork: sessionManager.foldersAtWork(),
        agentWorkingInFolder: sessionManager.hasActiveWorkInProject(project.id),
      });
      for (const remote of status.remotes) {
        if (![remote.fetchUrl, remote.pushUrl].some(githubRepository)) continue;
        const entry = agentRemotes.find(project.id, remote.name);
        remote.agents = entry !== undefined && fits(entry, remote);
      }
      res.json(status);
    }),
  );

  router.post(
    '/projects/:id/git/init',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      await initGitRepository(project.path);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/stage',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown; all?: unknown; resolved?: unknown };
      const paths =
        body.all === true
          ? 'all'
          : Array.isArray(body.paths)
            ? body.paths.filter((p): p is string => typeof p === 'string')
            : [];
      if (typeof body.resolved === 'string') await stageResolvedFile(project.path, body.resolved);
      else await stageGitFiles(project.path, paths);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/unstage',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { paths?: unknown; all?: unknown };
      const paths =
        body.all === true
          ? 'all'
          : Array.isArray(body.paths)
            ? body.paths.filter((p): p is string => typeof p === 'string')
            : [];
      await unstageGitFiles(project.path, paths);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/commit',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { message?: unknown };
      const output = await commitGitChanges(
        project.path,
        typeof body.message === 'string' ? body.message : '',
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true, output });
    }),
  );

  router.post(
    '/projects/:id/git/discard',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { repoPath?: unknown; untracked?: unknown };
      const repoPath = typeof body.repoPath === 'string' ? body.repoPath : '';
      await discardGitFile(project.path, repoPath, body.untracked === true);
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [repoPath] });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/branch/create',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown };
      await createGitBranch(project.path, typeof body.name === 'string' ? body.name : '');
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/branch/switch',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown; isRemote?: unknown };
      await switchGitBranch(
        project.path,
        typeof body.name === 'string' ? body.name : '',
        body.isRemote === true,
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true });
    }),
  );

  /**
   * Runs Fetch, Pull or Push with the user's GitHub login, for the agent remotes only (GIT.md, "GitHub"). Agents can
   * write the project's Git settings and hooks, so any other remote there may be theirs: it goes on without the login.
   */
  async function runGitNetworkAction<T>(
    project: { id: string; path: string },
    username: string,
    /** Whether the action failed at this remote, going by Git's own message. */
    failedAt: (remote: string, message: string, status: GitStatusResponse) => boolean,
    action: (env?: Record<string, string>) => Promise<T>,
  ): Promise<T> {
    const status = await getGitStatus(project.path);
    const onGitHub = status.remotes.filter((r) => [r.fetchUrl, r.pushUrl].some(githubRepository));
    if (!onGitHub.length) return action();
    const token = await github.tokenForGit(username);
    if (!token) return action();
    const allowed = onGitHub.filter((remote) => {
      const entry = agentRemotes.find(project.id, remote.name);
      return entry !== undefined && fits(entry, remote);
    });
    try {
      if (!allowed.length) return await action();
      const addresses = allowed.flatMap((remote) => [remote.fetchUrl, remote.pushUrl]);
      return await withGitHubTransport(githubGitRemotes(addresses), token, action);
    } catch (err) {
      if (!(err instanceof StoreError) || !lacksGitHubLogin(err.message)) throw err;
      const { message } = err;
      const names = onGitHub
        .filter((r) => !allowed.includes(r) && failedAt(r.name, message, status))
        .map((r) => `"${r.name}"`);
      if (!names.length) throw err;
      throw new StoreError(
        `Sink doesn't use your GitHub login for ${names.join(', ')} yet. To change that, press Allow agents under Remotes in the Git Panel. Agents may then use it too.\n\n${message}`,
        400,
      );
    }
  }

  router.post(
    '/projects/:id/git/fetch',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      await runGitNetworkAction(
        project,
        req.user!.username,
        // Git names the remote only when there are more.
        (remote, message, { remotes }) =>
          remotes.length === 1 || message.split('\n').includes(`error: could not fetch ${remote}`),
        (env) => fetchGit(project.path, env),
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/pull',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const result = await runGitNetworkAction(
        project,
        req.user!.username,
        (remote, _message, { upstream }) => !!upstream?.startsWith(remote + '/'),
        (env) => pullGit(project.path, env),
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/projects/:id/git/push',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { remote?: unknown };
      const chosen = typeof body.remote === 'string' ? body.remote : undefined;
      const output = await runGitNetworkAction(
        project,
        req.user!.username,
        (remote, _message, { upstream }) =>
          upstream ? upstream.startsWith(remote + '/') : remote === chosen,
        (env) => pushGit(project.path, chosen, env),
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true, output });
    }),
  );

  router.post(
    '/projects/:id/git/merge',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { branch?: unknown };
      const result = await mergeGitBranch(
        project.path,
        typeof body.branch === 'string' ? body.branch : '',
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/projects/:id/git/abort',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      await abortGitOperation(project.path);
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/stash/save',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { message?: unknown };
      await saveGitStash(project.path, typeof body.message === 'string' ? body.message : undefined);
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/stash/apply',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { ref?: unknown };
      const result = await applyGitStash(
        project.path,
        typeof body.ref === 'string' ? body.ref : 'stash@{0}',
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/projects/:id/git/stash/drop',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { ref?: unknown };
      await dropGitStash(project.path, typeof body.ref === 'string' ? body.ref : 'stash@{0}');
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/remotes/add',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown; url?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      await addGitRemote(project.path, name, url);
      agentRemotes.allow(project.id, name, url, req.user!.username);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/remotes/github',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const { remote, repository, private: isPrivate } = req.body ?? {};
      if (
        typeof remote !== 'string' ||
        typeof repository !== 'string' ||
        typeof isPrivate !== 'boolean'
      ) {
        throw new StoreError('Enter a remote name, repository name, and visibility.', 400);
      }
      const git = await getGitStatus(project.path);
      if (!git.isRepo) throw new StoreError('Initialize the local repository first.', 400);
      const remoteName = remote.trim();
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(remoteName) ||
        remoteName.includes('..') ||
        remoteName.endsWith('/') ||
        remoteName.endsWith('.')
      ) {
        throw new StoreError('Enter a valid Git remote name.', 400);
      }
      if (git.remotes.some((entry) => entry.name === remoteName)) {
        throw new StoreError('A remote named "' + remoteName + '" already exists.', 409);
      }
      const url = await github.createRepository(req.user!.username, repository.trim(), isPrivate);
      try {
        await addGitRemote(project.path, remoteName, url);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'The local Git command failed.';
        throw new StoreError(
          'Created ' + url + ' on GitHub. Add its address as a remote. ' + detail,
          409,
        );
      }
      agentRemotes.allow(project.id, remoteName, url, req.user!.username);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.status(201).json({ url });
    }),
  );

  // Allow agents: from now on they reach this remote with the GitHub login of the user who allows it.
  router.post(
    '/projects/:id/git/remotes/allow-agents',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const { name } = (req.body ?? {}) as { name?: unknown };
      const remote = (await listGitRemotes(project.path)).find((r) => r.name === name);
      if (!remote) throw new StoreError('This remote is not there any more.', 404);
      if (githubRepository(remote.fetchUrl) !== githubRepository(remote.pushUrl))
        throw new StoreError('This remote has two addresses. Change it to one first.', 409);
      if (!agentRemotes.allow(project.id, remote.name, remote.fetchUrl, req.user!.username))
        throw new StoreError('This remote is not on GitHub.', 400);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/remotes/set-url',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown; url?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      const entry = agentRemotes.find(project.id, name);
      const before = entry && (await listGitRemotes(project.path));
      await setGitRemoteUrl(project.path, name, url);
      // An agent remote stays one with its new address. One that was changed outside the Git Panel no longer was one.
      if (entry && before?.some((remote) => fits(entry, remote)))
        agentRemotes.allow(project.id, name, url, entry.username);
      else agentRemotes.remove(project.id, name);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/projects/:id/git/remotes/remove',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      await removeGitRemote(project.path, name);
      agentRemotes.remove(project.id, name);
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true });
    }),
  );

  router.get(
    '/projects/:id/git/history',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const limit =
        Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '50', 10) || 50;
      const commits = await getGitHistory(project.path, limit);
      res.json({ commits });
    }),
  );

  router.get(
    '/projects/:id/git/commit-files',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const hash = typeof req.query.hash === 'string' ? req.query.hash : '';
      const files = await getGitCommitFiles(project.path, hash);
      res.json({ files });
    }),
  );

  router.get(
    '/projects/:id/git/commit-file',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const hash = typeof req.query.hash === 'string' ? req.query.hash : '';
      const repoPath = typeof req.query.path === 'string' ? req.query.path : '';
      const view = await getGitCommitFileView(project.path, hash, repoPath);
      res.json(view);
    }),
  );

  router.post(
    '/projects/:id/git/worktrees/create',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { name?: unknown };
      const record = await createGitWorktree(
        project.path,
        project.id,
        typeof body.name === 'string' ? body.name : '',
        worktreeStore,
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      res.status(201).json({ worktree: record });
    }),
  );

  router.post(
    '/projects/:id/git/worktrees/merge',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { path?: unknown; targetBranch?: unknown };
      const result = await mergeGitWorktree(
        project.path,
        typeof body.path === 'string' ? body.path : '',
        typeof body.targetBranch === 'string' ? body.targetBranch : undefined,
        worktreeStore,
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      broadcast({ type: 'fs_changed', projectId: project.id, paths: [''] });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/projects/:id/git/worktrees/delete',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { path?: unknown };
      const wtPath = typeof body.path === 'string' ? body.path : '';
      const result = await deleteGitWorktree(project.path, wtPath, worktreeStore, () =>
        sessionManager.foldersAtWork(),
      );
      broadcast({ type: 'git_changed', projectId: project.id });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/projects/:id/git/write-message',
    asyncRoute(async (req, res) => {
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { model?: unknown };
      const modelId =
        typeof body.model === 'string' && body.model.trim()
          ? body.model.trim()
          : store.getSettings().modules.git.commitMessageSource;
      if (!modelId || modelId === 'active') {
        throw new StoreError('No local model selected for commit messages.', 400);
      }
      const message = await generateCommitMessageViaLiteLLM(project.path, modelId, litellm);
      res.json({ message });
    }),
  );

  router.post(
    '/projects/:id/refresh',
    asyncRoute(async (req, res) => {
      const sessions = await sessionManager.refreshProjectSessions(paramStr(req.params.id));
      res.json({ sessions });
    }),
  );

  router.put(
    '/projects/:id/draft',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as Partial<SaveDraftRequest>;
      const draft = store.saveBlankDraft(
        paramStr(req.params.id),
        typeof body.text === 'string' ? body.text : '',
        Array.isArray(body.attachments) ? body.attachments : [],
      );
      res.json({ ok: true, draft });
    }),
  );
}
