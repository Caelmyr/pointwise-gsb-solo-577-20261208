// Subpixel contour extraction from a per-pixel coverage field.
// Convention: pixel column i occupies world [i,i+1], its center is (i+0.5, i+0.5).
// Marching grid nodes are pixel centers; a zero padding ring lets border-touching shapes close.

export function marchingLoops(cov, W, H, threshold = 0.5) {
  const GW = W + 2, GH = H + 2;
  const f = new Float64Array(GW * GH);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[(y + 1) * GW + (x + 1)] = cov[y * W + x];
  const nodeXY = (gi, gj) => [gi - 0.5, gj - 0.5];
  // Crossing keys identify a grid edge; point cache stores the interpolated crossing.
  const points = new Map();
  const cross = (key, ax, ay, va, bx, by, vb) => {
    let pt = points.get(key);
    if (!pt) {
      const t = (threshold - va) / (vb - va);
      pt = [ax + (bx - ax) * t, ay + (by - ay) * t];
      points.set(key, pt);
    }
    return key;
  };
  const segments = [];
  const edgeKeyH = (gj, gi) => `h${gj}_${gi}`; // horizontal edge: node (gi,gj)-(gi+1,gj)
  const edgeKeyV = (gi, gj) => `v${gi}_${gj}`; // vertical edge: node (gi,gj)-(gi,gj+1)
  for (let gj = 0; gj < GH - 1; gj++) {
    for (let gi = 0; gi < GW - 1; gi++) {
      const v00 = f[gj * GW + gi], v10 = f[gj * GW + gi + 1];       // TL, TR
      const v11 = f[(gj + 1) * GW + gi + 1], v01 = f[(gj + 1) * GW + gi]; // BR, BL
      const [x0, y0] = nodeXY(gi, gj), [x1, y1] = nodeXY(gi + 1, gj);
      const [x2, y2] = nodeXY(gi + 1, gj + 1), [x3, y3] = nodeXY(gi, gj + 1);
      const eT = v00 === v10 ? null : cross(edgeKeyH(gj, gi), x0, y0, v00, x1, y1, v10);
      const eB = v01 === v11 ? null : cross(edgeKeyH(gj + 1, gi), x3, y3, v01, x2, y2, v11);
      const eL = v00 === v01 ? null : cross(edgeKeyV(gi, gj), x0, y0, v00, x3, y3, v01);
      const eR = v10 === v11 ? null : cross(edgeKeyV(gi + 1, gj), x1, y1, v10, x2, y2, v11);
      const above = [v00 >= threshold ? 1 : 0, v10 >= threshold ? 2 : 0, v11 >= threshold ? 4 : 0, v01 >= threshold ? 8 : 0].reduce((a, b) => a + b, 0);
      // Pairings per marching-squares case (edges T,R,B,L order).
      const pair = (a, b) => { if (a && b) segments.push([a, b]); };
      switch (above) {
        case 1: pair(eL, eT); break;
        case 2: pair(eT, eR); break;
        case 3: pair(eL, eR); break;
        case 4: pair(eR, eB); break;
        case 6: pair(eT, eB); break;
        case 7: pair(eL, eB); break;
        case 8: pair(eB, eL); break;
        case 9: pair(eT, eB); break;
        case 11: pair(eR, eB); break;
        case 12: pair(eR, eL); break;
        case 13: pair(eT, eR); break;
        case 14: pair(eT, eL); break;
        case 5: { // TL+BR: saddle
          const center = (v00 + v10 + v11 + v01) / 4;
          if (center >= threshold) { pair(eT, eR); pair(eB, eL); } else { pair(eL, eT); pair(eR, eB); }
          break;
        }
        case 10: { // TR+BL: saddle
          const center = (v00 + v10 + v11 + v01) / 4;
          if (center >= threshold) { pair(eL, eT); pair(eR, eB); } else { pair(eT, eR); pair(eB, eL); }
          break;
        }
        default: break;
      }
    }
  }
  // Stitch segments into loops.
  const adj = new Map();
  for (const [a, b] of segments) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b); adj.get(b).push(a);
  }
  const used = new Set();
  const loops = [];
  for (const start of adj.keys()) {
    if (used.has(start)) continue;
    const loopKeys = [];
    let cur = start, prev = null;
    for (let guard = 0; guard < segments.length + 10; guard++) {
      loopKeys.push(cur); used.add(cur);
      const nxts = (adj.get(cur) ?? []).filter(k => k !== prev);
      if (!nxts.length) break;
      let nxt = nxts[0];
      // Prefer an unvisited neighbor to close clean loops.
      const unvisited = nxts.find(k => !used.has(k));
      if (unvisited) nxt = unvisited;
      prev = cur; cur = nxt;
      if (cur === start || used.has(cur)) break;
    }
    if (loopKeys.length >= 3) loops.push(loopKeys.map(k => points.get(k)));
  }
  return loops.filter(l => l.length >= 3 && polygonArea(l) !== 0);
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function pointInPolygon(p, poly) {
  const [x, y] = p;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

// Douglas–Peucker for an open polyline.
export function simplifyOpen(points, eps) {
  if (points.length < 3) return points.map(p => [...p]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = -1, idx = -1;
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = len2 === 0 ? Math.hypot(px - ax, py - ay)
        : Math.abs(dy * px - dx * py + bx * ay - by * ax) / Math.sqrt(len2);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > eps) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return points.filter((_, i) => keep[i]).map(p => [...p]);
}

export function simplifyClosed(loop, eps) {
  // Split at the point farthest from the first point, simplify open, re-close.
  if (loop.length < 5) return loop.map(p => [...p]);
  let far = 1, farD = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const a = simplifyOpen(loop.slice(0, far + 1), eps);
  const b = simplifyOpen([...loop.slice(far), loop[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

export function arcLength(points, closed = false) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  if (closed && points.length > 1) total += Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]);
  return total;
}

// Uniform arc-length resampling of a polyline (closed loops include the closing segment).
export function resampleArc(points, count, closed = false) {
  const pts = closed ? [...points, points[0]] : points;
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segs.push(l); total += l;
  }
  if (total < 1e-9) return Array.from({ length: count }, () => [...points[0]]);
  const out = [];
  let si = 0, acc = 0;
  for (let k = 0; k < count; k++) {
    const target = total * (closed ? k / count : k / (count - 1));
    while (si < segs.length - 1 && acc + segs[si] < target) { acc += segs[si]; si++; }
    const l = segs[si] || 1e-9;
    const t = Math.max(0, Math.min(1, (target - acc) / l));
    out.push([pts[si][0] + (pts[si + 1][0] - pts[si][0]) * t, pts[si][1] + (pts[si + 1][1] - pts[si][1]) * t]);
  }
  return out;
}

// Bilinear sample of a per-pixel field whose nodes are pixel centers (world = index + 0.5).
export function sampleField(cov, W, H, x, y) {
  const gx = x - 0.5, gy = y - 0.5;
  const x0 = Math.floor(gx), y0 = Math.floor(gy), tx = gx - x0, ty = gy - y0;
  const at = (ix, iy) => cov[Math.max(0, Math.min(H - 1, iy)) * W + Math.max(0, Math.min(W - 1, ix))];
  const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export function distPointSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

// Maximum distance from each sample in `samples` to the polyline `poly` (with closing option).
export function maxDistanceToPolyline(samples, poly, closed = false) {
  let worst = 0;
  const edges = closed ? poly.length : poly.length - 1;
  for (const p of samples) {
    let d = Infinity;
    for (let i = 0; i < edges; i++) d = Math.min(d, distPointSegment(p, poly[i], poly[(i + 1) % poly.length]));
    if (d > worst) worst = d;
  }
  return worst;
}
