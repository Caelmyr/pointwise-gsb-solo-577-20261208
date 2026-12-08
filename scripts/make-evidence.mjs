#!/usr/bin/env node
// Builds the reproducible evidence / fixture artifacts for the ribbon workshop
// using ONLY the project's own modules (original Curve Loom codec + ribbon core).
//
//   node scripts/make-evidence.mjs
//
// Outputs under evidence/ and workorders/:
//   loop-main-applied.project.json        exact homepage flow output (Load loop
//                                         + Apply ".02 0 0 .01 0 0" + Save)
//   ribbon-adopted-lowroll-blocked.entity.json   piece A (auto-adopted, blocked)
//   ribbon-contrast-slotfit.entity.json          piece B (higher roll, fits)
//   ribbon-bundle.json                           save-ribbon-project bundle
//   bad-uncompensated-seam.entity.json           no compensation, forced closure
//   bad-frontback-seam-swap.entity.json         crossed seam corner roles
//   workorder-gap-003.json / -heights-reshaped.json / -tight-roll.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '../src/document/validate.mjs';
import { history, execute } from '../src/edit/index.mjs';
import { saveProject } from '../src/io/project.mjs';
import {
  buildRibbonPackage, buildBadUncompensated, buildBadFrontBackSwap, buildBundle,
} from '../src/ribbon/package.mjs';
import { verifyRibbonEntity } from '../src/ribbon/geometry.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ev = (p) => resolve(root, 'evidence', p);
const woPath = resolve(root, 'workorders/current-loop-slot.json');
mkdirSync(resolve(root, 'evidence'), { recursive: true });

const write = (path, text) => { writeFileSync(path, text, 'utf8'); console.log('wrote', path.replace(root + '/', ''), text.length, 'bytes'); };

// 1) The REAL ordinary project, produced through the original app pipeline:
//    fetch fixtures/loop.json -> validate -> history; Apply matrix command with
//    exactly ".02 0 0 .01 0 0"; Save project = saveProject(h).
const loopFixture = JSON.parse(readFileSync(resolve(root, 'fixtures/loop.json'), 'utf8'));
let h = history(validate(loopFixture));
h = execute(h, { op: 'matrix', instance: 'loop-main', matrix: [0.02, 0, 0, 0.01, 0, 0] });
const projectText = saveProject(h);
write(ev('loop-main-applied.project.json'), projectText);
// The homepage ribbon panel's one-click sample entry fetches this path; it is
// the same byte-exact project produced by the original Save-project codec.
write(resolve(root, 'fixtures/loop-main-applied.project.json'), projectText);

// Sanity: the saved project replays and carries the matrix edit.
const wo = JSON.parse(readFileSync(woPath, 'utf8'));

// 2) Canonical package -> A adopted + B contrast.
const pkg = buildRibbonPackage(projectText, wo);
const A = pkg.adopted;
const B = pkg.contrast;
write(ev('ribbon-adopted-lowroll-blocked.entity.json'), A.entityText);
write(ev('ribbon-contrast-slotfit.entity.json'), B.entityText);
const bundle = buildBundle(pkg);
write(ev('ribbon-bundle.json'), bundle.text);

// 3) Bad artifacts.
const badUn = buildBadUncompensated(projectText, wo);
write(ev('bad-uncompensated-seam.entity.json'), badUn.entityText);
const badSwap = buildBadFrontBackSwap(A);
write(ev('bad-frontback-seam-swap.entity.json'), badSwap.entityText);

// 4) Changed work orders.
const gap003 = structuredClone(wo); gap003.slot.gap = 0.003;
write(resolve(root, 'workorders/workorder-gap-003.json'), `${JSON.stringify(gap003, null, 2)}\n`);
const reshaped = structuredClone(wo);
reshaped.heights = wo.heights.map((v, i) => Number((v * 1.2 + 0.05 * Math.sin(i * 0.7)).toFixed(12)));
write(resolve(root, 'workorders/workorder-heights-reshaped.json'), `${JSON.stringify(reshaped, null, 2)}\n`);
const tight = structuredClone(wo); tight.max_roll = 0.05;
write(resolve(root, 'workorders/workorder-tight-roll.json'), `${JSON.stringify(tight, null, 2)}\n`);

