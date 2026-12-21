// Draws every profile card (light + dark) as an animated SVG, then writes README.md
// and a local preview page. Run: node profile/render.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as si from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const cardsDir = path.join(here, 'cards');
fs.mkdirSync(cardsDir, { recursive: true });

// ---------- data (real if fetched, otherwise clearly-labelled sample) ----------
const dataFile = path.join(here, 'data/github.json');
const real = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : null;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleData() {
  const r = rng(7);
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - end.getUTCDay() - 52 * 7);
  const days = [];
  for (let d = new Date(start), i = 0; d <= end; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const hot = i > 190 && i < 228;
    let count = hot ? 2 + Math.floor(r() * 8) : r() < 0.5 ? Math.floor(r() * r() * 12) : 0;
    const level = count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : count < 9 ? 3 : 4;
    days.push({ date: d.toISOString().slice(0, 10), count, level });
  }
  return {
    sample: true,
    commits: 1284, prs: 96, issues: 41, stars: 52, repos: 14,
    totalContributions: days.reduce((s, d) => s + d.count, 0),
    days,
    languages: [
      { name: 'JavaScript', bytes: 46 }, { name: 'Python', bytes: 24 }, { name: 'HTML', bytes: 14 },
      { name: 'CSS', bytes: 9 }, { name: 'C++', bytes: 7 },
    ],
  };
}
const data = real ? { ...real, sample: false } : sampleData();
if (!real) console.log('No fetched data: using sample data (cards get a "Sample data" label).');

