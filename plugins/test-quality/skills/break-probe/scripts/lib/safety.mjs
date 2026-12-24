/**
 * In-place mutation safety: one probe per repo root (lock), a journal written before every file write,
 * restore on every exit path (normal flow, finally, SIGINT/SIGTERM/SIGHUP, `recover` after a crash),
 * a marker comment in every mutated file, and a byte-identical check by hash after each restore.
 * No git operation is ever used to restore a file: the journal is the safety.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { killGroup } from './process-group.mjs';

export const MARKER = '/* break-probe-mutant */';

export class Stop extends Error {
  /** @param {number} code exit code  @param {string} message  @param {object} [details] merged into the --json error report */
  constructor(code, message, details = null) {
    super(message);
    this.code = code;
    if (details) this.details = details;
  }
}

export const sha = (text) => createHash('sha256').update(text).digest('hex');

const stateKey = (root) => sha(resolve(root)).slice(0, 16);
export const stateDir = () => process.env.BREAK_PROBE_STATE_DIR || tmpdir();
export const lockPath = (root) => join(stateDir(), `break-probe-${stateKey(root)}.lock`);
export const journalPath = (root) => join(stateDir(), `break-probe-${stateKey(root)}.journal.json`);

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Writes a file and checks it reads back with the expected hash. */
function writeVerified(file, text) {
  writeFileSync(file, text);
  if (sha(readFileSync(file, 'utf8')) !== sha(text)) throw new Stop(4, `${file} did not read back byte-identical after a write`);
}

/**
 * Undoes only the probe's own edits in a file that someone else also changed: every patch's mutant
 * snippet must occur exactly once. Returns the repaired text, or null when that is not certain.
 */
export function surgicalUndo(current, patches = []) {
  if (!patches.length) return null;
  let text = current;
  for (const { mutant, original } of patches) {
    const at = text.indexOf(mutant);
    if (at === -1 || text.indexOf(mutant, at + 1) !== -1) return null;
    text = text.slice(0, at) + original + text.slice(at + mutant.length);
  }
  return text;
}

/**
 * The smallest single span where `a` and `b` differ, widened to whole lines so the snippet is
 * likely unique. Used both for the surgical undo and for the report's original/replacement text.
 */
export function diffPatch(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const lineStart = a.lastIndexOf('\n', start - 1) + 1;
  const lineEndA = a.indexOf('\n', endA) === -1 ? a.length : a.indexOf('\n', endA);
  const lineEndB = lineEndA - a.length + b.length;
  return { mutant: b.slice(lineStart, lineEndB), original: a.slice(lineStart, lineEndA) };
}

/** Restores what a crashed run left behind: kills its runner's process group, then restores files from the journal. */
export function recover(root) {
  const path = journalPath(root);
  if (!existsSync(path)) return { restored: [], killedRunner: null };
  let journal;
  try {
    journal = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Stop(4, `journal ${path} is unreadable; restore the files by hand, then delete it`);
  }
  let killedRunner = null;
  if (journal.runner && journal.pid !== process.pid && !pidAlive(journal.pid) && killGroup(journal.runner.pgid, journal.runner.marker)) {
    killedRunner = journal.runner.pgid;
  }
  const restored = [];
  for (const entry of journal.files ?? []) {
    const now = existsSync(entry.file) ? readFileSync(entry.file, 'utf8') : null;
    const nowSha = now === null ? null : sha(now);
    if (nowSha === entry.originalSha) continue;
    if (nowSha !== entry.mutantSha) {
      const repaired = now === null ? null : surgicalUndo(now, entry.patches);
      if (repaired === null) {
        throw new Stop(4, `${entry.file} changed since the probe wrote it; the original is kept in ${path}, restore it by hand`);
      }
      writeVerified(entry.file, repaired);
      restored.push(`${entry.file} (surgical: other edits kept)`);
      continue;
    }
    if (entry.original === null) rmSync(entry.file, { force: true });
    else writeVerified(entry.file, entry.original);
    restored.push(entry.file);
  }
  rmSync(path, { force: true });
  return { restored, killedRunner };
}

/**
 * Holds a set of files swapped at once (one mutant, one refactor, or the base versions in fail-to-pass).
 * Journal first, then the write: a crash between the two leaves files that still match `originalSha`.
 */
export class Slot {
  constructor(root) {
    this.root = root;
    this.journal = journalPath(root);
    this.entries = [];
    this.runner = null;
    /** The journal writer (replaceable in the probe's own tests to simulate a failing disk). */
    this.writeFile = (path, body) => {
      const fd = openSync(path, 'w');
      try {
        writeSync(fd, body);
      } finally {
        closeSync(fd);
      }
    };
  }

  get active() {
    return this.entries.length > 0;
  }

  /** @param {Array<{file:string, text:string|null, patches?:Array<{mutant:string, original:string}>}>} swaps */
  apply(swaps) {
    this.restore();
    this.entries = swaps.map(({ file, text, patches = [] }) => {
      const original = existsSync(file) ? readFileSync(file, 'utf8') : null;
      if (original !== null && original.includes(MARKER)) {
        throw new Stop(4, `${file} already holds the probe marker: run "break-probe.mjs recover" first`);
      }
      return { file, original, originalSha: original === null ? null : sha(original), mutantSha: text === null ? null : sha(text), text, patches };
    });
    try {
      this.writeJournal();
    } catch (error) {
      this.entries = [];
      throw error;
    }
    for (const entry of this.entries) {
      if (entry.text === null) rmSync(entry.file, { force: true });
      else writeVerified(entry.file, entry.text);
    }
  }

  /** Records the runner's process group so `recover` can kill it when the probe itself was killed. */
  setRunner(runner) {
    this.runner = runner;
    if (this.active) this.writeJournal();
  }

