import { rgb2lab, lab2rgb, d2, chroma, hex, rgb2hsl, rng, samplePixels, kmeans, pickPalette } from './color.js';
import { BG_TILE, mix, paperCanvas } from './paper.js';

document.body.style.backgroundImage = `url(${BG_TILE})`;

// ==========================================================================
// 界面
// ==========================================================================
const $ = s => document.querySelector(s);
const stage = $('#stage'), view = $('#view'), wrap = $('#wrap'), paletteEl = $('#palette'), loupe = $('#loupe');
let analysis = null, clusters = null, fullCtx = null;
let colors = [];            // [{rgb, lab, x, y, share, locked, pseed}]
let markers = [];
let seed = 1, fmt = 'hex', layoutSeed = 1;
const state = { count: 5, mode: 'balanced', sort: 'light' };
const MODE_CN = { balanced: '均衡', vivid: '鲜艳', dominant: '主色', muted: '柔和' };
const pad2 = n => String(n).padStart(2, '0');

const ICON = {
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
};

function nameOf(rgb, lab) {
  const [h] = rgb2hsl(rgb), C = chroma(lab), L = lab[0];
  if (C < 7) return L < 15 ? '墨黑' : L < 35 ? '深灰' : L < 65 ? '中灰' : L < 90 ? '浅灰' : '纸白';
  const hue = h < 12 || h >= 345 ? '红' : h < 40 ? '橙' : h < 62 ? '黄' : h < 85 ? '黄绿' : h < 155 ? '绿' : h < 190 ? '青' : h < 245 ? '蓝' : h < 285 ? '紫' : h < 325 ? '品红' : '玫红';
  let pre = L < 28 ? '深' : L > 80 ? '浅' : '';
  if (C < 22) pre += '灰'; else if (C > 60 && !pre) pre = '亮';
  if (hue === '橙' && L < 50 && C < 50) return (L < 28 ? '深' : '') + '棕';
  return pre + hue;
}

function toast(msg, swatch) {
  const t = $('#toast'), i = t.querySelector('i');
  t.querySelector('span').textContent = msg;
  i.classList.toggle('on', !!swatch); if (swatch) i.style.background = swatch;
  t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1500);
}
function copy(text, msg, swatch) { navigator.clipboard?.writeText(text).catch(() => {}); toast(msg, swatch); }

// ---------- 加载 ----------
function loadSrc(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const c = document.createElement('canvas');
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    try { ctx.getImageData(0, 0, 1, 1); }
    catch (e) { toast('此图不允许跨域读取，请下载后上传'); return; }
    fullCtx = ctx;
    view.src = img.src;
    stage.classList.add('has-img');
    analysis = samplePixels(img);
    clusters = kmeans(analysis.pts, 16, rng(12345));
    seed = 1; colors = [];
    ['#btnShuffle', '#btnReset', '#btnPng'].forEach(s => $(s).disabled = false);
    extract(false);
  };
  img.onerror = () => toast('图片未能载入，请检查链接或改用本地上传');
  img.src = src;
}
function loadFile(f) {
  if (!f || !f.type.startsWith('image/')) return toast('请选择一张图片');
  const r = new FileReader(); r.onload = e => loadSrc(e.target.result); r.readAsDataURL(f);
}

// ---------- 提取 ----------
function extract(shuffle) {
  if (!clusters) return;
  const lockedKeep = colors.filter(c => c.locked);
  const picked = pickPalette(clusters, analysis.total, state.count, state.mode, shuffle ? rng(++seed * 7919) : null, lockedKeep);
  const fresh = picked.map(c => ({ rgb: lab2rgb(...c.lab), lab: c.lab, share: c.share, ...locate(c.lab), locked: false }));
  colors = [...lockedKeep, ...fresh].slice(0, state.count);
  colors.forEach((c, i) => { if (!c.pseed) c.pseed = (c.rgb[0] * 65537 + c.rgb[1] * 257 + c.rgb[2] + i * 7919) | 0; });
  layoutSeed = colors.reduce((s, c) => (s * 31 + c.rgb[0] * 7 + c.rgb[1] * 3 + c.rgb[2]) | 0, 7) + colors.length;
  sortColors(); render(true);
}

