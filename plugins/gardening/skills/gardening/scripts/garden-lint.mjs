#!/usr/bin/env node
// Zero-dependency deterministic context-gardening linter for AI agent rules and skills.
// Supports: AGENTS.md, CLAUDE.md, GEMINI.md, global rules, path-scoped rules, and Agent Skills.
// Exit codes: 0 = pass, 1 = errors (or warnings under --strict), 2 = CLI usage error.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.turbo',
  'coverage',
  'vendor',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
])

const ROOT_CONTEXT_FILENAMES = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  'GEMINI.md',
  '.cursorrules',
  '.windsurfrules',
  '.github/copilot-instructions.md',
]

const LINTER_CONFIG_PATTERNS = [
  /^\.?eslintrc(\..+)?$/,
  /^eslint\.config\.(js|cjs|mjs|ts|cts|mts)$/,
  /^biome\.jsonc?$/,
  /^\.prettierrc(\..+)?$/,
  /^prettier\.config\.(js|cjs|mjs|ts)$/,
  /^ruff\.toml$/,
  /^\.ruff\.toml$/,
  /^\.editorconfig$/,
  /^rustfmt\.toml$/,
  /^\.golangci\.ya?ml$/,
]

const LINT_LEAKAGE_REGEXES = [
  /\b(2|4)[-\s]space(s)?\s+(indent|indentation)\b/i,
  /\buse\s+(single|double)\s+quotes?\b/i,
  /\b(no|always\s+use|omit|require)\s+semicolons?\b/i,
  /\btrailing\s+commas?\b/i,
  /\bsort\s+imports?\s+(alphabetically|by)\b/i,
  /\bmax(?:imum)?\s+line\s+length\b/i,
  /\b(tabs?\s+vs\.?\s+spaces?|use\s+tabs?\s+for\s+indent)\b/i,
  /\bformat\s+(code\s+)?with\s+(2|4)\s+spaces\b/i,
]

const EMPHASIS_TOKEN_RE = /\b(CRITICAL|IMPORTANT|NEVER|ALWAYS|MUST|MANDATORY|STRICTLY|FORBIDDEN|PROHIBITED)\b|!!!+/g

const INIT_BOILERPLATE_HEADING_RE =
  /^#{1,3}\s+(Project Overview|Repository Overview|Codebase Overview|Directory Structure|Folder Structure|Project Structure|Tech Stack|Key Files|Architecture Overview)\s*$/i

const ASCII_TREE_RE = /[├└]──|│\s{2,}[├└]/

const BARE_PROHIBITION_START_RE = /^[-*]\s+(?:\*\*)?(?:Never|Do not|Don't)\b/i
const POSITIVE_ALT_OR_WHY_RE =
  /\b(use|instead|prefer|via|run|keep|ask|stop|escalate|report|move|put|treat|link|return|pass|read|write|check|only|because|so\s+that|since|to\s+avoid|to\s+prevent)\b|—|;/i

const CONDITIONAL_TRIGGER_RE =
  /\b(when|before|after|if|touching|editing|changing|modifying|working\s+on|whenever|unless|on\s+entering|prior\s+to|during|only\s+when)\b/i

const KNOWN_REPO_PATH_PREFIXES = [
  './',
  '../',
  'src/',
  'docs/',
  'doc/',
  'scripts/',
  'packages/',
  'apps/',
  'plugins/',
  'tests/',
  'test/',
  'config/',
  'infra/',
  '.github/',
  '.claude/',
  '.agents/',
  '.cursor/',
  '.gemini/',
]

const BUILTIN_PM_SUBCOMMANDS = new Set([
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'update',
  'up',
  'upgrade',
  'run',
  'exec',
  'dlx',
  'x',
  'create',
  'init',
  'publish',
  'pack',
  'link',
  'unlink',
  'list',
  'ls',
  'outdated',
  'audit',
  'why',
  'info',
  'view',
  'search',
  'login',
  'logout',
  'whoami',
  'config',
  'store',
  'env',
  'patch',
  'prune',
  'dedupe',
  'rebuild',
  'ci',
  'version',
  'help',
  'set',
  'get',
  'test',
  'start',
  'stop',
  'restart',
])

export function estimateTokens(text) {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 4)
}

export function stripFencedCodeBlocks(text) {
  const lines = text.split('\n')
  const kept = []
  let inFence = false
  let fenceChar = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fenceChar = fenceMatch[1][0]
      } else if (fenceMatch[1][0] === fenceChar) {
        inFence = false
        fenceChar = ''
      }
      kept.push('')
      continue
    }
    kept.push(inFence ? '' : line)
  }
  return kept.join('\n')
}

export function extractFencedCodeBlocks(text) {
  const lines = text.split('\n')
  const blocks = []
  let inFence = false
  let fenceChar = ''
  let lang = ''
  let startLine = 0
  let buf = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)/.exec(line)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fenceChar = fenceMatch[1][0]
        lang = (fenceMatch[2] || '').toLowerCase()
        startLine = i + 2
        buf = []
      } else if (fenceMatch[1][0] === fenceChar) {
        blocks.push({ lang, startLine, content: buf.join('\n') })
        inFence = false
        fenceChar = ''
      }
      continue
    }
    if (inFence) buf.push(line)
  }
  return blocks
}

