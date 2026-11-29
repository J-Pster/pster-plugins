// Claude Code PostToolUse hook: after Write or Edit on a post, a carousel spec or republish copy,
// runs the deterministic lint and blocks with the report, so the agent fixes and writes again.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { applyBaseline, normalizePath, readBaseline } from './baseline.ts';
import { loadDoc } from './extract.ts';
import { lintDoc, report } from './lint.ts';

// Republish .md copy is linted, except files ending in .texto.md, which are not deliverable copy.
const LINTED = [/^src\/content\/blog\/[^/]+\/[^/]+\.mdx?$/, /^republish\/[^/]+\/carousel-[a-z]+\.json$/, /^republish\/[^/]+\/(?!.*\.texto\.md$)[^/]+\.md$/];

const input = JSON.parse(readFileSync(0, 'utf8')) as { tool_input?: { file_path?: string } };
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
process.chdir(root);
const absolute = input.tool_input?.file_path;
if (!absolute) process.exit(0);

const file = normalizePath(relative(root, absolute));
if (!LINTED.some((re) => re.test(file))) process.exit(0);

const doc = loadDoc(file);
const { fresh, frozen } = applyBaseline(file, lintDoc(doc), readBaseline());
if (!fresh.some((f) => f.severity === 'error')) process.exit(0);

console.log(JSON.stringify({
  decision: 'block',
  reason: `prose-lint failed ${file}. Fix each error below and save again (the hook runs again).\n${report(doc, fresh, frozen)}`,
}));