function locate(lab) {
  const { data, w, h } = analysis;
  if (!analysis.labs) { analysis.labs = []; for (let i = 0; i < data.length; i += 4) analysis.labs.push(data[i + 3] < 125 ? null : rgb2lab(data[i], data[i + 1], data[i + 2])); }
  const L = analysis.labs, ds = new Float32Array(L.length);
  let mn = Infinity;
  for (let i = 0; i < L.length; i++) { ds[i] = L[i] ? Math.sqrt(d2(L[i], lab)) : Infinity; if (ds[i] < mn) mn = ds[i]; }
  const th = mn + 4; let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < L.length; i++) if (ds[i] <= th) { sx += i % w; sy += (i / w) | 0; n++; }
  sx /= n; sy /= n;
  let best = 0, bd = Infinity;
  for (let i = 0; i < L.length; i++) if (ds[i] <= th) { const d = (i % w - sx) ** 2 + (((i / w) | 0) - sy) ** 2; if (d < bd) { bd = d; best = i; } }
  return { x: (best % w + .5) / w, y: (((best / w) | 0) + .5) / h };
}

function sortColors() {
  const s = state.sort;
  if (s === 'light') colors.sort((a, b) => a.lab[0] - b.lab[0]);
  else if (s === 'weight') colors.sort((a, b) => (b.share || 0) - (a.share || 0));
  else colors.sort((a, b) => {
    const ga = chroma(a.lab) < 10, gb = chroma(b.lab) < 10;
    if (ga !== gb) return ga - gb;
    return Math.atan2(a.lab[2], a.lab[1]) - Math.atan2(b.lab[2], b.lab[1]);
  });
}

// ---------- 渲染 ----------
const isLight = lab => lab[0] > 64;
const textOn = lab => isLight(lab) ? 'rgba(45,35,25,.86)' : 'rgba(255,250,238,.94)';

// 错落的纸张布局：中间的纸在最上层，大小、高低、角度略有随机
function layout(n, seedVal) {
  const r = rng(seedVal);
  const padX = 4, padY = 5;
  const w = Math.max(24, 40 - n * 2);
  const step = n > 1 ? (100 - 2 * padX - w) / (n - 1) : 0;
  const mid = (n - 1) / 2;
  return Array.from({ length: n }, (_, i) => {
    const wi = w + (r() - .5) * 5, hi = 60 + r() * 28;
    const x = Math.min(100 - padX - wi, Math.max(padX, padX + i * step + (r() - .5) * 3));
    const y = padY + r() * (100 - 2 * padY - hi);
    const z = Math.round((n - Math.abs(i - mid) * 2) * 10 + r() * 8);
    return { x, y, w: wi, h: hi, z, rot: (r() - .5) * 3.2 };
  });
}

function render(animate) {
  paletteEl.innerHTML = '';
  const BW = paletteEl.clientWidth, BH = paletteEl.clientHeight;
  const L = layout(colors.length, layoutSeed);
  colors.forEach((c, i) => {
    const el = document.createElement('div'), p = L[i];
    el.className = 'paper' + (isLight(c.lab) ? ' light' : '') + (c.locked ? ' locked' : '');
    Object.assign(el.style, { left: p.x + '%', top: p.y + '%', width: p.w + '%', height: p.h + '%', zIndex: p.z, color: textOn(c.lab) });
    el.style.setProperty('--rot', p.rot.toFixed(2) + 'deg');
    if (animate) el.style.animationDelay = i * 70 + 'ms'; else el.style.animation = 'none';
    el._pw = p.w / 100 * BW; el._ph = p.h / 100 * BH;
    el.appendChild(paperCanvas(c.rgb, el._pw, el._ph, c.pseed));
    el.insertAdjacentHTML('beforeend', `
      <div class="tools">
        <button class="copy" title="复制 HEX">${ICON.copy}</button>
        <button class="lock" title="${c.locked ? '解锁' : '锁定'}">${c.locked ? ICON.lock : ICON.unlock}</button>
      </div>
      <div class="info">
        <div class="name">No. ${i + 1} · ${nameOf(c.rgb, c.lab)}</div>
        <div class="hex">${hex(c.rgb)}</div>
      </div>`);
    el.onclick = e => {
      if (e.target.closest('.lock')) { c.locked = !c.locked; render(false); return; }
      copy(hex(c.rgb), `已复制 ${hex(c.rgb)}`, hex(c.rgb));
    };
    el.onmouseenter = () => highlight(i, true);
    el.onmouseleave = () => highlight(i, false);
    paletteEl.appendChild(el);
  });

  const lg = $('#legend'); lg.innerHTML = '';
  colors.forEach((c, i) => {
    const b = document.createElement('button');
    b.appendChild(paperCanvas(c.rgb, 24, 18, c.pseed + 1, { margin: 2, amp: .7, step: 2, rim: 1.4, fibers: false }));
    b.insertAdjacentHTML('beforeend', `<span class="t"><div class="n">No. ${i + 1} ${nameOf(c.rgb, c.lab)}${c.locked ? ' ·锁' : ''}</div><div class="h">${hex(c.rgb)}</div></span>`);
    b.onclick = () => copy(hex(c.rgb), `已复制 ${hex(c.rgb)}`, hex(c.rgb));
    b.onmouseenter = () => highlight(i, true);
    b.onmouseleave = () => highlight(i, false);
    lg.appendChild(b);
  });

  wrap.querySelectorAll('.marker').forEach(m => m.remove());
  markers = colors.map((c, i) => {
    const m = document.createElement('div');
    m.className = 'marker'; m.dataset.i = hex(c.rgb);
    m.style.left = c.x * 100 + '%'; m.style.top = c.y * 100 + '%'; m.style.background = hex(c.rgb);
    m.addEventListener('pointerdown', e => startDrag(e, c, m, i));
    m.addEventListener('mouseenter', () => highlight(i, true));
    m.addEventListener('mouseleave', () => highlight(i, false));
    wrap.appendChild(m);
    return m;
  });
  updateChrome();
  renderExport();
}

