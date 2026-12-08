import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { decodePNG } from '../src/recon/png-decode.mjs';
import { reconstruct } from '../src/recon/reconstruct.mjs';
import { extractObjects, normalizeSeeds } from '../src/recon/extract.mjs';
import { premulLinearRMS } from '../src/recon/metrics.mjs';
import { renderDocRGBA } from '../src/recon/render-rgba.mjs';
import { exportWorkshopSVG, countNodesFromSVG } from '../src/recon/svg.mjs';
import { apply } from '../src/edit/commands.mjs';
import { history, replay, execute, undo } from '../src/edit/history.mjs';
import { saveWorkshop, openWorkshop } from '../src/io/project.mjs';

const pngBytes = readFileSync(new URL('../fixtures/sample-64.png', import.meta.url));
const rgba = await decodePNG(pngBytes);
const seeds = {
  fill_seeds: [
    { id: 'warm-ring', at: [18, 8] },
    { id: 'leaf', at: [16, 51] },
  ],
  stroke_seeds: [{ id: 'blue-cross', at: [48, 18] }],
};
const limits = { geometry: 0.8, nodes: 80, rms: 0.025 };
const result = reconstruct({ rgba, seeds, tolerance: 0.16, limits });

test('recon: sample PNG decodes to 64×64 RGBA with the expected seed pixels', () => {
  assert.equal(rgba.width, 64); assert.equal(rgba.height, 64);
  const at = (x, y) => Array.from(rgba.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  assert.deepEqual(at(18, 18), [0, 0, 0, 0]);          // ring hole center is transparent
  assert.equal(at(48, 18)[2], 192);                    // blue junction pixel
  assert.ok(at(18, 8)[3] > 180);                       // warm ring seed support
});

test('recon: seed JSON normalization validates ids and integer coordinates', () => {
  const n = normalizeSeeds(seeds);
  assert.equal(n.fill.length, 2); assert.equal(n.stroke[0].id, 'blue-cross');
  assert.throws(() => normalizeSeeds({ fill_seeds: [{ id: 'bad id!', at: [1, 2] }] }), /identifier|letters/);
  assert.throws(() => normalizeSeeds({ fill_seeds: [{ id: 'x', at: [1.5, 2] }] }), /integer/);
  assert.throws(() => extractObjects({ width: 4, height: 4, data: new Uint8ClampedArray(64) }, { fill_seeds: [{ id: 'x', at: [999, 2] }] }, 0.16), /outside/);
});

test('recon: extraction builds a true outer+hole ring, a gradient leaf and a 4-edge cross', () => {
  const ex = result.extraction;
  const ring = ex.objects.find(o => o.seedId === 'warm-ring');
  assert.equal(ring.kind, 'fill');
  const roles = ring.contours.map(c => c.role).sort();
  assert.deepEqual(roles, ['hole', 'outer']);
  assert.ok(ring.gradient && ring.gradient.stops.length >= 2, 'warm ring carries a fitted linear gradient');
  assert.ok(Math.abs(ring.opacity - 0.8) < 0.01, `ring opacity ${ring.opacity}`);
  const leaf = ex.objects.find(o => o.seedId === 'leaf');
  assert.equal(leaf.contours.length, 1);
  assert.ok(leaf.gradient, 'leaf carries the green linear gradient');
  assert.ok(Math.abs(leaf.opacity - 230 / 255) < 0.01);
  const cross = ex.objects.find(o => o.seedId === 'blue-cross');
  assert.equal(cross.kind, 'stroke');
  assert.equal(cross.edges.length, 4);
  assert.ok(Math.abs(cross.junction.point[0] - 48) < 0.05 && Math.abs(cross.junction.point[1] - 18) < 0.05);
  assert.ok(Math.abs(cross.width - 4) < 0.2);
});

test('recon: both drafts satisfy all common hard limits with the stated node statistic', () => {
  for (const d of [result.light, result.fine]) {
    const m = d.metrics;
    assert.ok(m.nodes <= 80, `${d.id} nodes ${m.nodes}`);
    assert.equal(m.nodes, m.svgNodes);
    assert.ok(m.geometryBound <= 0.8, `${d.id} geometry ${m.geometryBound}`);
    assert.ok(m.rms <= 0.025, `${d.id} rms ${m.rms}`);
    assert.ok(m.checks.geometry && m.checks.nodes && m.checks.rms);
    // Independent recount straight from the exported SVG.
    assert.equal(countNodesFromSVG(d.svg), m.nodes);
    const rendered = renderDocRGBA(d.doc, 64, 64, 4);
    assert.ok(premulLinearRMS(rgba, rendered) <= 0.025);
  }
});

test('recon: the two drafts make a real reversed tradeoff (nodes vs fidelity)', () => {
  assert.ok(result.light.metrics.nodes < result.fine.metrics.nodes,
    `${result.light.metrics.nodes} < ${result.fine.metrics.nodes}`);
  assert.ok(result.fine.metrics.rms < result.light.metrics.rms,
    `fine ${result.fine.metrics.rms} < light ${result.light.metrics.rms}`);
  assert.equal(result.tradeoff, true);
  // Compact draft is meaningfully smaller but still substantial.
  assert.ok(result.light.metrics.nodes <= 60);
  assert.ok(result.fine.metrics.nodes >= 70 && result.fine.metrics.nodes <= 80);
});

test('recon: exported SVG contains real evenodd hole, gradients and shared junction attributes', () => {
  const svg = result.fine.svg;
  assert.match(svg, /<linearGradient[^>]*id="warm-ring-gradient"/);
  assert.match(svg, /<linearGradient[^>]*id="leaf-gradient"/);
  assert.match(svg, /fill-rule="evenodd"/);
  assert.match(svg, /data-contours="/);
  assert.equal((svg.match(/data-junction="blue-cross-junction"/g) ?? []).length, 4);
  assert.match(svg, /stroke-linecap="round"/);
  assert.match(svg, /<metadata id="curve-loom-recon">/);
  // The ring path d contains two M subpaths (outer and hole).
  const ringPath = svg.match(/<path id="warm-ring-compound" d="([^"]+)"/);
  assert.ok(ringPath);
  assert.equal((ringPath[1].match(/M /g) ?? []).length, 2);
  // Re-rendered hole center stays transparent in our software rasterizer too.
  const rendered = renderDocRGBA(result.fine.doc, 64, 64, 4);
  assert.equal(rendered.data[(18 * 64 + 18) * 4 + 3], 0);
});

test('recon: moving the shared junction moves all four edge anchors together and validates', () => {
  const doc = result.fine.doc;
  const moved = apply(doc, { op: 'moveNode', junction: 'blue-cross-junction', point: [54, 14] });
  const j = moved.junctions[0];
  assert.deepEqual(j.point, [54, 14]);
  for (const link of j.links) {
    const p = moved.paths.find(p => p.id === link.pathId);
    const anchor = p.segments[0].p[0];
    assert.deepEqual(anchor, [54, 14], `${link.pathId} endpoint follows junction`);
  }
  // Undo through the real history restores the original shared node.
  let hh = execute(history(doc), { op: 'moveNode', junction: 'blue-cross-junction', point: [54, 14] });
  assert.deepEqual(replay(hh).junctions[0].point, [54, 14]);
  const restored = replay(undo(hh));
  assert.deepEqual(restored.junctions[0].point, [48, 18]);
  assert.deepEqual(restored.paths.find(p => p.id === 'blue-cross-edge-1').segments[0].p[0], [48, 18]);
});

test('recon: zero-support seed rejects and leaves no partial session', () => {
  assert.throws(() => extractObjects(rgba, { fill_seeds: [{ id: 'hole', at: [18, 18] }] }, 0.16), /transparent|support/);
  assert.throws(() => reconstruct({ rgba, seeds: { fill_seeds: [{ id: 'outside', at: [63, 63] }] }, tolerance: 0.16, limits }), /support|transparent/);
});

test('recon: oversize images are refused', () => {
  const big = { width: 97, height: 10, data: new Uint8ClampedArray(97 * 10 * 4) };
  assert.throws(() => extractObjects(big, seeds, 0.16), /96/);
});

test('recon: workshop project bundle carries source pixels, seeds, limits and adopted draft', async () => {
  const h = history(result.fine.doc);
  const workshop = {
    source: { width: 64, height: 64, pngDataUrl: 'data:image/png;base64,' + pngBytes.toString('base64'), name: 'sample-64.png' },
    seeds, tolerance: 0.16, limits, adoptedId: 'fine',
    drafts: { fine: { doc: result.fine.doc, metrics: result.fine.metrics }, light: { doc: result.light.doc, metrics: result.light.metrics } },
  };
  const text = saveWorkshop(h, workshop);
  const restored = openWorkshop(text);
  assert.equal(restored.workshop.adoptedId, 'fine');
  assert.ok(restored.workshop.source.pngDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(restored.workshop.limits.nodes, 80);
  assert.equal(replay(restored.h).paths.length, result.fine.doc.paths.length);
  // Reconstructing again from the embedded source yields the same node counts (deterministic).
  const reDecoded = await decodePNG(Buffer.from(restored.workshop.source.pngDataUrl.split(',')[1], 'base64'));
  const again = reconstruct({ rgba: reDecoded, seeds: restored.workshop.seeds, tolerance: 0.16, limits });
  assert.equal(again.fine.metrics.nodes, result.fine.metrics.nodes);
  assert.equal(again.light.metrics.nodes, result.light.metrics.nodes);
});

test('recon: a synthetic two-color simple PNG still extracts a closed fill and a stroke', async () => {
  // Build a tiny 24×24 RGBA PNG: solid filled circle plus a blue horizontal line.
  const W = 24, H = 24, raw = Buffer.alloc(H * (1 + W * 4));
  const setPx = (x, y, r, g, b, a) => { const o = y * (1 + W * 4) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dc = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
    if (dc <= 5) setPx(x, y, 220, 90, 40, 255);
    if (Math.abs(y + 0.5 - 19) <= 1 && x >= 4 && x <= 20) setPx(x, y, 30, 80, 200, 255);
  }
  for (let y = 0; y < H; y++) raw[y * (1 + W * 4)] = 0;
  const idat = zlib.deflateSync(raw);
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, payload) => { const len = Buffer.alloc(4); len.writeUInt32BE(payload.length); const t = Buffer.from(type); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, payload]))); return Buffer.concat([len, t, payload, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  const syn = await decodePNG(png);
  const synSeeds = { fill_seeds: [{ id: 'dot', at: [8, 8] }], stroke_seeds: [{ id: 'bar', at: [12, 19] }] };
  const r = reconstruct({ rgba: syn, seeds: synSeeds, tolerance: 0.16, limits: { geometry: 1.5, nodes: 80, rms: 0.05 } });
  const dot = r.extraction.objects.find(o => o.seedId === 'dot');
  const bar = r.extraction.objects.find(o => o.seedId === 'bar');
  assert.equal(dot.contours[0].role, 'outer');
  assert.ok(bar.edges.length >= 1);
  for (const d of [r.light, r.fine]) assert.ok(d.metrics.feasible);
});