// ---------- themes ----------
const themes = {};
for (const mode of ['dark', 'light']) {
  const t = cfg.theme[mode];
  themes[mode] = {
    mode, ...t,
    tile: t.tile ?? (mode === 'dark' ? '#0F182B' : '#FFFFFF'),
    sweep: t.sweep ?? (mode === 'dark' ? '#EAFBFF' : '#FFFFFF'),
    accent: t.squares[3], hi: t.squares[4],
  };
}

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const lerpHex = (a, b, t) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
const lum = (h) => { const [r, g, b] = hexToRgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const fmtNum = (n) => Number(n).toLocaleString('en-US');
const fmtDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const CHAR = 0.6; // JetBrains Mono advance width in em
function wrap(text, max) {
  const lines = []; let cur = '';
  for (const w of text.split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

// 7 face shades: empty, then 6 steps across the accent ramp
function faceShades(th) {
  const s = th.squares, out = [s[0]];
  for (let i = 0; i < 6; i++) {
    const pos = (i / 5) * 3, k = Math.min(2, Math.floor(pos));
    out.push(lerpHex(s[1 + k], s[2 + k], pos - k));
  }
  return out;
}

// ---------- fonts ----------
const fontDir = path.join(root, 'node_modules/@fontsource/jetbrains-mono/files');
const fontBuf = {
  400: fs.readFileSync(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2')),
  700: fs.readFileSync(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2')),
};
async function fontCss(chars) {
  const text = [...chars].join('');
  let css = '';
  for (const w of [400, 700]) {
    const b = await subsetFont(fontBuf[w], text, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JB';font-weight:${w};src:url(data:font/woff2;base64,${b.toString('base64')}) format('woff2')}`;
  }
  return css;
}

// ---------- card base ----------
class Card {
  constructor(w, h, th, T = 12) {
    this.w = w; this.h = h; this.th = th; this.T = T;
    this.chars = new Set(' '); this.delays = new Set(); this.body = []; this.defs = []; this.extraCss = '';
    this.add(`<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="14" fill="${th.card}" stroke="${th.border}"/>`);
  }
  add(s) { this.body.push(s); }
  d(sec) { const n = Math.round(sec * 20); this.delays.add(n); return 'd' + n; }
  text(x, y, str, o = {}) {
    for (const ch of String(str)) this.chars.add(ch);
    const { size = 15, weight = 400, fill = this.th.text, anchor = 'start', cls = '' } = o;
    return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}>${esc(str)}</text>`;
  }
  title(name, sub) {
    this.add(`<rect class="p ${this.d(0)}" x="48" y="31" width="12" height="12" rx="2.5" fill="${this.th.accent}"/>`);
    this.add(this.text(70, 42, name, { weight: 700, size: 18 }));
    if (sub) this.add(this.text(70 + name.length * 10.8 + 14, 42, sub, { size: 13, fill: this.th.muted }));
    if (data.sample && this.sampleLabel) this.add(this.text(this.w - 48, 42, 'Sample data', { size: 12, fill: this.th.muted, anchor: 'end' }));
  }
  async svg() {
    const th = this.th, T = this.T;
    const q = th.squares.map((c, i) => `.q${i}{fill:${c}}`).join('');
    const f = faceShades(th).map((c, i) => `.f${i}{fill:${c}}`).join('');
    const dl = [...this.delays].map((n) => `.d${n}{animation-delay:${(n / 20).toFixed(2)}s}`).join('');
    const kf = `
@keyframes pop{0%{opacity:0;transform:scale(.3)}5%{opacity:1;transform:scale(1.15)}8%{opacity:1;transform:scale(1)}82%{opacity:1;transform:scale(1)}90%{opacity:0;transform:scale(.3)}100%{opacity:0;transform:scale(.3)}}
@keyframes slide{0%{opacity:0;transform:translateX(-16px)}6%{opacity:1;transform:none}82%{opacity:1;transform:none}90%{opacity:0;transform:translateX(16px)}100%{opacity:0;transform:translateX(16px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%{opacity:1;transform:scaleX(1.06)}9%{opacity:1;transform:scaleX(1)}82%{opacity:1;transform:scaleX(1)}90%{opacity:0;transform:scaleX(0)}100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-36px)}6%{opacity:1;transform:translateY(3px)}9%{opacity:1;transform:none}82%{opacity:1;transform:none}90%{opacity:0;transform:translateY(8px)}100%{opacity:0;transform:translateY(8px)}}
@keyframes grow{0%{opacity:1;transform:scaleY(0)}22%{opacity:1;transform:scaleY(1)}82%{opacity:1;transform:scaleY(1)}90%{opacity:0;transform:scaleY(1)}100%{opacity:0;transform:scaleY(0)}}`;
    const css = `${await fontCss(this.chars)}
text{font-family:'JB',ui-monospace,Menlo,monospace}
.p,.sl,.fl,.dr,.gr{transform-box:fill-box;transform-origin:center}
.gr{transform-origin:top}
.p{animation:pop ${T}s ease-out infinite backwards}
.sl{animation:slide ${T}s ease-out infinite backwards}
.fl{animation:flip ${T}s ease-out infinite backwards}
.dr{animation:drop ${T}s ease-out infinite backwards}
.gr{animation:grow ${T}s ease-out infinite backwards}
${q}${f}.fb{fill:${lerpHex(th.squares[0], th.squares[1], 0.45)}}${dl}${kf}${this.extraCss}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img"><style>${css}</style>${this.defs.length ? `<defs>${this.defs.join('')}</defs>` : ''}${this.body.join('')}</svg>`;
  }
}

// ---------- logos ----------
const ALIAS = { css3: 'css', 'express.js': 'express' };
function iconKey(name) {
  let k = name.toLowerCase();
  k = ALIAS[k] ?? k.replace(/\.js$/, 'dotjs').replace(/\.io$/, 'dotio').replace(/\+\+/, 'plusplus');
  k = k.replace(/[^a-z0-9]/g, '');
  return 'si' + k[0].toUpperCase() + k.slice(1);
}
function logo(name, th) {
  const icon = name.toLowerCase() === 'java' ? null : si[iconKey(name)];
  if (icon) {
    let col = '#' + icon.hex;
    const l = lum(col);
    if ((th.mode === 'dark' && l < 0.2) || (th.mode === 'light' && l > 0.75)) col = th.text;
    return `<path d="${icon.path}" fill="${col}"/>`;
  }
  const c = th.text, k = name.toLowerCase();
  const stroke = `fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
  if (k === 'java') return `<g ${stroke}><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c1 1.2-1 2-.2 3.5M12 3.5c1 1.2-1 2-.2 3.5"/></g>`;
  if (k === 'sql') return `<g ${stroke}><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/></g>`;
  if (k === 'linkedin') return `<g ${stroke}><rect x="3" y="3" width="18" height="18" rx="3.5"/><path d="M8 10.5V17M12 17v-6.5M12 13.2c0-1.7 1.2-2.7 2.6-2.7 1.5 0 2.4 1 2.4 2.7V17"/><circle cx="8" cy="7.6" r=".4"/></g>`;
  return `<rect x="3" y="3" width="18" height="18" rx="4" ${stroke}/>`;
}

// ---------- 5x7 pixel font ----------
const G = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  '0': '01110 10001 10011 10101 11001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00110 01000 10000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '00110 01000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};

// ---------- face (computed once) ----------
async function faceLevels() {
  const a = cfg.avatar, N = a.grid ?? 40;
  let img = sharp(path.join(root, a.file));
  if (a.crop) img = img.extract({ left: a.crop.left, top: a.crop.top, width: a.crop.size, height: a.crop.size });
  // blur first so pencil hatching becomes smooth tone instead of noisy lines
  const sigma = Math.max(0.5, ((a.crop?.size ?? 300) / N) * (a.blur ?? 0.55));
  const { data: px } = await img.greyscale().blur(sigma).resize(N, N, { fit: 'cover', kernel: 'lanczos3' }).sharpen({ sigma: 1.2, m1: 0, m2: a.sharp ?? 3 }).raw().toBuffer({ resolveWithObject: true });
  const paper = [...px].sort((x, y) => y - x)[Math.floor(px.length * 0.08)] / 255; // light paper tone
  const out = [];
  for (let i = 0; i < N * N; i++) {
    const ink = Math.max(0, paper - px[i] / 255 - 0.03) / (a.range ?? 0.55);
    out.push(Math.max(0, Math.min(6, Math.round(Math.pow(Math.min(1, ink), a.gamma ?? 0.8) * 6))));
  }
  // Dark mode: flip the shades so the face is lit and the pencil lines are dark.
  // Everything connected to the picture edge through blank cells is background and stays empty.
  const wall = out.map((v) => v >= 1);
  const dil = wall.map((w, i) => {
    if (w) return true;
    const x = i % N, y = Math.floor(i / N);
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => wall[(y + dy) * N + (x + dx)] && x + dx >= 0 && x + dx < N && y + dy >= 0 && y + dy < N);
  });
  const bg = new Array(N * N).fill(false), stack = [];
  for (let i = 0; i < N; i++) for (const j of [i, (N - 1) * N + i, i * N, i * N + N - 1]) if (!dil[j] && !bg[j]) { bg[j] = true; stack.push(j); }
  while (stack.length) {
    const j = stack.pop(), x = j % N, y = Math.floor(j / N);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const k = ny * N + nx;
      if (!dil[k] && !bg[k]) { bg[k] = true; stack.push(k); }
    }
  }
  const dark = out.map((v, i) => (bg[i] ? (v >= 1 ? 1 : 0) : Math.max(1, 6 - v)));
  const cut = Math.round(N * (a.cutBottom ?? 0.9));
  for (let i = cut * N; i < N * N; i++) { out[i] = out[(cut - 1) * N + (i % N)]; dark[i] = dark[(cut - 1) * N + (i % N)]; }
  // Fill the empty dots beside the chest so the shoulders end in one solid block.
  const sTop = Math.round(N * (a.fillFrom ?? 0.76));
  for (const arr of [out, dark]) {
    for (let x = 0; x < N; x++) {
      let base = 0;
      for (let y = sTop - 1; y >= sTop - 6 && !base; y--) base = arr[y * N + x];
      for (let y = sTop; y < N; y++) if (arr[y * N + x] === 0) arr[y * N + x] = base || 1;
    }
  }
  return { light: out, dark };
}

// ---------- cards ----------
async function headerCard(th, face) {
  const c = new Card(1280, 420, th, 14);
  const dxy = (r, k) => (r + k) * (0.035 * 40 / Math.round(Math.sqrt(face.length)));
  // face
  const N = Math.round(Math.sqrt(face.length)), fx = 40, fy = 30, px = 360 / N, fc = (px - (N > 48 ? 0.9 : 1)).toFixed(2);
  for (let r = 0; r < N; r++) for (let k = 0; k < N; k++) {
    const l = face[r * N + k];
    const attrs = `x="${(fx + k * px).toFixed(2)}" y="${(fy + r * px).toFixed(2)}" width="${fc}" height="${fc}" rx="${(px * 0.2).toFixed(2)}"`;
    c.add(l === 0 ? `<rect class="f0" ${attrs}/>` : `<rect class="p ${c.d(dxy(r, k))} f${l}" ${attrs}/>`);
  }
  // name grid
  const name = cfg.headerName.toUpperCase();
  const need = name.length * 6 - 1;
  const cols = Math.max(41, need + 2), rows = 9;
  const gx = 460, gw = 780;
  const pitch = Math.floor((gw / cols) * 10) / 10, cell = pitch - 3, gy = 40;
  const off = Math.floor((cols - need) / 2);
  const lit = new Set();
  [...name].forEach((ch, li) => {
    const rowsG = (G[ch] ?? G[' ']).split(' ');
    rowsG.forEach((row, r) => [...row].forEach((v, k) => { if (v === '1') lit.add(`${r + 1},${off + li * 6 + k}`); }));
  });
  const rand = rng(11);
  const clip = [];
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const x = (gx + k * pitch).toFixed(1), y = (gy + r * pitch).toFixed(1);
    const v = rand();
    const l = v < 0.7 ? 0 : 'b';
    const attrs = `x="${x}" y="${y}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="2.5"`;
    c.add(l === 0 ? `<rect class="q0" ${attrs}/>` : `<rect class="p ${c.d(0.3 + rand() * 1.2)} fb" ${attrs}/>`);
    if (lit.has(`${r},${k}`)) {
      c.add(`<rect class="p ${c.d(1.6 + k * 0.045)} q3" ${attrs}/>`);
      clip.push(`<rect ${attrs}/>`);
    }
  }
  c.defs.push(`<clipPath id="nm">${clip.join('')}</clipPath>`);
  c.defs.push(`<linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="${th.sweep}" stop-opacity="0"/><stop offset=".5" stop-color="${th.sweep}" stop-opacity=".85"/><stop offset="1" stop-color="${th.sweep}" stop-opacity="0"/></linearGradient>`);
  const sweepTo = Math.round(cols * pitch + 200);
  c.extraCss += `.sw{transform-box:view-box;animation:sweep 14s ease-in-out infinite}@keyframes sweep{0%,22%{transform:translateX(0);opacity:0}24%{opacity:1}50%{transform:translateX(${sweepTo}px);opacity:1}52%,100%{transform:translateX(${sweepTo}px);opacity:0}}`;
  c.add(`<g clip-path="url(#nm)"><rect class="sw" x="${gx - 200}" y="${gy}" width="180" height="${(rows * pitch).toFixed(0)}" fill="url(#sg)"/></g>`);
  // role + location
  const lines = wrap(cfg.role, Math.floor(gw / (21 * CHAR)));
  let y = 340 - (lines.length - 1) * 28;
  lines.forEach((ln, i) => c.add(`<g class="sl ${c.d(2.6 + i * 0.2)}">${c.text(gx, y + i * 28, ln, { size: 21, weight: 700 })}</g>`));
  const ly = y + lines.length * 28 + 8;
  c.add(`<g class="sl ${c.d(3.1)}"><rect x="${gx}" y="${ly - 11}" width="11" height="11" rx="2" fill="${th.accent}"/>${c.text(gx + 22, ly, cfg.location, { size: 16, fill: th.muted })}</g>`);
  return c;
}

function hash7(s) { return crypto.createHash('sha1').update(s).digest('hex').slice(0, 7); }

async function aboutCard(th) {
  const items = cfg.about, n = items.length;
  const c = new Card(1280, 110 + (n - 1) * 42 + 52, th);
  c.title('about', 'git log --graph');
  const y0 = 106, step = 42, nx = 62;
  c.add(`<rect class="gr ${c.d(0.3)}" x="${nx - 2}" y="${y0}" width="4" height="${(n - 1) * step}" rx="2" fill="${th.accent}"/>`);
  items.forEach((it, i) => {
    const y = y0 + i * step, dl = 0.5 + i * 0.4;
    const node = i === 0
      ? `<rect x="${nx - 7}" y="${y - 7}" width="14" height="14" rx="3" fill="${th.card}" stroke="${th.accent}" stroke-width="2.5"/>`
      : `<rect x="${nx - 7}" y="${y - 7}" width="14" height="14" rx="3" fill="${th.accent}"/>`;
    c.add(`<g class="p ${c.d(dl)}">${node}</g>`);
    let tx = 100;
    let row = c.text(tx, y + 5, hash7(it.message + it.date), { size: 15, fill: th.muted });
    tx += 7 * 15 * CHAR + 24;
    if (i === 0) {
      const head = '(HEAD -> main)';
      row += c.text(tx, y + 5, head, { size: 16, weight: 700, fill: th.accent });
      tx += (head.length + 1) * 16 * CHAR + 4;
    }
    row += c.text(tx, y + 5, it.message, { size: 16 });
    row += c.text(1232, y + 5, it.date, { size: 13, fill: th.muted, anchor: 'end' });
    c.add(`<g class="sl ${c.d(dl + 0.1)}">${row}</g>`);
  });
  return c;
}

async function stackCard(th) {
  const items = cfg.stack, per = 8, rowsN = Math.ceil(items.length / per);
  const tile = 132, gap = 16, x0 = (1280 - (per * tile + (per - 1) * gap)) / 2, y0 = 76;
  const c = new Card(1280, y0 + rowsN * (tile + gap) - gap + 40, th);
  c.title('stack', `ls ~/stack | wc -l  ${items.length}`);
  items.forEach((name, i) => {
    const r = Math.floor(i / per), k = i % per;
    const x = x0 + k * (tile + gap), y = y0 + r * (tile + gap);
    c.add(`<g class="fl ${c.d(0.3 + i * 0.12)}"><rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="12" fill="${th.tile}" stroke="${th.border}"/>`
      + `<g transform="translate(${x + tile / 2 - 30} ${y + 20}) scale(2.5)">${logo(name, th)}</g>`
      + c.text(x + tile / 2, y + tile - 18, name, { size: 14, weight: 700, anchor: 'middle' }) + '</g>');
  });
  return c;
}

async function statsCard(th) {
  const c = new Card(630, 380, th); c.sampleLabel = true;
  c.title('stats', 'git shortlog');
  const stats = [['commits', data.commits], ['PRs', data.prs], ['issues', data.issues], ['stars', data.stars], ['repos', data.repos]];
  const bw = 64, bh = 20, step = 24, base = 330, maxB = 10;
  stats.forEach(([label, v], i) => {
    const x = 40 + i * 110 + (110 - bw) / 2;
    const nb = v <= 0 ? 0 : Math.max(1, Math.min(maxB, Math.round((Math.log10(v + 1) / Math.log10(10001)) * maxB)));
    for (let b = 0; b < nb; b++) {
      const col = lerpHex(th.squares[1], th.squares[4], nb === 1 ? 0.5 : b / (nb - 1));
      c.add(`<rect class="dr ${c.d(0.4 + i * 0.25 + b * 0.09)}" x="${x}" y="${base - (b + 1) * step + 4}" width="${bw}" height="${bh}" rx="4" fill="${col}"/>`);
    }
    const top = base - nb * step + 4;
    c.add(`<g class="sl ${c.d(0.8 + i * 0.25 + nb * 0.09)}">${c.text(x + bw / 2, top - 12, fmtNum(v), { size: 17, weight: 700, anchor: 'middle' })}</g>`);
    c.add(c.text(x + bw / 2, 360, label, { size: 14, fill: th.muted, anchor: 'middle' }));
  });
  return c;
}

function langPercents(langs) {
  const total = langs.reduce((s, l) => s + l.bytes, 0) || 1;
  const top = langs.slice(0, 6), rest = langs.slice(6).reduce((s, l) => s + l.bytes, 0);
  const items = top.map((l) => ({ name: l.name, bytes: l.bytes }));
  if (rest > 0) items.push({ name: 'Other', bytes: rest });
  const raw = items.map((i) => (i.bytes / total) * 100);
  const sq = raw.map(Math.floor);
  let left = 100 - sq.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { sq[i]++; left--; } });
  return items.map((it, i) => ({ ...it, squares: sq[i] })).filter((i) => i.squares > 0);
}

