// Renders Sink pieces (.dc.html) to static HTML by running each piece's own renderVals.
const fs = require('fs');
const path = require('path');
const parse5 = require('parse5');

const DIR = process.argv[2] || '/home/claude/canvas/project';
const cache = {};

class DCLogic { constructor() { this.props = {}; this.state = {}; } setState() {} }

function load(name) {
  if (cache[name]) return cache[name];
  const src = fs.readFileSync(path.join(DIR, name + '.dc.html'), 'utf8');
  let tpl = /<x-dc>([\s\S]*?)<\/x-dc>/.exec(src)[1];
  tpl = tpl.replace(/<helmet>[\s\S]*?<\/helmet>/, '');
  const pm = /data-props='([^']*)'/.exec(src);
  const props = pm ? JSON.parse(pm[1]) : {};
  const sm = /<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(src);
  const Comp = new Function('DCLogic', sm[1] + '\n;return Component;')(DCLogic);
  const helmet = (/<helmet>([\s\S]*?)<\/helmet>/.exec(src) || [, ''])[1];
  const frag = parse5.parseFragment(tpl);
  return (cache[name] = { props, Comp, frag, helmet });
}

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function lookup(scope, p) {
  p = p.trim();
  if (p === 'true') return true;
  if (p === 'false') return false;
  let v = scope;
  for (const k of p.split('.')) { if (v == null) return undefined; v = v[k]; }
  return v;
}
function interp(str, scope) {
  return str.replace(/\{\{([^}]*)\}\}/g, (_, p) => { const v = lookup(scope, p); return v == null ? '' : String(v); });
}
function rawOrInterp(str, scope) {
  const m = /^\{\{([^}]*)\}\}$/.exec(str);
  return m ? lookup(scope, m[1]) : interp(str, scope);
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escA = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr']);

function truthy(v) { return !(v === false || v == null || v === '' || v === 0 || v === 'false' || (Array.isArray(v) && v.length === 0)); }

function expand(nodes, scope) {
  let out = '';
  for (const n of nodes) {
    if (n.nodeName === '#text') { out += esc(interp(n.value, scope)); continue; }
    if (n.nodeName === '#comment') continue;
    const a = {}; for (const at of n.attrs || []) a[at.name] = at.value;
    const kids = n.nodeName === 'template' ? n.content.childNodes : n.childNodes;
    if (n.nodeName === 'sc-if') { if (truthy(rawOrInterp(a.value || '', scope))) out += expand(kids, scope); continue; }
    if (n.nodeName === 'sc-for') {
      const list = rawOrInterp(a.list || '', scope) || [];
      (Array.isArray(list) ? list : []).forEach((it, i) => { const s = Object.create(scope); s[a.as] = it; s[a.as + 'Index'] = i; out += expand(kids, s); });
      continue;
    }
    if (n.nodeName === 'dc-import') {
      const attrs = {};
      for (const k in a) { if (k === 'name' || k.startsWith('hint-')) continue; attrs[camel(k)] = rawOrInterp(a[k], scope); }
      out += '<span style="display:contents">' + renderPiece(a.name, attrs) + '</span>';
      continue;
    }
    let tag = n.nodeName;
    let s = '<' + tag;
    for (const k in a) s += ' ' + k + '="' + escA(interp(a[k], scope)) + '"';
    s += '>';
    if (VOID.has(tag)) { out += s; continue; }
    out += s + expand(kids, scope) + '</' + tag + '>';
  }
  return out;
}

function renderPiece(name, attrs) {
  const p = load(name);
  const props = {};
  for (const k in p.props) if (!k.startsWith('$') && p.props[k] && 'default' in p.props[k]) props[k] = p.props[k].default;
  Object.assign(props, attrs || {});
  const inst = new p.Comp(); inst.props = props;
  const vals = inst.renderVals ? inst.renderVals() : {};
  return expand(p.frag.childNodes, vals);
}

// Render one board's dc-imports of a given piece, resolving list props from the board's renderVals.
function boardImports(boardFile, pieceName) {
  const src = fs.readFileSync(path.join(DIR, boardFile), 'utf8');
  const sm = /<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(src);
  const pm = /data-props='([^']*)'/.exec(src);
  const bprops = {}; if (pm) { const j = JSON.parse(pm[1]); for (const k in j) if (j[k] && 'default' in j[k]) bprops[k] = j[k].default; }
  const Comp = new Function('DCLogic', sm[1] + '\n;return Component;')(DCLogic);
  const inst = new Comp(); inst.props = bprops; const scope = inst.renderVals ? inst.renderVals() : {};
  const re = new RegExp('<dc-import name="' + pieceName + '"[^>]*>', 'g');
  const res = [];
  for (const m of src.matchAll(re)) {
    const frag = parse5.parseFragment(m[0] + '</dc-import>');
    const el = frag.childNodes[0]; const a = {}; for (const at of el.attrs) a[at.name] = at.value;
    const attrs = {}; let hint = a['hint-size'] || '';
    for (const k in a) { if (k === 'name' || k.startsWith('hint-')) continue; if (/\{\{/.test(a[k]) && !/^\{\{[^}]*\}\}$/.test(a[k]) ) attrs[camel(k)] = interp(a[k], scope); else attrs[camel(k)] = rawOrInterp(a[k], scope); }
    res.push({ raw: a, attrs, hint });
  }
  return res;
}

module.exports = { renderPiece, boardImports, load };
