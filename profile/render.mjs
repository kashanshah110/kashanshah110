// Draws every card (light + dark) into profile/cards/ and writes README.md
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simple from 'simple-icons';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (...a) => path.join(ROOT, ...a);
const cfg = JSON.parse(readFileSync(P('profile/config.json'), 'utf8'));

/* ------------------------------------------------------------------ helpers */
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f2 = n => +n.toFixed(2);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 3) + '...' : s);
const sum = a => a.reduce((x, y) => x + y, 0);
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const fmtNum = n => (n >= 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : n.toLocaleString('en-US'));

function rng(seed) {
  let a = [...String(seed)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => {
  const A = hex2rgb(a), B = hex2rgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
const ramp = (a, b, n) => Array.from({ length: n }, (_, i) => mix(a, b, n === 1 ? 0 : i / (n - 1)));
const pickR = (v, lo, hi, n) => (hi === lo ? 0 : Math.max(0, Math.min(n - 1, Math.round(((v - lo) / (hi - lo)) * (n - 1)))));

function wrap(s, max, lines = 3) {
  const out = []; let cur = '';
  for (const w of String(s).split(/\s+/)) {
    const next = (cur + ' ' + w).trim();
    if (next.length <= max) cur = next; else { if (cur) out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = cut(out[lines - 1] + '...', max); }
  return out;
}

const T = (x, y, s, o = {}) =>
  `<text${o.cls ? ` class="${o.cls}"` : ''} x="${f2(x)}" y="${f2(y)}" font-size="${o.size || 18}"${o.bold ? ' font-weight="700"' : ''} fill="${o.fill}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`;

/* ------------------------------------------------------------------ themes */
const THEMES = {};
for (const k of ['light', 'dark']) THEMES[k] = { name: k, ...cfg.palette[k], accent: cfg.palette[k].levels[3] };

/* ------------------------------------------------------------------ animation
   Every card loops on one clock. Squares pop in with small delays ("ripples"):
   each ripple bucket is its own keyframes, so the delay is built into the loop
   and everything resets together. The resting state (no animation) is the finished card. */
const KINDS = {
  pop:  ['scale(.2)', 'scale(1.18)', 'scale(1)'],
  drop: ['translateY(-30px)', 'translateY(3px)', 'translateY(0)'],
  rise: ['translateY(8px)', 'translateY(-1px)', 'translateY(0)'],
  flip: ['scaleX(0)', 'scaleX(1.06)', 'scaleX(1)'],
  grow: ['scaleY(0)', 'scaleY(1)', 'scaleY(1)'],
  fade: ['none', 'none', 'none']
};
function anim(D) {
  let css = '';
  return {
    D,
    rip(prefix, n, from, to, kind = 'pop', dur = 4) {
      const [a, m, z] = KINDS[kind];
      for (let b = 0; b < n; b++) {
        const s = n > 1 ? from + ((to - from) * b) / (n - 1) : from;
        css += `@keyframes ${prefix}${b}{0%,${f2(s)}%{opacity:0;transform:${a}}${f2(s + dur * 0.6)}%{opacity:1;transform:${m}}${f2(s + dur)}%,100%{opacity:1;transform:${z}}}.${prefix}${b}{animation-name:${prefix}${b}}`;
      }
    },
    raw(s) { css += s; },
    css() {
      return `@media (prefers-reduced-motion:no-preference){.a{animation-duration:${D}s;animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.22,.9,.3,1);animation-fill-mode:both;transform-box:fill-box;transform-origin:center}.fd{animation:fd ${D}s linear infinite}@keyframes fd{0%,93%{opacity:1}97%,100%{opacity:0}}${css}}`;
    }
  };
}

/* ------------------------------------------------------------------ icons */
const iconIndex = new Map();
for (const [k, v] of Object.entries(simple)) {
  if (k.startsWith('si') && v && v.path) { iconIndex.set(norm(v.title), v); iconIndex.set(norm(v.slug), v); }
}
const LINE_ICONS = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 10.5V17M8 7v.01M12 17v-6.5M12 13.5a3 3 0 0 1 6 0V17"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
  code: '<path d="M8 8l-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/>'
};
// returns SVG markup for an icon of `size` px at (x, y)
function icon(name, size, x, y, color) {
  const key = norm(name);
  const alias = { mail: null, email: null };
  if (!(key in alias)) {
    const si = iconIndex.get(key);
    if (si) return `<path transform="translate(${f2(x)} ${f2(y)}) scale(${f2(size / 24)})" d="${si.path}" fill="${color}"/>`;
  }
  const line = LINE_ICONS[key === 'email' ? 'mail' : key] ?? LINE_ICONS.code;
  return `<g transform="translate(${f2(x)} ${f2(y)}) scale(${f2(size / 24)})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

/* ------------------------------------------------------------------ data */
function makeSample() {
  const r = rng('sample-data');
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - (52 * 7 + end.getUTCDay()));
  const days = []; let i = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const dow = d.getUTCDay();
    const on = r() < (dow === 0 || dow === 6 ? 0.35 : 0.72);
    days.push({ date: d.toISOString().slice(0, 10), count: on ? 1 + Math.floor(r() ** 2 * 12) : 0, weekday: dow, week: Math.floor(i / 7) });
  }
  return {
    sample: true,
    followers: 19,
    stats: { commits: 412, prs: 38, issues: 14, stars: 57, repos: 23 },
    calendar: { total: sum(days.map(d => d.count)), days },
    languages: [
      { name: 'TypeScript', size: 420 }, { name: 'JavaScript', size: 310 }, { name: 'CSS', size: 150 },
      { name: 'HTML', size: 90 }, { name: 'Python', size: 40 }, { name: 'Shell', size: 12 }
    ]
  };
}
let data;
if (existsSync(P('profile/data/github.json'))) data = JSON.parse(readFileSync(P('profile/data/github.json'), 'utf8'));
else { data = makeSample(); console.log('No profile/data/github.json found: using sample data.'); }
const SAMPLE = !!data.sample;

const D_ = s => new Date(s + 'T00:00:00Z');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = s => { const d = D_(s); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
const dayDiff = (a, b) => Math.round((D_(b) - D_(a)) / 864e5);

function streaks(days) {
  let best = { len: 0, from: 0, to: -1 }, run = 0, runFrom = 0;
  days.forEach((d, i) => {
    if (d.count > 0) { if (run === 0) runFrom = i; run++; if (run > best.len) best = { len: run, from: runFrom, to: i }; }
    else run = 0;
  });
  // current streak: today may still be empty, so allow it to end yesterday
  let end = days.length - 1;
  if (end >= 0 && days[end].count === 0) end--;
  let cur = { len: 0, from: 0, to: -1 };
  if (end >= 0 && days[end].count > 0) {
    let s = end;
    while (s > 0 && days[s - 1].count > 0) s--;
    cur = { len: end - s + 1, from: s, to: end };
  }
  return { best, cur };
}

/* ------------------------------------------------------------------ pixel font 5x7 */
const FONT = {};
const G = (ch, rows) => { FONT[ch] = rows.split('/'); };
G('A', '.###./#...#/#...#/#####/#...#/#...#/#...#'); G('B', '####./#...#/#...#/####./#...#/#...#/####.');
G('C', '.###./#...#/#..../#..../#..../#...#/.###.'); G('D', '####./#...#/#...#/#...#/#...#/#...#/####.');
G('E', '#####/#..../#..../####./#..../#..../#####'); G('F', '#####/#..../#..../####./#..../#..../#....');
G('G', '.###./#...#/#..../#.###/#...#/#...#/.###.'); G('H', '#...#/#...#/#...#/#####/#...#/#...#/#...#');
G('I', '#####/..#../..#../..#../..#../..#../#####'); G('J', '..###/...#./...#./...#./...#./#..#./.##..');
G('K', '#...#/#..#./#.#../##.../#.#../#..#./#...#'); G('L', '#..../#..../#..../#..../#..../#..../#####');
G('M', '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#'); G('N', '#...#/##..#/#.#.#/#..##/#...#/#...#/#...#');
G('O', '.###./#...#/#...#/#...#/#...#/#...#/.###.'); G('P', '####./#...#/#...#/####./#..../#..../#....');
G('Q', '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#'); G('R', '####./#...#/#...#/####./#.#../#..#./#...#');
G('S', '.####/#..../#..../.###./....#/....#/####.'); G('T', '#####/..#../..#../..#../..#../..#../..#..');
G('U', '#...#/#...#/#...#/#...#/#...#/#...#/.###.'); G('V', '#...#/#...#/#...#/#...#/#...#/.#.#./..#..');
G('W', '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#'); G('X', '#...#/#...#/.#.#./..#../.#.#./#...#/#...#');
G('Y', '#...#/#...#/.#.#./..#../..#../..#../..#..'); G('Z', '#####/....#/...#./..#../.#.../#..../#####');
G('0', '.###./#...#/#..##/#.#.#/##..#/#...#/.###.'); G('1', '..#../.##../..#../..#../..#../..#../.###.');
G('2', '.###./#...#/....#/...#./..#../.#.../#####'); G('3', '####./....#/....#/.###./....#/....#/####.');
G('4', '#...#/#...#/#...#/#####/....#/....#/....#'); G('5', '#####/#..../####./....#/....#/#...#/.###.');
G('6', '.###./#..../#..../####./#...#/#...#/.###.'); G('7', '#####/....#/...#./..#../.#.../.#.../.#...');
G('8', '.###./#...#/#...#/.###./#...#/#...#/.###.'); G('9', '.###./#...#/#...#/.####/....#/....#/.###.');
G('-', '...../...../...../#####/...../...../.....');

/* ------------------------------------------------------------------ photo -> 40x40 grid */
async function loadFace() {
  const src = P(cfg.photo ?? 'profile/avatar.png');
  const meta = await sharp(src).metadata();
  const W = meta.width, H = meta.height;
  const crop = cfg.photoCrop ?? { x: 0.265, y: 0.045, size: 0.46 }; // fractions of the image width
  const left = Math.round(crop.x * W), top = Math.round(crop.y * W), size = Math.round(crop.size * W);
  // circular avatars have black/transparent corners: treat everything outside the circle as background
  const corner = await sharp(src).ensureAlpha().extract({ left: 0, top: 0, width: 2, height: 2 }).raw().toBuffer();
  const circular = corner[3] < 200 || corner[0] + corner[1] + corner[2] < 30;
  const N = 40, S = 4, R = N * S;
  const raw = await sharp(src).flatten({ background: '#ffffff' })
    .extract({ left, top, width: size, height: size }).resize(R, R, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const cx = W / 2, cy = H / 2, rad = Math.min(W, H) / 2 - 0.012 * W;
  const lum = new Float32Array(R * R);
  for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
    const o = (y * R + x) * 3;
    let l = (0.2126 * raw[o] + 0.7152 * raw[o + 1] + 0.0722 * raw[o + 2]) / 255;
    const ox = left + ((x + 0.5) / R) * size, oy = top + ((y + 0.5) / R) * size;
    if (circular && Math.hypot(ox - cx, oy - cy) > rad) l = 1;
    lum[y * R + x] = l;
  }
  const cells = [];
  for (let r = 0; r < N; r++) for (let q = 0; q < N; q++) {
    let s = 0;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) s += lum[(r * S + y) * R + q * S + x];
    cells.push({ l: s / (S * S), bg: false });
  }
  // flood-fill the plain background from the edges
  const seen = new Uint8Array(N * N), stack = [];
  const push = i => { if (!seen[i] && cells[i].l > 0.955) { seen[i] = 1; stack.push(i); } };
  for (let i = 0; i < N; i++) { push(i); push((N - 1) * N + i); push(i * N); push(i * N + N - 1); }
  while (stack.length) {
    const i = stack.pop(), r = Math.floor(i / N), q = i % N;
    cells[i].bg = true;
    if (r > 0) push(i - N); if (r < N - 1) push(i + N); if (q > 0) push(i - 1); if (q < N - 1) push(i + 1);
  }
  const fg = cells.filter(c => !c.bg).map(c => c.l).sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.02)] ?? 0, hi = fg[Math.floor(fg.length * 0.98)] ?? 1;
  for (const c of cells) c.v = Math.max(0, Math.min(1, (c.l - lo) / (hi - lo || 1)));
  return { cells, N };
}

/* ------------------------------------------------------------------ shared pieces */
const bar = (t, w, label) =>
  `<rect x="28" y="20" width="13" height="13" rx="3" fill="${t.levels[1]}"/><rect x="47" y="20" width="13" height="13" rx="3" fill="${t.levels[2]}"/><rect x="66" y="20" width="13" height="13" rx="3" fill="${t.levels[3]}"/>${T(94, 32, label, { size: 15, fill: t.muted })}<rect x="1" y="50" width="${w - 2}" height="1.5" fill="${t.border}"/>`;
const sampleTag = (t, w) =>
  `<rect x="${w - 136}" y="14" width="104" height="26" rx="6" fill="${t.levels[0]}" stroke="${t.border}"/>${T(w - 84, 32, 'Sample data', { size: 13, fill: t.muted, anchor: 'middle' })}`;
const typed = (x, y, s, size, fill, cls, bold) =>
  [...s].map((ch, i) => ch === ' ' ? '' :
    `<text class="${cls(i)}" x="${f2(x + i * size * 0.6)}" y="${y}" font-size="${size}"${bold ? ' font-weight="700"' : ''} fill="${typeof fill === 'function' ? fill(i) : fill}">${esc(ch)}</text>`).join('');

/* ================================================================== CARDS
   Each factory returns {id, w, h, alt, make(t) -> {body, css}} */

/* 1. Header ------------------------------------------------------------- */
function headerCard(face) {
  const w = 1280, h = 420;
  const name = String(cfg.name).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8);
  return {
    id: 'header', w, h, alt: `${cfg.name} - ${cfg.role}, ${cfg.location}. Profile photo drawn as a grid of squares.`,
    make(t) {
      const A = anim(13);
      const shades = ramp(t.levels[1], t.levels[4], 7);
      let photo = '';
      face.cells.forEach((c, i) => {
        const r = Math.floor(i / face.N), q = i % face.N;
        let col = t.levels[0];
        if (!c.bg) {
          const val = t.name === 'light' ? Math.pow(1 - c.v, 0.7) : Math.pow(c.v, 1.2);
          const idx = Math.min(6, Math.floor(val * 7));
          col = shades[idx];
        }
        photo += `<rect class="a ph${pickR(r + q, 0, 78, 36)}" x="${40 + q * 9}" y="${30 + r * 9}" width="8" height="8" rx="2" fill="${col}"/>`;
      });
      A.rip('ph', 36, 3, 30, 'pop', 4);

      // right: random contribution graph + name
      const COLS = 57, ROWS = 16, PX = 14, S = 11, GX = 440, GY = 52, NAME_ROW = 4, START_COL = 2;
      const r = rng(name + 'grid');
      let bg = '';
      for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
        const v = r(); const lv = v < 0.52 ? 0 : v < 0.74 ? 1 : v < 0.9 ? 2 : v < 0.97 ? 3 : 0;
        bg += `<rect class="a bg${pickR(col, 0, COLS - 1, 28)}" x="${GX + col * PX}" y="${GY + row * PX}" width="${S}" height="${S}" rx="2.5" fill="${t.levels[lv]}"/>`;
      }
      A.rip('bg', 28, 6, 30, 'pop', 4);
      let lit = '', clip = '', col0 = START_COL, nameEnd = START_COL;
      [...name].forEach(ch => {
        const g = FONT[ch];
        if (g) g.forEach((rowStr, gy) => [...rowStr].forEach((c, gx) => {
          if (c !== '#') return;
          const cx = GX + (col0 + gx) * PX, cy = GY + (NAME_ROW + gy) * PX;
          lit += `<rect class="a nm${pickR(col0 + gx, START_COL, START_COL + name.length * 6, 26)}" x="${cx - 1.5}" y="${cy - 1.5}" width="${S + 3}" height="${S + 3}" rx="3" fill="${t.levels[3]}" stroke="${t.levels[4]}" stroke-width="1.2"/>`;
          clip += `<rect x="${cx - 1.5}" y="${cy - 1.5}" width="${S + 3}" height="${S + 3}" rx="3"/>`;
        }));
        col0 += 6; nameEnd = col0;
      });
      A.rip('nm', 26, 33, 52, 'pop', 4);
      const sweepX = GX + START_COL * PX, sweepW = (nameEnd - START_COL) * PX;
      A.raw(`.sw{animation:sw ${A.D}s ease-in-out infinite}@keyframes sw{0%,56%{transform:translateX(-110px);opacity:0}58%{opacity:1}74%{transform:translateX(${sweepW + 20}px);opacity:1}76%,100%{transform:translateX(${sweepW + 20}px);opacity:0}}`);

      const roleLines = wrap(cfg.role, 55, 2);
      let text = '';
      roleLines.forEach((ln, i) => { text += T(GX, 322 + i * 32, ln, { size: 24, bold: true, fill: t.text, cls: 'a tx0' }); });
      const ly = 322 + roleLines.length * 32 + 12;
      text += `<rect class="a tx1" x="${GX}" y="${ly - 14}" width="14" height="14" rx="3" fill="${t.levels[3]}"/>` + T(GX + 26, ly, cfg.location, { size: 20, fill: t.muted, cls: 'a tx1' });
      A.rip('tx', 2, 56, 62, 'rise', 5);
      const handle = T(GX, 34, `// github.com/${cfg.username}`, { size: 15, fill: t.muted, cls: 'a tx1' });

      const body = `<defs><clipPath id="nmc">${clip}</clipPath><linearGradient id="swg" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${t.glow}" stop-opacity="0"/><stop offset=".5" stop-color="${t.glow}" stop-opacity=".85"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></linearGradient></defs>` +
        `<g class="fd">${photo}${bg}${lit}<g clip-path="url(#nmc)"><rect class="sw" opacity="0" x="${sweepX - 90}" y="${GY + NAME_ROW * PX - 4}" width="90" height="${7 * PX + 8}" fill="url(#swg)"/></g>${handle}${text}</g>`;
      return { body, css: A.css() };
    }
  };
}

/* 2. About (git log --graph) -------------------------------------------- */
function aboutCard() {
  const rows = cfg.about.slice(0, 5), w = 1280, y0 = 112, pitch = 64;
  const h = y0 + (rows.length - 1) * pitch + 54;
  return {
    id: 'about', w, h, alt: 'git log --graph of what I am up to: ' + rows.map(r => `${r.message} (${r.date})`).join('; '),
    make(t) {
      const A = anim(12), n = rows.length, to = 6 + (n - 1) * 10;
      A.rip('ab', n, 6, to, 'pop', 5); A.rip('at', n, 6, to, 'rise', 5); A.rip('ga', n, 6, to, 'grow', 5);
      A.raw('.ga{transform-origin:50% 0%}');
      let body = bar(t, w, '~/about  -  git log --graph --oneline');
      rows.forEach((r, i) => {
        const y = y0 + i * pitch;
        const hash = createHash('sha1').update(r.message).digest('hex').slice(0, 7);
        if (i > 0) body += `<rect class="a ga ga${i}" x="56" y="${y - pitch + 3}" width="4" height="${pitch - 18}" rx="2" fill="${t.levels[2]}"/>`;
        body += `<rect class="a ab${i}" x="49" y="${y - 15}" width="18" height="18" rx="4" fill="${i === 0 ? t.levels[4] : t.levels[3]}"/>`;
        const head = i === 0 ? ` <tspan font-weight="700" fill="${t.levels[4]}">(HEAD -&gt; main)</tspan>` : '';
        const maxMsg = Math.floor((1240 - 150 - (92 + 8 * 12.6 + (i === 0 ? 15 * 12.6 : 0))) / 12.6);
        body += `<text class="a at${i}" x="92" y="${y}" font-size="21" fill="${t.text}"><tspan font-weight="700" fill="${t.accent}">${hash}</tspan>${head} ${esc(cut(r.message, maxMsg))}</text>`;
        body += T(1240, y, r.date, { size: 17, fill: t.muted, anchor: 'end', cls: `a at${i}` });
      });
      return { body: `<g class="fd">${body}</g>`, css: A.css() };
    }
  };
}

/* 3. Stack ---------------------------------------------------------------- */
function stackCard() {
  const items = cfg.stack.slice(0, 16), w = 1280, TILE = 136, GAP = 16, rows = Math.ceil(items.length / 8);
  const h = 88 + rows * (TILE + GAP) - GAP + 40;
  return {
    id: 'stack', w, h, alt: 'Tech stack: ' + items.join(', '),
    make(t) {
      const A = anim(12);
      A.rip('st', items.length, 6, 42, 'flip', 5);
      let body = bar(t, w, `~/stack  -  ${items.length} tools`);
      items.forEach((name, i) => {
        const x = 40 + (i % 8) * (TILE + GAP), y = 88 + Math.floor(i / 8) * (TILE + GAP);
        body += `<g class="a st${i}"><rect x="${x}" y="${y}" width="${TILE}" height="${TILE}" rx="12" fill="${t.levels[0]}" stroke="${t.border}" stroke-width="1.5"/>` +
          icon(name, 56, x + TILE / 2 - 28, y + 26, t.accent) +
          T(x + TILE / 2, y + 112, cut(name, 13), { size: 16, fill: t.text, anchor: 'middle' }) + '</g>';
      });
      return { body: `<g class="fd">${body}</g>`, css: A.css() };
    }
  };
}

/* 4. Stats (half) ---------------------------------------------------------- */
function statsCard() {
  const w = 630, h = 410, s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  return {
    id: 'stats', w, h, alt: `GitHub stats for the last year: ${items.map(([k, v]) => `${v} ${k}`).join(', ')}${SAMPLE ? ' (sample data)' : ''}.`,
    make(t) {
      const A = anim(11), MAXB = 9, BH = 22, BP = 27, BASE = 345, colW = (w - 80) / 5;
      const vmax = Math.max(...items.map(i => i[1]), 1);
      const colors = ramp(t.levels[3], t.levels[4], MAXB);
      A.rip('bl', 40, 6, 44, 'drop', 4); A.rip('nu', 8, 20, 52, 'rise', 4);
      let body = bar(t, w, '~/stats  -  last 12 months') + (SAMPLE ? sampleTag(t, w) : '');
      items.forEach(([label, v], ti) => {
        const n = v > 0 ? Math.max(1, Math.round((MAXB * Math.log(1 + v)) / Math.log(1 + vmax))) : 0;
        const cx = 40 + ti * colW + colW / 2;
        for (let b = 0; b < n; b++) {
          const st = 6 + ti * 4 + b * 1.8;
          body += `<rect class="a bl${pickR(st, 6, 6 + 16 + 8 * 1.8, 40)}" x="${f2(cx - 35)}" y="${BASE - (b + 1) * BP + (BP - BH)}" width="70" height="${BH}" rx="4" fill="${colors[b]}"/>`;
        }
        const topY = BASE - Math.max(n, 0) * BP;
        body += T(cx, topY - 8, fmtNum(v), { size: 24, bold: true, fill: t.text, anchor: 'middle', cls: `a nu${pickR(6 + ti * 4 + n * 1.8, 6, 6 + 16 + 8 * 1.8, 8)}` });
        body += T(cx, BASE + 30, label, { size: 16, fill: t.muted, anchor: 'middle' });
      });
      // baseline is static, towers + numbers animate
      const base = `<rect x="40" y="${BASE + 6}" width="${w - 80}" height="2" rx="1" fill="${t.border}"/>`;
      return { body: base + `<g class="fd">${body}</g>`, css: A.css() };
    }
  };
}

/* 5. Languages (half) ------------------------------------------------------- */
function langCard() {
  const w = 630, h = 410;
  const langs = (data.languages ?? []).filter(l => l.size > 0);
  const total = sum(langs.map(l => l.size));
  const top = langs.slice(0, 5), other = total - sum(top.map(l => l.size));
  const groups = [...top.map(l => ({ name: l.name, size: l.size })), ...(other > 0 ? [{ name: 'Other', size: other, other: true }] : [])];
  let counts = [];
  if (total > 0) {
    const raw = groups.map(g => (g.size / total) * 100), base = raw.map(Math.floor);
    let rem = 100 - sum(base);
    raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rem > 0) { base[i]++; rem--; } });
    counts = base;
  }
  return {
    id: 'languages', w, h,
    alt: 'Top languages: ' + groups.map((g, i) => `${g.name} ${counts[i]}%`).join(', ') + (SAMPLE ? ' (sample data)' : ''),
    make(t) {
      const A = anim(11), PITCH = 28, GX = 40, GY = 84;
      A.rip('lq', 50, 6, 56, 'pop', 4);
      const cols = [t.levels[4], t.levels[3], t.levels[2], t.levels[1], mix(t.levels[1], t.levels[0], 0.5)].slice(0, top.length);
      const otherCol = mix(t.card, t.muted, 0.35);
      let body = bar(t, w, '~/languages  -  1 square = 1%') + (SAMPLE ? sampleTag(t, w) : '');
      let base = '', fill = '', idx = 0;
      for (let i = 0; i < 100; i++) base += `<rect x="${GX + (i % 10) * PITCH}" y="${GY + Math.floor(i / 10) * PITCH}" width="23" height="23" rx="4" fill="${t.levels[0]}"/>`;
      groups.forEach((g, gi) => {
        const col = g.other ? otherCol : cols[gi];
        for (let k = 0; k < counts[gi]; k++, idx++) {
          fill += `<rect class="a lq${Math.min(49, Math.floor(idx / 2))}" x="${GX + (idx % 10) * PITCH}" y="${GY + Math.floor(idx / 10) * PITCH}" width="23" height="23" rx="4" fill="${col}"/>`;
        }
      });
      let legend = '';
      groups.forEach((g, gi) => {
        const y = 118 + gi * 40, col = g.other ? otherCol : cols[gi];
        legend += `<rect class="a lg0" x="360" y="${y - 15}" width="18" height="18" rx="4" fill="${col}"/>` +
          T(388, y, cut(g.name, 12), { size: 18, fill: t.text, cls: 'a lg0' }) + T(590, y, `${counts[gi]}%`, { size: 18, bold: true, fill: t.muted, anchor: 'end', cls: 'a lg0' });
      });
      if (!groups.length) legend = T(360, 130, 'No language data yet', { size: 18, fill: t.muted });
      A.rip('lg', 1, 50, 50, 'rise', 5);
      return { body: body + base + `<g class="fd">${fill}${legend}</g>`, css: A.css() };
    }
  };
}

