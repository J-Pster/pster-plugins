import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { lintSkill, lintSkillsDir, parseFrontmatter } from '../skills/skill-creator/scripts/skill-lint.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const cliPath = join(here, '..', 'skills', 'skill-creator', 'scripts', 'skill-lint.mjs')
const skillCreatorDir = join(here, '..', 'skills', 'skill-creator')

function makeTempDir(prefix = 'skill-lint-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function createSkillFixture(parentDir, folderName, skillMd, extraFiles = {}) {
  const dir = join(parentDir, folderName)
  mkdirSync(dir, { recursive: true })
  if (skillMd !== null) {
    writeFileSync(join(dir, 'SKILL.md'), skillMd, 'utf8')
  }
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const full = join(dir, relPath)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return dir
}

test('valid minimal skill passes with 0 findings', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'clean-skill',
      [
        '---',
        'name: clean-skill',
        'description: Inspect SQL query plans and index usage in local Postgres databases.',
        '---',
        '',
        '# Clean Skill',
        '',
        'Read `references/guide.md` before tuning indexes.',
        'Run `scripts/check.mjs` to validate.',
      ].join('\n'),
      {
        'references/guide.md': '# Guide\n\nUse relative paths like `/home/<user>` as placeholders.\n',
        'scripts/check.mjs': 'console.log("ok")\n',
      }
    )
    const res = lintSkill(dir)
    assert.deepEqual(res.findings, [])
    assert.equal(res.name, 'clean-skill')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects missing SKILL.md', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(root, 'empty-skill', null)
    const res = lintSkill(dir)
    assert.equal(res.findings.length, 1)
    assert.equal(res.findings[0].check, 'missing-skill-md')
    assert.equal(res.findings[0].severity, 'error')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects frontmatter not starting at line 1 byte 0 (blank line or heading before ---)', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'bad-start',
      '\n---\nname: bad-start\ndescription: Valid description.\n---\n# Body\n'
    )
    const res = lintSkill(dir)
    assert.ok(res.findings.some((f) => f.check === 'frontmatter-byte-zero' && f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects invalid YAML frontmatter (bare colon in description and missing closing ---)', () => {
  const root = makeTempDir()
  try {
    const dir1 = createSkillFixture(
      root,
      'bare-colon',
      '---\nname: bare-colon\ndescription: Lint skills: fast and strict.\n---\n# Body\n'
    )
    const res1 = lintSkill(dir1)
    assert.ok(res1.findings.some((f) => f.check === 'frontmatter-invalid' && f.severity === 'error'))

    const dir2 = createSkillFixture(root, 'unclosed', '---\nname: unclosed\ndescription: Unclosed frontmatter.\n')
    const res2 = lintSkill(dir2)
    assert.ok(res2.findings.some((f) => f.check === 'frontmatter-invalid' && f.severity === 'error'))

    // Folded block scalar with colons parses cleanly
    const parsed = parseFrontmatter('---\nname: folded\ndescription: >-\n  Lint skills: fast and strict.\n---\n# Body\n')
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data.description, 'Lint skills: fast and strict.')

    // Double-quoted and single-quoted descriptions containing ": "
    const doubleQuoted = parseFrontmatter('---\nname: dq\ndescription: "Lint skills: fast and strict."\n---\n# Body\n')
    assert.equal(doubleQuoted.ok, true)
    assert.equal(doubleQuoted.data.description, 'Lint skills: fast and strict.')

    const singleQuoted = parseFrontmatter("---\nname: sq\ndescription: 'Lint skills: fast and strict.'\n---\n# Body\n")
    assert.equal(singleQuoted.ok, true)
    assert.equal(singleQuoted.data.description, 'Lint skills: fast and strict.')

    // Literal | and keep-chomping / indent block scalars (>+, |+, >2, |2)
    const literalPipe = parseFrontmatter('---\nname: lit\ndescription: |\n  Line one: alpha.\n  Line two: beta.\n---\n# Body\n')
    assert.equal(literalPipe.ok, true)
    assert.equal(literalPipe.data.description, 'Line one: alpha.\nLine two: beta.')

    const foldedKeep = parseFrontmatter('---\nname: fk\ndescription: >+\n  Folded keep:\n  second line.\n---\n# Body\n')
    assert.equal(foldedKeep.ok, true)
    assert.equal(foldedKeep.data.description, 'Folded keep: second line.')

    const literalKeep = parseFrontmatter('---\nname: lk\ndescription: |+\n  First line.\n  Second line.\n---\n# Body\n')
    assert.equal(literalKeep.ok, true)
    assert.equal(literalKeep.data.description, 'First line.\nSecond line.')

    const indentScalar = parseFrontmatter('---\nname: ind\ndescription: >2\n  Indented block: works.\n---\n# Body\n')
    assert.equal(indentScalar.ok, true)
    assert.equal(indentScalar.data.description, 'Indented block: works.')

    // SKILL.md with no --- frontmatter at all
    const noFmDir = createSkillFixture(root, 'no-frontmatter', '# Just Markdown\n\nNo frontmatter block here.\n')
    const noFmRes = lintSkill(noFmDir)
    assert.ok(noFmRes.findings.some((f) => f.check === 'frontmatter-byte-zero' && f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects invalid name slug format and folder mismatch', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'expected-folder',
      '---\nname: Bad--Name\ndescription: Check name validation rules cleanly.\n---\n# Body\n'
    )
    const res = lintSkill(dir)
    const checks = new Set(res.findings.map((f) => f.check))
    assert.ok(checks.has('name-format'))
    assert.ok(checks.has('name-dir-mismatch'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects missing description, XML tags, warn >130 chars, and error >300 chars', () => {
  const root = makeTempDir()
  try {
    const missingDir = createSkillFixture(root, 'no-desc', '---\nname: no-desc\n---\n# Body\n')
    assert.ok(lintSkill(missingDir).findings.some((f) => f.check === 'description-missing' && f.severity === 'error'))

    const xmlDir = createSkillFixture(
      root,
      'xml-desc',
      '---\nname: xml-desc\ndescription: Parse <xml> tags in config files.\n---\n# Body\n'
    )
    assert.ok(lintSkill(xmlDir).findings.some((f) => f.check === 'description-xml' && f.severity === 'error'))

    const warnDesc = 'Analyze TypeScript build graphs and bundle sizes across monorepo packages to locate circular dependencies and slow transforms in CI.'
    assert.ok(warnDesc.length > 130 && warnDesc.length <= 300)
    const warnDir = createSkillFixture(root, 'warn-desc', `---\nname: warn-desc\ndescription: ${warnDesc}\n---\n# Body\n`)
    assert.ok(lintSkill(warnDir).findings.some((f) => f.check === 'description-length' && f.severity === 'warn'))

    const errDesc = `${warnDesc} `.repeat(3).trim()
    assert.ok(errDesc.length > 300)
    const errDir = createSkillFixture(root, 'err-desc', `---\nname: err-desc\ndescription: ${errDesc}\n---\n# Body\n`)
    assert.ok(lintSkill(errDir).findings.some((f) => f.check === 'description-length' && f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects body line count (warn >250, error >500) and byte cap (>24000 bytes)', () => {
  const root = makeTempDir()
  try {
    const warnLines = ['---', 'name: warn-lines', 'description: Short valid description.', '---', ...Array.from({ length: 260 }, (_, i) => `Line ${i}`)]
    const warnDir = createSkillFixture(root, 'warn-lines', warnLines.join('\n'))
    assert.ok(lintSkill(warnDir).findings.some((f) => f.check === 'body-line-count' && f.severity === 'warn'))

    const errLines = ['---', 'name: err-lines', 'description: Short valid description.', '---', ...Array.from({ length: 510 }, (_, i) => `Line ${i}`)]
    const errDir = createSkillFixture(root, 'err-lines', errLines.join('\n'))
    assert.ok(lintSkill(errDir).findings.some((f) => f.check === 'body-line-count' && f.severity === 'error'))

    const bigLine = 'x'.repeat(25000)
    const bigDir = createSkillFixture(root, 'big-bytes', `---\nname: big-bytes\ndescription: Short valid description.\n---\n${bigLine}\n`)
    assert.ok(lintSkill(bigDir).findings.some((f) => f.check === 'body-byte-size' && f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects broken relative links in references/, scripts/, templates/, assets/', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'broken-links',
      [
        '---',
        'name: broken-links',
        'description: Validate links to bundled references and scripts.',
        '---',
        '',
        'Read `references/missing.md` and `templates/missing.md`.',
        'Run `node "${CLAUDE_SKILL_DIR}/scripts/missing.mjs"`.',
        'Exists: `assets/ok.json`.',
      ].join('\n'),
      { 'assets/ok.json': '{}' }
    )
    const res = lintSkill(dir)
    const broken = res.findings.filter((f) => f.check === 'broken-relative-links')
    assert.equal(broken.length, 3)
    assert.ok(broken.every((f) => f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ignores external URLs and non-skill repo paths in relative link checks', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'url-and-repo-paths',
      [
        '---',
        'name: url-and-repo-paths',
        'description: Verify external URLs and repo paths do not trigger broken link errors.',
        '---',
        '',
        'See https://example.com/assets/logo.png and https://github.com/org/repo/blob/main/scripts/run.sh.',
        'Repo doc: `docs/references/overview.md` and `../scripts/shared.sh`.',
        'Valid local link: `./references/guide.md`.',
      ].join('\n'),
      { 'references/guide.md': '# Guide\n' }
    )
    const res = lintSkill(dir)
    assert.deepEqual(res.findings, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects nested reference subdirectories, reference-to-reference chains, and scans nested files', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'nested-refs',
      [
        '---',
        'name: nested-refs',
        'description: Check nested reference depth, chains, and recursive text scanning.',
        '---',
        '',
        'Read `references/a.md`.',
      ].join('\n'),
      {
        'references/a.md': '# A\n\nSee `references/b.md` and [Sub](sub/deep.md).\n',
        'references/b.md': '# B\n\nPlain content.\n',
        'references/sub/deep.md': '# Deep\n\nBad path /home/alice/secret and em dash \u2014 here.\n',
        'templates/nested/tpl.md': 'Another path /Users/bob/project.\n',
      }
    )
    const res = lintSkill(dir)
    assert.ok(res.findings.some((f) => f.check === 'nested-reference-depth' && f.severity === 'warn'))
    const chains = res.findings.filter((f) => f.check === 'nested-reference-chain' && f.severity === 'warn')
    assert.equal(chains.length, 2)
    const paths = res.findings.filter((f) => f.check === 'hardcoded-personal-path' && f.severity === 'error')
    assert.equal(paths.length, 2)
    const emDashes = res.findings.filter((f) => f.check === 'em-dash' && f.severity === 'warn')
    assert.equal(emDashes.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('detects hardcoded personal paths and em dashes (U+2014)', () => {
  const root = makeTempDir()
  try {
    const dir = createSkillFixture(
      root,
      'portability-fail',
      [
        '---',
        'name: portability-fail',
        'description: Check portability rules for paths and punctuation.',
        '---',
        '',
        'Open /home/alice/repo/file.txt and /Users/bob/config.json.',
        'Windows path: C:\\Users\\charlie\\app.exe',
        'Avoid em dash \u2014 use a hyphen instead.',
      ].join('\n')
    )
    const res = lintSkill(dir)
    const pathFindings = res.findings.filter((f) => f.check === 'hardcoded-personal-path')
    const emDashFindings = res.findings.filter((f) => f.check === 'em-dash')
    assert.equal(pathFindings.length, 3)
    assert.equal(emDashFindings.length, 1)
    assert.equal(emDashFindings[0].severity, 'warn')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('warns when side-effect skill omits disable-model-invocation: true and passes when set', () => {
  const root = makeTempDir()
  try {
    const unsafeDir = createSkillFixture(
      root,
      'deploy-prod',
      '---\nname: deploy-prod\ndescription: Deploy release artifacts to production clusters.\n---\n# Deploy\n'
    )
    assert.ok(lintSkill(unsafeDir).findings.some((f) => f.check === 'side-effect-auto-invocation' && f.severity === 'warn'))

    const safeDir = createSkillFixture(
      root,
      'deploy-safe',
      '---\nname: deploy-safe\ndescription: Deploy release artifacts to production clusters.\ndisable-model-invocation: true\n---\n# Deploy\n'
    )
    assert.equal(lintSkill(safeDir).findings.filter((f) => f.check === 'side-effect-auto-invocation').length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('catalog --dir detects trigger-overlap collisions and catalog-budget overflow', () => {
  const root = makeTempDir()
  try {
    createSkillFixture(
      root,
      'sql-audit-one',
      '---\nname: sql-audit-one\ndescription: Audit Postgres schema migrations, indexes, and table locks.\n---\n# One\n'
    )
    createSkillFixture(
      root,
      'sql-audit-two',
      '---\nname: sql-audit-two\ndescription: Audit Postgres schema migrations, indexes, and table locks safely.\n---\n# Two\n'
    )
    createSkillFixture(
      root,
      'manual-deploy',
      '---\nname: manual-deploy\ndescription: Deploy services to production clusters.\ndisable-model-invocation: true\n---\n# Manual\n'
    )

    // Test overlap + custom low budget threshold
    const res = lintSkillsDir(root, { warnBudget: 50, errorBudget: 100 })
    assert.equal(res.catalog.totalSkills, 3)
    assert.equal(res.catalog.autoInvocableSkills, 2)
    assert.ok(res.findings.some((f) => f.check === 'trigger-overlap' && f.severity === 'warn'))
    assert.ok(res.findings.some((f) => f.check === 'catalog-budget' && f.severity === 'error'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI supports --skill, --dir, --json, --strict, and exit codes (0, 1, 2)', () => {
  const usage = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' })
  assert.equal(usage.status, 2)

  const selfStrict = spawnSync(process.execPath, [cliPath, '--skill', skillCreatorDir, '--strict', '--json'], {
    encoding: 'utf8',
  })
  assert.equal(selfStrict.status, 0, selfStrict.stdout + selfStrict.stderr)
  const parsed = JSON.parse(selfStrict.stdout)
  assert.equal(parsed.summary.errors, 0)
  assert.equal(parsed.summary.warnings, 0)
  assert.equal(parsed.skill.name, 'skill-creator')

  const root = makeTempDir()
  try {
    const warnSkill = createSkillFixture(
      root,
      'warn-only',
      '---\nname: warn-only\ndescription: Deploy release artifacts to production clusters.\n---\n# Warn\n'
    )
    const warnNoStrict = spawnSync(process.execPath, [cliPath, '--skill', warnSkill], { encoding: 'utf8' })
    assert.equal(warnNoStrict.status, 0, warnNoStrict.stdout + warnNoStrict.stderr)

    const warnStrict = spawnSync(process.execPath, [cliPath, '--skill', warnSkill, '--strict'], { encoding: 'utf8' })
    assert.equal(warnStrict.status, 1, warnStrict.stdout + warnStrict.stderr)

    const errSkill = createSkillFixture(
      root,
      'err-skill',
      '---\nname: wrong-name\ndescription: Valid description.\n---\n# Err\n'
    )
    const errRun = spawnSync(process.execPath, [cliPath, '--skill', errSkill], { encoding: 'utf8' })
    assert.equal(errRun.status, 1, errRun.stdout + errRun.stderr)

    const dirRun = spawnSync(process.execPath, [cliPath, '--dir', root, '--json'], { encoding: 'utf8' })
    assert.equal(dirRun.status, 1, dirRun.stdout + dirRun.stderr)
    const dirJson = JSON.parse(dirRun.stdout)
    assert.equal(dirJson.catalog.totalSkills, 2)
    assert.ok(dirJson.summary.errors >= 1)
    assert.ok(dirJson.summary.warnings >= 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
