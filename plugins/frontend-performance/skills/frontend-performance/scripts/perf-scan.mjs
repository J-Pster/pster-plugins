#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEVERITY_RANK = Object.freeze({ P0: 0, P1: 1, P2: 2, P3: 3 });
const FAIL_ON_RANK = Object.freeze({ p0: 0, p1: 1, p2: 2, p3: 3, any: 3, never: -1 });

export const RULES = Object.freeze({
  'angular-effect-router-navigate': {
    id: 'angular-effect-router-navigate',
    severity: 'P0',
    scope: 'ts',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'router.navigate()/navigateByUrl() inside effect() without URL guard or untracked().'
  },
  'lazy-boundary-violation': {
    id: 'lazy-boundary-violation',
    severity: 'P0',
    scope: 'script',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Static value import/export of heavy SDK outside configured lazy owner boundary.'
  },
  'angular-missing-onpush': {
    id: 'angular-missing-onpush',
    severity: 'P1',
    scope: 'ts',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: '@Component decorator missing ChangeDetectionStrategy.OnPush.'
  },
  'angular-impure-template-getter': {
    id: 'angular-impure-template-getter',
    severity: 'P1',
    scope: 'ts',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Template-bound getter performing allocations or async/HTTP/service calls.'
  },
  'angular-raw-repeating-timer': {
    id: 'angular-raw-repeating-timer',
    severity: 'P1',
    scope: 'script',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Raw setInterval(), RxJS interval(), or 2-arg timer(delay, period) outside poller owners.'
  },
  'angular-zone-polling-or-raf': {
    id: 'angular-zone-polling-or-raf',
    severity: 'P1',
    scope: 'ts',
    angularOnly: true,
    zonelessAutoSkip: true,
    description: 'rAF, DOM Observer, or setInterval in Zone Angular outside runOutsideAngular().'
  },
  'angular-high-freq-hostlistener': {
    id: 'angular-high-freq-hostlistener',
    severity: 'P1',
    scope: 'ts+html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: '@HostListener or template binding on high-frequency scroll/resize/pointer/wheel event.'
  },
  'rxjs-uncleaned-subscribe': {
    id: 'rxjs-uncleaned-subscribe',
    severity: 'P1',
    scope: 'ts',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: '.subscribe() in component/directive without takeUntilDestroyed/takeUntil/first/unsubscribe.'
  },
  'rxjs-share-replay-no-refcount': {
    id: 'rxjs-share-replay-no-refcount',
    severity: 'P1',
    scope: 'ts',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'shareReplay() using numeric shorthand or omitting refCount: true.'
  },
  'dom-listener-or-observer-leak': {
    id: 'dom-listener-or-observer-leak',
    severity: 'P1',
    scope: 'script',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'addEventListener or DOM Observer without AbortSignal, once: true, removeEventListener, or disconnect().'
  },
  'dom-layout-thrashing-loop': {
    id: 'dom-layout-thrashing-loop',
    severity: 'P1',
    scope: 'script',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Loop combining synchronous layout read and DOM style/class mutation (forced reflow).'
  },
  'img-missing-dimensions': {
    id: 'img-missing-dimensions',
    severity: 'P1',
    scope: 'markup',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: '<img> missing explicit width and height (or NgOptimizedImage fill).'
  },
  'angular-template-method-call': {
    id: 'angular-template-method-call',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Parameterized method invocation inside template interpolation or property binding.'
  },
  'angular-for-track-index': {
    id: 'angular-for-track-index',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: '@for loop tracking by $index or idx instead of stable item identity.'
  },
  'angular-legacy-ngfor-no-trackby': {
    id: 'angular-legacy-ngfor-no-trackby',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Legacy *ngFor directive missing trackBy function.'
  },
  'angular-effect-signal-write': {
    id: 'angular-effect-signal-write',
    severity: 'P2',
    scope: 'ts',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Signal .set() or .update() inside effect(); prefer computed() or linkedSignal().'
  },
  'angular-ngcomponentoutlet-inline-inputs': {
    id: 'angular-ngcomponentoutlet-inline-inputs',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Inline object literal bound to [ngComponentOutletInputs], causing recreation every check.'
  },
  'angular-defer-missing-placeholder': {
    id: 'angular-defer-missing-placeholder',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'In-flow @defer block missing sibling @placeholder block (CLS hazard).'
  },
  'angular-defer-immediate-storm': {
    id: 'angular-defer-immediate-storm',
    severity: 'P2',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Too many @defer (on immediate) blocks in one template (parallel chunk storm risk).'
  },
  'css-transition-all': {
    id: 'css-transition-all',
    severity: 'P2',
    scope: 'style+html',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'transition: all or transition-property: all animates unintended layout/paint properties.'
  },
  'css-layout-animating-property': {
    id: 'css-layout-animating-property',
    severity: 'P2',
    scope: 'style',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Transition or @keyframes animating layout-triggering CSS property.'
  },
  'css-oversized-component-style': {
    id: 'css-oversized-component-style',
    severity: 'P2',
    scope: 'component-style',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Component stylesheet exceeds byte budget (style recalculation and chunk bloat).'
  },
  'img-missing-lazy-or-ngsrc': {
    id: 'img-missing-lazy-or-ngsrc',
    severity: 'P2',
    scope: 'markup',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: '<img> missing ngSrc, loading="lazy", and hero priority/fetchpriority="high".'
  },
  'cjs-or-heavy-barrel-import': {
    id: 'cjs-or-heavy-barrel-import',
    severity: 'P2',
    scope: 'script',
    angularOnly: false,
    zonelessAutoSkip: false,
    description: 'Static import of non-tree-shakeable CommonJS package or banned heavy barrel.'
  },
  'large-list-unvirtualized': {
    id: 'large-list-unvirtualized',
    severity: 'P3',
    scope: 'html',
    angularOnly: true,
    zonelessAutoSkip: false,
    description: 'Table or dense list loop without cdk-virtual-scroll-viewport or content-visibility: auto.'
  }
});

export const BUILTIN_LAZY_BOUNDARIES = Object.freeze([
  { lib: '@sentry/*', ownerFiles: [], severity: 'P0', matchSubpaths: true },
  { lib: 'posthog-js', ownerFiles: [], severity: 'P0', matchSubpaths: true },
  { lib: 'pdfjs-dist', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'jspdf', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'html2canvas', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'cytoscape', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'driver.js', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'mediabunny', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'monaco-editor', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'xlsx', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'leaflet', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'mapbox-gl', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'echarts', ownerFiles: [], severity: 'P1', matchSubpaths: true },
  { lib: 'chart.js', ownerFiles: [], severity: 'P1', matchSubpaths: true }
]);

const DEFAULT_CONFIG = Object.freeze({
  excludeDirs: ['node_modules', 'dist', '.angular', '.next', 'coverage', '.git', 'build', 'out', '.cache'],
  excludePatterns: [
    '**/*.spec.ts',
    '**/*.test.ts',
    '**/*.spec.tsx',
    '**/*.test.tsx',
    '**/*.spec.js',
    '**/*.test.js',
    '**/*.stories.ts',
    '**/*.stories.tsx',
    '**/e2e/**',
    '**/playwright/**'
  ],
  rawTimerAllowedPaths: ['**/realtime/**', '**/*poller*'],
  lazyBoundaries: [],
  rules: {
    'css-oversized-component-style': { warnBytes: 24576, errorBytes: 51200 },
    'angular-defer-immediate-storm': { maxImmediateDeferPerTemplate: 2 },
    'rxjs-uncleaned-subscribe': { exemptHttpOneShot: false, scanRootServices: false },
    'img-missing-dimensions': { ignoreAspectRatioClass: false },
    'angular-legacy-ngfor-no-trackby': { disallowAllLegacyNgFor: false },
    'cjs-or-heavy-barrel-import': { bannedBarrels: [] }
  },
  severityOverrides: {}
});

const SCANNABLE_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.html', '.css', '.scss', '.less', '.sass'
]);

const SCRIPT_EXTS = new Set(['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']);
const TS_EXTS = new Set(['.ts', '.tsx', '.mts']);
const STYLE_EXTS = new Set(['.css', '.scss', '.less', '.sass']);
const GLOBAL_STYLE_BASENAMES = new Set([
  'styles.scss', 'styles.css', 'tokens.scss', '_tokens.scss', 'variables.scss',
  '_variables.scss', 'theme.scss', '_theme.scss', 'reset.scss', 'reset.css', 'global.scss', 'global.css'
]);

const NON_SIGNAL_SET_RECEIVERS = new Set([
  'headers', 'httpheaders', 'params', 'httpparams', 'searchparams', 'queryparams',
  'formdata', 'cookies', 'metadata', 'storage', 'localstorage', 'sessionstorage',
  'cache', 'map', 'weakmap', 'set', 'weakset', 'style', 'dataset', 'reflect', 'proxy',
  'attr', 'attributes', 'urlparams', 'qs'
]);