/* 6. Streak ------------------------------------------------------------------ */
function streakCard() {
  const w = 1280, h = 340, days = data.calendar.days;
  const { best, cur } = streaks(days);
  const total = data.calendar.total;
  return {
    id: 'streak', w, h,
    alt: `Contribution graph for the last year: ${total} contributions, current streak ${cur.len} days, longest streak ${best.len} days${SAMPLE ? ' (sample data)' : ''}.`,
    make(t) {
      const A = anim(14), PITCH = 16, SZ = 13, GX = 40, GY = 156;
      const max = Math.max(...days.map(d => d.count), 1);
      const level = c => (c <= 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4)));
      const weeks = Math.max(...days.map(d => d.week)) + 1;
      A.rip('gc', 27, 4, 26, 'pop', 4);
      let body = bar(t, w, '~/streak  -  contribution graph, last 12 months') + (SAMPLE ? sampleTag(t, w) : '');
      let cells = '', months = '', lastMonth = -1;
      days.forEach(d => {
        const x = GX + d.week * PITCH, y = GY + d.weekday * PITCH, lv = level(d.count);
        cells += `<rect class="a gc${pickR(d.week, 0, weeks - 1, 27)}" x="${x}" y="${y}" width="${SZ}" height="${SZ}" rx="3" fill="${t.levels[lv]}"/>`;
        const m = D_(d.date).getUTCMonth();
        if (d.weekday === 0 && m !== lastMonth && d.week < weeks - 2) { lastMonth = m; months += T(x, GY - 12, MONTHS[m], { size: 13, fill: t.muted }); }
      });
      // longest streak lights up one day at a time
      let lit = '';
      const L = best.len;
      A.rip('sl', 40, 30, 66, 'pop', 3);
      for (let i = best.from; i <= best.to && L > 0; i++) {
        const d = days[i], k = i - best.from;
        const b = L > 40 ? Math.floor((k * 40) / L) : k;
        lit += `<rect class="a sl${b}" x="${GX + d.week * PITCH - 1.5}" y="${GY + d.weekday * PITCH - 1.5}" width="${SZ + 3}" height="${SZ + 3}" rx="4" fill="${t.levels[3]}" stroke="${t.text}" stroke-width="1.5"/>`;
      }
      // legend
      let legend = T(GX, 310, 'Less', { size: 13, fill: t.muted });
      for (let i = 0; i < 5; i++) legend += `<rect x="${GX + 42 + i * 18}" y="299" width="13" height="13" rx="3" fill="${t.levels[i]}"/>`;
      legend += T(GX + 42 + 5 * 18 + 6, 310, 'More', { size: 13, fill: t.muted });
      legend += `<rect x="${GX + 230}" y="298" width="15" height="15" rx="4" fill="${t.levels[3]}" stroke="${t.text}" stroke-width="1.5"/>` + T(GX + 254, 310, 'longest streak', { size: 13, fill: t.muted });
      // right column
      const RX = 944;
      const range = (s, e) => `${fmtDate(days[s].date)} - ${fmtDate(days[e].date)}`;
      const blocks = [
        ['TOTAL CONTRIBUTIONS', fmtNum(total), days.length ? range(0, days.length - 1) : ''],
        ['CURRENT STREAK', `${cur.len} ${cur.len === 1 ? 'day' : 'days'}`, cur.len ? range(cur.from, cur.to) : 'No active streak'],
        ['LONGEST STREAK', `${best.len} ${best.len === 1 ? 'day' : 'days'}`, best.len ? range(best.from, best.to) : 'No streak yet']
      ];
      A.rip('sn', 3, 68, 76, 'rise', 5);
      let right = `<rect x="916" y="74" width="1.5" height="236" fill="${t.border}"/>`;
      blocks.forEach(([lab, num, sub], i) => {
        const y = 90 + i * 84;
        right += T(RX, y, lab, { size: 14, fill: t.muted, cls: `a sn${i}` }) + T(RX, y + 38, num, { size: 40, bold: true, fill: i === 0 ? t.text : t.accent, cls: `a sn${i}` }) + T(RX, y + 60, sub, { size: 14, fill: t.muted, cls: `a sn${i}` });
      });
      return { body: body + `<g class="fd">${months}${cells}${lit}${right}</g>` + legend, css: A.css() };
    }
  };
}