function highlight(i, on) {
  paletteEl.children[i]?.classList.toggle('active', on);
  $('#legend').children[i]?.classList.toggle('active', on);
  markers[i]?.classList.toggle('active', on);
}

function updateChrome() {
  if (!colors.length) return;
  // 印章用色：取配色中最深、且有一点彩度的颜色
  const ink = [...colors].sort((a, b) => (a.lab[0] - chroma(a.lab) * .3) - (b.lab[0] - chroma(b.lab) * .3))[0];
  const st = ink.lab[0] > 55 ? mix(ink.rgb, [40, 30, 20], .5) : ink.rgb;
  document.documentElement.style.setProperty('--stamp', `rgb(${st})`);
  $('#caption').textContent = `Hue · Group ${pad2(seed)}`;
  $('#printNo').textContent = pad2(seed);
  $('#meta').textContent = `${colors.length} 色 · ${MODE_CN[state.mode]}`;
  $('#countOut').textContent = state.count;
}

// ---------- 拖动取色 + 放大镜 ----------
function startDrag(e, c, m, i) {
  e.preventDefault(); m.setPointerCapture(e.pointerId); m.classList.add('dragging');
  const rect = view.getBoundingClientRect(), Z = 6;
  loupe.style.display = 'block';
  loupe.style.backgroundImage = `url("${view.src}")`;
  loupe.style.backgroundSize = `${rect.width * Z}px ${rect.height * Z}px`;
  const sw = paletteEl.children[i]; sw.classList.add('active');
  let raf = 0;
  const place = () => {
    const px = c.x * rect.width, py = c.y * rect.height;
    loupe.style.left = px - 48 + 'px';
    loupe.style.top = (py - 130 < -20 ? py + 40 : py - 130) + 'px';
    loupe.style.backgroundPosition = `${-(px * Z - 48)}px ${-(py * Z - 48)}px`;
  };
  const repaint = () => {
    raf = 0;
    sw.querySelector('canvas').replaceWith(paperCanvas(c.rgb, sw._pw, sw._ph, c.pseed));
  };
  place();
  const move = ev => {
    c.x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    c.y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
    c.rgb = sampleAt(c.x, c.y); c.lab = rgb2lab(...c.rgb); c.share = null;
    const h = hex(c.rgb);
    m.style.left = c.x * 100 + '%'; m.style.top = c.y * 100 + '%'; m.style.background = h; m.dataset.i = h;
    place();
    sw.style.color = textOn(c.lab); sw.classList.toggle('light', isLight(c.lab));
    sw.querySelector('.hex').textContent = h; sw.querySelector('.name').textContent = `No. ${i + 1} · ${nameOf(c.rgb, c.lab)}`;
    if (!raf) raf = requestAnimationFrame(repaint);
  };
  const up = () => {
    m.classList.remove('dragging'); loupe.style.display = 'none';
    m.removeEventListener('pointermove', move); m.removeEventListener('pointerup', up); m.removeEventListener('pointercancel', up);
    cancelAnimationFrame(raf);
    c.locked = true; render(false);
  };
  m.addEventListener('pointermove', move); m.addEventListener('pointerup', up); m.addEventListener('pointercancel', up);
}

