// The server calls for GitHub: the user's own App, the login, and Create on GitHub.
import { requestJson } from './api';

export interface GitHubStatus {
  configured: boolean;
  account: string | null;
  /** Whose GitHub App it is: from the server's settings, or made with Set up GitHub. */
  app: 'server' | 'saved' | null;
  appSlug?: string;
}

export const githubApi = {
  status(): Promise<GitHubStatus> {
    return requestJson('/api/github');
  },

  startLogin(): Promise<{ url: string }> {
    return requestJson('/api/github/login', { method: 'POST' });
  },

  removeLogin(): Promise<GitHubStatus> {
    return requestJson('/api/github/login', { method: 'DELETE' });
  },

  /** GitHub's form for the user's own App, filled in: the browser posts `manifest` to `url`. */
  startSetup(): Promise<{ url: string; manifest: string }> {
    return requestJson('/api/github/app', { method: 'POST' });
  },

  removeApp(): Promise<GitHubStatus> {
    return requestJson('/api/github/app', { method: 'DELETE' });
  },

  /** From now on agents reach this remote with the user's GitHub login (GIT.md, "GitHub"). */
  allowAgents(projectId: string, name: string): Promise<{ ok: boolean }> {
    return requestJson(
      '/api/projects/' + encodeURIComponent(projectId) + '/git/remotes/allow-agents',
      { method: 'POST', body: JSON.stringify({ name }) },
    );
  },

  createRemote(
    projectId: string,
    remote: string,
    repository: string,
    isPrivate: boolean,
  ): Promise<{ url: string }> {
    return requestJson('/api/projects/' + encodeURIComponent(projectId) + '/git/remotes/github', {
      method: 'POST',
      body: JSON.stringify({ remote, repository, private: isPrivate }),
    });
  },
};
