// Software-designed transition construction.
//
// Given the two real 48-point ports (same parameter correspondence), every
// intermediate ring is constructed by the workshop itself — never supplied by
// the user. The law is a lightweight deterministic family:
//   L_k,j(u) = (1-u) * bottom_j + u * top_j           (linear generatrix)
//   R_k,j(s) = C_k + rho_k(s) * (L_k,j - C_k)
//   rho_k(s) = 1 + s * sin(pi*u),  u = k/8
// with C_k the arithmetic mean of the linear ring (the belly grows about the
// section centre), and rho_0 = rho_8 = 1 -> the two end rings are exactly the
// mandated real ports. A deterministic continuous search over s selects the
// auto-adopted normalized compromise; a second real construction at the
// minimum-material feasible end is kept as the tradeoff comparison.
//
// No closed-edge/Pareto label substitutes for the real meshes: every candidate
// is assembled with the fixed 864-face topology and measured from real triangles.
import {assessPorts,PORT_SAMPLES,RING_COUNT} from './ports.mjs';
import {assembleMesh,evaluateLimits,DEFAULT_LIMITS,ringZ} from './mesh.mjs';
import {cutMesh,queryGauge} from './cut.mjs';

export const BUILD_STRATEGY='curve-loom-belly-loft-v1';

export function linearRingPoints(bottom,top,k){
  const u=k/(RING_COUNT-1),z=ringZ(k);
  const pts=[];
  let cx=0,cy=0;
  for(let j=0;j<PORT_SAMPLES;j++){
    const b=bottom.points[j],t=top.points[j];
    const x=b.x+(t.x-b.x)*u,y=b.y+(t.y-b.y)*u;
    pts.push([x,y,z]);cx+=x;cy+=y;
  }
  return{points:pts,center:[cx/PORT_SAMPLES,cy/PORT_SAMPLES]};
}

export function designRings(bottom,top,s){
  if(!Number.isFinite(s)||s<0||s>4)throw Error('Invalid transition parameter.');
  const rings=[];
  for(let k=0;k<RING_COUNT;k++){
    const u=k/(RING_COUNT-1);
    const base=linearRingPoints(bottom,top,k);
    const shape=Math.sin(Math.PI*u);
    const rho=1+s*shape;
    const[cx,cy]=base.center;
    rings.push(base.points.map(([x,y,z])=>[cx+(x-cx)*rho,cy+(y-cy)*rho,z]));
  }
  return rings;
}

function measure(bottom,top,s,limits,probe){
  const rings=designRings(bottom,top,s);
  const mesh=assembleMesh(rings,{id:`${BUILD_STRATEGY}#s=${s.toFixed(4)}`,strategy:BUILD_STRATEGY});
  const check=evaluateLimits(mesh,limits);
  return{s,mesh,check};
}

function refine(bottom,top,s0,limits,pick,{step=0.002,span=0.02}={}){
  let best=null;
  for(let i=-Math.round(span/step);i<=Math.round(span/step);i++){
    const s=Math.max(0,s0+i*step);
    const r=measure(bottom,top,s,limits);
    if(!r.check.ok)continue;
    if(!best||pick(r,best))best=r;
  }
  return best;
}

// Frontier-normalized equal-weight compromise utility: rewards real volume and
// penalizes real side-wall material, both axes normalized over the actually
// constructed compliant frontier.
function makeUtility(feasible){
  const vMin=Math.min(...feasible.map(r=>r.mesh.metrics.volume));
  const vMax=Math.max(...feasible.map(r=>r.mesh.metrics.volume));
  const wMin=Math.min(...feasible.map(r=>r.mesh.metrics.wall));
  const wMax=Math.max(...feasible.map(r=>r.mesh.metrics.wall));
  const vSpan=Math.max(1e-9,vMax-vMin),wSpan=Math.max(1e-9,wMax-wMin);
  return m=>0.5*((m.metrics.volume-vMin)/vSpan)+0.5*((wMax-m.metrics.wall)/wSpan);
}

