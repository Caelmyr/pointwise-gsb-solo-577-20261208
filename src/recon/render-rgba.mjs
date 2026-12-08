// Software rasterizer for the Curve Loom reconstruction document subset.
// Renders the same semantics as exportWorkshopSVG (evenodd compound fills, sRGB linear
// gradients, round-capped/joined strokes) at original pixel size with 4x point supersampling,
// then box-downsamples to RGBA8. Used for deterministic construction gating and Node tests;
// the browser's authoritative aberration check re-renders the real exported SVG.

import { evaluate } from '../curve/evaluate.mjs';
import { pointInPolygon, distPointSegment } from './contours.mjs';
import { hexToRgb } from './metrics.mjs';
import { sampleGradient, gradientOffset } from './extract.mjs';

function chainPolyline(path, steps = 18) {
  const out = [];
  for (const s of path.segments) {
    const p = s.p ?? s;
    for (let i = 0; i <= steps; i++) {
      if (out.length && i === 0) continue;
      out.push(evaluate(p, i / steps));
    }
  }
  return out;
}

function strokeEdges(path, steps = 20) {
  const edges = [];
  for (const s of path.segments) {
    const p = s.p ?? s;
    let prev = evaluate(p, 0);
    for (let i = 1; i <= steps; i++) {
      const cur = evaluate(p, i / steps);
      edges.push([prev, cur]);
      prev = cur;
    }
  }
  return edges;
}

function gradientColor(gradient, x, y) {
  return sampleGradient(gradient, gradientOffset(gradient, x, y));
}

export function renderDocRGBA(doc, width, height, supersample = 4) {
  const SS = supersample;
  const SW = width * SS, SH = height * SS;
  const buf = new Float64Array(SW * SH * 4);
  const paint = (sx, sy, color, alpha) => {
    if (sx < 0 || sy < 0 || sx >= SW || sy >= SH) return;
    const i = (sy * SW + sx) * 4;
    const da = buf[i + 3];
    const na = alpha + da * (1 - alpha);
    if (na <= 1e-9) return;
    buf[i] = (color[0] * alpha + buf[i] * da * (1 - alpha)) / na;
    buf[i + 1] = (color[1] * alpha + buf[i + 1] * da * (1 - alpha)) / na;
    buf[i + 2] = (color[2] * alpha + buf[i + 2] * da * (1 - alpha)) / na;
    buf[i + 3] = na;
  };
  // Precompute flattened geometry per path.
  const geom = new Map();
  for (const p of doc.paths) geom.set(p.id, { poly: chainPolyline(p), edges: strokeEdges(p) });
  const compoundPathIds = new Set((doc.compounds ?? []).flatMap(c => c.contours.map(c => c.pathId)));

  const eachSample = (px, py, fn) => {
    for (let ky = 0; ky < SS; ky++) for (let kx = 0; kx < SS; kx++) {
      fn(px * SS + kx, py * SS + ky, px + (kx + 0.5) / SS, py + (ky + 0.5) / SS);
    }
  };

  // Compound fills with evenodd across all contour polygons.
  for (const compound of doc.compounds ?? []) {
    const opacity = compound.opacity ?? 1;
    const baseColor = compound.gradient ? null : hexToRgb(compound.color || '#000000');
    const polys = compound.contours.map(k => geom.get(k.pathId)?.poly ?? []);
    for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
      eachSample(px, py, (sx, sy, x, y) => {
        let parity = 0;
        for (const poly of polys) if (pointInPolygon([x, y], poly)) parity++;
        if (parity % 2 === 0) return;
        const color = compound.gradient ? gradientColor(compound.gradient, x, y) : baseColor;
        paint(sx, sy, color, opacity);
      });
    }
  }
  // Standalone path fills and all strokes.
  for (const path of doc.paths) {
    const g = geom.get(path.id);
    if (!compoundPathIds.has(path.id) && path.style.fill && path.style.fill !== 'none') {
      const color = path.gradient ? null : hexToRgb(path.style.fill);
      const opacity = path.style.fillOpacity ?? 1;
      for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
        eachSample(px, py, (sx, sy, x, y) => {
          if (!pointInPolygon([x, y], g.poly)) return;
          const c = path.gradient ? gradientColor(path.gradient, x, y) : color;
          paint(sx, sy, c, opacity);
        });
      }
    }
    if (path.style.stroke && path.style.stroke !== 'none') {
      const color = hexToRgb(path.style.stroke);
      const r = path.style.width / 2;
      const opacity = path.style.strokeOpacity ?? 1;
      const edges = g.edges;
      for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
        eachSample(px, py, (sx, sy, x, y) => {
          let best = Infinity;
          for (const [a, b] of edges) { const d = distPointSegment([x, y], a, b); if (d < best) best = d; }
          if (best <= r + 0.02) paint(sx, sy, color, opacity);
        });
      }
    }
  }
  // Box downsample via premultiplied averaging to RGBA8.
  const out = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    let pmR = 0, pmG = 0, pmB = 0, a = 0;
    for (let ky = 0; ky < SS; ky++) for (let kx = 0; kx < SS; kx++) {
      const i = ((py * SS + ky) * SW + (px * SS + kx)) * 4;
      pmR += buf[i] * buf[i + 3]; pmG += buf[i + 1] * buf[i + 3]; pmB += buf[i + 2] * buf[i + 3];
      a += buf[i + 3];
    }
    const n = SS * SS, meanA = a / n, o = (py * width + px) * 4;
    out[o + 3] = Math.round(Math.max(0, Math.min(1, meanA)) * 255);
    if (meanA > 1e-6) {
      out[o] = Math.round(Math.max(0, Math.min(255, pmR / a)));
      out[o + 1] = Math.round(Math.max(0, Math.min(255, pmG / a)));
      out[o + 2] = Math.round(Math.max(0, Math.min(255, pmB / a)));
    }
  }
  return { width, height, data: out };
}
