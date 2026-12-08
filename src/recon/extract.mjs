// Seed-driven extraction of real source geometry from decoded RGBA pixels.
// Fill seeds -> coverage contours with holes + optional linear gradient model.
// Stroke seeds -> skeleton graph, subpixel recentered centerlines and shared junction.

import { marchingLoops, pointInPolygon, polygonArea, sampleField, simplifyClosed, simplifyOpen, arcLength } from './contours.mjs';
import { colorDistanceNorm } from './metrics.mjs';

export const SEED_ID_RE = /^[-a-zA-Z0-9_]{1,60}$/;

export function normalizeSeeds(input) {
  let raw = input;
  if (typeof input === 'string') raw = JSON.parse(input);
  if (!raw || typeof raw !== 'object') throw Error('Seed JSON must be an object with fill_seeds/stroke_seeds arrays.');
  const out = { fill: [], stroke: [] };
  for (const [key, bucket] of [['fill_seeds', 'fill'], ['stroke_seeds', 'stroke']]) {
    const arr = raw[key] ?? [];
    if (!Array.isArray(arr)) throw Error(`${key} must be an array.`);
    for (const s of arr) {
      if (!s || typeof s.id !== 'string' || !SEED_ID_RE.test(s.id)) throw Error('Seed ids must use 1–60 letters, digits, underscores or hyphens.');
      if (!Array.isArray(s.at) || s.at.length !== 2 || !s.at.every(Number.isInteger)) throw Error(`Seed ${s.id}: at must be two integer pixel coordinates.`);
      out[bucket].push({ id: s.id, at: [s.at[0], s.at[1]] });
    }
  }
  const ids = [...out.fill, ...out.stroke].map(s => s.id);
  if (new Set(ids).size !== ids.length) throw Error('Seed ids must be unique.');
  if (!out.fill.length && !out.stroke.length) throw Error('At least one fill or stroke seed is required.');
  return out;
}

function componentAt(rgba, sx, sy, alphaCut = 8) {
  const { width: W, height: H, data } = rgba;
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) throw Error('Seed coordinate lies outside the image.');
  const start = sy * W + sx;
  if (data[start * 4 + 3] < 16) throw Error(`Seed (${sx},${sy}) has no visible support: the pixel is transparent.`);
  const comp = new Uint8Array(W * H);
  const queue = [start]; comp[start] = 1;
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++], x = idx % W, y = (idx / W) | 0;
    const neigh = [idx - 1, idx + 1, idx - W, idx + W];
    const xs = [x - 1, x + 1, x, x];
    const ys = [y, y, y - 1, y + 1];
    for (let k = 0; k < 4; k++) {
      const nx = xs[k], ny = ys[k];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = neigh[k];
      if (comp[ni] || data[ni * 4 + 3] < alphaCut) continue;
      comp[ni] = 1; queue.push(ni);
    }
  }
  if (queue.length < 6) throw Error(`Seed (${sx},${sy}) supports too few pixels to reconstruct.`);
  return { mask: comp, pixels: queue };
}

function estimateOpacity(rgba, mask, pixels) {
  const alphas = pixels.map(i => rgba.data[i * 4 + 3]);
  const amax = Math.max(...alphas);
  const plateau = alphas.filter(a => a >= amax - 2).sort((a, b) => a - b);
  const opAlpha = plateau[Math.floor(plateau.length / 2)] ?? amax;
  return { opacity: opAlpha / 255, alphaMax: amax };
}

function coverageField(rgba, mask, opacity) {
  const n = rgba.width * rgba.height;
  const cov = new Float32Array(n);
  for (let i = 0; i < n; i++) if (mask[i]) cov[i] = Math.max(0, Math.min(1, rgba.data[i * 4 + 3] / (255 * opacity)));
  return cov;
}

