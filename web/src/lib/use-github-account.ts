import { useEffect, useState } from 'react';
import { githubApi } from '../state/github-api';

/** The name of the GitHub account that is logged in, asked each time `asking` turns on. Null without a login. */
export function useGitHubAccount(asking: boolean): string | null {
  const [account, setAccount] = useState<string | null>(null);
  useEffect(() => {
    if (!asking) return;
    let active = true;
    void githubApi
      .status()
      .then((status) => {
        if (active) setAccount(status.account);
      })
      .catch(() => {
        if (active) setAccount(null);
      });
    return () => {
      active = false;
    };
  }, [asking]);
  return account;
}
