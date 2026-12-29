// Render a board to static HTML (pieces expanded), print to stdout as JSON {html, helmet}
const r = require('./render.js');
const fs = require('fs');
const name = process.argv[3];
const html = r.renderPiece(name, {});
const styles = new Set();
const DIR = process.argv[2];
for (const f of fs.readdirSync(DIR)) if (/^Sink.*\.dc\.html$/.test(f)) {
  const s = fs.readFileSync(DIR + '/' + f, 'utf8');
  const h = (/<helmet>([\s\S]*?)<\/helmet>/.exec(s) || [, ''])[1];
  for (const m of h.matchAll(/<style>([\s\S]*?)<\/style>/g)) if (m[1].trim() !== 'body{margin:0}') styles.add(m[1]);
}
process.stdout.write(JSON.stringify({ html, styles: [...styles] }));
