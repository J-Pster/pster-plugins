#!/usr/bin/env node
/**
 * Deterministic UI Contrast & Multi-Panel Resilience Auditor.
 * Zero external dependencies (Node 20+ stdlib only).
 *
 * Computes four complementary contrast metrics for every color pair:
 *   1. WCAG 2.1 relative luminance ratio (1..21)
 *   2. APCA-W3 (0.0.98G-4g) perceptual Lightness Contrast (Lc, signed)
 *   3. CIELAB delta-L* and OKLCH delta-L (perceptual lightness step for surfaces)
 *   4. Degraded-display stress test (off-axis TN/VA gamma shift + ambient glare floor)
 *
 * Usage:
 *   node contrast-audit.mjs --pair "#555a64:#eef0f3:text-muted" [--pair ...]
 *   node contrast-audit.mjs --tokens path/to/_themes.scss [--theme light|dark|all]
 *   node contrast-audit.mjs --pair "#e4e4e7:#ffffff:border" --suggest --json
 */
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Default degraded-display parameters:
// gamma = 1.8 models midtone brightening on off-axis VA/TN panels or miscalibrated office LCDs;
// glare = 0.05 models ~5% diffuse ambient screen reflection under ~500 lux office lighting.
export const DEFAULT_DEGRADE_GAMMA = 1.8;
export const DEFAULT_DEGRADE_GLARE = 0.05;

export const ROLE_THRESHOLDS = {
  text: {
    label: 'Body text (12-17px regular)',
    minWcag: 4.5,
    minApca: 75,
    warnApca: 60,
    minDegradedWcag: 3.3,
  },
  'text-muted': {
    label: 'Secondary text / labels / metadata / quiet table headers',
    minWcag: 4.5,
    minApca: 60,
    minDegradedWcag: 3.2,
  },
  'text-large': {
    label: 'Large text (>= 18px or >= 14px bold)',
    minWcag: 3.0,
    minApca: 45,
    minDegradedWcag: 2.3,
  },
  'control-border': {
    label: 'Form entry control boundary (WCAG 2.1 SC 1.4.11: inputs, selects, textareas, checkboxes)',
    minWcag: 3.0,
    minDegradedWcag: 2.2,
  },
  'button-border': {
    label: 'Text-labeled secondary/toolbar button resting border (SC 1.4.11 exempt; anti-wireframe ceiling)',
    minWcag: 1.45,
    maxWcag: 2.3,
    minApca: 20,
    minDegradedWcag: 1.3,
    maxNeutralChroma: 0.008,
  },
  border: {
    label: 'Structural border / card frame / shell divider (modern flat UI)',
    minWcag: 1.32,
    maxWcag: 1.85,
    minApca: 16,
    minDeltaLabL: 10.5,
    minDegradedWcag: 1.22,
    maxNeutralChroma: 0.008,
  },
  'border-subtle': {
    label: 'Internal row hairline / quiet section split',
    minWcag: 1.15,
    minDeltaLabL: 6.0,
    minDegradedWcag: 1.1,
  },
  'surface-bordered': {
    label: 'Bordered card vs light canvas (prevents white-on-white and overcast 2000s gray)',
    minDeltaLabL: 3.5,
    minDeltaOklchL: 0.03,
    minDegradedDeltaLabL: 2.5,
    minLightCanvasLabL: 95.5,
    maxNeutralChroma: 0.005,
  },
  'surface-borderless': {
    label: 'Borderless surface separation (Kanban trays, active nav pills, unframed bands)',
    minDeltaLabL: 5.0,
    minDeltaOklchL: 0.044,
    minDegradedDeltaLabL: 3.5,
    maxNeutralChroma: 0.006,
  },
  'surface-tint': {
    label: 'Hairline-bounded subtle tint (thead strip, recessed summary wells)',
    minDeltaLabL: 2.2,
    minDeltaOklchL: 0.019,
    minDegradedDeltaLabL: 1.6,
    maxNeutralChroma: 0.005,
  },
  // Backward-compatible alias for `surface-borderless`.
  surface: {
    label: 'Borderless surface-to-surface separation (alias of surface-borderless)',
    minDeltaLabL: 5.0,
    minDeltaOklchL: 0.044,
    minDegradedDeltaLabL: 3.5,
    maxNeutralChroma: 0.006,
  },
};

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = l - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function linToSrgbByte(c) {
  const clamped = clamp01(c);
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255);
}

