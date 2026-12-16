// Checks that every SVG card is valid and follows GitHub's image rules
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'profile/cards');
const files = readdirSync(dir).filter(f => f.endsWith('.svg')).sort();
let bad = 0;
const fail = (f, m) => { bad++; console.log(`FAIL ${f}: ${m}`); };

for (const f of files) {
  const svg = readFileSync(path.join(dir, f), 'utf8');
  try { await sharp(Buffer.from(svg)).metadata(); } catch (e) { fail(f, 'not valid SVG: ' + e.message); continue; }
  if (/<script|\son[a-z]+=|:hover|@import/i.test(svg)) fail(f, 'contains script, event handler, hover or @import');
  if (/(href|src)=["'](?!data:|#)/i.test(svg) || /url\((?!['"]?(data:|#))/i.test(svg)) fail(f, 'references an outside file');
  if (!/<title>[^<]+<\/title>/.test(svg)) fail(f, 'missing title / alt text');
  if (!svg.includes('@font-face') || !svg.includes('font/woff2;base64')) fail(f, 'JetBrains Mono is not embedded');
  if (!svg.includes('prefers-reduced-motion')) fail(f, 'no reduced-motion handling');
  const kb = Buffer.byteLength(svg) / 1024;
  const d = svg.match(/animation-duration:(\d+)s/);
  console.log(`ok   ${f.padEnd(24)} ${kb.toFixed(0).padStart(4)} KB  loop ${d ? d[1] + 's' : '?'}`);
}
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
for (const m of readme.matchAll(/profile\/cards\/[\w.-]+\.svg/g)) if (!existsSync(path.join(ROOT, m[0]))) fail('README.md', 'missing ' + m[0]);
if (![...readme.matchAll(/<img [^>]*alt="[^"]+"/g)].length) fail('README.md', 'no alt text');
console.log(bad ? `\n${bad} problem(s).` : `\nAll ${files.length} SVGs are valid and README links resolve.`);
process.exit(bad ? 1 : 0);
