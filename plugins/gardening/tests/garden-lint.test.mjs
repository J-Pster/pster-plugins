import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { auditGlobal, auditRepo, auditSkills } from '../skills/gardening/scripts/garden-lint.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const cliPath = join(here, '..', 'skills', 'gardening', 'scripts', 'garden-lint.mjs')
const templatesDir = join(here, '..', 'skills', 'gardening', 'templates')

function makeTempDir(prefix = 'garden-lint-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('clean repo AGENTS.md with valid commands, paths, and escape hatch passes with 0 findings', () => {
  const dir = makeTempDir()
  try {
    mkdirSync(join(dir, 'docs'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'auth.md'), '# Auth\n')
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'node --test', lint: 'eslint .', typecheck: 'tsc --noEmit' } })
    )
    writeFileSync(
      join(dir, 'AGENTS.md'),
      [
        '# AGENTS.md',
        '',
        '## Commands',
        '| Task | Command |',
        '|---|---|',
        '| Test | `pnpm test` |',
        '| Lint | `pnpm lint` |',
        '| Typecheck | `pnpm typecheck` |',
        '',
        '## Boundaries',
        '- **Always:** Run `pnpm typecheck` and `pnpm test` before claiming done.',
        '- **Never:** Weaken failing tests; fix the root cause instead.',
        '',
        '## Scoped Docs',
        '- Before editing auth handlers, read `docs/auth.md`.',
        '',
        '## Verification & Escape Hatch',
        '- If blocked by missing env vars, stop immediately and return `### Blockers`.',
      ].join('\n')
    )
    // 1-line wrapper should not trigger ssot-drift
    writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n')

    const res = auditRepo(dir)
    assert.deepEqual(res.findings, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('detects size-budget, dead-paths, broken-commands, lint-leakage, emphasis-inflation, bare-prohibitions, init-fossilization, blind-pointers, missing-contract, ssot-drift', () => {
  const dir = makeTempDir()
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }))
    writeFileSync(join(dir, 'biome.json'), '{}')
    writeFileSync(join(dir, 'CLAUDE.md'), '# Divergent duplicate file\nSome other rules.\n')

    const bloatedLines = [
      '# AGENTS.md',
      '## Project Overview',
      '## Directory Structure',
      '```',
      '├── src/',
      '│   ├── a.ts',
      '│   ├── b.ts',
      '└── package.json',
      '```',
      '- Never touch billing.',
      '- Always use 2-space indentation and single quotes.',
      '- See docs/missing-guide.md for info.',
      'CRITICAL IMPORTANT NEVER ALWAYS MUST MANDATORY STRICTLY FORBIDDEN !!!',
      '```bash',
      'pnpm run nonexistent-script',
      'node ./scripts/missing-script.mjs',
      '```',
      ...Array.from({ length: 195 }, (_, i) => `Filler line ${i + 1}`),
    ]
    writeFileSync(join(dir, 'AGENTS.md'), bloatedLines.join('\n'))

    const res = auditRepo(dir)
    const checks = new Set(res.findings.map((f) => f.check))

    assert.ok(checks.has('size-budget'), 'expected size-budget')
    assert.ok(checks.has('ssot-drift'), 'expected ssot-drift')
    assert.ok(checks.has('dead-paths'), 'expected dead-paths')
    assert.ok(checks.has('broken-commands'), 'expected broken-commands')
    assert.ok(checks.has('lint-leakage'), 'expected lint-leakage')
    assert.ok(checks.has('emphasis-inflation'), 'expected emphasis-inflation')
    assert.ok(checks.has('bare-prohibitions'), 'expected bare-prohibitions')
    assert.ok(checks.has('init-fossilization'), 'expected init-fossilization')
    assert.ok(checks.has('blind-pointers'), 'expected blind-pointers')
    assert.ok(checks.has('missing-contract'), 'expected missing-contract')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('detects circular and broken @imports (import-expansion)', () => {
  const dir = makeTempDir()
  try {
    writeFileSync(join(dir, 'a.md'), '@./b.md\n')
    writeFileSync(join(dir, 'b.md'), '@./a.md\n@./missing.md\n')
    writeFileSync(
      join(dir, 'AGENTS.md'),
      '# AGENTS.md\n@./a.md\n## Commands\n`pnpm test`\n## Escape Hatch\nStop and list blockers.\n'
    )

    const res = auditRepo(dir)
    const impFindings = res.findings.filter((f) => f.check === 'import-expansion')
    assert.ok(impFindings.some((f) => f.message.includes('Circular')))
    assert.ok(impFindings.some((f) => f.message.includes('Broken')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('global rules audit checks symlinks, workflow fast-path, and template cleanliness', () => {
  const home = makeTempDir('garden-home-')
  try {
    mkdirSync(join(home, '.agents'), { recursive: true })
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(join(home, '.gemini'), { recursive: true })

    // Workflow without fast path should warn
    const canonical = join(home, '.agents', 'AGENTS.md')
    writeFileSync(
      canonical,
      '# Global\nRun plan-phased then plan-execute then 3 rounds of code review.\n'
    )
    symlinkSync(canonical, join(home, '.claude', 'CLAUDE.md'))
    // Divergent real GEMINI.md triggers ssot-drift
    writeFileSync(join(home, '.gemini', 'GEMINI.md'), '# Separate Gemini rules\n')

    const res = auditGlobal({ homeDir: home })
    const checks = new Set(res.findings.map((f) => f.check))
    assert.ok(checks.has('ssot-drift'), 'expected ssot-drift on divergent global files')
    assert.ok(checks.has('missing-contract'), 'expected missing-contract when workflow lacks fast path')

    // Template global-agents.md should pass cleanly with 0 findings
    const tplRes = auditGlobal({ globalFile: join(templatesDir, 'global-agents.md') })
    assert.deepEqual(tplRes.findings, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('skill-budget flags overflow, verbose descriptions, clusters, and respects disable-model-invocation', () => {
  const dir = makeTempDir('garden-skills-')
  try {
    for (let i = 1; i <= 45; i++) {
      const sdir = join(dir, `proj-skill-${i}`)
      mkdirSync(sdir, { recursive: true })
      const desc =
        i === 1
          ? 'x'.repeat(350)
          : `Concise skill ${i} description that stays well under the 130 char limit.`
      const disable = i > 42 ? 'disable-model-invocation: true\n' : ''
      writeFileSync(
        join(sdir, 'SKILL.md'),
        `---\nname: proj-skill-${i}\ndescription: ${desc}\n${disable}---\n# Skill ${i}\n`
      )
    }

    const res = auditSkills({ skillsDirs: [dir] })
    assert.equal(res.summary.totalSkills, 45)
    assert.equal(res.summary.activeSkills, 42)
    assert.equal(res.summary.manualSkills, 3)
    assert.ok(res.findings.some((f) => f.message.includes('42 active auto-discoverable skills')))
    assert.ok(res.findings.some((f) => f.message.includes('350 chars')))
    assert.ok(res.findings.some((f) => f.message.includes('Prefix cluster "proj-*"')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI exit codes: 0 clean, 1 error/strict-warn, 2 bad usage', () => {
  const bad = spawnSync(process.execPath, [cliPath, '--bogus'], { encoding: 'utf8' })
  assert.equal(bad.status, 2)

  const ok = spawnSync(
    process.execPath,
    [cliPath, '--global-file', join(templatesDir, 'global-agents.md'), '--strict', '--json'],
    { encoding: 'utf8' }
  )
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  const parsed = JSON.parse(ok.stdout)
  assert.equal(parsed.summary.errors, 0)
  assert.equal(parsed.summary.warnings, 0)

  // Symlinked CLI entrypoint must still execute
  const linkDir = makeTempDir('garden-cli-link-')
  try {
    const linkPath = join(linkDir, 'garden-lint.mjs')
    symlinkSync(cliPath, linkPath)
    const viaLink = spawnSync(
      process.execPath,
      [linkPath, '--global-file', join(templatesDir, 'global-agents.md'), '--json'],
      { encoding: 'utf8' }
    )
    assert.equal(viaLink.status, 0, viaLink.stderr)
    assert.equal(JSON.parse(viaLink.stdout).summary.errors, 0)
  } finally {
    rmSync(linkDir, { recursive: true, force: true })
  }
})