function serializeCandidate(r,role,label){
  return{
    role,label,
    parameter:{family:BUILD_STRATEGY,belliness:r.s,law:'R_kj = C_k + (1 + s*sin(pi*k/8)) * (L_kj - C_k); L = (1-k/8)P_bottom + (k/8)P_top'},
    mesh:r.mesh,
    limits:r.check.limits,
    qualification:{ok:r.check.ok,volumeOk:r.check.volumeOk,wallOk:r.check.wallOk,facesOk:r.check.facesOk}
  };
}

export function buildSolidPair(bottom,top,limits=DEFAULT_LIMITS,options={}){
  const gate=assessPorts(bottom,top);
  const lim={...DEFAULT_LIMITS,...limits};
  // Deterministic coarse frontier search over the continuous belly parameter.
  const coarse=[];
  for(let i=0;i<=60;i++)coarse.push(measure(bottom,top,i*0.02,lim)); // s=0..1.2
  const feasible=coarse.filter(r=>r.check.ok);
  if(feasible.length===0)
    throw Error(`No transition in the software family meets the shared limits (volume >= ${lim.minVolume} mm3, wall <= ${lim.maxWall} mm2, faces <= ${lim.maxFaces}) for these real ports.`);
  const utility=makeUtility(feasible);
  // Comparison: the real compliant construction with the least side-wall material.
  const leanCoarse=feasible.reduce((a,b)=>b.mesh.metrics.wall<a.mesh.metrics.wall?b:a);
  const lean=refine(bottom,top,leanCoarse.s,lim,(r,b)=>r.mesh.metrics.wall<b.mesh.metrics.wall);
  // Adopted: normalized compromise over the real compliant frontier.
  const adoptCoarse=feasible.reduce((a,b)=>utility(b.mesh)>utility(a.mesh)?b:a);
  let adopted=refine(bottom,top,adoptCoarse.s,lim,(r,b)=>utility(r.mesh)>utility(b.mesh));
  // Deterministic tie guard: if both searches landed on one shape, take the
  // highest-volume compliant construction as the adopted piece.
  if(Math.abs(adopted.s-lean.s)<1e-9){
    const highCoarse=feasible.reduce((a,b)=>b.mesh.metrics.volume>a.mesh.metrics.volume?b:a);
    adopted=refine(bottom,top,highCoarse.s,lim,(r,b)=>r.mesh.metrics.volume>b.mesh.metrics.volume);
  }
  if(!adopted||!lean)throw Error('Transition search failed to select compliant pieces.');
  const delta={
    volumeAdoptedMinusLean:adopted.mesh.metrics.volume-lean.mesh.metrics.volume,
    wallAdoptedMinusLean:adopted.mesh.metrics.wall-lean.mesh.metrics.wall
  };
  // Optional mandated probe demonstration (workshop defaults).
  let demonstration=null;
  if(options.demonstration){
    const{z,x,y}=options.demonstration;
    const ca=cutMesh(adopted.mesh,z),cl=cutMesh(lean.mesh,z);
    const qa=queryGauge([x,y],ca),ql=queryGauge([x,y],cl);
    demonstration={z,x,y,
      adopted:{inside:qa.inside,boundary:qa.boundary,distance:qa.distance,area:ca.area,segments:ca.segmentCount},
      comparison:{inside:ql.inside,boundary:ql.boundary,distance:ql.distance,area:cl.area,segments:cl.segmentCount},
      split:qa.inside!==ql.inside};
  }
  return{
    format:'curve-loom-solid-build/1',
    strategy:BUILD_STRATEGY,
    gate,limits:lim,
    adopted:serializeCandidate(adopted,'adopted','自动采用 · 规范化折中鼓腹件'),
    comparison:serializeCandidate(lean,'comparison','真实对照 · 最少侧壁料线性母线段'),
    delta,
    demonstration,
    frontier:coarse.map(r=>({s:r.s,volume:r.mesh.metrics.volume,wall:r.mesh.metrics.wall,ok:r.check.ok}))
  };
}
