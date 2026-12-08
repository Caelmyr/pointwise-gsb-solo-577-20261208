// Curve Loom · closed space ribbon & oriented slot — pure geometry core.
// No DOM / framework / network: shared by the workshop page, the independent
// receiver page and the Node test suite. Every verdict here is recomputed from
// real points / triangles; upstream phase or cached "passed" labels are never
// trusted.

import { evaluate } from '../curve/evaluate.mjs';
import { matrix as assertMatrix } from '../world/matrix.mjs';
import { openProject } from '../io/project.mjs';
import { replay } from '../edit/index.mjs';

export const STATIONS = 96;
export const PER_SEGMENT = 24;
export const ROLL_TOL = 1e-9;          // mandated comparison tolerance
export const COORD_TOL = 1e-9;         // source identity / frame recovery
export const PLANE_EPS = 1e-10;        // plane distance at or below this is 0
export const AREA_MIN = 1e-12;         // zero-area face guard (mm^2)

// ---------------------------------------------------------------- vectors
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => len(sub(a, b));
export function unit(a, label = 'vector') {
  const n = len(a);
  if (!Number.isFinite(n) || n < 1e-15) throw Error(`Degenerate ${label}: zero-length direction.`);
  return scale(a, 1 / n);
}
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Signed angle in (-pi, pi] from a to b around axis `axis` (right hand).
export function signedAngleAround(axis, a, b) {
  return Math.atan2(dot(axis, cross(a, b)), clamp(dot(a, b), -1, 1));
}
export function wrapPi(a) {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x <= -Math.PI) x += 2 * Math.PI; // keep +pi branch stable
  return x;
}
// Rodrigues rotation of v around unit axis by angle radians.
export function rotAbout(v, axis, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}
// Shortest-arc rotation mapping unit a onto unit b.
export function shortestRotation(a, b) {
  const c = clamp(dot(a, b), -1, 1);
  const ang = Math.acos(c);
  const ax = cross(a, b);
  const n = len(ax);
  if (n < 1e-14) {
    if (c > 0) return { axis: [0, 0, 1], angle: 0 };
    const ref = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    return { axis: unit(cross(a, ref), 'near-opposite tangent axis'), angle: Math.PI };
  }
  return { axis: scale(ax, 1 / n), angle: ang };
}
export function pointKey(p, digits = 10) {
  return p.map((x) => x.toFixed(digits)).join(',');
}

// ---------------------------------------------------------------- work order
export function validateWorkOrder(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Work order must be a JSON object.');
  const instance = typeof raw.instance === 'string' && raw.instance.trim() ? raw.instance.trim() : null;
  if (!instance) throw Error('Work order needs "instance" (the real Curve Loom instance id).');
  const H = raw.heights;
  if (!Array.isArray(H) || H.length !== STATIONS) {
    throw Error(`Work order "heights" must contain exactly ${STATIONS} numbers (got ${Array.isArray(H) ? H.length : typeof H}).`);
  }
  if (H.some((h) => typeof h !== 'number' || !Number.isFinite(h))) throw Error('Work order heights must all be finite numbers.');
  const num = (v, name, { positive = false, nonNegative = false } = {}) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw Error(`Work order ${name} must be a finite number.`);
    if (positive && v <= 0) throw Error(`Work order ${name} must be > 0.`);
    if (nonNegative && v < 0) throw Error(`Work order ${name} must be >= 0.`);
    return v;
  };
  const width = num(raw.width, 'width', { positive: true });
  const thickness = num(raw.thickness, 'thickness', { positive: true });
  const maxRoll = num(raw.max_roll, 'max_roll', { nonNegative: true });
  const s = raw.slot;
  if (!s || typeof s !== 'object') throw Error('Work order needs a "slot" object.');
  const station = Number.isInteger(s.station) ? s.station : Number(s.station);
  if (!Number.isInteger(station) || station < 0 || station >= STATIONS) throw Error(`slot.station must be an integer in 0..${STATIONS - 1}.`);
  if (!Array.isArray(s.up) || s.up.length !== 3 || s.up.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
    throw Error('slot.up must be a 3-component finite vector.');
  }
  const upN = len(s.up);
  if (upN < 1e-12) throw Error('slot.up must be non-zero.');
  const slotWidth = num(s.width, 'slot.width', { positive: true });
  const gap = num(s.gap, 'slot.gap', { positive: true });
  return {
    instance,
    heights: H.slice(),
    width,
    thickness,
    max_roll: maxRoll,
    slot: { station, up: s.up.slice(), width: slotWidth, gap },
  };
}

