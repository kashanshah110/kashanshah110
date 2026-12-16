// Local preview: shows the README cards in light and dark at GitHub's README width (888px).
//   node profile/preview.mjs            -> serves http://localhost:4173
//   node profile/preview.mjs out.html   -> writes one self-contained HTML file
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function page(inline) {
  let body = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  if (inline) body = body.replace(/profile\/cards\/([\w.-]+\.svg)/g, (_, f) =>
    'data:image/svg+xml;base64,' + readFileSync(path.join(ROOT, 'profile/cards', f)).toString('base64'));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Profile README preview</title>
<style>
:root{--bg:#fff;--fg:#1f2328;--bar:#f6f8fa;--bd:#d0d7de}
:root[data-mode=dark]{--bg:#0d1117;--fg:#e6edf3;--bar:#161b22;--bd:#30363d}
body{margin:0;background:var(--bg);color:var(--fg);font:14px system-ui,sans-serif}
.top{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:center;padding:10px;background:var(--bar);border-bottom:1px solid var(--bd)}
.top button{font:inherit;padding:6px 14px;border-radius:6px;border:1px solid var(--bd);background:var(--bg);color:var(--fg);cursor:pointer}
.top button[aria-pressed=true]{outline:2px solid #e1141a}
.readme{box-sizing:border-box;width:100%;max-width:888px;margin:24px auto;padding:0 8px}
.readme p{margin:0 0 16px}
.readme img{max-width:100%;vertical-align:top}
.readme a{text-decoration:none}
</style></head><body>
<div class="top"><span>README width 888px</span><button id="l">Light</button><button id="d">Dark</button></div>
<main class="readme">${body}</main>
<script>
const root=document.documentElement,srcs=[...document.querySelectorAll('picture source')];
function set(m){root.dataset.mode=m;srcs.forEach(s=>s.media=m==='dark'?'all':'not all');
 document.getElementById('l').setAttribute('aria-pressed',m==='light');document.getElementById('d').setAttribute('aria-pressed',m==='dark')}
document.getElementById('l').onclick=()=>set('light');document.getElementById('d').onclick=()=>set('dark');
set(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
</script></body></html>`;
}

const out = process.argv[2];
if (out) { writeFileSync(out, page(true)); console.log('Wrote ' + out); }
else {
  const port = Number(process.env.PORT) || 4173;
  createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(page(false)); }
    const file = path.join(ROOT, url);
    if (url.startsWith('/profile/cards/') && file.startsWith(ROOT) && existsSync(file)) {
      res.setHeader('Content-Type', 'image/svg+xml'); return res.end(readFileSync(file));
    }
    res.statusCode = 404; res.end('Not found');
  }).listen(port, () => console.log(`Preview: http://localhost:${port}`));
}