function sampleAt(x, y) {
  const W = fullCtx.canvas.width, H = fullCtx.canvas.height;
  const cx = Math.min(W - 1, Math.floor(x * W)), cy = Math.min(H - 1, Math.floor(y * H));
  const x0 = Math.max(0, cx - 2), y0 = Math.max(0, cy - 2), x1 = Math.min(W, cx + 3), y1 = Math.min(H, cy + 3);
  const d = fullCtx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  let L = 0, A = 0, B = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { const l = rgb2lab(d[i], d[i + 1], d[i + 2]); L += l[0]; A += l[1]; B += l[2]; n++; }
  return lab2rgb(L / n, A / n, B / n);
}

// ---------- 导出 ----------
function exportText() {
  const H = colors.map(c => hex(c.rgb));
  switch (fmt) {
    case 'hex': return H.join('\n');
    case 'rgb': return colors.map(c => `rgb(${c.rgb.join(', ')})`).join('\n');
    case 'hsl': return colors.map(c => { const [h, s, l] = rgb2hsl(c.rgb); return `hsl(${h}, ${s}%, ${l}%)`; }).join('\n');
    case 'css': return ':root {\n' + H.map((h, i) => `  --color-${i + 1}: ${h};`).join('\n') + '\n}';
    case 'tw': return '// tailwind.config.js\ncolors: {\n  palette: {\n' + H.map((h, i) => `    ${(i + 1) * 100}: '${h}',`).join('\n') + '\n  },\n}';
    case 'json': return JSON.stringify(colors.map(c => ({ name: nameOf(c.rgb, c.lab), hex: hex(c.rgb), rgb: c.rgb, hsl: rgb2hsl(c.rgb) })), null, 2);
  }
}
function renderExport() { $('#out').textContent = colors.length ? exportText() : '— 裁出色纸后，色值会誊写在这里 —'; }
$('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; fmt = b.dataset.f; [...$('#tabs').children].forEach(x => x.classList.toggle('on', x === b)); renderExport(); };
$('#btnCopy').onclick = () => { if (colors.length) copy(exportText(), '代码已复制'); };

// 色卡 PNG：仿旧式色卡，米黄底纸 + 手工色纸 + 衬线标签
$('#btnPng').onclick = () => {
  if (!colors.length) return;
  const S = 2, W = 1200, P = 70, gap = 26, n = colors.length;
  const cw = (W - 2 * P - gap * (n - 1)) / n, ch = Math.min(340, cw * 1.35), top = 150, Hh = top + ch + 140;
  const c = document.createElement('canvas'); c.width = W * S; c.height = Hh * S;
  const x = c.getContext('2d');
  const finish = bg => {
    x.fillStyle = x.createPattern(bg, 'repeat'); x.fillRect(0, 0, c.width, c.height);
    x.scale(S, S);
    const serif = 'Georgia, "Songti SC", "STSong", serif';
    x.fillStyle = '#3b3127'; x.textAlign = 'center';
    x.font = `400 34px ${serif}`; x.fillText('Hue Colour Chart', W / 2, 74);
    x.font = `italic 13px ${serif}`; x.fillStyle = '#6b5e4d';
    x.fillText(`GROUP ${pad2(seed)}  ·  ${MODE_CN[state.mode]}  ·  ${n} COLOURS`, W / 2, 102);
    x.strokeStyle = 'rgba(59,49,39,.3)'; x.lineWidth = 1; x.beginPath(); x.moveTo(P, 122); x.lineTo(W - P, 122); x.stroke();
    colors.forEach((col, i) => {
      const px = P + i * (cw + gap);
      const pc = paperCanvas(col.rgb, cw + 12, ch + 12, col.pseed + 3, { dpr: S });
      x.save(); x.shadowColor = 'rgba(60,38,12,.28)'; x.shadowBlur = 6; x.shadowOffsetY = 2;
      x.translate(px + cw / 2, top + ch / 2); x.rotate(((i * 37) % 7 - 3) * .003);
      x.drawImage(pc, -cw / 2 - 6, -ch / 2 - 6, cw + 12, ch + 12); x.restore();
      x.fillStyle = '#3b3127'; x.font = `600 15px ${serif}`;
      x.fillText(`${nameOf(col.rgb, col.lab)} No. ${i + 1}`, px + cw / 2, top + ch + 36);
      x.fillStyle = '#6b5e4d'; x.font = '13px "Courier New", Courier, monospace';
      x.fillText(hex(col.rgb), px + cw / 2, top + ch + 58);
    });
    x.fillStyle = '#9d8d76'; x.font = `italic 11px ${serif}`;
    x.textAlign = 'left'; x.fillText('Printed in your browser', P, Hh - 30);
    x.textAlign = 'right'; x.fillText(`No. ${pad2(seed)}`, W - P, Hh - 30);
    const a = document.createElement('a'); a.download = 'palette.png'; a.href = c.toDataURL('image/png'); a.click();
    toast('色卡已下载');
  };
  const bg = new Image(); bg.onload = () => finish(bg); bg.src = BG_TILE;
};

// ---------- 控件 ----------
function seg(id, key, after) {
  $(id).onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state[key] = b.dataset.v; [...$(id).children].forEach(x => x.classList.toggle('on', x === b)); after();
  };
}
seg('#modeSeg', 'mode', () => { colors.forEach(c => c.locked = false); extract(false); });
const setCount = n => { state.count = Math.max(3, Math.min(8, n)); $('#countOut').textContent = state.count; extract(false); };
$('#minus').onclick = () => setCount(state.count - 1);
$('#plus').onclick = () => setCount(state.count + 1);
$('#btnShuffle').onclick = () => extract(true);
$('#btnReset').onclick = () => { colors = []; seed = 1; extract(false); };
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => colors.length && render(false), 200); });