// ------------------------------------------------- real wire from real project
// Replays the ORIGINAL Curve Loom document (validated base + edit history) and
// samples every original cubic segment at t = j/24, j = 0..23, in document
// segment order. Station i = segment floor(i/24), local j = i % 24.
// Nothing is cyclically shifted and no private coordinates are used.
export function sampleWire(doc, wo) {
  const inst = doc?.instances?.find((i) => i.id === wo.instance);
  if (!inst) throw Error(`Replayed project has no visible/known instance "${wo.instance}".`);
  const path = doc.paths.find((p) => p.id === inst.path);
  if (!path) throw Error(`Instance "${inst.id}" references missing path "${inst.path}".`);
  if (path.closed !== true) throw Error('Ribbon source must be a closed Curve Loom path.');
  assertMatrix(inst.matrix);
  const segs = path.segments;
  if (segs.length * PER_SEGMENT !== STATIONS) {
    throw Error(`This work order expects 4 original segments x ${PER_SEGMENT} samples = ${STATIONS} stations; project path "${path.id}" has ${segs.length} segments.`);
  }
  const m = inst.matrix;
  const P = [];
  const lineage = [];
  for (let si = 0; si < segs.length; si += 1) {
    const seg = segs[si];
    lineage.push({ segmentId: seg.id, root: seg.lineage?.root ?? seg.id, range: Array.isArray(seg.lineage?.range) ? seg.lineage.range.slice() : [0, 1] });
    // Same affine convention as src/world/transform.mjs: x' = a x + c y + e
    //                                                 y' = b x + d y + f
    const wp = seg.p.map((q) => [m[0] * q[0] + m[2] * q[1] + m[4], m[1] * q[0] + m[3] * q[1] + m[5]]);
    for (let j = 0; j < PER_SEGMENT; j += 1) {
      const t = j / PER_SEGMENT;
      const xy = evaluate(wp, t);
      const z = wo.heights[P.length];
      if (!Number.isFinite(xy[0]) || !Number.isFinite(xy[1]) || !Number.isFinite(z)) {
        throw Error(`Non-finite wire point at station ${P.length}.`);
      }
      P.push([xy[0], xy[1], z]);
    }
  }
  if (P.length !== STATIONS) throw Error(`Sampling produced ${P.length} stations, expected ${STATIONS}.`);

  const d = new Array(STATIONS);
  const T = new Array(STATIONS);
  let minD = Infinity;
  for (let i = 0; i < STATIONS; i += 1) {
    const chord = sub(P[(i + 1) % STATIONS], P[i]);
    d[i] = len(chord);
    minD = Math.min(minD, d[i]);
  }
  if (!(minD > 1e-9)) throw Error(`Degenerate wire: a sampled neighbour length is ${minD}; refusing to build (previous piece kept).`);
  for (let i = 0; i < STATIONS; i += 1) {
    T[i] = unit(sub(P[(i + 1) % STATIONS], P[(i - 1 + STATIONS) % STATIONS]), `tangent T_${i}`);
  }
  let minAdjDot = 1;
  for (let i = 0; i < STATIONS; i += 1) minAdjDot = Math.min(minAdjDot, dot(T[i], T[(i + 1) % STATIONS]));
  if (minAdjDot < -0.9998477) { // within ~1 degree of a 180-degree reversal
    throw Error('Wire contains a near-180-degree tangent reversal; this workshop rejects that degenerate case.');
  }
  const zProj0 = sub([0, 0, 1], scale(T[0], dot([0, 0, 1], T[0])));
  if (len(zProj0) < 1e-12) throw Error('World Z cannot be projected into the T_0 normal plane; station-0 assembly direction is undefined.');

  return {
    P, d, T,
    meta: {
      instanceId: inst.id, pathId: path.id, matrix: m.slice(),
      segments: segs.length, perSegment: PER_SEGMENT, tRule: 'j/24', j: [0, 23],
      cyclic: true, stationShift: false, lineage,
      minSegmentLength: minD, minAdjacentTangentDot: minAdjDot,
    },
  };
}

