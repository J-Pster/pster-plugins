// Renders catalog.ts as RULES.md, the table every skill of this plugin reads.
import { CATALOG, DASH, type CatalogRule, type Category, type Test } from './catalog.ts';
import { DOC_RULES, RULES } from './rules.ts';
import type { Lang } from './types.ts';

/** Sections in the order the catalog introduces them, so a new category cannot be left out. */
const CATEGORIES: readonly Category[] = [...new Set(CATALOG.map((r) => r.category))];

const LANG_NAMES: Record<Lang, string> = { pt: 'Portuguese', en: 'English', es: 'Spanish' };

const severity = new Map([...RULES, ...DOC_RULES].map((r) => [r.id, r.severity]));

function cell(text: string): string {
  return text.replaceAll(DASH, '[em dash]').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function test(t: Test): string {
  switch (t.layer) {
    case 'lint':
      return `lint ${t.rules.map((id) => `\`${id}\`${severity.get(id) === 'warning' ? ' (warning)' : ''}`).join(', ')}`;
    case 'judge':
      return `judge \`${t.check}\``;
    case 'manual':
      return `manual: ${t.how}`;
  }
}

function row(r: CatalogRule): string {
  const [example] = r.cases;
  const rule = r.authorRule ? `**João's rule ${r.authorRule}.** ${r.rule}` : r.rule;
  const langs = r.langs ? r.langs.map((l) => LANG_NAMES[l]).join(', ') : 'All';
  return `| \`${r.id}\` | ${cell(rule)} | ${langs} | "${cell(example.bad)}" | "${cell(example.good)}" | ${cell(r.tests.map(test).join(' + '))} |`;
}

export function renderRules(): string {
  const sections = CATEGORIES.map((category) => {
    const rows = CATALOG.filter((r) => r.category === category).map(row);
    return `## ${category}\n\n| Id | Rule | Languages | Bad | Good | How it is tested |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`;
  });
  return `# João's writing rules

Generated from \`scripts/catalog.ts\` by \`node scripts/generate-rules-md.ts\`. Do not edit by hand: change the catalog and generate again (\`catalog.test.ts\` fails when this file is stale).

Follow the rules whose Languages column includes the language of the text you are writing. The examples are in the language they apply to (Portuguese unless the rule says otherwise).

Each rule is tested in one of three layers:

- **lint**: a regex in \`scripts/rules.ts\` that the hook runs after every save, and whose bad and good examples here are test cases. An error blocks, a warning only warns.
- **judge**: a binary check of the AI judge (\`scripts/judge.ts\`), which gets the rules and examples of this table in its prompt.
- **manual**: a measurement or a read the writer does before delivering.

The evidence for each rule (studies, measurements, more examples) is in \`references/research.md\`, under the headings the catalog lists.

${sections.join('\n')}`;
}
