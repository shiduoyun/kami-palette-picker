/* ==========================================================================
   配色提取算法
   1. 把图片缩小到长边约 160px 再分析（速度快，也会去掉噪点）
   2. 转到 CIELAB 色彩空间，这里的距离更接近人眼看到的差异
   3. 加权 k-means++，K = 16，先分出比较多的候选色簇
   4. 给每个色簇打分：占比 × 彩度 × 显著性，权重随“风格”变化
   5. 贪心挑选：每选入一个颜色，与它相近的候选会被降分，保证颜色不重复
   6. 每个最终颜色都对应原图上一个真实像素位置，用来放置可拖动的取色点
   ========================================================================== */

// ---------- 色彩空间转换 ----------
const srgb2lin = c => (c /= 255) <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const lin2srgb = c => { c = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(c * 255))); };
const fLab = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
const fLabInv = t => t * t * t > 216 / 24389 ? t * t * t : (116 * t - 16) / (24389 / 27);
const Xn = 0.95047, Yn = 1, Zn = 1.08883;

// 256 级查找表，避免重复计算伽马
const LIN = new Float32Array(256); for (let i = 0; i < 256; i++) LIN[i] = srgb2lin(i);

function rgb2lab(r, g, b) {
  r = LIN[r]; g = LIN[g]; b = LIN[b];
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / Xn;
  const y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / Yn;
  const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / Zn;
  const fx = fLab(x), fy = fLab(y), fz = fLab(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function lab2rgb(L, a, b) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const x = fLabInv(fx) * Xn, y = fLabInv(fy) * Yn, z = fLabInv(fz) * Zn;
  return [
    lin2srgb( 3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    lin2srgb(-0.9692660 * x + 1.8760108 * y + 0.0415560 * z),
    lin2srgb( 0.0556434 * x - 0.2040259 * y + 1.0572252 * z)];
}
const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
const chroma = lab => Math.hypot(lab[1], lab[2]);
const hex = ([r, g, b]) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
function rgb2hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

// 可复现的伪随机数（mulberry32），让同一张图得到稳定结果
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ---------- 采样 ----------
function samplePixels(img, maxSide = 160) {
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  // 量化到 5 bit/通道后合并相同颜色，大幅减少 k-means 的点数
  const bins = new Map();
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    if (data[i + 3] < 125) continue;               // 跳过透明像素
    const key = (data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | (data[i + 2] >> 3);
    let b = bins.get(key);
    if (!b) bins.set(key, b = { r: 0, g: 0, b: 0, n: 0, xs: 0, ys: 0, px: p });
    b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2]; b.n++;
    b.xs += p % w; b.ys += (p / w) | 0;
  }
  const pts = [];
  for (const b of bins.values()) {
    const rgb = [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round);
    pts.push({ lab: rgb2lab(...rgb), n: b.n, px: b.px });
  }
  return { pts, w, h, total: w * h, data };
}

// ---------- 加权 k-means++ ----------
function kmeans(pts, K, rand, iters = 24) {
  K = Math.min(K, pts.length);
  const cent = [];
  // k-means++ 初始化（按像素数加权）
  let tot = 0; for (const p of pts) tot += p.n;
  let r = rand() * tot, i0 = 0; for (; i0 < pts.length - 1 && (r -= pts[i0].n) > 0; i0++);
  cent.push(pts[i0].lab.slice());
  const dist = new Float64Array(pts.length).fill(Infinity);
  while (cent.length < K) {
    let sum = 0;
    const c = cent[cent.length - 1];
    for (let i = 0; i < pts.length; i++) { const d = d2(pts[i].lab, c); if (d < dist[i]) dist[i] = d; sum += dist[i] * pts[i].n; }
    if (sum === 0) break;
    let t = rand() * sum, j = 0;
    for (; j < pts.length - 1 && (t -= dist[j] * pts[j].n) > 0; j++);
    cent.push(pts[j].lab.slice());
  }
  const asg = new Int32Array(pts.length);
  for (let it = 0; it < iters; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    let moved = 0;
    for (let i = 0; i < pts.length; i++) {
      let best = 0, bd = Infinity;
      for (let k = 0; k < cent.length; k++) { const d = d2(pts[i].lab, cent[k]); if (d < bd) { bd = d; best = k; } }
      if (asg[i] !== best) moved++;
      asg[i] = best;
      const a = acc[best], n = pts[i].n, l = pts[i].lab;
      a[0] += l[0] * n; a[1] += l[1] * n; a[2] += l[2] * n; a[3] += n;
    }
    for (let k = 0; k < cent.length; k++) if (acc[k][3]) cent[k] = [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]];
    if (!moved && it) break;
  }
  // 汇总每个簇：中心、总像素数、最接近中心的真实像素（用作取色点位置）
  const clusters = cent.map(c => ({ lab: c, n: 0, rep: null, repD: Infinity }));
  for (let i = 0; i < pts.length; i++) {
    const c = clusters[asg[i]]; c.n += pts[i].n;
    const d = d2(pts[i].lab, c.lab);
    if (d < c.repD) { c.repD = d; c.rep = pts[i]; }
  }
  return clusters.filter(c => c.n > 0);
}

// ---------- 打分 + 去重挑选 ----------
const MODES = {
  //            占比指数  彩度权重  明暗端惩罚  最小色差
  balanced: { pop: 0.55, chr: 0.9, ext: 0.5, minDE: 18 },
  vivid:    { pop: 0.35, chr: 2.2, ext: 0.9, minDE: 20 },
  dominant: { pop: 1.0,  chr: 0.2, ext: 0.1, minDE: 14 },
  muted:    { pop: 0.6,  chr: -0.5, ext: 0.6, minDE: 14 },
};
function pickPalette(clusters, total, count, mode, rand, locked) {
  const m = MODES[mode];
  const scored = clusters.map(c => {
    const share = c.n / total, C = chroma(c.lab), L = c.lab[0];
    const chrTerm = m.chr >= 0 ? 1 + m.chr * Math.min(C, 80) / 80 : 1 + (-m.chr) * (1 - Math.min(C, 60) / 60);
    const ext = 1 - m.ext * Math.pow(Math.abs(L - 55) / 55, 3);   // 纯黑纯白稍微降权
    // 少量随机扰动，用于“换一组”
    const jitter = rand ? 0.6 + rand() * 0.8 : 1;
    return { ...c, share, base: Math.pow(share, m.pop) * chrTerm * Math.max(ext, 0.05) * jitter };
  });
  const chosen = locked.filter(Boolean).map(l => ({ lab: l.lab }));
  const result = [];
  const need = count - chosen.length;
  const pool = scored.slice();
  while (result.length < need && pool.length) {
    let bi = -1, bs = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      let minD = Infinity;
      for (const c of chosen) minD = Math.min(minD, Math.sqrt(d2(c.lab, pool[i].lab)));
      // 与已选颜色越近，分数越低（柔性去重）
      const pen = chosen.length ? Math.min(1, Math.pow(minD / m.minDE, 2)) : 1;
      const s = pool[i].base * pen;
      if (s > bs) { bs = s; bi = i; }
    }
    const c = pool.splice(bi, 1)[0];
    chosen.push(c); result.push(c);
  }
  return result;
}

export { rgb2lab, lab2rgb, d2, chroma, hex, rgb2hsl, rng, samplePixels, kmeans, pickPalette };