function fitGradient(rgba, cov, mask) {
  const { width: W, height: H, data } = rgba;
  const core = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (mask[i] && cov[i] >= 0.97) core.push({ x: x + 0.5, y: y + 0.5, rgb: [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]] });
  }
  if (core.length < 12) return null;
  const mean = [0, 0, 0];
  for (const c of core) for (let k = 0; k < 3; k++) mean[k] += c.rgb[k] / core.length;
  // Principal color direction (PCA on sRGB vectors).
  const covMat = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const c of core) {
    const d = c.rgb.map((v, k) => v - mean[k]);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) covMat[i][j] += d[i] * d[j];
  }
  const dColor = principalAxis(covMat);
  const scalars = core.map(c => c.rgb.reduce((s, v, k) => s + (v - mean[k]) * dColor[k], 0));
  // Regress scalar = a + b*x + c*y to obtain the spatial gradient axis.
  const n = core.length;
  let sx = 0, sy = 0, ss = 0, sxx = 0, syy = 0, sxy = 0, sxs = 0, sys = 0;
  for (let i = 0; i < n; i++) {
    const x = core[i].x, y = core[i].y, s = scalars[i];
    sx += x; sy += y; ss += s; sxx += x * x; syy += y * y; sxy += x * y; sxs += x * s; sys += y * s;
  }
  const A = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]];
  const coef = solve3(A, [ss, sxs, sys]);
  if (!coef) return null;
  let ux = coef[1], uy = coef[2];
  const ul = Math.hypot(ux, uy);
  if (ul < 1e-6) return null;
  ux /= ul; uy /= ul;
  const cx = sx / n, cy = sy / n;
  const ts = core.map(c => (c.x - cx) * ux + (c.y - cy) * uy).sort((a, b) => a - b);
  const tLo = ts[Math.floor(ts.length * 0.02)], tHi = ts[Math.floor(ts.length * 0.98)];
  if (tHi - tLo < 2) return null;
  const band = (lo, hi) => {
    const sel = core.filter(c => { const t = (c.x - cx) * ux + (c.y - cy) * uy; return t >= lo && t <= hi; });
    if (!sel.length) return mean.map(Math.round);
    return [0, 1, 2].map(k => sel.reduce((a, c) => a + c.rgb[k], 0) / sel.length);
  };
  const c0 = band(tLo, tLo + (tHi - tLo) * 0.14);
  const c1 = band(tHi - (tHi - tLo) * 0.14, tHi);
  const cM = band((tLo + tHi) / 2 - (tHi - tLo) * 0.12, (tLo + tHi) / 2 + (tHi - tLo) * 0.12);
  const spread = Math.max(...[0, 1, 2].map(k => Math.abs(c1[k] - c0[k])));
  if (spread < 8) return { solid: mean.map(v => Math.round(v)) };
  return {
    x1: cx + ux * tLo, y1: cy + uy * tLo, x2: cx + ux * tHi, y2: cy + uy * tHi,
    stops: [{ offset: 0, color: c0.map(Math.round) }, { offset: 0.5, color: cM.map(Math.round) }, { offset: 1, color: c1.map(Math.round) }],
    space: 'sRGB', spread,
  };
}

function principalAxis(m) {
  // Power iteration on the 3x3 covariance matrix.
  let v = [1, 1, 1];
  for (let it = 0; it < 60; it++) {
    const w = [0, 0, 0];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) w[i] += m[i][j] * v[j];
    const l = Math.hypot(...w) || 1; v = w.map(x => x / l);
  }
  return v;
}

function solve3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    if (Math.abs(M[col][col]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== col) {
      const f = M[r][col] / M[col][col];
      for (let k = col; k < 4; k++) M[r][k] -= f * M[col][k];
    }
  }
  return [0, 1, 2].map(i => M[i][3] / M[i][i]);
}

// ---------------- Stroke skeleton graph ----------------

