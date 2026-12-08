// Build the ribbon package: real ordinary project + current work order in,
// two actual verified entities out (auto-adopted low-roll A and slot-aligned
// contrast B). All numbers come from src/ribbon/geometry.mjs; the entity
// documents are plain JSON-serializable objects with fixed key order.

import {
  STATIONS,
  validateWorkOrder,
  sampleWire,
  buildMinimalChain,
  slotFrame,
  designLowRoll,
  designSlotAligned,
  designUncompensated,
  framesFromBeta,
  buildVertices,
  buildFaces,
  rollAnalysis,
  verifyRibbonEntity,
  serializeEntity,
} from './geometry.mjs';
import { openProject } from '../io/project.mjs';
import { replay } from '../edit/index.mjs';

export const ENTITY_FORMAT = 'curve-loom-ribbon/1';
export const BUNDLE_FORMAT = 'curve-loom-ribbon-bundle/1';

export class NoCompliantConstruction extends Error {
  constructor(results) {
    super('当前工单硬限下没有构造出制造合规件；保留上一实际件，未修改任何限幅。');
    this.name = 'NoCompliantConstruction';
    this.results = results;
  }
}

// Build one entity document from a design schedule. The embedded analysis is
// produced by re-running the independent verifier on the SERIALIZED-shaped
// object, i.e. verdicts come from the actual 384 vertices / 768 faces.
function makeEntity({ role, label, design, wire, chain, slot, wo, source, extra = {} }) {
  const frames = framesFromBeta(wire, chain, design.beta);
  const vertices = buildVertices(wire, frames, wo);
  const faces = buildFaces();
  const constructionRoll = rollAnalysis(wire, frames.U);
  const entity = {
    format: ENTITY_FORMAT,
    role,
    label,
    source: {
      project: source.projectObject,
      projectFormat: 'curve-loom/1',
      projectTextSha256: source.projectSha256 ?? null,
      instanceId: wo.instance,
      pathId: wire.meta.pathId,
      matrix: wire.meta.matrix,
      sampling: {
        stations: STATIONS,
        segments: wire.meta.segments,
        perSegment: wire.meta.perSegment,
        tRule: wire.meta.tRule,
        jRange: [0, 23],
        cyclic: true,
        stationShift: false,
        order: 'document-segment-order',
      },
      lineage: wire.meta.lineage,
    },
    workOrder: wo,
    seamAudit: {
      definition: 'Uncompensated minimal T_i->T_{i+1} transport of fixed U_0=project(Z,T_0); signed angle around T_0 from U_0 to closure E (segment 95->0 included).',
      deltaRad: chain.delta,
      deltaDeg: (chain.delta * 180) / Math.PI,
      maxMinimalStepAngleDeg: (chain.maxMinimalStepAngle * 180) / Math.PI,
      U0: chain.U0,
      closureE: chain.E,
    },
    construction: {
      kind: design.kind,
      rationale: design.rationale,
      betaRad: design.beta,
      predictedMaxRate: design.predictedMaxRate ?? constructionRoll.maxRate,
      ...(design.gamma !== undefined ? { gammaRad: design.gamma, gammaDeg: (design.gamma * 180) / Math.PI, blockD1: design.D1, blockD2: design.D2 } : {}),
      ...extra.constructionExtra,
    },
    wire: { P: wire.P, d: wire.d, T: wire.T },
    materialFrame: { U: frames.U, B: frames.B, tauRad: frames.tau },
    crossSection: { width: wo.width, thickness: wo.thickness },
    slotReference: slot ? {
      station: slot.station, center: slot.center, T: slot.T, W: slot.W, H: slot.H,
      slotWidth: slot.width, slotGap: slot.gap,
    } : null,
    vertices,
    faces,
  };
  // Authoritative verdict from the actual corners/triangles (same verifier
  // the independent receiver runs with the same current work order).
  const report = verifyRibbonEntity(entity, wo);
  entity.verification = {
    accepted: report.accepted,
    installable: report.installable,
    rejectReasons: report.rejectReasons,
    manufacturing: report.manufacturing ? {
      compliant: report.manufacturing.compliant,
      maxRate: report.manufacturing.maxRate,
      maxSegment: report.manufacturing.maxSegment,
      maxAngleRad: report.manufacturing.maxAngle,
      maxAngleSegment: report.manufacturing.maxAngleSegment,
      limit: report.manufacturing.limit,
      tolerance: report.manufacturing.tolerance,
      rates: report.manufacturing.rates,
      angles: report.manufacturing.angles,
    } : null,
    slot: report.install ? {
      fits: report.install.fits,
      maxW: report.install.maxW, maxH: report.install.maxH,
      halfWidth: report.install.halfWidth, halfGap: report.install.halfGap,
      edgeCount: report.install.edgeCount,
      checks: report.install.checks,
      edges: report.install.edges,
    } : null,
    mesh: report.mesh ? {
      vertexCount: report.mesh.vertexCount, faceCount: report.mesh.faceCount,
      edgeCount: report.mesh.edgeCount, zeroAreaFaces: report.mesh.zeroAreaFaces,
      minFaceArea: report.mesh.minFaceArea, signedVolume: report.mesh.signedVolume,
    } : null,
  };
  entity.entityText = serializeEntity(entity);
  return { entity, report, entityText: entity.entityText, constructionRoll };
}

