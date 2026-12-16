#!/usr/bin/env node
// Deterministic PreToolUse guard: prevents AI agents from weakening tests (.skip/.only/xit)
// or disabling type/lint checks (@ts-nocheck, eslint-disable) inside test files.
// Supports --harness antigravity (exit 0 + JSON decision) and --harness claude (exit 2 + stderr).

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEST_FILE_RE = /(?:^|[\\/])(?:__tests__[\\/]|.*\.(?:test|spec)\.[cm]?[jt]sx?$)/i

const TAMPER_PATTERNS = [
  { id: 'test-skip', re: /(?:^|[;\n]\s*)(?:test|it|describe)\.(?:skip|only|todo)\s*\(/m, label: 'test/it/describe .skip/.only/.todo' },
  { id: 'x-test', re: /(?:^|[;\n]\s*)(?:xit|xdescribe|xtest)\s*\(/m, label: 'xit/xdescribe/xtest' },
  { id: 'ts-nocheck', re: /(?:^|\n)\s*\/\/\s*@ts-nocheck\b/m, label: '@ts-nocheck' },
  { id: 'eslint-disable', re: /(?:^|\n)\s*\/\*\s*eslint-disable\b|(?:^|\n)\s*\/\/\s*eslint-disable(?:-next-line)?\b/m, label: 'eslint-disable' },
]

const USER_GRANT_RE = /\b(skip\s+the\s+test|disable\s+the\s+test|pula\s+o\s+teste|desabilita\s+o\s+teste|allow\s+test\.skip|permito\s+skip)\b/i

function extractEditPayload(input) {
  // Antigravity shape: { toolCall: { name, args }, lastUserInput }
  const toolName = input?.toolCall?.name || input?.tool_name || ''
  const args = input?.toolCall?.args || input?.tool_input || {}
  const userText = input?.lastUserInput || ''

  const filePath = args.Path || args.file_path || args.TargetFile || ''
  const segments = []

  if (typeof args.Content === 'string') {
    segments.push({ removed: '', added: args.Content })
  } else if (typeof args.content === 'string') {
    segments.push({ removed: '', added: args.content })
  } else if (typeof args.Replacement === 'string') {
    segments.push({ removed: String(args.Target || ''), added: args.Replacement })
  } else if (typeof args.new_string === 'string') {
    segments.push({ removed: String(args.old_string || ''), added: args.new_string })
  } else if (Array.isArray(args.Edits)) {
    for (const e of args.Edits) {
      segments.push({ removed: String(e?.Target || ''), added: String(e?.Replacement || '') })
    }
  } else if (Array.isArray(args.edits)) {
    for (const e of args.edits) {
      segments.push({ removed: String(e?.old_string || ''), added: String(e?.new_string || '') })
    }
  }

  return { toolName, filePath, segments, userText }
}

function countMatches(text, re) {
  const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
  return (text.match(globalRe) || []).length
}

export function evaluate(input) {
  const { toolName, filePath, segments, userText } = extractEditPayload(input)
  if (!/^(?:edit_file|write_file|Edit|Write|MultiEdit)$/i.test(toolName)) {
    return { blocked: false }
  }
  if (!filePath || !TEST_FILE_RE.test(filePath)) {
    return { blocked: false }
  }
  if (USER_GRANT_RE.test(userText)) {
    return { blocked: false }
  }

  const hits = []
  for (const seg of segments) {
    for (const pat of TAMPER_PATTERNS) {
      const before = countMatches(seg.removed, pat.re)
      const after = countMatches(seg.added, pat.re)
      if (after > before) {
        hits.push(pat.label)
      }
    }
  }

  if (hits.length === 0) return { blocked: false }
  const unique = [...new Set(hits)].join(', ')
  return {
    blocked: true,
    reason:
      `[test-tamper-guard] Blocked adding ${unique} in test file "${filePath}". ` +
      `Fix the root cause or stop and report ### Blockers instead of weakening tests.`,
  }
}

export function runHook({ stdin, harness = 'antigravity' }) {
  let input = {}
  try {
    input = JSON.parse(stdin || '{}')
  } catch {
    input = {}
  }

  const res = evaluate(input)
  if (!res.blocked) {
    return { stdout: harness === 'antigravity' ? '{}\n' : '', stderr: '', code: 0 }
  }

  if (harness === 'claude') {
    return { stdout: '', stderr: `${res.reason}\n`, code: 2 }
  }
  return {
    stdout: `${JSON.stringify({ decision: 'deny', reason: res.reason })}\n`,
    stderr: '',
    code: 0,
  }
}

function isEntryPoint() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  }
}

if (isEntryPoint()) {
  const idx = process.argv.indexOf('--harness')
  const harness = idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : 'antigravity'
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  const out = runHook({ stdin: Buffer.concat(chunks).toString('utf8'), harness })
  if (out.stdout) process.stdout.write(out.stdout)
  if (out.stderr) process.stderr.write(out.stderr)
  process.exit(out.code)
}