async function languagesCard(th) {
  const c = new Card(630, 380, th); c.sampleLabel = true;
  c.title('languages', 'each square = 1%');
  const items = langPercents(data.languages);
  const gx = 40, gy = 80, pitch = 28, cell = 24;
  let idx = 0;
  items.forEach((it, li) => {
    const col = th.langs[Math.min(li, 5)] && it.name !== 'Other' ? th.langs[li] : th.langs[6];
    for (let s = 0; s < it.squares; s++, idx++) {
      const r = Math.floor(idx / 10), k = idx % 10;
      c.add(`<rect class="p ${c.d(0.3 + idx * 0.03)}" x="${gx + k * pitch}" y="${gy + r * pitch}" width="${cell}" height="${cell}" rx="4" fill="${col}"/>`);
    }
    const ly = 108 + li * 38;
    c.add(`<g class="sl ${c.d(0.6 + li * 0.2)}"><rect x="348" y="${ly - 13}" width="15" height="15" rx="3" fill="${col}"/>${c.text(374, ly, it.name, { size: 16, weight: 700 })}${c.text(590, ly, it.squares + '%', { size: 16, fill: th.muted, anchor: 'end' })}</g>`);
  });
  return c;
}

function streakStats(days) {
  let best = { len: 0, start: 0, end: -1 }, cur = 0, s = 0;
  days.forEach((d, i) => {
    if (d.count > 0) { if (cur === 0) s = i; cur++; if (cur > best.len) best = { len: cur, start: s, end: i }; } else cur = 0;
  });
  let i = days.length - 1; if (days[i] && days[i].count === 0) i--;
  const end = i; let n = 0;
  while (i >= 0 && days[i].count > 0) { n++; i--; }
  return { best, current: { len: n, start: i + 1, end } };
}

