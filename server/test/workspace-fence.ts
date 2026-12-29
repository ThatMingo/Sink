// The checker behind fence 6 in boundaries.test.ts (review M2, finding 6): does a Core file hand a Workspace path to
// a file function? It reads the code's structure with the TypeScript parser (already used for the type check, no new
// package), so it follows the ways a call can hide that the old one-line check missed: a file function under another
// name, a path worked out first (in a variable, through a few steps), and a call split across lines. It is still a
// fence, not a proof: a path that comes in through a function's parameter or from another file isn't followed.

import ts from 'typescript';

/** Names of Workspace places: a file function (or one of Sink's own tools, such as du) given one of these, or a
 *  value made from one, reaches into the Workspace. */
export const WORKSPACE_PATH_NAMES = new Set([
  'getHarnessHomeRoot',
  'legacyHarnessHomeRoot',
  'getWorktreesRoot',
  'getCodexHomeDir',
  'getPiAgentDir',
  'getDshHomeDir',
  'getHandOffDir',
  'getAgentTempDir',
  'workspaceRoots',
  'projectsDir',
  'filesStorageDir',
  'harnessesDir',
  'projectPath',
  'worktreePath',
  'homedir',
  'cwd',
]);

/** Sink's own tools (du, ps): they run on Core's side, so the same check. */
const SINK_TOOLS = new Set(['runSinkTool', 'runSinkToolAsync']);

const FS_MODULES = new Set(['fs', 'node:fs', 'fs/promises', 'node:fs/promises']);

/** How many steps back a path is followed (`a = projectsDir; b = join(a, x); c = dirname(b)`). */
const MAX_STEPS = 6;

function parse(source: string): ts.SourceFile {
  return ts.createSourceFile('file.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function isFsLoad(node: ts.Node | undefined): boolean {
  if (!node) return false;
  if (ts.isAwaitExpression(node)) return isFsLoad(node.expression);
  return (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
    node.arguments.length > 0 &&
    ts.isStringLiteral(node.arguments[0]!) &&
    FS_MODULES.has(node.arguments[0].text)
  );
}

/** Whether the file gets at node:fs in any way: an import, a require or an import() call. */
export function usesFileFunctions(source: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      FS_MODULES.has(node.moduleSpecifier.text) &&
      !(ts.isImportDeclaration(node) && node.importClause?.isTypeOnly)
    )
      found = true;
    else if (isFsLoad(node)) found = true;
    else ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return found;
}

/** The names this file gives node:fs: whole-module names (`fs`, `fsp`, anything) and single functions. */
function fileFunctionNames(file: ts.SourceFile): { modules: Set<string>; functions: Set<string> } {
  const modules = new Set<string>();
  const functions = new Set<string>();
  const fromPattern = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) modules.add(name.text);
    else if (ts.isObjectBindingPattern(name))
      for (const el of name.elements) if (ts.isIdentifier(el.name)) functions.add(el.name.text);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      FS_MODULES.has(node.moduleSpecifier.text)
    ) {
      const clause = node.importClause;
      if (clause?.name) modules.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) modules.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings))
        for (const el of bindings.elements) functions.add(el.name.text);
    }
    if (ts.isVariableDeclaration(node) && isFsLoad(node.initializer)) fromPattern(node.name);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { modules, functions };
}

/** The root name of a callee: `fs` in `fs.promises.readFile`, `readFile` in `readFile`. */
function rootName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return rootName(expr.expression);
  if (ts.isParenthesizedExpression(expr)) return rootName(expr.expression);
  return null;
}

/** Where `id` gets its value: the nearest declaration of that name in the scopes around it (a variable's start
 *  value, a `for … of` list), or null for a parameter, an import or nothing found. */
function valueOf(id: ts.Identifier): ts.Node | null {
  const name = id.text;
  const declares = (binding: ts.BindingName): boolean =>
    ts.isIdentifier(binding)
      ? binding.text === name
      : binding.elements.some((el) => !ts.isOmittedExpression(el) && declares(el.name));
  for (let scope: ts.Node | undefined = id.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => declares(p.name))) return null;
    if (
      (ts.isForOfStatement(scope) || ts.isForInStatement(scope)) &&
      ts.isVariableDeclarationList(scope.initializer) &&
      scope.initializer.declarations.some((d) => declares(d.name))
    )
      return scope.expression;
    if (
      ts.isForStatement(scope) &&
      scope.initializer &&
      ts.isVariableDeclarationList(scope.initializer)
    ) {
      const d = scope.initializer.declarations.find((x) => declares(x.name));
      if (d) return d.initializer ?? null;
    }
    const statements =
      ts.isBlock(scope) ||
      ts.isSourceFile(scope) ||
      ts.isModuleBlock(scope) ||
      ts.isCaseClause(scope)
        ? scope.statements
        : null;
    if (!statements) continue;
    // The nearest declaration before the use (a later one in the same block can't be the one).
    let found: ts.Node | null | undefined;
    for (const st of statements) {
      if (st.pos > id.pos) break;
      if (ts.isVariableStatement(st)) {
        const d = st.declarationList.declarations.find((x) => declares(x.name));
        if (d) found = d.initializer ?? null;
      }
    }
    if (found !== undefined) return found;
  }
  return null;
}

/** Whether `node` names a Workspace place, or a value made from one within a few steps. */
function reachesWorkspace(node: ts.Node, steps: number, seen: Set<ts.Node>): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  let hit = false;
  const visit = (n: ts.Node): void => {
    if (hit) return;
    if (ts.isIdentifier(n)) {
      // `process.cwd()` is where Sink itself runs (its own code), not a program's folder.
      const sinksOwnFolder =
        ts.isPropertyAccessExpression(n.parent) &&
        n.parent.name === n &&
        ts.isIdentifier(n.parent.expression) &&
        n.parent.expression.text === 'process';
      if (WORKSPACE_PATH_NAMES.has(n.text) && !sinksOwnFolder) {
        hit = true;
        return;
      }
      // `x` in `a.x` is a property name, not a variable.
      const isPropertyName = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
      if (!isPropertyName && steps > 0) {
        const value = valueOf(n);
        if (value && reachesWorkspace(value, steps - 1, seen)) hit = true;
      }
      return;
    }
    // A function written inline is a callback, not the path itself.
    if (ts.isFunctionLike(n)) return;
    ts.forEachChild(n, visit);
  };
  visit(node);
  return hit;
}

/** Each file-function call (or Sink tool call) in `source` that is given a Workspace path, as written. */
export function fileCallsOnWorkspace(source: string): string[] {
  const file = parse(source);
  const { modules, functions } = fileFunctionNames(file);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const root = rootName(callee);
      const isFileCall =
        root !== null &&
        // `fs.x()`, `promises.x()` (a part taken out of fs), `readFile()`, `runSinkTool()`.
        ((ts.isPropertyAccessExpression(callee) && (modules.has(root) || functions.has(root))) ||
          (ts.isIdentifier(callee) && (functions.has(root) || SINK_TOOLS.has(root))));
      if (isFileCall && node.arguments.some((a) => reachesWorkspace(a, MAX_STEPS, new Set())))
        found.push(node.getText(file).replace(/\s+/g, ' ').slice(0, 200));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
