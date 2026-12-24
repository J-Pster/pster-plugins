import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, parseFrontmatter } from './validate.mjs';
import { exportPortable, crossSkillRefs, rewritePaths } from './export-portable.mjs';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const EM = String.fromCharCode(0x2014);
const SKILL = (name, extra = '', body = 'Body.\n') =>
  `---\nname: ${name}\ndescription: Install a gate for any repository. Use for "gate", "instala o gate para o repo".\n${extra}---\n\n# ${name}\n\n${body}`;

function put(root, rel, content) {
  const p = join(root, ...rel.split('/'));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

function fixture(mutate) {
  const root = mkdtempSync(join(tmpdir(), 'tp-validate-'));
  put(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'demo-plugin', version: '0.1.0', description: 'd' }));
  put(root, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'demo-mkt', owner: { name: 'o' }, plugins: [{ name: 'demo-plugin', source: './' }] }));
  put(root, 'hooks/hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/stop.mjs'] }] }] } }));
  put(root, 'hooks/stop.mjs', "#!/usr/bin/env node\nimport { readFileSync } from 'node:fs';\nif (process.argv.includes('--help')) process.exit(0);\nvoid readFileSync;\n");
  put(root, 'hooks/stop.test.mjs', "import './stop.mjs';\n");
  put(root, 'skills/demo/SKILL.md', SKILL('demo', '', 'See [ref](references/a.md) and ${CLAUDE_SKILL_DIR}/scripts/run.mjs.\n'));
  put(root, 'skills/demo/references/a.md', '# A\n');
  put(root, 'skills/demo/scripts/run.mjs', "#!/usr/bin/env node\nif (process.argv.includes('--help')) console.log('help');\n");
  put(root, 'skills/demo/scripts/run.test.mjs', "import './run.mjs';\n");
  if (mutate) mutate(root);
  return root;
}

const codes = (root) => validate(root).filter((f) => f.level === 'error').map((f) => f.code);
const cleanup = (r) => rmSync(r, { recursive: true, force: true });

test('a well formed fixture has no errors', () => {
  const root = fixture();
  try {
    assert.deepEqual(validate(root).filter((f) => f.level === 'error'), []);
  } finally {
    cleanup(root);
  }
});

test('parseFrontmatter reads keys and rejects a missing first line', () => {
  assert.equal(parseFrontmatter('x\n---\nname: a\n---\n'), null);
  assert.equal(parseFrontmatter('---\nname: a\ndescription: "b c"\n---\nbody').data.description, 'b c');
});

test('skill: name must equal folder', () => {
  const root = fixture((r) => put(r, 'skills/demo/SKILL.md', SKILL('other')));
  try {
    assert.ok(codes(root).includes('skill-name'));
  } finally {
    cleanup(root);
  }
});

test('skill: reserved prefix, missing frontmatter, missing description', () => {
  const root = fixture((r) => {
    put(r, 'skills/claude-thing/SKILL.md', SKILL('claude-thing'));
    put(r, 'skills/nofm/SKILL.md', '# no frontmatter\n');
    put(r, 'skills/nodesc/SKILL.md', '---\nname: nodesc\n---\nbody\n');
  });
  try {
    const c = codes(root);
    assert.ok(c.includes('skill-name-prefix'));
    assert.ok(c.includes('skill-frontmatter'));
    assert.ok(c.includes('skill-description'));
  } finally {
    cleanup(root);
  }
});

test('skill: 500 line cap and description size cap', () => {
  const root = fixture((r) => {
    put(r, 'skills/demo/SKILL.md', SKILL('demo', '', 'line\n'.repeat(520)));
    put(r, 'skills/big/SKILL.md', `---\nname: big\ndescription: ${'x'.repeat(1600)}\n---\nbody\n`);
  });
  try {
    const c = codes(root);
    assert.ok(c.includes('skill-size'));
    assert.ok(c.includes('skill-description-size'));
  } finally {
    cleanup(root);
  }
});

test('skill: broken relative link and broken CLAUDE_SKILL_DIR path fail', () => {
  const root = fixture((r) => put(r, 'skills/demo/SKILL.md', SKILL('demo', '', '[x](references/missing.md) ${CLAUDE_SKILL_DIR}/scripts/gone.mjs run.mjs\n')));
  try {
    const hits = validate(root).filter((f) => f.code === 'skill-link');
    assert.equal(hits.length, 2);
  } finally {
    cleanup(root);
  }
});

test('skill: script not mentioned by name in SKILL.md fails', () => {
  const root = fixture((r) => put(r, 'skills/demo/SKILL.md', SKILL('demo')));
  try {
    assert.ok(codes(root).includes('skill-script-unmentioned'));
  } finally {
    cleanup(root);
  }
});

