import { useEffect, useState } from 'react';
import { githubApi, type GitHubStatus } from '../../state/github-api';
import { useSink } from '../../state/store';
import { reportError } from '../../lib/report-error';
import { SinkButton, SinkDialog } from '../primitives';
import { SettingRow } from './SettingParts';

export const GITHUB_SEARCH_ITEM = {
  id: 'general-github',
  section: 'general',
  label: 'GitHub',
  keywords: 'set up github app log in login account repositories git push pull clone',
} as const;

/** Opens GitHub's own form for a new App in this tab, filled in. GitHub takes it only as a posted form. */
function openGitHubForm({ url, manifest }: { url: string; manifest: string }): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = url;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'manifest';
  field.value = manifest;
  form.append(field);
  document.body.append(form);
  form.submit();
  form.remove();
}

function describe(status: GitHubStatus | null): string {
  if (!status) return 'Fetch, Pull, Push and Clone with your GitHub account.';
  if (status.account) return status.account;
  if (status.configured) return 'Connect your GitHub account.';
  return 'Create a small GitHub App of your own, choose your repositories, and log in.';
}

/** Settings → General: the user's own GitHub App and the GitHub login (GIT.md "GitHub"). */
export function GitHubSettings({ open, highlighted }: { open: boolean; highlighted: boolean }) {
  const sink = useSink();
  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void githubApi
      .status()
      .then((answer) => {
        if (active) setStatus(answer);
      })
      .catch((err) => {
        if (active) reportError('Could not check the GitHub sign-in', err);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const run = (action: Promise<unknown>) => {
    setBusy(true);
    void action
      .catch((error) =>
        sink.pushToast({
          tone: 'error',
          title: 'GitHub',
          body: error instanceof Error ? error.message : undefined,
        }),
      )
      .finally(() => setBusy(false));
  };

  const main = status?.account
    ? { label: 'Remove', act: () => githubApi.removeLogin().then(setStatus) }
    : status && !status.configured
      ? { label: 'Set up GitHub', act: () => githubApi.startSetup().then(openGitHubForm) }
      : {
          label: 'Log in to GitHub',
          act: () => githubApi.startLogin().then(({ url }) => window.location.assign(url)),
        };
  const appPage = status?.appSlug ? `https://github.com/apps/${status.appSlug}` : null;

  return (
    <>
      <SettingRow
        id={GITHUB_SEARCH_ITEM.id}
        highlighted={highlighted}
        label="GitHub"
        sub={describe(status)}
        control={
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            label={main.label}
            disabled={!status || busy}
            onClick={() => run(main.act())}
          />
        }
      />
      {appPage ? (
        <SettingRow
          label="GitHub App"
          sub={`${status?.appSlug}. Sink reaches only the repositories you choose for it.`}
          control={
            <>
              <SinkButton
                kind="secondary"
                surface="panel"
                size="S"
                label="Choose repositories"
                onClick={() => window.open(`${appPage}/installations/new`, '_blank', 'noopener')}
              />
              <SinkButton
                kind="secondary"
                surface="panel"
                size="S"
                label="Remove GitHub App"
                disabled={busy}
                onClick={() => setRemoving(true)}
              />
            </>
          }
        />
      ) : null}
      <SinkDialog
        open={removing}
        kind="confirm"
        danger
        title="Remove the GitHub App from Sink?"
        body="Everyone who logged in to GitHub in this Sink is logged out. The App itself stays on GitHub until you delete it there: Settings → Developer settings → GitHub Apps."
        okLabel="Remove"
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          run(githubApi.removeApp().then(setStatus));
        }}
      />
    </>
  );
}