// --------------------------------------------- minimal-transfer seam audit
// Station-0 width axis is FIXED: world Z projected onto T_0's normal plane.
// Propagate it around all 96 segments with the shortest T_i -> T_{i+1}
// rotation (including 95 -> 0) and measure the real residual seam error.
export function buildMinimalChain(wire) {
  const { T } = wire;
  const Z = [0, 0, 1];
  const U0 = unit(sub(Z, scale(T[0], dot(Z, T[0]))), 'station-0 width axis');
  const V = [U0]; // minimal-transport reference width frames, V[0] === U0
  const stepAngles = [];
  let E = U0;
  for (let i = 0; i < STATIONS; i += 1) {
    const r = shortestRotation(T[i], T[(i + 1) % STATIONS]);
    stepAngles.push(r.angle);
    const transferred = unit(rotAbout(V[i], r.axis, r.angle), `minimal transfer at ${i}`);
    if (i < STATIONS - 1) V.push(transferred);
    else E = transferred; // arrives back in the T_0 normal plane
  }
  // Signed shortest angle around T_0 from the fixed U_0 to the transported
  // closure E: the genuine uncompensated material seam error.
  const delta = wrapPi(signedAngleAround(T[0], U0, E));
  const maxStep = Math.max(...stepAngles);
  return { U0, V, E, delta, stepAngles, maxMinimalStepAngle: maxStep };
}

// ---------------------------------------------------------------- slot frame
// Same physical station for every piece: centre P_station, normal T_station;
// width axis = work-order up projected into that plane and normalized;
// thickness axis = T x width.
export function slotFrame(wire, wo) {
  const st = wo.slot.station;
  const Ts = wire.T[st];
  const up = unit(wo.slot.up, 'slot up');
  const W = unit(sub(up, scale(Ts, dot(up, Ts))), 'slot width direction');
  const H = unit(cross(Ts, W), 'slot thickness direction');
  if (Math.abs(dot(Ts, W)) > 1e-12 || Math.abs(dot(Ts, H)) > 1e-12 || Math.abs(dot(W, H)) > 1e-12) {
    throw Error('Slot frame axes are not orthonormal.');
  }
  return {
    station: st,
    center: wire.P[st].slice(),
    T: Ts.slice(), W: W.slice(), H: H.slice(),
    width: wo.slot.width, gap: wo.slot.gap,
    halfWidth: wo.slot.width / 2, halfGap: wo.slot.gap / 2,
  };
}

// ------------------------------------------------------- design construction
// A design is a per-segment EXTRA roll schedule beta_i (radians), measured by
// the same definition as the audit: angle around T_{i+1} between the
// minimally transferred U_i and the actual U_{i+1}. Frames are built as
// U_i = Rot(T_i, tau_i) V_i with tau_0 = 0 and tau_i = sum(beta_0..beta_{i-1});
// beta_95 is the closing segment and is enforced through the closure sum
// sum(beta_i) = -delta so the material returns to the fixed U_0 exactly.
export function framesFromBeta(wire, chain, beta) {
  if (!Array.isArray(beta) || beta.length !== STATIONS) throw Error('beta schedule must have 96 entries.');
  const tau = new Array(STATIONS).fill(0);
  for (let i = 1; i < STATIONS; i += 1) tau[i] = tau[i - 1] + beta[i - 1];
  const U = chain.V.map((v, i) => unit(rotAbout(v, wire.T[i], tau[i]), `material U_${i}`));
  const B = U.map((u, i) => unit(cross(wire.T[i], u), `material B_${i}`));
  return { tau, U, B };
}

// Design A — auto-adopted low roll. Distribute the exact closure compensation
// -delta in proportion to segment length, so every segment carries the same
// additional roll rate |delta| / L. This is the minimax-optimal closure
// allocation (any schedule summing to -delta has peak rate >= |delta|/L).
export function designLowRoll(wire, chain) {
  const L = wire.d.reduce((a, b) => a + b, 0);
  const beta = wire.d.map((di) => (-chain.delta * di) / L);
  return {
    kind: 'closure-minimax-equal-rate',
    name: '低附加 roll 闭合件（等率补偿，自动采用）',
    beta,
    predictedMaxRate: Math.abs(chain.delta) / L,
    rationale: `未补偿接缝误差 ${(chain.delta * 180 / Math.PI).toFixed(6)}° 需补偿；按段长比例分配后 96 段附加 roll 率恒为 |δ|/L = ${(Math.abs(chain.delta) / L).toFixed(6)} /mm，是满足闭合约束的最小峰值 roll 率（minimax 下界），优先满足“低最大附加 roll”。`,
  };
}