/* 7. Projects ---------------------------------------------------------------- */
function projHeadCard() {
  const w = 1280, h = 166;
  return {
    id: 'projects', w, h, alt: `Projects: ${cfg.projects.length} selected repositories.`,
    make(t) {
      const A = anim(10), cmd = '$ ls -la ~/projects';
      A.rip('ty', cmd.length, 5, 24, 'fade', 2); A.rip('pc', 12, 8, 40, 'pop', 4); A.rip('pn', 1, 30, 30, 'rise', 5);
      const r = rng('projects');
      let mini = '';
      for (let row = 0; row < 3; row++) for (let col = 0; col < 12; col++) {
        const v = r(); const lv = v < 0.3 ? 0 : v < 0.55 ? 1 : v < 0.78 ? 2 : v < 0.93 ? 3 : 4;
        mini += `<rect class="a pc${col}" x="${1060 + col * 15}" y="${72 + row * 15}" width="12" height="12" rx="3" fill="${t.levels[lv]}"/>`;
      }
      let body = bar(t, w, '~/projects');
      body += `<g class="fd">${typed(40, 112, cmd, 30, i => (i < 1 ? t.accent : t.text), i => `a ty${i}`, true)}${T(40, 146, `${cfg.projects.length} repositories`, { size: 16, fill: t.muted, cls: 'a pn0' })}${mini}</g>`;
      return { body, css: A.css() };
    }
  };
}
function projectCard(p, idx) {
  const w = 630, h = 272;
  return {
    id: `project-${idx + 1}`, w, h, href: p.url, alt: `${p.name}: ${p.description} Language: ${p.language}. Tags: ${p.tags.join(', ')}.`,
    make(t) {
      const A = anim(10 + (idx % 3));
      A.rip('mc', 16, 5 + idx * 2, 20 + idx * 2, 'pop', 4); A.rip('pt', 5, 14 + idx * 2, 34 + idx * 2, 'rise', 5);
      const r = rng(p.name);
      let mini = '';
      for (let row = 0; row < 2; row++) for (let col = 0; col < 8; col++) {
        const v = r(); const lv = v < 0.3 ? 0 : v < 0.55 ? 1 : v < 0.78 ? 2 : v < 0.93 ? 3 : 4;
        mini += `<rect class="a mc${row * 8 + col}" x="${w - 28 - 8 * 14 + col * 14}" y="${18 + row * 14}" width="11" height="11" rx="3" fill="${t.levels[lv]}"/>`;
      }
      let body = bar(t, w, `~/projects/${cut(p.name, 22)}`);
      body += `<g class="fd">${mini}`;
      body += T(40, 106, cut(p.name, 30), { size: 30, bold: true, fill: t.text, cls: 'a pt0' });
      wrap(p.description, 53, 3).forEach((ln, i) => { body += T(40, 148 + i * 26, ln, { size: 17, fill: t.muted, cls: 'a pt1' }); });
      const ly = 244;
      body += `<rect class="a pt2" x="40" y="${ly - 14}" width="14" height="14" rx="3" fill="${t.levels[3]}"/>` + T(64, ly, cut(p.language, 14), { size: 17, fill: t.text, cls: 'a pt2' });
      let tx = 64 + Math.min(p.language.length, 14) * 10.2 + 30;
      p.tags.slice(0, 3).forEach((tag, i) => {
        const lab = cut(tag, 12), tw = lab.length * 9 + 22;
        if (tx + tw > w - 30) return;
        body += `<g class="a pt${3 + Math.min(i, 1)}"><rect x="${f2(tx)}" y="${ly - 21}" width="${f2(tw)}" height="28" rx="7" fill="${t.levels[0]}" stroke="${t.border}"/>${T(tx + tw / 2, ly - 2, lab, { size: 15, fill: t.muted, anchor: 'middle' })}</g>`;
        tx += tw + 10;
      });
      body += '</g>';
      return { body, css: A.css() };
    }
  };
}

