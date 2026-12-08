// Two-draft reconstruction: the same extracted source drives a compact light draft and a dense
// fine draft. Both are adaptively refined until the common hard limits hold; the tradeoff
// (light has fewer actual nodes, fine has smaller re-render aberration) is measured, not assumed.

import { extractObjects } from './extract.mjs';
import { fitClosedChain, fitOpenChain, chainGeometryBound } from './fit-cubic.mjs';
import { arcLength } from './contours.mjs';
import { renderDocRGBA } from './render-rgba.mjs';
import { premulLinearRMS, countNodesDoc, rgbToHex } from './metrics.mjs';
import { exportWorkshopSVG, countNodesFromSVG } from './svg.mjs';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function wrapSegments(raw, pathId, n) {
  return raw.map((p, k) => ({ id: `${pathId}-s${k + 1}`, p, lineage: { root: `${pathId}-trace`, range: [k / n, (k + 1) / n] } }));
}

function fitPlan(plan) {
  const { source, closed, n } = plan;
  const raw = closed ? fitClosedChain(source, n) : fitOpenChain(source, n);
  const segments = wrapSegments(raw, plan.pathId, n);
  if (!closed && plan.junctionPoint) {
    segments[0].p[0] = [...plan.junctionPoint];
  }
  return segments;
}

function geometryFor(path, source, closed) {
  return chainGeometryBound(path.segments, source, closed);
}

function buildPlans(level, ex, limits) {
  const fine = level === 'fine';
  const plans = [];
  for (const obj of ex.objects) {
    if (obj.kind === 'fill') {
      let holeNo = 0;
      for (const c of obj.contours) {
        const isOuter = c.role === 'outer';
        const pathId = isOuter ? `${obj.seedId}-outer` : `${obj.seedId}-hole-${++holeNo}`;
        const perim = arcLength(c.points, true);
        let n, geoTarget, maxN;
        if (fine) {
          if (isOuter) { n = clamp(Math.round(perim / 10), 5, 8); geoTarget = 0.22; maxN = 8; }
          else { n = clamp(Math.round(perim / 7), 4, 5); geoTarget = 0.2; maxN = 5; }
        } else {
          if (isOuter) { n = clamp(Math.round(perim / 18), 4, 5); geoTarget = 0.6; maxN = 9; }
          else { n = clamp(Math.round(perim / 14), 3, 3); geoTarget = 0.6; maxN = 6; }
        }
        plans.push({
          type: 'fill', obj, contour: c, source: c.points, closed: true, pathId, n,
          maxN, geoTarget,
        });
      }
    } else {
      for (const e of obj.edges) {
        const curved = e.points.length > 2 && !e.straight;
        const n = fine ? (curved ? 2 : 1) : 1;
        plans.push({
          type: 'stroke', obj, edge: e, source: e.points, closed: false, pathId: e.id, n,
          maxN: 10, geoTarget: fine ? 0.2 : 0.55, junctionPoint: obj.junction?.point ?? null,
        });
      }
    }
  }
  return plans;
}

function assemble(plans) {
  const paths = [], compounds = [], junctions = [], links = [], instances = [];
  const compoundBySeed = new Map();
  const junctionBySeed = new Map();
  for (const plan of plans) {
    const segments = fitPlan(plan);
    const path = { id: plan.pathId, name: plan.pathId.replace(/-/g, ' '), closed: plan.closed, segments, style: null };
    if (plan.type === 'fill') {
      path.style = { stroke: 'none', fill: 'none', width: 1 };
      let c = compoundBySeed.get(plan.obj.seedId);
      if (!c) {
        c = {
          id: `${plan.obj.seedId}-compound`, objectId: plan.obj.seedId, seedId: plan.obj.seedId,
          rule: 'evenodd', opacity: plan.obj.opacity ?? 1,
          color: plan.obj.gradient ? null : rgbToHex(plan.obj.solidColor),
          gradient: plan.obj.gradient ? { ...plan.obj.gradient, id: `${plan.obj.seedId}-gradient` } : null,
          contours: [],
        };
        compoundBySeed.set(plan.obj.seedId, c); compounds.push(c);
      }
      c.contours.push({ pathId: plan.pathId, role: plan.contour.role });
      links.push({ pathId: plan.pathId, objectId: plan.obj.seedId, seedId: plan.obj.seedId, role: plan.contour.role, seedAt: plan.obj.seedAt });
    } else {
      const e = plan.edge;
      path.style = {
        stroke: rgbToHex(plan.obj.color), fill: 'none', width: e.width ?? plan.obj.width ?? 2,
        linecap: 'round', linejoin: 'round',
      };
      links.push({ pathId: plan.pathId, objectId: plan.obj.seedId, seedId: plan.obj.seedId, role: 'stroke-edge', seedAt: plan.obj.seedAt });
      if (plan.obj.junction) {
        let j = junctionBySeed.get(plan.obj.seedId);
        if (!j) {
          j = { id: plan.obj.junction.id, objectId: plan.obj.seedId, seedId: plan.obj.seedId, point: [...plan.obj.junction.point], links: [] };
          junctionBySeed.set(plan.obj.seedId, j); junctions.push(j);
        }
        j.links.push({ pathId: plan.pathId, end: 'start' });
      }
    }
    paths.push(path);
    instances.push({ id: `${plan.pathId}-inst`, path: plan.pathId, matrix: [1, 0, 0, 1, 0, 0], visible: true });
  }
  return { version: 1, paths, instances, marks: [], compounds, junctions, links };
}

