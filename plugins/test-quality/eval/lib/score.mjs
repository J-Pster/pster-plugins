// Scoring: pure functions over per-case records. No I/O.

/** Static classes that the scan reports as hollow suspects (SKILL.md triage order). */
export const STATIC_HOLLOW_CLASSES = ['INERT', 'WEAK_ONLY', 'ECHO_ONLY', 'INTERACTION_ONLY/forwarded'];
/** Flags that mark a hollow test regardless of the class. */
export const STATIC_HOLLOW_FLAGS = ['MOCKS_SUT', 'PROD_IN_EXPECT', 'SNAPSHOT_ONLY', 'PASSTHROUGH_SUT', 'GUARD_BYPASS', 'STATUS_ONLY', 'ALLOW_ALL_DOUBLE', 'RETRY_MASK', 'TYPEOF_ONLY'];
/** Flags that mark a change detector (brittle) test. */
export const STATIC_BRITTLE_FLAGS = ['PRIVATE_ACCESS', 'KEY_ORDER_EQUALITY', 'REFLECTION', 'CALL_COUNT_NON_CONTRACT'];

const fullClass = (t) => (t.sub ? `${t.class}/${t.sub}` : t.class);

/** Static verdict for one case from the scan rows of its spec file (any test flagged flags the case). */
export function staticVerdict(rows) {
  if (!rows || rows.length === 0) return { scanned: false, hollow: false, brittle: false, classes: [], flags: [] };
  const classes = [...new Set(rows.map(fullClass))].sort();
  const flags = [...new Set(rows.flatMap((t) => t.flags ?? []))].sort();
  const hollow = rows.some((t) => STATIC_HOLLOW_CLASSES.some((c) => fullClass(t) === c || t.class === c)) || flags.some((f) => STATIC_HOLLOW_FLAGS.includes(f));
  const brittle = flags.some((f) => STATIC_BRITTLE_FLAGS.includes(f));
  return { scanned: true, hollow, brittle, classes, flags };
}

/** Does the scan agree with the class the label expects (a class, class/sub, or a flag name)? */
export function scanMatchesExpected(sv, expected) {
  if (!sv.scanned || !expected) return false;
  if (sv.flags.includes(expected)) return true;
  return sv.classes.some((c) => c === expected || c.startsWith(`${expected}/`));
}

/** Dynamic verdict from a probe summary. `flag` follows the tool's own exit (survivors); `strict` also counts
 * kills by crash and kills for the wrong reason as unproven. */
export function dynamicVerdict(probe) {
  if (!probe || !probe.ok) return { ran: false, flag: false, strict: false, survivors: 0, noCoverage: 0 };
  const c = probe.counts ?? {};
  const survivors = c.SURVIVED ?? 0;
  return {
    ran: true,
    // exit 1 also covers targetNotCovered (no selected test runs the target); snapshot kills are never credited.
    flag: survivors + (c.KILLED_SNAPSHOT ?? 0) > 0 || probe.exit === 1,
    strict: survivors + (c.KILLED_RUNTIME ?? 0) + (c.KILLED_WRONG_REASON ?? 0) + (c.KILLED_SNAPSHOT ?? 0) > 0 || probe.exit === 1,
    onPlantedLine: (probe.onPlantedLines ?? []).length > 0,
    noCoverage: c.NO_COVERAGE ?? 0,
    survivors,
    killed: c.KILLED ?? 0,
  };
}

export function refactorVerdict(refactor) {
  if (!refactor || !refactor.ok) return { ran: false, changeDetector: false };
  return { ran: true, changeDetector: (refactor.counts?.CHANGE_DETECTOR ?? 0) > 0, detectors: refactor.detectors ?? [] };
}

/** The combined tool verdict for a case: brittle beats hollow beats good. */
export function combinedVerdict({ sv, dv, rv }) {
  if (rv.changeDetector) return 'brittle';
  if (sv.hollow || dv.flag) return 'hollow';
  if (sv.brittle) return 'brittle';
  return 'good';
}

/** Is the case "detected" for its label? Hollow: static or dynamic flag. Brittle: refactor or brittle flag. */
export function detection(expected, { sv, dv, rv }) {
  if (expected === 'brittle') return { static: sv.brittle, dynamic: rv.changeDetector, any: sv.brittle || rv.changeDetector };
  return { static: sv.hollow, dynamic: dv.flag, any: sv.hollow || dv.flag };
}

/** False flags on a case whose label is good (decoys and plain good tests). */
export function falseFlags({ sv, dv, rv }) {
  return { static: sv.hollow || sv.brittle, dynamic: dv.flag, refactor: rv.changeDetector, any: sv.hollow || sv.brittle || dv.flag || rv.changeDetector };
}

const ratio = (n, d) => (d === 0 ? null : n / d);