/* 8. Links ---------------------------------------------------------------------- */
function linkCard(l, idx) {
  const w = 280, h = 100;
  return {
    id: `link-${idx + 1}`, w, h, href: l.url, alt: `${l.label}: ${l.handle}`,
    make(t) {
      const A = anim(10 + (idx % 4));
      A.rip('ln', 2, 6 + idx * 3, 14 + idx * 3, 'pop', 4); A.rip('lt', 2, 10 + idx * 3, 18 + idx * 3, 'rise', 5);
      const body = `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="none" stroke="${t.levels[3]}" stroke-width="1.5" opacity=".55"/><g class="fd">` +
        `<g class="a ln0"><rect x="24" y="22" width="56" height="56" rx="12" fill="${t.levels[3]}"/>${icon(l.icon || l.label, 30, 37, 35, t.card)}</g>` +
        T(98, 50, cut(l.label, 12), { size: 22, bold: true, fill: t.text, cls: 'a lt0' }) + T(98, 74, cut(l.handle, 19), { size: 14, fill: t.muted, cls: 'a lt1' }) + '</g>';
      return { body, css: A.css() };
    }
  };
}

/* 9. Footer ----------------------------------------------------------------------- */
function footerCard() {
  const w = 1280, h = 232;
  return {
    id: 'footer', w, h, alt: 'git push origin main - Everything up-to-date',
    make(t) {
      const A = anim(11), cmd = '$ git push origin main';
      A.rip('ty', cmd.length, 5, 22, 'fade', 2); A.rip('pb', 40, 26, 54, 'pop', 3); A.rip('ok', 2, 58, 64, 'rise', 5);
      const cols = ramp(t.levels[1], t.levels[3], 40);
      let base = '', fill = '';
      for (let i = 0; i < 40; i++) {
        base += `<rect x="${40 + i * 30}" y="128" width="24" height="24" rx="5" fill="${t.levels[0]}"/>`;
        fill += `<rect class="a pb${i}" x="${40 + i * 30}" y="128" width="24" height="24" rx="5" fill="${cols[i]}"/>`;
      }
      const body = bar(t, w, '~/push') + base +
        `<g class="fd">${typed(40, 104, cmd, 26, i => (i < 1 ? t.accent : t.text), i => `a ty${i}`, true)}${fill}` +
        `<rect class="a ok0" x="40" y="${176}" width="20" height="20" rx="5" fill="${t.levels[4]}"/>` + T(74, 194, 'Everything up-to-date', { size: 24, bold: true, fill: t.text, cls: 'a ok1' }) + '</g>';
      return { body, css: A.css() };
    }
  };
}

