#!/usr/bin/env node
// Cross-harness deterministic Stop hook:
// 1. Yields immediately if already continuing (loop-safe) or non-normal stop or clean git tree.
// 2. If repo has .trust-pyramid/config.json with stopGate.command, runs it (bridges Antigravity parity with Claude).
// 3. Fast diff hygiene check on any dirty git repo:
//    - Blocks if newly added lines in test files introduce .skip/.only/xit/xdescribe/xtest.
//    - Runs garden-lint.mjs if AGENTS.md/CLAUDE.md/GEMINI.md was modified.
// Supports --harness antigravity (exit 0 + JSON decision) and --harness claude (exit 2 + stderr).

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditRepo } from '../skills/gardening/scripts/garden-lint.mjs'

const CONFIG_REL = '.trust-pyramid/config.json'
const HEAD_FILE = 'gardening-stop-gate-head'
const TAIL_LINES = 40
const TEST_FILE_RE = /(?:^|\/)(?:__tests__\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$)/i
const CONTEXT_FILE_RE = /(?:^|\/)(?:AGENTS|CLAUDE|GEMINI)(?:\.override|\.local)?\.md$/
const ADDED_SKIP_RE = /^\+\s*(?:(?:test|it|describe)\.(?:skip|only|todo)\s*\(|(?:xit|xdescribe|xtest)\s*\()/

function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 5000 })
}

function tail(text, n) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines.slice(-n).join('\n')
}

function findGitRoot(startDir) {
  if (!startDir || !existsSync(startDir)) return null
  const r = git(startDir, ['rev-parse', '--show-toplevel'])
  if (r.error || r.status !== 0) return null
  return r.stdout.trim() || null
}

function walkUpConfig(startDir) {
  let dir = resolve(startDir)
  for (let i = 0; i < 30; i++) {
    const candidate = join(dir, CONFIG_REL)
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

function parseDirtyFiles(porcelain) {
  return porcelain
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .map((l) => l.slice(3).trim().replace(/^"(.*)"$/, '$1'))
}

function checkAddedTestSkips(repoRoot, dirtyFiles) {
  const dirtyTests = dirtyFiles.filter((f) => TEST_FILE_RE.test(f))
  if (dirtyTests.length === 0) return null

  const diff = git(repoRoot, ['diff', '-U0', '--', ...dirtyTests])
  if (diff.error || diff.status !== 0 || !diff.stdout) return null

  const hits = []
  let currentFile = ''
  for (const line of diff.stdout.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6)
    } else if (line.startsWith('+') && !line.startsWith('+++') && ADDED_SKIP_RE.test(line)) {
      hits.push(`${currentFile}: ${line.slice(1).trim()}`)
    }
  }
  if (hits.length === 0) return null
  return (
    `[verify-stop-gate] Newly added skipped/focused tests found in git diff:\n` +
    hits.slice(0, 10).map((h) => `  - ${h}`).join('\n') +
    `\nRemove .skip/.only/xit and fix the root cause (or report ### Blockers) before finishing.`
  )
}

function checkModifiedContextFiles(repoRoot, dirtyFiles) {
  const touched = dirtyFiles.filter((f) => CONTEXT_FILE_RE.test(f))
  if (touched.length === 0) return null

  const report = auditRepo(repoRoot)
  const errors = report.findings.filter((f) => f.severity === 'error')
  if (errors.length === 0) return null

  return (
    `[verify-stop-gate] Modified agent instruction files have ${errors.length} garden-lint error(s):\n` +
    errors.slice(0, 10).map((e) => `  - (${e.check}) ${e.file}:${e.line}: ${e.message}`).join('\n') +
    `\nFix these errors before finishing.`
  )
}

function runTrustPyramidStopGate(repoRoot, harness) {
  // Claude Code already runs ai-trust-pyramid/hooks/stop-gate.mjs natively; avoid double execution there.
  if (harness === 'claude') return null
  const cfgPath = walkUpConfig(repoRoot)
  if (!cfgPath) return null

  let cfg
  try {
    cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
  } catch (err) {
    return `[verify-stop-gate] ${CONFIG_REL} is invalid JSON (${err.message}). Fix it before finishing.`
  }
  const gate = cfg?.stopGate
  if (!gate || typeof gate.command !== 'string' || !gate.command.trim()) return null

  const projectDir = dirname(dirname(cfgPath))
  const timeoutS = Math.min(Number(gate.timeoutSeconds) || 240, 290)
  const child = spawnSync(gate.command, {
    cwd: projectDir,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutS * 1000,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (!child.error && child.status === 0) {
    const head = git(projectDir, ['rev-parse', 'HEAD'])
    const gitDir = git(projectDir, ['rev-parse', '--absolute-git-dir'])
    if (head.status === 0 && gitDir.status === 0) {
      try {
        writeFileSync(join(gitDir.stdout.trim(), HEAD_FILE), `${head.stdout.trim()}\n`)
      } catch {
        // best effort
      }
    }
    return null
  }
  const combined = `${child.stdout || ''}\n${child.stderr || ''}`
  const why = child.error?.code === 'ETIMEDOUT' ? `timed out after ${timeoutS}s` : `exit ${child.status}`
  return (
    `[verify-stop-gate] Repo verification command failed (${why}): ${gate.command}\n` +
    `Last ${TAIL_LINES} lines:\n${tail(combined, TAIL_LINES)}\n` +
    `Fix the failure and rerun before finishing.`
  )
}

export function evaluateStop(input, harness = 'antigravity', fallbackCwd = process.cwd()) {
  // Never loop on our own continuation
  if (input?.continuationActive === true || input?.stop_hook_active === true) {
    return { block: false }
  }
  // In Antigravity, only gate normal completion
  if (harness === 'antigravity' && input?.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
    return { block: false }
  }

  const cwd = (typeof input?.cwd === 'string' && input.cwd) ||
    (Array.isArray(input?.workspacePaths) && input.workspacePaths[0]) ||
    fallbackCwd
  const repoRoot = findGitRoot(cwd)
  if (!repoRoot) return { block: false }

  const statusRes = git(repoRoot, ['status', '--porcelain'])
  if (statusRes.error || statusRes.status !== 0) return { block: false }
  const dirtyFiles = parseDirtyFiles(statusRes.stdout)
  if (dirtyFiles.length === 0) return { block: false }

  const skipError = checkAddedTestSkips(repoRoot, dirtyFiles)
  if (skipError) return { block: true, reason: skipError }

  const contextError = checkModifiedContextFiles(repoRoot, dirtyFiles)
  if (contextError) return { block: true, reason: contextError }

  const gateError = runTrustPyramidStopGate(repoRoot, harness)
  if (gateError) return { block: true, reason: gateError }

  return { block: false }
}

export function runHook({ stdin, harness = 'antigravity', cwd = process.cwd() }) {
  let input = {}
  try {
    input = JSON.parse(stdin || '{}')
  } catch {
    input = {}
  }

  const res = evaluateStop(input, harness, cwd)
  if (!res.block) {
    return {
      stdout: harness === 'antigravity' ? `${JSON.stringify({ decision: '' })}\n` : '',
      stderr: '',
      code: 0,
    }
  }

  if (harness === 'claude') {
    return { stdout: '', stderr: `${res.reason}\n`, code: 2 }
  }
  return {
    stdout: `${JSON.stringify({ decision: 'continue', reason: res.reason })}\n`,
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