test('manifests: unknown key, bad marketplace source, reserved name, parse error', () => {
  const root = fixture((r) => {
    put(r, '.claude-plugin/plugin.json', JSON.stringify({ name: 'demo-plugin', bogus: 1 }));
    put(r, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'demo-mkt', owner: { name: 'o' }, plugins: [{ name: 'demo-plugin', source: './nope' }] }));
  });
  const root2 = fixture((r) => put(r, '.claude-plugin/plugin.json', JSON.stringify({ name: 'claude-demo' })));
  const root3 = fixture((r) => put(r, '.claude-plugin/plugin.json', '{ broken'));
  try {
    const c = codes(root);
    assert.ok(c.includes('manifest-key'));
    assert.ok(c.includes('manifest-source'));
    assert.ok(codes(root2).includes('manifest-name'));
    assert.ok(codes(root3).includes('manifest-parse'));
  } finally {
    cleanup(root);
    cleanup(root2);
    cleanup(root3);
  }
});

test('hooks: missing wrapper, shim, missing script, non-exec form', () => {
  const noWrapper = fixture((r) => put(r, 'hooks/hooks.json', JSON.stringify({ Stop: [] })));
  const shim = fixture((r) => put(r, 'hooks/hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x.cmd' }] }] } })));
  const missing = fixture((r) => put(r, 'hooks/hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/gone.mjs'] }] }] } })));
  try {
    assert.ok(codes(noWrapper).includes('hooks-wrapper'));
    const s = codes(shim);
    assert.ok(s.includes('hooks-shim') && s.includes('hooks-exec-form'));
    assert.ok(codes(missing).includes('hooks-script-missing'));
  } finally {
    [noWrapper, shim, missing].forEach(cleanup);
  }
});

test('em dash is an error with a line number', () => {
  const root = fixture((r) => put(r, 'skills/demo/references/a.md', `# A\nbad ${EM} text\n`));
  try {
    const hit = validate(root).find((f) => f.code === 'em-dash');
    assert.ok(hit);
    assert.match(hit.file, /a\.md:2$/);
  } finally {
    cleanup(root);
  }
});

test('D14: project names allowed only on Origin lines of references and the README Origin section', () => {
  const name = ['Bid', 'Chex'].join('');
  const ok = fixture((r) => {
    put(r, 'skills/demo/references/a.md', `# A\nOrigin: ${name} rollout.\n`);
    put(r, 'skills/demo/references/worked-example-bidchex.md', `${name} everywhere\n`);
    put(r, 'README.md', `# R\n## Origin and credits\n${name} BID-2215\n`);
  });
  const bad = fixture((r) => {
    put(r, 'skills/demo/references/a.md', `# A\nWe use ${name} here.\n`);
    put(r, 'skills/demo/scripts/run.mjs', `#!/usr/bin/env node\n// BID-1234\nif (process.argv.includes('--help')) console.log('h');\n`);
    put(r, 'README.md', `# R\n## Install\n${name}\n`);
  });
  try {
    assert.ok(!codes(ok).includes('d14-project-name'));
    const hits = validate(bad).filter((f) => f.code === 'd14-project-name').map((f) => f.file);
    assert.equal(hits.length, 3);
  } finally {
    cleanup(ok);
    cleanup(bad);
  }
});

test('scripts: shebang, --help, non-node import, sibling test, false completion', () => {
  const todo = 'TO' + 'DO';
  const root = fixture((r) => {
    put(r, 'skills/demo/scripts/noshebang.mjs', "if (process.argv.includes('--help')) {}\n");
    put(r, 'skills/demo/scripts/nohelp.mjs', '#!/usr/bin/env node\nconsole.log(1);\n');
    put(r, 'skills/demo/scripts/dep.mjs', `#!/usr/bin/env node\nimport x from 'left-pad';\n// ${todo}: later\nif (process.argv.includes('--help')) {}\nvoid x;\n`);
    put(r, 'skills/demo/SKILL.md', SKILL('demo', '', 'run.mjs noshebang.mjs nohelp.mjs dep.mjs\n'));
  });
  try {
    const all = validate(root);
    const c = all.map((f) => f.code);
    for (const code of ['script-shebang', 'script-help', 'script-import', 'script-false-completion']) assert.ok(c.includes(code), code);
    assert.ok(all.some((f) => f.code === 'script-test' && f.level === 'warning'));
  } finally {
    cleanup(root);
  }
});