async function streakCard(th) {
  const days = data.days;
  const { best, current } = streakStats(days);
  const c = new Card(1280, 360, th); c.sampleLabel = true;
  c.title('streak', 'contributions, last 12 months');
  const gx = 48, gy = 134, pitch = 17, cell = 14;
  const dow0 = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const pos = days.map((_, i) => ({ col: Math.floor((i + dow0) / 7), row: (i + dow0) % 7 }));
  // month labels
  let lastMonth = -1, lastCol = -9;
  days.forEach((d, i) => {
    const m = Number(d.date.slice(5, 7));
    if (m !== lastMonth && pos[i].col - lastCol >= 3 && pos[i].row < 4) {
      const name = new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
      c.add(c.text(gx + pos[i].col * pitch, gy - 10, name, { size: 11, fill: th.muted }));
      lastMonth = m; lastCol = pos[i].col;
    }
  });
  days.forEach((d, i) => {
    const { col, row } = pos[i];
    const attrs = `x="${gx + col * pitch}" y="${gy + row * pitch}" width="${cell}" height="${cell}" rx="3"`;
    c.add(d.level === 0 ? `<rect class="q0" ${attrs}/>` : `<rect class="p ${c.d(col * 0.045)} q${d.level}" ${attrs}/>`);
  });
  // longest streak lights up, one day at a time
  for (let i = best.start; i <= best.end && best.len > 0; i++) {
    const { col, row } = pos[i];
    c.add(`<rect class="p ${c.d(3 + (i - best.start) * 0.05)}" x="${gx + col * pitch - 1}" y="${gy + row * pitch - 1}" width="${cell + 2}" height="${cell + 2}" rx="3.5" fill="${th.hi}" stroke="${th.text}" stroke-width="1.5"/>`);
  }
  // legend
  const ly = gy + 7 * pitch + 22;
  c.add(c.text(gx, ly + 11, 'less', { size: 12, fill: th.muted }));
  th.squares.forEach((col, i) => c.add(`<rect x="${gx + 44 + i * 20}" y="${ly}" width="14" height="14" rx="3" fill="${col}"/>`));
  c.add(c.text(gx + 44 + 5 * 20 + 6, ly + 11, 'more', { size: 12, fill: th.muted }));
  c.add(c.text(gx + 44 + 5 * 20 + 70, ly + 11, 'outlined squares = longest streak', { size: 12, fill: th.muted }));
  // right-hand numbers
  const rx = 1010;
  const range = (a, b) => (a > b || !days[a] ? 'no streak yet' : `${fmtDate(days[a].date)} - ${fmtDate(days[b].date)}`);
  const blocks = [
    ['total contributions', fmtNum(data.totalContributions), `${fmtDate(days[0].date)} - ${fmtDate(days[days.length - 1].date)}`],
    ['current streak', `${current.len} ${current.len === 1 ? 'day' : 'days'}`, range(current.start, current.end)],
    ['longest streak', `${best.len} ${best.len === 1 ? 'day' : 'days'}`, range(best.start, best.end)],
  ];
  blocks.forEach(([label, val, sub], i) => {
    const y = 96 + i * 88;
    c.add(`<g class="sl ${c.d(0.4 + i * 0.25)}">${c.text(rx, y, label, { size: 13, fill: th.muted })}${c.text(rx, y + 34, val, { size: 32, weight: 700, fill: i === 2 ? th.accent : th.text })}${c.text(rx, y + 56, sub, { size: 12, fill: th.muted })}</g>`);
  });
  return c;
}