function evaluate(doc, ex, rgba, limits, svg) {
  const nodeInfo = countNodesDoc(doc);
  const svgNodes = countNodesFromSVG(svg);
  let geometryBound = 0;
  const perPath = [];
  for (const plan of doc.__plans ?? []) {
    const path = doc.paths.find(p => p.id === plan.pathId);
    const bound = geometryFor(path, plan.source, plan.closed);
    perPath.push({ pathId: plan.pathId, bound, segments: path.segments.length });
    geometryBound = Math.max(geometryBound, bound);
  }
  const rendered = renderDocRGBA(doc, ex.width, ex.height, 4);
  const rms = premulLinearRMS(rgba, rendered);
  const metrics = {
    nodes: nodeInfo.total, svgNodes, nodesPerPath: nodeInfo.perPath,
    geometryBound: Number(geometryBound.toFixed(4)), perPath,
    rms: Number(rms.toFixed(6)), rmsReal: null,
    checks: {
      geometry: geometryBound <= limits.geometry + 1e-9,
      nodes: nodeInfo.total <= limits.nodes + 1e-9 && svgNodes <= limits.nodes + 1e-9,
      rms: rms <= limits.rms + 1e-9,
    },
  };
  metrics.feasible = metrics.checks.geometry && metrics.checks.nodes && metrics.checks.rms;
  return metrics;
}

function buildDraft(level, ex, rgba, limits) {
  const plans = buildPlans(level, ex, limits);
  // Adaptive geometry refinement against the extracted source polylines.
  for (const plan of plans) {
    let segments = fitPlan(plan);
    let docLike = { paths: [{ id: plan.pathId, segments, closed: plan.closed }] };
    let bound = geometryFor(docLike.paths[0], plan.source, plan.closed);
    while (bound > plan.geoTarget && plan.n < plan.maxN) {
      plan.n++;
      segments = fitPlan(plan);
      docLike.paths[0].segments = segments;
      bound = geometryFor(docLike.paths[0], plan.source, plan.closed);
    }
    plan.finalBound = bound;
  }
  let doc = assemble(plans);
  doc.__plans = plans;
  let svg = exportWorkshopSVG(doc, { width: ex.width, height: ex.height, seeds: ex.seeds ?? null, tolerance: ex.tolerance, limits });
  let metrics = evaluate(doc, ex, rgba, limits, svg);
  // RMS-driven refinement: add one cubic segment at a time to the worst-fitting fill contour,
  // never exceeding the common node limit.
  for (let round = 0; round < 6 && !metrics.checks.rms; round++) {
    const worst = metrics.perPath
      .map(p => ({ plan: plans.find(pl => pl.pathId === p.pathId), bound: p.bound }))
      .filter(x => x.plan?.type === 'fill' && x.plan.n < x.plan.maxN)
      .sort((a, b) => b.bound - a.bound)[0]?.plan;
    if (!worst || metrics.nodes + 3 > limits.nodes) break;
    worst.n++;
    let segments = fitPlan(worst);
    let bound = chainGeometryBound(segments, worst.source, worst.closed);
    while (bound > worst.geoTarget && worst.n < worst.maxN) {
      worst.n++;
      segments = fitPlan(worst);
      bound = chainGeometryBound(segments, worst.source, worst.closed);
    }
    doc = assemble(plans); doc.__plans = plans;
    svg = exportWorkshopSVG(doc, { width: ex.width, height: ex.height, tolerance: ex.tolerance, limits });
    metrics = evaluate(doc, ex, rgba, limits, svg);
  }
  delete doc.__plans;
  return { id: level, label: level === 'fine' ? 'Fine · fidelity' : 'Light · compact', doc, svg, metrics };
}

export function reconstruct({ rgba, seeds, tolerance = 0.16, limits }) {
  if (!limits || ![limits.geometry, limits.nodes, limits.rms].every(Number.isFinite)) throw Error('Common hard limits are required.');
  const ex = extractObjects(rgba, seeds, tolerance);
  ex.seeds = seeds;
  const light = buildDraft('light', ex, rgba, limits);
  const fine = buildDraft('fine', ex, rgba, limits);
  const tradeoff = light.metrics.nodes < fine.metrics.nodes && fine.metrics.rms < light.metrics.rms;
  const anyFeasible = light.metrics.feasible || fine.metrics.feasible;
  return { extraction: ex, light, fine, tradeoff, anyFeasible };
}
