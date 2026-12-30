// The nightly browser tests, second half: turns result.json (web/test/run-browser-tests.mjs) into one GitHub issue
// while any of them fails, none when all pass:
//   node .github/ci/browser-tests-report.mjs <result.json>
// - some fail: opens the issue, or brings the open one up to date when others fail than before.
// - all pass again: closes it with one line.
// - closed as "not planned": left alone until a test fails that it didn't name.
// After a run for a pull request it changes nothing on GitHub: that run is red by itself.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { changeIssues, mayChangeIssues, plain } from './github-issues.mjs';

const NAME = /^[\w-]{1,80}$/;
const MARK = /^<!-- sink-browser-tests: ([\w, -]+) -->/;

export function readResult(text) {
  const { ran, broken } = JSON.parse(text);
  const names = Array.isArray(broken) && broken.every((t) => NAME.test(t.name));
  if (!Number.isInteger(ran) || ran < 1 || !names)
    throw new Error(`Not a result: ${text.slice(0, 200)}`);
  // An issue holds 65,536 letters at most, so of very many failures only the first show what they said.
  return broken.map((t, i) => ({
    name: t.name,
    output: i < 15 ? plain(t.output ?? '', 3000) : '',
  }));
}

function issueText(broken, runUrl) {
  const names = broken.map((t) => t.name);
  const many = names.length > 1;
  return {
    title: many ? `${names.length} browser tests fail` : `The browser test ${names[0]} fails`,
    body: `<!-- sink-browser-tests: ${names.join(', ')} -->
Every night a program opens Sink in a real browser and clicks through it. ${many ? 'These tests' : 'This test'} failed on \`master\`, twice in a row: ${names.join(', ')}.

Something in Sink may be broken, or a test is out of date. Ask an agent to find out which, and to fix this issue.

<details><summary>For the agent that fixes this</summary>

[The run](${runUrl}). Each is \`web/test/<name>-browser.mjs\`; after a build, \`node web/test/run-browser-tests.mjs <name>\` runs it (\`docs/agents/BUILD-AND-TEST.md\`, "Browser tests"). Never weaken a test to get it green.
${broken.map((t) => `\n**${t.name}**\n\n\`\`\`text\n${t.output}\n\`\`\`\n`).join('')}
</details>

This issue closes by itself once all browser tests pass at night. Close it as "not planned" to hear nothing more until another one fails.
`,
  };
}

/** What to do on GitHub, from the tests that failed and this check's own issues (newest first). */
export function decide(broken, issues, runUrl) {
  // Anyone could write the mark into an issue once the repository is public.
  const [last] = issues.flatMap((i) => {
    const mark = i.user?.login === 'github-actions[bot]' && MARK.exec(i.body ?? '');
    return mark ? [{ ...i, tests: mark[1].split(', ') }] : [];
  });
  if (last?.state === 'open') {
    if (!broken.length)
      return [{ do: 'close', number: last.number, comment: 'All browser tests pass again.' }];
    const same =
      broken.length === last.tests.length && broken.every((t) => last.tests.includes(t.name));
    return same ? [] : [{ do: 'update', number: last.number, ...issueText(broken, runUrl) }];
  }
  if (!broken.length) return [];
  const known = broken.every((t) => last?.tests.includes(t.name));
  if (last?.state_reason === 'not_planned' && known) return [];
  return [{ do: 'open', ...issueText(broken, runUrl) }];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const broken = readResult(fs.readFileSync(process.argv[2], 'utf8'));
  if (mayChangeIssues()) await changeIssues((issues, runUrl) => decide(broken, issues, runUrl));
}
