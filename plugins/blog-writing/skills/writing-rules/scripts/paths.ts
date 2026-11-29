import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

export const RULES_MD = join(SKILL_DIR, 'RULES.md');
export const RESEARCH_MD = join(SKILL_DIR, 'references', 'research.md');
