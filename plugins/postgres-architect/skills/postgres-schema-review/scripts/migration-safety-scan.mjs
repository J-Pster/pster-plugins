#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const SCAN_EXTS = new Set(['.sql', '.ts', '.js', '.mjs', '.cjs']);

const SENSITIVE_HISTORY_RE =
  /(?:payment|invoice|ledger|journal|audit|ach|billing|payout|transaction|violation|assessment)/i;

const VOLATILE_FN_RE =
  /\b(random|gen_random_uuid|uuid_generate_v4|uuidv7|nextval|clock_timestamp|timeofday)\s*\(/i;

const NON_COLUMN_ADD_RE = /^(?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|EXCLUDE|GENERATED)\b/i;
const NON_COLUMN_DROP_RE = /^(?:CONSTRAINT|DEFAULT|NOT|EXPRESSION|IDENTITY)\b/i;

function normalizeIdent(raw) {
  if (!raw) return '';
  const parts = raw.split('.').map((p) => p.replace(/^["'`]+|["'`]+$/g, '').trim());
  return parts[parts.length - 1].toLowerCase();
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function parseIgnoreRules(lineText) {
  if (!lineText) return new Set();
  const match = lineText.match(/pg-scan:ignore\s+([a-z0-9_,\s-]+)/i);
  if (!match) return new Set();
  const tokens = match[1]
    .split(/[\s,]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return new Set(tokens);
}

function isSuppressed(lines, lineNum, rule, fileIgnores) {
  if (fileIgnores.has(rule) || fileIgnores.has('all')) return true;
  const idx = lineNum - 1;
  const check = (text) => {
    const rules = parseIgnoreRules(text);
    return rules.has(rule) || rules.has('all');
  };
  if (idx >= 0 && idx < lines.length && check(lines[idx])) return true;
  if (idx - 1 >= 0 && idx - 1 < lines.length && check(lines[idx - 1])) return true;
  return false;
}

function collectFileIgnores(text) {
  const ignores = new Set();
  const re = /^\s*(?:--|\/\/)\s*pg-scan:ignore-file\s+([a-z0-9_,\s-]+)\s*$/gim;
  let m;
  while ((m = re.exec(text)) !== null) {
    for (const token of m[1].split(/[\s,]+/)) {
      const cleaned = token.trim().toLowerCase();
      if (cleaned) {
        ignores.add(cleaned);
      }
    }
  }
  return ignores;
}

function stripSqlCommentsPreserveLines(sql) {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];
    // Single-quoted string
    if (ch === "'") {
      out += ch;
      i++;
      while (i < n) {
        out += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i++;
      while (i < n) {
        out += sql[i];
        if (sql[i] === '"' && sql[i + 1] === '"') {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    // Dollar-quoted string
    if (ch === '$') {
      const tagMatch = sql.slice(i).match(/^\$[a-zA-Z0-9_]*\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = sql.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          out += sql.slice(i, endIdx + tag.length);
          i = endIdx + tag.length;
          continue;
        }
      }
    }
    // Line comment
    if (ch === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] === '\n') out += '\n';
        i++;
      }
      if (i < n) i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function splitSqlStatements(sql, baseLine) {
  const cleaned = stripSqlCommentsPreserveLines(sql);
  const statements = [];
  let start = 0;
  let i = 0;
  const n = cleaned.length;

  const pushSegment = (segStart, segEnd) => {
    const raw = cleaned.slice(segStart, segEnd);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const leadingWs = raw.length - raw.trimStart().length;
    const line = baseLine + lineNumberAt(cleaned, segStart + leadingWs) - 1;
    statements.push({ sql: trimmed, line });
  };

  while (i < n) {
    const ch = cleaned[i];
    if (ch === "'") {
      i++;
      while (i < n) {
        if (cleaned[i] === "'" && cleaned[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (cleaned[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < n) {
        if (cleaned[i] === '"' && cleaned[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (cleaned[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '$') {
      const tagMatch = cleaned.slice(i).match(/^\$[a-zA-Z0-9_]*\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = cleaned.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          i = endIdx + tag.length;
          continue;
        }
      }
    }
    if (ch === ';') {
      pushSegment(start, i);
      start = i + 1;
    }
    i++;
  }
  pushSegment(start, n);
  return statements;
}

function stripJsCommentsPreserveLines(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    // String or template literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        if (code[i] === '\\' && i + 1 < n) {
          out += code[i] + code[i + 1];
          i += 2;
          continue;
        }
        out += code[i];
        if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      let sawNewline = false;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') {
          out += '\n';
          sawNewline = true;
        }
        i++;
      }
      if (!sawNewline) out += ' ';
      if (i < n) i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractUpSection(text) {
  const upMatch = /\b(?:public\s+)?async\s+up\s*\(|\b(?:public\s+)?up\s*\(/.exec(text);
  const downMatch = /\b(?:public\s+)?async\s+down\s*\(|\b(?:public\s+)?down\s*\(/.exec(text);
  if (upMatch && downMatch && downMatch.index > upMatch.index) {
    return text.slice(0, downMatch.index);
  }
  return text;
}

function extractQueryRunnerStatements(text) {
  const scope = extractUpSection(stripJsCommentsPreserveLines(text));
  const statements = [];
  const callRe = /queryRunner\s*\.\s*query\s*\(/g;
  let match;

  while ((match = callRe.exec(scope)) !== null) {
    let i = match.index + match[0].length;
    while (i < scope.length && /\s/.test(scope[i])) i++;
    const quote = scope[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;

    const strStart = i + 1;
    const baseLine = lineNumberAt(scope, i);
    i++;
    let content = '';
    while (i < scope.length) {
      const ch = scope[i];
      if (ch === '\\' && i + 1 < scope.length) {
        const next = scope[i + 1];
        if (next === 'n') content += '\n';
        else if (next === 'r') content += '\r';
        else if (next === 't') content += '\t';
        else content += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        break;
      }
      content += ch;
      i++;
    }
    if (i < scope.length && scope[i] === quote) {
      const stmts = splitSqlStatements(content, baseLine);
      for (const s of stmts) statements.push(s);
      callRe.lastIndex = Math.max(callRe.lastIndex, i + 1);
    } else if (strStart < scope.length) {
      break;
    }
  }

  return statements;
}

/**
 * Scan a migration file's text (SQL or TypeORM TS/JS) for unsafe lock or data-loss patterns.
 * @param {string} text
 * @param {string} [filePath='<memory>']
 * @returns {Array<{file: string, rule: string, severity: 'error'|'warn', line: number, message: string, fix: string}>}
 */
export function scanMigrationText(text, filePath = '<memory>') {
  const findings = [];
  const lines = text.split(/\r?\n/);
  const ext = path.extname(filePath).toLowerCase();
  const isCodeFile =
    ext === '.ts' ||
    ext === '.js' ||
    ext === '.mjs' ||
    ext === '.cjs' ||
    /\bqueryRunner\s*\.\s*query\s*\(/.test(text);

  const fileIgnores = collectFileIgnores(text);
  const statements = isCodeFile
    ? extractQueryRunnerStatements(text)
    : splitSqlStatements(text, 1);

  const hasTransactionFalse =
    /\b(?:public\s+|readonly\s+)?transaction\s*(?::\s*boolean\s*)?=\s*false\b/.test(text);

  const addFinding = (rule, severity, line, message, fix) => {
    if (isSuppressed(lines, line, rule, fileIgnores)) return;
    findings.push({ file: filePath, rule, severity, line, message, fix });
  };

  // State across statements in the migration
  const createdTables = new Set();
  const droppedColsByTable = new Map();
  const addedColsByTable = new Map();
  const notNullConstraints = new Map();
  const validatedNotNullCols = new Set();
  const addedEnumValues = [];
  let inExplicitTx = false;
  let txEpoch = 0;
  let hasExplicitTx = false;

  for (const stmt of statements) {
    const sql = stmt.sql;
    const line = stmt.line;

    // Track explicit SQL transaction blocks
    if (/^\s*BEGIN(?:\s+TRANSACTION)?\b/i.test(sql) || /^\s*START\s+TRANSACTION\b/i.test(sql)) {
      inExplicitTx = true;
      hasExplicitTx = true;
      txEpoch++;
      stmt.inExplicitTx = true;
      stmt.txEpoch = txEpoch;
      continue;
    }
    if (/^\s*(?:COMMIT|ROLLBACK|END)(?:\s+TRANSACTION)?\b/i.test(sql)) {
      inExplicitTx = false;
      hasExplicitTx = true;
      txEpoch++;
      stmt.inExplicitTx = false;
      stmt.txEpoch = txEpoch;
      continue;
    }
    stmt.inExplicitTx = inExplicitTx;
    stmt.txEpoch = txEpoch;

    // Track newly created tables in this migration
    const createTableMatch = sql.match(
      /^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."$]+)/i,
    );
    if (createTableMatch) {
      createdTables.add(normalizeIdent(createTableMatch[1]));
    }

    // Track VALIDATE CONSTRAINT on tracked NOT NULL constraints
    const validateMatch = sql.match(
      /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([a-zA-Z0-9_."$]+)\s+VALIDATE\s+CONSTRAINT\s+("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/i,
    );
    if (validateMatch) {
      const valTable = normalizeIdent(validateMatch[1]);
      const valConstraint = normalizeIdent(validateMatch[2]);
      const trackedCol = notNullConstraints.get(`${valTable}::${valConstraint}`);
      if (trackedCol) {
        validatedNotNullCols.add(`${valTable}::${trackedCol}`);
      }
    }

    // 1. drop-add-rename collection & NOT NULL constraint tracking
    const alterTableMatch = sql.match(
      /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([a-zA-Z0-9_."$]+)\s+([\s\S]+)$/i,
    );
    if (alterTableMatch) {
      const table = normalizeIdent(alterTableMatch[1]);
      const rest = alterTableMatch[2];

      const addCheckNnRe =
        /\bADD\s+CONSTRAINT\s+("?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+CHECK\s*\(\s*\(?\s*("?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+IS\s+NOT\s+NULL\s*\)?\s*\)/gi;
      let cnm;
      while ((cnm = addCheckNnRe.exec(rest)) !== null) {
        notNullConstraints.set(`${table}::${normalizeIdent(cnm[1])}`, normalizeIdent(cnm[2]));
      }

      const addPg18NnRe =
        /\bADD\s+CONSTRAINT\s+("?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+NOT\s+NULL\s+("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/gi;
      let pnm;
      while ((pnm = addPg18NnRe.exec(rest)) !== null) {
        notNullConstraints.set(`${table}::${normalizeIdent(pnm[1])}`, normalizeIdent(pnm[2]));
      }

      const dropRe = /\bDROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/gi;
      let dm;
      while ((dm = dropRe.exec(rest)) !== null) {
        const candidate = dm[1].replace(/^"|"$/g, '');
        if (NON_COLUMN_DROP_RE.test(candidate)) continue;
        if (!droppedColsByTable.has(table)) droppedColsByTable.set(table, []);
        droppedColsByTable.get(table).push({ col: candidate.toLowerCase(), line });
      }

      const addRe = /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/gi;
      let am;
      while ((am = addRe.exec(rest)) !== null) {
        const candidate = am[1].replace(/^"|"$/g, '');
        if (NON_COLUMN_ADD_RE.test(candidate)) continue;
        if (!addedColsByTable.has(table)) addedColsByTable.set(table, []);
        addedColsByTable.get(table).push({ col: candidate.toLowerCase(), line });
      }
    }

    // 2. non-concurrent-index
    if (!createTableMatch) {
      const createIdxMatch = sql.match(
        /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b)[\s\S]*?\bON\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+)/i,
      );
      if (createIdxMatch) {
        const idxTable = normalizeIdent(createIdxMatch[1]);
        if (!createdTables.has(idxTable)) {
          addFinding(
            'non-concurrent-index',
            'error',
            line,
            'CREATE INDEX without CONCURRENTLY acquires SHARE lock and blocks all writes during index build.',
            'Use CREATE [UNIQUE] INDEX CONCURRENTLY outside a transaction (set `transaction = false` in TypeORM).',
          );
        }
      } else if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b)/i.test(sql)) {
        addFinding(
          'non-concurrent-index',
          'error',
          line,
          'CREATE INDEX without CONCURRENTLY acquires SHARE lock and blocks all writes during index build.',
          'Use CREATE [UNIQUE] INDEX CONCURRENTLY outside a transaction (set `transaction = false` in TypeORM).',
        );
      }
      if (/\bDROP\s+INDEX\b(?!\s+CONCURRENTLY\b)/i.test(sql)) {
        addFinding(
          'non-concurrent-index',
          'error',
          line,
          'DROP INDEX without CONCURRENTLY acquires ACCESS EXCLUSIVE lock.',
          'Use DROP INDEX CONCURRENTLY IF EXISTS outside a transaction (set `transaction = false` in TypeORM).',
        );
      }
    }

    // 3. concurrent-index-in-transaction
    if (/\b(?:CREATE\s+(?:UNIQUE\s+)?INDEX|DROP\s+INDEX)\s+CONCURRENTLY\b/i.test(sql)) {
      if ((isCodeFile && !hasTransactionFalse) || (!isCodeFile && inExplicitTx)) {
        addFinding(
          'concurrent-index-in-transaction',
          'error',
          line,
          'CREATE/DROP INDEX CONCURRENTLY cannot run inside a transaction block.',
          isCodeFile
            ? 'Add `public transaction = false;` to the migration class and keep it focused on concurrent index statements.'
            : 'Run CREATE/DROP INDEX CONCURRENTLY outside BEGIN ... COMMIT.',
        );
      }
    }

    // 4. fk-without-not-valid
    if (
      /\bALTER\s+TABLE\b/i.test(sql) &&
      /\bADD\b[\s\S]*?\bFOREIGN\s+KEY\b/i.test(sql) &&
      !/\bNOT\s+VALID\b/i.test(sql)
    ) {
      addFinding(
        'fk-without-not-valid',
        'warn',
        line,
        'ADD CONSTRAINT ... FOREIGN KEY without NOT VALID holds SHARE ROW EXCLUSIVE on both child and parent tables during full scan.',
        'Index the FK column concurrently first, add the FK with NOT VALID (with lock_timeout), then run VALIDATE CONSTRAINT in a separate transaction.',
      );
    }

    // 5. set-not-null-direct
    if (alterTableMatch) {
      const table = normalizeIdent(alterTableMatch[1]);
      const combinedWithDropCheck = /\bDROP\s+CONSTRAINT\b/i.test(sql);
      const setNotNullRe = /\bALTER\s+(?:COLUMN\s+)?("?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+SET\s+NOT\s+NULL\b/gi;
      let snm;
      while ((snm = setNotNullRe.exec(sql)) !== null) {
        const col = normalizeIdent(snm[1]);
        if (!validatedNotNullCols.has(`${table}::${col}`) || combinedWithDropCheck) {
          addFinding(
            'set-not-null-direct',
            'warn',
            line,
            combinedWithDropCheck
              ? 'Combining SET NOT NULL with DROP CONSTRAINT in one ALTER TABLE evaluates DROP first and forces a full blocking scan.'
              : 'Direct ALTER COLUMN ... SET NOT NULL holds ACCESS EXCLUSIVE during a full table scan on populated tables.',
            'On PG12-17: ADD CHECK (col IS NOT NULL) NOT VALID -> VALIDATE CONSTRAINT -> SET NOT NULL -> DROP CONSTRAINT (separate statements). On PG18+: ADD CONSTRAINT ... NOT NULL col NOT VALID -> VALIDATE.',
          );
          break;
        }
      }
    }

    // 6. alter-column-type
    if (alterTableMatch) {
      const rest = alterTableMatch[2];
      const alterTypeRe =
        /\bALTER\s+(?:COLUMN\s+)?(?:"?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+(?:SET\s+DATA\s+)?TYPE\s+([a-zA-Z0-9_."$]+(?:\s+precision|\s+varying|\s+with\s+time\s+zone|\s+without\s+time\s+zone)?)/gi;
      const matches = [];
      let atm;
      while ((atm = alterTypeRe.exec(rest)) !== null) {
        matches.push({
          targetType: atm[1].trim().toLowerCase(),
          start: atm.index,
          end: atm.index + atm[0].length,
        });
      }
      for (let i = 0; i < matches.length; i++) {
        const { targetType, end } = matches[i];
        const nextStart = i + 1 < matches.length ? matches[i + 1].start : rest.length;
        const clauseTail = rest.slice(end, nextStart);
        const hasUsing = /\bUSING\b/i.test(clauseTail);
        const isSafeTextWidening = targetType === 'text' && !hasUsing;
        addFinding(
          'alter-column-type',
          isSafeTextWidening ? 'warn' : 'error',
          line,
          isSafeTextWidening
            ? 'ALTER COLUMN TYPE text is metadata-only for varchar widening, but still acquires ACCESS EXCLUSIVE and may rebuild indexes.'
            : `ALTER COLUMN TYPE ${targetType} acquires ACCESS EXCLUSIVE and can trigger a full table and index rewrite.`,
          isSafeTextWidening
            ? 'Wrap in a short lock_timeout with retry and verify no large indexes on this column rebuild unexpectedly.'
            : 'Use Expand-and-Contract: add a new column, dual-write, backfill out-of-band in batches, index concurrently, swap, and drop the old column later.',
        );
      }
    }

    // 7. volatile-default
    if (
      alterTableMatch &&
      /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:"?[a-zA-Z_][a-zA-Z0-9_$]*"?)[\s\S]*?\bDEFAULT\b/i.test(
        sql,
      ) &&
      VOLATILE_FN_RE.test(sql)
    ) {
      const fnMatch = sql.match(VOLATILE_FN_RE);
      addFinding(
        'volatile-default',
        'error',
        line,
        `ADD COLUMN with volatile DEFAULT (${fnMatch[1]}()) forces a full table and index rewrite under ACCESS EXCLUSIVE.`,
        'Add the column nullable without a default, run ALTER COLUMN ... SET DEFAULT for new rows, backfill existing rows in batches, then add NOT NULL safely.',
      );
    }

    // 8. destructive-lock-statement
    const destructiveMatch = sql.match(
      /^\s*(TRUNCATE\b|LOCK\s+TABLE\b|CLUSTER\b|VACUUM\s+(?:FULL\b|\([^)]*\bFULL\b[^)]*\)))/i,
    );
    if (destructiveMatch) {
      addFinding(
        'destructive-lock-statement',
        'error',
        line,
        `${destructiveMatch[1].toUpperCase()} acquires ACCESS EXCLUSIVE lock and blocks all reads and writes.`,
        'Never run TRUNCATE, LOCK TABLE, CLUSTER, or VACUUM FULL in production migrations; use batched deletes or pg_repack.',
      );
    }

    // 9. enum-add-value-and-use (collect)
    const enumAddMatch = sql.match(
      /\bALTER\s+TYPE\s+([a-zA-Z0-9_."$]+)\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']*)'/i,
    );
    if (enumAddMatch) {
      addedEnumValues.push({
        typeName: normalizeIdent(enumAddMatch[1]),
        value: enumAddMatch[2],
        line,
        stmt,
      });
    }

    // 10. data-dml-in-migration
    const dmlMatch =
      sql.match(/^\s*INSERT\s+INTO\s+([a-zA-Z0-9_."$]+)/i) ||
      sql.match(/^\s*UPDATE\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+)\s+SET\b/i) ||
      sql.match(/^\s*DELETE\s+FROM\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+)/i) ||
      sql.match(
        /^\s*WITH\b[\s\S]*?\b(?:INSERT\s+INTO\s+([a-zA-Z0-9_."$]+)|UPDATE\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+)\s+SET\b|DELETE\s+FROM\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+))/i,
      );
    if (dmlMatch) {
      const targetTable = normalizeIdent(dmlMatch[1] || dmlMatch[2] || dmlMatch[3]);
      if (targetTable !== 'typeorm_migrations') {
        addFinding(
          'data-dml-in-migration',
          'warn',
          line,
          `Data DML against "${targetTable}" inside a schema migration holds deploy locks and breaks idempotency.`,
          'Keep migrations schema-only; move data backfills to an idempotent, batched, throttled script run out-of-band.',
        );
      }
    }

    // 11. cascade-delete-fk
    if (/\bON\s+DELETE\s+CASCADE\b/i.test(sql)) {
      const tablesInStmt = [];
      const childMatch = sql.match(
        /\b(?:ALTER|CREATE)\s+TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:ONLY\s+)?([a-zA-Z0-9_."$]+)/i,
      );
      if (childMatch) tablesInStmt.push(normalizeIdent(childMatch[1]));
      const refRe = /\bREFERENCES\s+([a-zA-Z0-9_."$]+)/gi;
      let rm;
      while ((rm = refRe.exec(sql)) !== null) {
        tablesInStmt.push(normalizeIdent(rm[1]));
      }
      const sensitiveTable = tablesInStmt.find((t) => SENSITIVE_HISTORY_RE.test(t));
      if (sensitiveTable) {
        addFinding(
          'cascade-delete-fk',
          'warn',
          line,
          `ON DELETE CASCADE involves financial/legal/audit table "${sensitiveTable}", risking silent history destruction.`,
          'Use ON DELETE RESTRICT (or SET NULL on nullable references) for financial, legal, and audit records.',
        );
      }
    }
  }

  // Post-pass: drop-add-rename
  for (const [table, drops] of droppedColsByTable.entries()) {
    const adds = addedColsByTable.get(table);
    if (adds && adds.length > 0 && drops.length > 0) {
      const droppedList = drops.map((d) => d.col).join(', ');
      const addedList = adds.map((a) => a.col).join(', ');
      addFinding(
        'drop-add-rename',
        'error',
        adds[0].line,
        `Table "${table}" both drops (${droppedList}) and adds (${addedList}) columns in one migration (likely TypeORM rename causing data loss).`,
        'Use Expand-and-Contract across deploys: add new column, dual-write and backfill, switch reads, then drop old column in a later migration.',
      );
    }
  }

  // Post-pass: enum-add-value-and-use
  for (const entry of addedEnumValues) {
    // Non-transactional migrations commit each ADD VALUE immediately
    if (isCodeFile && hasTransactionFalse) continue;
    if (!isCodeFile && hasExplicitTx && !entry.stmt.inExplicitTx) continue;

    const escapedVal = entry.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedType = entry.typeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const valRe = new RegExp(`'${escapedVal}'`);
    const typeRe = new RegExp(`\\b${escapedType}\\b`, 'i');

    const usedInOtherStmt = statements.some((s) => {
      if (s === entry.stmt) return false;
      if (!isCodeFile && hasExplicitTx && (!s.inExplicitTx || s.txEpoch !== entry.stmt.txEpoch)) {
        return false;
      }
      const otherEnumAdd = s.sql.match(
        /^\s*ALTER\s+TYPE\s+([a-zA-Z0-9_."$]+)\s+ADD\s+VALUE\b/i,
      );
      if (otherEnumAdd && normalizeIdent(otherEnumAdd[1]) === entry.typeName) {
        return false;
      }
      return valRe.test(s.sql) || typeRe.test(s.sql);
    });

    if (usedInOtherStmt) {
      addFinding(
        'enum-add-value-and-use',
        'warn',
        entry.line,
        `ALTER TYPE "${entry.typeName}" ADD VALUE '${entry.value}' is combined with statements referencing that type or value in the same migration.`,
        'Commit ALTER TYPE ... ADD VALUE in its own migration/transaction before referencing the new value (PG12+ throws unsafe use of new value).',
      );
    }
  }

  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return findings;
}

function collectFiles(inputPaths) {
  const files = [];
  const visit = (target) => {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      const ext = path.extname(target).toLowerCase();
      if (SCAN_EXTS.has(ext)) files.push(target);
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          visit(path.join(target, entry.name));
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (SCAN_EXTS.has(ext)) files.push(path.join(target, entry.name));
        }
      }
    }
  };

  for (const p of inputPaths) {
    visit(path.resolve(p));
  }
  return files.sort();
}

/**
 * Scan one or more file/directory paths for migration safety issues.
 * @param {string[]} paths
 * @returns {{filesScanned: number, errorCount: number, warnCount: number, findings: Array<object>}}
 */
export function scanPaths(paths) {
  const files = collectFiles(paths);
  const findings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    findings.push(...scanMigrationText(text, file));
  }
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warnCount = findings.filter((f) => f.severity === 'warn').length;
  return {
    filesScanned: files.length,
    errorCount,
    warnCount,
    findings,
  };
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: node migration-safety-scan.mjs <paths...> [--json] [--fail-on <error|warn|none>]',
      '',
      'Scans SQL and TypeORM migration files for lock hazards and data-loss patterns.',
      '',
      'Options:',
      '  --json                   Output JSON report',
      '  --fail-on <level>        Exit 1 on error (default), warn, or none',
      '  --help, -h               Show this help message',
      '',
    ].join('\n'),
  );
}

function runCli(argv) {
  const paths = [];
  let json = false;
  let failOn = 'error';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--fail-on') {
      failOn = argv[++i] || '';
      if (!['error', 'warn', 'none'].includes(failOn)) {
        process.stderr.write(`Invalid --fail-on value: "${failOn}". Expected error, warn, or none.\n`);
        process.exit(2);
      }
    } else if (arg.startsWith('--fail-on=')) {
      failOn = arg.slice('--fail-on='.length);
      if (!['error', 'warn', 'none'].includes(failOn)) {
        process.stderr.write(`Invalid --fail-on value: "${failOn}". Expected error, warn, or none.\n`);
        process.exit(2);
      }
    } else if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\n`);
      process.exit(2);
    } else {
      paths.push(arg);
    }
  }

  if (paths.length === 0) {
    printHelp();
    process.exit(2);
  }

  const report = scanPaths(paths);

  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const f of report.findings) {
      process.stdout.write(
        `${f.file}:${f.line} [${f.severity.toUpperCase()}] ${f.rule}: ${f.message}\n  Fix: ${f.fix}\n`,
      );
    }
    process.stdout.write(
      `Scanned ${report.filesScanned} file(s): ${report.errorCount} error(s), ${report.warnCount} warning(s).\n`,
    );
  }

  const shouldFail =
    (failOn === 'error' && report.errorCount > 0) ||
    (failOn === 'warn' && (report.errorCount > 0 || report.warnCount > 0));
  process.exit(shouldFail ? 1 : 0);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli(process.argv.slice(2));
}
