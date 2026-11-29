// Writes ../RULES.md from catalog.ts. Usage: node generate-rules-md.ts
import { writeFileSync } from 'node:fs';
import { RULES_MD } from './paths.ts';
import { renderRules } from './rules-md.ts';

writeFileSync(RULES_MD, renderRules());
console.log(RULES_MD);