// Main entry used by the workshop page and the evidence builder.
//   projectText  : the exact Curve Loom project file text (Save project output)
//   workOrderRaw : parsed or raw work order object
export function buildRibbonPackage(projectText, workOrderRaw) {
  if (typeof projectText !== 'string' || !projectText.trim()) throw Error('请先选择从原首页 Save project 下载的真实普通工程。');
  const h = openProject(projectText); // validates format + replays history
  const doc = replay(h);
  const projectObject = JSON.parse(projectText);
  const wo = validateWorkOrder(workOrderRaw);
  return buildRibbonPackageFromDoc(doc, wo, { projectObject });
}

export function buildRibbonPackageFromDoc(doc, wo, source) {
  const wire = sampleWire(doc, wo);
  const chain = buildMinimalChain(wire);
  const slot = slotFrame(wire, wo);
  const projectObject = source?.projectObject ?? { format: 'curve-loom/1', base: doc, commands: [], cursor: 0 };
  const sourceEmbed = { projectObject, projectSha256: source?.projectSha256 ?? null };

  const adoptedDesign = designLowRoll(wire, chain);
  const contrastDesign = designSlotAligned(wire, chain, slot);

  const adopted = makeEntity({
    role: 'adopted-low-roll',
    label: '自动采用件 · 低最大附加 roll（厚度受挡）',
    design: adoptedDesign, wire, chain, slot, wo, source: sourceEmbed,
  });
  const contrast = makeEntity({
    role: 'contrast-slot-fit',
    label: '真实对照件 · 高 roll 但槽口贴合',
    design: contrastDesign, wire, chain, slot, wo, source: sourceEmbed,
  });

  const pieces = [adopted, contrast];
  const compliant = pieces.filter((p) => p.report.accepted);
  if (compliant.length === 0) {
    throw new NoCompliantConstruction(pieces.map((p) => ({
      role: p.entity.role,
      rejectReasons: p.report.rejectReasons,
      maxRate: p.report.manufacturing?.maxRate ?? null,
    })));
  }
  // Default adoption: lowest recovered max additional roll among compliant
  // constructions. For the canonical order that is the equal-rate piece A
  // (0.0848 vs 0.0952). Slot fit is reported independently and never rewrites
  // the manufacturing verdict or silently swaps the adoption.
  const chosen = compliant.reduce((best, p) =>
    (p.report.manufacturing.maxRate < best.report.manufacturing.maxRate ? p : best), compliant[0]);

  return {
    format: BUNDLE_FORMAT,
    wo, wire, chain, slot,
    adopted,
    contrast,
    chosenRole: chosen.entity.role,
    adoptionRationale: `在 ${compliant.length} 件制造合规构造中，${chosen.entity.label} 的实际角点恢复最大附加 roll 率最低（${chosen.report.manufacturing.maxRate.toFixed(9)} /mm ≤ 工单限 ${wo.max_roll}）；低 roll 优先，槽贴合作为独立结果展示，不改变自动采用。`,
    pieces,
  };
}