export function oklchToRgb(L, C, H) {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return { r: linToSrgbByte(lr), g: linToSrgbByte(lg), b: linToSrgbByte(lb), a: 1 };
}

export function rgbToHex({ r, g, b }) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function parseColor(raw) {
  if (typeof raw !== 'string') return null;
  const str = raw.trim().toLowerCase();
  if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(str);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgb = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(str);
  if (rgb) {
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return {
      r: Math.round(parseFloat(rgb[1])),
      g: Math.round(parseFloat(rgb[2])),
      b: Math.round(parseFloat(rgb[3])),
      a: clamp01(parseAlpha(rgb[4])),
    };
  }

  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(str);
  if (hsl) {
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    const { r, g, b } = hslToRgb(parseFloat(hsl[1]), parseFloat(hsl[2]) / 100, parseFloat(hsl[3]) / 100);
    return { r, g, b, a: clamp01(parseAlpha(hsl[4])) };
  }

  const oklch = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+%?)\s*)?\)$/.exec(str);
  if (oklch) {
    const L = oklch[1].endsWith('%') ? parseFloat(oklch[1]) / 100 : parseFloat(oklch[1]);
    const C = parseFloat(oklch[2]);
    const H = parseFloat(oklch[3]);
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    const base = oklchToRgb(L, C, H);
    return { ...base, a: clamp01(parseAlpha(oklch[4])) };
  }

  return null;
}

