// Log tail and follow for the per-service files in logs/. Reads only the end of large files.

import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

const TAIL_BYTES = 256 * 1024;

function readRange(path, from, to) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** Last `lines` lines of a file ([] when it does not exist yet). */
export function tailFile(path, lines) {
  if (!existsSync(path)) return [];
  const size = statSync(path).size;
  const text = readRange(path, Math.max(0, size - TAIL_BYTES), size);
  const all = text.split(/\r?\n/);
  if (all.at(-1) === '') all.pop();
  return all.slice(-lines);
}

/** Prints new lines as the file grows until the process is interrupted. */
export function followFile(path, onLine) {
  let position = existsSync(path) ? statSync(path).size : 0;
  let pending = '';
  const timer = setInterval(() => {
    if (!existsSync(path)) return;
    const size = statSync(path).size;
    if (size < position) position = 0; // truncated by a restart: start over
    if (size === position) return;
    pending += readRange(path, position, size);
    position = size;
    const parts = pending.split(/\r?\n/);
    pending = parts.pop();
    for (const p of parts) onLine(p);
  }, 400);
  return () => clearInterval(timer);
}