function zhangSuen(bin, W, H) {
  const img = Uint8Array.from(bin);
  let changed = true, guard = 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : img[y * W + x]);
  while (changed && guard++ < 200) {
    changed = false;
    for (const step of [0, 1]) {
      const remove = [];
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (!img[i]) continue;
        const P = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
        const B = P.reduce((a, b) => a + b, 0);
        if (B < 2 || B > 6) continue;
        let A = 0;
        for (let k = 0; k < 8; k++) if (P[k] === 0 && P[(k + 1) % 8] === 1) A++;
        if (A !== 1) continue;
        if (step === 0) { if (P[0] * P[2] * P[4] !== 0 || P[2] * P[4] * P[6] !== 0) continue; }
        else { if (P[0] * P[2] * P[6] !== 0 || P[0] * P[4] * P[6] !== 0) continue; }
        remove.push(i);
      }
      for (const i of remove) img[i] = 0;
      if (remove.length) changed = true;
    }
  }
  return img;
}

function skeletonGraph(skel, W, H) {
  const degree = new Int8Array(W * H);
  const skelPixels = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!skel[i]) continue;
    skelPixels.push(i);
    let d = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && skel[ny * W + nx]) d++;
    }
    degree[i] = d;
  }
  // Cluster junction pixels (degree >= 3) with 8-connectivity.
  const jmap = new Int32Array(W * H).fill(-1);
  const clusters = [];
  for (const i of skelPixels) {
    if (degree[i] < 3 || jmap[i] !== -1) continue;
    const cid = clusters.length;
    const stack = [i]; jmap[i] = cid; const cells = [];
    while (stack.length) {
      const cur = stack.pop(); cells.push(cur);
      const x = cur % W, y = (cur / W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (skel[ni] && degree[ni] >= 3 && jmap[ni] === -1) { jmap[ni] = cid; stack.push(ni); }
      }
    }
    clusters.push({ cells, point: centroidWorld(cells, W) });
  }
  const endpoints = skelPixels.filter(i => degree[i] === 1);
  const neighborsOf = i => {
    const x = i % W, y = (i / W) | 0, out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && skel[ny * W + nx]) out.push(ny * W + nx);
    }
    return out;
  };
  // Trace maximal skeleton paths between junction clusters and endpoints.
  const edges = [];
  const seenEntry = new Set();
  const traceFrom = (entry, fromCluster, prevSeed) => {
    const path = [entry];
    let prev = prevSeed ?? -1, cur = entry, endCluster = -1, endPixel = -1;
    for (let guard = 0; guard < W * H; guard++) {
      if (jmap[cur] !== -1 && cur !== entry) { endCluster = jmap[cur]; break; }
      if (degree[cur] === 1 && cur !== entry) { endPixel = cur; break; }
      const ns = neighborsOf(cur).filter(n => n !== prev);
      const clusterHit = ns.find(n => jmap[n] !== -1);
      if (clusterHit !== undefined) { endCluster = jmap[clusterHit]; break; }
      const nxt = ns[0];
      if (nxt === undefined) { endPixel = cur; break; }
      path.push(nxt);
      prev = cur; cur = nxt;
    }
    edges.push({ fromCluster: fromCluster, toCluster: endCluster, endPixel, pixels: path });
  };
  for (let cid = 0; cid < clusters.length; cid++) {
    const entries = new Map(); // entry pixel -> adjacent cluster seed pixel
    for (const ci of clusters[cid].cells) for (const n of neighborsOf(ci)) {
      if (jmap[n] === -1 && !entries.has(n)) entries.set(n, ci);
    }
    for (const [entry, seed] of entries) {
      const key = `${cid}:${entry}`;
      if (seenEntry.has(key)) continue;
      seenEntry.add(key);
      traceFrom(entry, cid, seed);
    }
  }
  // No-junction strokes: trace the single open skeleton chain from an endpoint.
  if (!clusters.length && endpoints.length >= 2) {
    traceFrom(endpoints[0], -1, -1);
    edges[edges.length - 1].whole = true;
  }
  return { skel, degree, clusters, endpoints, edges, neighborsOf };
}

function centroidWorld(cells, W) {
  let sx = 0, sy = 0;
  for (const i of cells) { sx += (i % W) + 0.5; sy += ((i / W) | 0) + 0.5; }
  return [sx / cells.length, sy / cells.length];
}

