// Fit chains of cubic Bézier segments to extracted source polylines using endpoint-fixed
// linear least squares for the two free handles. Anchors are shared exactly so the existing
// document validator and editor see continuous chains.

import { evaluate } from '../curve/evaluate.mjs';
import { distPointSegment, maxDistanceToPolyline } from './contours.mjs';

function solve2(a, b, c, d, e, f) {
  // Solve [[a,b],[c,d]] [x,y] = [e,f] (we solve each coordinate with shared Gram matrix).
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  return [(e * d - b * f) / det, (a * f - c * e) / det];
}

// Collect parameterized points of `poly` lying on arc interval [s0,s1] (global arc coords).
function spanSamples(poly, cum, s0, s1, closed) {
  const out = [];
  const edges = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < edges; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const l = cum[i + 1] - cum[i];
    if (l < 1e-9) continue;
    // Include the edge if its arc range overlaps [s0,s1].
    const lo = cum[i], hi = cum[i + 1];
    if (hi < s0 - 1e-9 || lo > s1 + 1e-9) continue;
    const steps = Math.max(1, Math.ceil(l / 0.5));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const s = lo + l * t;
      if (s < s0 - 1e-6 || s > s1 + 1e-6) continue;
      out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u: (s - s0) / (s1 - s0 || 1) });
    }
  }
  return out;
}

function fitSpan(A, D, samples, tangentA, tangentD, spanLen) {
  // Basis with fixed endpoints: q - B0(t)A - B3(t)D = B1(t) C1 + B2(t) C2.
  // Gram/right-hand sums for coordinates x and y.
  let g11 = 0, g12 = 0, g22 = 0, r1x = 0, r1y = 0, r2x = 0, r2y = 0;
  for (const { p: q, u } of samples) {
    const t = Math.max(0, Math.min(1, u));
    const s = 1 - t;
    const b1 = 3 * s * s * t, b2 = 3 * s * t * t;
    const e0 = s * s * s, e3 = t * t * t;
    const rx = q[0] - e0 * A[0] - e3 * D[0];
    const ry = q[1] - e0 * A[1] - e3 * D[1];
    g11 += b1 * b1; g12 += b1 * b2; g22 += b2 * b2;
    r1x += b1 * rx; r1y += b1 * ry; r2x += b2 * rx; r2y += b2 * ry;
  }
  let C1 = null, C2 = null;
  if (samples.length >= 2 && g11 > 1e-10 && g22 > 1e-10) {
    const sx = solve2(g11, g12, g12, g22, r1x, r2x);
    const sy = solve2(g11, g12, g12, g22, r1y, r2y);
    if (sx && sy) { C1 = [sx[0], sy[0]]; C2 = [sx[1], sy[1]]; }
  }
  if (!C1 || !C2) {
    const l = spanLen || 1;
    C1 = [A[0] + tangentA[0] * l / 3, A[1] + tangentA[1] * l / 3];
    C2 = [D[0] - tangentD[0] * l / 3, D[1] - tangentD[1] * l / 3];
  }
  // Guard against runaway handles from sparse/ill-conditioned spans.
  for (const [C, anchor] of [[C1, A], [C2, D]]) {
    const d = Math.hypot(C[0] - anchor[0], C[1] - anchor[1]);
    const maxD = Math.max(6, spanLen * 3);
    if (d > maxD) { C[0] = anchor[0] + (C[0] - anchor[0]) / d * maxD; C[1] = anchor[1] + (C[1] - anchor[1]) / d * maxD; }
  }
  return [A, C1, C2, D];
}

function arcCumulative(poly, closed) {
  const cum = [0];
  const edges = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < edges; i++) cum.push(cum.at(-1) + Math.hypot(poly[(i + 1) % poly.length][0] - poly[i][0], poly[(i + 1) % poly.length][1] - poly[i][1]));
  return cum;
}

