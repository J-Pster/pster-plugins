#!/usr/bin/env node
// Deterministic static UI slop & craft-floor linter for changed frontend files.
// Zero dependencies, no network, no browser required.
//
// Usage:
//   node ui-slop-check.mjs [--git] [--json] [--fail-on error|warning|never]
//                          [--radius 4,8,12] [--allow-gradients]
//                          [--snapshot <file>] [--compare-wiring <file>] [file ...]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_FILE_BYTES = 1024 * 1024;
const FRONTEND_FILE = /\.(?:css|scss|sass|html|jsx|tsx|js|ts|mjs|vue|svelte|astro)$/i;
const TEST_OR_FIXTURE = /(?:^|[\\/])(?:__tests__|__mocks__|fixtures|stories|storybook)(?:[\\/]|$)|\.(?:test|spec|stories)\.[a-z]+$/i;

const TAILWIND_RADIUS = {
  none: 0,
  sm: 2,
  '': 4,
  md: 6,
  lg: 8,
  xl: 12,
  '2xl': 16,
  '3xl': 24,
  full: 9999,
};

const NEUTRALS = new Set([
  'white',
  'black',
  'gray',
  'grey',
  'slate',
  'zinc',
  'neutral',
  'stone',
  'transparent',
  'current',
  'inherit',
]);

const INTENTS = [
  ['start', /^(?:get started|start(?: now| free)?|begin|let'?s go|try (?:it|now|free))$/],
  ['signup', /^(?:sign up|signup|create (?:an )?account|register|join(?: now| free)?)$/],
  ['login', /^(?:log ?in|sign ?in)$/],
  ['buy', /^(?:buy(?: now)?|purchase|checkout|check out|order now|pay(?: now)?)$/],
  ['more', /^(?:learn more|read more|see more|discover(?: more)?|find out more|explore)$/],
  ['next', /^(?:continue|next|proceed|go on)$/],
  ['save', /^(?:save|save changes|apply|update)$/],
  ['cancel', /^(?:cancel|dismiss|close|never mind)$/],
];

function location(content, index) {
  const before = content.slice(0, Math.max(0, index));
  const lines = before.split('\n');
  return { line: lines.length, column: lines.at(-1).length + 1 };
}

function finding(file, content, index, rule, severity, message) {
  return { file, ...location(content, index), rule, severity, message };
}

export function checkInertControls(file, content) {
  const patterns = [
    {
      regex: /href\s*=\s*["']#["']/g,
      message: 'Placeholder href="#" leaves this link without a real destination.',
    },
    {
      regex: /(?:onClick|onSubmit)\s*=\s*\{\s*(?:undefined|null|\(\s*\)\s*=>\s*(?:\{\s*\}|undefined|null))\s*\}/g,
      message: 'Empty or undefined click/submit handler creates an inert control.',
    },
    {
      regex: /<(?:button|a)\b[^>]*>[^<]*(?:TODO|coming soon|not implemented)[^<]*<\//gi,
      message: 'Visible interactive control is marked unfinished.',
    },
  ];
  return patterns.flatMap(({ regex, message }) =>
    [...content.matchAll(regex)].map((m) => finding(file, content, m.index, 'inert-control', 'error', message))
  );
}

export function checkViewportZoomLock(file, content) {
  const regex = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/gi;
  const out = [];
  for (const m of content.matchAll(regex)) {
    if (/user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0+)?(?:\D|$)/i.test(m[0])) {
      out.push(
        finding(
          file,
          content,
          m.index,
          'viewport-zoom-lock',
          'error',
          'Viewport meta disables pinch-zoom (user-scalable=no or maximum-scale=1); use >=16px inputs instead.'
        )
      );
    }
  }
  return out;
}

export function checkTransitionAll(file, content) {
  const out = [];
  for (const m of content.matchAll(/\btransition\s*:\s*all\b|\btransition-property\s*:\s*all\b/gi)) {
    out.push(
      finding(
        file,
        content,
        m.index,
        'transition-all',
        'error',
        'Avoid transition: all; list explicit compositor properties (transform, opacity, color).'
      )
    );
  }
  for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`][^"'`]*\btransition-all\b/g)) {
    out.push(
      finding(
        file,
        content,
        m.index,
        'transition-all',
        'error',
        'Avoid Tailwind transition-all; use transition-transform, transition-opacity or transition-colors.'
      )
    );
  }
  return out;
}

export function checkReducedMotionKill(file, content) {
  const regex = /(?:transition-duration|animation-duration)\s*:\s*0\.0+1m?s\s*!important/gi;
  return [...content.matchAll(regex)].map((m) =>
    finding(
      file,
      content,
      m.index,
      'reduced-motion-kill',
      'error',
      'Global 0.01ms !important kill breaks transitionend and removes useful feedback; degrade motion gently instead.'
    )
  );
}

export function checkPasteBlocking(file, content) {
  const regex = /onPaste\s*=\s*\{[^}]*preventDefault\s*\(\s*\)/g;
  return [...content.matchAll(regex)].map((m) =>
    finding(
      file,
      content,
      m.index,
      'paste-blocked',
      'error',
      'Never block paste on form inputs (breaks password managers and OTP workflows).'
    )
  );
}

export function checkOutlineRemoval(file, content) {
  const out = [];
  for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]*\boutline-none\b[^"'`]*)["'`]/g)) {
    if (!/focus-visible:|focus:ring|focus:outline/.test(m[1])) {
      out.push(
        finding(
          file,
          content,
          m.index,
          'focus-outline-removed',
          'warning',
          'outline-none without a visible focus-visible ring/outline replacement hurts keyboard accessibility.'
        )
      );
    }
  }
  return out;
}

export function checkScaleZero(file, content) {
  const out = [];
  for (const m of content.matchAll(/\bscale\(\s*0(?:\.0+)?\s*\)|(?:initial|exit)\s*[:=]\s*\{\{?\s*[^}]*\bscale\s*:\s*0(?:\.0+)?(?:\s*[,}])/g)) {
    out.push(
      finding(
        file,
        content,
        m.index,
        'scale-zero-entrance',
        'warning',
        'Avoid animating surfaces from scale(0); start from scale(0.92-0.97) + opacity: 0.'
      )
    );
  }
  return out;
}