// Build the deliberately bad uncompensated artifact (evidence / receiver test).
export function buildBadUncompensated(projectText, workOrderRaw) {
  const h = openProject(projectText);
  const doc = replay(h);
  const wo = validateWorkOrder(workOrderRaw);
  const wire = sampleWire(doc, wo);
  const chain = buildMinimalChain(wire);
  const slot = slotFrame(wire, wo);
  const design = designUncompensated();
  const projectObject = JSON.parse(projectText);
  return makeEntity({
    role: 'bad-uncompensated-seam',
    label: '坏实件 · 未补偿一圈却强闭环（接头段超 roll）',
    design, wire, chain, slot, wo,
    source: { projectObject, projectSha256: null },
  });
}

// A front/back mis-connected seam artifact: take a real adopted entity and
// rewrite the 8 seam-strip triangles (i = 95) so ring-0 corner roles are
// crossed by two positions (k -> (k+2)%4) at the closing joint. This breaks
// the mandated corner contract / manifold orientation and must be rejected.
export function buildBadFrontBackSwap(packageOrEntity) {
  const src = packageOrEntity?.entity ?? packageOrEntity;
  const entity = structuredClone(src);
  entity.role = 'bad-frontback-seam-swap';
  entity.label = '坏实件 · 接头正反面错接（接缝角点交叉）';
  // Faces for strip i=95 are the last 8 faces: global face index 2*(95*4+k)+{0,1}.
  for (let k = 0; k < 4; k += 1) {
    const f1 = 2 * (95 * 4 + k);
    const f2 = f1 + 1;
    // Original: [a=4*95+k, b=4*95+(k+1)%4, c=4*0+k, d=4*0+(k+1)%4]
    //           [b, d, c]
    // Cross the ring-0 (closing) corner roles by +2: c' = 4*0+((k+2)%4),
    // d' = 4*0+(((k+1)%4)+2)%4.
    entity.faces[f1][2] = 4 * ((k + 2) % 4);
    entity.faces[f2][1] = 4 * ((((k + 1) % 4) + 2) % 4);
  }
  entity.verification = null;
  delete entity.entityText;
  entity.entityText = serializeEntity(entity);
  return { entity, entityText: entity.entityText };
}

// Bundle file for the "save ribbon project / reopen in a fresh 390px context"
// flow. Exact entity file bytes are embedded so restored downloads are
// byte-identical to the first downloads.
export function buildBundle(pkg) {
  const bundle = {
    format: BUNDLE_FORMAT,
    version: 1,
    savedBy: 'Curve Loom ribbon workshop',
    projectFile: pkg.adopted.entity.source.project,
    workOrder: pkg.wo,
    chosenRole: pkg.chosenRole,
    adoptionRationale: pkg.adoptionRationale,
    entities: {
      [pkg.adopted.entity.role]: { fileName: 'curve-loom-ribbon-adopted.entity.json', entityText: pkg.adopted.entityText, entity: pkg.adopted.entity },
      [pkg.contrast.entity.role]: { fileName: 'curve-loom-ribbon-contrast.entity.json', entityText: pkg.contrast.entityText, entity: pkg.contrast.entity },
    },
  };
  return { bundle, text: `${JSON.stringify(bundle, null, 2)}\n` };
}

export function parseBundle(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw Error('带材工程文件不是有效 JSON。'); }
  if (raw?.format !== BUNDLE_FORMAT) throw Error('不是 Curve Loom 带材工程 bundle（格式标识不符）。');
  if (!raw.projectFile || !raw.workOrder || !raw.entities) throw Error('带材工程 bundle 缺少源工程/工单/实体。');
  return raw;
}