// 5) Independent verification summary (same checker the receiver page uses).
const check = (text, w) => verifyRibbonEntity(JSON.parse(text), w);
const vA = check(A.entityText, wo);
const vB = check(B.entityText, wo);
const vBadUn = check(badUn.entityText, wo);
const vBadSwap = check(badSwap.entityText, wo);
const vBgap = check(B.entityText, gap003);
const vAreshapedWO = check(A.entityText, reshaped);

const summary = {
  canonical: {
    seamDeltaRad: pkg.chain.delta,
    seamDeltaDeg: (pkg.chain.delta * 180) / Math.PI,
    wireLength: pkg.wire.d.reduce((a, b) => a + b, 0),
    adopted: {
      role: A.entity.role, accepted: vA.accepted, installable: vA.installable,
      maxRollRate: vA.manufacturing.maxRate, maxSegment: vA.manufacturing.maxSegment,
      mfgCompliant: vA.manufacturing.compliant,
      cutEdges: vA.install.edgeCount, maxW: vA.install.maxW, maxH: vA.install.maxH,
      fits: vA.install.fits,
      mesh: vA.mesh, rejectReasons: vA.rejectReasons,
    },
    contrast: {
      role: B.entity.role, accepted: vB.accepted, installable: vB.installable,
      maxRollRate: vB.manufacturing.maxRate, maxSegment: vB.manufacturing.maxSegment,
      mfgCompliant: vB.manufacturing.compliant,
      cutEdges: vB.install.edgeCount, maxW: vB.install.maxW, maxH: vB.install.maxH,
      fits: vB.install.fits,
      mesh: vB.mesh, rejectReasons: vB.rejectReasons,
    },
  },
  badUncompensated: { accepted: vBadUn.accepted, maxRollRate: vBadUn.manufacturing?.maxRate, rejectReasons: vBadUn.rejectReasons },
  badFrontBackSwap: { accepted: vBadSwap.accepted, rejectReasons: vBadSwap.rejectReasons.slice(0, 6), meshErrors: vBadSwap.mesh?.errors?.slice(0, 6) },
  B_with_gap_003: { accepted: vBgap.accepted, installable: vBgap.installable, maxH: vBgap.install.maxH, halfGap: vBgap.install.halfGap, rejectReasons: vBgap.rejectReasons },
  A_with_reshaped_heights: { accepted: vAreshapedWO.accepted, rejectReasons: vAreshapedWO.rejectReasons.slice(0, 3) },
};
write(ev('verification-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log('\n=== verification summary ===');
console.log(JSON.stringify(summary, null, 2));

// Hard assertions for the canonical narrative.
const assert = (cond, msg) => { if (!cond) { console.error('ASSERT FAILED:', msg); process.exitCode = 1; } else console.log('assert ok:', msg); };
assert(vA.accepted && vA.manufacturing.compliant, 'A accepted + manufacturing compliant');
assert(!vA.install.fits && vA.install.maxH > wo.slot.gap / 2, 'A thickness-blocked by current slot');
assert(vB.accepted && vB.manufacturing.compliant && vB.install.fits, 'B compliant + slot installable');
assert(vB.manufacturing.maxRate > vA.manufacturing.maxRate, 'B has higher max roll than A');
assert(vA.manufacturing.maxRate <= wo.max_roll + 1e-9 && vB.manufacturing.maxRate <= wo.max_roll + 1e-9, 'both within 0.10/mm');
assert(Math.abs(pkg.chain.delta) > 0.5, 'real nonzero seam error (~ -51.7 deg)');
assert(vA.install.edgeCount === 4 && vB.install.edgeCount === 4, 'both cuts are four real edges');
assert(!vBadUn.accepted && vBadUn.manufacturing.maxRate > wo.max_roll, 'uncompensated strong-closure bad piece rejected by roll limit');
assert(!vBadSwap.accepted, 'front/back seam swap rejected');
assert(!vBgap.install.fits, 'B blocked when current slot gap shrunk to 0.003');
assert(!vAreshapedWO.accepted, 'old A no longer matches reshaped-height wire');
console.log('\nevidence generation done.');
