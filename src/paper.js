import { rng } from './color.js';

// ==========================================================================
// 手工纸绘制：毛边 + 压纹 + 纤维 + 斑点，全部程序生成
// ==========================================================================
const smooth = t => t * t * (3 - 2 * t);
// 可平铺的值噪声（周期 = 画布尺寸）
function valueNoise(W, H, cell, rand) {
  const gw = Math.max(1, Math.round(W / cell)), gh = Math.max(1, Math.round(H / cell));
  const g = new Float32Array(gw * gh); for (let i = 0; i < g.length; i++) g[i] = rand();
  const cx = W / gw, cy = H / gh, out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = y / cy, y0 = Math.floor(fy) % gh, y1 = (y0 + 1) % gh, ty = smooth(fy - Math.floor(fy));
    for (let x = 0; x < W; x++) {
      const fx = x / cx, x0 = Math.floor(fx) % gw, x1 = (x0 + 1) % gw, tx = smooth(fx - Math.floor(fx));
      const a = g[y0 * gw + x0], b = g[y0 * gw + x1], c = g[y1 * gw + x0], d = g[y1 * gw + x1];
      out[y * W + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
  return out;
}
// 在已有像素上叠加：细颗粒 + 大面积深浅 + 压纹（高度图求导得到明暗）
function texturize(ctx, W, H, rand, k, dpr) {
  const img = ctx.getImageData(0, 0, W, H), d = img.data;
  const low = valueNoise(W, H, 70 * dpr, rand);
  const m1 = valueNoise(W, H, 3.2 * dpr, rand), m2 = valueNoise(W, H, 8 * dpr, rand), m3 = valueNoise(W, H, 1.6 * dpr, rand);
  const h = new Float32Array(W * H);
  for (let i = 0; i < h.length; i++) h[i] = m1[i] * .5 + m2[i] * .35 + m3[i] * .15;
  const o = Math.max(1, Math.round(dpr));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, p = i * 4;
    if (d[p + 3] === 0) continue;
    const xa = (x + o) % W, ya = (y + o) % H, xb = (x - o + W) % W, yb = (y - o + H) % H;
    const emb = (h[yb * W + xb] - h[ya * W + xa]) * k.emboss;
    const v = (rand() - .5) * k.grain + (low[i] - .5) * k.blotch + emb;
    d[p] += v; d[p + 1] += v; d[p + 2] += v * .96;
  }
  ctx.putImageData(img, 0, 0);
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function fiber(ctx, x, y, len, rand, dpr, squiggle) {
  ctx.beginPath(); ctx.moveTo(x, y);
  let a = rand() * Math.PI * 2;
  const segs = squiggle ? 3 + (rand() * 4 | 0) : 1 + (rand() * 2 | 0);
  for (let s = 0; s < segs; s++) {
    const l = len / segs;
    a += (rand() - .5) * (squiggle ? 2.4 : 1.1);
    const cx = x + Math.cos(a) * l * .5 + (rand() - .5) * l * .6, cy = y + Math.sin(a) * l * .5 + (rand() - .5) * l * .6;
    x += Math.cos(a) * l; y += Math.sin(a) * l;
    ctx.quadraticCurveTo(cx, cy, x, y);
  }
  ctx.stroke();
}

// 生成一张手工色纸（返回 canvas，CSS 尺寸 w×h）
function paperCanvas(rgb, w, h, seedVal, opt = {}) {
  const dpr = opt.dpr || Math.min(2, window.devicePixelRatio || 1);
  const rand = rng(seedVal);
  const W = Math.max(4, Math.round(w * dpr)), H = Math.max(4, Math.round(h * dpr));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const m = (opt.margin ?? 6) * dpr, A = (opt.amp ?? 1.7) * dpr, step = (opt.step ?? 3) * dpr;
  // 毛边轮廓：几组正弦叠加 + 抖动，模拟抄纸的波浪边
  const pts = [];
  const edge = (x0, y0, x1, y1, nx, ny) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.ceil(L / step));
    const f = [2 * Math.PI / ((30 + rand() * 25) * dpr), 2 * Math.PI / ((10 + rand() * 6) * dpr), 2 * Math.PI / ((4 + rand() * 2) * dpr)];
    const ph = [rand() * 7, rand() * 7, rand() * 7];
    for (let i = 0; i < n; i++) {
      const t = i / n, s = t * L;
      const off = A * (1.15 + Math.sin(s * f[0] + ph[0]) * .55 + Math.sin(s * f[1] + ph[1]) * .35 + Math.sin(s * f[2] + ph[2]) * .15) + (rand() - .5) * A * .7;
      pts.push([x0 + (x1 - x0) * t + nx * off, y0 + (y1 - y0) * t + ny * off]);
    }
  };
  edge(m, m, W - m, m, 0, 1); edge(W - m, m, W - m, H - m, -1, 0); edge(W - m, H - m, m, H - m, 0, -1); edge(m, H - m, m, m, 1, 0);
  const path = new Path2D(); pts.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y)); path.closePath();

  ctx.fillStyle = `rgb(${rgb})`; ctx.fill(path);
  const dark = rgb.every(v => v < 70);
  texturize(ctx, W, H, rand, { grain: dark ? 9 : 12, blotch: dark ? 8 : 12, emboss: dark ? 26 : 38 }, dpr);

  ctx.save(); ctx.clip(path); ctx.lineCap = 'round';
  const area = (W * H) / (dpr * dpr);
  if (opt.fibers !== false) {
    const deep = mix(rgb, [0, 0, 0], .45), deep2 = mix(rgb, [10, 20, 60], .5), pale = mix(rgb, [255, 253, 245], .55);
    // 浮起的浅色纤维（先画一道暗影再画亮线，形成压纹感）
    for (let i = 0, n = area / 900; i < n; i++) {
      const x = rand() * W, y = rand() * H, len = (5 + rand() * 16) * dpr;
      const st = rand(); ctx.lineWidth = (.5 + rand() * .7) * dpr;
      ctx.strokeStyle = rgba(deep, .12); ctx.save(); ctx.translate(.7 * dpr, .7 * dpr); fiber(ctx, x, y, len, rng(i * 13 + seedVal), dpr, false); ctx.restore();
      ctx.strokeStyle = rgba(pale, .35 + st * .35); fiber(ctx, x, y, len, rng(i * 13 + seedVal), dpr, false);
    }
    // 同色系的深色纤维和小絮团
    for (let i = 0, n = area / 3200; i < n; i++) {
      ctx.strokeStyle = rgba(rand() < .5 ? deep : deep2, .35 + rand() * .45); ctx.lineWidth = (.6 + rand() * 1.1) * dpr;
      fiber(ctx, rand() * W, rand() * H, (5 + rand() * 18) * dpr, rand, dpr, rand() < .55);
    }
    for (let i = 0, n = area / 16000; i < n; i++) {
      const x = rand() * W, y = rand() * H;
      ctx.fillStyle = rgba(deep, .25 + rand() * .3);
      for (let j = 0; j < 9; j++) { ctx.beginPath(); ctx.arc(x + (rand() - .5) * 6 * dpr, y + (rand() - .5) * 6 * dpr, (.4 + rand() * 1.1) * dpr, 0, 7); ctx.fill(); }
    }
    // 少量杂色斑点（植物碎屑）
    for (let i = 0, n = 1 + area / 20000; i < n; i++) {
      ctx.fillStyle = rgba(rand() < .5 ? [150, 112, 50] : [120, 120, 70], .55);
      ctx.beginPath(); ctx.ellipse(rand() * W, rand() * H, (.6 + rand()) * dpr, (.4 + rand() * .6) * dpr, rand() * 3, 0, 7); ctx.fill();
    }
  }
  // 边缘一圈更浅、更薄的纸浆
  ctx.lineWidth = (opt.rim ?? 3.2) * dpr; ctx.strokeStyle = rgba(mix(rgb, [255, 252, 240], .45), .55);
  try { ctx.filter = `blur(${1.1 * dpr}px)`; } catch (e) {}
  ctx.stroke(path); ctx.filter = 'none';
  ctx.restore();
  // 边缘外侧的细小纤维毛
  ctx.strokeStyle = rgba(mix(rgb, [255, 252, 240], .3), .55); ctx.lineWidth = .55 * dpr;
  for (let i = 1; i < pts.length - 1; i++) {
    if (rand() > .35) continue;
    const [x, y] = pts[i], tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1], tl = Math.hypot(tx, ty) || 1;
    const nx = ty / tl, ny = -tx / tl, l = (.8 + rand() * 2.2) * dpr, bend = (rand() - .5) * 1.4 * dpr;
    ctx.beginPath(); ctx.moveTo(x - nx * dpr, y - ny * dpr); ctx.quadraticCurveTo(x + nx * l * .5 + bend, y + ny * l * .5 - bend, x + nx * l + bend, y + ny * l); ctx.stroke();
  }
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  return cv;
}

