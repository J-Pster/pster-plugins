// Checks that a post's sources resolve (rule sources-resolve in RULES.md). Needs the network, so it is
// a pre-publish step and not part of the offline lint.
//   - every http(s) URL in the prose (fenced and inline code skipped, localhost and example.com too):
//     HEAD, then GET when HEAD is refused, redirects followed, 15 s timeout
//   - every npm package in an `npm i|install|add <pkg>` command inside code (fenced or inline): looked
//     up on https://registry.npmjs.org/<pkg>
// Usage: node <plugin>/skills/writing-rules/scripts/check-sources.ts <post.md>...
// Exit code 1 when a link is gone (404, 410, or a host that does not resolve) or a package is not on npm.
// 401, 403, 429, timeouts and connection errors are listed to open by hand: they prove nothing.
import { readFileSync } from 'node:fs';

const TIMEOUT_MS = 15_000;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };

type Verdict = { kind: 'ok' } | { kind: 'gone'; why: string } | { kind: 'by-hand'; why: string };

const FENCE = /^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\s*\1\s*$/gm;
const INLINE_CODE = /`([^`\n]+)`/g;
/** Hosts that only exist on the writer's machine or as documentation examples. */
const LOCAL_OR_EXAMPLE = /^(?:localhost|127\.0\.0\.1|(?:[\w-]+\.)*example\.(?:com|org|net))$/i;

/** URLs outside code, without the punctuation that closes the sentence or the Markdown link. */
function urlsOf(markdown: string): string[] {
  const prose = markdown.replace(FENCE, '').replace(INLINE_CODE, '');
  const found = [...prose.matchAll(/https?:\/\/[^\s)\]>"'`]+/g)]
    .map((m) => m[0].replace(/[.,;:!?]+$/, ''))
    .filter((url) => !LOCAL_OR_EXAMPLE.test(new URL(url).hostname));
  return [...new Set(found)];
}

/** npm's own rule for a package name, with an optional scope. */
const NPM_NAME = /^(@[a-z0-9-~][\w.-]*\/)?[a-z0-9-~][\w.-]*$/;

/**
 * Package names after `npm i|install|add`, read only inside code (fenced or inline): in prose "Rodei o npm
 * install, e o build passou" names no package. The argument list ends at &&, ;, |, a comma or a sentence end.
 */
function npmPackagesOf(markdown: string): string[] {
  const code = [...[...markdown.matchAll(FENCE)].map((m) => m[2]), ...[...markdown.matchAll(INLINE_CODE)].map((m) => m[1])];
  const names = code.flatMap((text) =>
    [...text.matchAll(/\bnpm\s+(?:i|install|add)\b([^\n&;|,]*?)(?=[&;|,\n]|\.(?:\s|$)|$)/g)].flatMap((m) =>
      m[1].trim().split(/\s+/).filter((arg) => arg && !arg.startsWith('-')),
    ),
  );
  return [...new Set(names.map((n) => n.replace(/(?<=.)@[^/]*$/, '')).filter((n) => NPM_NAME.test(n)))];
}

async function request(url: string, method: 'HEAD' | 'GET'): Promise<number> {
  const res = await fetch(url, { method, headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
  await res.body?.cancel();
  return res.status;
}

async function checkUrl(url: string): Promise<Verdict> {
  try {
    let status = await request(url, 'HEAD');
    // Many hosts refuse or mishandle HEAD; only a GET answer counts as the verdict.
    if (status >= 400) status = await request(url, 'GET');
    if (status < 400) return { kind: 'ok' };
    if (status === 404 || status === 410) return { kind: 'gone', why: `${status}${await waybackNote(url)}` };
    return { kind: 'by-hand', why: String(status) };
  } catch (error) {
    // Only a host that does not resolve is gone; a reset, refused connection or timeout can be the network.
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    if (cause === 'ENOTFOUND') return { kind: 'gone', why: 'ENOTFOUND (the host does not exist)' };
    if ((error as Error).name === 'TimeoutError') return { kind: 'by-hand', why: 'timeout' };
    return { kind: 'by-hand', why: cause ?? (error as Error).message };
  }
}

/** A Wayback snapshot means the link rotted; none means the path was probably never real. */
async function waybackNote(url: string): Promise<string> {
  try {
    const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await res.json()) as { archived_snapshots?: { closest?: { url?: string } } };
    const snapshot = body.archived_snapshots?.closest?.url;
    return snapshot ? `, archived at ${snapshot} (link rot: use the new URL or the snapshot)` : ', never archived (find the real URL)';
  } catch {
    return ', Wayback lookup failed';
  }
}

async function checkPackage(name: string): Promise<Verdict> {
  const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  await res.body?.cancel();
  if (res.status === 200) return { kind: 'ok' };
  if (res.status === 404) return { kind: 'gone', why: 'not on the npm registry' };
  return { kind: 'by-hand', why: `registry answered ${res.status}` };
}

/** Runs the checks a few at a time, so a post with 80 links does not hammer anyone. */
async function inBatches<T>(items: readonly string[], run: (item: string) => Promise<T>, size = 8): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

async function checkFile(file: string): Promise<boolean> {
  const text = readFileSync(file, 'utf8');
  const urls = urlsOf(text);
  const packages = npmPackagesOf(text);
  const results = [
    ...(await inBatches(urls, async (u) => ({ what: u, verdict: await checkUrl(u) }))),
    ...(await inBatches(packages, async (p) => ({ what: `npm package ${p}`, verdict: await checkPackage(p) }))),
  ];
  const gone = results.filter((r) => r.verdict.kind === 'gone');
  const byHand = results.filter((r) => r.verdict.kind === 'by-hand');
  console.log(`${gone.length ? 'FAIL' : 'PASS'} ${file} (${urls.length} links, ${packages.length} npm packages)`);
  for (const r of gone) console.log(`  x ${r.what}: ${(r.verdict as { why: string }).why}`);
  for (const r of byHand) console.log(`  ? ${r.what}: ${(r.verdict as { why: string }).why}, open it by hand`);
  return gone.length === 0;
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node <plugin>/skills/writing-rules/scripts/check-sources.ts <post.md>...');
  process.exit(2);
}
let ok = true;
for (const file of files) ok = (await checkFile(file)) && ok;
process.exit(ok ? 0 : 1);