// ---------- 输入方式 ----------
const pick = () => $('#file').click();
$('#btnUpload').onclick = pick;
$('#empty').onclick = e => { if (!e.target.closest('.samples-row')) pick(); };
$('#file').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
$('#btnUrl').onclick = () => { const u = $('#url').value.trim(); if (u) loadSrc(u); };
$('#url').onkeydown = e => { if (e.key === 'Enter') $('#btnUrl').click(); };
let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; stage.classList.add('drag'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove('drag'); } });
addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; stage.classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f) return loadFile(f);
  const u = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (u) loadSrc(u.trim());
});
document.addEventListener('paste', e => {
  for (const it of e.clipboardData.items) if (it.type.startsWith('image/')) return loadFile(it.getAsFile());
  const t = e.clipboardData.getData('text'); if (/^https?:\/\/|^data:image/.test(t) && document.activeElement !== $('#url')) loadSrc(t.trim());
});
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space' && clusters) { e.preventDefault(); extract(true); }
  const n = +e.key; if (n >= 1 && n <= colors.length) { const h = hex(colors[n - 1].rgb); copy(h, `已复制 ${h}`, h); }
});

// ---------- 内置示例图（程序生成，无需联网） ----------
function makeSample(draw) { const c = document.createElement('canvas'); c.width = 640; c.height = 420; draw(c.getContext('2d'), 640, 420); return c.toDataURL('image/png'); }
const samples = [
  makeSample((x, w, h) => { // 日落
    let g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#2b1055'); g.addColorStop(.45, '#d53369'); g.addColorStop(.7, '#f8b250'); g.addColorStop(1, '#f9e3b4');
    x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#ffeaa0'; x.beginPath(); x.arc(w * .5, h * .68, 60, 0, 7); x.fill();
    x.fillStyle = '#1a0b2e'; x.beginPath(); x.moveTo(0, h); for (let i = 0; i <= w; i += 40) x.lineTo(i, h * .78 + Math.sin(i / 50) * 25); x.lineTo(w, h); x.fill();
  }),
  makeSample((x, w, h) => { // 海岸
    x.fillStyle = '#bfe6f2'; x.fillRect(0, 0, w, h * .4); x.fillStyle = '#1f7a8c'; x.fillRect(0, h * .4, w, h * .3);
    x.fillStyle = '#e9d8a6'; x.fillRect(0, h * .7, w, h * .3); x.fillStyle = '#ee9b00'; x.beginPath(); x.arc(w * .8, h * .15, 35, 0, 7); x.fill();
    x.fillStyle = '#005f73'; for (let i = 0; i < 8; i++) x.fillRect(i * 80, h * .55, 40, 6);
  }),
  makeSample((x, w, h) => { // 森林
    x.fillStyle = '#f1efe3'; x.fillRect(0, 0, w, h); const cs = ['#2d4a22', '#4f772d', '#90a955', '#31572c', '#6b4226'];
    for (let i = 0; i < 40; i++) { x.fillStyle = cs[i % 5]; const px = (i * 97) % w, ph = 120 + (i * 53) % 200; x.beginPath(); x.moveTo(px, h - ph); x.lineTo(px - 40, h); x.lineTo(px + 40, h); x.fill(); }
  }),
];
samples.forEach(s => { const b = document.createElement('button'); b.style.background = `url(${s}) center/cover`; b.title = '样张'; b.onclick = e => { e.stopPropagation(); loadSrc(s); }; $('#samples').appendChild(b); });
renderExport();