/* ================================================================== output */
const fontBuf = { 400: null, 700: null };
const fontCache = new Map();
async function fontCss(chars) {
  const key = [...new Set(chars)].sort().join('');
  if (fontCache.has(key)) return fontCache.get(key);
  let css = '';
  for (const wgt of [400, 700]) {
    fontBuf[wgt] ??= readFileSync(P(`node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${wgt}-normal.woff2`));
    const sub = await subsetFont(fontBuf[wgt], key, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${wgt};src:url(data:font/woff2;base64,${Buffer.from(sub).toString('base64')}) format('woff2')}`;
  }
  fontCache.set(key, css);
  return css;
}

async function emit(def) {
  const made = {};
  for (const k of ['light', 'dark']) made[k] = def.make(THEMES[k]);
  const chars = (made.light.body.replace(/<[^>]*>/g, '') + '&<>"\'0123456789 ').replace(/&amp;|&lt;|&gt;|&quot;/g, '');
  const font = await fontCss(chars);
  for (const k of ['light', 'dark']) {
    const t = THEMES[k], { body, css } = made[k];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${def.w}" height="${def.h}" viewBox="0 0 ${def.w} ${def.h}" role="img" aria-label="${esc(def.alt)}"><title>${esc(def.alt)}</title><style>${font}text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}${css}</style><rect x=".75" y=".75" width="${def.w - 1.5}" height="${def.h - 1.5}" rx="14" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>${body}</svg>`;
    writeFileSync(P('profile/cards', `${def.id}-${k}.svg`), svg);
  }
}