export function parseFrontmatter(text) {
  const normalized = text.replaceAll('\r\n', '\n')
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized)
  if (!match) return { fields: null, body: normalized, bodyStartLine: 1 }

  const fields = new Map()
  const rawLines = match[1].split('\n')
  let currentKey = null
  let multilineBuf = []
  let isMultiline = false

  const flushMultiline = () => {
    if (currentKey && isMultiline) {
      fields.set(currentKey, multilineBuf.join(' ').trim())
    }
    isMultiline = false
    multilineBuf = []
  }

  for (const line of rawLines) {
    if (isMultiline) {
      if (/^\s+/.test(line) || line.trim() === '') {
        multilineBuf.push(line.trim())
        continue
      }
      flushMultiline()
    }
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (pair) {
      currentKey = pair[1]
      const val = pair[2].trim()
      if (val === '>' || val === '|-' || val === '>-' || val === '|') {
        isMultiline = true
        multilineBuf = []
      } else {
        fields.set(currentKey, val.replace(/^(["'])([\s\S]*)\1$/, '$2'))
      }
    }
  }
  flushMultiline()

  const body = normalized.slice(match[0].length)
  const bodyStartLine = match[0].split('\n').length
  return { fields, body, bodyStartLine }
}

function isOneLineImportWrapper(text) {
  const nonEmpty = text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('<!--'))
  if (nonEmpty.length !== 1) return false
  return /^@(?:\{[^}]+\}|(?:\.{0,2}\/)?[A-Za-z0-9_.-]+\.md)$/.test(nonEmpty[0])
}

function resolveImportTargets(text) {
  const prose = stripFencedCodeBlocks(text)
  const lines = prose.split('\n')
  const imports = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    // Match standalone @path.md, @./path.md, @{path.md}, or @[label](path.md)
    const direct = /^@(?:\{([^}]+)\}|((?:\.{0,2}\/)?[\w./-]+\.(?:md|mdc|txt)))$/.exec(line)
    if (direct) {
      imports.push({ line: i + 1, target: (direct[1] || direct[2]).trim() })
      continue
    }
    const mdInclude = /@\[[^\]]*\]\(([^)]+)\)/g
    let m
    while ((m = mdInclude.exec(line)) !== null) {
      imports.push({ line: i + 1, target: m[1].trim() })
    }
  }
  return imports
}

function expandImports(filePath, findings, displayPath) {
  const visited = new Set()
  let expandedBytes = 0
  let expandedLines = 0
  let hasImports = false

  function walk(currentPath, depth, stack) {
    let real
    try {
      real = realpathSync(currentPath)
    } catch {
      real = resolve(currentPath)
    }
    if (stack.has(real)) {
      findings.push({
        check: 'import-expansion',
        severity: 'error',
        file: displayPath,
        line: 1,
        message: `Circular @import detected involving "${basename(currentPath)}".`,
      })
      return
    }
    if (depth > 4) {
      findings.push({
        check: 'import-expansion',
        severity: 'error',
        file: displayPath,
        line: 1,
        message: `@import recursion depth exceeded 4 hops (Claude Code limit) at "${basename(currentPath)}".`,
      })
      return
    }

    let content
    try {
      content = readFileSync(currentPath, 'utf8')
    } catch {
      return
    }

    if (!visited.has(real)) {
      visited.add(real)
      expandedBytes += Buffer.byteLength(content, 'utf8')
      expandedLines += content.replaceAll('\r\n', '\n').split('\n').length
    }

    const nextStack = new Set(stack)
    nextStack.add(real)

    for (const imp of resolveImportTargets(content)) {
      hasImports = true
      const resolved = isAbsolute(imp.target)
        ? imp.target
        : resolve(dirname(currentPath), imp.target)
      if (!existsSync(resolved)) {
        findings.push({
          check: 'import-expansion',
          severity: 'error',
          file: displayPath,
          line: imp.line,
          message: `Broken @import target "${imp.target}" does not exist on disk.`,
        })
        continue
      }
      walk(resolved, depth + 1, nextStack)
    }
  }

  walk(filePath, 0, new Set())
  return { hasImports, expandedBytes, expandedLines }
}

