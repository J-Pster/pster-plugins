#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

function toSnakeCase(str) {
  return str
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

function normalizeTableName(raw) {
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
  return new Set(
    match[1]
      .split(/[\s,]+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
  );
}

function isSuppressed(lines, lineNum, rule) {
  const idx = lineNum - 1;
  const check = (text) => {
    const rules = parseIgnoreRules(text);
    return rules.has(rule) || rules.has('all');
  };
  if (idx >= 0 && idx < lines.length && check(lines[idx])) return true;
  if (idx - 1 >= 0 && idx - 1 < lines.length && check(lines[idx - 1])) return true;
  return false;
}

function findMatchingParen(text, openIdx) {
  let depth = 0;
  let i = openIdx;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      if (i < n) i += 2;
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function splitTopLevelCommas(str) {
  const parts = [];
  let start = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let i = 0;
  const n = str.length;
  while (i < n) {
    const ch = str[i];
    const next = str[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < n) {
        if (str[i] === '\\' || (q === "'" && str[i] === "'" && str[i + 1] === "'")) {
          i += 2;
          continue;
        }
        if (str[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < n && str[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(str[i] === '*' && str[i + 1] === '/')) i++;
      if (i < n) i += 2;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      parts.push({ text: str.slice(start, i), offset: start });
      start = i + 1;
    }
    i++;
  }
  parts.push({ text: str.slice(start, n), offset: start });
  return parts;
}

function extractDecorators(text) {
  const decorators = [];
  const re = /@([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    // Skip if inside line comment
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    const prefix = text.slice(lineStart, match.index);
    if (/^\s*\/\//.test(prefix) || /^\s*\*/.test(prefix)) continue;

    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(text, openIdx);
    if (closeIdx === -1) continue;
    decorators.push({
      name: match[1],
      args: text.slice(openIdx + 1, closeIdx),
      start: match.index,
      end: closeIdx + 1,
      line: lineNumberAt(text, match.index),
    });
    re.lastIndex = closeIdx + 1;
  }
  return decorators;
}

function extractOptionString(args, key) {
  const re = new RegExp(`\\b${key}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`);
  const m = args.match(re);
  return m ? m[1] : null;
}

function extractLeadingIndexCol(args) {
  const arrMatch = args.match(/\[\s*['"`]([^'"`]+)['"`]/);
  if (arrMatch) return toSnakeCase(arrMatch[1]);
  const fnMatch = args.match(/\(\s*[a-zA-Z0-9_]+\s*\)\s*=>\s*\[\s*[a-zA-Z0-9_]+\.([a-zA-Z0-9_]+)/);
  if (fnMatch) return toSnakeCase(fnMatch[1]);
  return null;
}

function parseFollowingDeclaration(text, afterOffset) {
  let i = afterOffset;
  while (i < text.length) {
    // Skip whitespace and comments
    const ws = text.slice(i).match(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+/);
    if (ws) i += ws[0].length;
    // Skip chained decorators
    if (text[i] === '@') {
      const m = text.slice(i).match(/^@[A-Za-z_][A-Za-z0-9_]*\s*\(/);
      if (m) {
        const close = findMatchingParen(text, i + m[0].length - 1);
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      }
    }
    break;
  }
  const rest = text.slice(i, i + 200);
  if (/^(?:export\s+)?(?:abstract\s+)?class\b/.test(rest)) {
    return { kind: 'class' };
  }
  const propMatch = rest.match(
    /^(?:public\s+|private\s+|protected\s+|readonly\s+|declare\s+)*([a-zA-Z_][a-zA-Z0-9_]*)\s*[!?]?\s*(?::\s*([^=;\n]+))?/,
  );
  if (propMatch) {
    return {
      kind: 'property',
      name: propMatch[1],
      tsType: propMatch[2] ? propMatch[2].trim() : '',
    };
  }
  return { kind: 'unknown' };
}

function isPartialIndexDecorator(dec) {
  return dec.name === 'Index' && /\bwhere\s*:/.test(dec.args);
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
      out += ' ';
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

function extractStatementTail(text, startIdx) {
  let i = startIdx;
  const n = text.length;
  let out = '';
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "'") {
      i++;
      while (i < n) {
        if (text[i] === "'" && text[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (text[i] === "'") {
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
        if (text[i] === '"' && text[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      if (i < n) i += 2;
      continue;
    }
    if (ch === ';') break;
    out += ch;
    i++;
  }
  return out;
}

function scanTypeOrmEntity(text, filePath, addFinding) {
  const decorators = extractDecorators(text);
  const indexedLeadingCols = new Set();
  const classIndexedLeadingTokens = [];
  const propToColName = new Map(); // snakeProp -> Set<sqlColName>
  const recordPropCol = (propName, colName) => {
    const key = toSnakeCase(propName);
    if (!propToColName.has(key)) propToColName.set(key, new Set());
    propToColName.get(key).add(colName);
  };
  const fkColumns = new Map(); // snakeCol -> { line, col }
  const allColumns = new Map(); // snakeCol -> line
  let columnCount = 0;
  let entityLine = 1;

  // Group decorators that target the same property
  const propGroups = new Map(); // propName -> { decorators: [], tsType: '' }

  for (const dec of decorators) {
    const decl = parseFollowingDeclaration(text, dec.end);
    dec.decl = decl;

    if (dec.name === 'Entity') {
      entityLine = dec.line;
      const trimmed = dec.args.trim();
      const hasFirstString = /^['"`][^'"`]+['"`]/.test(trimmed);
      const hasNameProp = /\bname\s*:\s*['"`][^'"`]+['"`]/.test(trimmed);
      if (!hasFirstString && !hasNameProp) {
        addFinding(
          'missing-explicit-entity-name',
          'warn',
          dec.line,
          '@Entity() has no explicit table name string.',
          "Specify an explicit snake_case table name, e.g. @Entity('orders').",
        );
      }
    }

    if (dec.name === 'TableInheritance' || dec.name === 'ChildEntity') {
      addFinding(
        'table-inheritance',
        'error',
        dec.line,
        `@${dec.name} uses single-table inheritance, preventing subtype-level NOT NULL and FK enforcement.`,
        'Model subtypes as separate tables with explicit foreign keys or composition.',
      );
    }

    if ((dec.name === 'Index' && !isPartialIndexDecorator(dec)) || dec.name === 'Unique') {
      if (decl.kind === 'class') {
        const leading = extractLeadingIndexCol(dec.args);
        if (leading) classIndexedLeadingTokens.push(leading);
      } else if (decl.kind === 'property') {
        indexedLeadingCols.add(toSnakeCase(decl.name));
      }
    }

    if (decl.kind === 'property') {
      if (!propGroups.has(decl.name)) {
        propGroups.set(decl.name, { decorators: [], tsType: decl.tsType });
      }
      propGroups.get(decl.name).decorators.push(dec);
    }
  }

  // Process each property group
  for (const [propName, group] of propGroups.entries()) {
    const colDec = group.decorators.find((d) =>
      [
        'Column',
        'PrimaryColumn',
        'PrimaryGeneratedColumn',
        'CreateDateColumn',
        'UpdateDateColumn',
        'DeleteDateColumn',
        'VersionColumn',
      ].includes(d.name),
    );
    const hasPropIndex = group.decorators.some(
      (d) =>
        (d.name === 'Index' && !isPartialIndexDecorator(d)) ||
        d.name === 'Unique' ||
        d.name === 'PrimaryColumn' ||
        d.name === 'PrimaryGeneratedColumn',
    );
    const joinColDec = group.decorators.find((d) => d.name === 'JoinColumn');
    const manyToOneDec = group.decorators.find((d) => d.name === 'ManyToOne');
    const oneToOneDec = group.decorators.find((d) => d.name === 'OneToOne');

    if (colDec) {
      columnCount++;
      const explicitName = extractOptionString(colDec.args, 'name');
      const colName = explicitName ? toSnakeCase(explicitName) : toSnakeCase(propName);
      recordPropCol(propName, colName);
      if (!allColumns.has(colName)) allColumns.set(colName, colDec.line);

      if (hasPropIndex || /\bunique\s*:\s*true\b/.test(colDec.args)) {
        indexedLeadingCols.add(colName);
        indexedLeadingCols.add(toSnakeCase(propName));
      }

      const firstStringArg = colDec.args.trim().match(/^['"`]([^'"`]+)['"`]/);
      const typeOpt =
        extractOptionString(colDec.args, 'type') || (firstStringArg ? firstStringArg[1] : null);
      const typeLower = typeOpt ? typeOpt.toLowerCase().trim() : '';

      // timestamp-without-tz
      if (
        ['CreateDateColumn', 'UpdateDateColumn', 'DeleteDateColumn'].includes(colDec.name) &&
        typeLower !== 'timestamptz' &&
        typeLower !== 'timestamp with time zone'
      ) {
        addFinding(
          'timestamp-without-tz',
          'error',
          colDec.line,
          `@${colDec.name} defaults to or declares timezone-naive timestamp instead of timestamptz.`,
          `Pass { type: 'timestamptz' } to @${colDec.name}.`,
        );
      } else if (
        colDec.name === 'Column' &&
        (typeLower === 'timestamp' ||
          typeLower === 'timestamp without time zone' ||
          typeLower === 'datetime' ||
          (typeLower === '' && /\bDate\b/.test(group.tsType)))
      ) {
        addFinding(
          'timestamp-without-tz',
          'error',
          colDec.line,
          typeLower === ''
            ? `Column "${colName}" on a Date property omits explicit type and defaults to timezone-naive timestamp.`
            : `Column "${colName}" uses timezone-naive type "${typeOpt}" instead of timestamptz.`,
          "Use { type: 'timestamptz' } for all points in time.",
        );
      }

      // float-or-money-type
      if (
        ['float', 'float4', 'float8', 'real', 'double', 'double precision', 'money'].includes(
          typeLower,
        )
      ) {
        addFinding(
          'float-or-money-type',
          'error',
          colDec.line,
          `Column "${colName}" uses "${typeOpt}", which causes binary rounding errors or locale-bound money drift.`,
          'Use bigint (*_cents) for money and numeric(p, s) for exact decimals/rates/coordinates.',
        );
      }

      // json-not-jsonb
      if (typeLower === 'json') {
        addFinding(
          'json-not-jsonb',
          'error',
          colDec.line,
          `Column "${colName}" uses json instead of jsonb.`,
          "Use { type: 'jsonb' } for binary storage, equality checks, and GIN indexing.",
        );
      }

      // varchar-255-default
      if (/\blength\s*:\s*(?:255|['"]255['"])\b/.test(colDec.args)) {
        addFinding(
          'varchar-255-default',
          'warn',
          colDec.line,
          `Column "${colName}" uses length: 255 cargo-culting instead of text.`,
          "Use { type: 'text' } and validate length limits in DTOs/services.",
        );
      }

      // boolean-nullable-or-no-default
      const isBoolean =
        typeLower === 'boolean' ||
        typeLower === 'bool' ||
        /\bboolean\b/.test(group.tsType);
      if (colDec.name === 'Column' && isBoolean) {
        const isNullable = /\bnullable\s*:\s*true\b/.test(colDec.args);
        const hasDefault = /\bdefault\s*:/.test(colDec.args);
        if (isNullable || !hasDefault) {
          addFinding(
            'boolean-nullable-or-no-default',
            'warn',
            colDec.line,
            `Boolean column "${colName}" is ${isNullable ? 'nullable' : 'missing a default'}, inviting three-state logic bugs.`,
            'Declare boolean columns NOT NULL with an explicit boolean default (e.g. default: false).',
          );
        }
      }
    }

    // FK & onDelete checks
    if (manyToOneDec || (oneToOneDec && joinColDec)) {
      const relDec = manyToOneDec || oneToOneDec;
      if (!/\bonDelete\s*:/.test(relDec.args)) {
        addFinding(
          'missing-on-delete',
          'warn',
          relDec.line,
          `@${relDec.name} on "${propName}" omits explicit onDelete behavior.`,
          "Declare an explicit onDelete policy ('RESTRICT', 'CASCADE', or 'SET NULL' on nullable FKs).",
        );
      }

      const joinName = joinColDec ? extractOptionString(joinColDec.args, 'name') : null;
      const fkCol = joinName ? toSnakeCase(joinName) : `${toSnakeCase(propName)}_id`;
      recordPropCol(propName, fkCol);
      if (hasPropIndex) {
        indexedLeadingCols.add(fkCol);
        indexedLeadingCols.add(toSnakeCase(propName));
      }
      if (!fkColumns.has(fkCol)) {
        fkColumns.set(fkCol, { line: (joinColDec || relDec).line, col: fkCol });
      }
    } else if (joinColDec) {
      const joinName = extractOptionString(joinColDec.args, 'name');
      const fkCol = joinName ? toSnakeCase(joinName) : `${toSnakeCase(propName)}_id`;
      recordPropCol(propName, fkCol);
      if (hasPropIndex) {
        indexedLeadingCols.add(fkCol);
      }
      if (!fkColumns.has(fkCol)) {
        fkColumns.set(fkCol, { line: joinColDec.line, col: fkCol });
      }
    }
  }

  // Resolve class-level @Index/@Unique leading property tokens to SQL column names
  for (const token of classIndexedLeadingTokens) {
    indexedLeadingCols.add(token);
    const mappedCols = propToColName.get(token);
    if (mappedCols) {
      for (const col of mappedCols) indexedLeadingCols.add(col);
    }
  }

  // Emit unindexed-foreign-key
  for (const [fkCol, info] of fkColumns.entries()) {
    if (!indexedLeadingCols.has(fkCol)) {
      addFinding(
        'unindexed-foreign-key',
        'error',
        info.line,
        `Foreign key column "${fkCol}" does not lead any @Index or @Unique in this entity.`,
        `Add a class-level @Index('idx_<table>_${fkCol}', ['<prop>']) leading with this FK column.`,
      );
    }
  }

  // Emit polymorphic-association
  for (const [colName, line] of allColumns.entries()) {
    if (colName.endsWith('_type')) {
      const prefix = colName.slice(0, -'_type'.length);
      if (prefix && allColumns.has(`${prefix}_id`)) {
        addFinding(
          'polymorphic-association',
          'warn',
          line,
          `Polymorphic association pair ("${colName}" + "${prefix}_id") cannot enforce referential integrity with a foreign key.`,
          'Use explicit nullable FK columns per target table or dedicated join tables.',
        );
      }
    }
  }

  // Emit wide-table
  if (columnCount > 25) {
    addFinding(
      'wide-table',
      'warn',
      entityLine,
      `Entity declares ${columnCount} columns (> 25), increasing MVCC tuple width, write amplification, and bloat.`,
      'Split infrequently updated or distinct-lifecycle columns into a companion table.',
    );
  }
}

function scanSqlDdl(text, filePath, addFinding) {
  const cleaned = stripSqlCommentsPreserveLines(text);

  // Collect all CREATE [UNIQUE] INDEX leading columns per table
  const indexedByTable = new Map();
  const addIndexedCol = (table, col) => {
    const t = normalizeTableName(table);
    if (!indexedByTable.has(t)) indexedByTable.set(t, new Set());
    indexedByTable.get(t).add(toSnakeCase(col));
  };

  const idxRe =
    /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:[a-zA-Z0-9_."$]+\s+)?ON\s+(?:ONLY\s+)?([a-zA-Z0-9_."$]+)\s*(?:USING\s+\w+\s*)?\(\s*("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/gi;
  let im;
  while ((im = idxRe.exec(cleaned)) !== null) {
    const openParenIdx = cleaned.indexOf('(', im.index);
    const closeParenIdx = openParenIdx !== -1 ? findMatchingParen(cleaned, openParenIdx) : -1;
    const tail = closeParenIdx !== -1 ? extractStatementTail(cleaned, closeParenIdx + 1) : '';
    if (/\bWHERE\b/i.test(tail)) continue;
    addIndexedCol(im[1], im[2]);
  }

  // Parse CREATE TABLE blocks
  const tableRe =
    /\bCREATE\s+(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."$]+)\s*\(/gi;
  let tm;
  while ((tm = tableRe.exec(cleaned)) !== null) {
    const tableName = normalizeTableName(tm[1]);
    const tableLine = lineNumberAt(cleaned, tm.index);
    const openIdx = tm.index + tm[0].length - 1;
    const closeIdx = findMatchingParen(cleaned, openIdx);
    if (closeIdx === -1) continue;

    const body = cleaned.slice(openIdx + 1, closeIdx);
    const bodyBaseOffset = openIdx + 1;
    const entries = splitTopLevelCommas(body);

    const allColumns = new Map();
    const fkColumns = new Map();
    let columnCount = 0;

    for (const entry of entries) {
      const trimmed = entry.text.trim();
      if (!trimmed) continue;
      // Strip leading comments to locate actual statement start
      const stripped = trimmed.replace(/^(?:--[^\n]*\n|\s|\/\*[\s\S]*?\*\/)+/, '');
      if (!stripped) continue;

      const entryOffset = bodyBaseOffset + entry.offset + entry.text.indexOf(stripped);
      const line = lineNumberAt(cleaned, entryOffset);

      // Table-level constraints
      if (/^(?:CONSTRAINT\b|PRIMARY\s+KEY\b|FOREIGN\s+KEY\b|UNIQUE\b|CHECK\b|EXCLUDE\b|LIKE\b)/i.test(stripped)) {
        const pkOrUq = stripped.match(/\b(?:PRIMARY\s+KEY|UNIQUE)\s*\(\s*("?[a-zA-Z_][a-zA-Z0-9_$]*"?)/i);
        if (pkOrUq) {
          addIndexedCol(tableName, pkOrUq[1]);
        }
        const fkMatch = stripped.match(
          /\bFOREIGN\s+KEY\s*\(\s*("?[a-zA-Z_][a-zA-Z0-9_$]*"?)[^)]*\)\s*REFERENCES\b/i,
        );
        if (fkMatch) {
          const fkCol = toSnakeCase(fkMatch[1]);
          if (!fkColumns.has(fkCol)) fkColumns.set(fkCol, line);
          if (!/\bON\s+DELETE\b/i.test(stripped)) {
            addFinding(
              'missing-on-delete',
              'warn',
              line,
              `FOREIGN KEY on "${tableName}.${fkCol}" omits explicit ON DELETE action.`,
              'Specify ON DELETE RESTRICT, CASCADE, or SET NULL explicitly.',
            );
          }
        }
        continue;
      }

      // Column definition
      const colMatch = stripped.match(/^("?[a-zA-Z_][a-zA-Z0-9_$]*"?)\s+([\s\S]+)$/);
      if (!colMatch) continue;
      columnCount++;
      const colName = toSnakeCase(colMatch[1]);
      const rest = colMatch[2];
      if (!allColumns.has(colName)) allColumns.set(colName, line);

      if (/\bPRIMARY\s+KEY\b/i.test(rest) || /\bUNIQUE\b/i.test(rest)) {
        addIndexedCol(tableName, colName);
      }

      // timestamp-without-tz
      if (
        /^timestamp\b/i.test(rest) &&
        !/^timestamp\b(?:\s*\(\s*\d+\s*\))?\s+with\s+time\s+zone\b/i.test(rest)
      ) {
        addFinding(
          'timestamp-without-tz',
          'error',
          line,
          `Column "${tableName}.${colName}" uses timezone-naive timestamp instead of timestamptz.`,
          'Use timestamptz (timestamp with time zone) for all points in time.',
        );
      }

      // float-or-money-type
      const floatMatch = rest.match(
        /^(?:double\s+precision|float4|float8|float|real|double|money)\b/i,
      );
      if (floatMatch) {
        addFinding(
          'float-or-money-type',
          'error',
          line,
          `Column "${tableName}.${colName}" uses "${floatMatch[0]}", risking binary rounding or locale-bound money drift.`,
          'Use bigint (*_cents) for money and numeric(p, s) for exact decimals.',
        );
      }

      // json-not-jsonb
      if (/^json\b/i.test(rest)) {
        addFinding(
          'json-not-jsonb',
          'error',
          line,
          `Column "${tableName}.${colName}" uses json instead of jsonb.`,
          'Use jsonb for binary storage, equality comparison, and GIN indexing.',
        );
      }

      // varchar-255-default
      if (/^(?:varchar|character\s+varying)\s*\(\s*255\s*\)/i.test(rest)) {
        addFinding(
          'varchar-255-default',
          'warn',
          line,
          `Column "${tableName}.${colName}" uses varchar(255) cargo-culting instead of text.`,
          'Use text (and enforce length bounds in application validation or explicit CHECK where required).',
        );
      }

      // boolean-nullable-or-no-default
      if (/^(?:boolean|bool)\b/i.test(rest)) {
        const hasNotNull = /\bNOT\s+NULL\b/i.test(rest);
        const hasDefault = /\bDEFAULT\b/i.test(rest);
        if (!hasNotNull || !hasDefault) {
          addFinding(
            'boolean-nullable-or-no-default',
            'warn',
            line,
            `Boolean column "${tableName}.${colName}" is ${!hasNotNull ? 'nullable' : 'missing DEFAULT'}, inviting three-state logic bugs.`,
            'Declare boolean columns as `boolean NOT NULL DEFAULT false` (or `true`).',
          );
        }
      }

      // Inline REFERENCES
      if (/\bREFERENCES\b/i.test(rest)) {
        if (!fkColumns.has(colName)) fkColumns.set(colName, line);
        if (!/\bON\s+DELETE\b/i.test(rest)) {
          addFinding(
            'missing-on-delete',
            'warn',
            line,
            `Column "${tableName}.${colName}" declares REFERENCES without explicit ON DELETE action.`,
            'Specify ON DELETE RESTRICT, CASCADE, or SET NULL explicitly.',
          );
        }
      }
    }

    // Check unindexed FKs for this table
    const tableIndexes = indexedByTable.get(tableName) || new Set();
    for (const [fkCol, line] of fkColumns.entries()) {
      if (!tableIndexes.has(fkCol)) {
        addFinding(
          'unindexed-foreign-key',
          'error',
          line,
          `Foreign key column "${tableName}.${fkCol}" has no leading index in this DDL file.`,
          `Add CREATE INDEX CONCURRENTLY idx_${tableName}_${fkCol} ON ${tableName} (${fkCol});`,
        );
      }
    }

    // Check polymorphic-association
    for (const [colName, line] of allColumns.entries()) {
      if (colName.endsWith('_type')) {
        const prefix = colName.slice(0, -'_type'.length);
        if (prefix && allColumns.has(`${prefix}_id`)) {
          addFinding(
            'polymorphic-association',
            'warn',
            line,
            `Table "${tableName}" has polymorphic pair ("${colName}" + "${prefix}_id") without FK integrity.`,
            'Replace with explicit nullable FK columns per target table or dedicated join tables.',
          );
        }
      }
    }

    // Check wide-table
    if (columnCount > 25) {
      addFinding(
        'wide-table',
        'warn',
        tableLine,
        `Table "${tableName}" has ${columnCount} columns (> 25), increasing MVCC tuple width and bloat.`,
        'Split infrequently updated or distinct-lifecycle columns into a companion table.',
      );
    }

    tableRe.lastIndex = closeIdx + 1;
  }
}

/**
 * Scan a TypeORM entity or SQL DDL file's text for architectural anti-patterns.
 * @param {string} text
 * @param {string} [filePath='<memory>']
 * @returns {Array<{file: string, rule: string, severity: 'error'|'warn', line: number, message: string, fix: string}>}
 */
export function scanEntityText(text, filePath = '<memory>') {
  const findings = [];
  const lines = text.split(/\r?\n/);

  const addFinding = (rule, severity, line, message, fix) => {
    if (isSuppressed(lines, line, rule)) return;
    findings.push({ file: filePath, rule, severity, line, message, fix });
  };

  const ext = path.extname(filePath).toLowerCase();
  const isSql =
    ext === '.sql' ||
    (!ext && /\bCREATE\s+(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\b/i.test(text));
  const isTypeOrm =
    ext === '.ts' ||
    ext === '.js' ||
    /@(?:Entity|Column|ManyToOne|OneToOne|TableInheritance|ChildEntity)\s*\(/.test(text);

  if (isSql) {
    scanSqlDdl(text, filePath, addFinding);
  } else if (isTypeOrm) {
    scanTypeOrmEntity(text, filePath, addFinding);
  }

  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return findings;
}

function isTargetFile(filePath) {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.entity.ts') || lower.endsWith('.sql');
}

function collectFiles(inputPaths) {
  const files = [];
  const visit = (target, explicit) => {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      if (explicit || isTargetFile(target)) files.push(target);
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          visit(path.join(target, entry.name), false);
        } else if (entry.isFile()) {
          const full = path.join(target, entry.name);
          if (isTargetFile(full)) files.push(full);
        }
      }
    }
  };

  for (const p of inputPaths) {
    visit(path.resolve(p), true);
  }
  return files.sort();
}

/**
 * Scan one or more file/directory paths for entity/DDL architecture issues.
 * @param {string[]} paths
 * @returns {{filesScanned: number, errorCount: number, warnCount: number, findings: Array<object>}}
 */
export function scanPaths(paths) {
  const files = collectFiles(paths);
  const findings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    findings.push(...scanEntityText(text, file));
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
      'Usage: node entity-architecture-scan.mjs <paths...> [--json] [--fail-on <error|warn|none>]',
      '',
      'Scans TypeORM *.entity.ts and *.sql DDL files for PostgreSQL architectural anti-patterns.',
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
