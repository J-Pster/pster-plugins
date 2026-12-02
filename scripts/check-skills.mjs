#!/usr/bin/env node
// Checks that every skill stays loadable by any agent that reads the open Agent Skills format.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pluginsDir = join(root, 'plugins')
const MAX_NAME = 64
const MAX_DESCRIPTION = 1024
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const CLAUDE_ONLY = [
  { pattern: /mcp__[A-Za-z0-9_-]+/, why: 'a Claude Code MCP tool name; say what to do in plain words' },
  { pattern: /CLAUDE_PLUGIN_ROOT/, why: 'only Claude Code expands it; use the skill folder instead' }
]
const SKILL_DIR_VARIABLE = '${CLAUDE_SKILL_DIR}'
const PATHS_NOTE = '**Paths:**'

const errors = []
const fail = (file, message) => errors.push(`${relative(root, file)}: ${message}`)

function listDirs(dir) {
  return readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory())
}

function listMarkdown(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => join(entry.parentPath, entry.name))
}

function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!match) return null
  const fields = new Map()
  for (const line of match[1].split('\n')) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (pair) fields.set(pair[1], pair[2].trim().replace(/^(["'])([\s\S]*)\1$/, '$2'))
  }
  return fields
}

function checkSkill(skillDir) {
  const skillFile = join(skillDir, 'SKILL.md')
  if (!existsSync(skillFile)) return fail(skillDir, 'missing SKILL.md')
  const text = readFileSync(skillFile, 'utf8').replaceAll('\r\n', '\n')
  const fields = parseFrontmatter(text)
  if (!fields) return fail(skillFile, 'missing frontmatter')

  const name = fields.get('name')
  const description = fields.get('description')
  if (!name) fail(skillFile, 'frontmatter has no name')
  else if (name !== basename(skillDir)) fail(skillFile, `name "${name}" must equal the folder name "${basename(skillDir)}"`)
  else if (name.length > MAX_NAME || !SKILL_NAME.test(name)) fail(skillFile, `name "${name}" must be lowercase letters, digits and single hyphens, up to ${MAX_NAME}`)
  if (!description) fail(skillFile, 'frontmatter has no one-line description')
  else if (description.length > MAX_DESCRIPTION) fail(skillFile, `description has ${description.length} characters, the limit is ${MAX_DESCRIPTION}`)

  if (text.includes(SKILL_DIR_VARIABLE) && !text.includes(PATHS_NOTE)) {
    fail(skillFile, `uses ${SKILL_DIR_VARIABLE} without the "${PATHS_NOTE}" note that tells other agents what it means`)
  }
  for (const file of listMarkdown(skillDir)) {
    const content = readFileSync(file, 'utf8')
    for (const { pattern, why } of CLAUDE_ONLY) {
      const found = pattern.exec(content)
      if (found) fail(file, `"${found[0]}" is ${why}`)
    }
    if (content.includes('AskUserQuestion') && !/plain text|plain words/.test(content)) {
      fail(file, 'names AskUserQuestion without saying what to do in an agent that lacks it (ask in plain text)')
    }
  }
}

if (!existsSync(pluginsDir)) fail(pluginsDir, 'plugins folder not found')
else {
  for (const plugin of listDirs(pluginsDir)) {
    const skillsDir = join(pluginsDir, plugin, 'skills')
    if (existsSync(skillsDir)) listDirs(skillsDir).forEach((skill) => checkSkill(join(skillsDir, skill)))
  }
}

if (errors.length > 0) {
  console.error(`${errors.length} problem(s):\n${errors.map((e) => `  ${e}`).join('\n')}`)
  process.exit(1)
}
console.log('All skills are portable.')