test('tolerates a missing tree without throwing', () => {
  const root = mkdtempSync(join(tmpdir(), 'tp-validate-empty-'));
  try {
    const c = codes(root);
    assert.ok(c.includes('manifest-missing') && c.includes('skills-missing') && c.includes('hooks-missing'));
    assert.ok(validate(join(root, 'does-not-exist')).some((f) => f.code === 'root-missing'));
  } finally {
    cleanup(root);
  }
});

test('CLI: exit 1 on errors, exit 0 clean, exit 2 on bad usage, --json parses', () => {
  const bad = fixture((r) => put(r, 'skills/demo/SKILL.md', SKILL('wrong')));
  const good = fixture();
  try {
    const run = (args) => spawnSync(process.execPath, [join(TOOLS, 'validate.mjs'), ...args], { encoding: 'utf8' });
    assert.equal(run(['--root', bad]).status, 1);
    assert.equal(run(['--root', good]).status, 0);
    assert.equal(run(['--bogus']).status, 2);
    const j = run(['--root', bad, '--json']);
    assert.ok(JSON.parse(j.stdout).errors > 0);
    assert.match(run(['--help']).stdout, /Usage/);
  } finally {
    cleanup(bad);
    cleanup(good);
  }
});

test('export-portable: frontmatter reduced, paths rewritten, folders copied', () => {
  const root = fixture((r) =>
    put(
      r,
      'skills/demo/SKILL.md',
      SKILL('demo', 'argument-hint: "[x]"\ndisable-model-invocation: true\nlicense: MIT\nallowed-tools: Read\n', 'Run ${CLAUDE_SKILL_DIR}/scripts/run.mjs.\n'),
    ),
  );
  const out = mkdtempSync(join(tmpdir(), 'tp-export-'));
  try {
    const res = exportPortable({ root, outDir: out });
    assert.deepEqual(res.errors, []);
    const text = readFileSync(join(out, 'demo', 'SKILL.md'), 'utf8');
    assert.match(text, /^---\nname: demo/);
    assert.ok(!text.includes('argument-hint') && !text.includes('disable-model-invocation'));
    assert.ok(text.includes('license: MIT') && text.includes('allowed-tools: Read'));
    assert.ok(text.includes('Run ./scripts/run.mjs.'));
    assert.ok(existsSync(join(out, 'demo', 'references', 'a.md')));
  } finally {
    cleanup(root);
    cleanup(out);
  }
});

test('export-portable: undeclared cross-skill dependency fails, declared one passes', () => {
  const dep = (extra) => (r) => {
    put(r, 'skills/other/SKILL.md', SKILL('other'));
    put(r, 'skills/demo/SKILL.md', SKILL('demo', extra, 'Uses ../other/scripts/x.mjs\n'));
  };
  const bad = fixture(dep(''));
  const good = fixture(dep('compatibility: needs the other skill\n'));
  const out = mkdtempSync(join(tmpdir(), 'tp-export-'));
  try {
    const res = exportPortable({ root: bad, outDir: out });
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /other/);
    assert.deepEqual(exportPortable({ root: good, outDir: out }).errors, []);
    assert.deepEqual(crossSkillRefs('see skills/a/x', 'b', ['a', 'b']), ['a']);
    assert.equal(rewritePaths('${CLAUDE_PLUGIN_ROOT}/skills/s/x ${CLAUDE_SKILL_DIR}/y', 's'), './x ./y');
    const cli = spawnSync(process.execPath, [join(TOOLS, 'export-portable.mjs'), '--root', bad, '--out', out], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
  } finally {
    [bad, good, out].forEach(cleanup);
  }
});

test('parseFrontmatter reads folded and literal block scalars; validate sees the real description', () => {
  const fm = parseFrontmatter('---\nname: a\ndescription: >-\n  first part\n  second part\nother: |\n  l1\n  l2\nlast: x\n---\nbody');
  assert.equal(fm.data.description, 'first part second part');
  assert.equal(fm.data.other, 'l1\nl2');
  assert.equal(fm.data.last, 'x');
  const folded = (d) => `---\nname: demo\ndescription: >-\n  ${d}\n---\n\n# demo\n\nBody.\n`;
  const long = 'x'.repeat(1600);
  const ok = fixture((r) => put(r, 'skills/demo/SKILL.md', folded('Deny risky agent commands. Use for "bloquear comando do agente".')));
  const big = fixture((r) => put(r, 'skills/demo/SKILL.md', folded(long)));
  try {
    const codes = (root) => validate(root).map((f) => f.code);
    assert.ok(!codes(ok).includes('skill-description-short'));
    assert.ok(!codes(ok).includes('skill-triggers-pt'));
    assert.ok(codes(big).includes('skill-description-size'));
  } finally {
    cleanup(ok);
    cleanup(big);
  }
});