function checkSizeBudget(filePath, content, kind, expanded, findings, displayPath) {
  const lines = content.replaceAll('\r\n', '\n').split('\n').length
  const bytes = Buffer.byteLength(content, 'utf8')
  const chars = content.length
  const tokens = estimateTokens(content)

  if (kind === 'global') {
    if (lines > 120 || bytes > 6000) {
      findings.push({
        check: 'size-budget',
        severity: 'error',
        file: displayPath,
        line: 1,
        message: `Global rules exceed safe cap (${lines} lines, ${bytes} B; target ≤80 lines, hard error >120 lines / 6,000 B Windsurf cap).`,
      })
    } else if (lines > 80) {
      findings.push({
        check: 'size-budget',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Global rules exceed recommended target (${lines} lines; target 40–80 lines to preserve attention budget).`,
      })
    }
  } else if (kind === 'repo-root') {
    if (lines > 200 || bytes > 24000) {
      findings.push({
        check: 'size-budget',
        severity: 'error',
        file: displayPath,
        line: 1,
        message: `Repo root instructions exceed hard cap (${lines} lines, ${bytes} B; hard limit 200 lines / 24,000 B).`,
      })
    } else if (lines > 150) {
      findings.push({
        check: 'size-budget',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Repo root instructions exceed target (${lines} lines; aim for 60–150 lines and move details to scoped docs).`,
      })
    }
  } else if (kind === 'scoped') {
    if (bytes > 24000) {
      findings.push({
        check: 'size-budget',
        severity: 'error',
        file: displayPath,
        line: 1,
        message: `Scoped rule exceeds Antigravity 24 KB per-file cap (${bytes} B).`,
      })
    } else if (chars > 12000) {
      findings.push({
        check: 'size-budget',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Scoped rule exceeds Windsurf 12,000-char workspace cap (${chars} chars).`,
      })
    }
  }

  if (expanded.hasImports && (expanded.expandedLines > 200 || expanded.expandedBytes > 24000)) {
    findings.push({
      check: 'import-expansion',
      severity: 'warn',
      file: displayPath,
      line: 1,
      message: `Eager @imports expand to ${expanded.expandedLines} lines / ${expanded.expandedBytes} B (zero token savings at startup). Replace with conditional pointers.`,
    })
  }

  return { lines, bytes, chars, tokens, expandedLines: expanded.expandedLines, expandedBytes: expanded.expandedBytes }
}

function looksLikeRepoPath(candidate) {
  if (!candidate || candidate.length > 200) return false
  if (/^(https?:|mailto:|file:|#)/.test(candidate)) return false
  if (/[<>{}*?$|&;'"\s]/.test(candidate)) return false
  if (candidate.startsWith('@')) return false
  if (candidate.startsWith('/')) return false
  if (/^(path\/to|foo\/|bar\/|example\/|your-|my-)/i.test(candidate)) return false
  if (KNOWN_REPO_PATH_PREFIXES.some((p) => candidate.startsWith(p))) return true
  if (candidate.includes('/') && /\.(md|mdc|json|ya?ml|mjs|cjs|js|ts|tsx|jsx|py|sh|toml|sql)$/.test(candidate)) {
    return true
  }
  return false
}

function checkDeadPaths(filePath, content, repoRoot, findings, displayPath) {
  if (!repoRoot) return
  const prose = stripFencedCodeBlocks(content)
  const lines = prose.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const candidates = new Set()

    // Markdown links: [label](target)
    const linkRe = /\[[^\]]*\]\(([^)]+)\)/g
    let m
    while ((m = linkRe.exec(line)) !== null) {
      const target = m[1].trim().split('#')[0].split('?')[0]
      if (looksLikeRepoPath(target)) candidates.add(target)
    }

    // Inline backticked paths
    const codeRe = /`([^`\n]+)`/g
    while ((m = codeRe.exec(line)) !== null) {
      const token = m[1].trim().split('#')[0]
      if (looksLikeRepoPath(token)) candidates.add(token)
    }

    // Bare repo paths in prose (strip URLs and inline code first so we don't double-match)
    const bareSource = line
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .replace(/\[[^\]]*\]\([^)]+\)/g, ' ')
    const barePathRe =
      /(?:^|[\s(])((?:\.{1,2}\/|(?:src|docs|doc|scripts|packages|apps|plugins|tests|test|config|infra|\.github|\.claude|\.agents|\.cursor|\.gemini)\/)[A-Za-z0-9_./-]+)/g
    while ((m = barePathRe.exec(bareSource)) !== null) {
      const token = m[1].replace(/[.,;:!?)]+$/, '').split('#')[0]
      if (looksLikeRepoPath(token)) candidates.add(token)
    }

    for (const relTarget of candidates) {
      const cleaned = relTarget.replace(/\/+$/, '')
      const fromFile = resolve(dirname(filePath), cleaned)
      const fromRoot = resolve(repoRoot, cleaned)
      if (!existsSync(fromFile) && !existsSync(fromRoot)) {
        findings.push({
          check: 'dead-paths',
          severity: 'error',
          file: displayPath,
          line: i + 1,
          message: `Referenced path "${relTarget}" does not exist in repository.`,
        })
      }
    }
  }
}

function loadRepoCommandSources(repoRoot) {
  let pkgScripts = null
  const pkgPath = join(repoRoot, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      if (pkg && typeof pkg.scripts === 'object' && pkg.scripts) {
        pkgScripts = new Set(Object.keys(pkg.scripts))
      }
    } catch {
      pkgScripts = null
    }
  }

  let makeTargets = null
  const makePath = join(repoRoot, 'Makefile')
  if (existsSync(makePath)) {
    try {
      const raw = readFileSync(makePath, 'utf8')
      makeTargets = new Set()
      for (const line of raw.split('\n')) {
        const m = /^([A-Za-z0-9_.-]+)\s*:(?!=)/.exec(line)
        if (m && !m[1].startsWith('.')) makeTargets.add(m[1])
      }
    } catch {
      makeTargets = null
    }
  }

  return { pkgScripts, makeTargets }
}

function checkCommandLine(cmd, lineNum, repoRoot, sources, findings, displayPath) {
  const trimmed = cmd.trim().replace(/^\$\s+/, '')
  if (!trimmed || trimmed.startsWith('#')) return

  // npm/pnpm/yarn/bun run <script>
  const runMatch = /^(npm|pnpm|yarn|bun)\s+run\s+([A-Za-z0-9:._-]+)\b/.exec(trimmed)
  if (runMatch && sources.pkgScripts) {
    const scriptName = runMatch[2]
    if (!sources.pkgScripts.has(scriptName)) {
      findings.push({
        check: 'broken-commands',
        severity: 'error',
        file: displayPath,
        line: lineNum,
        message: `Command "${runMatch[0]}" references missing package.json script "${scriptName}".`,
      })
    }
    return
  }

  // pnpm <script> or yarn <script> (non-builtin)
  const shortMatch = /^(pnpm|yarn)\s+([A-Za-z0-9:._-]+)(?:\s|$)/.exec(trimmed)
  if (shortMatch && sources.pkgScripts) {
    const sub = shortMatch[2]
    if (!BUILTIN_PM_SUBCOMMANDS.has(sub) && !sub.startsWith('-') && !sources.pkgScripts.has(sub)) {
      findings.push({
        check: 'broken-commands',
        severity: 'error',
        file: displayPath,
        line: lineNum,
        message: `Command "${shortMatch[1]} ${sub}" references missing package.json script "${sub}".`,
      })
    }
    return
  }

  // make <target>
  const makeMatch = /^make\s+([A-Za-z0-9_.-]+)\b/.exec(trimmed)
  if (makeMatch && sources.makeTargets) {
    const target = makeMatch[1]
    if (!sources.makeTargets.has(target)) {
      findings.push({
        check: 'broken-commands',
        severity: 'error',
        file: displayPath,
        line: lineNum,
        message: `Command "make ${target}" references missing Makefile target "${target}".`,
      })
    }
    return
  }

  // Local script invocation: node/bash/sh ./scripts/foo or ./scripts/foo
  const scriptMatch = /^(?:(?:node|bash|sh|python3?)\s+)?(\.?\/?scripts\/[A-Za-z0-9_./-]+)/.exec(trimmed)
  if (scriptMatch) {
    const scriptRel = scriptMatch[1]
    if (!/[<>*?]/.test(scriptRel) && !existsSync(resolve(repoRoot, scriptRel))) {
      findings.push({
        check: 'broken-commands',
        severity: 'error',
        file: displayPath,
        line: lineNum,
        message: `Command invokes missing local script "${scriptRel}".`,
      })
    }
  }
}

function checkBrokenCommands(content, repoRoot, sources, findings, displayPath) {
  if (!repoRoot) return
  const blocks = extractFencedCodeBlocks(content)
  for (const block of blocks) {
    if (block.lang && !['bash', 'sh', 'shell', 'zsh', 'console', ''].includes(block.lang)) continue
    const blockLines = block.content.split('\n')
    for (let i = 0; i < blockLines.length; i++) {
      checkCommandLine(blockLines[i], block.startLine + i, repoRoot, sources, findings, displayPath)
    }
  }

  // Also check backticked commands inside markdown tables
  const proseLines = stripFencedCodeBlocks(content).split('\n')
  for (let i = 0; i < proseLines.length; i++) {
    const line = proseLines[i]
    if (!line.trim().startsWith('|')) continue
    const codeRe = /`([^`\n]+)`/g
    let m
    while ((m = codeRe.exec(line)) !== null) {
      checkCommandLine(m[1], i + 1, repoRoot, sources, findings, displayPath)
    }
  }
}

function detectLinterConfigs(repoRoot) {
  if (!repoRoot || !existsSync(repoRoot)) return []
  try {
    return readdirSync(repoRoot).filter((name) => LINTER_CONFIG_PATTERNS.some((re) => re.test(name)))
  } catch {
    return []
  }
}

function checkLintLeakage(content, linterConfigs, findings, displayPath) {
  const proseLines = stripFencedCodeBlocks(content).split('\n')
  for (let i = 0; i < proseLines.length; i++) {
    const line = proseLines[i]
    if (!line.trim()) continue
    for (const re of LINT_LEAKAGE_REGEXES) {
      if (re.test(line)) {
        const cfgNote =
          linterConfigs.length > 0
            ? ` (repo already has ${linterConfigs.slice(0, 3).join(', ')})`
            : ''
        findings.push({
          check: 'lint-leakage',
          severity: 'warn',
          file: displayPath,
          line: i + 1,
          message: `Formatting/style rule in prose${cfgNote}: enforce in formatter/linter config and delete prose.`,
        })
        break
      }
    }
  }
}

function checkEmphasisInflation(content, findings, displayPath) {
  const prose = stripFencedCodeBlocks(content).replace(/`[^`\n]+`/g, '')
  const lines = prose.split('\n')
  const matches = prose.match(EMPHASIS_TOKEN_RE) || []
  const count = matches.length
  const lineCount = Math.max(1, lines.length)
  if ((count > 5 && count / lineCount > 0.05) || count > 8) {
    findings.push({
      check: 'emphasis-inflation',
      severity: 'warn',
      file: displayPath,
      line: 1,
      message: `Emphasis inflation detected (${count} ALL-CAPS urgency tokens across ${lineCount} lines). Rewrite as calm imperatives to avoid tool overtriggering.`,
    })
  }
}

function checkBareProhibitions(content, findings, displayPath) {
  const proseLines = stripFencedCodeBlocks(content).split('\n')
  for (let i = 0; i < proseLines.length; i++) {
    const line = proseLines[i].trim()
    if (!BARE_PROHIBITION_START_RE.test(line)) continue
    if (!POSITIVE_ALT_OR_WHY_RE.test(line)) {
      findings.push({
        check: 'bare-prohibitions',
        severity: 'warn',
        file: displayPath,
        line: i + 1,
        message: `Bare prohibition without positive alternative or rationale. Rewrite as "Don't X; use Y instead (because Z)".`,
      })
    }
  }
}

function checkInitFossilization(content, findings, displayPath) {
  const lines = content.replaceAll('\r\n', '\n').split('\n')
  let treeLines = 0
  let firstTreeLine = 0
  const boilerplateHeadings = []

  for (let i = 0; i < lines.length; i++) {
    if (ASCII_TREE_RE.test(lines[i])) {
      treeLines++
      if (!firstTreeLine) firstTreeLine = i + 1
    }
    if (INIT_BOILERPLATE_HEADING_RE.test(lines[i].trim())) {
      boilerplateHeadings.push({ line: i + 1, heading: lines[i].trim() })
    }
  }

  if (treeLines >= 4) {
    findings.push({
      check: 'init-fossilization',
      severity: 'warn',
      file: displayPath,
      line: firstTreeLine,
      message: `ASCII directory tree (${treeLines} lines) duplicates discoverable repo layout and adds token tax. Delete and replace with entry-point pointers.`,
    })
  }
  if (boilerplateHeadings.length >= 2) {
    findings.push({
      check: 'init-fossilization',
      severity: 'warn',
      file: displayPath,
      line: boilerplateHeadings[0].line,
      message: `Boilerplate /init overview sections (${boilerplateHeadings.map((h) => h.heading).join(', ')}) likely duplicate README/package.json.`,
    })
  }
}

function checkBlindPointers(content, findings, displayPath) {
  const proseLines = stripFencedCodeBlocks(content).split('\n')
  let tableHasTriggerHeader = false

  for (let i = 0; i < proseLines.length; i++) {
    const line = proseLines[i].trim()
    if (!line) {
      tableHasTriggerHeader = false
      continue
    }
    if (line.startsWith('|')) {
      if (/\|\s*(when|trigger|scope|condition|use\s+when)/i.test(line)) {
        tableHasTriggerHeader = true
        continue
      }
      if (/^\|[\s-:|]+\|$/.test(line)) continue
    } else {
      tableHasTriggerHeader = false
    }

    if (line.startsWith('#')) continue
    // Detect references to docs/*.md or SKILL.md (skipping bare @imports)
    if (/^@/.test(line)) continue
    const refMatch = /(?:\bdocs\/[\w./-]+\.md\b|\bSKILL\.md\b|\[[^\]]+\]\([^)]*\.md\))/.exec(line)
    if (!refMatch) continue
    if (tableHasTriggerHeader) continue
    if (!CONDITIONAL_TRIGGER_RE.test(line)) {
      findings.push({
        check: 'blind-pointers',
        severity: 'warn',
        file: displayPath,
        line: i + 1,
        message: `Pointer "${refMatch[0]}" lacks a conditional read trigger (e.g., "Before editing X, read ...").`,
      })
    }
  }
}

