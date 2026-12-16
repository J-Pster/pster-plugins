#!/usr/bin/env node
// Deterministic PreInvocation (Antigravity) / UserPromptSubmit (Claude) hook:
// Injects the Feature Delivery Pipeline contract ONLY on turns where the user triggers
// full feature implementation ("implementa/pode seguir/entrega/pipeline completo"),
// saving tokens on every normal turn and preventing multi-turn workflow fading.
// Supports --harness antigravity and --harness claude.

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BYPASS_RE = /\b(r[aá]pido|direto|sem\s+plano|quick|skip\s+plan|fast\s+path|tier\s*0)\b/i
const TRIGGER_RE =
  /\b(implementa|implemente|pode\s+seguir|pipeline\s+completo|roda\s+o\s+pipeline|entrega\s+(?:isso|isto|a\s+feature|o\s+pr|completo)|entregue)\b/i

export function buildPipelineReminder() {
  const workflowPath = join(homedir(), '.agents', 'workflows', 'review-3x.py')
  return [
    '[Feature Delivery Pipeline Active]',
    '1. If open decisions remain, align concisely first; otherwise run end-to-end:',
    '2. Plan with `plan-phased` (else write a short phased checklist) -> execute with `plan-execute`.',
    `3. Run deterministic 3-round fresh-context High code review via \`run_workflow(ScriptPath="${workflowPath}", Args={"repo": "<repo>", "spec": "<spec>", "verify_cmd": "<test cmd>"})\` (or separate read-only reviewer subagents per round in harnesses without run_workflow); fix between rounds, stop early on 0 actionable findings.`,
    '4. Verify locally with real tests/live behavior after the final review fix and report exact commands + outcomes.',
  ].join('\n')
}

export function shouldInject(input, harness = 'antigravity') {
  // Antigravity PreInvocation fires on every model call in a turn; only inject at turn start.
  if (harness === 'antigravity' && input?.invocationNum !== undefined && input.invocationNum !== 0) {
    return false
  }
  const text = String(input?.lastUserInput || input?.prompt || '').trim()
  if (!text) return false
  if (BYPASS_RE.test(text)) return false
  // Ignore pure questions that don't explicitly ask to implement/execute
  if (text.endsWith('?') && !/\b(implementa|implemente|pode\s+seguir|pipeline\s+completo)\b/i.test(text)) {
    return false
  }
  return TRIGGER_RE.test(text)
}

export function runHook({ stdin, harness = 'antigravity' }) {
  let input = {}
  try {
    input = JSON.parse(stdin || '{}')
  } catch {
    input = {}
  }

  if (!shouldInject(input, harness)) {
    return { stdout: '{}\n', stderr: '', code: 0 }
  }

  const reminder = buildPipelineReminder()
  if (harness === 'claude') {
    return {
      stdout: `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext: reminder,
        },
      })}\n`,
      stderr: '',
      code: 0,
    }
  }

  return {
    stdout: `${JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: reminder,
          },
        },
      ],
    })}\n`,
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
