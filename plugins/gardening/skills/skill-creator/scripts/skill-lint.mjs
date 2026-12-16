#!/usr/bin/env node
// Zero-dependency deterministic linter for Agent Skills (SKILL.md) and skill catalogs.
// Exit codes: 0 = pass, 1 = errors (or warnings under --strict), 2 = CLI usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Thresholds grounded in agentskills.io, Claude Code, Codex CLI, and Antigravity specs.
const DESC_WARN_CHARS = 130 // Catalog-safe target for 60-100+ skills
const DESC_ERROR_CHARS = 300 // Hard lint ceiling (spec cap is 1024; /skills UI truncates at 250)
const BODY_WARN_LINES = 250 // Target L2 ceiling
const BODY_ERROR_LINES = 500 // agentskills.io soft body cap
const BODY_WARN_BYTES = 20000 // Buffer before Antigravity truncation
const BODY_ERROR_BYTES = 24000 // Antigravity 24,000-byte inline cap
const CATALOG_WARN_CHARS = 12000 // Approaching Claude Code 15k-16k char listing budget
const CATALOG_ERROR_CHARS = 15000 // Claude Code silent-drop threshold
const OVERLAP_THRESHOLD = 0.5 // Pairwise Jaccard token overlap warning threshold

const NAME_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PERSONAL_PATH_RE = /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)([A-Za-z0-9._-]+)/g
const SIDE_EFFECT_RE =
  /\b(deploy|deployments?|commit|commits?|push|release|publish|migrate|migrations?|prod|production|delete|drop|send|email|emails?|sms|billing|payment|payments?|infra|terraform|opentofu)\b/i
