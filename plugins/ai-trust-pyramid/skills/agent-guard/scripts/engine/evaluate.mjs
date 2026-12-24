// evaluate.mjs: dispatch one tool call through the rule list. First match wins.
//
// Order per rule: tool filter, kind match, scope, exemptIf, bypass, grant. The transcript is read
// only when a rule matched and has a grant (lazy). An exception inside a rule follows failMode:
// the file's explicit failMode wins; otherwise a critical rule fails closed and others fail open.

import { grantSatisfied } from './grants.mjs';
import { KINDS, buildView, ruleAppliesToTool, rx } from './kinds.mjs';
import { matchKey } from './normalize.mjs';
import { segmentHeadEnd } from './shell-segments.mjs';

function scopeAllows(rule, view, ctx) {
  const specs = rule.scope?.pathsMatch;
  if (!specs || specs.length === 0) return true;
  const res = specs.map((s) => rx(s));
  let subjects;
  // Shell scope: the directories the command runs in or targets, or a path the command text mentions.
  if (view.group === 'shell') subjects = [...view.shell.dirs(), view.shell.text.replaceAll('\\', '/')];
  else if (view.group === 'file') subjects = view.edits().map((e) => e.path);
  else subjects = [ctx.cwd];
  return subjects.some((s) => res.some((r) => r.test(matchKey(s))));
}

/** Does an exemption regex match inside the command head (the program being run) of a segment? */
function headExempt(list, segText) {
  const end = segmentHeadEnd(segText);
  return list.some((src) => {
    const m = rx(src).exec(segText);
    return m !== null && m.index < end;
  });
}

/**
 * Shell: the exemption must belong to the command that triggers the rule. The command is split into
 * segments (; && || | newline, comments removed); every segment where the rule matches must have a
 * program/head that matches an exemption, so `tofu apply; echo tofu-guard.sh` or a trailing comment
 * naming the wrapper is not exempt. When the rule matches only across segments, all segments count.
 */
async function exempt(rule, view, ctx, config) {
  const list = rule.exemptIf;
  if (!list || list.length === 0) return false;
  if (view.group === 'shell') {
    const segments = view.shell.segments();
    const offending = [];
    for (const seg of segments) {
      const sub = { ...view, shell: { ...view.shell, text: seg.text, code: seg.code } };
      if (await KINDS[rule.match.kind].run(rule, sub, ctx, config)) offending.push(seg);
    }
    const judged = offending.length > 0 ? offending : segments;
    return judged.length > 0 && judged.every((seg) => headExempt(list, seg.text));
  }
  const subject = view.group === 'file' ? view.edits().map((e) => e.path).join('\n') : JSON.stringify(view.input.tool_input ?? {});
  return list.some((src) => rx(src).test(subject));
}

function describeError(err) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * @param {object} input PreToolUse hook input
 * @param {object} ctx context from createContext
 * @param {{rules: object[], failMode?: string, protectedPaths?: string[], projectRoot?: string}} config resolved config
 * @param {{warn?: (msg: string) => void}} [io]
 * @returns {Promise<{rule: string, reason: string} | null>} a deny verdict, or null to allow
 */
export async function evaluate(input, ctx, config, io = {}) {
  const warn = io.warn ?? (() => {});
  const toolName = input?.tool_name;
  if (typeof toolName !== 'string' || !toolName) return null;
  const view = buildView(input, ctx);
  for (const rule of config.rules) {
    try {
      if (!ruleAppliesToTool(rule, toolName)) continue;
      const hit = await KINDS[rule.match.kind].run(rule, view, ctx, config);
      if (!hit) continue;
      if (!scopeAllows(rule, view, ctx)) continue;
      if (await exempt(rule, view, ctx, config)) continue;
      if (rule.bypass && ctx.bypass.has(String(rule.bypass).toLowerCase())) continue;
      if (rule.grant && grantSatisfied(rule.grant, ctx)) continue;
      const detail = hit.detail ? ` [matched: ${hit.detail}]` : '';
      return { rule: rule.id, reason: `${rule.message}${detail}` };
    } catch (err) {
      const mode = config.failMode ?? (rule.critical ? 'closed' : 'open');
      if (mode === 'closed') {
        return {
          rule: rule.id,
          reason: `The guard hit an internal error while checking rule "${rule.id}" (${describeError(err)}) and fails closed. Retry; if it persists, ask the owner to fix the rule or its module.`,
        };
      }
      warn(`agent-guard: internal error in rule ${rule.id} (${describeError(err)}), allowing (failMode open)`);
    }
  }
  return null;
}
