// Native Canvas 2D renderers for the real entity and the real slot cut.
// Pure drawing: no framework. The same functions drive the on-screen canvases
// and the downloaded PNG bytes (canvas.toBlob).

import { STATIONS, dot, sub, add, scale, cross, len, unit } from './geometry.mjs';

const COLORS = {
  front: [47, 102, 208],   // k=2 broad face, B = +t/2  (material front)
  back: [217, 154, 43],    // k=0 broad face, B = -t/2  (material back)
  edgePlus: [85, 98, 122], // k=1 narrow U = +w/2 edge
  edgeMinus: [67, 80, 106],// k=3 narrow U = -w/2 edge
  joint: [224, 57, 47],
  slot: [21, 154, 104],
  ink: [28, 40, 66],
};

function rgb(c, shade = 1, alpha = 1) {
  const r = Math.max(0, Math.min(255, Math.round(c[0] * shade)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * shade)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * shade)));
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pill(ctx, text, x, y, color = '#1c2842', bg = 'rgba(255,255,255,0.92)', align = 'left') {
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  const w = ctx.measureText(text).width + 14;
  const h = 22;
  let bx = x;
  if (align === 'center') bx = x - w / 2;
  if (align === 'right') bx = x - w;
  roundRect(ctx, bx, y - 15, w, h, 6);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,42,70,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 7, y - 3);
  return { x: bx, y: y - 15, w, h };
}

// ----------------------------------------------------------------- entity 3D
function cameraFit(vertices, W, H, pad) {
  // Eye direction (centre -> eye): +x, -y, +z gives a readable three-quarter
  // view of the xy loop with the z wave and the twisted band.
  const eyeDir = unit([0.92, -1.28, 0.78]);
  const g = scale(eyeDir, -1); // gaze direction (eye -> target)
  const worldUp = [0, 0, 1];
  const right = unit(cross(g, worldUp));
  const up = cross(right, g);
  let c = [0, 0, 0];
  for (const v of vertices) c = add(c, v);
  c = scale(c, 1 / vertices.length);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const proj = vertices.map((v) => {
    const q = sub(v, c);
    const sx = dot(q, right), sy = dot(q, up);
    minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    return { sx, sy, depth: dot(q, g) };
  });
  const bw = Math.max(1e-9, maxX - minX), bh = Math.max(1e-9, maxY - minY);
  const s = Math.min((W - pad * 2) / bw, (H - pad * 2 - 40) / bh);
  const cx = W / 2;
  const cy = H / 2 + 14;
  const map = (p) => {
    const q = sub(p, c);
    return [cx + dot(q, right) * s, cy - dot(q, up) * s];
  };
  return { eyeDir, g, right, up, center: c, scale: s, map, proj };
}