function checkMissingContract(content, kind, findings, displayPath) {
  const lower = content.toLowerCase()

  if (kind === 'repo-root') {
    const hasCommands =
      /##\s*(commands|verification|testing|scripts|dev|build)\b/i.test(content) ||
      extractFencedCodeBlocks(content).some((b) => /\b(test|lint|typecheck|build|check)\b/.test(b.content))
    const hasEscapeHatch =
      /\b(blockers?|escape\s+hatch|if\s+blocked|when\s+blocked|stop\s+and\s+ask|escalat)/i.test(lower)

    if (!hasCommands) {
      findings.push({
        check: 'missing-contract',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Repo root instructions lack an executable Commands / Verification section.`,
      })
    }
    if (!hasEscapeHatch) {
      findings.push({
        check: 'missing-contract',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Repo root instructions lack an explicit Escape Hatch / Blockers stop rule.`,
      })
    }
  } else if (kind === 'global') {
    const hasHeavyWorkflow = /\b(plan-phased|plan-execute|code\s+review|pipeline|phased\s+plan)\b/i.test(lower)
    const hasFastPath =
      /\b(fast\s+path|tier\s*0|trivial|1[-–]2\s+files|r[aá]pido|direto|skip\s+(?:the\s+)?plan)\b/i.test(lower)
    if (hasHeavyWorkflow && !hasFastPath) {
      findings.push({
        check: 'missing-contract',
        severity: 'warn',
        file: displayPath,
        line: 1,
        message: `Global rules encode a multi-step workflow without a Tier 0 Fast Path for trivial/1–2 file tasks.`,
      })
    }
  }
}