  /** Writes the journal; one retry on a transient error, then a safety stop (no file is swapped without it). */
  writeJournal() {
    const body = JSON.stringify({ pid: process.pid, root: this.root, runner: this.runner, files: this.entries.map(({ text, ...rest }) => rest) });
    try {
      this.writeFile(this.journal, body);
    } catch {
      try {
        this.writeFile(this.journal, body);
      } catch (error) {
        throw new Stop(4, `cannot write the journal ${this.journal} (${error.code ?? error.message}); nothing was mutated`);
      }
    }
  }

  /** Restores every swapped file and checks each one is byte-identical to its original. */
  restore() {
    if (!this.active) return;
    const entries = this.entries;
    this.entries = [];
    for (const entry of entries) {
      const now = existsSync(entry.file) ? readFileSync(entry.file, 'utf8') : null;
      const nowSha = now === null ? null : sha(now);
      if (nowSha !== entry.mutantSha && nowSha !== entry.originalSha) {
        // Someone else edited the file while it was mutated: undo only our snippet, keep their edit, stop.
        const repaired = now === null ? null : surgicalUndo(now, entry.patches);
        if (repaired !== null) {
          writeVerified(entry.file, repaired);
          rmSync(this.journal, { force: true });
          throw new Stop(4, `${entry.file} was edited during the probe: the mutant was undone and the other edit kept; probe stopped`);
        }
        throw new Stop(4, `${entry.file} was edited during the probe; journal kept at ${this.journal} for a hand restore`);
      }
      if (entry.original === null) rmSync(entry.file, { force: true });
      else {
        writeFileSync(entry.file, entry.original);
        if (sha(readFileSync(entry.file, 'utf8')) !== entry.originalSha) {
          throw new Stop(4, `${entry.file} is not byte-identical after restore; journal kept at ${this.journal}`);
        }
      }
    }
    rmSync(this.journal, { force: true });
  }
}

/** One probe per repo root. Exit 4 while a live process holds it; a stale lock is taken over. */
export function acquireLock(root) {
  const path = lockPath(root);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(path, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return () => {
        try {
          if (readFileSync(path, 'utf8') === String(process.pid)) rmSync(path, { force: true });
        } catch {
          // already gone
        }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(path, 'utf8'));
      if (pidAlive(pid) && pid !== process.pid) throw new Stop(4, `another break-probe (pid ${pid}) holds ${path} for ${root}`);
      rmSync(path, { force: true });
    }
  }
  throw new Stop(4, `could not take the lock ${path}`);
}

/** The nearest `.git` above `start` (inclusive): { dir, isDirectory } or null. */
function nearestGit(start) {
  let dir = start;
  for (;;) {
    const dotGit = join(dir, '.git');
    if (existsSync(dotGit)) return { dir, isDirectory: lstatSync(dotGit).isDirectory() };
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const realOrResolved = (p) => {
  try {
    return realpathSync(resolve(p));
  } catch {
    return resolve(p);
  }
};

/**
 * Refuses to mutate inside a main checkout. A main checkout has a `.git` directory; an Orca workspace
 * worktree has a `.git` file. The root and every file to be mutated are checked against their nearest
 * `.git`; a directory is refused, with no override. BREAK_PROBE_DENY_SEGMENTS (comma separated path
 * segments, default none) only ADDS refusals; it exists for the probe's own tests. Never set it.
 */
export function assertNotMainCheckout(root, files = []) {
  const segments = (process.env.BREAK_PROBE_DENY_SEGMENTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const start of [realOrResolved(root), ...files.map((f) => dirname(realOrResolved(f)))]) {
    const hit = segments.find((s) => start.split(sep).includes(s));
    if (hit) throw new Stop(2, `${start} is under the denied path segment "${hit}"; break-probe mutates files in place and runs only in a task workspace worktree`);
    const git = nearestGit(start);
    if (git?.isDirectory) {
      throw new Stop(2, `${git.dir} is a main checkout (its .git is a directory); break-probe mutates files in place and runs only in a task workspace worktree (.git file)`);
    }
  }
}

const INTEGRATION_RE = /integration|e2e/i;
const MAIN_DB = 'bidchex';

/** DB_NAME from a dotenv file (last assignment wins), or undefined. */
function dotenvDbName(file) {
  if (!existsSync(file)) return undefined;
  let value;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?DB_NAME\s*=\s*(.*?)\s*$/.exec(line);
    if (m) value = m[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return value;
}

/**
 * An integration or e2e config (its file name, or a --cmd that names one) talks to a real database. It is
 * refused (exit 4) unless BREAK_PROBE_DB_OK=1 AND the effective DB_NAME (the process env, else the root's
 * .env) is set and is not the main checkout's `bidchex` (a workspace database is `bidchex_ws_<name>`).
 */
export function assertDbIsolated({ root, config, cmd }, env = process.env) {
  const what = [config ? basename(String(config)) : null, cmd ?? null].filter(Boolean).find((s) => INTEGRATION_RE.test(s));
  if (!what) return;
  const dbName = env.DB_NAME || dotenvDbName(join(resolve(root), '.env'));
  const why = env.BREAK_PROBE_DB_OK !== '1'
    ? 'BREAK_PROBE_DB_OK=1 is not set'
    : !dbName
      ? 'DB_NAME is not set (process env or the root .env)'
      : dbName === MAIN_DB
        ? `DB_NAME is the main "${MAIN_DB}" database`
        : null;
  if (why) {
    throw new Stop(4, `refusing an integration or e2e config (${what}): ${why}. It writes to a real database; run it only from a task workspace with its own database (DB_NAME=bidchex_ws_<name>), with BREAK_PROBE_DB_OK=1, --max 6 and --timeout`);
  }
}
