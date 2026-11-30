// Minimal .env parser (KEY=VALUE, optional `export`, quotes, comments). A line that is neither
// blank, a comment nor an assignment is an error with its line number, never silently skipped.

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function unquote(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const end = value.lastIndexOf('"');
    if (end <= 0) return null;
    return value
      .slice(1, end)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  if (value.startsWith("'")) {
    const end = value.lastIndexOf("'");
    if (end <= 0) return null;
    return value.slice(1, end);
  }
  const hash = value.search(/\s#/);
  return (hash >= 0 ? value.slice(0, hash) : value).trim();
}

/** Parses .env text into { KEY: value }. Throws with `source:line` on a malformed line. */
export function parseEnvFile(text, source = '.env') {
  const out = {};
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // strip a UTF-8 BOM
  const lines = body.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\s*(#.*)?$/.test(line)) return;
    const m = LINE.exec(line);
    const value = m ? unquote(m[2]) : null;
    if (!m || value === null) {
      throw new Error(`${source}:${i + 1}: expected KEY=VALUE, got "${line.trim()}"`);
    }
    out[m[1]] = value;
  });
  return out;
}
