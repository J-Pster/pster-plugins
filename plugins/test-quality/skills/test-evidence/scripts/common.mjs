import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SPEC_RE = /\.(spec|test|e2e-spec|cy)\.(ts|tsx|js|jsx|mjs|cjs)$/;

export class UsageError extends Error {}

export const toPosix = (p) => p.split(path.sep).join('/');

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export function parseArgs(argv, spec) {
  const out = {};
  for (const [name, type] of Object.entries(spec)) {
    out[camel(name)] = type === 'list' ? [] : type === 'boolean' ? false : undefined;
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new UsageError(`Unexpected argument: ${arg}`);
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    const name = eq < 0 ? body : body.slice(0, eq);
    const inline = eq < 0 ? undefined : body.slice(eq + 1);
    const type = spec[name];
    if (!type) throw new UsageError(`Unknown option: --${name}`);
    const key = camel(name);
    if (type === 'boolean') {
      out[key] = true;
    } else if (type === 'string') {
      const value = inline ?? argv[++i];
      if (value === undefined) throw new UsageError(`Option --${name} needs a value`);
      out[key] = value;
    } else {
      if (inline !== undefined) out[key].push(inline);
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key].push(argv[++i]);
    }
  }
  return out;
}

export function gitLsFiles(repo) {
  try {
    const raw = execFileSync('git', ['-C', repo, 'ls-files', '-z'], {
      maxBuffer: 1 << 29,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return raw.toString('utf8').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

const WALK_SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);

export function walkFiles(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (WALK_SKIP.has(entry.name)) continue;
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) stack.push(next);
      else if (entry.isFile()) out.push(next);
    }
  }
  return out;
}

export function listTrackedFiles(repo, { noGit = false } = {}) {
  if (!noGit) {
    const tracked = gitLsFiles(repo);
    if (tracked) return tracked.map(toPosix).filter((f) => !f.split('/').includes('node_modules'));
  }
  return walkFiles(repo);
}

export const isSpecFile = (rel) => SPEC_RE.test(rel) && !rel.split('/').includes('node_modules');

export function loadTypescript(repo, tsPath) {
  try {
    return createRequire(path.join(path.resolve(repo), 'package.json'))('typescript');
  } catch {
    // fall through to the explicit path
  }
  if (tsPath) {
    try {
      return createRequire(import.meta.url)(path.resolve(tsPath));
    } catch {
      return null;
    }
  }
  return null;
}

export function writeJson(value, outPath) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, text);
  } else {
    process.stdout.write(text);
  }
}

export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return metaUrl === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

export function runCli(main) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      if (err instanceof UsageError) {
        process.stderr.write(`${err.message}\nRun with --help for usage.\n`);
        process.exitCode = 64;
      } else {
        process.stderr.write(`${err.stack ?? err}\n`);
        process.exitCode = 1;
      }
    },
  );
}