// Fit a closed loop with exactly n cubic segments (n >= 3 recommended; n=1/2 allowed).
export function fitClosedChain(loop, n) {
  const poly = loop.map(p => [...p]);
  const cum = arcCumulative(poly, true);
  const total = cum.at(-1);
  const anchors = [];
  for (let k = 0; k < n; k++) {
    const target = total * k / n;
    let i = 0; while (i < cum.length - 1 && cum[i + 1] < target) i++;
    const l = cum[i + 1] - cum[i] || 1;
    const t = (target - cum[i]) / l;
    anchors.push([poly[i][0] + (poly[(i + 1) % poly.length][0] - poly[i][0]) * t, poly[i][1] + (poly[(i + 1) % poly.length][1] - poly[i][1]) * t]);
  }
  const segs = [];
  for (let k = 0; k < n; k++) {
    const A = anchors[k], D = anchors[(k + 1) % n];
    const s0 = total * k / n, s1 = total * (k + 1) / n;
    const samples = spanSamples(poly, cum, s0, s1, true);
    const tA = tangentAt(poly, cum, s0, true), tD = tangentAt(poly, cum, s1, true);
    segs.push(fitSpan(A, D, samples, tA, tD, s1 - s0));
  }
  return segs;
}

// Fit an open polyline with n cubic segments; endpoints are the polyline ends.
export function fitOpenChain(points, n) {
  const poly = points.map(p => [...p]);
  const cum = arcCumulative(poly, false);
  const total = cum.at(-1);
  if (total < 1e-9) {
    const p = poly[0] ?? [0, 0];
    return Array.from({ length: n }, () => [[...p], [...p], [...p], [...p]]);
  }
  const anchors = [];
  for (let k = 0; k <= n; k++) {
    const target = total * k / n;
    let i = 0; while (i < cum.length - 1 && cum[i + 1] < target) i++;
    const l = cum[i + 1] - cum[i] || 1;
    const t = Math.max(0, Math.min(1, (target - cum[i]) / l));
    anchors.push([poly[i][0] + (poly[i + 1][0] - poly[i][0]) * t, poly[i][1] + (poly[i + 1][1] - poly[i][1]) * t]);
  }
  const segs = [];
  for (let k = 0; k < n; k++) {
    const A = anchors[k], D = anchors[k + 1];
    const s0 = total * k / n, s1 = total * (k + 1) / n;
    const samples = spanSamples(poly, cum, s0, s1, false);
    const tA = k === 0 ? tangentEnd(poly, true) : tangentAt(poly, cum, s0, false);
    const tD = k === n - 1 ? tangentEnd(poly, false) : tangentAt(poly, cum, s1, false);
    segs.push(fitSpan(A, D, samples, tA, tD, s1 - s0));
  }
  return segs;
}

function tangentAt(poly, cum, s, closed) {
  let i = 0; while (i < cum.length - 1 && cum[i + 1] < s) i++;
  const a = poly[i], b = poly[(i + 1) % poly.length];
  const l = cum[i + 1] - cum[i] || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

function tangentEnd(poly, atStart) {
  const a = atStart ? poly[0] : poly.at(-1);
  const b = atStart ? poly[Math.min(2, poly.length - 1)] : poly[Math.max(0, poly.length - 3)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

// Conservative continuous correspondence bound between fitted chain and source polyline.
export function chainGeometryBound(segments, sourcePoly, closed, { samplesPerSegment = 48, sourceStep = 0.25, margin = 0.02 } = {}) {
  // Cubic -> source polyline.
  const cubicSamples = [];
  for (const s of segments) for (let i = 0; i <= samplesPerSegment; i++) cubicSamples.push(evaluate(s.p ?? s, i / samplesPerSegment));
  const d1 = maxDistanceToPolyline(cubicSamples, sourcePoly, closed);
  // Source polyline (densified) -> flattened cubic chain.
  const flat = [];
  for (const s of segments) for (let i = 0; i <= 24; i++) flat.push(evaluate(s.p ?? s, i / 24));
  const denseSource = [];
  const edges = closed ? sourcePoly.length : sourcePoly.length - 1;
  for (let i = 0; i < edges; i++) {
    const a = sourcePoly[i], b = sourcePoly[(i + 1) % sourcePoly.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(l / sourceStep));
    for (let k = 0; k < steps; k++) denseSource.push([a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps]);
  }
  if (!closed) denseSource.push(sourcePoly.at(-1));
  const d2 = maxDistanceToPolyline(denseSource, flat, false);
  return Math.max(d1, d2) + margin;
}

// Flatten a chain to a polyline (used by the software rasterizer and picking).
export function flattenChain(segments, perSegment = 24) {
  const out = [];
  segments.forEach((s, si) => {
    const p = s.p ?? s;
    for (let i = si === 0 ? 0 : 1; i <= perSegment; i++) out.push(evaluate(p, i / perSegment));
  });
  return out;
}
