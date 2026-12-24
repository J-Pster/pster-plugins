// helpers.mjs: shared test fixtures for the agent-guard tests (not a test file).

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate } from '../engine/evaluate.mjs';
import { resolveRules } from '../engine/packs.mjs';

export const EM = String.fromCharCode(0x2014);

/** Resolve a rules object (version 1 is added) and fail the test with every error when invalid. */
export function cfg(raw, info = {}) {
  const res = resolveRules({ version: 1, ...raw }, info);
  assert.ok(res.ok, res.ok ? '' : res.errors.join('\n'));
  return res.config;
}

/** Same config restricted to one rule, so a table test asserts exactly that rule. */
export function only(config, id) {
  const rules = config.rules.filter((r) => r.id === id);
  assert.equal(rules.length, 1, `rule ${id} must exist exactly once`);
  return { ...config, rules };
}

/** Context factory with overrides. Grants come from lastUserText, sessionTexts and answers. */
export function ctx({
  cwd = '/repos/main',
  bypass = [],
  lastUserText = '',
  sessionTexts = [],
  answers = [],
  sessionModel = '',
  existing = {},
  junction = () => false,
} = {}) {
  return {
    cwd,
    env: {},
    toolName: '',
    bypass: new Set(bypass),
    now: () => Date.now(),
    grantPool(win) {
      if (win.kind === 'last-message') return { texts: lastUserText ? [{ text: lastUserText }] : [], answers };
      const texts = [lastUserText, ...sessionTexts].filter(Boolean).map((text) => ({ text }));
      return { texts, answers };
    },
    sessionModel: () => sessionModel,
    readExisting: (p) => existing[p] ?? '',
    hasJunctionNodeModules: junction,
  };
}

export const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
export const powershell = (command) => ({ tool_name: 'PowerShell', tool_input: { command } });
export const write = (file_path, content) => ({ tool_name: 'Write', tool_input: { file_path, content } });
export const edit = (file_path, old_string, new_string) => ({ tool_name: 'Edit', tool_input: { file_path, old_string, new_string } });
export const multiEdit = (file_path, edits) => ({ tool_name: 'MultiEdit', tool_input: { file_path, edits } });
export const agent = (tool_input, tool_name = 'Agent') => ({ tool_name, tool_input });

/** Rule id that denies, or null. */
export async function verdict(config, input, c = ctx()) {
  const v = await evaluate(input, c, config);
  return v ? v.rule : null;
}

/** A throwaway directory under os.tmpdir(). */
export function tmp(prefix = 'agent-guard-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Write files (relative path to content) under a directory. */
export function put(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
}

// ------------------------------------------------------------ synthetic transcripts

let seq = 0;
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

export const typed = (text, extra = {}) => ({ type: 'user', timestamp: iso(extra.at ?? 0), message: { role: 'user', content: text }, ...extra.entry });
export const typedBlocks = (text, extra = {}) => ({ type: 'user', timestamp: iso(extra.at ?? 0), message: { role: 'user', content: [{ type: 'text', text }] } });
export const assistantAsk = (id) => ({
  type: 'assistant',
  timestamp: iso(),
  message: { role: 'assistant', model: 'claude-test', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: {} }] },
});
export const assistantText = (model = 'claude-sonnet-test', extra = {}) => ({
  type: 'assistant',
  timestamp: iso(),
  ...extra,
  message: { role: 'assistant', model, content: [{ type: 'text', text: 'ok' }] },
});
export const answerEntry = (id, answers, extra = {}) => ({
  type: 'user',
  timestamp: iso(extra.at ?? 0),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'answered' }] },
  toolUseResult: { questions: [], answers },
  ...extra.entry,
});
export const nextId = () => `toolu_${(seq += 1)}`;

export function writeTranscript(dir, entries, name = 'transcript.jsonl') {
  const path = join(dir, name);
  writeFileSync(path, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`);
  return path;
}
