// Hard-limit measurements shared by construction, verification and the UI.

export function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

// Spec metric: RGBA8 -> RGB linearized then premultiplied by this pixel's alpha (alpha stays
// linear 0..1); RMS over all 4*W*H components. Transparent pixels contribute zero RGB.
export function premulLinearRMS(src, dst) {
  const n = src.width * src.height;
  if (!dst || dst.width !== src.width || dst.height !== src.height) throw Error('Render size mismatch.');
  let sum = 0;
  const a = src.data, b = dst.data;
  for (let i = 0; i < n; i++) {
    const sa = a[i * 4 + 3] / 255, da = b[i * 4 + 3] / 255;
    sum += (sa - da) ** 2;
    for (let c = 0; c < 3; c++) {
      const sv = srgbToLinear(a[i * 4 + c]) * sa;
      const dv = srgbToLinear(b[i * 4 + c]) * da;
      sum += (sv - dv) ** 2;
    }
  }
  return Math.sqrt(sum / (4 * n));
}

// Node count exactly per the stated SVG statistic: a closed chain of n cubic segments has 3n
// unique anchors+handles; an open chain of n segments has 3n+1. Counts every path chain.
export function countNodesDoc(doc) {
  let total = 0;
  const perPath = [];
  for (const p of doc.paths) {
    const n = p.segments.length;
    const count = p.closed ? 3 * n : 3 * n + 1;
    perPath.push({ pathId: p.id, segments: n, closed: !!p.closed, nodes: count });
    total += count;
  }
  return { total, perPath };
}

export function colorDistanceNorm(rgb1, rgb2) {
  return Math.hypot(rgb1[0] - rgb2[0], rgb1[1] - rgb2[1], rgb1[2] - rgb2[2]) / (255 * Math.sqrt(3));
}

export function hexToRgb(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) throw Error(`Bad color ${hex}`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function rgbToHex([r, g, b]) {
  const h = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
