import { coordinate } from '../document/index.mjs';

// Move a shared graph node: every linked edge anchor moves to the new point and its adjacent
// handle translates by the same delta, so all incident edges stay exactly co-located and shapes
// are preserved as rigidly as the anchor move allows.
export function moveJunction(doc, junctionId, point) {
  const j0 = doc.junctions?.find(j => j.id === junctionId);
  if (!j0) throw Error('Missing shared node.');
  point = coordinate(point);
  const q = structuredClone(doc);
  const j = q.junctions.find(j => j.id === junctionId);
  const delta = point.map((v, k) => v - j.point[k]);
  j.point = [...point];
  for (const link of j.links) {
    const p = q.paths.find(p => p.id === link.pathId);
    if (!p) throw Error('Junction link refers to a missing path.');
    const seg = link.end === 'start' ? p.segments[0] : p.segments.at(-1);
    const anchor = link.end === 'start' ? 0 : 3;
    const handle = link.end === 'start' ? 1 : 2;
    seg.p[anchor] = [...point];
    seg.p[handle] = seg.p[handle].map((v, k) => v + delta[k]);
  }
  return q;
}

// Recolor a reconstructed fill compound. A solid color replaces the fitted gradient; the whole
// compound (outer + holes together) changes, and the command stays fully undoable.
export function recolorCompound(doc, compoundId, color) {
  const c = doc.compounds?.find(c => c.id === compoundId);
  if (!c) throw Error('Missing fill compound.');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw Error('Use a six-digit hex color.');
  const q = structuredClone(doc);
  const cc = q.compounds.find(c => c.id === compoundId);
  cc.color = color;
  cc.gradient = null;
  return q;
}