export function renderEntityToContext(ctx, W, H, entity, opts = {}) {
  const vertices = entity.vertices;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  // faint workshop backdrop grid in screen space
  ctx.strokeStyle = 'rgba(48,95,209,0.05)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 34) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 34) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  const cam = cameraFit(vertices, W, H, opts.pad ?? 58);
  const light = unit([-0.35, -0.45, 0.82]);
  const faces = entity.faces;

  // Painter's algorithm: far triangles (large depth along gaze) first.
  const order = faces.map((f, fi) => {
    const a = vertices[f[0]], b = vertices[f[1]], c = vertices[f[2]];
    const depth = (cam.proj[f[0]].depth + cam.proj[f[1]].depth + cam.proj[f[2]].depth) / 3;
    return { fi, f, depth };
  }).sort((p, q) => q.depth - p.depth);

  const sideColor = (fi) => {
    const pair = Math.floor(fi / 2); // 2 triangles per (i,k) quad
    const k = pair % 4;
    if (k === 2) return COLORS.front;
    if (k === 0) return COLORS.back;
    if (k === 1) return COLORS.edgePlus;
    return COLORS.edgeMinus;
  };

  for (const item of order) {
    const [ia, ib, ic] = item.f;
    const A = vertices[ia], B = vertices[ib], C = vertices[ic];
    const n = unit(cross(sub(B, A), sub(C, A)));
    const diff = Math.max(0, dot(n, light));
    const shade = 0.62 + 0.38 * diff;
    const col = sideColor(item.fi);
    const [x1, y1] = cam.map(A), [x2, y2] = cam.map(B), [x3, y3] = cam.map(C);
    ctx.beginPath();
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath();
    ctx.fillStyle = rgb(col, shade);
    ctx.fill();
    ctx.strokeStyle = 'rgba(22,32,58,0.12)';
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }

  // --- real guide wire centreline (96 stations, closed) ---------------------
  const wireP = entity.wire?.P ?? null;
  if (wireP && wireP.length === 96) {
    ctx.beginPath();
    wireP.forEach((p, i) => { const [x, y] = cam.map(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath();
    ctx.setLineDash([7, 6]);
    ctx.strokeStyle = 'rgba(16,28,56,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // --- slot mouth frame at the station (3D rectangle in slot plane) --------
  const sr = entity.slotReference;
  if (sr) {
    const C = sr.center, Wd = sr.W, Hd = sr.H;
    const hw = sr.slotWidth / 2, hg = sr.slotGap / 2;
    const corner = (sw, sh) => add(add(C, scale(Wd, sw * hw)), scale(Hd, sh * hg));
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sw, sh]) => cam.map(corner(sw, sh)));
    ctx.beginPath();
    corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(21,154,104,0.10)';
    ctx.fill();
    ctx.strokeStyle = rgb(COLORS.slot);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    const [sx, sy] = cam.map(C);
    ctx.beginPath(); ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = rgb(COLORS.slot); ctx.fill();
    const slotText = `定向卡槽 · 站${sr.station}（宽 ${sr.slotWidth} / 净厚 ${sr.slotGap} mm）`;
    pill(ctx, slotText, sx > W * 0.62 ? sx - 12 : sx + 12, sy - 16, '#0c7a52', 'rgba(255,255,255,0.94)', sx > W * 0.62 ? 'right' : 'left');
  }

  // --- first real joint: ring 0 rectangle + the 95->0 ring edges ------------
  const ring0 = [0, 1, 2, 3].map((k) => cam.map(vertices[k]));
  ctx.beginPath();
  ring0.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.strokeStyle = rgb(COLORS.joint);
  ctx.lineWidth = 3.2;
  ctx.stroke();
  for (let k = 0; k < 4; k += 1) {
    const a = cam.map(vertices[4 * 95 + k]);
    const b = cam.map(vertices[4 * 0 + k]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = rgb(COLORS.joint, 1, 0.9);
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  const p0 = wireP ? cam.map(wireP[0]) : cam.map(vertices[0]);
  ctx.beginPath(); ctx.arc(p0[0], p0[1], 7, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(p0[0], p0[1], 5, 0, Math.PI * 2);
  ctx.fillStyle = rgb(COLORS.joint); ctx.fill();
  const jointText = '首笔真实接头 · 站0：U0 = 世界 Z 在 T0 法平面投影';
  const jointRight = p0[0] > W * 0.60;
  const jointAbove = p0[1] > H * 0.55;
  pill(ctx, jointText, jointRight ? p0[0] - 12 : p0[0] + 12,
    jointAbove ? p0[1] - 20 : p0[1] + 26, '#b3261c', 'rgba(255,255,255,0.95)', jointRight ? 'right' : 'left');

  // --- legend ---------------------------------------------------------------
  const legend = [
    [COLORS.front, '正面宽面 B=+t/2（k=2 角边）'],
    [COLORS.back, '反面宽面 B=-t/2（k=0 角边）'],
    [COLORS.edgePlus, '厚度窄边（k=1/3）'],
    [COLORS.joint, '站0 接头环接（含 95→0）'],
    [COLORS.slot, '站37 定向槽口框'],
  ];
  let ly = H - 24 - legend.length * 24;
  roundRect(ctx, 16, ly - 16, 330, legend.length * 24 + 18, 9);
  ctx.fillStyle = 'rgba(255,255,255,0.86)'; ctx.fill();
  ctx.strokeStyle = 'rgba(30,42,70,0.14)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.font = '600 12.5px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  legend.forEach(([col, text], i) => {
    const y = ly + i * 24;
    ctx.fillStyle = rgb(col);
    roundRect(ctx, 26, y - 7, 16, 14, 3); ctx.fill();
    ctx.fillStyle = '#24334b';
    ctx.textAlign = 'left';
    ctx.fillText(text, 50, y + 0.5);
  });

  // Role caption top-left.
  ctx.font = '700 17px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#1c2842';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(entity.label ?? entity.role ?? 'Ribbon entity', 22, 34);
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillStyle = '#697487';
  ctx.fillText('384 顶点 · 768 三角 · 每边两次反向 · 有向体积为正（由实际角点渲染）', 22, 54);
  ctx.restore();
}

export function drawEntityCanvas(canvas, entity, opts) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width || 1000;
  const H = canvas.height || 680;
  renderEntityToContext(ctx, W, H, entity, opts);
  return ctx;
}

// ------------------------------------------------------------- slot section
function sectionCoords(install, p) {
  const rel = sub(p, install.center);
  return { w: dot(rel, install.W), h: dot(rel, install.H) };
}

function drawPlot(ctx, region, install, { exaggerate, title, compact }) {
  const { x0, x1, y0, y1 } = region;
  const all = [];
  for (const c of install.checks) all.push({ w: c.w, h: c.h });
  for (const [a, b] of install.edges) { all.push(sectionCoords(install, a), sectionCoords(install, b)); }
  const maxWData = Math.max(install.halfWidth, ...all.map((q) => Math.abs(q.w)));
  const maxHData = Math.max(install.halfGap, ...all.map((q) => Math.abs(q.h)));
  let bw = maxWData * 1.12;
  let bh = maxHData * (exaggerate ? 1.35 : 1.28);
  if (exaggerate) { bw = maxWData * 1.12; bh = maxHData * 1.5; }
  const sx = (x1 - x0) / (2 * bw);
  const sy = (y1 - y0) / (2 * bh);
  const s = exaggerate ? { x: sx, y: sy } : { x: Math.min(sx, sy), y: Math.min(sx, sy) };
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const X = (w) => cx + w * s.x;
  const Y = (h) => cy - h * s.y;

  // panel frame
  roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 8);
  ctx.fillStyle = '#fbfcfe'; ctx.fill();
  ctx.strokeStyle = '#d9dfe7'; ctx.lineWidth = 1; ctx.stroke();
  ctx.font = '700 13px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#33415c'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(title, x0 + 10, y0 - 8);

  // zero axes
  ctx.strokeStyle = '#e3e8f0'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(X(0), y0 + 4); ctx.lineTo(X(0), y1 - 4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x0 + 4, Y(0)); ctx.lineTo(x1 - 4, Y(0)); ctx.stroke();

  // slot clear rectangle (full net width / net thickness)
  const sx0 = X(-install.halfWidth), sx1 = X(install.halfWidth);
  const sy0 = Y(install.halfGap), sy1 = Y(-install.halfGap);
  ctx.beginPath();
  ctx.rect(Math.min(sx0, sx1), Math.min(sy0, sy1), Math.abs(sx1 - sx0), Math.abs(sy1 - sy0));
  ctx.fillStyle = 'rgba(43,58,85,0.07)'; ctx.fill();
  ctx.strokeStyle = '#2b3a55'; ctx.lineWidth = 2.4; ctx.stroke();

  // dimension labels
  ctx.font = '600 12px ui-monospace, monospace';
  ctx.fillStyle = '#2b3a55'; ctx.textAlign = 'center';
  ctx.fillText(`槽宽全净 ${(install.halfWidth * 2).toFixed(3)} mm`, (sx0 + sx1) / 2, Math.min(sy0, sy1) - 8);
  ctx.save();
  ctx.translate(Math.max(sx1, sx0) + 14, (sy0 + sy1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`槽厚全净 ${(install.halfGap * 2).toFixed(3)} mm`, 0, 0);
  ctx.restore();

  // real cut edges
  install.edges.forEach(([a, b]) => {
    const ca = sectionCoords(install, a), cb = sectionCoords(install, b);
    ctx.beginPath();
    ctx.moveTo(X(ca.w), Y(ca.h)); ctx.lineTo(X(cb.w), Y(cb.h));
    ctx.strokeStyle = '#1f4fb8'; ctx.lineWidth = compact ? 3 : 4; ctx.lineCap = 'round'; ctx.stroke();
  });
  // intersection points with per-point verdict
  install.checks.forEach((c, i) => {
    const x = X(c.w), y = Y(c.h);
    ctx.beginPath(); ctx.arc(x, y, compact ? 4 : 6, 0, Math.PI * 2);
    ctx.fillStyle = c.ok ? '#17a06b' : '#d83a2e'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke();
    if (!compact) {
      ctx.font = '600 11px ui-monospace, monospace';
      ctx.fillStyle = c.ok ? '#0c7a52' : '#b3261c';
      ctx.textAlign = i % 2 ? 'left' : 'right';
      const dx = i % 2 ? 10 : -10;
      ctx.fillText(`h=${c.h.toFixed(5)}`, x + dx, y + (i % 2 ? 16 : -12));
    }
  });
  return { s, X, Y };
}

export function renderSectionToContext(ctx, W, H, install, opts = {}) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  ctx.font = '700 19px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = '#1c2842'; ctx.textAlign = 'left';
  ctx.fillText(`定向卡槽真实截线 · 工位 ${install.station}（中心 P₃₇，法向 T₃₇）`, 24, 34);
  ctx.font = '12.5px ui-monospace, monospace';
  ctx.fillStyle = '#697487';
  ctx.fillText('横轴 = 槽宽方向 W（up 投影归一化） · 纵轴 = 槽厚方向 H = T×W · 主图两轴同一毫米尺度', 24, 56);

  // Main true-scale plot.
  drawPlot(ctx, { x0: 84, x1: W - 36, y0: 92, y1: 300 }, install, {
    exaggerate: false,
    title: '主图：真实等毫米尺度（槽框 vs 实体三角截线）',
  });

  // Verdict banner.
  const vx = 84, vy = 312, vw = W - 120, vh = 44;
  roundRect(ctx, vx, vy, vw, vh, 9);
  ctx.fillStyle = install.fits ? 'rgba(23,160,107,0.12)' : 'rgba(216,58,46,0.10)';
  ctx.fill();
  ctx.strokeStyle = install.fits ? '#17a06b' : '#d83a2e'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.font = '700 14.5px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = install.fits ? '#0c7a52' : '#b3261c';
  ctx.textAlign = 'left';
  const wOk = install.maxW <= install.halfWidth + 1e-9;
  const hOk = install.maxH <= install.halfGap + 1e-9;
  const verdict = install.fits
    ? `逐交点净空检查通过 → 可安装：max|w|=${install.maxW.toFixed(6)} ≤ 半净宽 ${install.halfWidth}；max|h|=${install.maxH.toFixed(6)} ≤ 半净厚 ${install.halfGap}`
    : `安装拒绝（槽口受挡）：宽向 max|w|=${install.maxW.toFixed(6)} ${wOk ? '≤' : '>'} 半净宽 ${install.halfWidth}；厚向 max|h|=${install.maxH.toFixed(6)} ${hOk ? '≤' : '>'} 半净厚 ${install.halfGap}`;
  ctx.fillText(verdict, vx + 14, vy + 28);

  // Zoom / thickness detail with independent scales.
  drawPlot(ctx, { x0: 84, x1: W - 36, y0: 386, y1: H - 40 }, install, {
    exaggerate: true,
    compact: true,
    title: '厚度核对放大图（横/纵独立缩放，仅用于核对越限；判定以主图等尺度坐标与逐点数值为准）',
  });

  ctx.font = '11.5px ui-monospace, monospace';
  ctx.fillStyle = '#8a919b'; ctx.textAlign = 'left';
  ctx.fillText(`剖切：实际 ${install.edgeCount} 条无向截边 / ${install.pointCount ?? install.checks.length} 交点；平面距 ≤1e-10 记 0，非正→严格正边求交，已去零长段与重复线；邻域半径 max(slot.width,0.2)=0.2 mm`, 24, H - 14);
  ctx.restore();
}

export function drawSectionCanvas(canvas, install) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width || 1000;
  const H = canvas.height || 560;
  renderSectionToContext(ctx, W, H, install);
  return ctx;
}

// Convenience for Node-side smoke tests with a mock 2D context.
export function renderEntityCalls(ctx, W, H, entity) {
  renderEntityToContext(ctx, W, H, entity);
  return ctx.calls?.length ?? -1;
}
