import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { validate } from '../src/document/validate.mjs';
import { history, execute, replay } from '../src/edit/index.mjs';
import { saveProject } from '../src/io/project.mjs';
import { evaluate } from '../src/curve/evaluate.mjs';
import {
  STATIONS, validateWorkOrder, sampleWire, buildMinimalChain, slotFrame,
  designLowRoll, designSlotAligned, framesFromBeta, buildVertices, buildFaces,
  validateMesh, recoverRingFrames, rollAnalysis, cutSlotSection, verifyRibbonEntity,
  serializeEntity,
} from '../src/ribbon/geometry.mjs';
import { buildRibbonPackage, buildBadUncompensated, buildBadFrontBackSwap } from '../src/ribbon/package.mjs';
import { renderEntityToContext, renderSectionToContext } from '../src/ribbon/render.mjs';
import { openProject } from '../src/io/project.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

// Exact homepage flow: fixtures/loop.json -> Load(validate+history) -> Apply
// matrix ".02 0 0 .01 0 0" -> Save project bytes.
function realProjectText() {
  const loop = readJson('fixtures/loop.json');
  let h = history(validate(loop));
  h = execute(h, { op: 'matrix', instance: 'loop-main', matrix: [0.02, 0, 0, 0.01, 0, 0] });
  return saveProject(h);
}
const PROJECT_TEXT = realProjectText();
const WO = validateWorkOrder(readJson('workorders/current-loop-slot.json'));
const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b} (tol ${e})`);

test('ribbon: work order contract requires 96 finite heights and sane slot', () => {
  assert.throws(() => validateWorkOrder({ instance: 'loop-main', heights: WO.heights.slice(0, 95), width: .16, thickness: .004, max_roll: .1, slot: WO.slot }), /96/);
  assert.throws(() => validateWorkOrder({ ...WO, max_roll: -1 }), /max_roll/);
  assert.throws(() => validateWorkOrder({ ...WO, slot: { ...WO.slot, station: 96 } }), /station/);
  assert.throws(() => validateWorkOrder({ ...WO, slot: { ...WO.slot, up: [0, 0, 0] } }), /non-zero/);
  assert.equal(WO.heights.length, 96);
});

test('ribbon: 96 stations come from the replayed real instance, t=j/24, no shift', () => {
  const d = replay(openProject(PROJECT_TEXT));
  const wire = sampleWire(d, WO);
  assert.equal(wire.P.length, 96);
  assert.deepEqual(wire.meta.lineage.map((l) => l.segmentId), ['loop-s1', 'loop-s2', 'loop-s3', 'loop-s4']);
  assert.deepEqual(wire.meta.matrix, [0.02, 0, 0, 0.01, 0, 0]);
  // Station 0 must equal segment loop-s1 at t=0 transformed by the matrix.
  const seg0 = d.paths.find((p) => p.id === 'loop').segments[0];
  const wp0 = seg0.p.map((q) => [0.02 * q[0], 0.01 * q[1]]);
  const xy0 = evaluate(wp0, 0);
  close(wire.P[0][0], xy0[0], 1e-12);
  close(wire.P[0][1], xy0[1], 1e-12);
  close(wire.P[0][2], WO.heights[0], 1e-15);
  // Station 24 = segment 2 (loop-s2) t=0 = loop-s1 endpoint [0,100] -> (0,1).
  close(wire.P[24][0], 0, 1e-12);
  close(wire.P[24][1], 1, 1e-12);
  close(wire.P[24][2], WO.heights[24], 1e-15);
  // Station 48 = loop-s3 start [-100,0] -> (-2,0); station 72 = loop-s4 start [0,-100] -> (0,-1).
  close(wire.P[48][0], -2, 1e-12);
  close(wire.P[48][1], 0, 1e-12);
  close(wire.P[72][0], 0, 1e-12);
  close(wire.P[72][1], -1, 1e-12);
  // Station 23 = loop-s1 t=23/24 (not a shifted station).
  const xy23 = evaluate(wp0, 23 / 24);
  close(wire.P[23][0], xy23[0], 1e-12);
  close(wire.P[23][1], xy23[1], 1e-12);
  // Cyclic tangents and positive lengths.
  assert.ok(wire.d.every((x) => x > 1e-6));
  assert.ok(wire.T.every((t) => Math.abs(Math.hypot(...t) - 1) < 1e-12));
});

test('ribbon: uncompensated minimal transport has a real nonzero seam error', () => {
  const wire = sampleWire(replay(openProject(PROJECT_TEXT)), WO);
  const chain = buildMinimalChain(wire);
  assert.ok(Math.abs(chain.delta) > 0.5, `delta=${chain.delta}`);
  close(chain.delta, -0.9020185510446928, 1e-10);
  const L = wire.d.reduce((a, b) => a + b, 0);
  close(L, 10.636294449711993, 1e-9);
  close(Math.abs(chain.delta) / L, 0.08480571455683208, 1e-9);
  // U0 is exactly the Z projection at T0 and is not a free phase.
  const zProj = [0, 0, 1].map((z, k) => z - wire.T[0][k] * wire.T[0][2]);
  const n = Math.hypot(...zProj);
  close(chain.U0[0], zProj[0] / n, 1e-12);
  close(chain.U0[1], zProj[1] / n, 1e-12);
  close(chain.U0[2], zProj[2] / n, 1e-12);
});

test('ribbon: package builds A (low roll, thickness blocked) and B (higher roll, fits)', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const A = pkg.adopted, B = pkg.contrast;
  assert.equal(pkg.chosenRole, A.entity.role);
  assert.equal(A.entity.vertices.length, 384);
  assert.equal(A.entity.faces.length, 768);
  // A: equal-rate minimax compensation, recovered roll matches design.
  const ra = A.report.manufacturing;
  close(ra.maxRate, 0.08480571455683437, 1e-9);
  // Equal-rate compensation: every recovered segment rate is the same constant
  // up to floating-point recovery noise (the argmax segment may drift by an ulp).
  const rateSpread = Math.max(...ra.rates) - Math.min(...ra.rates);
  assert.ok(rateSpread < 1e-10, `A rate spread ${rateSpread}`);
  assert.ok(ra.compliant);
  assert.equal(A.report.install.edgeCount, 4);
  assert.equal(A.report.install.fits, false);
  assert.ok(A.report.install.maxH > WO.slot.gap / 2);
  close(A.report.install.maxH, 0.0074245804706545, 1e-9);
  assert.ok(A.report.install.maxW < WO.slot.width / 2);
  // B: slot aligned, higher but compliant, installable.
  const rb = B.report.manufacturing;
  close(rb.maxRate, 0.09524692708495161, 1e-9);
  assert.ok(rb.compliant);
  assert.ok(rb.maxRate > ra.maxRate);
  assert.equal(B.report.install.edgeCount, 4);
  assert.equal(B.report.install.fits, true);
  close(B.report.install.maxH, WO.thickness / 2, 1e-9);
  close(B.report.install.maxW, WO.width / 2, 1e-9);
  // The two actual vertex sets differ.
  assert.notDeepEqual(A.entity.vertices, B.entity.vertices);
  // Both pass the full independent verifier on their serialized bytes.
  const vA = verifyRibbonEntity(JSON.parse(A.entityText), WO);
  const vB = verifyRibbonEntity(JSON.parse(B.entityText), WO);
  assert.ok(vA.accepted && !vA.installable);
  assert.ok(vB.accepted && vB.installable);
  // Deterministic serialization round-trips.
  assert.equal(serializeEntity(JSON.parse(A.entityText)), A.entityText);
});

test('ribbon: mesh contract — 384 finite vertices, 768 faces, manifold opposite edges, positive volume', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  for (const piece of [pkg.adopted, pkg.contrast]) {
    const m = validateMesh(piece.entity.vertices, piece.entity.faces);
    assert.equal(m.ok, true, m.errors.join(' | '));
    assert.equal(m.vertexCount, 384);
    assert.equal(m.faceCount, 768);
    assert.equal(m.edgeCount, 1152);
    assert.equal(m.zeroAreaFaces, 0);
    assert.ok(m.signedVolume > 0);
    const rec = recoverRingFrames(piece.entity.vertices);
    let err = 0;
    for (let i = 0; i < 96; i += 1) {
      err = Math.max(err, Math.abs(rec.widths[i] - WO.width), Math.abs(rec.thicks[i] - WO.thickness));
    }
    assert.ok(err < 1e-12, `recovery dim error ${err}`);
    const wire = sampleWire(replay(openProject(PROJECT_TEXT)), WO);
    const roll = rollAnalysis(wire, rec.U);
    assert.ok(roll.maxRate <= WO.max_roll + 1e-9);
  }
});

test('ribbon: cutter follows the mandated non-positive->positive rule and yields 4 edges', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const wire = sampleWire(replay(openProject(PROJECT_TEXT)), WO);
  const slot = slotFrame(wire, WO);
  for (const piece of [pkg.adopted, pkg.contrast]) {
    const cut = cutSlotSection(piece.entity.vertices, piece.entity.faces, slot);
    assert.equal(cut.edgeCount, 4);
    assert.equal(cut.pointCount, 4);
    assert.ok(cut.edges.every(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-6));
  }
});

test('ribbon: bad uncompensated strong-closure piece is rejected on the seam roll', () => {
  const bad = buildBadUncompensated(PROJECT_TEXT, WO);
  const v = verifyRibbonEntity(JSON.parse(bad.entityText), WO);
  assert.equal(v.accepted, false);
  assert.equal(v.manufacturing.maxSegment, 95);
  assert.ok(v.manufacturing.maxRate > 8);
  assert.ok(v.rejectReasons.some((r) => r.includes('制造不合规')));
});

test('ribbon: front/back seam cross-connection is rejected by correspondence + orientation checks', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const swap = buildBadFrontBackSwap(pkg.adopted);
  const v = verifyRibbonEntity(JSON.parse(swap.entityText), WO);
  assert.equal(v.accepted, false);
  assert.ok(v.rejectReasons.some((r) => r.includes('材料角点对应关系破坏') || r.includes('流形边') || r.includes('有向体积')));
});

test('ribbon: current work order changes re-verify — gap shrink blocks B, height reshape invalidates A', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const gap = structuredClone(WO); gap.slot.gap = 0.003;
  const vGap = verifyRibbonEntity(JSON.parse(pkg.contrast.entityText), gap);
  assert.ok(vGap.accepted);                 // piece itself still mfg-legal
  assert.equal(vGap.installable, false);    // but the thinner slot blocks it
  assert.ok(vGap.install.maxH > gap.slot.gap / 2);

  const reshaped = structuredClone(WO);
  reshaped.heights = WO.heights.map((v, i) => v * 1.2 + 0.05 * Math.sin(i * 0.7));
  const vH = verifyRibbonEntity(JSON.parse(pkg.adopted.entityText), reshaped);
  assert.equal(vH.accepted, false);
  assert.ok(vH.rejectReasons.some((r) => r.includes('真实导线不符')));
});

test('ribbon: entity document carries the original project, identity, work order and real geometry', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const e = JSON.parse(pkg.adopted.entityText);
  assert.equal(e.format, 'curve-loom-ribbon/1');
  assert.equal(e.source.project.format, 'curve-loom/1');
  assert.equal(e.source.instanceId, 'loop-main');
  assert.deepEqual(e.source.matrix, [0.02, 0, 0, 0.01, 0, 0]);
  assert.equal(e.source.lineage.length, 4);
  assert.equal(e.workOrder.heights.length, 96);
  assert.equal(e.vertices.length, 384);
  assert.equal(e.faces.length, 768);
  assert.ok(e.seamAudit.deltaRad !== 0);
});

test('ribbon: canvas renderers run against a mock 2D context and emit draw calls', () => {
  const pkg = buildRibbonPackage(PROJECT_TEXT, WO);
  const calls = [];
  const mockCtx = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'measureText') return (s) => ({ width: String(s).length * 7 });
      if (prop === 'canvas') return { width: 1000, height: 680 };
      return (...args) => { calls.push([prop, args.length]); };
    },
    set() { return true; },
  });
  assert.doesNotThrow(() => renderEntityToContext(mockCtx, 1000, 680, pkg.adopted.entity));
  assert.ok(calls.filter(([m]) => m === 'fill').length > 768);
  const calls2 = [];
  const mockCtx2 = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'measureText') return (s) => ({ width: String(s).length * 7 });
      return (...args) => { calls2.push(prop); };
    },
    set() { return true; },
  });
  assert.doesNotThrow(() => renderSectionToContext(mockCtx2, 1000, 560, pkg.adopted.report.install));
  assert.ok(calls2.includes('fillText'));
});