function collectRepoInstructionFiles(repoRoot) {
  const rootFiles = []
  const scopedFiles = []
  const nestedFiles = []

  for (const rel of ROOT_CONTEXT_FILENAMES) {
    const full = join(repoRoot, rel)
    if (existsSync(full)) rootFiles.push({ path: full, rel })
  }

  // Scoped rule directories
  const scopedDirs = [
    { dir: join(repoRoot, '.claude', 'rules'), exts: ['.md'] },
    { dir: join(repoRoot, '.agents', 'rules'), exts: ['.md'] },
    { dir: join(repoRoot, '.cursor', 'rules'), exts: ['.mdc'] },
    { dir: join(repoRoot, '.github', 'instructions'), exts: ['.md'] },
    { dir: join(repoRoot, '.windsurf', 'rules'), exts: ['.md'] },
    { dir: join(repoRoot, '.devin', 'rules'), exts: ['.md'] },
  ]

  function walkScoped(dir, exts) {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walkScoped(full, exts)
      else if (entry.isFile() && exts.includes(extname(entry.name))) {
        scopedFiles.push({ path: full, rel: relative(repoRoot, full) })
      }
    }
  }
  for (const s of scopedDirs) walkScoped(s.dir, s.exts)

  // Nested subdir AGENTS.md / CLAUDE.md / GEMINI.md
  function walkNested(dir, depth) {
    if (depth > 6) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        walkNested(join(dir, entry.name), depth + 1)
      } else if (
        depth > 0 &&
        (entry.name === 'AGENTS.md' ||
          entry.name === 'AGENTS.override.md' ||
          entry.name === 'CLAUDE.md' ||
          entry.name === 'GEMINI.md')
      ) {
        const full = join(dir, entry.name)
        nestedFiles.push({ path: full, rel: relative(repoRoot, full) })
      }
    }
  }
  walkNested(repoRoot, 0)

  return { rootFiles, scopedFiles, nestedFiles }
}

