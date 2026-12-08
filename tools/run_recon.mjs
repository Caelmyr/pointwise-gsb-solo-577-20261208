import { readFileSync, writeFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { decodePNG } from '/workspace/src/recon/png-decode.mjs';
import { reconstruct } from '/workspace/src/recon/reconstruct.mjs';
import { premulLinearRMS } from '/workspace/src/recon/metrics.mjs';
import { renderDocRGBA } from '/workspace/src/recon/render-rgba.mjs';

const rgba = await decodePNG(readFileSync('/workspace/fixtures/sample-64.png'));
const seeds = {
  fill_seeds: [{ id: 'warm-ring', at: [18, 8] }, { id: 'leaf', at: [16, 51] }],
  stroke_seeds: [{ id: 'blue-cross', at: [48, 18] }],
};
const limits = { geometry: 0.8, nodes: 80, rms: 0.025 };
const t0 = Date.now();
const result = reconstruct({ rgba, seeds, tolerance: 0.16, limits });
console.log('reconstruct ms', Date.now() - t0, 'tradeoff', result.tradeoff, 'anyFeasible', result.anyFeasible);
for (const d of [result.light, result.fine]) {
  const m = d.metrics;
  console.log(`\n[${d.id}] nodes doc=${m.nodes} svg=${m.svgNodes} geoBound=${m.geometryBound} rms(ss4)=${m.rms} feasible=${m.feasible} checks=${JSON.stringify(m.checks)}`);
  console.log('  perPath', m.perPath.map(p => `${p.pathId}:n${p.segments}:b${p.bound.toFixed(3)}`).join('  '));
  console.log('  nodePerPath', m.nodesPerPath.map(p => `${p.pathId}=${p.nodes}`).join(' '));
  writeFileSync(`/workspace/analysis/${d.id}.svg`, d.svg);
  const rendered = renderDocRGBA(d.doc, 64, 64, 4);
  writeFileSync(`/workspace/analysis/${d.id}-render.rgba`, Buffer.from(rendered.data));
  // also SS=1 for comparison
  const r1 = renderDocRGBA(d.doc, 64, 64, 1);
  console.log('  rms ss1', premulLinearRMS(rgba, r1).toFixed(5));
}
console.log('\nJUNCTIONS fine', JSON.stringify(result.fine.doc.junctions));
console.log('COMPOUNDS fine', JSON.stringify(result.fine.doc.compounds.map(c => ({ id: c.id, opacity: c.opacity, color: c.color, grad: !!c.gradient, contours: c.contours }))));

