/**
 * eslint-plugin-skeleton.mjs: a working custom ESLint rule to copy, rename and extend.
 *
 * Replace {{PLUGIN_NAME}} and the rule name, then edit the `forbidden` option defaults. Keep the structure:
 *   - one rule, one mistake class, one message that says WHAT TO WRITE INSTEAD (the reader is an agent that copies it);
 *   - an options map with a REASON string per entry, so every exemption and every ban explains itself;
 *   - AST helpers that see through wrappers (`as`, `!`, `satisfies`, optional chains, `(0, fn)()`), because the first
 *     bypass anyone finds is a syntax variant of the banned call.
 *
 * Rule: no-forbidden-global-call. Flags a call to a forbidden global function, written bare (`setTimeout(...)`), through a
 * global alias (`window.setTimeout(...)`, `globalThis['setTimeout'](...)`), or through a wrapper (`(setTimeout as any)(...)`).
 *
 * NOT detected (list these in the rule's README entry, they are the residual holes):
 *   - aliasing through a variable: `const t = setTimeout; t(...)`;
 *   - destructuring: `const { setTimeout: t } = window; t(...)`;
 *   - dynamic access: `window[name](...)`, `eval`, `new Function`;
 *   - a local binding that shadows the global is NOT excluded here (scope analysis is left out on purpose to keep the
 *     rule small; add `context.sourceCode.getScope(node)` resolution if shadowing causes false positives).
 *
 * Proof (see references/rule-proof.md): the test file next to this one runs without ESLint. In a consumer that has ESLint,
 * also run the same cases through RuleTester:
 *
 *   import { RuleTester } from 'eslint';
 *   new RuleTester().run('no-forbidden-global-call', rule, { valid: [...], invalid: [{ code, errors: [{ messageId: 'forbidden' }] }] });
 *
 * and make the mutation check: change `context.report` below to a no-op and the invalid cases must fail.
 */

/** Default bans. Each key is a global function; each value is the reason AND the replacement, shown in the message. */
export const DEFAULT_FORBIDDEN = {
  setTimeout: 'use the injected scheduler (scheduler.after) so tests control time',
  setInterval: 'use the injected scheduler (scheduler.every) so tests control time',
};

/** Objects that expose globals. A call through one of these is the same call. */
export const GLOBAL_ALIASES = new Set(['window', 'globalThis', 'self', 'global']);

const WRAPPERS = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'ParenthesizedExpression', 'ChainExpression']);

/** Removes `as`, `!`, `satisfies`, `<T>x`, parentheses and optional-chain wrappers, and takes the last of `(0, fn)`. */
export function unwrap(node) {
  let current = node;
  for (;;) {
    if (current && WRAPPERS.has(current.type)) current = current.expression;
    else if (current && current.type === 'SequenceExpression') current = current.expressions[current.expressions.length - 1];
    else return current;
  }
}

/** The static name a property access spells, or undefined when it is dynamic. Handles `.x`, `['x']` and `` [`x`] ``. */
export function propertyName(member) {
  if (!member.computed) return member.property.type === 'Identifier' ? member.property.name : undefined;
  const key = unwrap(member.property);
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  if (key.type === 'TemplateLiteral' && key.expressions.length === 0 && key.quasis.length === 1) return key.quasis[0].value.cooked;
  return undefined;
}

/** The forbidden global a callee refers to, or undefined. */
export function forbiddenNameOf(callee, forbidden) {
  const target = unwrap(callee);
  if (!target) return undefined;
  if (target.type === 'Identifier') return Object.hasOwn(forbidden, target.name) ? target.name : undefined;
  if (target.type === 'MemberExpression') {
    const object = unwrap(target.object);
    const name = propertyName(target);
    if (object && object.type === 'Identifier' && GLOBAL_ALIASES.has(object.name) && name !== undefined && Object.hasOwn(forbidden, name)) return name;
  }
  return undefined;
}

export const rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow calls to configured global functions and tell the author what to use instead.' },
    schema: [
      {
        type: 'object',
        properties: { forbidden: { type: 'object', additionalProperties: { type: 'string', minLength: 10 } } },
        additionalProperties: false,
      },
    ],
    messages: {
      forbidden: 'Do not call {{name}}(): {{reason}}. Replace the call; do not add a disable comment (disable comments are counted as violations).',
    },
  },
  create(context) {
    const forbidden = context.options?.[0]?.forbidden ?? DEFAULT_FORBIDDEN;
    const check = (node) => {
      const name = forbiddenNameOf(node.callee, forbidden);
      if (name !== undefined) context.report({ node, messageId: 'forbidden', data: { name, reason: forbidden[name] } });
    };
    return { CallExpression: check, NewExpression: check };
  },
};

export default { meta: { name: '{{PLUGIN_NAME}}' }, rules: { 'no-forbidden-global-call': rule } };