function checkRepoSsotDrift(repoRoot, rootFiles, findings) {
  const uniqueCanonical = new Map() // realpath -> rel[]
  for (const f of rootFiles) {
    if (f.rel === 'CLAUDE.local.md' || f.rel === 'AGENTS.override.md') continue
    let content = ''
    try {
      content = readFileSync(f.path, 'utf8')
    } catch {
      continue
    }
    if (isOneLineImportWrapper(content)) continue
    let real
    try {
      real = realpathSync(f.path)
    } catch {
      real = resolve(f.path)
    }
    if (!uniqueCanonical.has(real)) uniqueCanonical.set(real, [])
    uniqueCanonical.get(real).push(f.rel)
  }

  if (uniqueCanonical.size >= 2) {
    const names = [...uniqueCanonical.values()].map((arr) => arr[0]).join(', ')
    findings.push({
      check: 'ssot-drift',
      severity: 'error',
      file: [...uniqueCanonical.values()][0][0],
      line: 1,
      message: `Multiple divergent root instruction files (${names}). Keep AGENTS.md canonical and bridge others via symlink, 1-line @AGENTS.md wrapper, or .gemini/settings.json.`,
    })
  }

  // Check .gemini/settings.json if present alongside pure AGENTS.md (no GEMINI.md)
  const hasAgents = rootFiles.some((f) => f.rel === 'AGENTS.md')
  const hasGemini = rootFiles.some((f) => f.rel === 'GEMINI.md')
  const geminiSettingsPath = join(repoRoot, '.gemini', 'settings.json')
  if (hasAgents && !hasGemini && existsSync(geminiSettingsPath)) {
    try {
      const cfg = JSON.parse(readFileSync(geminiSettingsPath, 'utf8'))
      const fileNames = cfg?.context?.fileName
      const list = Array.isArray(fileNames) ? fileNames : typeof fileNames === 'string' ? [fileNames] : []
      if (!list.includes('AGENTS.md')) {
        findings.push({
          check: 'ssot-drift',
          severity: 'warn',
          file: '.gemini/settings.json',
          line: 1,
          message: `Repo uses AGENTS.md without GEMINI.md, but .gemini/settings.json does not include "AGENTS.md" in context.fileName.`,
        })
      }
    } catch {
      // ignore invalid json here
    }
  }
}

export function auditRepo(repoRoot) {
  const absRoot = resolve(repoRoot)
  const findings = []
  const fileMetrics = []

  const { rootFiles, scopedFiles, nestedFiles } = collectRepoInstructionFiles(absRoot)
  const sources = loadRepoCommandSources(absRoot)
  const linterConfigs = detectLinterConfigs(absRoot)

  checkRepoSsotDrift(absRoot, rootFiles, findings)

  const seenReal = new Set()
  const inspectFile = (f, kind) => {
    let real
    try {
      real = realpathSync(f.path)
    } catch {
      real = resolve(f.path)
    }
    if (seenReal.has(real)) return null
    seenReal.add(real)

    const content = readFileSync(f.path, 'utf8')
    if (isOneLineImportWrapper(content)) {
      expandImports(f.path, findings, f.rel)
      return { file: f.rel, kind, wrapper: true, bytes: Buffer.byteLength(content, 'utf8'), lines: 1 }
    }

    const expanded = expandImports(f.path, findings, f.rel)
    const size = checkSizeBudget(f.path, content, kind, expanded, findings, f.rel)
    checkDeadPaths(f.path, content, absRoot, findings, f.rel)
    checkBrokenCommands(content, absRoot, sources, findings, f.rel)
    checkLintLeakage(content, linterConfigs, findings, f.rel)
    checkEmphasisInflation(content, findings, f.rel)
    checkBareProhibitions(content, findings, f.rel)
    checkInitFossilization(content, findings, f.rel)
    checkBlindPointers(content, findings, f.rel)
    checkMissingContract(content, kind, findings, f.rel)

    const metric = { file: f.rel, kind, ...size }
    fileMetrics.push(metric)
    return metric
  }

  let rootBytes = 0
  for (const f of rootFiles) {
    const m = inspectFile(f, 'repo-root')
    if (m && f.rel === 'AGENTS.md') rootBytes = m.bytes
  }
  for (const f of scopedFiles) inspectFile(f, 'scoped')
  for (const f of nestedFiles) {
    const m = inspectFile(f, 'scoped')
    if (m && rootBytes + m.bytes > 32768) {
      findings.push({
        check: 'size-budget',
        severity: 'error',
        file: f.rel,
        line: 1,
        message: `Cumulative root + nested chain (${rootBytes + m.bytes} B) exceeds Codex 32 KiB (32,768 B) cap and will truncate silently.`,
      })
    }
  }

  return { target: absRoot, files: fileMetrics, findings }
}