const HIGH_FREQ_EVENTS_RE = /^(?:(?:window|document):)?(?:scroll|resize|mousemove|pointermove|touchmove|wheel)$/i;
const CJS_NON_TREESHAKEABLE_LIBS = new Set(['lodash', 'moment', 'crypto-js', 'underscore']);
const LAYOUT_READ_RE = /\b(?:getBoundingClientRect\s*\(|getClientRects\s*\(|offsetHeight|offsetWidth|offsetTop|offsetLeft|offsetParent|clientHeight|clientWidth|clientTop|clientLeft|scrollHeight|scrollWidth|scrollTop|scrollLeft|getComputedStyle\s*\()/;
const LAYOUT_WRITE_CODE_RE = /(?:\.style\.[A-Za-z_$]|\.style\s*\[|\.classList\.(?:add|remove|toggle|replace)\s*\(|\.className\s*\+?=)/;
const LAYOUT_WRITE_ATTR_RE = /\.setAttribute\s*\(\s*['"](?:style|class)['"]/;
const LAYOUT_ANIM_PROP_RE = /(?:^|[{;\s,])(top|left|right|bottom|width|height|min-width|max-width|min-height|max-height|margin(?:-(?:top|right|bottom|left))?|padding(?:-(?:top|right|bottom|left))?|border-width|font-size)\b/gi;
const LARGE_LIST_NAME_CUE_RE = /(?:table|list|ledger|log|audit|history|transactions|entries|rows|items|users|members|documents|messages|feed|grid|directory|catalog|report)/i;
const IMPURE_GETTER_ALLOC_RE = /(?:\.(?:filter|map|sort|reduce|flatMap|slice|concat)\s*\(|Object\.(?:keys|values|entries)\s*\(|\bnew\s+(?:Date|Map|Set|RegExp)\s*\(|\breturn\s*(?:\{|\[)|\.\.\.)/;
const IMPURE_GETTER_ASYNC_RE = /(?:\.(?:get|post|put|patch|delete|subscribe|toPromise)\s*\(|\bfetch\s*\(|\b(?:firstValueFrom|lastValueFrom)\s*\()/;
const URL_GUARD_RE = /\b(?:router\.url|currentUrl|location\.pathname|window\.location|isActive\s*\(|serializeUrl\s*\()/;

// ---------------------------------------------------------------------------
// Path & Glob Helpers
// ---------------------------------------------------------------------------

function toPosix(p) {
  return String(p || '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function globToRegex(pattern) {
  const norm = toPosix(pattern);
  let re = '^';
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  re += '$';
  return new RegExp(re);
}

function matchesAnyPattern(relPath, patterns) {
  const norm = toPosix(relPath);
  for (const pat of patterns) {
    if (!pat) continue;
    const normPat = toPosix(pat);
    if (!normPat.includes('*') && !normPat.includes('?')) {
      if (norm === normPat || norm.endsWith('/' + normPat)) return true;
    } else if (globToRegex(normPat).test(norm)) {
      return true;
    }
  }
  return false;
}

function isSpecOrTestFile(relPath) {
  const norm = toPosix(relPath).toLowerCase();
  return /\.(?:spec|test|stories)\.[a-z]+$/.test(norm);
}

// ---------------------------------------------------------------------------
// Line Indexing & Comment/String Masking
// ---------------------------------------------------------------------------

function buildLineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, column: offset - starts[lineIdx] + 1 };
}

function getLineSnippet(text, starts, line, maxLen = 140) {
  const idx = line - 1;
  if (idx < 0 || idx >= starts.length) return '';
  const start = starts[idx];
  const end = idx + 1 < starts.length ? starts[idx + 1] - 1 : text.length;
  const raw = text.slice(start, end).replace(/\r$/, '').trim();
  return raw.length > maxLen ? raw.slice(0, maxLen - 3) + '...' : raw;
}

function canStartRegex(prevToken) {
  if (!prevToken) return true;
  if (prevToken === '=>') return true;
  if (/^(?:return|throw|case|in|of|typeof|void|delete|await|yield|else|do|new)$/.test(prevToken)) {
    return true;
  }
  const last = prevToken[prevToken.length - 1];
  return '([{:;,=!?&|^+-*%~'.includes(last);
}

/**
 * Single-pass JS/TS comment and string masker preserving exact string length and newlines.
 * Returns:
 * - codeOnly: comments, regex literals, and string interiors masked with spaces (template ${...} preserved)
 * - noComments: only comments masked with spaces (string contents intact)
 * - comments: array of { text, startLine, endLine }
 */
function maskJsCommentsAndStrings(code) {
  const len = code.length;
  const codeOnly = new Array(len);
  const noComments = new Array(len);
  const comments = [];
  let line = 1;
  let i = 0;
  let prevToken = '';
  const templateBraceDepths = [];

  function writeBoth(idx, ch) {
    codeOnly[idx] = ch;
    noComments[idx] = ch;
  }

  function writeSpacePreserveNewline(arr, idx, ch) {
    arr[idx] = ch === '\n' ? '\n' : ' ';
  }

  while (i < len) {
    const ch = code[i];
    const next = i + 1 < len ? code[i + 1] : '';

    // Resume template literal after closing brace of ${...}
    if (ch === '}' && templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === 0) {
      templateBraceDepths.pop();
      writeBoth(i, '}');
      i++;
      // Continue scanning template literal body
      while (i < len) {
        const tc = code[i];
        const tn = i + 1 < len ? code[i + 1] : '';
        if (tc === '\\' && i + 1 < len) {
          writeSpacePreserveNewline(codeOnly, i, tc);
          noComments[i] = tc;
          i++;
          if (code[i] === '\n') line++;
          writeSpacePreserveNewline(codeOnly, i, code[i]);
          noComments[i] = code[i];
          i++;
          continue;
        }
        if (tc === '$' && tn === '{') {
          templateBraceDepths.push(0);
          writeBoth(i, '$');
          writeBoth(i + 1, '{');
          prevToken = '{';
          i += 2;
          break;
        }
        if (tc === '`') {
          writeBoth(i, '`');
          prevToken = '`';
          i++;
          break;
        }
        if (tc === '\n') line++;
        writeSpacePreserveNewline(codeOnly, i, tc);
        noComments[i] = tc;
        i++;
      }
      continue;
    }

    // Single-line comment
    if (ch === '/' && next === '/') {
      const startLine = line;
      const start = i;
      while (i < len && code[i] !== '\n') {
        codeOnly[i] = ' ';
        noComments[i] = ' ';
        i++;
      }
      comments.push({ text: code.slice(start + 2, i), startLine, endLine: line });
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const startLine = line;
      const start = i;
      codeOnly[i] = ' ';
      noComments[i] = ' ';
      codeOnly[i + 1] = ' ';
      noComments[i + 1] = ' ';
      i += 2;
      while (i < len) {
        if (code[i] === '*' && code[i + 1] === '/') {
          codeOnly[i] = ' ';
          noComments[i] = ' ';
          codeOnly[i + 1] = ' ';
          noComments[i + 1] = ' ';
          i += 2;
          break;
        }
        if (code[i] === '\n') line++;
        writeSpacePreserveNewline(codeOnly, i, code[i]);
        writeSpacePreserveNewline(noComments, i, code[i]);
        i++;
      }
      comments.push({ text: code.slice(start + 2, Math.max(start + 2, i - 2)), startLine, endLine: line });
      continue;
    }

    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      writeBoth(i, quote);
      i++;
      while (i < len) {
        const sc = code[i];
        if (sc === '\\' && i + 1 < len) {
          writeSpacePreserveNewline(codeOnly, i, sc);
          noComments[i] = sc;
          i++;
          if (code[i] === '\n') line++;
          writeSpacePreserveNewline(codeOnly, i, code[i]);
          noComments[i] = code[i];
          i++;
          continue;
        }
        if (sc === quote) {
          writeBoth(i, sc);
          i++;
          break;
        }
        if (sc === '\n') {
          line++;
          writeBoth(i, '\n');
          i++;
          break;
        }
        codeOnly[i] = ' ';
        noComments[i] = sc;
        i++;
      }
      prevToken = quote;
      continue;
    }

    // Template literal
    if (ch === '`') {
      writeBoth(i, '`');
      i++;
      while (i < len) {
        const tc = code[i];
        const tn = i + 1 < len ? code[i + 1] : '';
        if (tc === '\\' && i + 1 < len) {
          writeSpacePreserveNewline(codeOnly, i, tc);
          noComments[i] = tc;
          i++;
          if (code[i] === '\n') line++;
          writeSpacePreserveNewline(codeOnly, i, code[i]);
          noComments[i] = code[i];
          i++;
          continue;
        }
        if (tc === '$' && tn === '{') {
          templateBraceDepths.push(0);
          writeBoth(i, '$');
          writeBoth(i + 1, '{');
          prevToken = '{';
          i += 2;
          break;
        }
        if (tc === '`') {
          writeBoth(i, '`');
          prevToken = '`';
          i++;
          break;
        }
        if (tc === '\n') line++;
        writeSpacePreserveNewline(codeOnly, i, tc);
        noComments[i] = tc;
        i++;
      }
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex(prevToken)) {
      writeBoth(i, '/');
      i++;
      let inClass = false;
      while (i < len) {
        const rc = code[i];
        if (rc === '\\' && i + 1 < len) {
          codeOnly[i] = ' ';
          noComments[i] = rc;
          i++;
          if (code[i] === '\n') line++;
          writeSpacePreserveNewline(codeOnly, i, code[i]);
          noComments[i] = code[i];
          i++;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          writeBoth(i, '/');
          i++;
          while (i < len && /[a-z]/i.test(code[i])) {
            writeBoth(i, code[i]);
            i++;
          }
          break;
        } else if (rc === '\n') {
          line++;
          writeBoth(i, '\n');
          i++;
          break;
        }
        codeOnly[i] = ' ';
        noComments[i] = rc;
        i++;
      }
      prevToken = '/';
      continue;
    }

    // Track braces inside template expressions
    if (templateBraceDepths.length > 0) {
      if (ch === '{') templateBraceDepths[templateBraceDepths.length - 1]++;
      else if (ch === '}') templateBraceDepths[templateBraceDepths.length - 1]--;
    }

    // Treat `=>` as a single token so `() => /re/` allows regex while JSX `>` / `</tag>` does not
    if (ch === '=' && next === '>') {
      writeBoth(i, '=');
      writeBoth(i + 1, '>');
      prevToken = '=>';
      i += 2;
      continue;
    }

    if (ch === '\n') line++;
    writeBoth(i, ch);

    if (/[A-Za-z0-9_$]/.test(ch)) {
      let start = i;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(code[i])) {
        writeBoth(i, code[i]);
        i++;
      }
      prevToken = code.slice(start, i);
      continue;
    }
    if (!/\s/.test(ch)) prevToken = ch;
    i++;
  }

  return {
    codeOnly: codeOnly.join(''),
    noComments: noComments.join(''),
    comments
  };
}

function maskHtmlComments(html) {
  const len = html.length;
  const masked = new Array(len);
  const comments = [];
  let line = 1;
  let i = 0;

  while (i < len) {
    if (html.startsWith('<!--', i)) {
      const startLine = line;
      const start = i;
      const endIdx = html.indexOf('-->', i + 4);
      const stop = endIdx === -1 ? len : endIdx + 3;
      for (let j = i; j < stop; j++) {
        if (html[j] === '\n') {
          line++;
          masked[j] = '\n';
        } else {
          masked[j] = ' ';
        }
      }
      const bodyEnd = endIdx === -1 ? len : endIdx;
      comments.push({ text: html.slice(start + 4, bodyEnd), startLine, endLine: line });
      i = stop;
      continue;
    }
    if (html[i] === '\n') line++;
    masked[i] = html[i];
    i++;
  }

  return { masked: masked.join(''), comments };
}

function maskCssComments(css) {
  const len = css.length;
  const masked = new Array(len);
  const comments = [];
  let line = 1;
  let i = 0;

  while (i < len) {
    const ch = css[i];
    const next = i + 1 < len ? css[i + 1] : '';

    if (ch === '\'' || ch === '"') {
      const quote = ch;
      masked[i] = ch;
      i++;
      while (i < len) {
        const sc = css[i];
        masked[i] = sc;
        if (sc === '\n') line++;
        if (sc === '\\' && i + 1 < len) {
          i++;
          masked[i] = css[i];
          if (css[i] === '\n') line++;
          i++;
          continue;
        }
        i++;
        if (sc === quote) break;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      const startLine = line;
      const start = i;
      masked[i] = ' ';
      masked[i + 1] = ' ';
      i += 2;
      while (i < len) {
        if (css[i] === '*' && css[i + 1] === '/') {
          masked[i] = ' ';
          masked[i + 1] = ' ';
          i += 2;
          break;
        }
        if (css[i] === '\n') {
          line++;
          masked[i] = '\n';
        } else {
          masked[i] = ' ';
        }
        i++;
      }
      comments.push({ text: css.slice(start + 2, Math.max(start + 2, i - 2)), startLine, endLine: line });
      continue;
    }

    // SCSS single-line comment (avoid matching http:// or url(//...))
    if (ch === '/' && next === '/' && (i === 0 || css[i - 1] !== ':')) {
      const startLine = line;
      const start = i;
      while (i < len && css[i] !== '\n') {
        masked[i] = ' ';
        i++;
      }
      comments.push({ text: css.slice(start + 2, i), startLine, endLine: line });
      continue;
    }

    if (ch === '\n') line++;
    masked[i] = ch;
    i++;
  }

  return { masked: masked.join(''), comments };
}

function findMatchingDelimiter(str, openIdx, openChar, closeChar) {
  if (openIdx < 0 || openIdx >= str.length || str[openIdx] !== openChar) return -1;
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(argStr) {
  const args = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let cur = '';
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      args.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim().length > 0 || args.length > 0) {
    args.push(cur.trim());
  }
  return args.filter((a) => a.length > 0);
}

// ---------------------------------------------------------------------------
// Inline Suppression (perf-allow:<rule-id> <min 10-char reason>)
// ---------------------------------------------------------------------------

function extractInlineSuppressions(comments) {
  // Returns Map<ruleId, Set<line>> for valid suppressions (reason >= 10 chars)
  const byRule = new Map();
  const commentLines = new Set();
  for (const c of comments) {
    for (let l = c.startLine; l <= c.endLine; l++) commentLines.add(l);
  }

  for (const c of comments) {
    const re = /perf-allow:([a-z0-9-]+)\s+([^\n]+)/gi;
    let m;
    while ((m = re.exec(c.text)) !== null) {
      const ruleId = m[1].toLowerCase();
      const reason = m[2].replace(/(?:\*\/|-->)\s*$/, '').trim();
      if (reason.length < 10) continue;
      if (!byRule.has(ruleId)) byRule.set(ruleId, new Set());
      const lines = byRule.get(ruleId);
      for (let l = c.startLine; l <= c.endLine; l++) lines.add(l);
      // Apply to next non-comment line as well (supports stacked perf-allow comments)
      let nextLine = c.endLine + 1;
      lines.add(nextLine);
      while (commentLines.has(nextLine)) {
        nextLine++;
        lines.add(nextLine);
      }
    }
  }
  return byRule;
}

function isInlineSuppressed(suppressions, ruleId, line) {
  const lines = suppressions.get(ruleId);
  return Boolean(lines && lines.has(line));
}

// ---------------------------------------------------------------------------
// Phase-0 Stack Auto-Detection
// ---------------------------------------------------------------------------

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function detectFrontendStack(root) {
  const absRoot = resolve(root || '.');
  const pkgPath = join(absRoot, 'package.json');
  const angularJsonPath = join(absRoot, 'angular.json');
  const pkg = readJsonSafe(pkgPath);
  const angularJson = readJsonSafe(angularJsonPath);

  const deps = {
    ...(pkg?.dependencies || {}),
    ...(pkg?.devDependencies || {})
  };
  const prodDeps = pkg?.dependencies || {};

  const frameworks = [];
  let angularVersion = null;
  let isZoneless = false;
  let hasCdkScrolling = false;
  let bundler = 'unknown';
  let srcRoot = existsSync(join(absRoot, 'src')) ? 'src' : '.';

  if (deps['@angular/core'] || angularJson) {
    frameworks.push('angular');
    if (deps['@angular/core']) {
      angularVersion = String(deps['@angular/core']).replace(/^[^0-9]*/, '') || null;
    }
  }
  if (deps.react) frameworks.push('react');
  if (deps.vue) frameworks.push('vue');
  if (deps.svelte) frameworks.push('svelte');
  if (frameworks.length === 0 && pkg) frameworks.push('vanilla');

  if (deps['@angular/cdk']) hasCdkScrolling = true;

  // Detect bundler & sourceRoot from angular.json
  const bootstrapCandidates = [];
  if (angularJson?.projects && typeof angularJson.projects === 'object') {
    for (const proj of Object.values(angularJson.projects)) {
      if (!proj || typeof proj !== 'object') continue;
      if (proj.sourceRoot && typeof proj.sourceRoot === 'string') {
        srcRoot = toPosix(proj.sourceRoot);
      }
      const build = proj.architect?.build;
      const builder = build?.builder || '';
      if (builder.includes(':application') || builder.includes(':browser-esbuild')) {
        bundler = 'angular-esbuild';
      } else if (builder.includes(':browser')) {
        bundler = 'angular-webpack';
      }
      const browserEntry = build?.options?.browser || build?.options?.main;
      if (typeof browserEntry === 'string') {
        bootstrapCandidates.push(join(absRoot, browserEntry));
      }
    }
  }

  if (bundler === 'unknown') {
    if (deps.next || existsSync(join(absRoot, 'next.config.mjs')) || existsSync(join(absRoot, 'next.config.js')) || existsSync(join(absRoot, 'next.config.ts'))) {
      bundler = 'next';
    } else if (deps.vite || existsSync(join(absRoot, 'vite.config.ts')) || existsSync(join(absRoot, 'vite.config.mjs')) || existsSync(join(absRoot, 'vite.config.js'))) {
      bundler = 'vite';
    } else if (deps.webpack || existsSync(join(absRoot, 'webpack.config.js'))) {
      bundler = 'webpack';
    } else if (deps['@angular/build']) {
      bundler = 'angular-esbuild';
    }
  }

  // Detect Angular zoneless mode
  if (frameworks.includes('angular')) {
    bootstrapCandidates.push(
      join(absRoot, srcRoot, 'app', 'app.config.ts'),
      join(absRoot, srcRoot, 'main.ts'),
      join(absRoot, 'src', 'app', 'app.config.ts'),
      join(absRoot, 'src', 'main.ts')
    );
    let foundZonelessProvider = false;
    for (const candidate of bootstrapCandidates) {
      if (!existsSync(candidate)) continue;
      try {
        const text = readFileSync(candidate, 'utf8');
        if (/\bprovide(?:Experimental)?ZonelessChangeDetection\s*\(/.test(text)) {
          foundZonelessProvider = true;
          break;
        }
      } catch {
        // ignore unreadable candidate
      }
    }
    if (foundZonelessProvider) {
      isZoneless = true;
    } else if (pkg && !prodDeps['zone.js']) {
      isZoneless = true;
    }
  }

  return {
    frameworks,
    angularVersion,
    isZoneless,
    hasCdkScrolling,
    bundler,
    srcRoot
  };
}

// ---------------------------------------------------------------------------
// Config Normalization
// ---------------------------------------------------------------------------

function mergeConfig(userConfig) {
  const cfg = {
    excludeDirs: [...DEFAULT_CONFIG.excludeDirs],
    excludePatterns: [...DEFAULT_CONFIG.excludePatterns],
    rawTimerAllowedPaths: [...DEFAULT_CONFIG.rawTimerAllowedPaths],
    lazyBoundaries: BUILTIN_LAZY_BOUNDARIES.map((b) => ({ ...b, ownerFiles: [...b.ownerFiles] })),
    rules: {
      'css-oversized-component-style': { ...DEFAULT_CONFIG.rules['css-oversized-component-style'] },
      'angular-defer-immediate-storm': { ...DEFAULT_CONFIG.rules['angular-defer-immediate-storm'] },
      'rxjs-uncleaned-subscribe': { ...DEFAULT_CONFIG.rules['rxjs-uncleaned-subscribe'] },
      'img-missing-dimensions': { ...DEFAULT_CONFIG.rules['img-missing-dimensions'] },
      'angular-legacy-ngfor-no-trackby': { ...DEFAULT_CONFIG.rules['angular-legacy-ngfor-no-trackby'] },
      'cjs-or-heavy-barrel-import': { bannedBarrels: [] }
    },
    severityOverrides: {}
  };

  if (!userConfig || typeof userConfig !== 'object') return cfg;

  if (Array.isArray(userConfig.excludeDirs)) cfg.excludeDirs = userConfig.excludeDirs;
  if (Array.isArray(userConfig.excludePatterns)) cfg.excludePatterns = userConfig.excludePatterns;
  if (Array.isArray(userConfig.rawTimerAllowedPaths)) cfg.rawTimerAllowedPaths = userConfig.rawTimerAllowedPaths;
  if (userConfig.severityOverrides && typeof userConfig.severityOverrides === 'object') {
    cfg.severityOverrides = { ...userConfig.severityOverrides };
  }

  if (Array.isArray(userConfig.lazyBoundaries)) {
    const byLib = new Map(cfg.lazyBoundaries.map((entry) => [entry.lib, entry]));
    for (const entry of userConfig.lazyBoundaries) {
      if (!entry || typeof entry.lib !== 'string') continue;
      byLib.set(entry.lib, {
        lib: entry.lib,
        ownerFiles: Array.isArray(entry.ownerFiles) ? entry.ownerFiles : [],
        severity: entry.severity || 'P0',
        matchSubpaths: entry.matchSubpaths !== false
      });
    }
    cfg.lazyBoundaries = Array.from(byLib.values());
  }

  if (userConfig.rules && typeof userConfig.rules === 'object') {
    for (const [ruleId, ruleCfg] of Object.entries(userConfig.rules)) {
      if (ruleCfg && typeof ruleCfg === 'object') {
        cfg.rules[ruleId] = { ...(cfg.rules[ruleId] || {}), ...ruleCfg };
      }
    }
  }

  return cfg;
}

// ---------------------------------------------------------------------------
// Rule Helpers: Component / Template / Import Extraction
// ---------------------------------------------------------------------------

function findClassBodyBrace(codeOnly, searchStart) {
  const after = codeOnly.slice(searchStart);
  const classMatch = /\bclass\s+[A-Za-z_$][\w$]*/.exec(after);
  if (!classMatch) return -1;
  let i = searchStart + classMatch.index + classMatch[0].length;
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  while (i < codeOnly.length) {
    const ch = codeOnly[i];
    if (ch === '=' && codeOnly[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '<' && paren === 0 && bracket === 0) angle++;
    else if (ch === '>' && angle > 0 && paren === 0 && bracket === 0) angle--;
    else if (ch === '{') {
      if (angle === 0 && paren === 0 && bracket === 0) {
        return i;
      }
      const close = findMatchingDelimiter(codeOnly, i, '{', '}');
      if (close === -1) return -1;
      i = close + 1;
      continue;
    } else if (ch === ';' && angle === 0 && paren === 0 && bracket === 0) {
      return -1;
    }
    i++;
  }
  return -1;
}

function findGetterBodyBrace(codeOnly, startIdx) {
  let i = startIdx;
  while (i < codeOnly.length && /\s/.test(codeOnly[i])) i++;
  if (i >= codeOnly.length) return -1;
  if (codeOnly[i] === '{') return i;
  if (codeOnly[i] !== ':') return -1;

  i++; // consume ':'
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let prevToken = ':';
  const expectsTypeTokens = new Set([':', '|', '&', '=>', '?', 'extends', 'readonly', 'is']);

  while (i < codeOnly.length) {
    const ch = codeOnly[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '=' && codeOnly[i + 1] === '>') {
      if (angle === 0 && paren === 0 && bracket === 0) prevToken = '=>';
      i += 2;
      continue;
    }
    if (ch === '(') {
      paren++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (paren > 0) paren--;
      if (angle === 0 && paren === 0 && bracket === 0) prevToken = ')';
      i++;
      continue;
    }
    if (ch === '[') {
      bracket++;
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracket > 0) bracket--;
      if (angle === 0 && paren === 0 && bracket === 0) prevToken = ']';
      i++;
      continue;
    }
    if (ch === '<' && paren === 0 && bracket === 0) {
      angle++;
      i++;
      continue;
    }
    if (ch === '>' && angle > 0 && paren === 0 && bracket === 0) {
      angle--;
      if (angle === 0) prevToken = '>';
      i++;
      continue;
    }
    if (ch === '{') {
      if (angle === 0 && paren === 0 && bracket === 0 && !expectsTypeTokens.has(prevToken)) {
        return i;
      }
      const close = findMatchingDelimiter(codeOnly, i, '{', '}');
      if (close === -1) return -1;
      if (angle === 0 && paren === 0 && bracket === 0) prevToken = '}';
      i = close + 1;
      continue;
    }
    if (ch === ';' && angle === 0 && paren === 0 && bracket === 0) {
      return -1;
    }
    if (/[A-Za-z0-9_$]/.test(ch)) {
      const start = i;
      while (i < codeOnly.length && /[A-Za-z0-9_$]/.test(codeOnly[i])) i++;
      if (angle === 0 && paren === 0 && bracket === 0) {
        prevToken = codeOnly.slice(start, i);
      }
      continue;
    }
    if (angle === 0 && paren === 0 && bracket === 0) {
      prevToken = ch;
    }
    i++;
  }
  return -1;
}

function extractComponentBlocks(content, codeOnly, noComments) {
  const components = [];
  const decRe = /@Component\s*\(/g;
  let m;
  while ((m = decRe.exec(codeOnly)) !== null) {
    const parenOpen = m.index + m[0].length - 1;
    const parenClose = findMatchingDelimiter(codeOnly, parenOpen, '(', ')');
    if (parenClose === -1) continue;

    const metaCodeOnly = codeOnly.slice(parenOpen, parenClose + 1);
    const metaNoComments = noComments.slice(parenOpen, parenClose + 1);
    const metaRaw = content.slice(parenOpen, parenClose + 1);

    // Find the class body following this decorator (skipping TS generic/object type annotations)
    const classStart = findClassBodyBrace(codeOnly, parenClose + 1);
    const classEnd = classStart !== -1 ? findMatchingDelimiter(codeOnly, classStart, '{', '}') : -1;

    // Check templateUrl
    let templateUrl = null;
    const tplUrlMatch = /\btemplateUrl\s*:\s*(['"])([^'"]+)\1/.exec(metaNoComments);
    if (tplUrlMatch) templateUrl = tplUrlMatch[2];

    // Check inline template
    let inlineTemplate = null;
    let inlineTemplateOffset = -1;
    const tplPropMatch = /\btemplate\s*:\s*([`'"])/.exec(metaNoComments);
    if (tplPropMatch) {
      const quote = tplPropMatch[1];
      const quoteStart = parenOpen + tplPropMatch.index + tplPropMatch[0].length - 1;
      let j = quoteStart + 1;
      while (j < content.length) {
        if (content[j] === '\\') {
          j += 2;
          continue;
        }
        if (content[j] === quote) break;
        j++;
      }
      if (j < content.length) {
        inlineTemplate = content.slice(quoteStart + 1, j);
        inlineTemplateOffset = quoteStart + 1;
      }
    }

    components.push({
      decoratorStart: m.index,
      parenOpen,
      parenClose,
      metaCodeOnly,
      metaNoComments,
      metaRaw,
      classStart,
      classEnd,
      templateUrl,
      inlineTemplate,
      inlineTemplateOffset
    });
  }
  return components;
}

function extractStaticValueImports(noComments, codeOnly = noComments) {
  const results = [];

  // Multi-line-safe ES import/export clause grammar without crossing semicolons or quotes
  const ident = '[A-Za-z_$][\\w$]*';
  const importNs = `\\*\\s+as\\s+${ident}`;
  const namedList = '\\{[^;\'"`{}]*\\}';
  const importClause = `(?:${importNs}|${namedList}|${ident}(?:\\s*,\\s*(?:${importNs}|${namedList}))?)`;
  const exportClause = `(?:\\*(?:\\s+as\\s+${ident})?|${namedList})`;

  // Static import ... from 'spec' or import 'spec'
  const importRe = new RegExp(
    `(?:^|[;\\n])\\s*import\\s+(?:(type)\\s+)?(?:(${importClause})\\s+from\\s+)?(['"])([^'"\\n]+)\\3`,
    'gm'
  );
  let m;
  while ((m = importRe.exec(noComments)) !== null) {
    const isTypeKeyword = Boolean(m[1]);
    const clause = (m[2] || '').trim();
    const spec = m[4];
    const matchOffset = m.index + m[0].indexOf('import');

    if (!codeOnly.startsWith('import', matchOffset)) continue;
    if (isTypeKeyword) continue;

    // Check inline type-only named imports: import { type Foo, type Bar } from 'x'
    if (clause && clause.startsWith('{') && clause.endsWith('}')) {
      const inner = clause.slice(1, -1).trim();
      const specifiers = inner.split(',').map((s) => s.trim()).filter(Boolean);
      if (specifiers.length > 0 && specifiers.every((s) => /^type\s+/.test(s))) {
        continue;
      }
    }

    results.push({ spec, offset: matchOffset, kind: 'import' });
  }

  // Re-export: export ... from 'spec' (excluding export type)
  const exportRe = new RegExp(
    `(?:^|[;\\n])\\s*export\\s+(?:(type)\\s+)?(${exportClause})\\s+from\\s+(['"])([^'"\\n]+)\\3`,
    'gm'
  );
  while ((m = exportRe.exec(noComments)) !== null) {
    const matchOffset = m.index + m[0].indexOf('export');
    if (!codeOnly.startsWith('export', matchOffset)) continue;
    if (m[1]) continue;
    const clause = (m[2] || '').trim();
    if (clause.startsWith('{') && clause.endsWith('}')) {
      const inner = clause.slice(1, -1).trim();
      const specifiers = inner.split(',').map((s) => s.trim()).filter(Boolean);
      if (specifiers.length > 0 && specifiers.every((s) => /^type\s+/.test(s))) {
        continue;
      }
    }
    results.push({ spec: m[4], offset: matchOffset, kind: 'export' });
  }

  // CommonJS require('spec')
  const reqRe = /(?<![.\w$])require\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
  while ((m = reqRe.exec(noComments)) !== null) {
    if (!codeOnly.startsWith('require', m.index)) continue;
    results.push({ spec: m[2], offset: m.index, kind: 'require' });
  }

  return results;
}

function libMatchesSpecifier(spec, libPattern, matchSubpaths) {
  if (libPattern.endsWith('/*')) {
    const prefix = libPattern.slice(0, -1); // includes trailing '/'
    return spec.startsWith(prefix);
  }
  if (spec === libPattern) return true;
  if (matchSubpaths !== false && spec.startsWith(libPattern + '/')) return true;
  return false;
}

function findCallSpans(codeOnly, callRegex) {
  const spans = [];
  let m;
  callRegex.lastIndex = 0;
  while ((m = callRegex.exec(codeOnly)) !== null) {
    const openParen = m.index + m[0].lastIndexOf('(');
    const closeParen = findMatchingDelimiter(codeOnly, openParen, '(', ')');
    if (closeParen !== -1) {
      spans.push({ start: m.index, openParen, closeParen });
    }
  }
  return spans;
}

function isOffsetInsideAnySpan(offset, spans) {
  for (const s of spans) {
    if (offset >= s.start && offset <= s.closeParen) return true;
  }
  return false;
}

function extractTemplateExpressionChunks(template) {
  const chunks = [];
  const { masked } = maskHtmlComments(template);

  // Interpolations {{ ... }}
  const interpRe = /\{\{([\s\S]*?)\}\}/g;
  let m;
  while ((m = interpRe.exec(masked)) !== null) {
    chunks.push({ expr: m[1], offset: m.index + 2, kind: 'interpolation' });
  }

  // Property bindings [prop]="..." or [prop]='...' (strictly NOT [(...)] and NOT (...))
  const propRe = /(?<![(\w$-])\[([^\]]+)\]\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  while ((m = propRe.exec(masked)) !== null) {
    const attrName = m[1];
    if (attrName.startsWith('(') && attrName.endsWith(')')) continue; // two-way binding
    const expr = m[2] !== undefined ? m[2] : m[3];
    const exprOffset = m.index + m[0].indexOf(expr);
    chunks.push({ expr, offset: exprOffset, kind: 'property', attrName });
  }

  // Structural directives *ngIf, *ngFor, etc.
  const structRe = /\*(?:ngIf|ngFor|ngSwitchCase)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  while ((m = structRe.exec(masked)) !== null) {
    const expr = m[1] !== undefined ? m[1] : m[2];
    chunks.push({ expr, offset: m.index, kind: 'directive' });
  }

  // Control flow headers @if (...), @for (...), @switch (...), @let ... = ...;
  const cfRe = /@(?:if|else\s+if|for|switch)\s*\(/g;
  while ((m = cfRe.exec(masked)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findMatchingDelimiter(masked, open, '(', ')');
    if (close !== -1) {
      chunks.push({ expr: masked.slice(open + 1, close), offset: open + 1, kind: 'control-flow' });
    }
  }
  const letRe = /@let\s+[A-Za-z_$][\w$]*\s*=\s*([^;]+);/g;
  while ((m = letRe.exec(masked)) !== null) {
    chunks.push({ expr: m[1], offset: m.index, kind: 'let' });
  }

  return chunks;
}

function stripQuotedStringsInExpr(expr) {
  let out = '';
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      const q = ch;
      out += q;
      i++;
      while (i < expr.length) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          out += '  ';
          i += 2;
          continue;
        }
        if (expr[i] === q) {
          out += q;
          i++;
          break;
        }
        out += expr[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function scanImgTags(markup) {
  const tags = [];
  const len = markup.length;
  const re = /<img(?=[\s/>])/gi;
  let m;
  while ((m = re.exec(markup)) !== null) {
    let i = m.index + 4;
    let quote = null;
    while (i < len) {
      const ch = markup[i];
      if (quote) {
        if (ch === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '\'' || ch === '"') quote = ch;
        else if (ch === '>') {
          tags.push({ tag: markup.slice(m.index, i + 1), offset: m.index });
          break;
        }
      }
      i++;
    }
  }
  return tags;
}

// ---------------------------------------------------------------------------
// Template Rules Scanner (used for .html files AND inline Angular templates)
// ---------------------------------------------------------------------------

function scanTemplateRules({
  filePath,
  template,
  baseLine,
  isAngular,
  isHtmlFile,
  config,
  enabledRules,
  suppressions,
  addFinding
}) {
  const { masked, comments } = maskHtmlComments(template);
  const templateSuppressions = extractInlineSuppressions(comments);
  const lineStarts = buildLineIndex(template);

  function isSuppressed(ruleId, localLine) {
    const absLine = baseLine + localLine - 1;
    return isInlineSuppressed(templateSuppressions, ruleId, localLine) || isInlineSuppressed(suppressions, ruleId, absLine);
  }

  function emit(ruleId, offset, message) {
    const pos = offsetToLineCol(lineStarts, offset);
    if (isSuppressed(ruleId, pos.line)) return;
    addFinding({
      rule: ruleId,
      file: filePath,
      line: baseLine + pos.line - 1,
      column: pos.column,
      snippet: getLineSnippet(template, lineStarts, pos.line),
      message
    });
  }

  // Strip <script> and <style> contents for HTML structural checks (keep offsets!)
  const noScriptStyle = masked
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (s) => s.replace(/[^\n]/g, ' '))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (s) => s.replace(/[^\n]/g, ' '));

  // Rule: img-missing-dimensions & img-missing-lazy-or-ngsrc
  if (enabledRules.has('img-missing-dimensions') || enabledRules.has('img-missing-lazy-or-ngsrc')) {
    const imgDimCfg = config.rules['img-missing-dimensions'] || {};
    const imgTags = scanImgTags(noScriptStyle);
    for (const { tag, offset } of imgTags) {
      if (enabledRules.has('img-missing-dimensions')) {
        const hasWidth = /(?:^|\s)(?:width|\[width\]|\[attr\.width\])\s*=/i.test(tag);
        const hasHeight = /(?:^|\s)(?:height|\[height\]|\[attr\.height\])\s*=/i.test(tag);
        const hasFill = /(?:^|\s)(?:fill(?:\s|\/|>|=|$)|\[fill\]\s*=)/i.test(tag);
        const hasAspectRatio = Boolean(imgDimCfg.ignoreAspectRatioClass) && /\bclass\s*=\s*["'][^"']*\baspect-/.test(tag);
        if (!(hasWidth && hasHeight) && !hasFill && !hasAspectRatio) {
          emit(
            'img-missing-dimensions',
            offset,
            '<img> is missing explicit width and height (or NgOptimizedImage fill), risking Cumulative Layout Shift (CLS).'
          );
        }
      }

      if (enabledRules.has('img-missing-lazy-or-ngsrc')) {
        const hasNgSrc = /(?:^|\s)(?:ngSrc|\[ngSrc\])\s*=/i.test(tag);
        const hasLazy = /(?:^|\s)(?:loading\s*=\s*(?:["']lazy["']|\{\s*["']lazy["']\s*\})|\[attr\.loading\]\s*=\s*["']'lazy'["'])/i.test(tag);
        const hasPriority = /(?:^|\s)(?:priority(?:\s|\/|>|=|$)|\[priority\]\s*=|fetchpriority\s*=\s*(?:["']high["']|\{\s*["']high["']\s*\}))/i.test(tag);
        if (!hasNgSrc && !hasLazy && !hasPriority) {
          emit(
            'img-missing-lazy-or-ngsrc',
            offset,
            '<img> lacks ngSrc, loading="lazy", and hero priority/fetchpriority="high". Add loading="lazy" for below-the-fold images or priority/fetchpriority="high" for LCP hero.'
          );
        }
      }
    }
  }

  // Rule: css-transition-all inside HTML <style> or style="..."
  if (enabledRules.has('css-transition-all') && isHtmlFile) {
    const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
    let sm;
    while ((sm = styleBlockRe.exec(masked)) !== null) {
      const innerStart = sm.index + sm[0].indexOf(sm[1]);
      const { masked: cssClean } = maskCssComments(sm[1]);
      const trRe = /\btransition(?:-property)?\s*:\s*[^;{}]*\ball\b/gi;
      let tm;
      while ((tm = trRe.exec(cssClean)) !== null) {
        emit(
          'css-transition-all',
          innerStart + tm.index,
          'Avoid transition: all; explicitly list compositor-friendly properties such as transform or opacity.'
        );
      }
    }
    const inlineStyleRe = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let im;
    while ((im = inlineStyleRe.exec(noScriptStyle)) !== null) {
      const val = im[1] !== undefined ? im[1] : im[2];
      if (/\btransition(?:-property)?\s*:\s*[^;]*\ball\b/i.test(val)) {
        emit(
          'css-transition-all',
          im.index,
          'Avoid transition: all in inline style; list specific compositor-friendly properties instead.'
        );
      }
    }
  }

  if (!isAngular) return;

  // Rule: angular-high-freq-hostlistener (template bindings)
  if (enabledRules.has('angular-high-freq-hostlistener')) {
    const evtRe = /\(\s*((?:(?:window|document):)?(?:scroll|resize|mousemove|pointermove|touchmove|wheel))\s*\)\s*=/gi;
    let em;
    while ((em = evtRe.exec(noScriptStyle)) !== null) {
      emit(
        'angular-high-freq-hostlistener',
        em.index,
        `High-frequency template event binding (${em[1]}) fires per frame/scroll tick; attach a passive or throttled listener outside change detection.`
      );
    }
  }

  // Rule: angular-template-method-call
  if (enabledRules.has('angular-template-method-call')) {
    const exprs = [];
    const interpRe = /\{\{([\s\S]*?)\}\}/g;
    let m;
    while ((m = interpRe.exec(noScriptStyle)) !== null) {
      exprs.push({ expr: m[1], offset: m.index + 2 });
    }
    const propRe = /(?<![(\w$-])\[([^\]]+)\]\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    while ((m = propRe.exec(noScriptStyle)) !== null) {
      const attrName = m[1];
      if (attrName.startsWith('(') && attrName.endsWith(')')) continue; // [(twoWay)]
      const expr = m[2] !== undefined ? m[2] : m[3];
      const exprStart = m.index + m[0].indexOf(expr);
      exprs.push({ expr, offset: exprStart });
    }

    const EXCLUDED_CALLEES = new Set([
      '$any', 'if', 'for', 'switch', 'while', 'typeof', 'new', 'return', 'Boolean', 'Number', 'String'
    ]);

    for (const { expr, offset } of exprs) {
      const clean = stripQuotedStringsInExpr(expr);
      const callRe = /([A-Za-z_$][\w$]*)\s*\(/g;
      let cm;
      let flaggedInExpr = false;
      while ((cm = callRe.exec(clean)) !== null) {
        const fnName = cm[1];
        if (EXCLUDED_CALLEES.has(fnName)) continue;
        const openIdx = cm.index + cm[0].length - 1;
        const closeIdx = findMatchingDelimiter(clean, openIdx, '(', ')');
        if (closeIdx === -1) continue;
        const args = clean.slice(openIdx + 1, closeIdx).trim();
        // Crucial Angular 20 guard: zero-arg calls foo() are Signal reads and MUST NOT be flagged.
        if (args.length === 0) continue;
        emit(
          'angular-template-method-call',
          offset + cm.index,
          `Parameterized template method call ${fnName}(...) re-executes on every change detection check; replace with a pure pipe, computed() signal, or precomputed map.`
        );
        flaggedInExpr = true;
        break;
      }
      if (flaggedInExpr) continue;
    }
  }

  // Rule: angular-for-track-index
  if (enabledRules.has('angular-for-track-index')) {
    const forRe = /@for\s*\(/g;
    let fm;
    while ((fm = forRe.exec(noScriptStyle)) !== null) {
      const open = fm.index + fm[0].length - 1;
      const close = findMatchingDelimiter(noScriptStyle, open, '(', ')');
      if (close === -1) continue;
      const header = noScriptStyle.slice(open + 1, close);
      if (/;\s*track\s+(?:\$index|idx)\b/.test(header)) {
        emit(
          'angular-for-track-index',
          fm.index,
          '@for tracks by $index/idx; use a stable unique item identifier so insertions/reorders do not tear down DOM nodes.'
        );
      }
    }
  }

  // Rule: angular-legacy-ngfor-no-trackby
  if (enabledRules.has('angular-legacy-ngfor-no-trackby')) {
    const ngForCfg = config.rules['angular-legacy-ngfor-no-trackby'] || {};
    const ngForRe = /\*ngFor\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let nm;
    while ((nm = ngForRe.exec(noScriptStyle)) !== null) {
      const expr = nm[1] !== undefined ? nm[1] : nm[2];
      const hasTrackBy = /\btrackBy\s*:/.test(expr);
      if (!hasTrackBy) {
        emit(
          'angular-legacy-ngfor-no-trackby',
          nm.index,
          'Legacy *ngFor is missing trackBy; migrate to @for (...; track item.id) or add trackBy.'
        );
      } else if (ngForCfg.disallowAllLegacyNgFor) {
        emit(
          'angular-legacy-ngfor-no-trackby',
          nm.index,
          'Legacy *ngFor detected; migrate to Angular built-in @for (...; track ...) control flow.'
        );
      }
    }
  }

  // Rule: angular-ngcomponentoutlet-inline-inputs
  if (enabledRules.has('angular-ngcomponentoutlet-inline-inputs')) {
    const outletRe = /\[ngComponentOutletInputs\]\s*=\s*(?:"\s*\{[\s\S]*?\}\s*"|'\s*\{[\s\S]*?\}\s*')/g;
    let om;
    while ((om = outletRe.exec(noScriptStyle)) !== null) {
      emit(
        'angular-ngcomponentoutlet-inline-inputs',
        om.index,
        'Inline object literal in [ngComponentOutletInputs] allocates a fresh reference every check; bind a memoized computed() signal or stable property instead.'
      );
    }
  }

  // Rule: angular-defer-missing-placeholder & angular-defer-immediate-storm
  if (enabledRules.has('angular-defer-missing-placeholder') || enabledRules.has('angular-defer-immediate-storm')) {
    const deferRe = /@defer\b/g;
    let dm;
    const immediateDeferOffsets = [];

    while ((dm = deferRe.exec(noScriptStyle)) !== null) {
      let cursor = dm.index + dm[0].length;
      while (cursor < noScriptStyle.length && /\s/.test(noScriptStyle[cursor])) cursor++;

      let triggerText = '';
      if (noScriptStyle[cursor] === '(') {
        const trigClose = findMatchingDelimiter(noScriptStyle, cursor, '(', ')');
        if (trigClose === -1) continue;
        triggerText = noScriptStyle.slice(cursor + 1, trigClose);
        cursor = trigClose + 1;
        while (cursor < noScriptStyle.length && /\s/.test(noScriptStyle[cursor])) cursor++;
      }

      if (noScriptStyle[cursor] !== '{') continue;
      const bodyClose = findMatchingDelimiter(noScriptStyle, cursor, '{', '}');
      if (bodyClose === -1) continue;
      const bodyText = noScriptStyle.slice(cursor + 1, bodyClose);

      if (/\bon\s+immediate\b/.test(triggerText)) {
        immediateDeferOffsets.push(dm.index);
      }

      if (enabledRules.has('angular-defer-missing-placeholder')) {
        // Scan trailing sibling @placeholder / @loading / @error blocks
        let siblingCursor = bodyClose + 1;
        let hasPlaceholder = false;
        while (siblingCursor < noScriptStyle.length) {
          while (siblingCursor < noScriptStyle.length && /\s/.test(noScriptStyle[siblingCursor])) siblingCursor++;
          const sibMatch = /^@(placeholder|loading|error)\b/.exec(noScriptStyle.slice(siblingCursor));
          if (!sibMatch) break;
          if (sibMatch[1] === 'placeholder') {
            hasPlaceholder = true;
            break;
          }
          siblingCursor += sibMatch[0].length;
          while (siblingCursor < noScriptStyle.length && /\s/.test(noScriptStyle[siblingCursor])) siblingCursor++;
          if (noScriptStyle[siblingCursor] === '(') {
            const pClose = findMatchingDelimiter(noScriptStyle, siblingCursor, '(', ')');
            if (pClose === -1) break;
            siblingCursor = pClose + 1;
            while (siblingCursor < noScriptStyle.length && /\s/.test(noScriptStyle[siblingCursor])) siblingCursor++;
          }
          if (noScriptStyle[siblingCursor] === '{') {
            const bClose = findMatchingDelimiter(noScriptStyle, siblingCursor, '{', '}');
            if (bClose === -1) break;
            siblingCursor = bClose + 1;
          } else {
            break;
          }
        }

        const isWhenModalOverlay =
          /\bwhen\b/.test(triggerText) &&
          /(?:\b(?:modal|dialog|drawer|overlay|popover|sheet)\b|role\s*=\s*["']dialog["']|aria-modal)/i.test(
            triggerText + ' ' + bodyText
          );

        if (!hasPlaceholder && !isWhenModalOverlay) {
          emit(
            'angular-defer-missing-placeholder',
            dm.index,
            'In-flow @defer block lacks a sibling @placeholder block; add a sized @placeholder to prevent layout shift (CLS).'
          );
        }
      }
    }

    if (enabledRules.has('angular-defer-immediate-storm')) {
      const maxImm = config.rules['angular-defer-immediate-storm']?.maxImmediateDeferPerTemplate ?? 2;
      if (immediateDeferOffsets.length > maxImm) {
        emit(
          'angular-defer-immediate-storm',
          immediateDeferOffsets[maxImm],
          `Template contains ${immediateDeferOffsets.length} @defer (on immediate) blocks (max ${maxImm}); convert below-the-fold views to on viewport, on idle, or on interaction to prevent chunk request storms.`
        );
      }
    }
  }

  // Rule: large-list-unvirtualized (P3)
  if (enabledRules.has('large-list-unvirtualized')) {
    const hasVirtualOrContentVis =
      /cdk-virtual-scroll-viewport|\*cdkVirtualFor|content-visibility\s*:\s*auto/i.test(noScriptStyle);
    if (!hasVirtualOrContentVis) {
      const forRe = /@for\s*\(/g;
      let fm;
      while ((fm = forRe.exec(noScriptStyle)) !== null) {
        const open = fm.index + fm[0].length - 1;
        const close = findMatchingDelimiter(noScriptStyle, open, '(', ')');
        if (close === -1) continue;
        const header = noScriptStyle.slice(open + 1, close);
        let cursor = close + 1;
        while (cursor < noScriptStyle.length && /\s/.test(noScriptStyle[cursor])) cursor++;
        if (noScriptStyle[cursor] !== '{') continue;
        const bodyClose = findMatchingDelimiter(noScriptStyle, cursor, '{', '}');
        if (bodyClose === -1) continue;
        const body = noScriptStyle.slice(cursor + 1, bodyClose);

        const hasTableRow = /<tr(?:\s|>)/i.test(body);
        const elemCount = (body.match(/<[a-zA-Z][\w-]*(?=[\s/>])/g) || []).length;
        const hasNamingCue = LARGE_LIST_NAME_CUE_RE.test(filePath + ' ' + header);

        if ((hasTableRow || elemCount > 12) && hasNamingCue) {
          emit(
            'large-list-unvirtualized',
            fm.index,
            'Potentially large list/table @for loop without cdk-virtual-scroll-viewport or content-visibility: auto; verify bounded pagination or virtualize.'
          );
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Single-File Content Scanner (Exported Pure Function)
// ---------------------------------------------------------------------------

/**
 * Scan a single file's text content against all applicable rules.
 * @param {string} filePath Relative or absolute path (normalized to POSIX in output).
 * @param {string} content UTF-8 source text.
 * @param {object} [options]
 * @param {object} [options.stack] Stack metadata from detectFrontendStack().
 * @param {object} [options.config] Partial or full scanner config.
 * @param {string[]|Set<string>} [options.rules] Restrict to specific rule IDs.
 * @param {string[]|Set<string>} [options.excludeRules] Skip specific rule IDs.
 * @param {string} [options.pairedTemplate] Optional paired HTML template text for .ts components.
 * @param {(path: string) => string|null} [options.readFile] Optional template loader for templateUrl.
 * @param {string} [options.root] Optional repo root for resolving templateUrl on disk.
 * @returns {Array<{rule:string,severity:string,file:string,line:number,column:number,snippet:string,message:string,status:string}>}
 */
export function scanFileContent(filePath, content, options = {}) {
  const relPath = toPosix(filePath);
  const ext = extname(relPath).toLowerCase();
  if (!SCANNABLE_EXTS.has(ext)) return [];

  const config = mergeConfig(options.config);
  const stack = options.stack || { frameworks: ['angular'], angularVersion: null, isZoneless: false };
  const frameworks = Array.isArray(stack.frameworks) ? stack.frameworks : [];
  const explicitlyNonAngular = frameworks.length > 0 && !frameworks.includes('angular') && !frameworks.includes('unknown');
  const isAngular = !explicitlyNonAngular;
  const isZoneless = Boolean(stack.isZoneless);

  const includeSet = options.rules ? new Set(options.rules) : null;
  const excludeSet = options.excludeRules ? new Set(options.excludeRules) : new Set();

  const enabledRules = new Set();
  for (const rule of Object.values(RULES)) {
    if (includeSet && !includeSet.has(rule.id)) continue;
    if (excludeSet.has(rule.id)) continue;
    if (rule.angularOnly && !isAngular) continue;
    if (rule.zonelessAutoSkip && isZoneless) continue;
    enabledRules.add(rule.id);
  }

  const findings = [];
  function addFinding(entry) {
    const severity = entry.severity || config.severityOverrides[entry.rule] || RULES[entry.rule].severity;
    findings.push({
      rule: entry.rule,
      severity,
      file: relPath,
      line: entry.line,
      column: entry.column,
      snippet: entry.snippet,
      message: entry.message,
      status: 'active'
    });
  }

  // -------------------------------------------------------------------------
  // HTML templates
  // -------------------------------------------------------------------------
  if (ext === '.html') {
    scanTemplateRules({
      filePath: relPath,
      template: content,
      baseLine: 1,
      isAngular,
      isHtmlFile: true,
      config,
      enabledRules,
      suppressions: new Map(),
      addFinding
    });
    return findings;
  }

  // -------------------------------------------------------------------------
  // CSS / SCSS / LESS / SASS stylesheets
  // -------------------------------------------------------------------------
  if (STYLE_EXTS.has(ext)) {
    const { masked, comments } = maskCssComments(content);
    const suppressions = extractInlineSuppressions(comments);
    const lineStarts = buildLineIndex(content);

    function emitCss(ruleId, offset, message) {
      const pos = offsetToLineCol(lineStarts, offset);
      if (isInlineSuppressed(suppressions, ruleId, pos.line)) return;
      addFinding({
        rule: ruleId,
        file: relPath,
        line: pos.line,
        column: pos.column,
        snippet: getLineSnippet(content, lineStarts, pos.line),
        message
      });
    }

    // Rule: css-oversized-component-style
    if (enabledRules.has('css-oversized-component-style')) {
      const base = basename(relPath).toLowerCase();
      const isComponentStyle = /\.component\.(?:css|scss|less|sass)$/.test(base);
      if (isComponentStyle && !GLOBAL_STYLE_BASENAMES.has(base)) {
        const bytes = Buffer.byteLength(content, 'utf8');
        const cfg = config.rules['css-oversized-component-style'] || {};
        const warnBytes = cfg.warnBytes ?? 24576;
        const errorBytes = cfg.errorBytes ?? 51200;
        if (bytes > warnBytes) {
          const kb = (bytes / 1024).toFixed(1);
          const tier = bytes > errorBytes ? `error budget (${(errorBytes / 1024).toFixed(0)} kB)` : `warn budget (${(warnBytes / 1024).toFixed(0)} kB)`;
          emitCss(
            'css-oversized-component-style',
            0,
            `Component stylesheet is ${kb} kB, exceeding ${tier}; split shared tokens or decompose child components to reduce style recalculation and chunk size.`
          );
        }
      }
    }

    // Rule: css-transition-all
    if (enabledRules.has('css-transition-all')) {
      const trAllRe = /\btransition(?:-property)?\s*:\s*[^;{}]*\ball\b/gi;
      let m;
      while ((m = trAllRe.exec(masked)) !== null) {
        emitCss(
          'css-transition-all',
          m.index,
          'Avoid transition: all; list specific compositor-only properties (transform, opacity) to prevent unintended layout/paint work.'
        );
      }
    }

    // Rule: css-layout-animating-property
    if (enabledRules.has('css-layout-animating-property')) {
      // 1. Inside @keyframes blocks
      const kfRe = /@(?:-\w+-)?keyframes\s+[^{]+\{/gi;
      let km;
      while ((km = kfRe.exec(masked)) !== null) {
        const openBrace = km.index + km[0].length - 1;
        const closeBrace = findMatchingDelimiter(masked, openBrace, '{', '}');
        if (closeBrace === -1) continue;
        const body = masked.slice(openBrace + 1, closeBrace);
        const propRe = /(?:^|[{;\s])(top|left|right|bottom|width|height|min-width|max-width|min-height|max-height|margin(?:-(?:top|right|bottom|left))?|padding(?:-(?:top|right|bottom|left))?|border-width|font-size)\s*:/gi;
        let pm;
        while ((pm = propRe.exec(body)) !== null) {
          emitCss(
            'css-layout-animating-property',
            openBrace + 1 + pm.index,
            `Keyframe animates layout-triggering property "${pm[1]}"; animate compositor properties (transform, opacity, clip-path) instead.`
          );
        }
      }

      // 2. Inside transition / transition-property declarations
      const trRe = /\btransition(?:-property)?\s*:\s*([^;{}]+)/gi;
      let tm;
      while ((tm = trRe.exec(masked)) !== null) {
        const val = tm[1];
        if (/\ball\b/i.test(val)) continue; // handled by css-transition-all
        LAYOUT_ANIM_PROP_RE.lastIndex = 0;
        let lm;
        while ((lm = LAYOUT_ANIM_PROP_RE.exec(val)) !== null) {
          // Ensure we didn't match inside cubic-bezier or var(--width)
          const matchPos = lm.index + lm[0].indexOf(lm[1]);
          const before = val.slice(0, matchPos);
          if (/--\s*$/.test(before) || /var\([^)]*$/.test(before)) continue;
          emitCss(
            'css-layout-animating-property',
            tm.index + tm[0].indexOf(val) + matchPos,
            `Transition animates layout-triggering property "${lm[1]}"; prefer transform or opacity for 60fps compositor rendering.`
          );
        }
      }
    }

    return findings;
  }

  // -------------------------------------------------------------------------
  // TypeScript / JavaScript / TSX / JSX files
  // -------------------------------------------------------------------------
  if (!SCRIPT_EXTS.has(ext)) return findings;

  const isSpec = isSpecOrTestFile(relPath);
  const { codeOnly, noComments, comments } = maskJsCommentsAndStrings(content);
  const suppressions = extractInlineSuppressions(comments);
  const lineStarts = buildLineIndex(content);

  function emitJs(ruleId, offset, message, severityOverride) {
    const pos = offsetToLineCol(lineStarts, offset);
    if (isInlineSuppressed(suppressions, ruleId, pos.line)) return;
    addFinding({
      rule: ruleId,
      severity: severityOverride,
      file: relPath,
      line: pos.line,
      column: pos.column,
      snippet: getLineSnippet(content, lineStarts, pos.line),
      message
    });
  }

  // TSX / JSX markup checks for <img>
  if ((ext === '.tsx' || ext === '.jsx') && (enabledRules.has('img-missing-dimensions') || enabledRules.has('img-missing-lazy-or-ngsrc'))) {
    scanTemplateRules({
      filePath: relPath,
      template: noComments,
      baseLine: 1,
      isAngular: false,
      isHtmlFile: false,
      config,
      enabledRules,
      suppressions,
      addFinding
    });
  }

  // Static value imports/exports (used by lazy-boundary-violation & cjs-or-heavy-barrel-import)
  const staticImports =
    enabledRules.has('lazy-boundary-violation') || enabledRules.has('cjs-or-heavy-barrel-import')
      ? extractStaticValueImports(noComments, codeOnly)
      : [];

  // Rule: lazy-boundary-violation
  if (enabledRules.has('lazy-boundary-violation') && !isSpec) {
    for (const imp of staticImports) {
      for (const boundary of config.lazyBoundaries) {
        if (!libMatchesSpecifier(imp.spec, boundary.lib, boundary.matchSubpaths)) continue;
        if (boundary.ownerFiles && boundary.ownerFiles.length > 0 && matchesAnyPattern(relPath, boundary.ownerFiles)) {
          continue;
        }
        const sev = config.severityOverrides['lazy-boundary-violation'] || boundary.severity || 'P0';
        emitJs(
          'lazy-boundary-violation',
          imp.offset,
          `Static value import of heavy SDK "${imp.spec}" violates lazy boundary (${boundary.lib}); use dynamic import() or move into an allowed lazy owner file.`,
          sev
        );
        break;
      }
    }
  }

  // Rule: cjs-or-heavy-barrel-import
  if (enabledRules.has('cjs-or-heavy-barrel-import') && !isSpec) {
    const bannedBarrels = config.rules['cjs-or-heavy-barrel-import']?.bannedBarrels || [];
    for (const imp of staticImports) {
      const spec = imp.spec;
      if (spec === 'lodash-es' || spec.startsWith('lodash-es/') || spec === 'date-fns' || spec.startsWith('date-fns/')) {
        continue;
      }
      const isCjsLib =
        CJS_NON_TREESHAKEABLE_LIBS.has(spec) ||
        spec.startsWith('moment/') ||
        spec.startsWith('crypto-js/');
      const isBannedBarrel = bannedBarrels.some((b) => libMatchesSpecifier(spec, b, true));
      if (isCjsLib || isBannedBarrel) {
        emitJs(
          'cjs-or-heavy-barrel-import',
          imp.offset,
          `Static import of non-tree-shakeable CJS/heavy barrel "${spec}"; use an ESM alternative (e.g. lodash-es, date-fns, Web Crypto) or deep subpath import.`
        );
      }
    }
  }

  // Rule: angular-raw-repeating-timer
  if (enabledRules.has('angular-raw-repeating-timer') && !isSpec) {
    const isAllowedPollerFile = matchesAnyPattern(relPath, config.rawTimerAllowedPaths);
    if (!isAllowedPollerFile) {
      // setInterval(
      const setIntRe = /(?<![.\w$])(?:(?:window|globalThis)\.)?setInterval\s*\(/g;
      let m;
      while ((m = setIntRe.exec(codeOnly)) !== null) {
        emitJs(
          'angular-raw-repeating-timer',
          m.index,
          'Raw setInterval() detected outside realtime/poller owners; use a visibility-aware poller with AbortSignal/DestroyRef cleanup.'
        );
      }

      // RxJS interval(
      const rxIntRe = /(?<![.\w$])interval\s*\(/g;
      while ((m = rxIntRe.exec(codeOnly)) !== null) {
        const prefix = codeOnly.slice(Math.max(0, m.index - 20), m.index);
        if (/\bfunction\s+$/.test(prefix)) continue;
        const open = m.index + m[0].length - 1;
        const close = findMatchingDelimiter(codeOnly, open, '(', ')');
        if (close === -1) continue;
        // Skip class method declarations like interval(ms: number) {
        if (/^\s*(?::[^{;]+)?\{/.test(codeOnly.slice(close + 1, close + 40))) continue;
        emitJs(
          'angular-raw-repeating-timer',
          m.index,
          'Raw RxJS interval() detected outside realtime/poller owners; route polling through a visibility-aware poller.'
        );
      }

      // RxJS 2-arg timer(delay, period)
      const timerRe = /(?<![.\w$])timer\s*\(/g;
      while ((m = timerRe.exec(codeOnly)) !== null) {
        const prefix = codeOnly.slice(Math.max(0, m.index - 20), m.index);
        if (/\bfunction\s+$/.test(prefix)) continue;
        const open = m.index + m[0].length - 1;
        const close = findMatchingDelimiter(codeOnly, open, '(', ')');
        if (close === -1) continue;
        if (/^\s*(?::[^{;]+)?\{/.test(codeOnly.slice(close + 1, close + 40))) continue;
        const args = splitTopLevelArgs(codeOnly.slice(open + 1, close));
        if (args.length >= 2 && args[1] !== 'undefined' && args[1] !== 'null') {
          emitJs(
            'angular-raw-repeating-timer',
            m.index,
            'Repeating 2-argument timer(delay, period) detected outside realtime/poller owners; use a visibility-aware poller (1-arg timer(delay) is allowed).'
          );
        }
      }
    }
  }

  // Rule: dom-listener-or-observer-leak
  if (enabledRules.has('dom-listener-or-observer-leak') && !isSpec) {
    const hasRemoveListener = /\bremoveEventListener\s*\(/.test(codeOnly);
    const addEvtRe = /\baddEventListener\s*\(/g;
    let m;
    while ((m = addEvtRe.exec(codeOnly)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = findMatchingDelimiter(codeOnly, open, '(', ')');
      if (close === -1) continue;
      const args = splitTopLevelArgs(codeOnly.slice(open + 1, close));
      const optsArg = args[2] || '';
      const hasSignal = /\bsignal\b/.test(optsArg);
      const hasOnce = /\bonce\s*:\s*true\b/.test(optsArg);
      if (!hasSignal && !hasOnce && !hasRemoveListener) {
        emitJs(
          'dom-listener-or-observer-leak',
          m.index,
          'addEventListener() without { signal } (AbortController), { once: true }, or matching removeEventListener() in file.'
        );
      }
    }

    const hasDisconnect = /\.disconnect\s*\(/.test(codeOnly);
    const obsRe = /\bnew\s+(ResizeObserver|MutationObserver|IntersectionObserver)\s*\(/g;
    while ((m = obsRe.exec(codeOnly)) !== null) {
      if (!hasDisconnect) {
        emitJs(
          'dom-listener-or-observer-leak',
          m.index,
          `new ${m[1]}() without .disconnect() cleanup in file risks retained DOM subtrees and memory leaks.`
        );
      }
    }
  }

  // Rule: dom-layout-thrashing-loop
  if (enabledRules.has('dom-layout-thrashing-loop') && !isSpec) {
    const loops = [];
    const loopHeaderRe = /\b(?:for|while)\s*\(/g;
    let lm;
    while ((lm = loopHeaderRe.exec(codeOnly)) !== null) {
      const openParen = lm.index + lm[0].length - 1;
      const closeParen = findMatchingDelimiter(codeOnly, openParen, '(', ')');
      if (closeParen === -1) continue;
      let cursor = closeParen + 1;
      while (cursor < codeOnly.length && /\s/.test(codeOnly[cursor])) cursor++;
      if (codeOnly[cursor] !== '{') continue;
      const closeBrace = findMatchingDelimiter(codeOnly, cursor, '{', '}');
      if (closeBrace === -1) continue;
      loops.push({ start: lm.index, bodyStart: cursor, bodyEnd: closeBrace });
    }

    const forEachRe = /\.forEach\s*\(/g;
    while ((lm = forEachRe.exec(codeOnly)) !== null) {
      const openParen = lm.index + lm[0].length - 1;
      const closeParen = findMatchingDelimiter(codeOnly, openParen, '(', ')');
      if (closeParen === -1) continue;
      loops.push({ start: lm.index, bodyStart: openParen, bodyEnd: closeParen });
    }

    const thrashingLoops = [];
    for (const loop of loops) {
      const bodyCode = codeOnly.slice(loop.bodyStart, loop.bodyEnd + 1);
      const bodyNoComments = noComments.slice(loop.bodyStart, loop.bodyEnd + 1);
      const hasRead = LAYOUT_READ_RE.test(bodyCode);
      const hasWrite = LAYOUT_WRITE_CODE_RE.test(bodyCode) || LAYOUT_WRITE_ATTR_RE.test(bodyNoComments);
      if (hasRead && hasWrite) {
        thrashingLoops.push(loop);
      }
    }

    // Report innermost thrashing loops only to avoid duplicate outer/inner noise
    for (const loop of thrashingLoops) {
      const containsInner = thrashingLoops.some(
        (other) => other !== loop && other.bodyStart >= loop.bodyStart && other.bodyEnd <= loop.bodyEnd
      );
      if (containsInner) continue;
      emitJs(
        'dom-layout-thrashing-loop',
        loop.start,
        'Loop interleaves synchronous layout reads (getBoundingClientRect/offset*/getComputedStyle) with DOM style/class writes; batch all reads before writes.'
      );
    }
  }

  if (!TS_EXTS.has(ext)) return findings;

  // -------------------------------------------------------------------------
  // TypeScript RxJS & Angular Rules
  // -------------------------------------------------------------------------

  // Rule: rxjs-share-replay-no-refcount
  if (enabledRules.has('rxjs-share-replay-no-refcount') && !isSpec) {
    const srRe = /(?<![.\w$])shareReplay\s*\(/g;
    let m;
    while ((m = srRe.exec(codeOnly)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = findMatchingDelimiter(codeOnly, open, '(', ')');
      if (close === -1) continue;
      const argsText = codeOnly.slice(open + 1, close).trim();
      const hasRefCountTrue = /\{[\s\S]*\brefCount\s*:\s*true\b[\s\S]*\}/.test(argsText);
      if (!hasRefCountTrue) {
        emitJs(
          'rxjs-share-replay-no-refcount',
          m.index,
          'shareReplay() without { bufferSize: 1, refCount: true } keeps source subscriptions and cached payloads alive indefinitely; pass refCount: true or document a bounded cache with perf-allow.'
        );
      }
    }
  }

  // Extract @Component blocks (reused across multiple Angular rules)
  const components = isAngular ? extractComponentBlocks(content, codeOnly, noComments) : [];

  // Rule: angular-missing-onpush
  if (enabledRules.has('angular-missing-onpush') && !isSpec) {
    for (const comp of components) {
      if (!/\bChangeDetectionStrategy\.OnPush\b/.test(comp.metaCodeOnly)) {
        emitJs(
          'angular-missing-onpush',
          comp.decoratorStart,
          '@Component is missing changeDetection: ChangeDetectionStrategy.OnPush.'
        );
      }
    }
  }

  // Scan inline templates from @Component({ template: `...` })
  if (isAngular) {
    for (const comp of components) {
      if (comp.inlineTemplate !== null && comp.inlineTemplateOffset >= 0) {
        const basePos = offsetToLineCol(lineStarts, comp.inlineTemplateOffset);
        scanTemplateRules({
          filePath: relPath,
          template: comp.inlineTemplate,
          baseLine: basePos.line,
          isAngular: true,
          isHtmlFile: false,
          config,
          enabledRules,
          suppressions,
          addFinding
        });
      }
    }
  }

  // Rule: angular-impure-template-getter
  if (enabledRules.has('angular-impure-template-getter') && !isSpec) {
    for (const comp of components) {
      if (comp.classStart === -1 || comp.classEnd === -1) continue;

      let tplText = comp.inlineTemplate;
      if (tplText === null && comp.templateUrl) {
        if (typeof options.pairedTemplate === 'string') {
          tplText = options.pairedTemplate;
        } else {
          const baseDir = options.root && !isAbsolute(filePath)
            ? dirname(resolve(options.root, filePath))
            : dirname(filePath);
          const candidatePath = resolve(baseDir, comp.templateUrl);
          if (typeof options.readFile === 'function') {
            tplText = options.readFile(candidatePath);
          } else if (existsSync(candidatePath)) {
            try {
              tplText = readFileSync(candidatePath, 'utf8');
            } catch {
              tplText = null;
            }
          }
        }
      }
      if (!tplText) continue;

      const tplChunks = extractTemplateExpressionChunks(tplText);
      const tplExprCombined = tplChunks.map((c) => stripQuotedStringsInExpr(c.expr)).join('\n');
      if (!tplExprCombined.trim()) continue;

      const classBody = codeOnly.slice(comp.classStart, comp.classEnd + 1);
      const getterRe = /(?:^|[;\n{}])\s*(?:(?:public|protected|private|override)\s+)*get\s+([A-Za-z_$][\w$]*)\s*\(\s*\)/gm;
      let gm;
      while ((gm = getterRe.exec(classBody)) !== null) {
        const getterName = gm[1];
        const afterParen = comp.classStart + gm.index + gm[0].length;
        const openBrace = findGetterBodyBrace(codeOnly, afterParen);
        if (openBrace === -1 || openBrace >= comp.classEnd) continue;
        const closeBrace = findMatchingDelimiter(codeOnly, openBrace, '{', '}');
        if (closeBrace === -1) continue;

        const boundRe = new RegExp(`\\b${getterName}\\b`);
        if (!boundRe.test(tplExprCombined)) continue;

        const getterBody = codeOnly.slice(openBrace + 1, closeBrace);
        const hasAlloc = IMPURE_GETTER_ALLOC_RE.test(getterBody);
        const hasAsync = IMPURE_GETTER_ASYNC_RE.test(getterBody);
        if (hasAlloc || hasAsync) {
          const reason = hasAsync
            ? 'triggers async/HTTP/service work'
            : 'allocates new arrays/objects/instances';
          emitJs(
            'angular-impure-template-getter',
            comp.classStart + gm.index + gm[0].indexOf('get '),
            `Template-bound getter "${getterName}" ${reason} on every change detection check; replace with a computed() signal.`
          );
        }
      }
    }
  }

  // Rule: angular-high-freq-hostlistener (@HostListener in .ts)
  if (enabledRules.has('angular-high-freq-hostlistener') && !isSpec) {
    const hlRe = /@HostListener\s*\(\s*(['"])([^'"]+)\1/g;
    let m;
    while ((m = hlRe.exec(noComments)) !== null) {
      if (!codeOnly.startsWith('@HostListener', m.index)) continue;
      if (HIGH_FREQ_EVENTS_RE.test(m[2].trim())) {
        emitJs(
          'angular-high-freq-hostlistener',
          m.index,
          `@HostListener('${m[2]}') runs Angular change detection on high-frequency events; use addEventListener(..., { passive: true, signal }) outside Angular or throttle/rAF.`
        );
      }
    }
  }

  // Rule: angular-zone-polling-or-raf (auto-skipped when isZoneless === true)
  if (enabledRules.has('angular-zone-polling-or-raf') && !isSpec) {
    const isAngularClass = /@(?:Component|Directive|Injectable)\s*\(/.test(codeOnly);
    if (isAngularClass) {
      const safeSpans = [
        ...findCallSpans(codeOnly, /\.runOutsideAngular\s*\(/g),
        ...findCallSpans(codeOnly, /(?<![.\w$])afterNextRender\s*\(/g),
        ...findCallSpans(codeOnly, /(?<![.\w$])afterRender\s*\(/g)
      ];
      const zonePollRe = /\b(?:requestAnimationFrame\s*\(|setInterval\s*\(|new\s+(?:ResizeObserver|MutationObserver|IntersectionObserver)\s*\()/g;
      let m;
      while ((m = zonePollRe.exec(codeOnly)) !== null) {
        if (isOffsetInsideAnySpan(m.index, safeSpans)) continue;
        emitJs(
          'angular-zone-polling-or-raf',
          m.index,
          'Timer/rAF/Observer runs inside NgZone and triggers repeated full-tree change detection; wrap in ngZone.runOutsideAngular() or migrate to zoneless.'
        );
      }
    }
  }

  // Rule: rxjs-uncleaned-subscribe
  if (enabledRules.has('rxjs-uncleaned-subscribe') && !isSpec) {
    const rxCfg = config.rules['rxjs-uncleaned-subscribe'] || {};
    const decRe = /@(Component|Directive|Injectable)\s*\(/g;
    let dm;
    while ((dm = decRe.exec(codeOnly)) !== null) {
      const kind = dm[1];
      const parenOpen = dm.index + dm[0].length - 1;
      const parenClose = findMatchingDelimiter(codeOnly, parenOpen, '(', ')');
      if (parenClose === -1) continue;
      if (kind === 'Injectable') {
        const meta = noComments.slice(parenOpen, parenClose + 1);
        if (!rxCfg.scanRootServices && /providedIn\s*:\s*['"]root['"]/.test(meta)) {
          continue;
        }
      }
      const classStart = findClassBodyBrace(codeOnly, parenClose + 1);
      if (classStart === -1) continue;
      const classEnd = findMatchingDelimiter(codeOnly, classStart, '{', '}');
      if (classEnd === -1) continue;

      const classBody = codeOnly.slice(classStart, classEnd + 1);
      const hasUnsubscribeInClass = /\.unsubscribe\s*\(/.test(classBody);
      const subRe = /\.subscribe\s*\(/g;
      let sm;
      while ((sm = subRe.exec(classBody)) !== null) {
        // Walk backwards to statement start
        let stmtStart = sm.index;
        let depthParen = 0;
        let depthBrace = 0;
        let depthBracket = 0;
        let stoppedAtOpenParen = false;
        while (stmtStart > 0) {
          const ch = classBody[stmtStart - 1];
          if (ch === ')') depthParen++;
          else if (ch === '(') {
            if (depthParen === 0) {
              stoppedAtOpenParen = true;
              break;
            }
            depthParen--;
          } else if (ch === '}') depthBrace++;
          else if (ch === '{') {
            if (depthBrace === 0) break;
            depthBrace--;
          } else if (ch === ']') depthBracket++;
          else if (ch === '[') {
            if (depthBracket === 0) break;
            depthBracket--;
          } else if (ch === ';' && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
            break;
          }
          stmtStart--;
        }
        const stmtPrefix = classBody.slice(stmtStart, sm.index);

        const hasSafeOperator = /\b(?:takeUntilDestroyed|takeUntil|first|single)\s*\(|\btake\s*\(\s*1\s*\)/.test(stmtPrefix);
        if (hasSafeOperator) continue;

        const isAddedOrPushed =
          stoppedAtOpenParen &&
          /\.\s*(?:add|push)\s*$/.test(classBody.slice(0, stmtStart - 1));
        let hasTopLevelAssign = false;
        if (hasUnsubscribeInClass && !isAddedOrPushed) {
          let pDepth = 0;
          let bDepth = 0;
          let kDepth = 0;
          for (let idx = 0; idx < stmtPrefix.length; idx++) {
            const c = stmtPrefix[idx];
            if (c === '(') pDepth++;
            else if (c === ')') pDepth = Math.max(0, pDepth - 1);
            else if (c === '{') bDepth++;
            else if (c === '}') bDepth = Math.max(0, bDepth - 1);
            else if (c === '[') kDepth++;
            else if (c === ']') kDepth = Math.max(0, kDepth - 1);
            else if (c === '=' && pDepth === 0 && bDepth === 0 && kDepth === 0) {
              const prev = idx > 0 ? stmtPrefix[idx - 1] : '';
              const next = idx + 1 < stmtPrefix.length ? stmtPrefix[idx + 1] : '';
              if (next === '>' || next === '=' || prev === '=' || prev === '!' || prev === '<' || prev === '>') {
                continue;
              }
              hasTopLevelAssign = true;
              break;
            }
          }
        }
        const isAssignedToSub = hasUnsubscribeInClass && (isAddedOrPushed || hasTopLevelAssign);
        if (isAssignedToSub) continue;

        if (rxCfg.exemptHttpOneShot && /\bhttp\.(?:get|post|put|patch|delete|request)\s*(?:<[^>]*>)?\s*\(/.test(stmtPrefix)) {
          continue;
        }

        emitJs(
          'rxjs-uncleaned-subscribe',
          classStart + sm.index,
          'Uncleaned .subscribe() inside component/directive; pipe through takeUntilDestroyed(destroyRef) or manage and unsubscribe on destroy.'
        );
      }
    }
  }

  // Rules inside Angular effect(): angular-effect-router-navigate & angular-effect-signal-write
  if (isAngular && !isSpec && (enabledRules.has('angular-effect-router-navigate') || enabledRules.has('angular-effect-signal-write'))) {
    // Collect identifiers known to be Map/Set/Headers/URLSearchParams/FormData in this file
    const nonSignalVarNames = new Set();
    const nonSignalDeclRe = /\b(?:const|let|var|private|protected|public|readonly)\s+([A-Za-z_$][\w$]*)\s*(?::\s*(?:Map|Set|WeakMap|WeakSet|Headers|HttpHeaders|HttpParams|URLSearchParams|FormData)\b|[^=;]*=\s*new\s+(?:Map|Set|WeakMap|WeakSet|Headers|HttpHeaders|HttpParams|URLSearchParams|FormData)\b)/g;
    let nsm;
    while ((nsm = nonSignalDeclRe.exec(codeOnly)) !== null) {
      nonSignalVarNames.add(nsm[1]);
    }

    const effectSpans = findCallSpans(codeOnly, /(?<![.\w$])effect\s*\(/g);
    for (const span of effectSpans) {
      const effectBody = codeOnly.slice(span.openParen, span.closeParen + 1);
      const untrackedSpans = findCallSpans(effectBody, /(?<![.\w$])untracked\s*\(/g);

      // Rule: angular-effect-router-navigate (P0)
      if (enabledRules.has('angular-effect-router-navigate')) {
        const navRe = /\.(?:navigate|navigateByUrl)\s*\(/g;
        let nm;
        while ((nm = navRe.exec(effectBody)) !== null) {
          if (isOffsetInsideAnySpan(nm.index, untrackedSpans)) continue;
          const prefixBeforeNav = effectBody.slice(0, nm.index);
          if (URL_GUARD_RE.test(prefixBeforeNav)) continue;
          emitJs(
            'angular-effect-router-navigate',
            span.openParen + nm.index,
            'router.navigate()/navigateByUrl() inside effect() can trigger reactive navigation loops; guard against current router.url, wrap in untracked(), or move to an explicit event handler.'
          );
        }
      }

      // Rule: angular-effect-signal-write (P2)
      if (enabledRules.has('angular-effect-signal-write')) {
        const writeRe = /((?:this\.)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.(set|update)\s*\(/g;
        let wm;
        while ((wm = writeRe.exec(effectBody)) !== null) {
          const receiverChain = wm[1];
          const method = wm[2];
          const lastIdent = receiverChain.split('.').pop() || '';
          const lastLower = lastIdent.toLowerCase();

          if (NON_SIGNAL_SET_RECEIVERS.has(lastLower) || nonSignalVarNames.has(lastIdent)) {
            continue;
          }

          const openParen = wm.index + wm[0].length - 1;
          const closeParen = findMatchingDelimiter(effectBody, openParen, '(', ')');
          if (closeParen === -1) continue;
          const args = splitTopLevelArgs(effectBody.slice(openParen + 1, closeParen));

          // WritableSignal.set(val) and .update(fn) strictly take 1 argument;
          // Map.set(k, v), Headers.set(k, v), URLSearchParams.set(k, v) take 2+.
          if (args.length !== 1) continue;

          emitJs(
            'angular-effect-signal-write',
            span.openParen + wm.index,
            `Signal .${method}() inside effect() risks cascading reactivity; prefer derived computed() or linkedSignal().`
          );
        }
      }
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// Project File Discovery (Filesystem Walk + Git Diff Mode)
// ---------------------------------------------------------------------------

function walkFiles(dir, absRoot, excludeDirsSet, excludePatterns, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (excludeDirsSet.has(entry.name)) continue;
      walkFiles(full, absRoot, excludeDirsSet, excludePatterns, out);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (!SCANNABLE_EXTS.has(ext)) continue;
      const rel = toPosix(relative(absRoot, full));
      if (matchesAnyPattern(rel, excludePatterns)) continue;
      out.push(rel);
    }
  }
}

function getGitChangedFiles(absRoot, gitBase) {
  const files = new Set();
  const runGit = (args) => {
    const out = execFileSync('git', args, { cwd: absRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) files.add(toPosix(trimmed));
    }
  };

  if (gitBase) {
    try {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT', `${gitBase}...HEAD`]);
    } catch {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT', gitBase]);
    }
    try {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT', 'HEAD']);
    } catch {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT']);
    }
    runGit(['diff', '--relative', '--cached', '--name-only', '--diff-filter=ACMRT']);
    runGit(['ls-files', '--others', '--exclude-standard']);
  } else {
    try {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT', 'HEAD']);
    } catch {
      runGit(['diff', '--relative', '--name-only', '--diff-filter=ACMRT']);
    }
    runGit(['diff', '--relative', '--cached', '--name-only', '--diff-filter=ACMRT']);
    runGit(['ls-files', '--others', '--exclude-standard']);
  }

  return Array.from(files).sort();
}

function collectTargetFiles(absRoot, options, config) {
  const excludeDirsSet = new Set(config.excludeDirs);
  const excludePatterns = config.excludePatterns;

  if (options.git || options.gitBase) {
    const changed = getGitChangedFiles(absRoot, options.gitBase);
    return changed.filter((rel) => {
      const full = join(absRoot, rel);
      if (!existsSync(full)) return false;
      try {
        if (!statSync(full).isFile()) return false;
      } catch {
        return false;
      }
      if (!SCANNABLE_EXTS.has(extname(rel).toLowerCase())) return false;
      if (rel.split('/').slice(0, -1).some((seg) => excludeDirsSet.has(seg))) return false;
      if (matchesAnyPattern(rel, excludePatterns)) return false;
      if (options.paths && options.paths.length > 0) {
        const matchesPath = options.paths.some((p) => {
          const np = toPosix(p).replace(/\/+$/, '');
          return rel === np || rel.startsWith(np + '/');
        });
        if (!matchesPath) return false;
      }
      return true;
    });
  }

  const out = [];
  if (options.paths && options.paths.length > 0) {
    for (const rawPath of options.paths) {
      const full = resolve(absRoot, rawPath);
      if (!existsSync(full)) continue;
      const st = statSync(full);
      if (st.isDirectory()) {
        walkFiles(full, absRoot, excludeDirsSet, excludePatterns, out);
      } else if (st.isFile()) {
        const rel = toPosix(relative(absRoot, full));
        if (SCANNABLE_EXTS.has(extname(rel).toLowerCase()) && !matchesAnyPattern(rel, excludePatterns)) {
          out.push(rel);
        }
      }
    }
    return Array.from(new Set(out)).sort();
  }

  walkFiles(absRoot, absRoot, excludeDirsSet, excludePatterns, out);
  return out;
}

// ---------------------------------------------------------------------------
// Allowlist & Shrink-Only Baseline Engine
// ---------------------------------------------------------------------------

function loadAllowlist(filePath) {
  if (!filePath) return { entries: [], invalidEntries: [], error: null };
  if (!existsSync(filePath)) {
    return { entries: [], invalidEntries: [], error: `Allowlist file not found: ${filePath}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    return { entries: [], invalidEntries: [], error: `Invalid allowlist JSON (${filePath}): ${err.message}` };
  }
  const rawEntries = Array.isArray(parsed?.entries) ? parsed.entries : null;
  if (!rawEntries) {
    return { entries: [], invalidEntries: [], error: `Allowlist must contain an "entries" array: ${filePath}` };
  }

  const entries = [];
  const invalidEntries = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const e = rawEntries[i];
    const file = typeof e?.file === 'string' ? toPosix(e.file.trim()) : '';
    const rule = typeof e?.rule === 'string' ? e.rule.trim() : '';
    const reason = typeof e?.reason === 'string' ? e.reason.trim() : '';
    if (!file || !rule || reason.length < 15) {
      invalidEntries.push({
        index: i,
        file: file || '(missing)',
        rule: rule || '(missing)',
        reason,
        error: reason.length < 15 ? 'Allowlist entry reason must be at least 15 characters.' : 'Allowlist entry missing file or rule.'
      });
    } else {
      entries.push({ file, rule, reason, addedBy: e.addedBy || '' });
    }
  }
  return { entries, invalidEntries, error: null };
}

function loadBaseline(filePath) {
  if (!filePath) return { exists: false, entries: {}, error: null };
  if (!existsSync(filePath)) {
    return { exists: false, entries: {}, error: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    return { exists: true, entries: {}, error: `Invalid baseline JSON (${filePath}): ${err.message}` };
  }
  if (!parsed || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
    return { exists: true, entries: {}, error: `Baseline must contain an "entries" object: ${filePath}` };
  }
  const normalized = {};
  for (const [key, val] of Object.entries(parsed.entries)) {
    const [filePart, rulePart] = key.split('::');
    if (!filePart || !rulePart || typeof val !== 'number' || val < 0) continue;
    normalized[`${toPosix(filePart)}::${rulePart}`] = val;
  }
  return { exists: true, entries: normalized, error: null };
}

// ---------------------------------------------------------------------------
// Project Scanner (Exported Main API)
// ---------------------------------------------------------------------------

/**
 * Scan a frontend repository or path subset with stack detection, allowlist, and shrink-only baseline.
 * @param {object} [options]
 * @returns {object} Structured scan report matching schemaVersion: 1
 */
export function scanProject(options = {}) {
  const absRoot = resolve(options.root || '.');
  const displayRoot = options.root || '.';

  // Load config file if provided
  let userConfig = options.configObject || null;
  if (!userConfig && options.config) {
    const cfgPath = resolve(options.config);
    if (!existsSync(cfgPath)) {
      return {
        schemaVersion: 1,
        tool: 'perf-scan',
        root: displayRoot,
        error: `Config file not found: ${options.config}`,
        exitCode: 2
      };
    }
    try {
      userConfig = JSON.parse(readFileSync(cfgPath, 'utf8'));
    } catch (err) {
      return {
        schemaVersion: 1,
        tool: 'perf-scan',
        root: displayRoot,
        error: `Invalid config JSON (${options.config}): ${err.message}`,
        exitCode: 2
      };
    }
  }
  const config = mergeConfig(userConfig);

  // Validate --rules and --exclude-rules
  const allRuleIds = new Set(Object.keys(RULES));
  const includeRules = options.rules ? options.rules.filter(Boolean) : null;
  const excludeRules = options.excludeRules ? options.excludeRules.filter(Boolean) : [];
  for (const r of [...(includeRules || []), ...excludeRules]) {
    if (!allRuleIds.has(r)) {
      return {
        schemaVersion: 1,
        tool: 'perf-scan',
        root: displayRoot,
        error: `Unknown rule ID: ${r}`,
        exitCode: 2
      };
    }
  }

  // Validate --write-baseline requires --baseline and a full unfiltered scan
  if (options.writeBaseline && !options.baseline) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      error: '--write-baseline requires --baseline <file>.',
      exitCode: 2
    };
  }
  const hasPartialFileFilter = Boolean(options.git || options.gitBase || (options.paths && options.paths.length > 0));
  const hasRuleFilter = Boolean((includeRules && includeRules.length > 0) || excludeRules.length > 0);
  if (options.writeBaseline && (hasPartialFileFilter || hasRuleFilter)) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      error:
        '--write-baseline cannot be combined with partial or filtered scans (--git, --git-base, --paths, --rules, --exclude-rules); run a full scan to update the baseline.',
      exitCode: 2
    };
  }

  // Load allowlist
  const allowlistPath = options.allowlist ? resolve(options.allowlist) : null;
  const allowlist = loadAllowlist(allowlistPath);
  if (allowlist.error) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      error: allowlist.error,
      exitCode: 2
    };
  }

  // Load baseline
  const baselinePath = options.baseline ? resolve(options.baseline) : null;
  const baseline = loadBaseline(baselinePath);
  if (baseline.error) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      error: baseline.error,
      exitCode: 2
    };
  }
  if (baselinePath && !baseline.exists && !options.writeBaseline) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      error: `Baseline file not found: ${options.baseline}`,
      exitCode: 2
    };
  }

  // Phase 0: Stack detection
  const stack = options.stack || detectFrontendStack(absRoot);
  const frameworks = Array.isArray(stack.frameworks) ? stack.frameworks : [];
  const explicitlyNonAngular = frameworks.length > 0 && !frameworks.includes('angular') && !frameworks.includes('unknown');

  const skippedRules = [];
  const enabledRuleIds = new Set();
  const includeSet = includeRules ? new Set(includeRules) : null;
  const excludeSet = new Set(excludeRules);
  for (const rule of Object.values(RULES)) {
    if (includeSet && !includeSet.has(rule.id)) continue;
    if (excludeSet.has(rule.id)) continue;
    if (rule.angularOnly && explicitlyNonAngular) {
      skippedRules.push({ rule: rule.id, reason: 'non-angular-repo', skippedReason: 'non-angular-repo' });
    } else if (rule.zonelessAutoSkip && stack.isZoneless) {
      skippedRules.push({ rule: rule.id, reason: 'zoneless-app', skippedReason: 'zoneless-app' });
    } else {
      enabledRuleIds.add(rule.id);
    }
  }

  // Discover target files
  let targetFiles;
  try {
    targetFiles = collectTargetFiles(absRoot, options, config);
  } catch (err) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      stack,
      error: `Failed to enumerate target files: ${err.message}`,
      exitCode: 2
    };
  }

  const isPartialScan = Boolean(options.git || options.gitBase || (options.paths && options.paths.length > 0));
  const minFiles = options.minFiles ?? (isPartialScan ? 0 : 1);
  if (targetFiles.length < minFiles) {
    return {
      schemaVersion: 1,
      tool: 'perf-scan',
      root: displayRoot,
      stack,
      filesScanned: targetFiles.length,
      skippedRules,
      error: `Liveness canary failed: scanned ${targetFiles.length} file(s), fewer than --min-files ${minFiles}.`,
      exitCode: 2
    };
  }

  // Scan all files
  const allFindings = [];
  for (const rel of targetFiles) {
    const abs = join(absRoot, rel);
    let content;
    try {
      content = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const fileFindings = scanFileContent(rel, content, {
      stack,
      config,
      rules: includeRules,
      excludeRules,
      root: absRoot
    });
    allFindings.push(...fileFindings);
  }

  // Sort deterministically by file, line, column, rule
  allFindings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule)
  );

  // Apply evidence-backed allowlist
  const allowMap = new Map();
  const matchedAllowKeys = new Set();
  for (const entry of allowlist.entries) {
    allowMap.set(`${entry.file}::${entry.rule}`, entry);
  }

  for (const f of allFindings) {
    const key = `${f.file}::${f.rule}`;
    if (allowMap.has(key)) {
      f.status = 'allowlisted';
      matchedAllowKeys.add(key);
    }
  }

  // Detect stale allowlist entries (skip disabled rules and unscanned files in partial scans)
  const scannedFileSet = new Set(targetFiles);
  const staleAllowlist = [];
  for (const entry of allowlist.entries) {
    if (!enabledRuleIds.has(entry.rule)) continue;
    const key = `${entry.file}::${entry.rule}`;
    if (isPartialScan && !scannedFileSet.has(entry.file)) continue;
    if (!matchedAllowKeys.has(key)) {
      staleAllowlist.push(entry);
    }
  }

  // Count non-allowlisted findings per file::rule for baseline comparison/writing
  const currentCounts = new Map();
  const nonAllowByKey = new Map();
  for (const f of allFindings) {
    if (f.status === 'allowlisted') continue;
    const key = `${f.file}::${f.rule}`;
    currentCounts.set(key, (currentCounts.get(key) || 0) + 1);
    if (!nonAllowByKey.has(key)) nonAllowByKey.set(key, []);
    nonAllowByKey.get(key).push(f);
  }

  // Handle --write-baseline (shrink-only unless --force-raise)
  let baselineWritten = false;
  const baselineRaisedKeys = [];
  if (options.writeBaseline && baselinePath && allowlist.invalidEntries.length === 0) {
    if (baseline.exists && !options.forceRaise) {
      for (const [key, count] of currentCounts.entries()) {
        const prev = baseline.entries[key] ?? 0;
        if (count > prev) {
          baselineRaisedKeys.push({ key, previous: prev, current: count });
        }
      }
    }

    if (baselineRaisedKeys.length === 0) {
      const sortedEntries = {};
      const keys = Array.from(currentCounts.keys()).sort();
      for (const k of keys) {
        const c = currentCounts.get(k);
        if (c > 0) sortedEntries[k] = c;
      }
      const nextBaseline = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        entries: sortedEntries
      };
      mkdirSync(dirname(baselinePath), { recursive: true });
      writeFileSync(baselinePath, JSON.stringify(nextBaseline, null, 2) + '\n', 'utf8');
      baselineWritten = true;
      // Update in-memory baseline to newly written caps
      baseline.entries = sortedEntries;
      baseline.exists = true;
    }
  }

  // Apply baseline statuses
  const staleBaseline = [];
  if (baseline.exists) {
    for (const [key, list] of nonAllowByKey.entries()) {
      const cap = baseline.entries[key] ?? 0;
      for (let i = 0; i < list.length; i++) {
        if (i < cap) list[i].status = 'baselined';
        else list[i].status = 'active';
      }
      if (list.length < cap) {
        staleBaseline.push({ key, baseline: cap, current: list.length });
      }
    }
    for (const [key, cap] of Object.entries(baseline.entries)) {
      if (cap <= 0) continue;
      if (nonAllowByKey.has(key)) continue;
      const sepIdx = key.lastIndexOf('::');
      const filePart = sepIdx !== -1 ? key.slice(0, sepIdx) : key.split('::')[0];
      const rulePart = sepIdx !== -1 ? key.slice(sepIdx + 2) : key.split('::')[1];
      if (rulePart && !enabledRuleIds.has(rulePart)) continue;
      if (isPartialScan && !scannedFileSet.has(filePart)) continue;
      staleBaseline.push({ key, baseline: cap, current: 0 });
    }
  }

  // Summarize
  const bySeverity = { P0: 0, P1: 0, P2: 0, P3: 0 };
  let active = 0;
  let baselined = 0;
  let allowlisted = 0;
  for (const f of allFindings) {
    if (f.status === 'active') {
      active++;
      if (bySeverity[f.severity] !== undefined) bySeverity[f.severity]++;
    } else if (f.status === 'baselined') {
      baselined++;
    } else if (f.status === 'allowlisted') {
      allowlisted++;
    }
  }

  // Determine exit code
  const failOnKey = options.strict ? 'p3' : (options.failOn || 'p1').toLowerCase();
  const maxFailRank = FAIL_ON_RANK[failOnKey] ?? FAIL_ON_RANK.p1;

  let exitCode = 0;
  if (allowlist.invalidEntries.length > 0) {
    exitCode = 2;
  } else if (baselineRaisedKeys.length > 0) {
    exitCode = 1;
  } else if (failOnKey !== 'never') {
    const hasFailingFinding = allFindings.some(
      (f) => f.status === 'active' && (SEVERITY_RANK[f.severity] ?? 3) <= maxFailRank
    );
    if (hasFailingFinding || staleAllowlist.length > 0) {
      exitCode = 1;
    }
  }

  const report = {
    schemaVersion: 1,
    tool: 'perf-scan',
    root: displayRoot,
    stack,
    filesScanned: targetFiles.length,
    skippedRules,
    summary: {
      total: allFindings.length,
      active,
      baselined,
      allowlisted,
      staleBaselineEntries: staleBaseline.length,
      staleAllowlistEntries: staleAllowlist.length,
      invalidAllowlistEntries: allowlist.invalidEntries.length,
      bySeverity
    },
    findings: allFindings,
    exitCode
  };

  if (staleBaseline.length > 0) report.staleBaseline = staleBaseline;
  if (staleAllowlist.length > 0) report.staleAllowlist = staleAllowlist;
  if (allowlist.invalidEntries.length > 0) report.invalidAllowlist = allowlist.invalidEntries;
  if (options.writeBaseline) {
    report.baselineWritten = baselineWritten;
    if (baselineRaisedKeys.length > 0) {
      report.baselineRefused = {
        reason: 'Refused to raise baseline counts or add new >0 entries without --force-raise.',
        raisedKeys: baselineRaisedKeys
      };
    }
  }

  return report;
}

// ---------------------------------------------------------------------------
// CLI Argument Parser & Output Formatting
// ---------------------------------------------------------------------------

const HELP_TEXT = `Usage: node perf-scan.mjs [options]

Static Angular + Web frontend performance scanner (25 rules, zero dependencies).

Options:
  --root <dir>              Repo root to scan (default: cwd)
  --paths <csv>             Limit scan to comma-separated relative dirs/files
  --git                     Scan only git-modified/untracked files
  --git-base <ref>          Diff against git ref (e.g. origin/main)
  --config <file>           JSON config (lazy boundaries, rule thresholds, excludes)
  --baseline <file>         Shrink-only ratchet baseline JSON (count per file::rule)
  --write-baseline          Update baseline JSON (shrink-only unless --force-raise)
  --force-raise             Allow --write-baseline to raise counts or add new entries
  --allowlist <file>        Evidence-backed allowlist JSON ({ file, rule, reason, addedBy })
  --rules <csv>             Run only listed rule IDs
  --exclude-rules <csv>     Skip listed rule IDs
  --fail-on <level>         Exit 1 threshold: p0 | p1 | p2 | p3 | any | never (default: p1)
  --strict                  Equivalent to --fail-on p3 (any unbaselined finding fails)
  --min-files <n>           Liveness canary: exit 2 if fewer than <n> files scanned (default: 1)
  --json                    Emit structured JSON (schemaVersion: 1) to stdout
  --help                    Show this help message

Exit codes:
  0  Clean pass (or all findings within baseline/allowlist/threshold)
  1  Active findings exceed --fail-on, stale allowlist entries, or shrink-only baseline refusal
  2  Usage error, invalid config/JSON/allowlist, or --min-files liveness canary failure
`;

export function parseArgs(argv) {
  const opts = {
    root: '.',
    paths: null,
    git: false,
    gitBase: null,
    config: null,
    baseline: null,
    writeBaseline: false,
    forceRaise: false,
    allowlist: null,
    rules: null,
    excludeRules: null,
    failOn: 'p1',
    strict: false,
    minFiles: undefined,
    json: false,
    help: false,
    error: null
  };

  const requireValue = (flag, idx) => {
    if (idx + 1 >= argv.length || argv[idx + 1].startsWith('--')) {
      opts.error = `Flag ${flag} requires a value.`;
      return null;
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      return opts;
    } else if (arg === '--root') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.root = val;
      i++;
    } else if (arg === '--paths') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.paths = val.split(',').map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (arg === '--git') {
      opts.git = true;
    } else if (arg === '--git-base') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.gitBase = val;
      opts.git = true;
      i++;
    } else if (arg === '--config') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.config = val;
      i++;
    } else if (arg === '--baseline') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.baseline = val;
      i++;
    } else if (arg === '--write-baseline') {
      opts.writeBaseline = true;
    } else if (arg === '--force-raise') {
      opts.forceRaise = true;
    } else if (arg === '--allowlist') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.allowlist = val;
      i++;
    } else if (arg === '--rules') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.rules = val.split(',').map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (arg === '--exclude-rules') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      opts.excludeRules = val.split(',').map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (arg === '--fail-on') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      const lower = val.toLowerCase();
      if (!(lower in FAIL_ON_RANK)) {
        opts.error = `Invalid --fail-on value "${val}". Expected: p0 | p1 | p2 | p3 | any | never.`;
        return opts;
      }
      opts.failOn = lower;
      i++;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--min-files') {
      const val = requireValue(arg, i);
      if (val === null) return opts;
      const parsed = Number.parseInt(val, 10);
      if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== val) {
        opts.error = `Invalid --min-files value "${val}". Expected non-negative integer.`;
        return opts;
      }
      opts.minFiles = parsed;
      i++;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      opts.error = `Unknown argument: ${arg}`;
      return opts;
    }
  }

  return opts;
}

export function formatHumanOutput(report) {
  if (report.error) {
    return `perf-scan error: ${report.error}\n`;
  }
  const lines = [];
  const stackLabel = [
    ...(report.stack?.frameworks || []),
    report.stack?.angularVersion ? `v${report.stack.angularVersion}` : null,
    report.stack?.isZoneless ? 'zoneless' : null
  ].filter(Boolean).join(', ') || 'generic';

  lines.push(`perf-scan: ${report.filesScanned} file(s) scanned (${stackLabel})`);
  if (report.skippedRules?.length > 0) {
    lines.push(
      `Skipped rules: ${report.skippedRules.map((s) => `${s.rule} (${s.reason})`).join(', ')}`
    );
  }

  const s = report.summary;
  lines.push(
    `Summary: total=${s.total} active=${s.active} (P0=${s.bySeverity.P0}, P1=${s.bySeverity.P1}, P2=${s.bySeverity.P2}, P3=${s.bySeverity.P3}) baselined=${s.baselined} allowlisted=${s.allowlisted}`
  );

  if (report.baselineRefused) {
    lines.push(`ERROR: ${report.baselineRefused.reason}`);
    for (const r of report.baselineRefused.raisedKeys) {
      lines.push(`  - ${r.key}: ${r.previous} -> ${r.current}`);
    }
  } else if (report.baselineWritten) {
    lines.push('Baseline updated (shrink-only check passed).');
  }

  if (report.invalidAllowlist?.length > 0) {
    lines.push(`Invalid allowlist entries (${report.invalidAllowlist.length}):`);
    for (const e of report.invalidAllowlist) {
      lines.push(`  - [${e.index}] ${e.file}::${e.rule} - ${e.error}`);
    }
  }

  if (report.staleAllowlist?.length > 0) {
    lines.push(`Stale allowlist entries (${report.staleAllowlist.length}):`);
    for (const e of report.staleAllowlist) {
      lines.push(`  - ${e.file}::${e.rule} (0 matching findings; remove stale entry)`);
    }
  }

  if (s.staleBaselineEntries > 0) {
    lines.push(`Shrinkable baseline entries: ${s.staleBaselineEntries} (run --write-baseline to ratchet down)`);
  }

  const activeFindings = report.findings.filter((f) => f.status === 'active');
  if (activeFindings.length > 0) {
    lines.push('');
    for (const f of activeFindings) {
      lines.push(`[${f.severity}] ${f.file}:${f.line}:${f.column} (${f.rule})`);
      lines.push(`  ${f.message}`);
      if (f.snippet) lines.push(`  > ${f.snippet}`);
    }
  }

  return lines.join('\n') + '\n';
}

export function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    process.exitCode = 0;
  } else if (opts.error) {
    if (opts.json) {
      process.stdout.write(JSON.stringify({ schemaVersion: 1, tool: 'perf-scan', error: opts.error, exitCode: 2 }, null, 2) + '\n');
    } else {
      process.stderr.write(`perf-scan usage error: ${opts.error}\nRun with --help for usage.\n`);
    }
    process.exitCode = 2;
  } else {
    const report = scanProject(opts);
    if (opts.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    } else if (report.error) {
      process.stderr.write(formatHumanOutput(report));
    } else {
      process.stdout.write(formatHumanOutput(report));
    }
    process.exitCode = report.exitCode;
  }
}