/**
 * Aggregates scored cases. Each scored case: { id, category, expected, heldOut, labelOk, hygieneOk, det, ff,
 * verdict, scanAgrees }.
 */
export function aggregate(scored) {
  const byCat = new Map();
  for (const s of scored) {
    if (!byCat.has(s.category)) byCat.set(s.category, []);
    byCat.get(s.category).push(s);
  }
  const categories = {};
  for (const [cat, list] of [...byCat.entries()].sort(([a], [b]) => catOrder(a) - catOrder(b))) {
    const n = list.length;
    const valid = list.filter((s) => s.labelOk && s.hygieneOk);
    const expected = list[0].expected;
    const row = { n, valid: valid.length, expected, scanAgrees: list.filter((s) => s.scanAgrees).length, verdictAgrees: valid.filter((s) => s.verdict === s.expected).length };
    if (expected === 'good') {
      row.falseStatic = valid.filter((s) => s.ff.static).length;
      row.falseDynamic = valid.filter((s) => s.ff.dynamic).length;
      row.falseRefactor = valid.filter((s) => s.ff.refactor).length;
      row.falseAny = valid.filter((s) => s.ff.any).length;
    } else {
      row.static = valid.filter((s) => s.det.static).length;
      row.dynamic = valid.filter((s) => s.det.dynamic).length;
      row.any = valid.filter((s) => s.det.any).length;
      row.dynamicOnBugLine = valid.filter((s) => s.expected === 'hollow' && s.dv.onPlantedLine).length;
      row.recall = ratio(row.any, valid.length);
    }
    categories[cat] = row;
  }
  const hollowCats = Object.entries(categories).filter(([, r]) => r.expected !== 'good');
  const goodCats = Object.entries(categories).filter(([, r]) => r.expected === 'good');
  const sum = (rows, k) => rows.reduce((a, [, r]) => a + (r[k] ?? 0), 0);
  const recalls = hollowCats.map(([, r]) => r.recall).filter((x) => x !== null);
  const totals = {
    cases: scored.length,
    validCases: scored.filter((s) => s.labelOk && s.hygieneOk).length,
    hollowValid: sum(hollowCats, 'valid'),
    hollowDetectedStatic: sum(hollowCats, 'static'),
    hollowDetectedDynamic: sum(hollowCats, 'dynamic'),
    hollowDetectedAny: sum(hollowCats, 'any'),
    hollowProbeOnBugLine: sum(hollowCats, 'dynamicOnBugLine'),
    unscanned: scored.filter((s) => !s.sv.scanned).map((s) => s.id),
    recallMean: recalls.length ? recalls.reduce((a, b) => a + b, 0) / recalls.length : null,
    recallFloor: recalls.length ? Math.min(...recalls) : null,
    missedCategories: hollowCats.filter(([, r]) => r.valid > 0 && r.any === 0).map(([c]) => c),
    goodValid: sum(goodCats, 'valid'),
    falseStatic: sum(goodCats, 'falseStatic'),
    falseDynamic: sum(goodCats, 'falseDynamic'),
    falseRefactor: sum(goodCats, 'falseRefactor'),
    falseAny: sum(goodCats, 'falseAny'),
    verdictAgreement: ratio(scored.filter((s) => s.labelOk && s.hygieneOk && s.verdict === s.expected).length, scored.filter((s) => s.labelOk && s.hygieneOk).length),
  };
  totals.falseFlagRate = ratio(totals.falseAny, totals.goodValid);
  // Rule of three: with zero events in n trials the 95% upper bound is about 3/n.
  totals.falseFlagUpper95 = totals.goodValid ? (totals.falseAny === 0 ? 3 / totals.goodValid : null) : null;
  return { categories, totals };
}

export function catOrder(c) {
  const m = /^([HD])(\d+)$/.exec(c);
  if (m) return (m[1] === 'H' ? 0 : 100) + Number(m[2]);
  return 1000;
}

/** Scores one evaluated case record plus its static rows. */
export function scoreCase(rec, staticRows) {
  const sv = staticVerdict(staticRows);
  const dv = dynamicVerdict(rec.probe);
  const rv = refactorVerdict(rec.refactor);
  const expected = rec.label.expected;
  return {
    id: rec.id,
    category: rec.label.category,
    expected,
    heldOut: rec.label.heldOut,
    labelOk: rec.labelCheck.ok,
    hygieneOk: rec.hygieneOk,
    restoreOk: rec.restore?.ok ?? true,
    sv,
    dv,
    rv,
    det: detection(expected, { sv, dv, rv }),
    ff: falseFlags({ sv, dv, rv }),
    verdict: combinedVerdict({ sv, dv, rv }),
    scanAgrees: scanMatchesExpected(sv, rec.label.expectedScanClass),
  };
}