// Design B — real contrast inside the same hard limit: force the material
// width axis at the slot station onto the slot width direction (cumulative
// twist gamma through segments 0..st-1), and distribute the remaining closure
// twist (-delta - gamma) over segments st..95, each block proportional to
// length (constant rate within the block). Higher peak roll than A, but the
// station-37 section is aligned with the slot.
export function designSlotAligned(wire, chain, slot) {
  const st = slot.station;
  const gamma = wrapPi(signedAngleAround(wire.T[st], chain.V[st], slot.W));
  let D1 = 0, D2 = 0;
  for (let i = 0; i < st; i += 1) D1 += wire.d[i];
  for (let i = st; i < STATIONS; i += 1) D2 += wire.d[i];
  if (!(D1 > 1e-12) || !(D2 > 1e-12)) throw Error('Slot-aligned design has a zero-length allocation block.');
  const beta = new Array(STATIONS).fill(0);
  for (let i = 0; i < st; i += 1) beta[i] = (gamma * wire.d[i]) / D1;
  for (let i = st; i < STATIONS; i += 1) beta[i] = ((-chain.delta - gamma) * wire.d[i]) / D2;
  const rate1 = Math.abs(gamma) / D1;
  const rate2 = Math.abs(chain.delta + gamma) / D2;
  return {
    kind: 'slot-aligned-block',
    name: '槽口贴合对照件（站37 对齐，roll 较高）',
    beta, gamma, D1, D2,
    predictedMaxRate: Math.max(rate1, rate2),
    rationale: `站${st} 最小传递框架到槽宽向的有符号角 γ=${(gamma * 180 / Math.PI).toFixed(6)}°；前 ${st} 段按长分配对齐（块率 ${rate1.toFixed(6)}/mm），其余 ${STATIONS - st} 段承担剩余闭合量 -δ-γ=${((-chain.delta - gamma) * 180 / Math.PI).toFixed(6)}°（块率 ${rate2.toFixed(6)}/mm），峰值 ${Math.max(rate1, rate2).toFixed(6)}/mm，仍在硬限内。`,
  };
}

// Deliberately bad piece: NO compensation at all (beta = 0) yet the mesh is
// ring-closed modulo 96. The seam segment 95->0 carries the full residual
// delta as one extra roll -> far over the manufacturing limit. This is the
// "未补偿一圈却强闭环" evidence artifact.
export function designUncompensated() {
  return {
    kind: 'uncompensated-strong-closure',
    name: '坏实件 · 未补偿一圈强闭环',
    beta: new Array(STATIONS).fill(0),
    predictedMaxRate: null,
    rationale: '最小传递一圈后接缝误差未分配补偿，仅靠拓扑环接；95->0 段承担整笔接缝角，roll 率必然超限。',
  };
}

// ------------------------------------------------------------- real solid mesh
// Four corners per station in the EXACT mandated order:
//  k0 = P - w/2 U - t/2 B
//  k1 = P + w/2 U - t/2 B
//  k2 = P + w/2 U + t/2 B
//  k3 = P - w/2 U + t/2 B
export function buildVertices(wire, frames, wo) {
  const { width: w, thickness: t } = wo;
  const V = [];
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < STATIONS; i += 1) {
    for (const [su, sb] of signs) {
      V.push(add(add(wire.P[i], scale(frames.U[i], (su * w) / 2)), scale(frames.B[i], (sb * t) / 2)));
    }
  }
  return V;
}
// 768 triangles, seam ringed through (i+1)%96 exactly as specified.
export function buildFaces() {
  const F = [];
  for (let i = 0; i < STATIONS; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      const a = 4 * i + k;
      const b = 4 * i + ((k + 1) % 4);
      const c = 4 * ((i + 1) % STATIONS) + k;
      const d = 4 * ((i + 1) % STATIONS) + ((k + 1) % 4);
      F.push([a, b, c], [b, d, c]);
    }
  }
  return F;
}

