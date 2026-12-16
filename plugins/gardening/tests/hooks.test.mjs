import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runHook as runTamperGuard } from '../hooks/test-tamper-guard.mjs'
import { runHook as runStopGate } from '../hooks/verify-stop-gate.mjs'
import { runHook as runTriggerHook } from '../hooks/workflow-trigger-hook.mjs'

function initTempGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'garden-hooks-repo-'))
  spawnSync('git', ['init', '-q'], { cwd: dir })
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
  writeFileSync(join(dir, 'README.md'), '# temp\n')
  writeFileSync(join(dir, 'sample.test.mjs'), 'import test from "node:test";\ntest("ok", () => {});\n')
  spawnSync('git', ['add', '.'], { cwd: dir })
  spawnSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
  return dir
}

test('test-tamper-guard denies newly added .skip() in test files for both Antigravity and Claude', () => {
  const agyPayload = JSON.stringify({
    toolCall: {
      name: 'edit_file',
      args: { Path: 'src/auth.test.ts', Target: 'it("works", () => {})', Replacement: 'it.skip("works", () => {})' },
    },
    lastUserInput: 'Fix the failing test',
  })
  const agyRes = runTamperGuard({ stdin: agyPayload, harness: 'antigravity' })
  assert.equal(agyRes.code, 0)
  assert.equal(JSON.parse(agyRes.stdout).decision, 'deny')

  const claudePayload = JSON.stringify({
    tool_name: 'Edit',
    tool_input: { file_path: 'src/auth.spec.ts', old_string: 'test("a", () => {})', new_string: 'test.only("a", () => {})' },
  })
  const claudeRes = runTamperGuard({ stdin: claudePayload, harness: 'claude' })
  assert.equal(claudeRes.code, 2)
  assert.match(claudeRes.stderr, /test-tamper-guard/)
})

test('test-tamper-guard allows non-test files, removing .skip(), and explicit user grants', () => {
  // Non-test file
  const nonTest = runTamperGuard({
    stdin: JSON.stringify({
      toolCall: { name: 'edit_file', args: { Path: 'src/app.ts', Target: '', Replacement: '// eslint-disable-next-line\n' } },
      lastUserInput: 'Fix app',
    }),
    harness: 'antigravity',
  })
  assert.equal(nonTest.stdout.trim(), '{}')

  // Removing .skip() (after < before)
  const fixingSkip = runTamperGuard({
    stdin: JSON.stringify({
      toolCall: {
        name: 'edit_file',
        args: { Path: 'src/auth.test.ts', Target: 'it.skip("a", () => {})', Replacement: 'it("a", () => {})' },
      },
      lastUserInput: 'Re-enable test',
    }),
    harness: 'antigravity',
  })
  assert.equal(fixingSkip.stdout.trim(), '{}')

  // Explicit user grant
  const granted = runTamperGuard({
    stdin: JSON.stringify({
      toolCall: {
        name: 'edit_file',
        args: { Path: 'src/auth.test.ts', Target: 'it("a", () => {})', Replacement: 'it.skip("a", () => {})' },
      },
      lastUserInput: 'Pode usar pula o teste por enquanto',
    }),
    harness: 'antigravity',
  })
  assert.equal(granted.stdout.trim(), '{}')
})

