import { readFileSync } from 'node:fs';
import { decodePNG } from '/workspace/src/recon/png-decode.mjs';
import { extractObjects, normalizeSeeds } from '/workspace/src/recon/extract.mjs';

const bytes = readFileSync('/workspace/fixtures/sample-64.png');
const rgba = await decodePNG(bytes);
console.log('decoded', rgba.width, rgba.height, rgba.data.length);
const seeds = {
  fill_seeds: [{ id: 'warm-ring', at: [18, 8] }, { id: 'leaf', at: [16, 51] }],
  stroke_seeds: [{ id: 'blue-cross', at: [48, 18] }],
};
console.log('normalized', JSON.stringify(normalizeSeeds(seeds)));
const t0 = Date.now();
const ex = extractObjects(rgba, seeds, 0.16);
console.log('extract ms', Date.now() - t0, 'objects', ex.objects.length);
for (const o of ex.objects) {
  console.log('\n===', o.seedId, o.kind, 'opacity', o.opacity.toFixed(4), 'match', o.matchCount, '/', o.componentPixels);
  if (o.kind === 'fill') {
    console.log('  solidColor', o.solidColor, 'gradient', o.gradient ? { ...o.gradient, stops: o.gradient.stops } : null);
    for (const c of o.contours) {
      console.log(`  contour ${c.role} pts=${c.points.length} area=${c.area.toFixed(1)} bbox=`,
        (() => { const xs = c.points.map(p => p[0]), ys = c.points.map(p => p[1]); return [Math.min(...xs).toFixed(2), Math.min(...ys).toFixed(2), Math.max(...xs).toFixed(2), Math.max(...ys).toFixed(2)]; })());
      console.log('    first 6', c.points.slice(0, 6).map(p => `[${p[0].toFixed(2)},${p[1].toFixed(2)}]`).join(' '));
    }
  } else {
    console.log('  width', o.width.toFixed(3), 'junction', o.junction?.point.map(v => v.toFixed(3)));
    for (const e of o.edges) {
      const xs = e.points.map(p => p[0]), ys = e.points.map(p => p[1]);
      console.log(`  edge ${e.id} npts=${e.points.length} tip=${e.tip.map(v=>v.toFixed(2))} bbox x[${Math.min(...xs).toFixed(2)},${Math.max(...xs).toFixed(2)}] y[${Math.min(...ys).toFixed(2)},${Math.max(...ys).toFixed(2)}]`);
      console.log('    pts', e.points.slice(0, 4).map(p => `[${p[0].toFixed(2)},${p[1].toFixed(2)}]`).join(' '), '...', e.points.slice(-3).map(p => `[${p[0].toFixed(2)},${p[1].toFixed(2)}]`).join(' '));
    }
  }
}