async function projectsTitleCard(th) {
  const c = new Card(1280, 84, th);
  c.title('projects', 'cd ~/projects && ls');
  return c;
}

async function projectCard(th, p, idx) {
  const c = new Card(630, 214, th);
  c.add(`<rect class="p ${c.d(0.1 + idx * 0.2)}" x="40" y="36" width="14" height="14" rx="3" fill="${th.accent}"/>`);
  c.add(`<g class="sl ${c.d(0.2 + idx * 0.2)}">${c.text(64, 49, p.name, { size: 22, weight: 700 })}</g>`);
  const lines = wrap(p.description, Math.floor(550 / (15 * CHAR)));
  lines.slice(0, 3).forEach((ln, i) => c.add(`<g class="sl ${c.d(0.4 + idx * 0.2 + i * 0.12)}">${c.text(40, 88 + i * 24, ln, { size: 15, fill: th.muted })}</g>`));
  const ry = 176;
  const langCol = th.langs[Math.max(0, ['JavaScript', 'Python', 'HTML', 'CSS', 'C++'].indexOf(p.language))] ?? th.accent;
  let x = 40 + 22 + p.language.length * 14 * CHAR + 26;
  c.add(`<g class="sl ${c.d(0.9 + idx * 0.2)}"><rect x="40" y="${ry - 12}" width="13" height="13" rx="3" fill="${langCol}"/>${c.text(62, ry, p.language, { size: 14, weight: 700 })}</g>`);
  p.tags.forEach((t, i) => {
    const w = t.length * 13 * CHAR + 22;
    c.add(`<g class="p ${c.d(1.1 + idx * 0.2 + i * 0.12)}"><rect x="${x.toFixed(1)}" y="${ry - 19}" width="${w.toFixed(1)}" height="26" rx="6" fill="none" stroke="${th.border}"/>${c.text((x + w / 2).toFixed(1), ry - 1, t, { size: 13, fill: th.muted, anchor: 'middle' })}</g>`);
    x += w + 8;
  });
  return c;
}

