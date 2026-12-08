// Standalone SVG export for reconstructed drafts. The file itself carries every role needed for
// file-only re-import: real evenodd compound paths (outer + hole subpaths), linear gradients,
// stroke roles with round caps and shared junction anchors, plus recon metadata.

import { xml } from '../io/codec.mjs';
import { pathData } from '../io/path-data.mjs';

function escapeAttr(value) { return xml(JSON.stringify(value)); }

export function gradientDefs(doc) {
  const defs = [];
  const seen = new Set();
  for (const c of doc.compounds ?? []) {
    const g = c.gradient;
    if (!g || seen.has(g.id)) continue;
    seen.add(g.id);
    const stops = g.stops.map(s => `<stop offset="${s.offset}" stop-color="#${s.color.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}"/>`).join('');
    defs.push(`<linearGradient id="${xml(g.id)}" gradientUnits="userSpaceOnUse" x1="${r2(g.x1)}" y1="${r2(g.y1)}" x2="${r2(g.x2)}" y2="${r2(g.y2)}" color-interpolation="sRGB">${stops}</linearGradient>`);
  }
  for (const p of doc.paths) {
    const g = p.gradient;
    if (!g || seen.has(g.id)) continue;
    seen.add(g.id);
    const stops = g.stops.map(s => `<stop offset="${s.offset}" stop-color="#${s.color.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}"/>`).join('');
    defs.push(`<linearGradient id="${xml(g.id)}" gradientUnits="userSpaceOnUse" x1="${r2(g.x1)}" y1="${r2(g.y1)}" x2="${r2(g.x2)}" y2="${r2(g.y2)}" color-interpolation="sRGB">${stops}</linearGradient>`);
  }
  return defs.join('\n');
}

const r2 = v => Math.round(v * 1000) / 1000;

export function exportWorkshopSVG(doc, opts = {}) {
  const W = opts.width ?? 64, H = opts.height ?? 64;
  const gradientIds = new Map();
  for (const c of doc.compounds ?? []) if (c.gradient) gradientIds.set(c.id, c.gradient.id);
  const body = [];
  // Compounds: one real path element with all contour subpaths and evenodd fill.
  for (const c of doc.compounds ?? []) {
    const contourMeta = c.contours.map(({ pathId, role }) => {
      const p = doc.paths.find(q => q.id === pathId);
      return { id: pathId, role, name: p?.name ?? pathId, closed: !!p?.closed, segments: p?.segments.map(s => ({ id: s.id, lineage: s.lineage })) ?? [] };
    });
    const d = c.contours.map(({ pathId }) => {
      const p = doc.paths.find(q => q.id === pathId);
      return p ? pathData(p) : '';
    }).filter(Boolean).join(' ');
    const fill = c.gradient ? `url(#${xml(c.gradient.id)})` : xml(c.color || '#000000');
    const attrs = [
      `id="${xml(c.id)}"`,
      `d="${xml(d)}"`,
      `fill="${fill}"`,
      `fill-opacity="${r2(c.opacity ?? 1)}"`,
      `fill-rule="${c.rule || 'evenodd'}"`,
      `data-compound-id="${xml(c.id)}"`,
      `data-object="${xml(c.objectId ?? c.id)}"`,
      `data-seed="${xml(c.seedId ?? '')}"`,
      `data-role="compound"`,
      `data-contours="${escapeAttr(contourMeta)}"`,
    ];
    body.push(`<path ${attrs.join(' ')}/>`);
  }
  // Stroke / standalone paths. Compound contour paths have fill none and no stroke.
  const compoundPathIds = new Set((doc.compounds ?? []).flatMap(c => c.contours.map(x => x.pathId)));
  const junctionByPath = new Map();
  for (const j of doc.junctions ?? []) for (const link of j.links ?? []) junctionByPath.set(link.pathId, { junction: j.id, end: link.end ?? 'start' });
  for (const p of doc.paths) {
    if (compoundPathIds.has(p.id)) continue;
    const st = p.style;
    const attrs = [`id="${xml(p.id)}"`, `data-name="${xml(p.name)}"`, `d="${xml(pathData(p))}"`];
    if (p.gradient) attrs.push(`fill="url(#${xml(p.gradient.id)})"`);
    else attrs.push(`fill="${xml(st.fill)}"`);
    if (st.fill && st.fill !== 'none' && st.fillOpacity != null) attrs.push(`fill-opacity="${r2(st.fillOpacity)}"`);
    attrs.push(`stroke="${xml(st.stroke)}"`, `stroke-width="${r2(st.width)}"`);
    if (st.linecap) attrs.push(`stroke-linecap="${xml(st.linecap)}"`);
    if (st.linejoin) attrs.push(`stroke-linejoin="${xml(st.linejoin)}"`);
    if (st.strokeOpacity != null) attrs.push(`stroke-opacity="${r2(st.strokeOpacity)}"`);
    const link = (doc.links ?? []).find(l => l.pathId === p.id);
    if (link) {
      attrs.push(`data-object="${xml(link.objectId)}"`, `data-seed="${xml(link.seedId)}"`, `data-role="${xml(link.role)}"`);
    }
    const jl = junctionByPath.get(p.id);
    if (jl) attrs.push(`data-junction="${xml(jl.junction)}"`, `data-junction-end="${xml(jl.end)}"`);
    body.push(`<path ${attrs.join(' ')}/>`);
  }
  const reconMeta = {
    format: 'curve-loom-recon/1',
    width: W, height: H,
    seeds: opts.seeds ?? null,
    tolerance: opts.tolerance ?? null,
    limits: opts.limits ?? null,
    adopted: opts.adoptedId ?? null,
    junctions: doc.junctions ?? [],
    links: doc.links ?? [],
    compounds: (doc.compounds ?? []).map(c => ({ id: c.id, objectId: c.objectId, seedId: c.seedId, rule: c.rule || 'evenodd', opacity: c.opacity })),
  };
  const marks = doc.marks ?? [];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n<defs>\n${gradientDefs(doc)}\n</defs>\n${body.join('\n')}\n<metadata id="curve-loom-recon">${xml(JSON.stringify(reconMeta))}</metadata>\n<metadata id="curve-loom-marks">${xml(JSON.stringify(marks))}</metadata>\n</svg>`;
}

// Count actual cubic nodes directly from SVG path data using the stated statistic.
export function countNodesFromSVG(svgText) {
  let total = 0;
  const dRe = /\bd="([^"]*)"/g;
  let m;
  while ((m = dRe.exec(svgText))) {
    const d = m[1];
    // Split into subpaths at each M (first token is M).
    const subs = d.split(/(?=M)/).filter(s => s.trim());
    for (const sub of subs) {
      const cCount = (sub.match(/\bC\b/g) ?? []).length;
      const closed = /\bZ\b/.test(sub);
      if (cCount === 0) continue;
      total += closed ? 3 * cCount : 3 * cCount + 1;
    }
  }
  return total;
}

// Render an SVG string through the browser's real image decoder onto an original-size canvas.
// Returns RGBA8 {width,height,data}. Must be called in a browser/DOM environment.
export async function renderSVGToRGBA(svgText, width, height) {
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(Error('SVG render failed.')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);
    return { width, height, data: new Uint8ClampedArray(image.data) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
