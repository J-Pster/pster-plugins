#!/usr/bin/env node
// Deterministic static UI slop & craft-floor linter for changed frontend files.
// Zero dependencies, no network, no browser required.
//
// Usage:
//   node ui-slop-check.mjs [--git] [--json] [--fail-on error|warning|never]
//                          [--radius 4,8,12] [--allow-gradients] [file ...]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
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

export function scanFiles(files, options = {}) {
  const findings = [];
  const labels = [];
  const radii = new Set();
  const hues = new Set();
  const scanned = [];

  for (const file of files) {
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
      ...checkRawColors(file, content)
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

  const counts = {
    scannedFiles: scanned.length,
    accentHues: [...hues],
    radii: [...radii].sort((a, b) => a - b),
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
  };
  return { findings, counts };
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
  const options = { git: false, json: false, failOn: 'error', radiusScale: [], allowGradients: false };
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--git') options.git = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--allow-gradients') options.allowGradients = true;
    else if (arg === '--fail-on') options.failOn = argv[++i];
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

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  const { options, files } = parseArgs(process.argv.slice(2));
  const targets = options.git ? [...new Set([...discoverGitFiles(), ...files])] : files;
  const result = scanFiles(targets, options);
  const code = exitCodeFor(result.counts, options.failOn);
  if (options.json) {
    console.log(JSON.stringify({ ...result, exitCode: code }, null, 2));
  } else {
    for (const item of result.findings) {
      console.log(`${item.file}:${item.line}:${item.column} [${item.severity}] ${item.rule}: ${item.message}`);
    }
    console.log(
      `files ${result.counts.scannedFiles} | errors ${result.counts.errors} | warnings ${result.counts.warnings} | accent hues ${result.counts.accentHues.length} (${result.counts.accentHues.join(', ') || 'none'}) | radii ${result.counts.radii.join(', ') || 'none'}`
    );
  }
  process.exitCode = code;
}
