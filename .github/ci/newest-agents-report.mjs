// The nightly check of the newest agents, second half: turns result.json (server/real-agents/run.ts) into GitHub
// issues. One issue per agent while it is broken, none when all is well:
//   node .github/ci/newest-agents-report.mjs <result.json>
// - broken: opens an issue, or brings the open one up to date. Closed as "completed" but still broken: opened again.
//   Closed as "not planned": left alone for that version.
// - works again: closes the open issue with one line.
// - can't be told: no issue; the run turns red.
// Outside the nightly run and a run by hand (a pull request), it changes nothing on GitHub and only fails.
// result.json comes from a container that ran freshly downloaded programs, so it is read as data and checked.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { changeIssues, mayChangeIssues, plain } from './github-issues.mjs';

const NAMES = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', dsh: 'dsh' };
const STATES = ['ok', 'broken', 'unchecked'];
const VERSION = /^\d+\.\d+\.\d+[\w.+-]{0,40}$/;
const MARK = /^<!-- sink-newest-agent: (\w+) ([\w.+-]+) -->/;

export function readResults(text) {
  const results = JSON.parse(text);
  if (!Array.isArray(results) || results.length === 0) throw new Error('No results.');
  return results.map((r) => {
    const known = Object.hasOwn(NAMES, r.agent) && STATES.includes(r.state);
    const versions = VERSION.test(r.tested) && (VERSION.test(r.version) || r.state === 'unchecked');
    if (!known || !versions) throw new Error(`Not a result: ${JSON.stringify(r).slice(0, 200)}`);
    return {
      agent: r.agent,
      state: r.state,
      version: r.version,
      tested: r.tested,
      failed: (r.failed ?? []).slice(0, 20).map((f) => plain(f, 200)),
      output: plain(r.output ?? '', 6000),
    };
  });
}

function issueText(r, runUrl) {
  const name = NAMES[r.agent];
  return {
    title: `${name} ${r.version} breaks Sink`,
    body: `<!-- sink-newest-agent: ${r.agent} ${r.version} -->
The nightly check found that Sink doesn't work with ${name} ${r.version}. With ${r.tested}, the version Sink was tested with, it still works.

**Don't press Update for ${name} until this is fixed.** If you already did, ask an agent to fix this issue.

What failed:

\`\`\`text
${r.failed.join('\n')}
\`\`\`

<details><summary>For the agent that fixes this</summary>

[The run](${runUrl}). The checks: \`server/real-agents/agents.test.ts\`; its first lines say how to run them. After the fix, raise \`testedVersion\` in \`shared/src/harnesses.ts\`.

\`\`\`text
${r.output}
\`\`\`

</details>

This issue closes by itself once the newest ${name} works again. Close it as "not planned" to hear nothing more about ${r.version}.
`,
  };
}

/** What to do on GitHub, from the results and this check's own issues (newest first). */
export function decide(results, issues, runUrl) {
  // Anyone could write the mark into an issue once the repository is public.
  const own = issues.flatMap((i) => {
    const mark = i.user?.login === 'github-actions[bot]' && MARK.exec(i.body ?? '');
    return mark ? [{ ...i, agent: mark[1], version: mark[2] }] : [];
  });
  const steps = [];
  for (const r of results) {
    const mine = own.filter((i) => i.agent === r.agent);
    const open = mine.find((i) => i.state === 'open');
    if (r.state === 'ok' && open) {
      const comment = `Works again with ${NAMES[r.agent]} ${r.version}.`;
      steps.push({ do: 'close', number: open.number, comment });
    }
    if (r.state !== 'broken') continue;
    if (open) {
      if (open.version !== r.version)
        steps.push({ do: 'update', number: open.number, ...issueText(r, runUrl) });
      continue;
    }
    const closed = mine.find((i) => i.version === r.version);
    if (!closed) steps.push({ do: 'open', ...issueText(r, runUrl) });
    else if (closed.state_reason !== 'not_planned')
      steps.push({ do: 'reopen', number: closed.number, ...issueText(r, runUrl) });
  }
  return steps;
}

async function main() {
  const results = readResults(fs.readFileSync(process.argv[2], 'utf8'));
  const unchecked = results.filter((r) => r.state === 'unchecked');
  for (const r of results) console.log(`${NAMES[r.agent]} ${r.version}: ${r.state}`);

  if (mayChangeIssues()) {
    await changeIssues((issues, runUrl) => decide(results, issues, runUrl));
  } else if (results.some((r) => r.state === 'broken')) process.exitCode = 1;

  if (unchecked.length) {
    console.log(
      'Sink fails with the tested version too, or nothing could be fetched: not the agent.',
    );
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
