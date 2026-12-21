#!/usr/bin/env node
/**
 * Deterministic zero-dependency static backend performance scanner.
 * Scans TypeScript/JavaScript (NestJS, TypeORM, Node.js, Cognito/Auth, Lambda)
 * and OpenTofu/Terraform (.tf) files across 20 high-signal performance rules.
 *
 * Exit codes:
 *   0 - Pass (no findings at or above --fail-on threshold after baseline/allowlist)
 *   1 - Findings detected at or above --fail-on threshold
 *   2 - CLI usage or I/O error
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RULES = Object.freeze({
  'orm-eager-relation': {
    category: 'typeorm-pg',
    severity: 'error',
    summary: 'TypeORM relation uses eager: true, attaching hidden joins to every lookup.',
    fix: 'Remove eager: true and load relations explicitly only on queries that need them.',
  },
  'orm-lazy-promise-relation': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'TypeORM lazy Promise<> relation triggers silent N+1 queries on property access.',
    fix: 'Use non-Promise relation types and load explicitly via QueryBuilder or batched In() queries.',
  },
  'orm-unindexed-foreign-key': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'Child @ManyToOne foreign key lacks an explicit @Index, causing seq scans and lock cascades.',
    fix: 'Add @Index("idx_<table>_<col>") on the FK column or lead a composite @Index with it.',
  },
  'orm-json-not-jsonb': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'Column uses PostgreSQL json instead of jsonb (reparses text per read, blocks GIN indexes).',
    fix: 'Use type: "jsonb" unless exact whitespace/key-order preservation is strictly required.',
  },
  'orm-wide-table-mvcc-churn': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'Wide entity (>25 columns) mixes static fields with high-churn mutable columns, amplifying MVCC bloat.',
    fix: 'Split high-churn counters/timestamps into a narrow side table with fillfactor 70-80 to preserve HOT updates.',
  },
  'orm-query-in-loop': {
    category: 'typeorm-pg',
    severity: 'error',
    summary: 'Database/repository call awaited inside a loop or .map(async) causes N+1 round-trip amplification.',
    fix: 'Batch reads with In()/ANY($1) or DataLoader and batch writes with bulk insert/upsert outside the loop.',
  },
  'orm-cartesian-multi-join': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'Multiple leftJoinAndSelect or multi-relation joins risk Cartesian row multiplication.',
    fix: 'For repo.find()/findOne(), set relationLoadStrategy: "query"; for QueryBuilder, fetch parent IDs first and load child collections in separate In(parentIds) queries.',
  },
  'orm-select-star-or-offset': {
    category: 'typeorm-pg',
    severity: 'warn',
    summary: 'Raw SELECT * (TOAST read amplification) or variable OFFSET/.skip() pagination (O(N) scan).',
    fix: 'Project explicit columns and replace deep OFFSET/.skip() with keyset (cursor) pagination.',
  },
  'pool-io-in-transaction': {
    category: 'nestjs-node',
    severity: 'error',
    summary: 'External network/SDK I/O runs inside an open PostgreSQL transaction, pinning connections and locks.',
    fix: 'Commit a fast DB transaction first (or transactional outbox), then run external HTTP/SDK I/O outside the tx.',
  },
  'pool-session-state-in-tx-pool': {
    category: 'nestjs-node',
    severity: 'error',
    summary: 'Session-scoped PostgreSQL command pins RDS Proxy / PgBouncer transaction-pooled connections.',
    fix: 'Use SET LOCAL, pg_advisory_xact_lock, or avoid PREPARE/CREATE TEMP TABLE/LISTEN on pooled connections.',
  },
  'node-sync-eventloop-blocker': {
    category: 'nestjs-node',
    severity: 'error',
    summary: 'Synchronous fs/crypto/child_process/zlib call blocks the single-threaded Node.js event loop.',
    fix: 'Use the async promise API or offload CPU-heavy work (>10-20ms) to a bounded worker thread pool.',
  },
  'node-missing-keepalive-timeout': {
    category: 'nestjs-node',
    severity: 'warn',
    summary: 'NestJS bootstrap listens without configuring httpServer.keepAliveTimeout and headersTimeout.',
    fix: 'Set server.keepAliveTimeout and headersTimeout strictly above upstream ALB/NLB idle timeout (e.g., 65000/66000 ms).',
  },
  'nest-scope-request-bubbling': {
    category: 'nestjs-node',
    severity: 'warn',
    summary: 'Scope.REQUEST forces per-request DI tree instantiation across all downstream providers.',
    fix: 'Keep providers as default singletons and store per-request context in AsyncLocalStorage.',
  },
  'auth-cognito-hotpath-api': {
    category: 'cognito-auth',
    severity: 'error',
    summary: 'Cognito GetUser/ListUsers API called on auth/login hot path (hits low Cognito TPS quotas and adds RTT).',
    fix: 'Verify Cognito JWTs locally with module-scoped aws-jwt-verify and look up users in indexed DB/request state.',
  },
  'auth-jwks-missing-timeout': {
    category: 'cognito-auth',
    severity: 'warn',
    summary: 'JWKS client initialized without explicit timeout option (defaults to 30s hang on JWKS blip).',
    fix: 'Pass explicit timeout (e.g., timeout: 3000) or switch to aws-jwt-verify with local JWKS caching.',
  },
  'lambda-sdk-client-in-handler': {
    category: 'cognito-auth',
    severity: 'error',
    summary: 'AWS SDK client or pg.Pool instantiated inside Lambda handler instead of module scope.',
    fix: 'Hoist SDK clients and pools to module scope so warm invocations reuse TLS sockets and connections.',
  },
  'cache-unsafe-or-unbounded': {
    category: 'cognito-auth',
    severity: 'error',
    summary: 'Redis write without TTL (OOM risk on noeviction) or unsafe caching of revocation/KMS plaintext state.',
    fix: 'Always pass explicit TTL (EX/PX) on Redis writes and never cache revocation flags or decrypted secrets.',
  },
  'iac-sqs-visibility-ratio': {
    category: 'aws-iac',
    severity: 'warn',
    summary: 'SQS visibility timeout is too short (<180s or <6x Lambda timeout) or ESM lacks maximum_concurrency.',
    fix: 'Set visibility_timeout_seconds >= 6 * lambda_timeout and configure scaling_config { maximum_concurrency }.',
  },
  'iac-apigw-perf-config': {
    category: 'aws-iac',
    severity: 'warn',
    summary: 'API Gateway has authorizer TTL=0 (invoked every request) or missing minimum_compression_size.',
    fix: 'Set minimum_compression_size = 1024 and evaluate authorizer caching (TTL 300-900s with wildcard Resource ARN).',
  },
  'iac-rds-redis-perf-config': {
    category: 'aws-iac',
    severity: 'warn',
    summary: 'RDS uses default.postgres* parameter group, Redis uses noeviction, or NLB disables cross-zone balancing.',
    fix: 'Use a tuned custom RDS parameter group, avoid noeviction for caches, and enable NLB cross-zone balancing.',
  },
});

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.angular',
  '.expo',
  '__tests__',
  'migrations',
]);

const TEST_FILE_RE = /\.(spec|test|e2e-spec|e2e-test)\.[cm]?[jt]sx?$|\.d\.ts$/i;
const CLI_OR_BOOTSTRAP_PATH_RE = /(?:^|\/)(scripts|tools|bin|cli|seeds|seed|config|__mocks__|test|tests)\/|\.config\.[cm]?[jt]s$|\.seed\.[cm]?[jt]s$|\/main\.[cm]?[jt]s$/i;
const AUTH_PATH_RE = /(auth|guard|middleware|interceptor|authorizer|cognito|login|session|permission|rbac|jwt|token)/i;
const HIGH_CHURN_COL_RE = /(count|counter|views|attempts|retries|last_?seen|heartbeat|synced_?at|updated_?at|status|score|clicks|hits|balance)/i;

// --- Comment-preserving lexical helpers ---

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'instanceof',
  'typeof',
  'void',
  'delete',
  'new',
  'of',
  'yield',
  'await',
  'else',
  'do',
  'export',
  'default',
]);

const REGEX_PRECEDING_PUNCT = new Set([
  '(', '[', '{', '}', ',', ';', ':', '?', '=', '!', '&', '|', '^', '~', '*', '%', '<', '>',
]);

function isRegexStart(src, slashIdx) {
  let j = slashIdx - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  if (j < 0) return true;
  const prev = src[j];
  if (prev === '+' || prev === '-') {
    // Postfix ++ / -- is followed by division, unary/binary + / - by regex
    return src[j - 1] !== prev;
  }
  if (REGEX_PRECEDING_PUNCT.has(prev)) return true;
  if (/[A-Za-z0-9_$]/.test(prev)) {
    let start = j;
    while (start > 0 && /[A-Za-z0-9_$]/.test(src[start - 1])) start--;
    const word = src.slice(start, j + 1);
    if (!REGEX_PRECEDING_KEYWORDS.has(word)) return false;
    // Property access like `obj.return / 2` is division, not a regex
    let dotCheck = start - 1;
    while (dotCheck >= 0 && /\s/.test(src[dotCheck])) dotCheck--;
    return dotCheck < 0 || src[dotCheck] !== '.';
  }
  return false;
}

function scanRegexLiteral(src, slashIdx) {
  const n = src.length;
  let k = slashIdx + 1;
  let inCharClass = false;
  while (k < n) {
    const c = src[k];
    if (c === '\n' || c === '\r') return -1;
    if (c === '\\') {
      if (k + 1 >= n || src[k + 1] === '\n' || src[k + 1] === '\r') return -1;
      k += 2;
      continue;
    }
    if (inCharClass) {
      if (c === ']') inCharClass = false;
      k++;
      continue;
    }
    if (c === '[') {
      inCharClass = true;
      k++;
      continue;
    }
    if (c === '/') {
      k++;
      while (k < n && /[a-z]/i.test(src[k])) k++;
      return k;
    }
    k++;
  }
  return -1;
}

function stripJsCommentsKeepLines(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let quote = null;
  const templateExprStack = [];
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      if (ch === '\\' && i + 1 < n) {
        out += ch + next;
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && next === '{') {
        out += '${';
        templateExprStack.push(0);
        quote = null;
        i += 2;
        continue;
      }
      out += ch;
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (ch === '/' && isRegexStart(out, out.length)) {
      const end = scanRegexLiteral(src, i);
      if (end !== -1) {
        out += src.slice(i, end);
        i = end;
        continue;
      }
    }
    if (templateExprStack.length > 0) {
      if (ch === '{') {
        templateExprStack[templateExprStack.length - 1]++;
      } else if (ch === '}') {
        if (templateExprStack[templateExprStack.length - 1] === 0) {
          templateExprStack.pop();
          quote = '`';
        } else {
          templateExprStack[templateExprStack.length - 1]--;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function matchHclHeredocStart(src, idx) {
  if (src[idx] !== '<' || src[idx + 1] !== '<') return null;
  let p = idx + 2;
  let indented = false;
  if (src[p] === '-') {
    indented = true;
    p++;
  }
  if (p >= src.length || !/[A-Za-z_]/.test(src[p])) return null;
  const idStart = p;
  while (p < src.length && /[A-Za-z0-9_-]/.test(src[p])) p++;
  const marker = src.slice(idStart, p);
  while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
  if (src[p] !== '\n') return null;
  return { marker, indented, lineEnd: p + 1 };
}

function scanHclHeredocEnd(src, idx) {
  const start = matchHclHeredocStart(src, idx);
  if (!start) return -1;
  let pos = start.lineEnd;
  const n = src.length;
  while (pos < n) {
    const nl = src.indexOf('\n', pos);
    const endOfLine = nl === -1 ? n : nl;
    const line = src.slice(pos, endOfLine);
    const trimmedRight = line.replace(/[ \t]+$/, '');
    const candidate = start.indented ? trimmedRight.replace(/^[ \t]+/, '') : trimmedRight;
    if (candidate === start.marker) {
      return nl === -1 ? n : nl + 1;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return n;
}

function stripHclCommentsKeepLines(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let inStr = false;
  const interpStack = [];
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (inStr) {
      if (ch === '\\' && i + 1 < n) {
        out += ch + next;
        i += 2;
        continue;
      }
      if (ch === '$' && next === '$') {
        out += '$$';
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += '${';
        interpStack.push(0);
        inStr = false;
        i += 2;
        continue;
      }
      out += ch;
      if (ch === '"') inStr = false;
      i++;
      continue;
    }
    if (ch === '<' && next === '<') {
      const end = scanHclHeredocEnd(src, i);
      if (end !== -1) {
        out += src.slice(i, end);
        i = end;
        continue;
      }
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '#' || (ch === '/' && next === '/')) {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (interpStack.length > 0) {
      if (ch === '{') {
        interpStack[interpStack.length - 1]++;
      } else if (ch === '}') {
        if (interpStack[interpStack.length - 1] === 0) {
          interpStack.pop();
          inStr = true;
        } else {
          interpStack[interpStack.length - 1]--;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function findMatchingHclBrace(src, openIdx) {
  let depth = 0;
  let inStr = false;
  const interpStack = [];
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '$' && src[i + 1] === '$') {
        i++;
        continue;
      }
      if (ch === '$' && src[i + 1] === '{') {
        interpStack.push(0);
        inStr = false;
        i++;
        continue;
      }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') {
      const end = scanHclHeredocEnd(src, i);
      if (end !== -1) {
        i = end - 1;
        continue;
      }
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (interpStack.length > 0) {
      if (ch === '{') {
        interpStack[interpStack.length - 1]++;
      } else if (ch === '}') {
        if (interpStack[interpStack.length - 1] === 0) {
          interpStack.pop();
          inStr = true;
        } else {
          interpStack[interpStack.length - 1]--;
        }
      }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingDelim(src, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  const templateExprStack = [];
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote === '`' && ch === '$' && src[i + 1] === '{') {
        templateExprStack.push(0);
        quote = null;
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && src[i + 1] !== '/' && src[i + 1] !== '*' && isRegexStart(src, i)) {
      const end = scanRegexLiteral(src, i);
      if (end !== -1) {
        i = end - 1;
        continue;
      }
    }
    if (templateExprStack.length > 0) {
      if (ch === '{') {
        templateExprStack[templateExprStack.length - 1]++;
        continue;
      }
      if (ch === '}') {
        if (templateExprStack[templateExprStack.length - 1] === 0) {
          templateExprStack.pop();
          quote = '`';
        } else {
          templateExprStack[templateExprStack.length - 1]--;
        }
        continue;
      }
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingAngle(src, openIdx) {
  let depth = 0;
  let quote = null;
  const templateExprStack = [];
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote === '`' && ch === '$' && src[i + 1] === '{') {
        templateExprStack.push(0);
        quote = null;
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (templateExprStack.length > 0) {
      if (ch === '{') {
        templateExprStack[templateExprStack.length - 1]++;
        continue;
      }
      if (ch === '}') {
        if (templateExprStack[templateExprStack.length - 1] === 0) {
          templateExprStack.pop();
          quote = '`';
        } else {
          templateExprStack[templateExprStack.length - 1]--;
        }
        continue;
      }
    }
    if (ch === '<') depth++;
    else if (ch === '>' && src[i - 1] !== '=') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(argsText) {
  const args = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let quote = null;
  const templateExprStack = [];
  let start = 0;
  for (let i = 0; i < argsText.length; i++) {
    const ch = argsText[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote === '`' && ch === '$' && argsText[i + 1] === '{') {
        templateExprStack.push(0);
        quote = null;
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && argsText[i + 1] !== '/' && argsText[i + 1] !== '*' && isRegexStart(argsText, i)) {
      const end = scanRegexLiteral(argsText, i);
      if (end !== -1) {
        i = end - 1;
        continue;
      }
    }
    if (templateExprStack.length > 0) {
      if (ch === '{') {
        templateExprStack[templateExprStack.length - 1]++;
        continue;
      }
      if (ch === '}') {
        if (templateExprStack[templateExprStack.length - 1] === 0) {
          templateExprStack.pop();
          quote = '`';
        } else {
          templateExprStack[templateExprStack.length - 1]--;
        }
        continue;
      }
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0 && templateExprStack.length === 0) {
      args.push(argsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argsText.slice(start).trim();
  if (tail) args.push(tail);
  return args;
}

function advancePastDecorators(src, startIdx) {
  let i = startIdx;
  const n = src.length;
  while (i < n) {
    while (i < n && /\s/.test(src[i])) i++;
    if (src[i] !== '@') break;
    let j = i + 1;
    while (j < n && /[A-Za-z0-9_$.]/.test(src[j])) j++;
    if (j === i + 1) break;
    let k = j;
    while (k < n && /\s/.test(src[k])) k++;
    if (src[k] === '(') {
      const close = findMatchingDelim(src, k, '(', ')');
      if (close === -1) break;
      i = close + 1;
    } else {
      i = j;
    }
  }
  while (i < n && /\s/.test(src[i])) i++;
  return i;
}

function findFunctionBodyOpen(src, startIdx, isFunctionKeyword) {
  let i = startIdx;
  const n = src.length;
  const skipWs = () => {
    while (i < n && /\s/.test(src[i])) i++;
  };
  skipWs();

  if (!isFunctionKeyword) {
    // Arrow function: skip optional return type annotation up to top-level '=>'
    while (i < n) {
      if (src[i] === '=' && src[i + 1] === '>') {
        i += 2;
        skipWs();
        return src[i] === '{' ? i : -1;
      }
      if (src[i] === '(') {
        const close = findMatchingDelim(src, i, '(', ')');
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === '{') {
        const close = findMatchingDelim(src, i, '{', '}');
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === '[') {
        const close = findMatchingDelim(src, i, '[', ']');
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === '<') {
        const close = findMatchingAngle(src, i);
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === ';') return -1;
      i++;
    }
    return -1;
  }

  // Function declaration/expression: skip optional return type annotation up to body '{'
  if (src[i] === ':') {
    i++;
    while (i < n) {
      skipWs();
      if (i >= n || src[i] === ';') return -1;
      if (src[i] === '{') {
        const close = findMatchingDelim(src, i, '{', '}');
        if (close === -1) return -1;
        let after = close + 1;
        while (after < n && /\s/.test(src[after])) after++;
        if (src[after] === '{' || src[after] === '|' || src[after] === '&' || src[after] === '[') {
          i = close + 1;
          continue;
        }
        return i;
      }
      if (src[i] === '(') {
        const close = findMatchingDelim(src, i, '(', ')');
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === '[') {
        const close = findMatchingDelim(src, i, '[', ']');
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      if (src[i] === '<') {
        const close = findMatchingAngle(src, i);
        if (close === -1) return -1;
        i = close + 1;
        continue;
      }
      i++;
    }
    return -1;
  }
  return src[i] === '{' ? i : -1;
}

function lineNumberAt(src, index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) {
    if (src[i] === '\n') line++;
  }
  return line;
}

function isSuppressed(rawLines, lineNum, ruleId) {
  const checkLine = (idx) => {
    if (idx < 0 || idx >= rawLines.length) return false;
    const m = /perf-scan:ignore\s+([a-z0-9_,\s-]+)/i.exec(rawLines[idx]);
    if (!m) return false;
    const tokens = m[1].toLowerCase().split(/[\s,]+/).filter(Boolean);
    return tokens.includes('all') || tokens.includes(ruleId.toLowerCase());
  };
  return checkLine(lineNum - 1) || checkLine(lineNum - 2);
}

function camelToSnake(s) {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

// --- Rule scanners for TS/JS ---

function scanEntityRules(clean, rawLines, relPath, addFinding) {
  if (!/@Entity\s*\(/.test(clean)) return;

  // 1. orm-eager-relation & 2. orm-lazy-promise-relation
  const relDecRe = /@(ManyToOne|OneToMany|ManyToMany|OneToOne)\s*\(/g;
  let m;
  while ((m = relDecRe.exec(clean)) !== null) {
    const openIdx = clean.indexOf('(', m.index);
    const closeIdx = findMatchingDelim(clean, openIdx, '(', ')');
    if (closeIdx === -1) continue;
    const argsText = clean.slice(openIdx, closeIdx + 1);
    const line = lineNumberAt(clean, m.index);

    if (/\beager\s*:\s*true\b/.test(argsText)) {
      addFinding('orm-eager-relation', relPath, line, `@${m[1]}(..., { eager: true })`);
    }

    // Advance past stacked decorators with balanced parens, then match anchored property declaration
    const propStart = advancePastDecorators(clean, closeIdx + 1);
    const propSlice = clean.slice(propStart, Math.min(clean.length, propStart + 200));
    const propMatch = /^(?:(?:public|private|protected|readonly|declare|override)\s+)*([a-zA-Z0-9_$]+)\s*[?!]?\s*:\s*Promise\s*</.exec(propSlice);
    if (propMatch) {
      addFinding('orm-lazy-promise-relation', relPath, line, `${propMatch[1]}: Promise<...>`);
    }
  }

  // 3. orm-unindexed-foreign-key
  // Collect leading column of every class-level @Index(...) and property name of property-level @Index(...)
  const indexedCols = new Set();
  const addIndexedCol = (col) => {
    if (!col) return;
    const lower = col.toLowerCase();
    indexedCols.add(lower);
    indexedCols.add(camelToSnake(col));
    indexedCols.add(lower.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()).toLowerCase());
  };
  const extractLeadingIndexCol = (argsBody) => {
    const args = splitTopLevelArgs(argsBody);
    for (const arg of args) {
      if (arg.startsWith('[')) {
        const closeB = findMatchingDelim(arg, 0, '[', ']');
        const inner = closeB !== -1 ? arg.slice(1, closeB) : arg.slice(1);
        const first = splitTopLevelArgs(inner)[0];
        if (!first) return null;
        const qm = /^['"`]([a-zA-Z0-9_]+)['"`]$/.exec(first.trim());
        return qm ? qm[1] : null;
      }
      const arrowIdx = arg.indexOf('=>');
      if (arrowIdx !== -1) {
        const rhs = arg.slice(arrowIdx + 2).trim();
        let target = rhs;
        if (rhs.startsWith('[')) {
          const closeB = findMatchingDelim(rhs, 0, '[', ']');
          const inner = closeB !== -1 ? rhs.slice(1, closeB) : rhs.slice(1);
          target = splitTopLevelArgs(inner)[0] ?? '';
        }
        const pm = /\.\s*([a-zA-Z0-9_$]+)/.exec(target);
        return pm ? pm[1] : null;
      }
    }
    return null;
  };
  const extractDecoratorNameOpt = (windowText, decPattern) => {
    let dm;
    while ((dm = decPattern.exec(windowText)) !== null) {
      const dOpen = windowText.indexOf('(', dm.index);
      const dClose = findMatchingDelim(windowText, dOpen, '(', ')');
      if (dClose === -1) continue;
      const body = windowText.slice(dOpen + 1, dClose);
      const nm = /\bname\s*:\s*['"]([^'"]+)['"]/.exec(body);
      if (nm) return nm[1];
    }
    return null;
  };

  const extractTrailingDecorators = (chunk) => {
    let pos = 0;
    const n = chunk.length;
    let runStart = -1;
    while (pos < n) {
      while (pos < n && /\s/.test(chunk[pos])) pos++;
      if (pos >= n) break;
      if (chunk[pos] === '@') {
        if (runStart === -1) runStart = pos;
        const nextPos = advancePastDecorators(chunk, pos);
        if (nextPos === pos) {
          runStart = -1;
          pos++;
        } else {
          pos = nextPos;
        }
      } else {
        runStart = -1;
        while (pos < n && chunk[pos] !== '\n') pos++;
      }
    }
    return runStart === -1 ? '' : chunk.slice(runStart);
  };
  const extractPrecedingDecorators = (src, decIdx) => {
    const beforeRaw = src.slice(Math.max(0, decIdx - 400), decIdx);
    const beforeAfterSemi = beforeRaw.split(';').pop();
    const classBoundaryMatch = /class\s+[A-Za-z0-9_$]+[^{]*\{/.exec(beforeAfterSemi);
    const afterClass = classBoundaryMatch
      ? beforeAfterSemi.slice(classBoundaryMatch.index + classBoundaryMatch[0].length)
      : beforeAfterSemi;
    const afterBlank = afterClass.split(/\n\s*\n/).pop();
    return extractTrailingDecorators(afterBlank);
  };

  const idxDecRe = /@(?:Index|Unique)\s*\(/g;
  let im;
  while ((im = idxDecRe.exec(clean)) !== null) {
    const idxOpen = clean.indexOf('(', im.index);
    const idxClose = findMatchingDelim(clean, idxOpen, '(', ')');
    if (idxClose === -1) continue;
    const argsBody = clean.slice(idxOpen + 1, idxClose);
    const afterIdx = advancePastDecorators(clean, idxClose + 1);
    const afterSlice = clean.slice(afterIdx, Math.min(clean.length, afterIdx + 200));

    if (/^(?:export\s+)?(?:abstract\s+)?class\b/.test(afterSlice)) {
      // Class-level @Index(...) / @Unique(...): record leading column only
      addIndexedCol(extractLeadingIndexCol(argsBody));
    } else {
      // Property-level @Index(): directly attached to the following property with no class boundary
      const propM = /^(?:(?:public|private|protected|readonly|declare|override)\s+)*([a-zA-Z0-9_$]+)\s*[?!]?\s*:/.exec(afterSlice);
      if (propM) {
        addIndexedCol(propM[1]);
        const preChunk = extractPrecedingDecorators(clean, im.index);
        const postChunk = clean.slice(idxClose + 1, afterIdx);
        const propDecWindow = `${preChunk}\n${postChunk}`;
        addIndexedCol(extractDecoratorNameOpt(propDecWindow, /@(?:Column|JoinColumn)\s*\(/g));
      }
    }
  }

  // Also treat @Column({ unique: true }) as indexed (PostgreSQL creates a unique B-tree index)
  const uniqueColRe = /@Column\s*\(/g;
  let ucm;
  while ((ucm = uniqueColRe.exec(clean)) !== null) {
    const colOpen = clean.indexOf('(', ucm.index);
    const colClose = findMatchingDelim(clean, colOpen, '(', ')');
    if (colClose === -1) continue;
    const argsBody = clean.slice(colOpen + 1, colClose);
    if (!/\bunique\s*:\s*true\b/.test(argsBody)) continue;
    const nameM = /\bname\s*:\s*['"]([^'"]+)['"]/.exec(argsBody);
    if (nameM) addIndexedCol(nameM[1]);
    const afterCol = advancePastDecorators(clean, colClose + 1);
    const propM = /^(?:(?:public|private|protected|readonly|declare|override)\s+)*([a-zA-Z0-9_$]+)\s*[?!]?\s*:/.exec(
      clean.slice(afterCol, Math.min(clean.length, afterCol + 200)),
    );
    if (propM) {
      addIndexedCol(propM[1]);
      const preChunk = extractPrecedingDecorators(clean, ucm.index);
      const postChunk = clean.slice(colClose + 1, afterCol);
      addIndexedCol(extractDecoratorNameOpt(`${preChunk}\n${postChunk}`, /@JoinColumn\s*\(/g));
    }
  }

  // Check each @ManyToOne block
  const m2oRe = /@ManyToOne\s*\(/g;
  while ((m = m2oRe.exec(clean)) !== null) {
    const openIdx = clean.indexOf('(', m.index);
    const closeIdx = findMatchingDelim(clean, openIdx, '(', ')');
    if (closeIdx === -1) continue;
    const line = lineNumberAt(clean, m.index);

    // Advance past stacked decorators with balanced parens to locate the actual property declaration
    const propStart = advancePastDecorators(clean, closeIdx + 1);
    const propDecl = /^(?:(?:public|private|protected|readonly|declare|override)\s+)*([a-zA-Z0-9_$]+)\s*[?!]?\s*:/.exec(
      clean.slice(propStart, Math.min(clean.length, propStart + 200)),
    );

    const beforeDecorators = extractPrecedingDecorators(clean, m.index);
    const afterDecorators = clean.slice(closeIdx + 1, propStart);
    const decoratorWindow = `${beforeDecorators}\n${afterDecorators}`;

    if (/@Index\s*\(/.test(decoratorWindow) || /@PrimaryColumn\s*\(/.test(decoratorWindow)) {
      continue;
    }

    const explicitCol = extractDecoratorNameOpt(decoratorWindow, /@JoinColumn\s*\(/g);
    const propName = propDecl ? propDecl[1] : null;

    const candidates = new Set();
    if (explicitCol) {
      candidates.add(explicitCol.toLowerCase());
      candidates.add(explicitCol.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()).toLowerCase());
    }
    if (propName) {
      candidates.add(propName.toLowerCase());
      candidates.add(`${propName.toLowerCase()}id`);
      candidates.add(`${camelToSnake(propName)}_id`);
    }

    let covered = false;
    for (const c of candidates) {
      if (indexedCols.has(c)) {
        covered = true;
        break;
      }
    }

    if (!covered) {
      const label = explicitCol || (propName ? `${propName}Id` : 'foreign key');
      addFinding('orm-unindexed-foreign-key', relPath, line, `@ManyToOne FK "${label}" has no matching @Index`);
    }
  }

  // 4. orm-json-not-jsonb
  const colRe = /@Column\s*\(/g;
  let colCount = 0;
  let hasHighChurnCol = false;
  while ((m = colRe.exec(clean)) !== null) {
    colCount++;
    const openIdx = clean.indexOf('(', m.index);
    const closeIdx = findMatchingDelim(clean, openIdx, '(', ')');
    if (closeIdx === -1) continue;
    const argsText = clean.slice(openIdx, closeIdx + 1);
    const line = lineNumberAt(clean, m.index);
    if (/\btype\s*:\s*['"]json['"]/.test(argsText)) {
      addFinding('orm-json-not-jsonb', relPath, line, "@Column({ type: 'json' })");
    }
    const nextChunk = clean.slice(closeIdx + 1, Math.min(clean.length, closeIdx + 120));
    const colNameM = /(?:name\s*:\s*['"]([^'"]+)['"])/.exec(argsText) || /\b([a-zA-Z0-9_]+)\s*[?!]?\s*:/.exec(nextChunk);
    if (colNameM && HIGH_CHURN_COL_RE.test(colNameM[1])) {
      hasHighChurnCol = true;
    }
  }

  // Count additional column decorators for wide-table check
  const extraCols = (clean.match(/@(PrimaryGeneratedColumn|PrimaryColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn)\s*\(/g) || []).length;
  const totalCols = colCount + extraCols;
  // 5. orm-wide-table-mvcc-churn
  if (totalCols > 25 && hasHighChurnCol) {
    const entityIdx = clean.indexOf('@Entity');
    addFinding(
      'orm-wide-table-mvcc-churn',
      relPath,
      lineNumberAt(clean, entityIdx),
      `Entity declares ${totalCols} columns including high-churn mutable fields`,
    );
  }
}

function scanQueryAndRuntimeRules(clean, rawLines, relPath, addFinding) {
  const dbCallRe = /\b(?:await\s+)?(?:this\.)?[a-zA-Z0-9_$]*(?:Repo|Repository|Manager|Runner|Connection|DataSource|Builder|qb)\s*(?:\?\.)?\.\s*(find|findOne|findOneBy|findBy|findAndCount|save|insert|update|delete|softDelete|remove|count|countBy|query|getOne|getMany|getRawOne|getRawMany|execute)\s*\(|\bawait\s+(?:manager|queryRunner|entityManager|dataSource|connection|pool|client)\.\s*(find|findOne|findOneBy|save|insert|update|delete|query)\s*\(/g;

  // 6. orm-query-in-loop (for / while / .map(async))
  const reportedLoopLines = new Set();
  const loopRe = /\b(for|while)\s*\(/g;
  let m;
  while ((m = loopRe.exec(clean)) !== null) {
    const parenOpen = clean.indexOf('(', m.index);
    const parenClose = findMatchingDelim(clean, parenOpen, '(', ')');
    if (parenClose === -1) continue;
    let bodyStart = parenClose + 1;
    while (bodyStart < clean.length && /\s/.test(clean[bodyStart])) bodyStart++;
    if (clean[bodyStart] !== '{') continue;
    const bodyEnd = findMatchingDelim(clean, bodyStart, '{', '}');
    if (bodyEnd === -1) continue;
    const loopLine = lineNumberAt(clean, m.index);
    if (isSuppressed(rawLines, loopLine, 'orm-query-in-loop')) continue;
    const body = clean.slice(bodyStart, bodyEnd + 1);
    dbCallRe.lastIndex = 0;
    let dbMatch;
    while ((dbMatch = dbCallRe.exec(body)) !== null) {
      if (/\bawait\b/.test(body.slice(Math.max(0, dbMatch.index - 24), dbMatch.index + dbMatch[0].length))) {
        const hitLine = lineNumberAt(clean, bodyStart + dbMatch.index);
        if (reportedLoopLines.has(hitLine)) continue;
        reportedLoopLines.add(hitLine);
        addFinding('orm-query-in-loop', relPath, hitLine, `DB call inside ${m[1]} loop: ${dbMatch[0].trim().slice(0, 80)}`);
      }
    }
  }

  const mapAsyncRe = /\.\s*(?:map|forEach)\s*\(\s*async\b/g;
  while ((m = mapAsyncRe.exec(clean)) !== null) {
    const parenOpen = clean.indexOf('(', m.index);
    const parenClose = findMatchingDelim(clean, parenOpen, '(', ')');
    if (parenClose === -1) continue;
    const mapLine = lineNumberAt(clean, m.index);
    if (isSuppressed(rawLines, mapLine, 'orm-query-in-loop')) continue;
    const body = clean.slice(parenOpen, parenClose + 1);
    dbCallRe.lastIndex = 0;
    let dbMatch;
    while ((dbMatch = dbCallRe.exec(body)) !== null) {
      const hitLine = lineNumberAt(clean, parenOpen + dbMatch.index);
      if (reportedLoopLines.has(hitLine)) continue;
      reportedLoopLines.add(hitLine);
      addFinding('orm-query-in-loop', relPath, hitLine, `Async DB call inside .map/.forEach: ${dbMatch[0].trim().slice(0, 80)}`);
    }
  }

  // 7. orm-cartesian-multi-join
  const qbRe = /createQueryBuilder\s*\(/g;
  const nextQbRe = /createQueryBuilder\s*\(/;
  const qbTerminalRe = /\.(?:getOne(?:OrFail)?|getMany(?:AndCount)?|getRawOne|getRawMany|getRawAndEntities|getCount|getExists|stream|execute)\s*\(/;
  while ((m = qbRe.exec(clean)) !== null) {
    const searchStart = m.index + m[0].length;
    let end = Math.min(clean.length, m.index + 1500);
    const stmtEnd = clean.indexOf(';', searchStart);
    if (stmtEnd !== -1 && stmtEnd < end) end = stmtEnd;
    const nextQb = nextQbRe.exec(clean.slice(searchStart, end));
    if (nextQb) end = searchStart + nextQb.index;
    const termCall = qbTerminalRe.exec(clean.slice(searchStart, end));
    if (termCall) end = searchStart + termCall.index;
    const stmt = clean.slice(m.index, end);
    const joins = stmt.match(/\.leftJoinAndSelect\s*\(/g) || [];
    if (joins.length >= 2) {
      addFinding(
        'orm-cartesian-multi-join',
        relPath,
        lineNumberAt(clean, m.index),
        `QueryBuilder chains ${joins.length} leftJoinAndSelect calls; fetch parent IDs first and load child collections in separate In(parentIds) queries (or switch to repo.find({ relations, relationLoadStrategy: 'query' }))`,
      );
    }
  }

  const relArrayRe = /\brelations\s*:\s*\[([^\]]+)\]/g;
  while ((m = relArrayRe.exec(clean)) !== null) {
    const items = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const surrounding = clean.slice(Math.max(0, m.index - 200), Math.min(clean.length, m.index + m[0].length + 200));
    if (items.length >= 3 && !/relationLoadStrategy\s*:\s*['"]query['"]/.test(surrounding)) {
      addFinding(
        'orm-cartesian-multi-join',
        relPath,
        lineNumberAt(clean, m.index),
        `relations array loads ${items.length} relations via default join strategy`,
      );
    }
  }

  // 8. orm-select-star-or-offset
  const selectStarRe = /['"`]\s*SELECT\s+\*\s+FROM\b/gi;
  while ((m = selectStarRe.exec(clean)) !== null) {
    addFinding('orm-select-star-or-offset', relPath, lineNumberAt(clean, m.index), 'Raw SELECT * FROM query');
  }
  const skipRe = /\.skip\s*\(\s*([^)\s][^)]*)\)/g;
  while ((m = skipRe.exec(clean)) !== null) {
    const arg = m[1].trim();
    if (arg !== '0') {
      addFinding('orm-select-star-or-offset', relPath, lineNumberAt(clean, m.index), `OFFSET pagination via .skip(${arg.slice(0, 40)})`);
    }
  }

  // 9. pool-io-in-transaction
  const extIoRe = /((?:(?<!\.\s*)(?<![.\w$])(?:(?:globalThis|window)\??\.)?fetch\s*\()|\b(?:axios\.(?:get|post|put|patch|delete|request)\s*\(|stripe\.[a-zA-Z0-9_.]+\(|twilio[a-zA-Z0-9_.]*\(|https?\.request\s*\(|\w+Client\.send\s*\(\s*new\s+\w+Command\b))/;
  const txRe = /\.transaction\s*\(\s*(?:['"][^'"]+['"]\s*,\s*)?async\b/g;
  while ((m = txRe.exec(clean)) !== null) {
    const parenOpen = clean.indexOf('(', m.index);
    const parenClose = findMatchingDelim(clean, parenOpen, '(', ')');
    if (parenClose === -1) continue;
    const body = clean.slice(parenOpen, parenClose + 1);
    const ioHit = extIoRe.exec(body);
    if (ioHit && !isSuppressed(rawLines, lineNumberAt(clean, m.index), 'pool-io-in-transaction')) {
      addFinding(
        'pool-io-in-transaction',
        relPath,
        lineNumberAt(clean, parenOpen + ioHit.index),
        `External I/O (${ioHit[1].slice(0, 40)}) inside .transaction()`,
      );
    }
  }

  const startTxRe = /\.startTransaction\s*\(/g;
  while ((m = startTxRe.exec(clean)) !== null) {
    const commitIdx = clean.indexOf('commitTransaction', m.index);
    if (commitIdx === -1 || commitIdx - m.index > 6000) continue;
    const body = clean.slice(m.index, commitIdx);
    const ioHit = extIoRe.exec(body);
    if (ioHit) {
      addFinding(
        'pool-io-in-transaction',
        relPath,
        lineNumberAt(clean, m.index + ioHit.index),
        `External I/O (${ioHit[1].slice(0, 40)}) between startTransaction() and commitTransaction()`,
      );
    }
  }

  // 10. pool-session-state-in-tx-pool
  const queryCallRe = /\.query\s*\(\s*(['"`])([\s\S]*?)\1/g;
  while ((m = queryCallRe.exec(clean)) !== null) {
    const sql = m[2];
    const line = lineNumberAt(clean, m.index);
    if (/(?:^|;)\s*SET\s+(?!LOCAL\b)(?!TRANSACTION\b)(?:SESSION\s+)?(?:TIME\s+ZONE\b|[a-z_][a-z0-9_.]*(?:\s*=\s*|\s+TO\s+))/i.test(sql)) {
      addFinding('pool-session-state-in-tx-pool', relPath, line, 'Session-level SET (use SET LOCAL) pins RDS Proxy/PgBouncer');
    } else if (/\bCREATE\s+(?:TEMP|TEMPORARY)\s+TABLE\b/i.test(sql)) {
      addFinding('pool-session-state-in-tx-pool', relPath, line, 'CREATE TEMP TABLE pins transaction-pooled connection');
    } else if (/\bpg_advisory_lock\s*\(/i.test(sql)) {
      addFinding('pool-session-state-in-tx-pool', relPath, line, 'pg_advisory_lock pins session (use pg_advisory_xact_lock)');
    } else if (/\b(?:PREPARE\s+\w+\s+AS|LISTEN\s+\w+)/i.test(sql)) {
      addFinding('pool-session-state-in-tx-pool', relPath, line, 'PREPARE/LISTEN pins transaction-pooled connection');
    }
  }

  // 11. node-sync-eventloop-blocker (skip CLI/scripts/config/main)
  if (!CLI_OR_BOOTSTRAP_PATH_RE.test(relPath)) {
    const syncRe = /\b(readFileSync|writeFileSync|appendFileSync|execSync|execFileSync|spawnSync|pbkdf2Sync|scryptSync|hashSync|compareSync|deflateSync|inflateSync|gzipSync|gunzipSync|brotliCompressSync|brotliDecompressSync)\s*\(/g;
    while ((m = syncRe.exec(clean)) !== null) {
      addFinding('node-sync-eventloop-blocker', relPath, lineNumberAt(clean, m.index), `Blocking sync call: ${m[1]}()`);
    }
  }

  // 12. node-missing-keepalive-timeout
  if (/(?:^|\/)(main|bootstrap)\.[jt]s$/i.test(relPath) && /NestFactory\.create/.test(clean) && /\.listen\s*\(/.test(clean)) {
    if (!/\bkeepAliveTimeout\b/.test(clean) || !/\bheadersTimeout\b/.test(clean)) {
      const listenIdx = clean.indexOf('.listen(');
      addFinding(
        'node-missing-keepalive-timeout',
        relPath,
        lineNumberAt(clean, listenIdx >= 0 ? listenIdx : 0),
        'NestJS app.listen() missing keepAliveTimeout / headersTimeout configuration',
      );
    }
  }

  // 13. nest-scope-request-bubbling
  const scopeReqRe = /\bScope\.REQUEST\b/g;
  while ((m = scopeReqRe.exec(clean)) !== null) {
    addFinding('nest-scope-request-bubbling', relPath, lineNumberAt(clean, m.index), 'Scope.REQUEST provider');
  }

  // 14. auth-cognito-hotpath-api
  if (AUTH_PATH_RE.test(relPath) || /CanActivate|NestMiddleware|NestInterceptor|APIGateway/.test(clean)) {
    const cogRe = /\bnew\s+(GetUserCommand|ListUsersCommand)\s*\(/g;
    while ((m = cogRe.exec(clean)) !== null) {
      addFinding('auth-cognito-hotpath-api', relPath, lineNumberAt(clean, m.index), `Cognito ${m[1]} on auth/login path`);
    }
  }

  // 15. auth-jwks-missing-timeout
  const jwksRe = /\b(?:jwksRsa|new\s+JwksClient)\s*\(\s*\{/g;
  while ((m = jwksRe.exec(clean)) !== null) {
    const braceOpen = clean.indexOf('{', m.index);
    const braceClose = findMatchingDelim(clean, braceOpen, '{', '}');
    if (braceClose === -1) continue;
    const opts = clean.slice(braceOpen, braceClose + 1);
    if (!/\btimeout\s*:/.test(opts)) {
      addFinding('auth-jwks-missing-timeout', relPath, lineNumberAt(clean, m.index), 'JWKS client missing explicit timeout option');
    }
  }

  // 16. lambda-sdk-client-in-handler
  const handlerRe = /export\s+(?:(async\s+function\s+handler)\b|(?:const|let)\s+handler(?:\s*:\s*(?:[^=;]|=>)+?)?\s*=\s*async(\s+function\b)?)/g;
  while ((m = handlerRe.exec(clean)) !== null) {
    const isFnKw = Boolean(m[1] || m[2]);
    let pos = m.index + m[0].length;
    while (pos < clean.length && /\s/.test(clean[pos])) pos++;
    if (clean[pos] === '<') {
      const angleClose = findMatchingAngle(clean, pos);
      if (angleClose === -1) continue;
      pos = angleClose + 1;
      while (pos < clean.length && /\s/.test(clean[pos])) pos++;
    }
    if (clean[pos] === '(') {
      const paramClose = findMatchingDelim(clean, pos, '(', ')');
      if (paramClose === -1) continue;
      pos = paramClose + 1;
    } else if (!isFnKw && /[A-Za-z0-9_$]/.test(clean[pos] ?? '')) {
      while (pos < clean.length && /[A-Za-z0-9_$]/.test(clean[pos])) pos++;
    } else {
      continue;
    }
    const braceOpen = findFunctionBodyOpen(clean, pos, isFnKw);
    if (braceOpen === -1) continue;
    const braceClose = findMatchingDelim(clean, braceOpen, '{', '}');
    if (braceClose === -1) continue;
    const body = clean.slice(braceOpen, braceClose + 1);
    const sdkRe = /\bnew\s+(CognitoIdentityProviderClient|KMSClient|S3Client|SQSClient|SSMClient|SecretsManagerClient|STSClient|DynamoDBClient|Pool)\s*\(/g;
    let sm;
    while ((sm = sdkRe.exec(body)) !== null) {
      addFinding(
        'lambda-sdk-client-in-handler',
        relPath,
        lineNumberAt(clean, braceOpen + sm.index),
        `new ${sm[1]}() instantiated inside Lambda handler`,
      );
    }
  }

  // 17. cache-unsafe-or-unbounded
  const redisSetRe = /\b(?:redis|redisClient|cacheRedis)\s*(?:\?\.)?\.\s*set\s*\(/gi;
  while ((m = redisSetRe.exec(clean)) !== null) {
    const parenOpen = clean.indexOf('(', m.index);
    const parenClose = findMatchingDelim(clean, parenOpen, '(', ')');
    if (parenClose === -1) continue;
    const argsText = clean.slice(parenOpen + 1, parenClose);
    const args = splitTopLevelArgs(argsText);
    let missingTtl = false;
    if (args.length <= 2) {
      missingTtl = true;
    } else if (args[2].startsWith('{')) {
      missingTtl = !/\b(EX|PX|EXAT|PXAT|ttl|KEEPTTL)\b/i.test(args[2]);
    } else {
      const extraArgs = args.slice(2);
      const hasTtl = extraArgs.some((arg) => {
        if (arg.startsWith('{')) return /\b(EX|PX|EXAT|PXAT|ttl|KEEPTTL)\b/i.test(arg);
        if (/^['"`](?:EX|PX|EXAT|PXAT|KEEPTTL)['"`]$/i.test(arg)) return true;
        if (/^['"`](?:NX|XX|GET)['"`]$/i.test(arg)) return false;
        return true;
      });
      missingTtl = !hasTtl;
    }
    if (missingTtl) {
      addFinding('cache-unsafe-or-unbounded', relPath, lineNumberAt(clean, m.index), 'Redis .set() called without explicit TTL (EX/PX or ttl arg)');
    }
  }

  const kmsCacheRe = /\b(?:cache|lru|redis|redisClient)\w*\s*(?:\?\.)?\.\s*set\s*\([^;\n]*(?:kms\w*\.decrypt|envelope\w*\.decrypt)/gi;
  while ((m = kmsCacheRe.exec(clean)) !== null) {
    addFinding('cache-unsafe-or-unbounded', relPath, lineNumberAt(clean, m.index), 'KMS/envelope decrypted value written to cache');
  }

  const inProcessRevocationCacheRe = /\b(?:cache(?!Redis\b)|lru)\w*\s*(?:\?\.)?\.\s*set\s*\([^;\n]*(?:isRevoked|jtiBlocklist|isJtiBlocklisted)/gi;
  while ((m = inProcessRevocationCacheRe.exec(clean)) !== null) {
    addFinding('cache-unsafe-or-unbounded', relPath, lineNumberAt(clean, m.index), 'Sensitive revocation state written to in-process cache');
  }
}

// --- Rule scanners for OpenTofu / Terraform (.tf) ---

function scanTerraformRules(clean, rawLines, relPath, addFinding) {
  const resRe = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{/g;
  let m;
  while ((m = resRe.exec(clean)) !== null) {
    const type = m[1];
    const name = m[2];
    const braceOpen = clean.indexOf('{', m.index);
    const braceClose = findMatchingHclBrace(clean, braceOpen);
    if (braceClose === -1) continue;
    const block = clean.slice(braceOpen, braceClose + 1);
    const line = lineNumberAt(clean, m.index);

    // 18. iac-sqs-visibility-ratio (skip Dead Letter Queues which have no active Lambda consumer)
    if (type === 'aws_sqs_queue') {
      const isDlq = /(?:^|[_-])dlq(?:$|[_-])|dead[_-]?letter/i.test(name) || /name\s*=\s*"[^"]*(?:dlq|dead[_-]?letter)[^"]*"/i.test(block);
      const visM = /visibility_timeout_seconds\s*=\s*(\d+)/.exec(block);
      if (!isDlq && visM && Number(visM[1]) < 180) {
        addFinding(
          'iac-sqs-visibility-ratio',
          relPath,
          lineNumberAt(clean, braceOpen + visM.index),
          `aws_sqs_queue.${name} visibility_timeout_seconds = ${visM[1]} (< 180s; verify >= 6x Lambda timeout)`,
        );
      }
    }
    if (type === 'aws_lambda_event_source_mapping' && /sqs/i.test(block)) {
      if (!/\bmaximum_concurrency\b/.test(block)) {
        addFinding(
          'iac-sqs-visibility-ratio',
          relPath,
          line,
          `aws_lambda_event_source_mapping.${name} missing scaling_config.maximum_concurrency`,
        );
      }
    }

    // 19. iac-apigw-perf-config
    if (type === 'aws_api_gateway_authorizer') {
      const ttlM = /authorizer_result_ttl_in_seconds\s*=\s*0\b/.exec(block);
      if (ttlM) {
        addFinding(
          'iac-apigw-perf-config',
          relPath,
          lineNumberAt(clean, braceOpen + ttlM.index),
          `aws_api_gateway_authorizer.${name} has authorizer_result_ttl_in_seconds = 0`,
        );
      }
    }
    if (type === 'aws_api_gateway_rest_api') {
      if (!/\bminimum_compression_size\b/.test(block)) {
        addFinding(
          'iac-apigw-perf-config',
          relPath,
          line,
          `aws_api_gateway_rest_api.${name} missing minimum_compression_size`,
        );
      }
    }

    // 20. iac-rds-redis-perf-config
    if (type === 'aws_db_instance') {
      const pgM = /parameter_group_name\s*=\s*"default\.postgres\d+"/.exec(block);
      if (pgM) {
        addFinding(
          'iac-rds-redis-perf-config',
          relPath,
          lineNumberAt(clean, braceOpen + pgM.index),
          `aws_db_instance.${name} uses unmodified ${pgM[0]}`,
        );
      }
    }
    if (type === 'aws_elasticache_parameter_group') {
      const evM = /name\s*=\s*"maxmemory-policy"[\s\S]{0,80}value\s*=\s*"noeviction"/.exec(block);
      if (evM) {
        addFinding(
          'iac-rds-redis-perf-config',
          relPath,
          lineNumberAt(clean, braceOpen + evM.index),
          `aws_elasticache_parameter_group.${name} sets maxmemory-policy = "noeviction"`,
        );
      }
    }
    if (type === 'aws_lb' && /load_balancer_type\s*=\s*"network"/.test(block)) {
      const czM = /enable_cross_zone_load_balancing\s*=\s*false\b/.exec(block);
      if (czM) {
        addFinding(
          'iac-rds-redis-perf-config',
          relPath,
          lineNumberAt(clean, braceOpen + czM.index),
          `aws_lb.${name} (NLB) disables cross-zone load balancing`,
        );
      }
    }
  }
}

// --- File walking and scanning ---

function collectFiles(rootPath) {
  const results = [];
  const stat = fs.statSync(rootPath);
  if (stat.isFile()) return [rootPath];

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const full = path.join(dir, entry.name);
        if (TEST_FILE_RE.test(entry.name)) continue;
        if (/\.(ts|js|mjs|cjs|tf)$/i.test(entry.name)) {
          results.push(full);
        }
      }
    }
  }
  walk(rootPath);
  return results;
}

export function scanPath(rootPath, options = {}) {
  const absRoot = path.resolve(rootPath);
  const files = collectFiles(absRoot);
  const activeRules = options.rules ? new Set(options.rules) : null;
  const findings = [];

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const rawLines = raw.split('\n');
    const relPath = fs.statSync(absRoot).isFile()
      ? path.basename(file)
      : path.relative(absRoot, file).replace(/\\/g, '/');

    const addFinding = (ruleId, fileRel, line, message) => {
      if (activeRules && !activeRules.has(ruleId)) return;
      if (isSuppressed(rawLines, line, ruleId)) return;
      const meta = RULES[ruleId];
      findings.push({
        rule: ruleId,
        category: meta.category,
        severity: meta.severity,
        file: fileRel,
        line,
        message,
        fix: meta.fix,
        fingerprint: `${ruleId}|${fileRel}|${message}`,
      });
    };

    if (file.endsWith('.tf')) {
      const clean = stripHclCommentsKeepLines(raw);
      scanTerraformRules(clean, rawLines, relPath, addFinding);
    } else {
      const clean = stripJsCommentsKeepLines(raw);
      scanEntityRules(clean, rawLines, relPath, addFinding);
      scanQueryAndRuntimeRules(clean, rawLines, relPath, addFinding);
    }
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
  return { root: absRoot, filesScanned: files.length, findings };
}

function parseArgs(argv) {
  const opts = {
    root: '.',
    json: false,
    failOn: 'error',
    baseline: null,
    writeBaseline: null,
    allowlist: null,
    rules: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--root' && argv[i + 1]) opts.root = argv[++i];
    else if (a === '--fail-on' && argv[i + 1]) opts.failOn = argv[++i];
    else if (a === '--baseline' && argv[i + 1]) opts.baseline = argv[++i];
    else if (a === '--write-baseline' && argv[i + 1]) opts.writeBaseline = argv[++i];
    else if (a === '--allowlist' && argv[i + 1]) opts.allowlist = argv[++i];
    else if (a === '--rules' && argv[i + 1]) opts.rules = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else {
      throw new Error(`Unknown or incomplete argument: ${a}`);
    }
  }
  if (!['error', 'warn', 'none'].includes(opts.failOn)) {
    throw new Error(`Invalid --fail-on value "${opts.failOn}". Expected error, warn, or none.`);
  }
  if (opts.rules) {
    if (opts.rules.length === 0) {
      throw new Error('--rules must specify at least one rule ID.');
    }
    for (const r of opts.rules) {
      if (!RULES[r]) throw new Error(`Unknown rule "${r}".`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node perf-scan.mjs --root <dir-or-file> [options]

Options:
  --root <path>            Directory or file to scan (default: .)
  --json                   Output structured JSON
  --fail-on <level>        Exit 1 on: error (default) | warn | none
  --baseline <file>        Suppress findings present in baseline JSON (shrink-only ratchet)
  --write-baseline <file>  Write current findings as baseline JSON and exit 0
  --allowlist <file>       JSON file with array of allowed fingerprints
  --rules <r1,r2>          Comma-separated subset of rule IDs
  --help, -h               Show help

Rules (${Object.keys(RULES).length}):
${Object.entries(RULES).map(([k, v]) => `  - ${k} [${v.severity}] (${v.category}): ${v.summary}`).join('\n')}
`);
}

function extractFingerprintsField(parsed, filePath, label) {
  if (Array.isArray(parsed)) return parsed;
  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    Object.prototype.hasOwnProperty.call(parsed, 'fingerprints')
  ) {
    return parsed.fingerprints;
  }
  throw new Error(`Invalid ${label.toLowerCase()} format in ${filePath}: expected an array or an object with a "fingerprints" field`);
}

function loadFingerprintSet(filePath, label) {
  if (!filePath) return new Set();
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} file not found: ${filePath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const raw = extractFingerprintsField(parsed, filePath, label);
  if (Array.isArray(raw)) {
    for (const fp of raw) {
      if (typeof fp !== 'string') {
        throw new Error(`Invalid ${label.toLowerCase()} fingerprint entry in ${filePath}`);
      }
    }
    return new Set(raw);
  }
  if (raw && typeof raw === 'object') return new Set(Object.keys(raw));
  throw new Error(`Invalid ${label.toLowerCase()} format in ${filePath}`);
}

function loadBaselineCounts(filePath) {
  const counts = new Map();
  if (!filePath) return counts;
  if (!fs.existsSync(filePath)) {
    throw new Error(`Baseline file not found: ${filePath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const raw = extractFingerprintsField(parsed, filePath, 'Baseline');
  if (Array.isArray(raw)) {
    // Backward compatibility: plain string arrays default each entry to count 1
    for (const fp of raw) {
      if (typeof fp !== 'string') {
        throw new Error(`Invalid baseline fingerprint entry in ${filePath}`);
      }
      counts.set(fp, (counts.get(fp) ?? 0) + 1);
    }
    return counts;
  }
  if (raw && typeof raw === 'object') {
    for (const [fp, count] of Object.entries(raw)) {
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
        throw new Error(`Invalid baseline count for "${fp}" in ${filePath}: ${count}`);
      }
      if (count > 0) counts.set(fp, count);
    }
    return counts;
  }
  throw new Error(`Invalid baseline format in ${filePath}`);
}

export function runCli(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    printHelp();
    return 0;
  }
  if (!fs.existsSync(opts.root)) {
    console.error(`Error: Path does not exist: ${opts.root}`);
    return 2;
  }

  let result;
  let baselineCounts;
  let allowlistSet;
  try {
    result = scanPath(opts.root, { rules: opts.rules });
    baselineCounts = loadBaselineCounts(opts.baseline);
    allowlistSet = loadFingerprintSet(opts.allowlist, 'Allowlist');
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }

  if (opts.writeBaseline) {
    const fpCounts = new Map();
    for (const f of result.findings) {
      fpCounts.set(f.fingerprint, (fpCounts.get(f.fingerprint) ?? 0) + 1);
    }
    const fingerprints = Object.fromEntries(
      [...fpCounts.entries()].sort(([a], [b]) => a.localeCompare(b)),
    );
    const totalCount = [...fpCounts.values()].reduce((sum, c) => sum + c, 0);
    const payload = {
      version: 2,
      generatedAt: new Date().toISOString(),
      count: totalCount,
      fingerprints,
    };
    try {
      fs.mkdirSync(path.dirname(path.resolve(opts.writeBaseline)), { recursive: true });
      fs.writeFileSync(opts.writeBaseline, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    } catch (err) {
      console.error(`Error: Failed to write baseline to ${opts.writeBaseline}: ${err.message}`);
      return 2;
    }
    if (opts.json) {
      console.log(JSON.stringify({ written: opts.writeBaseline, count: payload.count, unique: fpCounts.size }, null, 2));
    } else {
      console.log(`Wrote baseline (${payload.count} finding(s) across ${fpCounts.size} unique fingerprint(s)) to ${opts.writeBaseline}`);
    }
    return 0;
  }

  const remainingBaseline = new Map(baselineCounts);
  const activeFindings = [];
  let suppressedByBaseline = 0;
  for (const f of result.findings) {
    if (allowlistSet.has(f.fingerprint)) continue;
    const avail = remainingBaseline.get(f.fingerprint) ?? 0;
    if (avail > 0) {
      remainingBaseline.set(f.fingerprint, avail - 1);
      suppressedByBaseline++;
    } else {
      activeFindings.push(f);
    }
  }
  let staleBaselineCount = 0;
  for (const rem of remainingBaseline.values()) {
    staleBaselineCount += rem;
  }

  const counts = {
    total: activeFindings.length,
    error: activeFindings.filter((f) => f.severity === 'error').length,
    warn: activeFindings.filter((f) => f.severity === 'warn').length,
    suppressedByBaseline,
    staleBaselineCount,
  };

  if (opts.json) {
    console.log(JSON.stringify({
      root: result.root,
      filesScanned: result.filesScanned,
      counts,
      findings: activeFindings,
    }, null, 2));
  } else {
    console.log(
      `[perf-scan] Scanned ${result.filesScanned} file(s): ${counts.error} error(s), ${counts.warn} warn(s)` +
      (suppressedByBaseline > 0 ? ` (${suppressedByBaseline} baselined)` : '') +
      (staleBaselineCount > 0 ? ` (${staleBaselineCount} stale baseline entries can be shrunk)` : ''),
    );
    for (const f of activeFindings) {
      console.log(`  [${f.severity.toUpperCase()}] ${f.rule} ${f.file}:${f.line} - ${f.message}`);
    }
  }

  if (opts.failOn === 'error' && counts.error > 0) return 1;
  if (opts.failOn === 'warn' && (counts.error > 0 || counts.warn > 0)) return 1;
  return 0;
}

const isEntrypoint = (() => {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  process.exitCode = runCli(process.argv.slice(2));
}
