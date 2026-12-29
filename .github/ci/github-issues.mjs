// What the nightly checks share: writing their issues on GitHub (newest-agents-report.mjs, browser-tests-report.mjs).

/** Text a test or an agent wrote, for a code block: no way out of it, and not endless. */
export const plain = (text, max) => String(text).replaceAll('`', "'").slice(-max);

/** Issues change only after a run at night or by hand, never after one for a pull request. */
export const mayChangeIssues = () =>
  ['schedule', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME);

/**
 * Carries out what `decide(issues, runUrl)` answers, given the newest issues GitHub's own checks opened: a list of
 * `{ do: 'open' | 'update' | 'reopen' | 'close', number, title, body, comment }`.
 */
export async function changeIssues(decide) {
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_RUN_ID: run } = process.env;
  const github = async (method, url, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues${url}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} issues${url}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const issues = await github(
    'GET',
    '?state=all&creator=app%2Fgithub-actions&sort=created&direction=desc&per_page=100',
  );
  for (const step of decide(issues, `https://github.com/${repo}/actions/runs/${run}`)) {
    const { do: what, number, comment, ...text } = step;
    console.log(`${what} issue ${number ?? ''} ${text.title ?? ''}`);
    if (what === 'open') await github('POST', '', { ...text, labels: ['bug'] });
    if (what === 'update') await github('PATCH', `/${number}`, text);
    if (what === 'reopen') await github('PATCH', `/${number}`, { ...text, state: 'open' });
    if (what === 'close') {
      await github('POST', `/${number}/comments`, { body: comment });
      await github('PATCH', `/${number}`, { state: 'closed', state_reason: 'completed' });
    }
  }
}