export function compositeOver(fg, bg) {
  const a = fg.a ?? 1;
  if (a >= 0.999) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

function srgbByteToLin(byte) {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance({ r, g, b }) {
  return 0.2126 * srgbByteToLin(r) + 0.7152 * srgbByteToLin(g) + 0.0722 * srgbByteToLin(b);
}

export function wcagContrast(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// CIELAB L* from Y (D65 reference white Yn = 1.0)
export function cielabLFromY(Y) {
  const f = Y > 0.008856 ? Math.cbrt(Y) : 7.787 * Y + 16 / 116;
  return 116 * f - 16;
}

export function cielabL(rgb) {
  return cielabLFromY(relativeLuminance(rgb));
}

// OKLCH (exact Bjorn Ottosson matrix from linear sRGB)
export function rgbToOklch({ r, g, b }) {
  const lr = srgbByteToLin(r);
  const lg = srgbByteToLin(g);
  const lb = srgbByteToLin(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bCh = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(a, bCh);
  const H = C < 1e-6 ? 0 : ((Math.atan2(bCh, a) * 180) / Math.PI + 360) % 360;
  return { L, C, H };
}

// APCA-W3 0.0.98G-4g perceptual contrast algorithm (signed Lc: + dark-on-light, - light-on-dark)
export function apcaLc(fg, bg) {
  const toY = ({ r, g, b }) =>
    0.2126729 * Math.pow(r / 255, 2.4) +
    0.7151522 * Math.pow(g / 255, 2.4) +
    0.0721750 * Math.pow(b / 255, 2.4);

  let Ytxt = toY(fg);
  let Ybg = toY(bg);
  const blkThrs = 0.022;
  const blkClmp = 1.414;
  if (Ytxt < blkThrs) Ytxt += Math.pow(blkThrs - Ytxt, blkClmp);
  if (Ybg < blkThrs) Ybg += Math.pow(blkThrs - Ybg, blkClmp);
  if (Math.abs(Ybg - Ytxt) < 0.0005) return 0;

  if (Ybg > Ytxt) {
    const sapc = (Math.pow(Ybg, 0.56) - Math.pow(Ytxt, 0.57)) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (Math.pow(Ybg, 0.65) - Math.pow(Ytxt, 0.62)) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

export function degradedLuminance({ r, g, b }, gamma = DEFAULT_DEGRADE_GAMMA, glare = DEFAULT_DEGRADE_GLARE) {
  const y =
    0.2126 * Math.pow(r / 255, gamma) +
    0.7152 * Math.pow(g / 255, gamma) +
    0.0722 * Math.pow(b / 255, gamma);
  return (y + glare) / (1 + glare);
}

export function evaluatePair(fgInput, bgInput, role = 'text', options = {}) {
  const gamma = options.gamma ?? DEFAULT_DEGRADE_GAMMA;
  const glare = options.glare ?? DEFAULT_DEGRADE_GLARE;
  const threshold = ROLE_THRESHOLDS[role];
  if (!threshold) {
    throw new Error(`Unknown role "${role}". Valid roles: ${Object.keys(ROLE_THRESHOLDS).join(', ')}`);
  }

  const backdrop = options.over ? parseColor(options.over) : { r: 255, g: 255, b: 255, a: 1 };
  const rawBg = typeof bgInput === 'string' ? parseColor(bgInput) : bgInput;
  const rawFg = typeof fgInput === 'string' ? parseColor(fgInput) : fgInput;
  if (!rawFg) throw new Error(`Unparseable foreground color: "${fgInput}"`);
  if (!rawBg) throw new Error(`Unparseable background color: "${bgInput}"`);

  const bg = compositeOver(rawBg, backdrop);
  const fg = compositeOver(rawFg, bg);

  const wcag = wcagContrast(fg, bg);
  const apca = apcaLc(fg, bg);
  const absApca = Math.abs(apca);
  const fgLabL = cielabL(fg);
  const bgLabL = cielabL(bg);
  const deltaLabL = Math.abs(fgLabL - bgLabL);
  const fgOklch = rgbToOklch(fg);
  const bgOklch = rgbToOklch(bg);
  const deltaOklchL = Math.abs(fgOklch.L - bgOklch.L);

  const y1 = degradedLuminance(fg, gamma, glare);
  const y2 = degradedLuminance(bg, gamma, glare);
  const degradedWcag = (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05);
  const degradedDeltaLabL = Math.abs(cielabLFromY(y1) - cielabLFromY(y2));

  const reasons = [];
  let status = 'pass';

  const fail = (msg) => {
    status = 'fail';
    reasons.push(msg);
  };
  const warn = (msg) => {
    if (status === 'pass') status = 'warn';
    reasons.push(msg);
  };

  if (threshold.minWcag !== undefined && wcag < threshold.minWcag) {
    fail(`WCAG ${wcag.toFixed(2)}:1 < ${threshold.minWcag.toFixed(2)}:1`);
  }
  if (threshold.maxWcag !== undefined && bgLabL >= 90 && wcag > threshold.maxWcag) {
    warn(`WCAG ${wcag.toFixed(2)}:1 > ${threshold.maxWcag.toFixed(2)}:1 (heavy 2000s wireframe border risk)`);
  }
  if (threshold.minApca !== undefined) {
    if (threshold.warnApca !== undefined) {
      if (absApca < threshold.warnApca) {
        fail(`APCA |Lc| ${absApca.toFixed(1)} < ${threshold.warnApca}`);
      } else if (absApca < threshold.minApca) {
        warn(`APCA |Lc| ${absApca.toFixed(1)} < ${threshold.minApca} (body ideal)`);
      }
    } else if (absApca < threshold.minApca) {
      fail(`APCA |Lc| ${absApca.toFixed(1)} < ${threshold.minApca}`);
    }
  }
  if (threshold.minDeltaLabL !== undefined && deltaLabL < threshold.minDeltaLabL) {
    fail(`CIELAB dL* ${deltaLabL.toFixed(2)} < ${threshold.minDeltaLabL.toFixed(1)}`);
  }
  if (threshold.minDeltaOklchL !== undefined && deltaOklchL < threshold.minDeltaOklchL) {
    fail(`OKLCH dL ${deltaOklchL.toFixed(3)} < ${threshold.minDeltaOklchL.toFixed(3)}`);
  }
  if (threshold.minDegradedWcag !== undefined && degradedWcag < threshold.minDegradedWcag) {
    fail(`Degraded(g=${gamma},glare=${glare}) WCAG ${degradedWcag.toFixed(2)}:1 < ${threshold.minDegradedWcag.toFixed(2)}:1`);
  }
  if (threshold.minDegradedDeltaLabL !== undefined && degradedDeltaLabL < threshold.minDegradedDeltaLabL) {
    fail(`Degraded(g=${gamma},glare=${glare}) dL* ${degradedDeltaLabL.toFixed(2)} < ${threshold.minDegradedDeltaLabL.toFixed(1)}`);
  }
  if (threshold.minLightCanvasLabL !== undefined && bgLabL >= 97 && fgLabL < threshold.minLightCanvasLabL) {
    warn(`Light canvas L* ${fgLabL.toFixed(2)} < ${threshold.minLightCanvasLabL.toFixed(1)} (overcast 2000s gray risk)`);
  }
  if (threshold.maxNeutralChroma !== undefined && fgOklch.L >= 0.84 && fgOklch.C > threshold.maxNeutralChroma) {
    const steelBlue = fgOklch.C > 0.01 && fgOklch.H >= 230 && fgOklch.H <= 275;
    warn(
      steelBlue
        ? `Steel-blue neutral cast (Windows XP risk): OKLCH C=${fgOklch.C.toFixed(4)} @ H=${fgOklch.H.toFixed(0)}deg > ${threshold.maxNeutralChroma}`
        : `High light-neutral chroma: OKLCH C=${fgOklch.C.toFixed(4)} > ${threshold.maxNeutralChroma}`
    );
  }

  const result = {
    label: options.label || `${rgbToHex(fg)} on ${rgbToHex(bg)}`,
    role,
    fg: rgbToHex(fg),
    bg: rgbToHex(bg),
    status,
    metrics: {
      wcag: Number(wcag.toFixed(2)),
      apcaLc: Number(apca.toFixed(1)),
      deltaLabL: Number(deltaLabL.toFixed(2)),
      deltaOklchL: Number(deltaOklchL.toFixed(3)),
      degradedWcag: Number(degradedWcag.toFixed(2)),
      degradedDeltaLabL: Number(degradedDeltaLabL.toFixed(2)),
      fgLabL: Number(fgLabL.toFixed(2)),
      fgOklchC: Number(fgOklch.C.toFixed(4)),
    },
    reasons,
  };

  if (options.suggest && status !== 'pass') {
    result.suggestion = suggestPassingColor(fg, bg, role, { gamma, glare });
  }

  return result;
}

export function suggestPassingColor(fg, bg, role, options = {}) {
  const threshold = ROLE_THRESHOLDS[role] || {};
  const fgOklch = rgbToOklch(fg);
  const bgOklch = rgbToOklch(bg);
  // Move away from bg lightness first, falling back to the opposite direction on mid-tone grounds.
  const primaryDir = bgOklch.L >= 0.5 ? -1 : 1;

  const searchDir = (dir) => {
    let lo = 0;
    let hi = dir < 0 ? fgOklch.L : 1 - fgOklch.L;
    let best = null;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      const candL = clamp01(fgOklch.L + dir * mid);
      const chromaScale = candL > 0.9 || candL < 0.15 ? 0.6 : 1;
      let candC = fgOklch.C * chromaScale;
      if (threshold.maxNeutralChroma !== undefined && candL >= 0.84) {
        candC = Math.min(candC, threshold.maxNeutralChroma);
      }
      const candRgb = oklchToRgb(candL, candC, fgOklch.H);
      const check = evaluatePair(candRgb, bg, role, { ...options, suggest: false });
      if (check.status === 'pass') {
        best = { hex: rgbToHex(candRgb), metrics: check.metrics };
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return best;
  };

  return searchDir(primaryDir) || searchDir(-primaryDir);
}

function extractCssVarsFromBlock(blockText) {
  const vars = {};
  const re = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(blockText))) {
    vars[m[1].trim()] = m[2].trim();
  }
  return vars;
}

function resolveCssVarValue(val, map, depth = 0) {
  if (!val || depth > 8) return val;
  const m = /^var\(\s*--([a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)$/i.exec(val.trim());
  if (!m) return val.trim();
  const next = map[m[1]] ?? m[2];
  return next ? resolveCssVarValue(next, map, depth + 1) : val.trim();
}

export function extractThemeMapsFromCss(cssText) {
  // Strip line comments (SCSS //) and block comments (/* */)
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const themes = { light: {}, dark: {}, base: {} };

  // Match top-level selector blocks (skip @media nested duplicates by taking explicit theme rules first)
  const blockRe = /([^{}@]+)\{([^{}]+)\}/g;
  let m;
  while ((m = blockRe.exec(clean))) {
    const sel = m[1].trim();
    const body = m[2];
    if (!body.includes('--')) continue;
    const vars = extractCssVarsFromBlock(body);
    // Strip :not(...) negations so `:root:not(.light-theme)` is never misclassified as `.light-theme`.
    const selNoNot = sel.replace(/:not\([^)]*\)/gi, '');
    const isLight =
      /\[data-theme\s*=\s*["']?light["']?\]/i.test(selNoNot) || /(?:^|[\s,:])\.light-theme\b/i.test(selNoNot);
    const isDark =
      /\[data-theme\s*=\s*["']?dark["']?\]/i.test(selNoNot) || /(?:^|[\s,:])\.dark-theme\b/i.test(selNoNot);
    if (isLight) {
      Object.assign(themes.light, vars);
    } else if (isDark) {
      Object.assign(themes.dark, vars);
    } else if (sel.trim() === ':root') {
      Object.assign(themes.base, vars);
    }
  }

  const out = {};
  for (const name of ['light', 'dark']) {
    if (Object.keys(themes[name]).length === 0) continue;
    const merged = { ...themes.base, ...themes[name] };
    const resolved = {};
    for (const [k, v] of Object.entries(merged)) {
      resolved[k] = resolveCssVarValue(v, merged);
    }
    out[name] = resolved;
  }
  if (Object.keys(out).length === 0 && Object.keys(themes.base).length > 0) {
    const resolved = {};
    for (const [k, v] of Object.entries(themes.base)) {
      resolved[k] = resolveCssVarValue(v, themes.base);
    }
    out.default = resolved;
  }
  return out;
}

const DEFAULT_TOKEN_AUDIT_SPEC = [
  { label: 'Canvas (--bg) vs Card/Panel (--panel)', fg: 'bg', bg: 'panel', role: 'surface-bordered' },
  { label: 'Table header / Muted (--surface-muted) vs Panel (--panel)', fg: 'surface-muted', bg: 'panel', role: 'surface-tint' },
  { label: 'Borderless tray (--kanban-column-bg) vs Panel (--panel)', fg: 'kanban-column-bg', bg: 'panel', role: 'surface-borderless' },
  { label: 'Active sidebar pill (--sidebar-active-bg) vs Sidebar (--sidebar-bg)', fg: 'sidebar-active-bg', bg: 'sidebar-bg', role: 'surface-borderless' },
  { label: 'Structural border (--border) on Panel (--panel)', fg: 'border', bg: 'panel', role: 'border' },
  { label: 'Table border (--data-table-border) on Panel (--panel)', fg: 'data-table-border', bg: 'panel', role: 'border' },
  { label: 'Row hairline (--border-subtle) on Panel (--panel)', fg: 'border-subtle', bg: 'panel', role: 'border-subtle', over: 'panel' },
  { label: 'Secondary button border (--button-border) on Panel (--panel)', fg: 'button-border', bg: 'panel', role: 'button-border' },
  { label: 'Entry control border (--control-border) on Panel (--panel)', fg: 'control-border', bg: 'panel', role: 'control-border' },
  { label: 'Entry control border (--control-border) on Canvas (--bg)', fg: 'control-border', bg: 'bg', role: 'control-border' },
  { label: 'Primary text (--text) on Panel (--panel)', fg: 'text', bg: 'panel', role: 'text' },
  { label: 'Primary text (--text) on Canvas (--bg)', fg: 'text', bg: 'bg', role: 'text' },
  { label: 'Muted text (--text-muted) on Panel (--panel)', fg: 'text-muted', bg: 'panel', role: 'text-muted' },
  { label: 'Muted text (--text-muted) on Table header (--surface-muted)', fg: 'text-muted', bg: 'surface-muted', role: 'text-muted' },
  { label: 'Muted text (--text-muted) on Canvas (--bg)', fg: 'text-muted', bg: 'bg', role: 'text-muted' },
  { label: 'Link/Primary text (--primary-text) on Panel (--panel)', fg: 'primary-text', bg: 'panel', role: 'text-muted' },
  { label: 'Link/Primary text (--primary-text) on Canvas (--bg)', fg: 'primary-text', bg: 'bg', role: 'text-muted' },
  { label: 'Success badge (--success-text on --success-bg)', fg: 'success-text', bg: 'success-bg', role: 'text-muted', over: 'panel' },
  { label: 'Warning badge (--warning-text on --warning-bg)', fg: 'warning-text', bg: 'warning-bg', role: 'text-muted', over: 'panel' },
  { label: 'Error badge (--error-text on --error-bg)', fg: 'error-text', bg: 'error-bg', role: 'text-muted', over: 'panel' },
  { label: 'Info badge (--info-text on --info-bg)', fg: 'info-text', bg: 'info-bg', role: 'text-muted', over: 'panel' },
];

export function auditTokenFile(filePath, options = {}) {
  const raw = readFileSync(filePath, 'utf8');
  const themes = filePath.endsWith('.json') ? JSON.parse(raw) : extractThemeMapsFromCss(raw);
  const spec = options.spec || DEFAULT_TOKEN_AUDIT_SPEC;
  const themeFilter = options.theme || 'all';
  const results = [];

  for (const [themeName, tokens] of Object.entries(themes)) {
    if (themeFilter !== 'all' && themeName !== themeFilter) continue;
    for (const item of spec) {
      const fgVal = tokens[item.fg];
      const bgVal = tokens[item.bg];
      if (!fgVal || !bgVal) continue;
      if (!parseColor(fgVal) || !parseColor(bgVal)) continue;
      const overVal = item.over ? tokens[item.over] : tokens.panel || tokens.bg;
      const evaluated = evaluatePair(fgVal, bgVal, item.role, {
        ...options,
        over: overVal && parseColor(overVal) ? overVal : undefined,
        label: `[${themeName}] ${item.label}`,
      });
      results.push({ theme: themeName, fgToken: item.fg, bgToken: item.bg, ...evaluated });
    }
  }
  return results;
}

function parseCliArgs(argv) {
  const opts = {
    pairs: [],
    tokens: null,
    theme: 'all',
    map: null,
    gamma: DEFAULT_DEGRADE_GAMMA,
    glare: DEFAULT_DEGRADE_GLARE,
    suggest: false,
    json: false,
    failOn: 'fail',
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--suggest') opts.suggest = true;
    else if (arg === '--pair') opts.pairs.push(argv[++i]);
    else if (arg === '--tokens') opts.tokens = argv[++i];
    else if (arg === '--theme') opts.theme = argv[++i];
    else if (arg === '--map') opts.map = argv[++i];
    else if (arg === '--gamma') opts.gamma = Number(argv[++i]);
    else if (arg === '--glare') opts.glare = Number(argv[++i]);
    else if (arg === '--fail-on') opts.failOn = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function formatTextReport(results) {
  const lines = [];
  for (const r of results) {
    const tag = r.status.toUpperCase().padEnd(4);
    const m = r.metrics;
    const base = `[${tag}] ${r.label} (${r.fg} on ${r.bg}) | WCAG ${m.wcag}:1 | APCA ${m.apcaLc} | dL* ${m.deltaLabL} | degWCAG ${m.degradedWcag}:1 | deg-dL* ${m.degradedDeltaLabL}`;
    lines.push(base);
    if (r.reasons.length > 0) {
      lines.push(`       -> ${r.reasons.join('; ')}`);
    }
    if (r.suggestion) {
      lines.push(`       -> suggested fg: ${r.suggestion.hex} (WCAG ${r.suggestion.metrics.wcag}:1, APCA ${r.suggestion.metrics.apcaLc}, dL* ${r.suggestion.metrics.deltaLabL})`);
    }
  }
  const fails = results.filter((r) => r.status === 'fail').length;
  const warns = results.filter((r) => r.status === 'warn').length;
  const passes = results.filter((r) => r.status === 'pass').length;
  lines.push(`\nSummary: ${passes} pass, ${warns} warn, ${fails} fail (${results.length} checked)`);
  return lines.join('\n');
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Usage error: ${err.message}`);
    process.exit(2);
  }

  if (opts.help || (!opts.tokens && opts.pairs.length === 0)) {
    console.log(
      [
        'Deterministic UI Contrast & Multi-Panel Resilience Auditor',
        '',
        'Usage:',
        '  node contrast-audit.mjs --pair "<fg>:<bg>[:<role>]" [--suggest] [--json]',
        '  node contrast-audit.mjs --tokens <file.scss|css|json> [--theme light|dark|all] [--map <spec.json>] [--suggest] [--json]',
        '',
        `Roles: ${Object.keys(ROLE_THRESHOLDS).join(', ')}`,
        `Options: --gamma <num> (default ${DEFAULT_DEGRADE_GAMMA}), --glare <num> (default ${DEFAULT_DEGRADE_GLARE}), --fail-on fail|warn|never`,
      ].join('\n')
    );
    process.exit(opts.help ? 0 : 2);
  }

  if (!Number.isFinite(opts.gamma) || opts.gamma <= 0 || !Number.isFinite(opts.glare) || opts.glare < 0) {
    console.error('Usage error: --gamma must be > 0 and --glare must be >= 0');
    process.exit(2);
  }

  const results = [];
  try {
    if (opts.tokens) {
      const spec = opts.map ? JSON.parse(readFileSync(opts.map, 'utf8')) : undefined;
      results.push(
        ...auditTokenFile(opts.tokens, {
          theme: opts.theme,
          spec,
          gamma: opts.gamma,
          glare: opts.glare,
          suggest: opts.suggest,
        })
      );
    }
    for (const pairStr of opts.pairs) {
      const parts = pairStr.split(':');
      if (parts.length < 2) throw new Error(`Invalid --pair "${pairStr}" (expected fg:bg or fg:bg:role)`);
      const [fg, bg, role = 'text'] = parts;
      results.push(
        evaluatePair(fg, bg, role, {
          gamma: opts.gamma,
          glare: opts.glare,
          suggest: opts.suggest,
        })
      );
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }

  const summary = {
    total: results.length,
    pass: results.filter((r) => r.status === 'pass').length,
    warn: results.filter((r) => r.status === 'warn').length,
    fail: results.filter((r) => r.status === 'fail').length,
  };

  if (summary.total === 0) {
    console.error('Error: 0 color pairs matched (check --theme filter or token names).');
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify({ summary, results }, null, 2));
  } else {
    console.log(formatTextReport(results));
  }

  if (opts.failOn === 'never') process.exit(0);
  if (opts.failOn === 'warn' && (summary.fail > 0 || summary.warn > 0)) process.exit(1);
  if (summary.fail > 0) process.exit(1);
  process.exit(0);
}

if (process.argv[1]) {
  let entryUrl;
  try {
    entryUrl = pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    entryUrl = pathToFileURL(process.argv[1]).href;
  }
  if (import.meta.url === entryUrl) {
    main();
  }
}