// ------------------------------------------------------------ mesh validation
export function validateMesh(vertices, faces) {
  const errors = [];
  if (!Array.isArray(vertices) || vertices.length !== STATIONS * 4) {
    errors.push(`实体顶点数必须恰为 ${STATIONS * 4}（实际 ${Array.isArray(vertices) ? vertices.length : typeof vertices}）。`);
  }
  if (Array.isArray(vertices)) {
    vertices.forEach((v, i) => {
      if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        errors.push(`顶点 #${i} 必须恰为 3 个有限数。`);
      }
    });
  }
  if (!Array.isArray(faces) || faces.length !== STATIONS * 8) {
    errors.push(`实体面数必须恰为 ${STATIONS * 8}（实际 ${Array.isArray(faces) ? faces.length : typeof faces}）。`);
  }
  const indexOk = Array.isArray(vertices) && vertices.length === STATIONS * 4;
  if (Array.isArray(faces)) {
    faces.forEach((f, fi) => {
      if (!Array.isArray(f) || f.length !== 3 || f.some((x) => !Number.isInteger(x) || (indexOk && (x < 0 || x >= vertices.length)))) {
        errors.push(`面 #${fi} 索引无效：${JSON.stringify(f)}`);
      }
    });
  }
  // Every undirected edge must occur exactly twice, in opposite directions.
  const edgeDirs = new Map();
  let zeroArea = 0;
  let minArea = Infinity;
  if (Array.isArray(faces) && indexOk) {
    for (const f of faces) {
      if (!Array.isArray(f) || f.length !== 3) continue;
      for (let e = 0; e < 3; e += 1) {
        const u = f[e], v = f[(e + 1) % 3];
        if (!Number.isInteger(u) || !Number.isInteger(v)) continue;
        const key = u < v ? `${u}|${v}` : `${v}|${u}`;
        if (!edgeDirs.has(key)) edgeDirs.set(key, []);
        edgeDirs.get(key).push(u < v ? 1 : -1);
      }
      if (f.every((x) => Number.isInteger(x) && x >= 0 && x < vertices.length)) {
        const area2 = len(cross(sub(vertices[f[1]], vertices[f[0]]), sub(vertices[f[2]], vertices[f[0]])));
        const area = area2 / 2;
        minArea = Math.min(minArea, area);
        if (!(area > AREA_MIN)) zeroArea += 1;
      }
    }
    let badEdges = 0;
    for (const [, dirs] of edgeDirs) {
      if (dirs.length !== 2 || dirs[0] === dirs[1]) badEdges += 1;
    }
    if (badEdges > 0) errors.push(`流形边校验失败：${badEdges} 条无向边不是“两次反向”（共 ${edgeDirs.size} 条边）。`);
    // Material-role correspondence: corner k of ring i must ring-connect to
    // the SAME corner role k of ring i+1 for every segment including 95->0.
    // A crossed joint (e.g. k -> (k+2)%4 half-twist / front-back swap) keeps
    // the surface manifold but breaks this contract and must be rejected.
    const edgeKeys = new Set(edgeDirs.keys());
    let missingCorr = 0;
    const firstMissing = [];
    for (let i = 0; i < STATIONS; i += 1) {
      for (let k = 0; k < 4; k += 1) {
        const u = 4 * i + k;
        const v = 4 * ((i + 1) % STATIONS) + k;
        const key = u < v ? `${u}|${v}` : `${v}|${u}`;
        if (!edgeKeys.has(key)) {
          missingCorr += 1;
          if (firstMissing.length < 6) firstMissing.push(`ring${i}·k${k}→ring${(i + 1) % STATIONS}·k${k}`);
        }
      }
    }
    if (missingCorr > 0) {
      errors.push(`材料角点对应关系破坏：${missingCorr} 条同角色纵向环接边缺失（如 ${firstMissing.join('；')}）；两个接头未接回同一材料方向，属正反面错接/半扭坏件。`);
    }
    if (zeroArea > 0) errors.push(`存在 ${zeroArea} 个零面积面。`);
    if (!Number.isFinite(minArea)) minArea = 0;
  }
  // Directed volume (outward winding per the mandated triangle order).
  let volume = 0;
  if (Array.isArray(faces) && indexOk) {
    for (const f of faces) {
      if (Array.isArray(f) && f.length === 3 && f.every((x) => Number.isInteger(x) && x >= 0 && x < vertices.length)) {
        volume += dot(vertices[f[0]], cross(vertices[f[1]], vertices[f[2]]));
      }
    }
    volume /= 6;
    if (!(volume > 0)) errors.push(`有向体积必须为正（实际 ${volume}），面朝向/正反面接错。`);
  }
  return {
    ok: errors.length === 0, errors,
    vertexCount: Array.isArray(vertices) ? vertices.length : 0,
    faceCount: Array.isArray(faces) ? faces.length : 0,
    edgeCount: edgeDirs.size,
    zeroAreaFaces: zeroArea,
    minFaceArea: Number.isFinite(minArea) ? minArea : 0,
    signedVolume: volume,
  };
}

// Recover the real material frame and dimensions from the actual corners.
// Corner order guarantees: U = normalize(v1-v0) (width edge k0->k1),
// B = normalize(v2-v1) (thickness edge k1->k2), centre = ring mean.
export function recoverRingFrames(vertices) {
  const U = new Array(STATIONS), B = new Array(STATIONS), centers = new Array(STATIONS);
  const widths = new Array(STATIONS), thicks = new Array(STATIONS);
  for (let i = 0; i < STATIONS; i += 1) {
    const v0 = vertices[4 * i], v1 = vertices[4 * i + 1], v2 = vertices[4 * i + 2], v3 = vertices[4 * i + 3];
    const wEdge = sub(v1, v0);
    const tEdge = sub(v2, v1);
    widths[i] = len(wEdge);
    thicks[i] = len(tEdge);
    U[i] = unit(wEdge, `recovered U_${i}`);
    B[i] = unit(tEdge, `recovered B_${i}`);
    centers[i] = scale(add(add(add(v0, v1), v2), v3), 0.25);
  }
  return { U, B, centers, widths, thicks };
}