function linkWidth(n) { return n >= 4 ? 305 : n === 3 ? 410 : 630; }
async function linkCard(th, l, n, idx) {
  const w = linkWidth(n), c = new Card(w, 96, th);
  const lw = l.label.length * 18 * CHAR, total = 32 + 14 + lw, x0 = (w - total) / 2;
  c.add(`<g class="p ${c.d(0.2 + idx * 0.2)}"><g transform="translate(${x0} 32) scale(1.33)">${logo(l.icon, th)}</g>${c.text(x0 + 46, 54, l.label, { size: 18, weight: 700 })}</g>`);
  return c;
}

async function footerCard(th) {
  const c = new Card(1280, 138, th, 13);
  const cmd = '$ git push origin main', fs_ = 20, cw = fs_ * CHAR, x0 = 48, W = Math.ceil(cmd.length * cw);
  c.add(c.text(x0, 50, cmd, { size: fs_, weight: 700 }));
  c.add(`<rect class="cv" x="${x0}" y="24" width="${W + 4}" height="36" fill="${th.card}"/>`);
  c.add(`<rect class="cu" x="${x0}" y="30" width="${cw.toFixed(1)}" height="26" fill="${th.accent}"/>`);
  c.extraCss += `.cv,.cu{animation:ty 13s infinite backwards}@keyframes ty{0%,3%{transform:translateX(0)}3%{animation-timing-function:steps(${cmd.length},end)}14%{transform:translateX(${W}px)}88%{transform:translateX(${W}px);opacity:1}92%{opacity:0;transform:translateX(${W}px)}93%,100%{opacity:0;transform:translateX(0)}}`;
  const n = 45, bw = 18, bg = 8, bx = 48;
  for (let i = 0; i < n; i++) {
    const col = lerpHex(th.squares[1], th.squares[4], i / (n - 1));
    c.add(`<rect class="q0" x="${bx + i * (bw + bg)}" y="74" width="${bw}" height="16" rx="3"/>`);
    c.add(`<rect class="p ${c.d(2 + i * 0.045)}" x="${bx + i * (bw + bg)}" y="74" width="${bw}" height="16" rx="3" fill="${col}"/>`);
  }
  c.add(`<g class="sl ${c.d(4.6)}">${c.text(48, 120, 'Everything up-to-date', { size: 16, fill: th.muted })}</g>`);
  return c;
}