const RELATIVE_ASSET_RE =
  /(?<![A-Za-z0-9_./:-])(?:\$\{CLAUDE_SKILL_DIR\}\/|\.\/)?((?:references|scripts|templates|assets)\/[^\s`'")\]}>]+)/g
const MD_LINK_RE = /\[[^\]]+\]\(([^)\s]+)\)/g

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'by', 'can', 'for', 'from', 'has', 'have',
  'in', 'into', 'is', 'it', 'its', 'not', 'of', 'on', 'or', 'out', 'run', 'skill', 'skills',
  'that', 'the', 'their', 'them', 'this', 'to', 'use', 'using', 'via', 'when', 'with', 'without',
  'your', 'you', 'avoid', 'only', 'also', 'all', 'before', 'after', 'over', 'under', 'based',
])

const TEXT_EXTENSIONS = new Set(['.md', '.txt', '.yaml', '.yml', '.json'])

function addFinding(findings, { severity, check, file, line = 1, message }) {
  findings.push({ severity, check, file, line, message })
}

/**
 * Parse YAML frontmatter from SKILL.md without external dependencies.
 * Enforces byte-0 '---' delimiter required by Antigravity and Gemini CLI.
 */
export function parseFrontmatter(raw) {
  const errors = []
  if (raw.charCodeAt(0) === 0xfeff) {
    return { ok: false, byteZeroError: true, data: {}, body: raw, bodyStartLine: 1, errors: ['UTF-8 BOM before opening --- delimiter'] }
  }
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n') && normalized !== '---') {
    return {
      ok: false,
      byteZeroError: true,
      data: {},
      body: normalized,
      bodyStartLine: 1,
      errors: ['SKILL.md must start with --- at line 1 byte 0 (no blank lines, comments, or headings above it)'],
    }
  }

  const lines = normalized.split('\n')
  let closeIdx = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      closeIdx = i
      break
    }
  }

  if (closeIdx === -1) {
    return {
      ok: false,
      byteZeroError: false,
      data: {},
      body: normalized,
      bodyStartLine: 1,
      errors: ['Missing closing --- YAML frontmatter delimiter'],
    }
  }

  const data = {}
  const keyLines = {}
  let i = 1
  while (i < closeIdx) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      i++
      continue
    }

    // Nested indented block under a parent key (e.g. metadata map or YAML list)
    if (/^\s+/.test(line)) {
      i++
      continue
    }

    const match = line.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
    if (!match) {
      errors.push({ line: i + 1, message: `Malformed YAML frontmatter line: ${trimmed}` })
      i++
      continue
    }

    const key = match[1]
    const rest = match[2].trim()
    keyLines[key] = i + 1

    if (/^[>|](?:[+-]\d?|\d+[+-]?)?$/.test(rest)) {
      const folded = rest.startsWith('>')
      const blockLines = []
      i++
      while (i < closeIdx && (lines[i].trim() === '' || /^\s+/.test(lines[i]))) {
        blockLines.push(lines[i].replace(/^\s+/, ''))
        i++
      }
      data[key] = folded ? blockLines.join(' ').replace(/\s+/g, ' ').trim() : blockLines.join('\n').trim()
      continue
    }

    if (rest === '') {
      // Nested map or sequence (e.g. metadata: or allowed-tools:)
      const nested = []
      i++
      while (i < closeIdx && (lines[i].trim() === '' || /^\s+/.test(lines[i]))) {
        const sub = lines[i].trim()
        if (sub && !sub.startsWith('#')) nested.push(sub)
        i++
      }
      data[key] = nested
      continue
    }

    const isQuoted =
      (rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) ||
      (rest.startsWith("'") && rest.endsWith("'") && rest.length >= 2)

    if (!isQuoted && rest.includes(': ')) {
      errors.push({
        line: i + 1,
        message: `Unquoted YAML value for "${key}" contains ": " which breaks strict parsers; quote it or use a block scalar (> or |)`,
      })
    }

    if (isQuoted) {
      data[key] = rest.slice(1, -1)
    } else if (rest === 'true') {
      data[key] = true
    } else if (rest === 'false') {
      data[key] = false
    } else if (/^-?\d+(?:\.\d+)?$/.test(rest)) {
      data[key] = Number(rest)
    } else {
      data[key] = rest
    }
    i++
  }

  const body = lines.slice(closeIdx + 1).join('\n')
  return {
    ok: errors.length === 0,
    byteZeroError: false,
    data,
    keyLines,
    body,
    bodyStartLine: closeIdx + 2,
    errors,
  }
}

function collectSkillAssets(skillDir) {
  const files = []
  const nestedReferenceDirs = []
  const subdirs = ['references', 'templates', 'assets']

  function walk(dirPath, topSub) {
    let entries
    try {
      entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const fullPath = join(dirPath, entry.name)
      if (entry.isDirectory()) {
        if (topSub === 'references') {
          nestedReferenceDirs.push(fullPath)
        }
        walk(fullPath, topSub)
        continue
      }
      if (!entry.isFile()) continue
      const ext = entry.name.includes('.') ? entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase() : ''
      if (TEXT_EXTENSIONS.has(ext)) {
        files.push({ path: fullPath, topSub })
      }
    }
  }

  for (const sub of subdirs) {
    const dirPath = join(skillDir, sub)
    if (!existsSync(dirPath)) continue
    walk(dirPath, sub)
  }
  return { files, nestedReferenceDirs }
}

function scanTextForPathsAndEmDashes(filePath, displayFile, content, findings) {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  for (let idx = 0; idx < lines.length; idx++) {
    const lineText = lines[idx]
    const lineNum = idx + 1

    if (lineText.includes('\u2014')) {
      addFinding(findings, {
        severity: 'warn',
        check: 'em-dash',
        file: displayFile,
        line: lineNum,
        message: 'Contains em dash (U+2014); replace with hyphen, colon, or parentheses',
      })
    }

    PERSONAL_PATH_RE.lastIndex = 0
    let match
    while ((match = PERSONAL_PATH_RE.exec(lineText)) !== null) {
      addFinding(findings, {
        severity: 'error',
        check: 'hardcoded-personal-path',
        file: displayFile,
        line: lineNum,
        message: `Hardcoded personal path "${match[0]}" breaks portability across machines`,
      })
    }
  }
}

function checkRelativeLinks(skillDir, displayFile, raw, findings) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let inFence = false

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    const trimmed = line.trim()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence
      continue
    }

    RELATIVE_ASSET_RE.lastIndex = 0
    let match
    while ((match = RELATIVE_ASSET_RE.exec(line)) !== null) {
      const fullToken = match[0]
      // Inside code fences, only validate explicit ${CLAUDE_SKILL_DIR}/... paths
      if (inFence && !fullToken.includes('${CLAUDE_SKILL_DIR}/')) continue

      let relPath = match[1]
      relPath = relPath.split('#')[0].split('?')[0]
      relPath = relPath.replace(/[.,;:]+$/, '')

      // Skip documentation placeholders and globs
      if (!relPath || /[<>{}*$]/.test(relPath) || relPath.includes('...')) continue

      const target = resolve(skillDir, relPath)
      if (!existsSync(target)) {
        addFinding(findings, {
          severity: 'error',
          check: 'broken-relative-links',
          file: displayFile,
          line: idx + 1,
          message: `Referenced path "${relPath}" does not exist inside skill directory`,
        })
      }
    }
  }
}

function checkNestedReferenceChains(skillDir, refFilePath, displayFile, raw, findings) {
  const referencesDir = resolve(skillDir, 'references')
  const refDirPrefix = referencesDir.endsWith(sep) ? referencesDir : `${referencesDir}${sep}`
  const absRefFile = resolve(refFilePath)
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let inFence = false

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    const trimmed = line.trim()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence
      continue
    }

    const reportedTargets = new Set()

    RELATIVE_ASSET_RE.lastIndex = 0
    let match
    while ((match = RELATIVE_ASSET_RE.exec(line)) !== null) {
      const fullToken = match[0]
      if (inFence && !fullToken.includes('${CLAUDE_SKILL_DIR}/')) continue

      let relPath = match[1]
      relPath = relPath.split('#')[0].split('?')[0]
      relPath = relPath.replace(/[.,;:]+$/, '')
      if (!relPath || !relPath.startsWith('references/') || /[<>{}*$]/.test(relPath) || relPath.includes('...')) {
        continue
      }

      const target = resolve(skillDir, relPath)
      if (target !== absRefFile && target.startsWith(refDirPrefix) && existsSync(target) && !reportedTargets.has(target)) {
        reportedTargets.add(target)
        addFinding(findings, {
          severity: 'warn',
          check: 'nested-reference-chain',
          file: displayFile,
          line: idx + 1,
          message: `Reference file links to another reference "${relPath}"; route through SKILL.md instead of chaining references`,
        })
      }
    }

    if (!inFence) {
      MD_LINK_RE.lastIndex = 0
      let mdMatch
      while ((mdMatch = MD_LINK_RE.exec(line)) !== null) {
        const rawHref = mdMatch[1].trim()
        if (!rawHref || rawHref.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(rawHref)) continue
        const cleanHref = rawHref.split('#')[0].split('?')[0]
        if (!cleanHref) continue
        const target = resolve(dirname(absRefFile), cleanHref)
        if (target !== absRefFile && target.startsWith(refDirPrefix) && existsSync(target) && !reportedTargets.has(target)) {
          reportedTargets.add(target)
          addFinding(findings, {
            severity: 'warn',
            check: 'nested-reference-chain',
            file: displayFile,
            line: idx + 1,
            message: `Reference file links to another reference "${relative(skillDir, target)}"; route through SKILL.md instead of chaining references`,
          })
        }
      }
    }
  }
}

/**
 * Lint a single skill directory containing SKILL.md.
 */
export function lintSkill(skillDir, opts = {}) {
  const absDir = resolve(skillDir)
  const folderName = basename(absDir)
  const skillMdPath = join(absDir, 'SKILL.md')
  const displayFile = opts.baseDir ? relative(opts.baseDir, skillMdPath) : skillMdPath
  const findings = []

  if (!existsSync(skillMdPath)) {
    addFinding(findings, {
      severity: 'error',
      check: 'missing-skill-md',
      file: displayFile,
      line: 1,
      message: `Missing SKILL.md in directory "${folderName}"`,
    })
    return {
      skillDir: absDir,
      folderName,
      name: null,
      description: '',
      descriptionChars: 0,
      lineCount: 0,
      byteSize: 0,
      disableModelInvocation: false,
      findings,
    }
  }

  const rawBuffer = readFileSync(skillMdPath)
  const raw = rawBuffer.toString('utf8')
  const lineCount = raw.replace(/\r\n/g, '\n').split('\n').length
  const byteSize = rawBuffer.byteLength

  const fm = parseFrontmatter(raw)
  if (fm.byteZeroError) {
    addFinding(findings, {
      severity: 'error',
      check: 'frontmatter-byte-zero',
      file: displayFile,
      line: 1,
      message: fm.errors[0],
    })
  } else if (!fm.ok) {
    for (const err of fm.errors) {
      addFinding(findings, {
        severity: 'error',
        check: 'frontmatter-invalid',
        file: displayFile,
        line: typeof err === 'string' ? 1 : err.line,
        message: typeof err === 'string' ? err : err.message,
      })
    }
  }

  const name = typeof fm.data.name === 'string' ? fm.data.name.trim() : ''
  const description = typeof fm.data.description === 'string' ? fm.data.description.trim() : ''
  const disableModelInvocation = fm.data['disable-model-invocation'] === true
  const nameLine = fm.keyLines?.name ?? 1
  const descLine = fm.keyLines?.description ?? 1

  if (!fm.byteZeroError) {
    if (!name) {
      addFinding(findings, {
        severity: 'error',
        check: 'name-missing',
        file: displayFile,
        line: nameLine,
        message: 'Frontmatter "name" is required',
      })
    } else {
      if (name.length > 64 || !NAME_SLUG_RE.test(name)) {
        addFinding(findings, {
          severity: 'error',
          check: 'name-format',
          file: displayFile,
          line: nameLine,
          message: `Skill name "${name}" must be 1-64 chars, lowercase a-z/0-9 with single hyphens only`,
        })
      }
      if (name !== folderName) {
        addFinding(findings, {
          severity: 'error',
          check: 'name-dir-mismatch',
          file: displayFile,
          line: nameLine,
          message: `Frontmatter name "${name}" does not match parent directory "${folderName}"`,
        })
      }
    }

    if (!description) {
      addFinding(findings, {
        severity: 'error',
        check: 'description-missing',
        file: displayFile,
        line: descLine,
        message: 'Frontmatter "description" is required and must be non-empty',
      })
    } else {
      if (/[<>]/.test(description)) {
        addFinding(findings, {
          severity: 'error',
          check: 'description-xml',
          file: displayFile,
          line: descLine,
          message: 'Frontmatter "description" must not contain XML angle brackets (< or >)',
        })
      }
      if (description.length > DESC_ERROR_CHARS) {
        addFinding(findings, {
          severity: 'error',
          check: 'description-length',
          file: displayFile,
          line: descLine,
          message: `Description is ${description.length} chars (hard limit ${DESC_ERROR_CHARS}, target <= ${DESC_WARN_CHARS})`,
        })
      } else if (description.length > DESC_WARN_CHARS) {
        addFinding(findings, {
          severity: 'warn',
          check: 'description-length',
          file: displayFile,
          line: descLine,
          message: `Description is ${description.length} chars (target <= ${DESC_WARN_CHARS} for catalog budget headroom)`,
        })
      }
    }

    if (!disableModelInvocation && SIDE_EFFECT_RE.test(`${name} ${description}`)) {
      addFinding(findings, {
        severity: 'warn',
        check: 'side-effect-auto-invocation',
        file: displayFile,
        line: descLine,
        message: 'Side-effect/external-action skill is missing "disable-model-invocation: true"',
      })
    }
  }

  if (lineCount > BODY_ERROR_LINES) {
    addFinding(findings, {
      severity: 'error',
      check: 'body-line-count',
      file: displayFile,
      line: lineCount,
      message: `SKILL.md has ${lineCount} lines (error > ${BODY_ERROR_LINES}; split deep content into references/)`,
    })
  } else if (lineCount > BODY_WARN_LINES) {
    addFinding(findings, {
      severity: 'warn',
      check: 'body-line-count',
      file: displayFile,
      line: lineCount,
      message: `SKILL.md has ${lineCount} lines (warn > ${BODY_WARN_LINES}; target a compact L2 router)`,
    })
  }

  if (byteSize > BODY_ERROR_BYTES) {
    addFinding(findings, {
      severity: 'error',
      check: 'body-byte-size',
      file: displayFile,
      line: 1,
      message: `SKILL.md is ${byteSize} bytes (exceeds ${BODY_ERROR_BYTES}-byte Antigravity inline cap)`,
    })
  } else if (byteSize > BODY_WARN_BYTES) {
    addFinding(findings, {
      severity: 'warn',
      check: 'body-byte-size',
      file: displayFile,
      line: 1,
      message: `SKILL.md is ${byteSize} bytes (approaching ${BODY_ERROR_BYTES}-byte inline cap)`,
    })
  }

  checkRelativeLinks(absDir, displayFile, raw, findings)
  scanTextForPathsAndEmDashes(skillMdPath, displayFile, raw, findings)

  const { files: extraFiles, nestedReferenceDirs } = collectSkillAssets(absDir)
  for (const nestedDir of nestedReferenceDirs) {
    const nestedDisplay = opts.baseDir ? relative(opts.baseDir, nestedDir) : nestedDir
    addFinding(findings, {
      severity: 'warn',
      check: 'nested-reference-depth',
      file: nestedDisplay,
      line: 1,
      message: `Nested subdirectory "${relative(absDir, nestedDir)}" inside references/; keep references/ flat (1 level deep)`,
    })
  }

  for (const { path: extraPath, topSub } of extraFiles) {
    const extraDisplay = opts.baseDir ? relative(opts.baseDir, extraPath) : extraPath
    const extraContent = readFileSync(extraPath, 'utf8')
    scanTextForPathsAndEmDashes(extraPath, extraDisplay, extraContent, findings)
    if (topSub === 'references') {
      checkNestedReferenceChains(absDir, extraPath, extraDisplay, extraContent, findings)
    }
  }

  return {
    skillDir: absDir,
    folderName,
    name: name || null,
    description,
    descriptionChars: description.length,
    lineCount,
    byteSize,
    disableModelInvocation,
    findings,
  }
}

function tokenizeTriggerText(name, description) {
  const combined = `${name || ''} ${description || ''}`.toLowerCase()
  const tokens = combined.match(/[a-z0-9]{3,}/g) || []
  const set = new Set()
  for (const tok of tokens) {
    if (!STOP_WORDS.has(tok)) set.add(tok)
  }
  return set
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return { score: 0, shared: [] }
  const shared = []
  for (const item of setA) {
    if (setB.has(item)) shared.push(item)
  }
  const unionSize = setA.size + setB.size - shared.length
  return { score: unionSize === 0 ? 0 : shared.length / unionSize, shared }
}

/**
 * Lint a directory containing multiple skill folders, plus catalog-level budget and overlap checks.
 */
export function lintSkillsDir(skillsRoot, opts = {}) {
  const absRoot = resolve(skillsRoot)
  const warnBudget = opts.warnBudget ?? CATALOG_WARN_CHARS
  const errorBudget = opts.errorBudget ?? CATALOG_ERROR_CHARS
  const overlapThreshold = opts.overlapThreshold ?? OVERLAP_THRESHOLD

  const findings = []
  const skills = []

  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    addFinding(findings, {
      severity: 'error',
      check: 'missing-skills-dir',
      file: absRoot,
      line: 1,
      message: `Skills root directory does not exist: ${absRoot}`,
    })
    return {
      skillsRoot: absRoot,
      skills,
      catalog: { totalSkills: 0, autoInvocableSkills: 0, totalDescriptionChars: 0 },
      findings,
    }
  }

  const entries = readdirSync(absRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const candidate = join(absRoot, entry.name)
    let isDir = false
    try {
      isDir = statSync(candidate).isDirectory()
    } catch {
      continue
    }
    if (!isDir) continue
    if (!existsSync(join(candidate, 'SKILL.md'))) continue

    const res = lintSkill(candidate, { baseDir: absRoot })
    skills.push(res)
    findings.push(...res.findings)
  }

  const autoInvocable = skills.filter((s) => !s.disableModelInvocation)
  const totalDescriptionChars = autoInvocable.reduce((sum, s) => sum + s.descriptionChars, 0)

  if (totalDescriptionChars > errorBudget) {
    addFinding(findings, {
      severity: 'error',
      check: 'catalog-budget',
      file: absRoot,
      line: 1,
      message: `Auto-invocable catalog descriptions total ${totalDescriptionChars} chars across ${autoInvocable.length} skills (exceeds ${errorBudget}-char ceiling)`,
    })
  } else if (totalDescriptionChars > warnBudget) {
    addFinding(findings, {
      severity: 'warn',
      check: 'catalog-budget',
      file: absRoot,
      line: 1,
      message: `Auto-invocable catalog descriptions total ${totalDescriptionChars} chars across ${autoInvocable.length} skills (warn > ${warnBudget} chars)`,
    })
  }

  const tokenized = autoInvocable.map((s) => ({
    skill: s,
    tokens: tokenizeTriggerText(s.name || s.folderName, s.description),
  }))

  for (let i = 0; i < tokenized.length; i++) {
    for (let j = i + 1; j < tokenized.length; j++) {
      const a = tokenized[i]
      const b = tokenized[j]
      const { score, shared } = jaccardSimilarity(a.tokens, b.tokens)
      if (score >= overlapThreshold && shared.length >= 2) {
        const nameA = a.skill.name || a.skill.folderName
        const nameB = b.skill.name || b.skill.folderName
        addFinding(findings, {
          severity: 'warn',
          check: 'trigger-overlap',
          file: absRoot,
          line: 1,
          message: `Trigger overlap (${score.toFixed(2)}) between "${nameA}" and "${nameB}" (shared: ${shared.sort().join(', ')})`,
        })
      }
    }
  }

  return {
    skillsRoot: absRoot,
    skills,
    catalog: {
      totalSkills: skills.length,
      autoInvocableSkills: autoInvocable.length,
      totalDescriptionChars,
    },
    findings,
  }
}

function parseCliArgs(argv) {
  const opts = { skill: null, dir: null, json: false, strict: false, help: false, error: null }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--strict') {
      opts.strict = true
    } else if (arg === '--skill') {
      const val = argv[++i]
      if (!val || val.startsWith('--')) {
        opts.error = '--skill requires a directory path'
        return opts
      }
      opts.skill = val
    } else if (arg === '--dir') {
      const val = argv[++i]
      if (!val || val.startsWith('--')) {
        opts.error = '--dir requires a directory path'
        return opts
      }
      opts.dir = val
    } else {
      opts.error = `Unknown argument: ${arg}`
      return opts
    }
  }
  if (!opts.help && !opts.skill && !opts.dir) {
    opts.error = 'Provide --skill <dir> or --dir <skills-root>'
  }
  return opts
}

function formatTextReport(result) {
  const lines = []
  if (result.skill) {
    const s = result.skill
    lines.push(
      `Skill: ${s.name || s.folderName} (${s.lineCount} lines, ${s.byteSize} bytes, desc ${s.descriptionChars} chars)`
    )
  }
  if (result.catalog) {
    const c = result.catalog
    lines.push(
      `Catalog: ${c.totalSkills} skill(s), ${c.autoInvocableSkills} auto-invocable, ${c.totalDescriptionChars} description chars`
    )
  }
  lines.push(`Findings: ${result.summary.errors} error(s), ${result.summary.warnings} warning(s)`)
  for (const f of result.findings) {
    const tag = f.severity === 'error' ? 'ERROR' : 'WARN '
    lines.push(`  [${tag}] (${f.check}) ${f.file}:${f.line} - ${f.message}`)
  }
  return lines.join('\n')
}

export function runCli(argv) {
  const opts = parseCliArgs(argv)
  if (opts.error) {
    console.error(`Usage error: ${opts.error}`)
    return 2
  }
  if (opts.help) {
    console.log('Usage: skill-lint.mjs [--skill <dir>] [--dir <skills-root>] [--json] [--strict]')
    return 0
  }

  const result = { skill: null, catalog: null, findings: [], summary: { errors: 0, warnings: 0 } }

  if (opts.skill) {
    const res = lintSkill(opts.skill)
    result.skill = res
    result.findings.push(...res.findings)
  }
  if (opts.dir) {
    const res = lintSkillsDir(opts.dir)
    result.catalog = res.catalog
    result.findings.push(...res.findings)
  }

  result.summary.errors = result.findings.filter((f) => f.severity === 'error').length
  result.summary.warnings = result.findings.filter((f) => f.severity === 'warn').length

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(formatTextReport(result))
  }

  if (result.summary.errors > 0) return 1
  if (opts.strict && result.summary.warnings > 0) return 1
  return 0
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
  process.exit(runCli(process.argv.slice(2)))
}