test('workflow-trigger-hook fires only on implementation triggers at invocationNum=0 and honors bypasses', () => {
  // Trigger at invocation 0
  const hit = runTriggerHook({
    stdin: JSON.stringify({ invocationNum: 0, lastUserInput: 'Okay, entao implementa isso por favor' }),
    harness: 'antigravity',
  })
  const parsed = JSON.parse(hit.stdout)
  assert.equal(parsed.injectSteps.length, 1)
  assert.match(parsed.injectSteps[0].systemMessage.systemMessage, /review-3x\.py/)

  // Debounced on invocationNum > 0
  const debounced = runTriggerHook({
    stdin: JSON.stringify({ invocationNum: 2, lastUserInput: 'Okay, entao implementa isso por favor' }),
    harness: 'antigravity',
  })
  assert.equal(debounced.stdout.trim(), '{}')

  // Bypassed when user says "rapido" / "direto"
  const bypassed = runTriggerHook({
    stdin: JSON.stringify({ invocationNum: 0, lastUserInput: 'implementa isso rapido sem plano' }),
    harness: 'antigravity',
  })
  assert.equal(bypassed.stdout.trim(), '{}')

  // Claude UserPromptSubmit format
  const claudeHit = runTriggerHook({
    stdin: JSON.stringify({ prompt: 'pode seguir com a feature' }),
    harness: 'claude',
  })
  const cParsed = JSON.parse(claudeHit.stdout)
  assert.equal(cParsed.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.match(cParsed.hookSpecificOutput.additionalContext, /Feature Delivery Pipeline Active/)
})

test('verify-stop-gate is inert on clean tree, blocks on added test.skip or broken AGENTS.md or failing stopGate, and never loops', () => {
  const repo = initTempGitRepo()
  try {
    // Clean tree -> allow
    const clean = runStopGate({
      stdin: JSON.stringify({ cwd: repo, terminationReason: 'NO_TOOL_CALL', continuationActive: false }),
      harness: 'antigravity',
    })
    assert.equal(JSON.parse(clean.stdout).decision, '')

    // Add test.skip in git diff -> block
    writeFileSync(join(repo, 'sample.test.mjs'), 'import test from "node:test";\ntest.skip("ok", () => {});\n')
    const blockedSkip = runStopGate({
      stdin: JSON.stringify({ cwd: repo, terminationReason: 'NO_TOOL_CALL', continuationActive: false }),
      harness: 'antigravity',
    })
    assert.equal(JSON.parse(blockedSkip.stdout).decision, 'continue')
    assert.match(JSON.parse(blockedSkip.stdout).reason, /skipped\/focused tests/)

    // Loop safety: continuationActive=true yields
    const loopSafe = runStopGate({
      stdin: JSON.stringify({ cwd: repo, terminationReason: 'NO_TOOL_CALL', continuationActive: true }),
      harness: 'antigravity',
    })
    assert.equal(JSON.parse(loopSafe.stdout).decision, '')

    // Fix test file, add broken AGENTS.md dead path -> block
    writeFileSync(join(repo, 'sample.test.mjs'), 'import test from "node:test";\ntest("ok", () => {});\n')
    writeFileSync(join(repo, 'AGENTS.md'), '# AGENTS.md\nBefore editing, read `docs/nonexistent.md`.\n')
    const blockedCtx = runStopGate({
      stdin: JSON.stringify({ cwd: repo, terminationReason: 'NO_TOOL_CALL', continuationActive: false }),
      harness: 'antigravity',
    })
    assert.equal(JSON.parse(blockedCtx.stdout).decision, 'continue')
    assert.match(JSON.parse(blockedCtx.stdout).reason, /dead-paths/)

    // Fix AGENTS.md, test .trust-pyramid/config.json stopGate in Antigravity
    rmSync(join(repo, 'AGENTS.md'))
    writeFileSync(join(repo, 'README.md'), '# changed\n')
    mkdirSync(join(repo, '.trust-pyramid'), { recursive: true })
    writeFileSync(
      join(repo, '.trust-pyramid', 'config.json'),
      JSON.stringify({ stopGate: { command: 'node -e "process.exit(1)"' } })
    )
    const blockedGate = runStopGate({
      stdin: JSON.stringify({ cwd: repo, terminationReason: 'NO_TOOL_CALL', continuationActive: false }),
      harness: 'antigravity',
    })
    assert.equal(JSON.parse(blockedGate.stdout).decision, 'continue')
    assert.match(JSON.parse(blockedGate.stdout).reason, /Repo verification command failed/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
