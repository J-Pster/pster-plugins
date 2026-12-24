#!/usr/bin/env node
// behavior-inventory: extract the "Expected" behavior set of a feature from its source code.
//
//   node behavior-inventory.mjs --repo <root> --module <dir> [--module <dir>...] [options]
//   node behavior-inventory.mjs --repo <root> --files <file...> [options]
//
// Options:
//   --stack nest|angular|rn|auto   extractor (default auto: detected from the files)
//   --config <file.json>           override the vocabulary in lib/config.mjs
//   --json <file|->                write the inventory JSON (- = stdout)
//   --md                           print the item list as markdown (default: a summary)
//   --ids-out <file>               write the sorted item ids, one per line (behavior-contract manifest)
//   --check-ids <file>             exit 1 when the ids differ from that manifest (CI drift check;
//                                  spec:<rule> lines, written by map-tests --spec, are ignored)
//
// Read-only on the target repo. TypeScript comes from $TS_MODULE or <repo>/node_modules/typescript.
// Exit codes: 0 ok, 1 manifest drift, 2 setup error (bad args, nothing extracted).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SetupError, TIER_LABEL, loadTypescript, one, parseArgs, runMain, walkFiles, writeOut, relTo } from './lib/common.mjs';
import { loadConfig } from './lib/config.mjs';
import { createNestExtractor } from './lib/nest.mjs';
import { createAngularExtractor, createRnExtractor } from './lib/frontend.mjs';

export function detectStack(files) {
  let nest = 0; let ng = 0; let rn = 0;
  for (const f of files.slice(0, 200)) {
    if (f.endsWith('.html')) { ng++; continue; }
    const t = fs.readFileSync(f, 'utf8');
    if (/from '@nestjs\/|@Controller\(|@Injectable\(\)\s*export class \w+Service|@InjectRepository/.test(t)) nest++;
    if (/from '@angular\/|@Component\(/.test(t)) ng++;
    if (/from 'react-native'|from 'expo-|from 'expo-router'|from '@react-navigation\//.test(t)) rn++;
  }
  if (nest >= ng && nest >= rn && nest > 0) return 'nest';
  if (ng >= rn && ng > 0) return 'angular';
  if (rn > 0) return 'rn';
  return 'nest';
}

export function buildInventory({ repo, modules = [], files = [], stack = 'auto', configFile }) {
  repo = path.resolve(repo);
  if (!modules.length && !files.length) throw new SetupError('give --module <dir> or --files <file...>');
  const ts = loadTypescript(repo);
  const config = loadConfig(configFile);
  const all = [...modules, ...files].flatMap((p) => walkFiles(path.resolve(repo, p)));
  const chosen = stack === 'auto' ? detectStack(all.filter((f) => /\.(ts|tsx|html)$/.test(f))) : stack;
  const factory = { nest: createNestExtractor, angular: createAngularExtractor, rn: createRnExtractor }[chosen];
  if (!factory) throw new SetupError(`unknown --stack ${stack}`);
  const extractor = factory({ ts, repo, config });
  const sources = [...new Set(all)].filter(extractor.isSource);
  if (!sources.length) throw new SetupError('no source files matched (spec and test files are skipped)');
  const items = extractor.extract(sources);
  if (!items.length) throw new SetupError('extractor found nothing: refusing to report an empty inventory');
  const byKind = {}; const byTier = {};
  for (const i of items) { byKind[i.kind] = (byKind[i.kind] ?? 0) + 1; byTier[i.tier] = (byTier[i.tier] ?? 0) + 1; }
  return {
    tool: 'behavior-inventory', schemaVersion: 1, repo, stack: chosen,
    scope: { modules: modules.map((m) => relTo(repo, path.resolve(repo, m))), files: files.map((f) => relTo(repo, path.resolve(repo, f))) },
    sourceFiles: sources.map((f) => relTo(repo, f)),
    counts: { total: items.length, byKind, byTier },
    items,
  };
}

/** Ids that belong in a behavior-contract manifest: behaviors, not static findings. */
export const manifestIds = (items) => items.filter((i) => i.kind !== 'finding').map((i) => i.id).sort();

export function renderSummary(inv) {
  const lines = [`behavior-inventory: ${inv.counts.total} items (${inv.stack}) from ${inv.sourceFiles.length} files`];
  for (const t of [0, 1, 2, 3]) if (inv.counts.byTier[t]) lines.push(`  ${TIER_LABEL[t]}: ${inv.counts.byTier[t]}`);
  lines.push(`  by kind: ${Object.entries(inv.counts.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const findings = inv.items.filter((i) => i.kind === 'finding');
  if (findings.length) {
    lines.push(`  static findings (${findings.length}):`);
    for (const f of findings) lines.push(`    - ${f.id}: ${f.demand}`);
  }
  return lines.join('\n');
}

export function renderMarkdown(inv) {
  const out = [`# Behavior inventory (${inv.stack})`, '', `${inv.counts.total} items from ${inv.sourceFiles.length} files.`, ''];
  for (const t of [0, 1, 2, 3]) {
    const list = inv.items.filter((i) => i.tier === t);
    if (!list.length) continue;
    out.push(`## ${TIER_LABEL[t]} (${list.length})`, '', '| id | level | technique | minimum tests |', '|---|---|---|---|');
    for (const i of list) out.push(`| \`${i.id}\` | ${i.level} | ${i.technique} | ${(i.minTests ?? []).join('; ').replace(/\|/g, '\\|')} |`);
    out.push('');
  }
  return out.join('\n');
}

async function main(argv) {
  const args = parseArgs(argv, { booleans: ['md', 'help'] });
  if (args.help || (!args.module && !args.files)) {
    console.error(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, a) => a.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return args.help ? 0 : 2;
  }
  const inv = buildInventory({ repo: one(args, 'repo') ?? '.', modules: args.module ?? [], files: args.files ?? [], stack: one(args, 'stack') ?? 'auto', configFile: one(args, 'config') });
  const json = one(args, 'json');
  if (json === '-') process.stdout.write(`${JSON.stringify(inv, null, 1)}\n`);
  else if (json) writeOut(json, inv);
  const ids = manifestIds(inv.items);
  const idsOut = one(args, 'ids-out');
  if (idsOut) writeOut(idsOut, `${ids.join('\n')}\n`);
  if (json !== '-') console.log(args.md ? renderMarkdown(inv) : renderSummary(inv));
  const check = one(args, 'check-ids');
  if (check) {
    if (!fs.existsSync(check)) throw new SetupError(`manifest not found: ${check}`);
    const old = fs.readFileSync(check, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('spec:')); // spec rules come from the ticket, not the code
    const added = ids.filter((i) => !old.includes(i));
    const removed = old.filter((i) => !ids.includes(i));
    if (added.length || removed.length) {
      console.error(`manifest drift in ${check}: ${added.length} new, ${removed.length} gone`);
      for (const a of added) console.error(`  + ${a}`);
      for (const r of removed) console.error(`  - ${r}`);
      console.error('regenerate with --ids-out, then claim, exclude or register each new item in the contract');
      return 1;
    }
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runMain(main);