// ------------------------------------------------------- roll from real frame
// Authoritative per-segment additional roll, using the SAME definition as the
// work-order audit but fed with frames recovered from actual corner points.
export function rollAnalysis(wire, U) {
  const angles = new Array(STATIONS);
  const rates = new Array(STATIONS);
  for (let i = 0; i < STATIONS; i += 1) {
    const r = shortestRotation(wire.T[i], wire.T[(i + 1) % STATIONS]);
    const transferred = rotAbout(U[i], r.axis, r.angle);
    const theta = wrapPi(signedAngleAround(wire.T[(i + 1) % STATIONS], transferred, U[(i + 1) % STATIONS]));
    angles[i] = theta;
    rates[i] = Math.abs(theta) / wire.d[i];
  }
  let maxRate = 0, maxSegment = 0;
  rates.forEach((r, i) => { if (r > maxRate) { maxRate = r; maxSegment = i; } });
  let maxAngle = 0, maxAngleSegment = 0;
  angles.forEach((a, i) => { if (Math.abs(a) > maxAngle) { maxAngle = Math.abs(a); maxAngleSegment = i; } });
  return { angles, rates, maxRate, maxSegment, maxAngle, maxAngleSegment, includesSeam: true };
}

// --------------------------------------------- real triangle / slot-plane cut
// Intersect the ACTUAL entity triangles with the slot normal plane.
// Distances |sd| <= 1e-10 snap to 0; edges from the non-positive side to a
// strictly-positive endpoint are intersected; zero-length segments and
// duplicate undirected lines are removed. Optionally restricted to the
// station-radius neighbourhood max(slot.width, 0.2).
export function cutSlotSection(vertices, faces, slot, opts = {}) {
  const radius = opts.radius ?? Math.max(slot.width, 0.2);
  const eps = PLANE_EPS;
  const n = slot.T;
  const planePoint = slot.center;
  const sdOf = (p) => dot(sub(p, planePoint), n);
  const snap = (x) => (Math.abs(x) <= eps ? 0 : x);
  const raw = [];
  let candidateTriangles = 0;
  for (const f of faces) {
    if (!Array.isArray(f) || f.length !== 3) continue;
    const vs = f.map((idx) => vertices[idx]);
    if (vs.some((v) => !Array.isArray(v) || v.length !== 3)) continue;
    if (!vs.some((v) => dist(v, planePoint) <= radius + 1e-9)) continue;
    candidateTriangles += 1;
    const s = vs.map((v) => snap(sdOf(v)));
    const pts = [];
    for (let e = 0; e < 3; e += 1) {
      const ia = e;
      const ib = (e + 1) % 3;
      const sa = s[ia], sb = s[ib];
      const aNonPos = sa <= 0;
      const bNonPos = sb <= 0;
      const aPos = sa > 0;
      const bPos = sb > 0;
      if ((aNonPos && bPos) || (bNonPos && aPos)) {
        let p;
        if (sa === 0 && sb > 0) p = vs[ia].slice();
        else if (sb === 0 && sa > 0) p = vs[ib].slice();
        else {
          const t = sa / (sa - sb);
          p = add(vs[ia], scale(sub(vs[ib], vs[ia]), t));
        }
        if (!pts.some((q) => dist(q, p) < 1e-11)) pts.push(p);
      }
    }
    if (pts.length === 2 && dist(pts[0], pts[1]) > 1e-12) raw.push([pts[0], pts[1]]);
  }
  // Deduplicate undirected segments by endpoint keys.
  const edges = [];
  const seen = new Set();
  for (const [a, b] of raw) {
    const ka = pointKey(a);
    const kb = pointKey(b);
    const key = ka < kb ? `${ka}~${kb}` : `${kb}~${ka}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push([a, b]);
  }
  const points = [];
  for (const [a, b] of edges) {
    for (const p of [a, b]) {
      if (!points.some((q) => dist(q, p) < 1e-9)) points.push(p);
    }
  }
  const checks = points.map((p) => {
    const rel = sub(p, planePoint);
    const w = dot(rel, slot.W);
    const h = dot(rel, slot.H);
    const wOk = Math.abs(w) <= slot.halfWidth + ROLL_TOL;
    const hOk = Math.abs(h) <= slot.halfGap + ROLL_TOL;
    return { point: p.map((x) => Number(x.toFixed(12))), w, h, wLimit: slot.halfWidth, hLimit: slot.halfGap, wOk, hOk, ok: wOk && hOk };
  });
  const maxW = checks.reduce((m, c) => Math.max(m, Math.abs(c.w)), 0);
  const maxH = checks.reduce((m, c) => Math.max(m, Math.abs(c.h)), 0);
  const fits = checks.length > 0 && checks.every((c) => c.ok);
  return {
    edges, points, checks, maxW, maxH, fits,
    edgeCount: edges.length, pointCount: points.length,
    candidateTriangles, radius,
    widthMargin: slot.halfWidth - maxW,
    thicknessMargin: slot.halfGap - maxH,
  };
}

// ------------------------------------------------------- full independent check
// Verify an entity file against the RECEIVER'S CURRENT work order. The embedded
// work order is never used to override the current input; the embedded original
// Curve Loom project is replayed and the real 96-station wire is rebuilt.
export function verifyRibbonEntity(entity, woInput) {
  const rejectReasons = [];
  const wo = validateWorkOrder(woInput);
  if (!entity || typeof entity !== 'object') {
    return { ok: false, accepted: false, manufacturing: { compliant: false }, install: { fits: false }, rejectReasons: ['实体文件不是 JSON 对象。'], wo };
  }
  if (entity.format !== 'curve-loom-ribbon/1') rejectReasons.push(`实体格式标识应为 curve-loom-ribbon/1（实际 ${entity.format ?? '缺失'}）。`);

  // --- replay the embedded ORDINARY Curve Loom project ---------------------
  let doc = null;
  let wire = null;
  let identity = null;
  try {
    const projectObj = entity.source?.project;
    if (!projectObj || typeof projectObj !== 'object') throw Error('实体缺少内嵌原普通工程 source.project。');
    const h = openProject(JSON.stringify(projectObj));
    doc = replay(h);
    const src = entity.source ?? {};
    identity = {
      instanceId: src.instanceId ?? projectObj?.instances?.[0]?.id ?? null,
      pathId: src.pathId ?? null,
      matrix: Array.isArray(src.matrix) ? src.matrix : null,
      sampling: src.sampling ?? null,
      lineage: Array.isArray(src.lineage) ? src.lineage : [],
    };
    if (identity.instanceId !== wo.instance) {
      rejectReasons.push(`参数身份不符：实体实例 "${identity.instanceId}" 与当前工单 instance "${wo.instance}" 不一致。`);
    }
    const inst = doc.instances.find((i) => i.id === wo.instance);
    if (!inst) throw Error(`重放工程中找不到实例 ${wo.instance}`);
    if (identity.matrix && identity.matrix.length === 6) {
      for (let k = 0; k < 6; k += 1) {
        if (Math.abs(identity.matrix[k] - inst.matrix[k]) > COORD_TOL) {
          rejectReasons.push(`参数身份不符：记录矩阵与重放实例矩阵在分量 ${k} 上不一致（${identity.matrix[k]} vs ${inst.matrix[k]}）。`);
        }
      }
    }
    const path = doc.paths.find((p) => p.id === inst.path);
    if (identity.lineage.length && path) {
      path.segments.forEach((seg, i) => {
        const rec = identity.lineage[i];
        if (!rec || rec.segmentId !== seg.id || rec.root !== seg.lineage?.root) {
          rejectReasons.push(`lineage 参数身份在原段 ${i} 上不一致：记录 ${JSON.stringify(rec)} vs 重放 ${seg.id}/${seg.lineage?.root}。`);
        }
      });
    }
    wire = sampleWire(doc, wo);
  } catch (e) {
    rejectReasons.push(`从源工程重放/导线重建失败：${e.message}`);
  }

  // --- actual mesh ----------------------------------------------------------
  const mesh = validateMesh(entity.vertices, entity.faces);
  rejectReasons.push(...mesh.errors);

  let recovery = null;
  let roll = null;
  let slot = null;
  let cut = null;
  let manufacturing = { compliant: false, maxRate: null, maxSegment: null, rates: null };
  let install = { fits: false, maxW: null, maxH: null, checks: [], edgeCount: 0 };

  if (mesh.ok && wire) {
    recovery = recoverRingFrames(entity.vertices);
    // Ring centres must be the current real wire points (catches stale pieces
    // after a height / source change).
    let centerErr = 0;
    for (let i = 0; i < STATIONS; i += 1) centerErr = Math.max(centerErr, dist(recovery.centers[i], wire.P[i]));
    if (centerErr > COORD_TOL) {
      rejectReasons.push(`实体角点环心与当前工单重建的真实导线不符（最大偏差 ${centerErr.toExponential(3)} mm > ${COORD_TOL}）；旧件不能冒充新导线。`);
    }
    // Recovered width / thickness and material orientation contract.
    let dimErr = 0, orientErr = 0, orthoErr = 0;
    for (let i = 0; i < STATIONS; i += 1) {
      dimErr = Math.max(dimErr, Math.abs(recovery.widths[i] - wo.width), Math.abs(recovery.thicks[i] - wo.thickness));
      orthoErr = Math.max(orthoErr, Math.abs(dot(recovery.U[i], recovery.B[i])));
      orientErr = Math.max(orientErr, 1 - Math.abs(dot(cross(recovery.U[i], recovery.B[i]), wire.T[i])));
    }
    if (dimErr > COORD_TOL) rejectReasons.push(`从实际角点恢复的宽厚与工单不符（最大偏差 ${dimErr.toExponential(3)}）。`);
    if (orthoErr > COORD_TOL || orientErr > COORD_TOL) {
      rejectReasons.push(`实际角点恢复的材料法平面/正反面朝向异常（正交误差 ${orthoErr.toExponential(2)}，朝向误差 ${orientErr.toExponential(2)}）；可能正反面错接。`);
    }
    // All 96 segment rolls recomputed from recovered corners.
    roll = rollAnalysis(wire, recovery.U);
    manufacturing = {
      compliant: roll.maxRate <= wo.max_roll + ROLL_TOL,
      maxRate: roll.maxRate,
      maxSegment: roll.maxSegment,
      maxAngle: roll.maxAngle,
      maxAngleSegment: roll.maxAngleSegment,
      rates: roll.rates,
      angles: roll.angles,
      limit: wo.max_roll,
      tolerance: ROLL_TOL,
    };
    if (!manufacturing.compliant) {
      rejectReasons.push(`制造不合规：由实际角点恢复的最大附加 roll 率 ${roll.maxRate.toFixed(9)} /mm（段 ${roll.maxSegment}，含 95→0 接头段）超过工单硬限 ${wo.max_roll}（容差 ${ROLL_TOL}）。`);
    }
    // Slot cut against the current work order's slot.
    try {
      slot = slotFrame(wire, wo);
      cut = cutSlotSection(entity.vertices, entity.faces, slot);
      install = {
        fits: cut.fits,
        maxW: cut.maxW, maxH: cut.maxH,
        halfWidth: slot.halfWidth, halfGap: slot.halfGap,
        checks: cut.checks, edges: cut.edges, points: cut.points,
        edgeCount: cut.edgeCount, candidateTriangles: cut.candidateTriangles,
        widthMargin: cut.widthMargin, thicknessMargin: cut.thicknessMargin,
        center: slot.center, W: slot.W, H: slot.H, T: slot.T, station: slot.station,
      };
      if (cut.edgeCount !== 4) {
        // Not a hard entity invalidity, but the contracted local section must
        // be the four real rectangle edges for this fixture class.
        rejectReasons.push(`槽工位邻域截线应为 4 条真实边，实际得到 ${cut.edgeCount} 条（${cut.pointCount} 个交点）。`);
      }
    } catch (e) {
      rejectReasons.push(`槽口剖切失败：${e.message}`);
    }
  }

  // accepted = source/identity/mesh/frame/dimension/roll-limit/section-shape all
  // clean. Slot non-fit is deliberately NOT a rejection: it is the separate
  // install verdict (manufacturing-legal but slot-blocked pieces stay real).
  const accepted = rejectReasons.length === 0;
  return {
    accepted,
    installable: accepted && install.fits === true,
    rejectReasons,
    wo, wire, identity, mesh,
    recovery: recovery ? {
      widths: recovery.widths, thicks: recovery.thicks,
      U: recovery.U, B: recovery.B, centers: recovery.centers,
    } : null,
    roll, manufacturing, slot, cut, install,
  };
}

// Canonical deterministic serialization for entity / bundle downloads. Key
// insertion order is fixed by the builders; no timestamps or random ids, so
// the same construction round-trips to byte-identical files.
export function serializeEntity(entity) {
  return `${JSON.stringify(entity, null, 2)}\n`;
}