export function auditGlobal(options = {}) {
  const home = options.homeDir || homedir()
  const findings = []
  const fileMetrics = []

  const candidates = options.globalFile
    ? [resolve(options.globalFile)]
    : [
        join(home, '.agents', 'AGENTS.md'),
        join(home, '.claude', 'CLAUDE.md'),
        join(home, '.codex', 'AGENTS.md'),
        join(home, '.gemini', 'GEMINI.md'),
        join(home, '.gemini', 'AGENTS.md'),
      ]

  const existing = candidates.filter((p) => existsSync(p))
  const uniqueCanonical = new Map()
  for (const p of existing) {
    const content = readFileSync(p, 'utf8')
    if (isOneLineImportWrapper(content)) continue
    let real
    try {
      real = realpathSync(p)
    } catch {
      real = resolve(p)
    }
    if (!uniqueCanonical.has(real)) uniqueCanonical.set(real, [])
    uniqueCanonical.get(real).push(p)
  }

  if (uniqueCanonical.size >= 2) {
    const list = [...uniqueCanonical.values()].map((v) => v[0]).join(', ')
    findings.push({
      check: 'ssot-drift',
      severity: 'error',
      file: [...uniqueCanonical.values()][0][0],
      line: 1,
      message: `Divergent global rule files (${list}). Keep ~/.agents/AGENTS.md canonical and symlink provider files to it.`,
    })
  }

  for (const [real, aliases] of uniqueCanonical.entries()) {
    const displayPath = aliases[0]
    const content = readFileSync(real, 'utf8')
    const expanded = expandImports(real, findings, displayPath)
    const size = checkSizeBudget(real, content, 'global', expanded, findings, displayPath)
    checkLintLeakage(content, [], findings, displayPath)
    checkEmphasisInflation(content, findings, displayPath)
    checkBareProhibitions(content, findings, displayPath)
    checkInitFossilization(content, findings, displayPath)
    checkBlindPointers(content, findings, displayPath)
    checkMissingContract(content, 'global', findings, displayPath)

    fileMetrics.push({ file: displayPath, resolved: real, aliases, kind: 'global', ...size })
  }

  return { files: fileMetrics, findings }
}

export function auditSkills(options = {}) {
  const home = options.homeDir || homedir()
  const dirs = options.skillsDirs && options.skillsDirs.length > 0
    ? options.skillsDirs.map((d) => ({ dir: resolve(d), scope: 'custom' }))
    : [
        { dir: join(home, '.agents', 'skills'), scope: 'global' },
        ...(options.repoRoot
          ? [
              { dir: join(resolve(options.repoRoot), '.agents', 'skills'), scope: 'repo' },
              { dir: join(resolve(options.repoRoot), '.claude', 'skills'), scope: 'repo' },
            ]
          : []),
      ]

  const findings = []
  const skills = []
  const seenReal = new Set()

  for (const { dir, scope } of dirs) {
    if (!existsSync(dir)) continue
    let entries
    try {
      entries = readdirSync(dir)
    } catch {
      continue
    }
    for (const entry of entries) {
      const skillDir = join(dir, entry)
      let st
      try {
        st = statSync(skillDir)
      } catch {
        continue
      }
      if (!st.isDirectory()) continue
      const skillFile = join(skillDir, 'SKILL.md')
      if (!existsSync(skillFile)) continue

      let real
      try {
        real = realpathSync(skillFile)
      } catch {
        real = resolve(skillFile)
      }
      if (seenReal.has(real)) continue
      seenReal.add(real)

      const raw = readFileSync(skillFile, 'utf8')
      const lines = raw.replaceAll('\r\n', '\n').split('\n').length
      const { fields } = parseFrontmatter(raw)
      const name = fields?.get('name') || entry
      const description = fields?.get('description') || ''
      const disableAuto = (fields?.get('disable-model-invocation') || '').toLowerCase() === 'true'
      const metadataChars = name.length + description.length

      skills.push({
        name,
        scope,
        file: skillFile,
        lines,
        descriptionChars: description.length,
        metadataChars,
        disableAuto,
      })

      if (lines > 500) {
        findings.push({
          check: 'skill-budget',
          severity: 'warn',
          file: skillFile,
          line: 1,
          message: `SKILL.md has ${lines} lines (>500-line L2 target). Move deep details into references/.`,
        })
      }
      if (!disableAuto && description.length > 1024) {
        findings.push({
          check: 'skill-budget',
          severity: 'error',
          file: skillFile,
          line: 1,
          message: `Skill "${name}" description is ${description.length} chars (exceeds 1,024-char Agent Skills spec limit).`,
        })
      } else if (!disableAuto && description.length > 130) {
        findings.push({
          check: 'skill-budget',
          severity: 'warn',
          file: skillFile,
          line: 1,
          message: `Skill "${name}" description is ${description.length} chars (target ≤130 chars to prevent catalog truncation).`,
        })
      }
    }
  }

  const activeSkills = skills.filter((s) => !s.disableAuto)
  const manualSkills = skills.filter((s) => s.disableAuto)
  const activeMetadataChars = activeSkills.reduce((sum, s) => sum + s.metadataChars, 0)

  if (activeSkills.length > 60) {
    findings.push({
      check: 'skill-budget',
      severity: 'error',
      file: dirs[0]?.dir || 'skills',
      line: 1,
      message: `${activeSkills.length} active auto-discoverable skills (hard threshold >60). Evict repo-specific skills, mark manual skills disable-model-invocation: true, or merge clusters.`,
    })
  } else if (activeSkills.length > 40) {
    findings.push({
      check: 'skill-budget',
      severity: 'warn',
      file: dirs[0]?.dir || 'skills',
      line: 1,
      message: `${activeSkills.length} active auto-discoverable skills (target ≤35–40 to avoid silent truncation).`,
    })
  }

  if (activeMetadataChars > 15000) {
    findings.push({
      check: 'skill-budget',
      severity: 'error',
      file: dirs[0]?.dir || 'skills',
      line: 1,
      message: `Active skill metadata totals ${activeMetadataChars} chars (exceeds ~15,000-char catalog budget; harnesses will silently drop skills).`,
    })
  } else if (activeMetadataChars > 12000) {
    findings.push({
      check: 'skill-budget',
      severity: 'warn',
      file: dirs[0]?.dir || 'skills',
      line: 1,
      message: `Active skill metadata totals ${activeMetadataChars} chars (approaching 15,000-char catalog cap).`,
    })
  }

  // Detect prefix clusters (≥4 active global skills sharing first hyphen prefix)
  const prefixCounts = new Map()
  for (const s of activeSkills) {
    if (s.scope !== 'global' && s.scope !== 'custom') continue
    const prefix = s.name.split('-')[0]
    if (!prefix || prefix.length < 2) continue
    if (!prefixCounts.has(prefix)) prefixCounts.set(prefix, [])
    prefixCounts.get(prefix).push(s.name)
  }
  const clusters = [...prefixCounts.entries()]
    .filter(([, list]) => list.length >= 4)
    .sort((a, b) => b[1].length - a[1].length)

  for (const [prefix, list] of clusters) {
    findings.push({
      check: 'skill-budget',
      severity: 'warn',
      file: dirs[0]?.dir || 'skills',
      line: 1,
      message: `Prefix cluster "${prefix}-*" has ${list.length} active skills (${list.slice(0, 5).join(', ')}${list.length > 5 ? ', ...' : ''}). Consider moving repo-specific skills out of global home or collapsing into 1 domain router.`,
    })
  }

  const topVerbose = [...activeSkills]
    .sort((a, b) => b.descriptionChars - a.descriptionChars)
    .slice(0, 10)
    .map((s) => ({ name: s.name, descriptionChars: s.descriptionChars, lines: s.lines }))

  return {
    summary: {
      totalSkills: skills.length,
      activeSkills: activeSkills.length,
      manualSkills: manualSkills.length,
      activeMetadataChars,
      clusters: clusters.map(([prefix, list]) => ({ prefix, count: list.length, skills: list })),
      topVerbose,
    },
    findings,
  }
}