function pixelPoints(pixels, W) {
  return pixels.map(i => [(i % W) + 0.5, ((i / W) | 0) + 0.5]);
}

// Cross-section through `center` along `normal`; returns the cov=0.5 run midpoint and width.
function crossSection(cov, W, H, center, normal, maxHalf = 14) {
  const R = maxHalf + 2.5;
  const samples = [];
  for (let d = -R; d <= R + 1e-9; d += 0.2) {
    samples.push({ d, v: sampleField(cov, W, H, center[0] + normal[0] * d, center[1] + normal[1] * d) });
  }
  const crosses = [];
  for (let k = 0; k < samples.length - 1; k++) {
    const s0 = samples[k], s1 = samples[k + 1];
    if ((s0.v - 0.5) * (s1.v - 0.5) <= 0 && s0.v !== s1.v) {
      crosses.push(s0.d + (0.5 - s0.v) / (s1.v - s0.v) * (s1.d - s0.d));
    }
  }
  let lo = null, hi = null;
  for (const c of crosses) {
    if (c <= 0 && (lo === null || c > lo)) lo = c;
    if (c >= 0 && (hi === null || c < hi)) hi = c;
  }
  if (lo === null || hi === null) return null;
  const width = hi - lo;
  if (width < 0.8 || width > maxHalf * 2 + 4) return null;
  return { mid: (lo + hi) / 2, width };
}

function lineFit(points) {
  const n = points.length;
  let mx = 0, my = 0;
  for (const p of points) { mx += p[0] / n; my += p[1] / n; }
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of points) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  // Principal axis = dominant eigenvector of the 2x2 scatter matrix (power iteration).
  let ux = 1, uy = 0.37;
  if (sxx + syy < 1e-12) return { origin: [mx, my], dir: [1, 0] };
  for (let it = 0; it < 40; it++) {
    const wx = sxx * ux + sxy * uy, wy = sxy * ux + syy * uy;
    const l = Math.hypot(wx, wy) || 1; ux = wx / l; uy = wy / l;
  }
  return { origin: [mx, my], dir: [ux, uy] };
}

function intersectLines(l1, l2) {
  const [x1, y1] = l1.origin, [dx1, dy1] = l1.dir, [x2, y2] = l2.origin, [dx2, dy2] = l2.dir;
  const det = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((x2 - x1) * dy2 - (y2 - y1) * dx2) / det;
  return [x1 + dx1 * t, y1 + dy1 * t];
}

const median = arr => { const a = [...arr].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };

// Analyze one traced skeleton arm into a subpixel axis, width and round-cap center.
function analyzeArm(rough, cov, W, H, junctionGuess) {
  const recentered = [];
  const widths = [];
  for (let i = 0; i < rough.length; i++) {
    const p = rough[i];
    const a = rough[Math.max(0, i - 3)], b = rough[Math.min(rough.length - 1, i + 3)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const nx = -ty, ny = tx;
    const cs = crossSection(cov, W, H, p, [nx, ny]);
    if (cs) { recentered.push([p[0] + nx * cs.mid, p[1] + ny * cs.mid]); widths.push(cs.width); }
    else recentered.push([...p]);
  }
  const w = Math.max(1.6, median(widths.length ? widths : [3]));
  // Axis from the stable middle of the arm (avoid junction blob and cap).
  const trim = Math.max(1, Math.floor(recentered.length * 0.18));
  const middle = recentered.slice(trim, Math.max(trim + 1, recentered.length - trim));
  let line = lineFit(middle.length >= 2 ? middle : recentered);
  // Orient axis from junction toward the arm tip.
  const far = recentered.at(-1), near = recentered[0];
  if (junctionGuess) {
    const towardTip = [far[0] - junctionGuess[0], far[1] - junctionGuess[1]];
    if (line.dir[0] * towardTip[0] + line.dir[1] * towardTip[1] < 0) line = { ...line, dir: [-line.dir[0], -line.dir[1]] };
  } else if (line.dir[0] * (far[0] - near[0]) + line.dir[1] * (far[1] - near[1]) < 0) {
    line = { ...line, dir: [-line.dir[0], -line.dir[1]] };
  }
  const u = line.dir, n = [-u[1], u[0]];
  const sOf = p => (p[0] - line.origin[0]) * u[0] + (p[1] - line.origin[1]) * u[1];
  // Measure the cross-section width profile along the axis (junction -> tip).
  const sStart = Math.min(...recentered.map(sOf));
  const sRoughEnd = sOf(far);
  const prof = [];
  for (let s = sStart; s <= sRoughEnd + w + 2; s += 0.25) {
    const c = [line.origin[0] + u[0] * s, line.origin[1] + u[1] * s];
    const cs = crossSection(cov, W, H, c, n, w / 2 + 3);
    if (cs) prof.push({ s, width: cs.width });
  }
  // Bar width = median of the widest stable plateau measurements.
  const wide = prof.filter(p => p.width >= w * 0.9).map(p => p.width).sort((a, b) => a - b);
  const wBar = wide.length ? wide[Math.floor(wide.length / 2)] : w;
  const r = wBar / 2;
  // Fit the round-cap center t: beyond t the perpendicular chord follows 2*sqrt(r^2-(s-t)^2).
  const capRegion = prof.filter(p => p.s >= sRoughEnd - 1.5);
  let bestT = sRoughEnd + r, bestErr = Infinity;
  for (let t = sRoughEnd - 0.5; t <= sRoughEnd + w + 1; t += 0.05) {
    let err = 0, count = 0;
    for (const p of capRegion) {
      const d = p.s - t;
      const model = d <= 0 ? wBar : 2 * Math.sqrt(Math.max(0, r * r - d * d));
      err += (model - p.width) ** 2; count++;
    }
    if (count && err < bestErr) { bestErr = err; bestT = t; }
  }
  const tip = [line.origin[0] + u[0] * bestT, line.origin[1] + u[1] * bestT];
  // Straightness residual of the stable middle of the recentered chain against the axis.
  let resid = 0;
  for (const p of middle) resid = Math.max(resid, Math.abs((p[0] - line.origin[0]) * n[0] + (p[1] - line.origin[1]) * n[1]));
  return { line, u, n, width: wBar, tip, recentered, straight: resid < 0.3, residual: resid };
}

function extractStrokeObject(rgba, seed, mask, pixels, opacity, tolerance) {
  const { width: W, height: H, data } = rgba;
  const cov = coverageField(rgba, mask, opacity);
  const bin = new Uint8Array(W * H);
  for (const i of pixels) bin[i] = cov[i] >= 0.5 ? 1 : 0;
  const skel = zhangSuen(bin, W, H);
  const graph = skeletonGraph(skel, W, H);
  let junctionGuess = graph.clusters.length ? graph.clusters[0].point : null;
  const analyzed = graph.edges.map(edge => {
    // Keep the dense skeleton chain for cross-section analysis; simplification happens later.
    const rough = pixelPoints(edge.pixels, W);
    return { edge, arm: analyzeArm(rough, cov, W, H, junctionGuess), rough };
  });
  // Shared junction = median intersection of arm axes close to the skeleton cluster.
  let junction = junctionGuess ? [...junctionGuess] : null;
  if (analyzed.length >= 2) {
    const intersections = [];
    for (let i = 0; i < analyzed.length; i++) for (let j = i + 1; j < analyzed.length; j++) {
      const J = intersectLines(analyzed[i].arm.line, analyzed[j].arm.line);
      if (J && Number.isFinite(J[0]) && Number.isFinite(J[1]) && (!junctionGuess || Math.hypot(J[0] - junctionGuess[0], J[1] - junctionGuess[1]) < 8)) intersections.push(J);
    }
    if (intersections.length) junction = intersections.reduce((acc, p) => [acc[0] + p[0] / intersections.length, acc[1] + p[1] / intersections.length], [0, 0]);
  }
  // Order edges by angle around the junction for stable ids.
  const oriented = analyzed.map((a, i) => {
    const dir = a.arm.u;
    const ang = Math.atan2(dir[1], dir[0]);
    return { ...a, ang };
  }).sort((a, b) => a.ang - b.ang);
  const edgesOut = oriented.map((a, i) => {
    const start = junction ? [...junction] : [...a.arm.recentered[0]];
    let points;
    if (a.arm.straight) {
      points = [start, [...a.arm.tip]];
    } else {
      const body = a.arm.recentered
        .filter(p => Math.hypot(p[0] - start[0], p[1] - start[1]) > 0.5)
        .map(p => [...p]);
      points = [start, ...simplifyOpen(body, 0.3), [...a.arm.tip]];
    }
    return { id: `${seed.id}-edge-${i + 1}`, points, tip: a.arm.tip, width: a.arm.width, straight: a.arm.straight };
  });
  const width = Math.round(median(edgesOut.map(e => e.width)) * 100) / 100;
  const si = seed.at[1] * W + seed.at[0];
  const color = [data[si * 4], data[si * 4 + 1], data[si * 4 + 2]];
  const matchCount = pixels.filter(i => colorDistanceNorm([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]], color) <= tolerance).length;
  return {
    seedId: seed.id, kind: 'stroke', seedAt: seed.at, color, opacity, tolerance,
    width, junction: junction ? { id: `${seed.id}-junction`, point: junction } : null,
    edges: edgesOut.map(e => ({ ...e, width: Math.round(e.width * 100) / 100 })), mask, matchCount, componentPixels: pixels.length,
  };
}