// ---------- layout (README + preview) ----------
const projects = cfg.projects, links = cfg.links;
const linkPct = { 4: '23%', 3: '32%', 2: '49%', 1: '49%' }[Math.min(4, links.length)];
const parts = [
  { id: 'header', w: '100%', alt: `${cfg.fullName}: ${cfg.role}`, build: (th, ctx) => headerCard(th, ctx.faces[th.mode]) },
  { id: 'about', w: '100%', alt: 'About: a git log of what I have built and learned', build: aboutCard },
  { id: 'stack', w: '100%', alt: `Tech stack: ${cfg.stack.join(', ')}`, build: stackCard },
  { id: 'stats', w: '49%', alt: 'GitHub stats: commits, pull requests, issues, stars and repos', build: statsCard, pair: true },
  { id: 'languages', w: '49%', alt: 'Most used languages, one square per percent', build: languagesCard, pair: true },
  { id: 'streak', w: '100%', alt: 'Contribution graph for the last year with my longest streak highlighted', build: streakCard },
  { id: 'projects', w: '100%', alt: 'Projects', build: projectsTitleCard },
  ...projects.map((p, i) => ({ id: `project-${i}`, w: '49%', alt: `${p.name}: ${p.description}`, href: p.url, build: (th) => projectCard(th, p, i), pair: true, group: 'projects' })),
  ...links.map((l, i) => ({ id: `link-${i}`, w: linkPct, alt: `${l.label}`, href: l.url, build: (th) => linkCard(th, l, links.length, i), pair: true, group: 'links' })),
  { id: 'footer', w: '100%', alt: 'git push origin main: Everything up-to-date', build: footerCard },
];

