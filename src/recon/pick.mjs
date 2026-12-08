// Picking for reconstruction structure: shared junctions and filled contour interiors.
import { flattenChain } from './fit-cubic.mjs';
import { pointInPolygon } from './contours.mjs';

export function junctionHit(doc, point, tolerance) {
  let best = null;
  for (const j of doc.junctions ?? []) {
    const d = Math.hypot(j.point[0] - point[0], j.point[1] - point[1]);
    if (d <= tolerance && (!best || d < best.distance)) best = { kind: 'junction', junctionId: j.id, point: [...j.point], distance: d };
  }
  return best;
}

// Return closed contour paths containing the point, smallest area first (so a hole is selected
// before the enclosing outer band when clicking inside the hole).
export function contourHits(doc, point) {
  const hits = [];
  const compoundOf = new Map();
  for (const c of doc.compounds ?? []) for (const k of c.contours) compoundOf.set(k.pathId, { compoundId: c.id, role: k.role });
  for (const p of doc.paths) {
    if (!p.closed) continue;
    const poly = flattenChain(p.segments, 20);
    if (!pointInPolygon(point, poly)) continue;
    let area = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    const link = (doc.links ?? []).find(l => l.pathId === p.id);
    hits.push({ pathId: p.id, instanceId: `${p.id}-inst`, area: Math.abs(area) / 2, compound: compoundOf.get(p.id) ?? null, link });
  }
  return hits.sort((a, b) => a.area - b.area);
}

export function junctionForAnchor(doc, pathId, index) {
  for (const j of doc.junctions ?? []) {
    const link = (j.links ?? []).find(l => l.pathId === pathId);
    if (!link) continue;
    if ((index === 0 && link.end === 'start') || (index === 3 && link.end === 'end')) return j.id;
  }
  return null;
}