function estimateWidth(cov, mask, W, H) {
  // Median cross-section width via distance transform on the cov>=0.5 mask.
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) bin[i] = mask[i] && cov[i] >= 0.5 ? 1 : 0;
  const dist = distanceTransform(bin, W, H);
  const vals = [];
  for (let i = 0; i < W * H; i++) if (bin[i]) vals.push(dist[i]);
  if (!vals.length) return 2;
  vals.sort((a, b) => a - b);
  const med = vals[Math.floor(vals.length / 2)];
  // Distance-to-edge median over all stroke pixels underestimates width/2 at bars; use the
  // mode of local maxima-ish: take 90th percentile as the half-thickness of straight sections.
  const p90 = vals[Math.floor(vals.length * 0.9)];
  return 2 * Math.max(med, p90 * 0.9);
}

// Chamfer distance transform (approximate Euclidean) of background distance for foreground.
function distanceTransform(bin, W, H) {
  const d = new Float32Array(W * H);
  const INF = 1e4;
  for (let i = 0; i < W * H; i++) d[i] = bin[i] ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!bin[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 1);
    if (y > 0) v = Math.min(v, d[i - W] + 1);
    if (x > 0 && y > 0) v = Math.min(v, d[i - W - 1] + 1.414);
    if (x < W - 1 && y > 0) v = Math.min(v, d[i - W + 1] + 1.414);
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x;
    if (!bin[i]) continue;
    let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
    if (y < H - 1) v = Math.min(v, d[i + W] + 1);
    if (x < W - 1 && y < H - 1) v = Math.min(v, d[i + W + 1] + 1.414);
    if (x > 0 && y < H - 1) v = Math.min(v, d[i + W - 1] + 1.414);
    d[i] = v;
  }
  return d;
}