// 米黄底纸（可平铺），带极淡的彩色棉线
function backgroundTile(size = 420) {
  const dpr = 2, W = size * dpr, rand = rng(2024);
  const cv = document.createElement('canvas'); cv.width = cv.height = W;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ebe2cd'; ctx.fillRect(0, 0, W, W);
  texturize(ctx, W, W, rand, { grain: 7, blotch: 7, emboss: 22 }, dpr);
  ctx.lineCap = 'round';
  const wrapDraw = fn => { for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) { ctx.save(); ctx.translate(ox, oy); fn(); ctx.restore(); } };
  const tones = [[150, 118, 76, .18], [255, 252, 242, .55], [150, 118, 76, .12]];
  const colorsF = [[70, 120, 80], [70, 100, 150], [170, 70, 60], [200, 170, 60], [120, 90, 140]];
  for (let i = 0; i < 260; i++) {
    const t = i < 236 ? tones[i % 3] : [...colorsF[i % 5], .22];
    const x = rand() * W, y = rand() * W, len = (6 + rand() * 18) * dpr, lw = (.4 + rand() * .7) * dpr, s = (rand() * 1e9) | 0;
    wrapDraw(() => { ctx.strokeStyle = rgba(t, t[3]); ctx.lineWidth = lw; fiber(ctx, x, y, len, rng(s), dpr, i >= 236); });
  }
  return cv.toDataURL('image/png');
}
export const BG_TILE = backgroundTile();

export { mix, paperCanvas };