function parseCliArgs(argv) {
  const opts = {
    repo: null,
    global: false,
    globalFile: null,
    skills: false,
    skillsDirs: [],
    json: false,
    strict: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--repo') {
      if (!argv[i + 1]) return { error: '--repo requires a path' }
      opts.repo = argv[++i]
    } else if (arg === '--global') {
      opts.global = true
    } else if (arg === '--global-file') {
      if (!argv[i + 1]) return { error: '--global-file requires a path' }
      opts.global = true
      opts.globalFile = argv[++i]
    } else if (arg === '--skills') {
      opts.skills = true
    } else if (arg === '--skills-dir') {
      if (!argv[i + 1]) return { error: '--skills-dir requires a path' }
      opts.skills = true
      opts.skillsDirs.push(argv[++i])
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--strict') {
      opts.strict = true
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else {
      return { error: `Unknown argument: ${arg}` }
    }
  }

  if (!opts.help && !opts.repo && !opts.global && !opts.skills) {
    opts.repo = '.'
  }
  return opts
}

function formatTextReport(result) {
  const lines = []
  lines.push('Context Gardening Lint Report')
  lines.push('=============================')

  if (result.global) {
    lines.push(`\n[Global Rules] ${result.global.files.length} canonical file(s)`)
    for (const f of result.global.files) {
      lines.push(`  - ${f.file}: ${f.lines} lines, ${f.bytes} B (~${f.tokens} tok)`)
    }
  }
  if (result.repo) {
    lines.push(`\n[Repo Rules] ${result.repo.target} (${result.repo.files.length} file(s))`)
    for (const f of result.repo.files) {
      lines.push(`  - ${f.file} [${f.kind}]: ${f.lines} lines, ${f.bytes} B (~${f.tokens} tok)`)
    }
  }
  if (result.skills) {
    const s = result.skills.summary
    lines.push(
      `\n[Skills Budget] ${s.activeSkills} active / ${s.manualSkills} manual (${s.totalSkills} total), ${s.activeMetadataChars} metadata chars`
    )
    if (s.clusters.length > 0) {
      lines.push(
        `  Clusters: ${s.clusters.map((c) => `${c.prefix}-* (${c.count})`).join(', ')}`
      )
    }
  }

  lines.push(`\nFindings: ${result.summary.errors} error(s), ${result.summary.warnings} warning(s)`)
  for (const f of result.findings) {
    const tag = f.severity === 'error' ? 'ERROR' : 'WARN '
    lines.push(`  [${tag}] (${f.check}) ${f.file}:${f.line} — ${f.message}`)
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
    console.log(
      'Usage: garden-lint.mjs [--repo <path>] [--global] [--global-file <path>] [--skills] [--skills-dir <path>] [--json] [--strict]'
    )
    return 0
  }

  const result = { repo: null, global: null, skills: null, findings: [], summary: { errors: 0, warnings: 0 } }
  if (opts.global) {
    result.global = auditGlobal({ globalFile: opts.globalFile })
    result.findings.push(...result.global.findings)
  }
  if (opts.repo) {
    result.repo = auditRepo(opts.repo)
    result.findings.push(...result.repo.findings)
  }
  if (opts.skills) {
    result.skills = auditSkills({ repoRoot: opts.repo, skillsDirs: opts.skillsDirs })
    result.findings.push(...result.skills.findings)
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
