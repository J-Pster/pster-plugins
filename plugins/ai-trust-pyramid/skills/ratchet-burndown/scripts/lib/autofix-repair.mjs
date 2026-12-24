/**
 * autofix-repair.mjs: repair pass that runs after an allowlisted auto-fix and before re-lint (pure text functions).
 *
 * Why it exists: an auto-fixer that is correct for its own rule still leaves collateral damage. Known cases
 * (each has a unit test):
 *   - a bare `void x;` statement (the sanctioned way to mark a value as intentionally unused) rewritten to `x;`
 *   - `x as never as T` collapsed to `x as never`, which changes what the type system accepts
 *   - named imports that the fix left unused (the fixer removed the only use)
 *
 * Interface (the module `burn-down.mjs` loads, built in or from `--repair-module`):
 *   repair({ file, before, after, rules }) -> { after: string, notes: string[] }
 * `before` is the file text the fix started from, `after` the text the fixer produced. Returning `after === before`
 * means "refuse this file": the caller restores it. A repair module for another language exports the same function
 * (see references/safe-fix-allowlist.md).
 *
 * Contract: only JS and TS family files are touched; any other extension is returned unchanged with a note.
 * Every function is deterministic and never throws on odd input.
 */

const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?)$/i;
const VOID_STATEMENT = /^([ \t]*)void[ \t]+([A-Za-z_$][\w$]*)[ \t]*;[ \t]*$/;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const countMatches = (text, pattern) => (text.match(pattern) ?? []).length;

/**
 * Restores `void x;` statements that the fixer rewrote to `x;`.
 * @param {string} before
 * @param {string} after
 * @returns {{after: string, restored: number}}
 */
export function restoreVoidStatements(before, after) {
  const wanted = [];
  for (const line of before.split('\n')) {
    const match = VOID_STATEMENT.exec(line.replace(/\r$/, ''));
    if (match) wanted.push({ indent: match[1], name: match[2] });
  }
  if (wanted.length === 0) return { after, restored: 0 };
  const lines = after.split('\n');
  let restored = 0;
  for (const { indent, name } of wanted) {
    const voided = `${indent}void ${name};`;
    const bare = `${indent}${name};`;
    const voidedInAfter = lines.filter((line) => line.replace(/\r$/, '') === voided).length;
    const voidedInBefore = wanted.filter((item) => item.indent === indent && item.name === name).length;
    if (voidedInAfter >= voidedInBefore) continue;
    const index = lines.findIndex((line) => line.replace(/\r$/, '') === bare);
    if (index === -1) continue;
    lines[index] = lines[index].endsWith('\r') ? `${voided}\r` : voided;
    restored++;
  }
  return { after: lines.join('\n'), restored };
}

/**
 * Refuses the whole file when a double assertion through `never` lost its second half.
 * @returns {boolean} true when `after` must be discarded
 */
export function collapsedNeverAssertion(before, after) {
  const pattern = /\bas never as\b/g;
  return countMatches(before, pattern) > countMatches(after, pattern);
}

const IMPORT_STATEMENT = /^import[ \t]+(type[ \t]+)?([^;'"]*?)[ \t\r\n]+from[ \t]*(['"])([^'"\n]+)\3[ \t]*;?[ \t]*$/gm;

/** Splits an import clause into default name, namespace name and named specifiers. */
function parseClause(clause) {
  const result = { defaultName: null, namespaceName: null, named: [] };
  let rest = clause.trim();
  const braces = /\{([\s\S]*)\}/.exec(rest);
  if (braces) {
    result.named = braces[1]
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((text) => {
        const typeOnly = /^type\s+/.test(text);
        const spec = typeOnly ? text.replace(/^type\s+/, '') : text;
        const alias = /^(.+?)\s+as\s+(.+)$/.exec(spec);
        return { text, local: alias ? alias[2].trim() : spec.trim() };
      });
    rest = rest.replace(braces[0], '').trim();
  }
  const namespace = /^\*\s+as\s+([\w$]+)$/.exec(rest.replace(/^,\s*/, '').replace(/,\s*$/, '').trim());
  if (namespace) {
    result.namespaceName = namespace[1];
    return result;
  }
  const defaultName = rest.replace(/,\s*$/, '').trim();
  if (defaultName) result.defaultName = defaultName;
  return result;
}

const isUsed = (text, name) => new RegExp(`(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])`).test(text);

/**
 * Drops named imports the fix left unused: a name that WAS used in `before` and is no longer used outside its own
 * import statement. Pre-existing unused imports are left alone (they belong to another rule's slice).
 * A value import whose every name is gone becomes `import 'module';` (side effects survive); an `import type`
 * with nothing left is removed; a default import is kept when only named specifiers went away.
 * @returns {{after: string, dropped: string[]}}
 */
export function dropUnusedNamedImports(before, after) {
  const dropped = [];
  const bodyWithout = (statementStart, statementEnd) => after.slice(0, statementStart) + after.slice(statementEnd);
  const beforeBody = before.replace(IMPORT_STATEMENT, '');
  let result = after;
  const statements = [...after.matchAll(IMPORT_STATEMENT)];
  for (const match of statements.reverse()) {
    const [statement, typeKeyword, clause, quote, source] = match;
    if (!clause.includes('{')) continue;
    const parsed = parseClause(clause);
    const rest = bodyWithout(match.index, match.index + statement.length);
    const gone = parsed.named.filter(({ local }) => isUsed(beforeBody, local) && !isUsed(rest, local));
    if (gone.length === 0) continue;
    const kept = parsed.named.filter((item) => !gone.includes(item));
    dropped.push(...gone.map((item) => item.local));
    let replacement;
    if (kept.length > 0) {
      const head = parsed.defaultName ? `${parsed.defaultName}, ` : '';
      replacement = `import ${typeKeyword ?? ''}${head}{ ${kept.map((item) => item.text).join(', ')} } from ${quote}${source}${quote};`;
    } else if (parsed.defaultName) {
      replacement = `import ${typeKeyword ?? ''}${parsed.defaultName} from ${quote}${source}${quote};`;
    } else if (typeKeyword) {
      replacement = null;
    } else {
      replacement = `import ${quote}${source}${quote};`;
    }
    const start = match.index;
    const end = start + statement.length;
    result = replacement === null
      ? result.slice(0, start) + result.slice(end).replace(/^\r?\n/, '')
      : result.slice(0, start) + replacement + result.slice(end);
  }
  return { after: result, dropped: dropped.sort() };
}

/**
 * The repair entry point (see the file header for the interface).
 * @param {{file: string, before: string, after: string, rules?: string[]}} input
 * @returns {{after: string, notes: string[]}}
 */
export function repair({ file, before, after }) {
  if (typeof before !== 'string' || typeof after !== 'string') return { after: typeof after === 'string' ? after : '', notes: ['repair: input was not text, left unchanged'] };
  if (!SCRIPT_FILE.test(file)) return { after, notes: [`${file}: no repair for this file type`] };
  if (before === after) return { after, notes: [] };
  if (collapsedNeverAssertion(before, after)) {
    return { after: before, notes: [`${file}: refused, "x as never as T" lost its second assertion`] };
  }
  const notes = [];
  const voids = restoreVoidStatements(before, after);
  if (voids.restored > 0) notes.push(`${file}: restored ${voids.restored} "void x;" statement(s)`);
  const imports = dropUnusedNamedImports(before, voids.after);
  if (imports.dropped.length > 0) notes.push(`${file}: dropped now-unused import(s) ${imports.dropped.join(', ')}`);
  return { after: imports.after, notes };
}