export function checkMissingStates(file, content) {
  const dataDriven = /\b(?:fetch\s*\(|useQuery\s*\(|useSWR\s*\(|useLoaderData\s*\(|axios\.(?:get|post)\s*\()/m;
  if (!dataDriven.test(content) || !/<\w|return\s*\(/m.test(content)) return [];
  const lower = content.toLowerCase();
  const missing = [
    ['loading', /\b(?:loading|isloading|pending|ispending|skeleton|spinner)\b|(?:loading|skeleton|spinner)[a-z]/],
    ['empty', /\b(?:empty|isempty|no results|no items|no data)\b|emptystate|!\s*[a-z0-9_?.]+\.length\b|\.length\s*===?\s*0/],
    ['error', /\b(?:error|iserror|failed|failure)\b|catch\s*\(|error(?:banner|state|view|message|alert)/],
  ]
    .filter(([, marker]) => !marker.test(lower))
    .map(([name]) => name);
  if (!missing.length) return [];
  return [
    finding(
      file,
      content,
      content.search(dataDriven),
      'missing-ui-states',
      'warning',
      `Data-driven UI has no visible ${missing.join(', ')} state marker.`
    ),
  ];
}

export function checkGenericDashboard(file, content) {
  const lower = content.toLowerCase();
  const cues = [
    /\bdashboard\b/,
    /\b(?:grid-cols-[34]|repeat\s*\(\s*[34]\s*,)/,
    /\b(?:stat-card|metric-card|kpi-card)\b/,
    /\b(?:total revenue|active users|conversion rate|monthly recurring)\b/,
  ];
  if (cues.filter((cue) => cue.test(lower)).length < 3) return [];
  return [
    finding(
      file,
      content,
      lower.search(/dashboard|grid-cols-[34]|stat-card|metric-card|total revenue|active users|conversion rate/),
      'generic-dashboard-cues',
      'warning',
      'Combines multiple generic dashboard template cues; verify layout and metrics serve the real product task.'
    ),
  ];
}

export function checkEmojiInChrome(file, content) {
  const regex = /<(?:button|a|h[1-3]|nav|summary|label)\b[^>]*>[^<]*?\p{Extended_Pictographic}/gu;
  return [...content.matchAll(regex)].map((m) =>
    finding(file, content, m.index, 'emoji-in-chrome', 'warning', 'Emoji used in UI chrome; use the project icon set instead.')
  );
}

export function checkDecoration(file, content, { allowGradients = false } = {}) {
  const out = [];
  if (!allowGradients) {
    for (const m of content.matchAll(
      /\b(?:from|via|to)-(?:indigo|violet|purple|fuchsia)-\d{2,3}\b|linear-gradient\([^)]*(?:#(?:4f46e5|6366f1|7c3aed|8b5cf6|a855f7|c084fc)|indigo|violet|purple)[^)]*\)/gi
    )) {
      out.push(
        finding(file, content, m.index, 'default-gradient', 'warning', 'Purple/indigo gradient is an AI default, not a brand choice.')
      );
    }
    for (const m of content.matchAll(/\bbg-clip-text\b|-webkit-background-clip\s*:\s*text/gi)) {
      out.push(finding(file, content, m.index, 'gradient-text', 'warning', 'Gradient text is an AI-slop tell unless explicitly part of the brand.'));
    }
  }
  for (const m of content.matchAll(/\bSparkles?\b|✨|\bconfetti\b/gi)) {
    out.push(finding(file, content, m.index, 'sparkle-decoration', 'warning', 'Sparkle/confetti motif is an AI default decoration.'));
  }
  for (const m of content.matchAll(/\banimate-ping\b/g)) {
    out.push(finding(file, content, m.index, 'pulsing-dot', 'warning', 'Decorative animate-ping dot; keep only for real live-telemetry indicators.'));
  }
  for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]*\bborder-l-4\b[^"'`]*\brounded-(?:lg|xl|2xl)\b|[^"'`]*\brounded-(?:lg|xl|2xl)\b[^"'`]*\bborder-l-4\b)[^"'`]*["'`]/g)) {
    out.push(
      finding(
        file,
        content,
        m.index,
        'side-stripe-card',
        'warning',
        'Thick left accent stripe on a rounded card is an AI-default callout pattern.'
      )
    );
  }
  return out;
}

export function checkSlopCopy(file, content) {
  const out = [];
  const patterns = [
    {
      regex: /\b(?:Lorem ipsum|Acme Corp|John Doe|Jane Doe)\b/gi,
      rule: 'placeholder-copy',
      message: 'Generic placeholder copy detected; use realistic domain content.',
    },
    {
      regex: /\b(?:Priya\s+(?:Nair|Patel|Sharma)|(?:Amara|Chidi|Tunde)\s+Okafor|Elara\s+Vance|Kestrel\s+(?:Labs|AI|Studio)|Halcyon\s+(?:Labs|AI|Studio))\b/g,
      rule: 'ai-placeholder-cast',
      message: 'Overused AI default persona/brand name detected.',
    },
    {
      regex: />\s*[^<{]*(?:\bElevate your\b|\bSeamless(?:ly)?\b|\bSupercharge your\b|\bUnlock the power of\b)[^<{]*</gi,
      rule: 'slop-copy',
      message: 'Generic AI marketing cliché in visible UI copy.',
    },
  ];
  for (const { regex, rule, message } of patterns) {
    for (const m of content.matchAll(regex)) {
      out.push(finding(file, content, m.index, rule, 'warning', message));
    }
  }
  return out;
}

export function collectLabels(file, content) {
  const labels = [];
  for (const m of content.matchAll(/<(?:button|a|Button|Link)\b[^>]*>([^<{]{1,40})<\//g)) {
    const text = m[1].replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const intent = INTENTS.find(([, pattern]) => pattern.test(text))?.[0];
    if (intent) labels.push({ file, ...location(content, m.index), intent, text });
  }
  return labels;
}

export function duplicateLabelFindings(labels) {
  const byIntent = new Map();
  for (const label of labels) {
    byIntent.set(label.intent, [...(byIntent.get(label.intent) || []), label]);
  }
  return [...byIntent.values()].flatMap((group) => {
    const texts = [...new Set(group.map((l) => l.text))];
    if (texts.length < 2) return [];
    const first = group[0];
    return [
      {
        file: first.file,
        line: first.line,
        column: first.column,
        rule: 'duplicate-label',
        severity: 'warning',
        message: `One intent, multiple labels: ${texts.map((t) => `"${t}"`).join(', ')}. Standardize on one wording.`,
      },
    ];
  });
}

export function collectRadii(content) {
  const values = new Set();
  for (const m of content.matchAll(/\brounded(?:-(?:t|b|l|r|tl|tr|bl|br))?(?:-(none|sm|md|lg|xl|2xl|3xl|full))?\b/g)) {
    values.add(TAILWIND_RADIUS[m[1] || '']);
  }
  for (const m of content.matchAll(/border-radius\s*:\s*([0-9.]+)(px|rem)/g)) {
    values.add(m[2] === 'rem' ? Number(m[1]) * 16 : Number(m[1]));
  }
  return [...values].filter(Number.isFinite);
}

function hueFamily(hex) {
  const value = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1, 7);
  const [r, g, b] = [0, 2, 4].map((start) => Number.parseInt(value.slice(start, start + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 0.12 || max < 0.08) return null;
  const delta = max - min;
  const hue = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return Math.round((hue * 60) / 30) % 12;
}

export function collectAccentHues(content) {
  const families = new Set();
  // Strip inline SVG artwork so brand logos/illustrations do not inflate interface accent counts.
  const ui = content
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/\b(?:fill|stroke|stop-color|stopColor|flood-color)\s*[=:]\s*["']?#[0-9a-f]{3,8}/gi, ' ');
  for (const m of ui.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const family = hueFamily(m[0].toLowerCase());
    if (family !== null) families.add(`hue-${family}`);
  }
  for (const m of ui.matchAll(/\b(?:bg|text|border|from|to|ring)-([a-z]+)-(?:[4-7]00)\b/g)) {
    if (!NEUTRALS.has(m[1])) families.add(m[1]);
  }
  return [...families];
}

export function checkRawColors(file, content) {
  const patterns = [
    /(?:color|backgroundColor|borderColor)\s*:\s*["'`]\s*(?:#[0-9a-f]{3,8}|rgba?\(|hsla?\()/gi,
    /\b(?:bg|text|border)-(?:white|black|(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))\b/g,
  ];
  if (/\.(?:css|scss|sass)$/i.test(file)) {
    patterns.push(/\b(?:color|background|background-color|border-color)\s*:\s*(?:#[0-9a-f]{3,8}|rgba?\(|hsla?\()/gi);
  }
  const matches = patterns.flatMap((re) => [...content.matchAll(re)]);
  if (!matches.length) return [];
  const samples = [...new Set(matches.map((m) => m[0]))].slice(0, 4).join(', ');
  return [
    finding(
      file,
      content,
      matches[0].index,
      'raw-color-values',
      'info',
      `${matches.length} raw color value(s) (${samples}); verify against design tokens.`
    ),
  ];
}

const CSS_LIKE_FILE = /\.(?:css|scss|sass)$/i;
const MARKUP_STYLE_FILE = /\.(?:html|htm|vue|svelte|astro)$/i;
const MARKUP_LIKE_FILE = /\.(?:html|htm|jsx|tsx|vue|svelte|astro)$/i;

const NAMED_COLORS = {
  black: [0, 0, 0, 1],
  white: [1, 1, 1, 1],
  navy: [0, 0, 128 / 255, 1],
  darkblue: [0, 0, 139 / 255, 1],
  mediumblue: [0, 0, 205 / 255, 1],
  midnightblue: [25 / 255, 25 / 255, 112 / 255, 1],
  indigo: [75 / 255, 0, 130 / 255, 1],
  darkslateblue: [72 / 255, 61 / 255, 139 / 255, 1],
  darkslategray: [47 / 255, 79 / 255, 79 / 255, 1],
  darkslategrey: [47 / 255, 79 / 255, 79 / 255, 1],
  maroon: [128 / 255, 0, 0, 1],
  darkred: [139 / 255, 0, 0, 1],
  darkgreen: [0, 100 / 255, 0, 1],
  purple: [128 / 255, 0, 128 / 255, 1],
  rebeccapurple: [102 / 255, 51 / 255, 153 / 255, 1],
  saddlebrown: [139 / 255, 69 / 255, 19 / 255, 1],
  darkolivegreen: [85 / 255, 107 / 255, 47 / 255, 1],
  darkmagenta: [139 / 255, 0, 139 / 255, 1],
  darkcyan: [0, 139 / 255, 139 / 255, 1],
  teal: [0, 128 / 255, 128 / 255, 1],
  dimgray: [105 / 255, 105 / 255, 105 / 255, 1],
  dimgrey: [105 / 255, 105 / 255, 105 / 255, 1],
  slategray: [112 / 255, 128 / 255, 144 / 255, 1],
  slategrey: [112 / 255, 128 / 255, 144 / 255, 1],
};

function maskCssComments(text, allowLineComments = false) {
  const out = text.split('');
  let quote = '';
  let inUrl = false;
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i];
    const next = out[i + 1];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (!inUrl && text.slice(i, i + 4).toLowerCase() === 'url(') {
      inUrl = true;
      continue;
    }
    if (inUrl && ch === ')') {
      inUrl = false;
      continue;
    }
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < out.length && !(out[i] === '*' && out[i + 1] === '/')) {
        if (out[i] !== '\n') out[i] = ' ';
        i += 1;
      }
      if (i < out.length) {
        out[i] = ' ';
        if (out[i + 1] === '/') {
          out[i + 1] = ' ';
          i += 1;
        }
      }
      continue;
    }
    if (allowLineComments && !inUrl && ch === '/' && next === '/') {
      while (i < out.length && out[i] !== '\n') {
        out[i] = ' ';
        i += 1;
      }
    }
  }
  return out.join('');
}

function splitTopLevel(text, delimiter = ',') {
  const parts = [];
  let depth = 0;
  let bracket = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === delimiter && depth === 0 && bracket === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function combineSelectors(parentSelector, childSelector) {
  if (!parentSelector) return childSelector.trim();
  const parents = splitTopLevel(parentSelector).map((s) => s.trim()).filter(Boolean);
  const children = splitTopLevel(childSelector).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parents) {
    for (const c of children) {
      if (c.includes('&')) out.push(c.replaceAll('&', p));
      else out.push(`${p} ${c}`);
    }
  }
  return out.join(', ');
}

function parseCssBlock(masked, baseOffset = 0) {
  const rules = [];
  const stack = [{ kind: 'root', selector: '', media: '', isKeyframes: false, decls: [], parentDecls: [] }];
  let stmtStart = 0;
  let parenDepth = 0;
  let quote = '';

  const pushDecl = (frame, rawStart, rawEnd) => {
    const raw = masked.slice(rawStart, rawEnd);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) return;
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    const value = trimmed.slice(colon + 1).trim();
    if (!prop || !value) return;
    const leadingWs = raw.length - raw.trimStart().length;
    frame.decls.push({ prop, value, index: baseOffset + rawStart + leadingWs });
  };

  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (parenDepth > 0) continue;

    const top = stack[stack.length - 1];
    if (ch === ';') {
      if (top.kind === 'rule') pushDecl(top, stmtStart, i);
      stmtStart = i + 1;
    } else if (ch === '{') {
      const headerRaw = masked.slice(stmtStart, i);
      const header = headerRaw.replace(/\s+/g, ' ').trim();
      const leadingWs = headerRaw.length - headerRaw.trimStart().length;
      const headerIndex = baseOffset + stmtStart + leadingWs;
      if (header.startsWith('@')) {
        const isMedia = /^@media\b/i.test(header);
        const isKeyframes = /^@(?:-\w+-)?keyframes\b/i.test(header);
        const media = isMedia ? [top.media, header].filter(Boolean).join(' && ') : top.media;
        stack.push({
          kind: isKeyframes ? 'keyframes' : 'at',
          selector: top.selector,
          atRule: header,
          media,
          isKeyframes: top.isKeyframes || isKeyframes,
          index: headerIndex,
          decls: [],
          parentDecls: top.decls,
        });
      } else {
        const selector = top.isKeyframes ? header : combineSelectors(top.selector, header);
        const rule = {
          kind: 'rule',
          selector,
          media: top.media,
          isKeyframes: top.isKeyframes,
          index: headerIndex,
          decls: [],
          parentHasColor: top.decls.some((d) => d.prop === 'color') || top.parentDecls.some((d) => d.prop === 'color'),
          parentDecls: [...top.parentDecls, ...top.decls],
        };
        stack.push(rule);
        rules.push(rule);
      }
      stmtStart = i + 1;
    } else if (ch === '}') {
      if (top.kind === 'rule' && stmtStart < i) {
        pushDecl(top, stmtStart, i);
      }
      if (stack.length > 1) stack.pop();
      stmtStart = i + 1;
    }
  }
  return rules;
}

export function extractCssRules(file, content) {
  if (CSS_LIKE_FILE.test(file)) {
    const masked = maskCssComments(content, /\.(?:scss|sass)$/i.test(file));
    return parseCssBlock(masked, 0);
  }
  if (MARKUP_STYLE_FILE.test(file)) {
    const out = [];
    for (const m of content.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
      const bodyStart = m.index + m[0].indexOf(m[2]);
      const allowLineComments = /lang\s*=\s*["']s[ca]ss["']/i.test(m[1]);
      out.push(...parseCssBlock(maskCssComments(m[2], allowLineComments), bodyStart));
    }
    return out;
  }
  return [];
}

function collectCssCustomProps(rules) {
  const vars = {};
  for (const r of rules) {
    if (r.isKeyframes) continue;
    if (!/:root|html|body|\[data-theme|^\*$/i.test(r.selector)) continue;
    for (const d of r.decls) {
      if (d.prop.startsWith('--')) vars[d.prop] = d.value;
    }
  }
  return vars;
}

function resolveCssVars(value, localVars = {}, fileVars = {}, sharedVars = {}, depth = 0) {
  if (!value || depth > 4 || !value.includes('var(')) return value;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/g, (full, name, fallback) => {
    const resolved = localVars[name] ?? fileVars[name] ?? sharedVars[name];
    if (resolved != null) return resolveCssVars(resolved, localVars, fileVars, sharedVars, depth + 1);
    return fallback ? resolveCssVars(fallback.trim(), localVars, fileVars, sharedVars, depth + 1) : full;
  });
}

function parseBorderWidthPx(prop, value) {
  const v = value.replace(/!important/gi, '').trim().toLowerCase();
  if (!v || v.includes('var(')) return null;
  if (prop === 'border' || /^border-(?:top|right|bottom|left|block|inline)$/.test(prop)) {
    if (/^(?:none|0)$/.test(v)) return 0;
    const len = /(?:^|\s)(\d*\.?\d+)(px|rem|em)(?=\s|$)|\b(0)(?=\s|$)/.exec(v);
    if (len) {
      if (len[3] === '0') return 0;
      const n = Number(len[1]);
      return len[2] === 'px' ? n : n * 16;
    }
    if (/\bthin\b/.test(v)) return 1;
    if (/\bmedium\b/.test(v)) return 3;
    if (/\bthick\b/.test(v)) return 5;
    return null;
  }
  if (/^border(?:-(?:top|right|bottom|left|block|inline))?-width$/.test(prop)) {
    if (/^0$/.test(v)) return 0;
    const len = /^(\d*\.?\d+)(px|rem|em)$/.exec(v);
    if (len) return len[2] === 'px' ? Number(len[1]) : Number(len[1]) * 16;
    if (v === 'thin') return 1;
    if (v === 'medium') return 3;
    if (v === 'thick') return 5;
  }
  return null;
}

function borderChannel(prop) {
  const m = /^border-(top|right|bottom|left|block|inline)(?:-width)?$/.exec(prop);
  return m ? m[1] : 'all';
}

export function checkBorderWidthShift(file, content) {
  const out = [];
  const rules = extractCssRules(file, content);
  const baseWidths = new Map();
  const statePseudo = /:(?:hover|focus-visible|focus-within|focus)\b/g;

  for (const r of rules) {
    if (r.isKeyframes) continue;
    for (const rawSel of splitTopLevel(r.selector)) {
      const sel = rawSel.replace(/\s+/g, ' ').trim();
      if (!sel || statePseudo.test(sel)) {
        statePseudo.lastIndex = 0;
        continue;
      }
      statePseudo.lastIndex = 0;
      for (const d of r.decls) {
        const w = parseBorderWidthPx(d.prop, d.value);
        if (w == null) continue;
        const key = `${sel}|${borderChannel(d.prop)}`;
        if (!baseWidths.has(key)) baseWidths.set(key, new Set());
        baseWidths.get(key).add(w);
      }
    }
  }

  for (const r of rules) {
    if (r.isKeyframes) continue;
    for (const rawSel of splitTopLevel(r.selector)) {
      const sel = rawSel.replace(/\s+/g, ' ').trim();
      if (!statePseudo.test(sel)) {
        statePseudo.lastIndex = 0;
        continue;
      }
      statePseudo.lastIndex = 0;
      const baseSel = sel.replace(statePseudo, '').replace(/\s+/g, ' ').trim();
      for (const d of r.decls) {
        const w = parseBorderWidthPx(d.prop, d.value);
        if (w == null) continue;
        const channel = borderChannel(d.prop);
        const exactBase = baseWidths.get(`${baseSel}|${channel}`);
        const fallbackBase = channel !== 'all' ? baseWidths.get(`${baseSel}|all`) : null;
        const known = exactBase || fallbackBase;
        const isExplicitWidth = /-width$/.test(d.prop);
        if (known && ![...known].includes(w)) {
          const fromW = [...known][0];
          out.push(
            finding(
              file,
              content,
              d.index,
              'border-width-shift',
              'warning',
              `Changing border-width from ${fromW}px to ${w}px on "${sel}" causes layout jitter; keep border-width constant and change border-color or outline.`
            )
          );
        } else if (!known && isExplicitWidth) {
          out.push(
            finding(
              file,
              content,
              d.index,
              'border-width-shift',
              'warning',
              `Setting ${d.prop}: ${d.value} on "${sel}" can shift layout; keep border-width constant and use border-color or outline.`
            )
          );
        }
      }
    }
  }

  if (MARKUP_LIKE_FILE.test(file)) {
    const twWidth = (tok) => {
      if (tok === 'border') return 1;
      if (tok === 'border-0') return 0;
      const m = /^border-(2|4|8)$/.exec(tok);
      if (m) return Number(m[1]);
      const arb = /^border-\[(\d*\.?\d+)(px|rem)\]$/.exec(tok);
      if (arb) return arb[2] === 'px' ? Number(arb[1]) : Number(arb[1]) * 16;
      return null;
    };
    for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
      const tokens = m[1].split(/\s+/).filter(Boolean);
      let baseW = 0;
      for (const tok of tokens) {
        const w = twWidth(tok);
        if (w != null) baseW = w;
      }
      for (const tok of tokens) {
        const sm = /^(hover|focus|focus-visible|focus-within):(.+)$/.exec(tok);
        if (!sm) continue;
        const sw = twWidth(sm[2]);
        if (sw != null && sw !== baseW) {
          out.push(
            finding(
              file,
              content,
              m.index,
              'border-width-shift',
              'warning',
              `Utility "${tok}" changes border-width (${baseW}px -> ${sw}px) on state; use ring/outline or keep border-width constant.`
            )
          );
        }
      }
    }
  }
  return out;
}

function srgbToOklchL(r, g, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lr = lin(r);
  const lg = lin(g);
  const lb = lin(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

function hslToRgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
  };
  return [f(0), f(8), f(4)];
}

function parseColorLightness(raw) {
  if (!raw) return null;
  const v = raw.replace(/!important/gi, '').trim().toLowerCase();
  if (!v || v === 'transparent' || v === 'none' || v === 'inherit' || v === 'currentcolor') return null;
  if (NAMED_COLORS[v]) {
    const [r, g, b, alpha] = NAMED_COLORS[v];
    return { L: srgbToOklchL(r, g, b), alpha };
  }
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    const h = hex[1];
    const exp = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
    const r = Number.parseInt(exp.slice(0, 2), 16) / 255;
    const g = Number.parseInt(exp.slice(2, 4), 16) / 255;
    const b = Number.parseInt(exp.slice(4, 6), 16) / 255;
    const alpha = exp.length === 8 ? Number.parseInt(exp.slice(6, 8), 16) / 255 : 1;
    return { L: srgbToOklchL(r, g, b), alpha };
  }
  const oklch = /^oklch\(\s*([\d.]+%?)\s+[\d.]+\s+[\d.]+(?:deg|rad|turn)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (oklch) {
    const L = oklch[1].endsWith('%') ? Number.parseFloat(oklch[1]) / 100 : Number.parseFloat(oklch[1]);
    const alpha = oklch[2] ? (oklch[2].endsWith('%') ? Number.parseFloat(oklch[2]) / 100 : Number.parseFloat(oklch[2])) : 1;
    return Number.isFinite(L) && Number.isFinite(alpha) ? { L, alpha } : null;
  }
  const rgb = /^rgba?\(\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (rgb) {
    const ch = (s) => (s.endsWith('%') ? Number.parseFloat(s) / 100 : Number.parseFloat(s) / 255);
    const alpha = rgb[4] ? (rgb[4].endsWith('%') ? Number.parseFloat(rgb[4]) / 100 : Number.parseFloat(rgb[4])) : 1;
    return { L: srgbToOklchL(ch(rgb[1]), ch(rgb[2]), ch(rgb[3])), alpha };
  }
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (hsl) {
    const [r, g, b] = hslToRgb(Number.parseFloat(hsl[1]), Number.parseFloat(hsl[2]) / 100, Number.parseFloat(hsl[3]) / 100);
    const alpha = hsl[4] ? (hsl[4].endsWith('%') ? Number.parseFloat(hsl[4]) / 100 : Number.parseFloat(hsl[4])) : 1;
    return { L: srgbToOklchL(r, g, b), alpha };
  }
  return null;
}

export function checkDarkSurfaceMissingColor(file, content, sharedVars = {}) {
  const out = [];
  const rules = extractCssRules(file, content);
  const fileVars = collectCssCustomProps(rules);
  const skipSelector = /:(?:hover|focus|active|disabled|checked)|::|(?:overlay|backdrop|scrim|divider|skeleton|scrollbar|dot|hr)\b/i;

  for (const r of rules) {
    if (r.isKeyframes || skipSelector.test(r.selector)) continue;
    const localVars = {};
    for (const d of r.decls) {
      if (d.prop.startsWith('--')) localVars[d.prop] = d.value;
    }
    const bgDecl =
      r.decls.find((d) => d.prop === 'background-color') ||
      r.decls.find((d) => d.prop === 'background' && !/gradient|url\(/i.test(d.value));
    if (!bgDecl) continue;
    const resolved = resolveCssVars(bgDecl.value, localVars, fileVars, sharedVars);
    const color = parseColorLightness(resolved);
    if (!color || color.alpha < 0.8 || color.L >= 0.5) continue;
    const hasColor = r.decls.some((d) => d.prop === 'color') || r.parentHasColor;
    if (!hasColor) {
      out.push(
        finding(
          file,
          content,
          bgDecl.index,
          'dark-surface-missing-color',
          'warning',
          `Dark background (${bgDecl.value}) on "${r.selector}" sets no explicit color; declare a light text color in the same rule.`
        )
      );
    }
  }

  for (const m of content.matchAll(/style\s*=\s*\{\{([^}]+)\}\}/g)) {
    const body = m[1];
    const bgM = /\bbackground(?:Color)?\s*:\s*["']([^"']+)["']/.exec(body);
    if (!bgM) continue;
    const color = parseColorLightness(bgM[1]);
    if (color && color.alpha >= 0.8 && color.L < 0.5 && !/\bcolor\s*:/.test(body)) {
      out.push(
        finding(
          file,
          content,
          m.index,
          'dark-surface-missing-color',
          'warning',
          `Dark inline background (${bgM[1]}) sets no explicit color; declare a contrasting text color.`
        )
      );
    }
  }
  return out;
}

export function checkStickyTopCollisions(file, content) {
  const out = [];
  const rules = extractCssRules(file, content);
  const byMedia = new Map();
  const isTopZero = (val) => /^(?:0(?:px|rem|em|%)?|-1px)$/.test(val.replace(/!important/gi, '').trim());

  for (const r of rules) {
    if (r.isKeyframes || /\bprint\b/i.test(r.media)) continue;
    const stickyDecl = r.decls.find((d) => d.prop === 'position' && /^(?:-webkit-)?sticky$/i.test(d.value.trim()));
    const topDecl = r.decls.find((d) => (d.prop === 'top' || d.prop === 'inset-block-start') && isTopZero(d.value));
    if (!stickyDecl || !topDecl) continue;
    const mediaKey = r.media || 'default';
    if (!byMedia.has(mediaKey)) byMedia.set(mediaKey, new Map());
    const bucket = byMedia.get(mediaKey);
    const normSel = r.selector.replace(/^\[data-theme[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim();
    if (!bucket.has(normSel)) bucket.set(normSel, { selector: r.selector, index: stickyDecl.index });
  }

  for (const bucket of byMedia.values()) {
    const entries = [...bucket.values()];
    if (entries.length >= 2) {
      out.push(
        finding(
          file,
          content,
          entries[1].index,
          'sticky-top-collision',
          'warning',
          `Multiple position: sticky top: 0 elements (${entries[0].selector} + ${entries[1].selector}) collide on scroll; offset the second sticky top.`
        )
      );
    }
  }

  if (MARKUP_LIKE_FILE.test(file)) {
    const stickyTags = [];
    for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
      const tokens = m[1].split(/\s+/);
      if (tokens.includes('sticky') && tokens.includes('top-0')) {
        stickyTags.push(m.index);
      }
    }
    if (stickyTags.length >= 2) {
      out.push(
        finding(
          file,
          content,
          stickyTags[1],
          'sticky-top-collision',
          'warning',
          `Multiple sticky top-0 elements (${stickyTags.length}) in the same template can overlap on scroll; offset the secondary sticky bar.`
        )
      );
    }
  }
  return out;
}

function stripBalancedCall(value, fnNamesRegex) {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const rest = value.slice(i);
    const m = fnNamesRegex.exec(rest);
    if (m && m.index === 0) {
      let depth = 0;
      let j = m[0].length - 1;
      for (; j < rest.length; j += 1) {
        if (rest[j] === '(') depth += 1;
        else if (rest[j] === ')') {
          depth -= 1;
          if (depth === 0) {
            j += 1;
            break;
          }
        }
      }
      out += ' FN ';
      i += j;
      continue;
    }
    out += value[i];
    i += 1;
  }
  return out;
}

export function checkBareGridFr(file, content) {
  const out = [];
  const rules = extractCssRules(file, content);
  const safeCalls = /^(?:minmax|var|calc|min|max|clamp|fit-content)\(/i;

  const findBareFr = (rawValue) => {
    const stripped = stripBalancedCall(rawValue, safeCalls);
    return /(?<![\w.-])\d*\.?\d+fr\b/.exec(stripped);
  };

  for (const r of rules) {
    if (r.isKeyframes) continue;
    for (const d of r.decls) {
      if (d.prop !== 'grid-template-columns' && d.prop !== 'grid-template') continue;
      const colPart = d.prop === 'grid-template' ? d.value.split('/')[1] || '' : d.value;
      const bare = findBareFr(colPart);
      if (bare) {
        out.push(
          finding(
            file,
            content,
            d.index,
            'grid-bare-fr',
            'warning',
            `Bare "${bare[0]}" track in ${d.prop} on "${r.selector}" can blow out with long text or media; prefer minmax(0, ${bare[0]}).`
          )
        );
      }
    }
  }

  for (const m of content.matchAll(/\bgridTemplateColumns\s*:\s*["'`]([^"'`]+)["'`]/g)) {
    const bare = findBareFr(m[1]);
    if (bare) {
      out.push(
        finding(
          file,
          content,
          m.index,
          'grid-bare-fr',
          'warning',
          `Bare "${bare[0]}" track in gridTemplateColumns can blow out; prefer minmax(0, ${bare[0]}).`
        )
      );
    }
  }

  if (MARKUP_LIKE_FILE.test(file)) {
    for (const m of content.matchAll(/\bgrid-cols-\[([^\]]+)\]/g)) {
      const bare = findBareFr(m[1].replaceAll('_', ' '));
      if (bare) {
        out.push(
          finding(
            file,
            content,
            m.index,
            'grid-bare-fr',
            'warning',
            `Bare "${bare[0]}" track in "${m[0]}" can blow out; prefer minmax(0,${bare[0]}).`
          )
        );
      }
    }
  }
  return out;
}

export function checkHorizontalOverflowTraps(file, content) {
  const out = [];
  const rules = extractCssRules(file, content);

  for (const r of rules) {
    if (r.isKeyframes) continue;
    const isRootBox = /(?:^|[\s,])(?:html|body)(?:$|[\s,:])/i.test(r.selector);
    for (const d of r.decls) {
      if ((d.prop === 'width' || d.prop === 'min-width') && /(?:^|[^\w.-])100vw\b/i.test(d.value)) {
        out.push(
          finding(
            file,
            content,
            d.index,
            'horizontal-overflow-trap',
            'warning',
            `${d.prop}: ${d.value} on "${r.selector}" includes vertical scrollbar width and causes horizontal overflow; use 100%.`
          )
        );
      }
      if ((d.prop === 'overflow-x' || (isRootBox && d.prop === 'overflow')) && /\bhidden\b/i.test(d.value)) {
        out.push(
          finding(
            file,
            content,
            d.index,
            'horizontal-overflow-trap',
            'warning',
            `${d.prop}: hidden on "${r.selector}" silently breaks position: sticky and masks overflow; use overflow-x: clip.`
          )
        );
      }
    }
  }

  if (MARKUP_LIKE_FILE.test(file)) {
    for (const m of content.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
      const classes = m[1];
      if (/\b(?:w-screen|min-w-screen)\b/.test(classes)) {
        out.push(
          finding(
            file,
            content,
            m.index,
            'horizontal-overflow-trap',
            'warning',
            'w-screen / min-w-screen (100vw) includes scrollbar width and causes horizontal overflow; use w-full.'
          )
        );
      }
      if (/\boverflow-x-hidden\b/.test(classes)) {
        out.push(
          finding(
            file,
            content,
            m.index,
            'horizontal-overflow-trap',
            'warning',
            'overflow-x-hidden breaks position: sticky descendants; use overflow-x-clip instead.'
          )
        );
      }
    }
  }
  return out;
}

export function checkMissingReducedMotion(file, content) {
  const rules = extractCssRules(file, content);
  const hasReducedMotionGuard =
    /\bprefers-reduced-motion\b/i.test(content) || /\bmotion-(?:reduce|safe):/.test(content);
  if (hasReducedMotionGuard) return [];

  let firstMotionIndex = -1;
  for (const r of rules) {
    if (r.isKeyframes && /^@(?:-\w+-)?keyframes\b/i.test(r.atRule || '')) {
      firstMotionIndex = r.index;
      break;
    }
    for (const d of r.decls) {
      if ((d.prop === 'animation' || d.prop === 'animation-name') && !/^(?:none|initial|unset|inherit)$/i.test(d.value.trim())) {
        firstMotionIndex = d.index;
        break;
      }
      if (
        (d.prop === 'transition' || d.prop === 'transition-property') &&
        /\b(?:transform|translate|scale|rotate|all)\b/i.test(d.value)
      ) {
        firstMotionIndex = d.index;
        break;
      }
    }
    if (firstMotionIndex >= 0) break;
  }

  if (firstMotionIndex < 0 && MARKUP_LIKE_FILE.test(file)) {
    const twMotion = content.match(/(?:class|className)\s*=\s*["'`][^"'`]*\b(?:animate-(?!none\b)[a-z0-9-]+|transition-transform)\b/);
    if (twMotion) firstMotionIndex = twMotion.index;
  }

  if (firstMotionIndex < 0) return [];
  return [
    finding(
      file,
      content,
      firstMotionIndex,
      'missing-reduced-motion',
      'warning',
      'Animations or transform transitions have no prefers-reduced-motion (or motion-reduce:) fallback in this file.'
    ),
  ];
}

const WIRING_SQUASH = (t) => t.replace(/\s+/g, ' ').trim();
const WIRING_FILE = /\.(?:html|htm|jsx|tsx|vue|svelte|astro|ts|js)$/i;

export function extractWiring(file, content) {
  const body = content
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const links = new Set();
  const handlers = new Set();
  const fields = new Set();
  const buttons = new Set();
  const testHooks = new Set();
  const ids = new Set();

  const attrVal = String.raw`("[^"]*"|'[^']*'|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})`;

  for (const m of body.matchAll(
    new RegExp(String.raw`(?<![\w-])(on[A-Z]\w*|on:[\w|]+|\((?:click|ngSubmit|submit|change|input|keydown|keyup|blur|focus)\)|@[a-z][\w.:-]*|v-on:[\w.:-]+|on(?:click|submit|change|input|keydown|keyup|blur|focus))\s*=\s*` + attrVal, 'g')
  )) {
    handlers.add(`${m[1]}=${WIRING_SQUASH(m[2])}`);
  }

  for (const m of body.matchAll(
    new RegExp(String.raw`(?<![\w:-])(?:href|to|routerLink|\[routerLink\]|action)\s*=\s*` + attrVal, 'g')
  )) {
    const ctx = body.slice(Math.max(0, m.index - 400), m.index);
    const tag = (/<([A-Za-z][\w.-]*)[^<]*$/.exec(ctx) || [])[1] || '';
    if (/^(?:link|base|use|image|script|style)$/i.test(tag)) continue;
    const v = WIRING_SQUASH(m[1]).replace(/^["']|["']$/g, '').replace(/^\.\//, '');
    if (v && v !== '#') links.add(v);
  }

  for (const m of body.matchAll(/(?<![\w-])name\s*=\s*["']([^"']+)["']/g)) {
    const ctx = body.slice(Math.max(0, m.index - 400), m.index);
    const tag = (/<([A-Za-z][\w.-]*)[^<]*$/.exec(ctx) || [])[1] || '';
    if (!/^(?:meta|slot|iframe|param|a|map|object|link)$/i.test(tag)) fields.add(m[1]);
  }
  for (const m of body.matchAll(/(?:\[?formControlName\]?|\[\(ngModel\)\])\s*=\s*["']([^"']+)["']/g)) {
    fields.add(m[1].replace(/^['"]|['"]$/g, ''));
  }
  for (const m of body.matchAll(/\bregister\(\s*["']([\w.-]+)["']/g)) {
    fields.add(m[1]);
  }

  for (const m of body.matchAll(
    new RegExp(String.raw`(?:\[attr\.)?data-(?:testid|test|cy|qa)\b\]?\s*=\s*` + attrVal, 'g')
  )) {
    testHooks.add(WIRING_SQUASH(m[1]).replace(/^["']|["']$/g, ''));
  }

  for (const m of body.matchAll(/(?<![\w-])id\s*=\s*["']([^"'{}\s]+)["']/g)) {
    if (!/^(?::|radix-|headlessui-|react-aria)/.test(m[1])) ids.add(m[1]);
  }

  for (const m of body.matchAll(/<button\b([^>]*)>([\s\S]{0,120}?)<\/button>/gi)) {
    const attrs = m[1];
    const idM = /(?<![\w-])id\s*=\s*["']([^"']+)["']/.exec(attrs);
    const tidM = /data-(?:testid|test|cy|qa)\s*=\s*["']([^"']+)["']/.exec(attrs);
    const nameM = /(?<![\w-])name\s*=\s*["']([^"']+)["']/.exec(attrs);
    const typeM = /(?<![\w-])type\s*=\s*["']([^"']+)["']/.exec(attrs);
    const text = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const key = idM
      ? `button#${idM[1]}`
      : tidM
        ? `button[data-testid=${tidM[1]}]`
        : nameM
          ? `button[name=${nameM[1]}]`
          : `button${typeM ? `[type=${typeM[1]}]` : ''}${text ? `:${text.slice(0, 32)}` : ''}`;
    buttons.add(key);
  }

  return {
    file,
    links: [...links].sort(),
    handlers: [...handlers].sort(),
    fields: [...fields].sort(),
    buttons: [...buttons].sort(),
    testHooks: [...testHooks].sort(),
    ids: [...ids].sort(),
  };
}

function unionWiringMaps(fileEntries) {
  const out = { links: new Set(), handlers: new Set(), fields: new Set(), buttons: new Set(), testHooks: new Set(), ids: new Set() };
  for (const entry of Object.values(fileEntries)) {
    for (const k of Object.keys(out)) {
      for (const v of entry[k] || []) out[k].add(v);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, set]) => [k, [...set].sort()]));
}

export function buildWiringSnapshot(files) {
  const byFile = {};
  for (const file of files) {
    if (!WIRING_FILE.test(file) || TEST_OR_FIXTURE.test(file)) continue;
    let content;
    try {
      if (statSync(file).size > MAX_FILE_BYTES) continue;
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const w = extractWiring(file, content);
    byFile[file] = {
      links: w.links,
      handlers: w.handlers,
      fields: w.fields,
      buttons: w.buttons,
      testHooks: w.testHooks,
      ids: w.ids,
    };
  }
  return { version: 1, createdAt: new Date().toISOString(), files: byFile, wiring: unionWiringMaps(byFile) };
}

export function compareWiring(beforeSnap, afterSnap) {
  const beforeFiles = beforeSnap?.files || {};
  const afterFiles = afterSnap?.files || {};
  const sharedKeys = Object.keys(beforeFiles).filter((f) => f in afterFiles);
  const beforePool = sharedKeys.length && Object.keys(afterFiles).length === sharedKeys.length
    ? unionWiringMaps(Object.fromEntries(sharedKeys.map((k) => [k, beforeFiles[k]])))
    : beforeSnap?.wiring || unionWiringMaps(beforeFiles);
  const afterPool = afterSnap?.wiring || unionWiringMaps(afterFiles);

  const findings = [];
  const summary = {};
  const categories = [
    ['links', 'error'],
    ['handlers', 'error'],
    ['fields', 'error'],
    ['buttons', 'error'],
    ['testHooks', 'error'],
    ['ids', 'warning'],
  ];

  for (const [cat, severity] of categories) {
    const prev = beforePool[cat] || [];
    const currSet = new Set(afterPool[cat] || []);
    const dropped = prev.filter((item) => !currSet.has(item));
    summary[cat] = { before: prev.length, kept: prev.length - dropped.length, dropped };
    if (dropped.length) {
      findings.push({
        file: '(wiring)',
        line: 0,
        column: 0,
        rule: 'dropped-wiring',
        severity,
        message: `Dropped ${cat} since snapshot: ${dropped.slice(0, 6).join(', ')}${dropped.length > 6 ? ` (+${dropped.length - 6} more)` : ''}.`,
      });
    }
  }
  return { findings, summary };
}

function expandTargets(rawPaths) {
  const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.angular']);
  const out = [];
  const walk = (p) => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const name of readdirSync(p)) {
        if (SKIP.has(name)) continue;
        walk(`${p}/${name}`);
      }
    } else if (st.isFile()) {
      out.push(p);
    }
  };
  for (const p of rawPaths) walk(p);
  return [...new Set(out)];
}

export function scanFiles(files, options = {}) {
  const expanded = expandTargets(files);
  const findings = [];
  const labels = [];
  const radii = new Set();
  const hues = new Set();
  const scanned = [];
  const sharedVars = {};

  for (const file of expanded) {
    if (!CSS_LIKE_FILE.test(file) && !MARKUP_STYLE_FILE.test(file)) continue;
    try {
      if (statSync(file).size > MAX_FILE_BYTES) continue;
      Object.assign(sharedVars, collectCssCustomProps(extractCssRules(file, readFileSync(file, 'utf8'))));
    } catch {}
  }

  for (const file of expanded) {
    if (!FRONTEND_FILE.test(file) || TEST_OR_FIXTURE.test(file)) continue;
    let content;
    try {
      if (statSync(file).size > MAX_FILE_BYTES) continue;
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    scanned.push(file);
    findings.push(
      ...checkInertControls(file, content),
      ...checkViewportZoomLock(file, content),
      ...checkTransitionAll(file, content),
      ...checkReducedMotionKill(file, content),
      ...checkPasteBlocking(file, content),
      ...checkOutlineRemoval(file, content),
      ...checkScaleZero(file, content),
      ...checkMissingStates(file, content),
      ...checkGenericDashboard(file, content),
      ...checkEmojiInChrome(file, content),
      ...checkDecoration(file, content, options),
      ...checkSlopCopy(file, content),
      ...checkRawColors(file, content),
      ...checkBorderWidthShift(file, content),
      ...checkDarkSurfaceMissingColor(file, content, sharedVars),
      ...checkStickyTopCollisions(file, content),
      ...checkBareGridFr(file, content),
      ...checkHorizontalOverflowTraps(file, content),
      ...checkMissingReducedMotion(file, content)
    );
    labels.push(...collectLabels(file, content));
    for (const r of collectRadii(content)) radii.add(r);
    for (const h of collectAccentHues(content)) hues.add(h);
  }

  findings.push(...duplicateLabelFindings(labels));

  const scale = options.radiusScale || [];
  const offScale = scale.length ? [...radii].filter((v) => v !== 9999 && !scale.includes(v)) : [];
  if (offScale.length) {
    findings.push({
      file: '(all)',
      line: 0,
      column: 0,
      rule: 'radius-off-scale',
      severity: 'warning',
      message: `Corner radii outside stated scale (${scale.join(',')}px): ${offScale.join(', ')}px.`,
    });
  }

  let wiring = null;
  if (options.compareWiring) {
    const beforeSnap = JSON.parse(readFileSync(options.compareWiring, 'utf8'));
    const afterSnap = buildWiringSnapshot(scanned);
    const cmp = compareWiring(beforeSnap, afterSnap);
    findings.push(...cmp.findings);
    wiring = cmp.summary;
  }

  const counts = {
    scannedFiles: scanned.length,
    accentHues: [...hues],
    radii: [...radii].sort((a, b) => a - b),
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
  };
  return { findings, counts, ...(wiring ? { wiring } : {}) };
}

function discoverGitFiles() {
  const runGit = (args) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  const set = new Set([
    ...runGit(['diff', '--name-only', '--diff-filter=ACMR']),
    ...runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR']),
    ...runGit(['ls-files', '--others', '--exclude-standard']),
  ]);
  return [...set].filter((f) => existsSync(f));
}

function parseArgs(argv) {
  const options = {
    git: false,
    json: false,
    failOn: 'error',
    radiusScale: [],
    allowGradients: false,
    snapshot: null,
    compareWiring: null,
  };
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--git') options.git = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--allow-gradients') options.allowGradients = true;
    else if (arg === '--fail-on') options.failOn = argv[++i];
    else if (arg === '--snapshot') options.snapshot = argv[++i];
    else if (arg === '--compare-wiring') options.compareWiring = argv[++i];
    else if (arg === '--radius') {
      options.radiusScale = String(argv[++i] || '')
        .split(',')
        .map(Number)
        .filter(Number.isFinite);
    } else {
      files.push(arg);
    }
  }
  if (!['error', 'warning', 'never'].includes(options.failOn)) {
    throw new Error('--fail-on must be error, warning or never.');
  }
  return { options, files };
}

export function exitCodeFor(counts, failOn) {
  if (failOn === 'never') return 0;
  if (counts.errors > 0) return 1;
  return failOn === 'warning' && counts.warnings > 0 ? 1 : 0;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return resolve(entry) === self;
  }
}

if (isMainModule()) {
  const { options, files } = parseArgs(process.argv.slice(2));
  let targets = options.git ? [...new Set([...discoverGitFiles(), ...files])] : files;
  if (!targets.length && options.compareWiring && existsSync(options.compareWiring)) {
    const snap = JSON.parse(readFileSync(options.compareWiring, 'utf8'));
    targets = Object.keys(snap.files || {});
  }

  if (options.snapshot) {
    const expanded = expandTargets(targets).filter((f) => FRONTEND_FILE.test(f) && !TEST_OR_FIXTURE.test(f));
    const snap = buildWiringSnapshot(expanded);
    mkdirSync(dirname(resolve(options.snapshot)), { recursive: true });
    writeFileSync(options.snapshot, JSON.stringify(snap, null, 2) + '\n', 'utf8');
    if (options.json) {
      console.log(JSON.stringify({ snapshot: options.snapshot, ...snap }, null, 2));
    } else {
      const w = snap.wiring;
      console.log(
        `snapshot saved to ${options.snapshot}: ${Object.keys(snap.files).length} file(s) | links ${w.links.length}, handlers ${w.handlers.length}, fields ${w.fields.length}, buttons ${w.buttons.length}, testHooks ${w.testHooks.length}`
      );
    }
    process.exitCode = 0;
  } else {
    const result = scanFiles(targets, options);
    const code = exitCodeFor(result.counts, options.failOn);
    if (options.json) {
      console.log(JSON.stringify({ ...result, exitCode: code }, null, 2));
    } else {
      for (const item of result.findings) {
        console.log(`${item.file}:${item.line}:${item.column} [${item.severity}] ${item.rule}: ${item.message}`);
      }
      if (result.wiring) {
        const parts = Object.entries(result.wiring)
          .filter(([, s]) => s.before > 0)
          .map(([k, s]) => `${k} ${s.kept}/${s.before}`);
        console.log(`wiring: ${parts.join(', ') || 'none recorded'}`);
      }
      console.log(
        `files ${result.counts.scannedFiles} | errors ${result.counts.errors} | warnings ${result.counts.warnings} | accent hues ${result.counts.accentHues.length} (${result.counts.accentHues.join(', ') || 'none'}) | radii ${result.counts.radii.join(', ') || 'none'}`
      );
    }
    process.exitCode = code;
  }
}