const ver = {};
function imgMarkup(part, mode) {
  if (mode === 'readme') {
    const pic = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${part.id}-dark.svg?v=${ver[`${part.id}-dark`]}"><img src="profile/cards/${part.id}-light.svg?v=${ver[`${part.id}-light`]}" width="${part.w}" alt="${esc(part.alt)}"></picture>`;
    return part.href ? `<a href="${esc(part.href)}">${pic}</a>` : pic;
  }
  return `<img src="../cards/${part.id}-${mode}.svg" width="${part.w}" alt="${esc(part.alt)}">`;
}
function layout(mode) {
  const out = []; let i = 0;
  while (i < parts.length) {
    const p = parts[i];
    if (p.pair) {
      const g = [];
      while (i < parts.length && parts[i].pair && parts[i].group === p.group) { g.push(imgMarkup(parts[i], mode)); i++; }
      out.push(`<p align="center">\n${g.join('\n')}\n</p>`);
    } else { out.push(`<p align="center">\n${imgMarkup(p, mode)}\n</p>`); i++; }
  }
  return out.join('\n\n');
}

// ---------- run ----------
const faces = await faceLevels();
for (const part of parts) {
  for (const mode of ['light', 'dark']) {
    const card = await part.build(themes[mode], { faces });
    const svg = await card.svg();
    fs.writeFileSync(path.join(cardsDir, `${part.id}-${mode}.svg`), svg);
    ver[`${part.id}-${mode}`] = crypto.createHash('md5').update(svg).digest('hex').slice(0, 8);
  }
}
fs.writeFileSync(path.join(root, 'README.md'), layout('readme') + '\n');

const pv = path.join(here, 'preview');
fs.mkdirSync(pv, { recursive: true });
fs.writeFileSync(path.join(pv, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;display:flex;gap:24px;padding:24px;background:#444;font-family:system-ui}
.col{width:888px;padding:24px;box-sizing:border-box;border-radius:8px}.col p{margin:0 0 6px;text-align:center}
.col img{vertical-align:top}.dark{background:#0d1117}.light{background:#fff}</style>
<div class="col dark">${layout('dark')}</div><div class="col light">${layout('light')}</div>`);
console.log(`Rendered ${parts.length * 2} cards, README.md and profile/preview/index.html (${real ? 'real data' : 'sample data'}).`);