const pic = (def, width) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${def.id}-dark.svg"><img src="profile/cards/${def.id}-light.svg" alt="${esc(def.alt)}" width="${width}"></picture>`;
  return def.href ? `<a href="${esc(def.href)}">${img}</a>` : img;
};

async function main() {
  mkdirSync(P('profile/cards'), { recursive: true });
  for (const f of readdirSync(P('profile/cards'))) if (f.endsWith('.svg')) rmSync(P('profile/cards', f));
  const face = await loadFace();
  const header = headerCard(face), about = aboutCard(), stack = stackCard(), stats = statsCard(), langs = langCard(),
    streak = streakCard(), projHead = projHeadCard(), projects = cfg.projects.slice(0, 4).map(projectCard),
    links = cfg.links.slice(0, 4).map(linkCard), footer = footerCard();
  const all = [header, about, stack, stats, langs, streak, projHead, ...projects, ...links, footer];
  for (const d of all) await emit(d);

  const p = (...x) => `<p align="center">\n${x.join('\n')}\n</p>`;
  const readme = [
    '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
    p(pic(header, '100%')), p(pic(about, '100%')), p(pic(stack, '100%')),
    p(pic(stats, '49%'), pic(langs, '49%')), p(pic(streak, '100%')),
    p(pic(projHead, '100%')),
    p(pic(projects[0], '49%'), pic(projects[1], '49%')),
    ...(projects.length > 2 ? [p(pic(projects[2], '49%'), pic(projects[3] ?? projects[2], '49%'))] : []),
    p(...links.map(l => pic(l, '23%'))),
    p(pic(footer, '100%')), ''
  ].join('\n\n');
  writeFileSync(P('README.md'), readme);
  console.log(`Rendered ${all.length * 2} SVG cards and README.md${SAMPLE ? ' (sample data)' : ''}.`);
}
main().catch(e => { console.error(e); process.exit(1); });