test('skill-triggers-pt: accepts common Portuguese triggers without accents, warns when none', () => {
  const warn = (root) => validate(root).filter((f) => f.code === 'skill-triggers-pt');
  const body = (d) => `---
name: demo
description: ${d}
---

# demo

Body.
`;
  const ok = fixture((r) => put(r, 'skills/demo/SKILL.md', body('Deny risky agent commands before they run. Use for "nunca fazer push sem eu pedir", "bloquear comando do agente".')));
  const bad = fixture((r) => put(r, 'skills/demo/SKILL.md', body('Deny risky agent commands before they run. Use for "block push", "guard hooks".')));
  try {
    assert.equal(warn(ok).length, 0);
    assert.equal(warn(bad).length, 1);
  } finally {
    cleanup(ok);
    cleanup(bad);
  }
});

const PITFALLS = 'skills/trust-pyramid/references/pitfalls.md';
const pitfallFixture = (lockLine) =>
  fixture((r) => {
    put(r, 'skills/ratchet-gate/SKILL.md', SKILL('ratchet-gate'));
    put(r, 'skills/trust-pyramid/SKILL.md', SKILL('trust-pyramid'));
    put(r, PITFALLS, `# Pitfalls\n\n#### P1. Demo\n\n- Symptom: s.\n${lockLine}\n`);
    put(r, 'skills/ratchet-gate/scripts/kit/test/demo.test.mjs', "test('a real case name', () => {});\n");
  });

test('pitfalls: a cited test file and quoted case that exist pass; a residual-only line passes', () => {
  for (const line of ['- Locking test: KIT/demo.test.mjs ("a real case name").', '- Locking test: none by script. Residual: judgment.']) {
    const root = pitfallFixture(line);
    try {
      assert.deepEqual(validate(root).filter((f) => f.level === 'error'), []);
    } finally {
      cleanup(root);
    }
  }
});

test('pitfalls: missing file, missing case, Flag text and a line with neither test nor residual fail', () => {
  const cases = [
    ['- Locking test: KIT/nope.test.mjs ("a real case name").', 'pitfall-test-missing'],
    ['- Locking test: KIT/demo.test.mjs ("a case that is not there").', 'pitfall-case-missing'],
    ['- Locking test: KIT/demo.test.mjs ("a real case name"). Flag: confirm.', 'pitfall-flag'],
    ['- Locking test: none by script.', 'pitfall-no-test'],
  ];
  for (const [line, code] of cases) {
    const root = pitfallFixture(line);
    try {
      assert.ok(codes(root).includes(code), `${code} for ${line}`);
    } finally {
      cleanup(root);
    }
  }
});

test('frontmatter-yaml: a description with "colon space" fails, a quoted one passes', () => {
  const bad = fixture((r) => put(r, 'skills/demo/SKILL.md', '---\nname: demo\ndescription: Install a gate. Use after the checks pass: it hunts bypasses, for "gate", "instala o gate para o repo".\n---\n\n# demo\n\nSee ${CLAUDE_SKILL_DIR}/scripts/run.mjs and [ref](references/a.md).\n'));
  const good = fixture((r) => put(r, 'skills/demo/SKILL.md', '---\nname: demo\ndescription: "Install a gate. Use after the checks pass: it hunts bypasses, for \\"gate\\", \\"instala o gate para o repo\\"."\n---\n\n# demo\n\nSee ${CLAUDE_SKILL_DIR}/scripts/run.mjs and [ref](references/a.md).\n'));
  try {
    assert.ok(codes(bad).includes('frontmatter-yaml'));
    assert.ok(!codes(good).includes('frontmatter-yaml'));
  } finally {
    cleanup(bad);
    cleanup(good);
  }
});

test('frontmatter-yaml: space hash, broken quotes and indicators fail; agent files are checked too', () => {
  const bad = fixture((r) => {
    put(r, 'skills/demo/SKILL.md', '---\nname: demo\ndescription: Install a gate for "gate", "instala o gate para o repo" #tag\n---\n\n# demo\n\nSee ${CLAUDE_SKILL_DIR}/scripts/run.mjs and [ref](references/a.md).\n');
    put(r, 'agents/rev.md', '---\nname: rev\ndescription: Reviews things: carefully\n---\n\nBody.\n');
  });
  try {
    const found = validate(bad).filter((f) => f.code === 'frontmatter-yaml').map((f) => f.file).sort();
    assert.deepEqual(found, ['agents/rev.md', 'skills/demo/SKILL.md']);
  } finally {
    cleanup(bad);
  }
});