function extractFillObject(rgba, seed, mask, pixels, opacity, tolerance) {
  const { width: W, height: H, data } = rgba;
  const cov = coverageField(rgba, mask, opacity);
  const rawLoops = marchingLoops(cov, W, H, 0.5);
  // Classify outer vs holes by containment and seed membership.
  const seedCenter = [seed.at[0] + 0.5, seed.at[1] + 0.5];
  const loops = rawLoops.map(pts => {
    const simplified = simplifyClosed(pts, 0.35);
    return { points: simplified.length >= 3 ? simplified : pts, area: Math.abs(polygonArea(pts)), signed: polygonArea(pts) };
  });
  let outerIdx = loops.findIndex(l => pointInPolygon(seedCenter, l.points));
  if (outerIdx < 0) outerIdx = loops.reduce((best, l, i) => l.area > loops[best].area ? i : best, 0);
  const outer = loops[outerIdx];
  const contours = [{ role: 'outer', points: outer.points, area: outer.area }];
  for (let i = 0; i < loops.length; i++) {
    if (i === outerIdx) continue;
    const l = loops[i];
    // A loop is a hole if its representative point lies inside the outer contour.
    const rep = l.points[0];
    if (pointInPolygon(rep, outer.points) || pointInPolygon([(rep[0] + l.points.at(-1)[0]) / 2, (rep[1] + l.points.at(-1)[1]) / 2], outer.points)) {
      contours.push({ role: 'hole', points: l.points, area: l.area });
    }
  }
  const grad = fitGradient(rgba, cov, mask);
  const si = seed.at[1] * W + seed.at[0];
  const seedColor = [data[si * 4], data[si * 4 + 1], data[si * 4 + 2]];
  const modelColor = grad && !grad.solid ? null : (grad?.solid ?? seedColor);
  const matchCount = pixels.filter(i => {
    const rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    if (grad && !grad.solid) {
      const t = gradientOffset(grad, (i % W) + 0.5, ((i / W) | 0) + 0.5);
      const predicted = sampleGradient(grad, t);
      return colorDistanceNorm(rgb, predicted) <= tolerance + 0.05;
    }
    return colorDistanceNorm(rgb, modelColor) <= tolerance;
  }).length;
  return {
    seedId: seed.id, kind: 'fill', seedAt: seed.at, seedColor, opacity, tolerance,
    gradient: grad && !grad.solid ? grad : null, solidColor: grad?.solid ?? seedColor,
    contours, mask, matchCount, componentPixels: pixels.length,
  };
}

export function gradientOffset(g, x, y) {
  const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
  const l2 = dx * dx + dy * dy || 1;
  return Math.max(0, Math.min(1, ((x - g.x1) * dx + (y - g.y1) * dy) / l2));
}

export function sampleGradient(g, t) {
  const stops = g.stops;
  if (t <= stops[0].offset) return [...stops[0].color];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (t <= b.offset) {
      const u = (t - a.offset) / (b.offset - a.offset || 1);
      return a.color.map((v, k) => v + (b.color[k] - v) * u);
    }
  }
  return [...stops.at(-1).color];
}

export function extractObjects(rgba, seedsInput, tolerance = 0.16) {
  const seeds = normalizeSeeds(seedsInput);
  if (!(rgba?.width > 0 && rgba?.height > 0 && rgba.data)) throw Error('No decoded RGBA image.');
  if (rgba.width > 96 || rgba.height > 96) throw Error('Reconstruction supports PNG images up to 96×96 pixels.');
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1) throw Error('Color tolerance must be between 0 and 1.');
  const objects = [];
  const labels = new Uint16Array(rgba.width * rgba.height);
  let objectIndex = 0;
  for (const seed of [...seeds.fill, ...seeds.stroke]) {
    const { mask, pixels } = componentAt(rgba, seed.at[0], seed.at[1]);
    const { opacity } = estimateOpacity(rgba, mask, pixels);
    const obj = seeds.fill.includes(seed)
      ? extractFillObject(rgba, seed, mask, pixels, opacity, tolerance)
      : extractStrokeObject(rgba, seed, mask, pixels, opacity, tolerance);
    objects.push(obj);
    objectIndex++;
    for (const i of pixels) if (!labels[i]) labels[i] = objectIndex;
  }
  return { width: rgba.width, height: rgba.height, objects, labels, tolerance };
}

export { zhangSuen, skeletonGraph, analyzeArm, crossSection, lineFit, coverageField, componentAt };
