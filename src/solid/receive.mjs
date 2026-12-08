// Entity envelopes and the INDEPENDENT receiver checks. The receiver never
// trusts cached area/volume/passed flags or filenames: it rebuilds the two
// real ports from the embedded ordinary Curve Loom project, audits the fixed
// topology/orientation, recomputes volume/wall from the actual vertices and
// faces, re-cuts the real mesh, and parses the incoming gauge SVG.
import {openProject} from '../io/project.mjs';
import {replay} from '../edit/history.mjs';
import {selectPortPair,samplePort,EPS} from './ports.mjs';
import {buildFaces,signedVolume,sideWallArea,checkEdgePairing,faceQuality,evaluateLimits,FACE_COUNT,VERTEX_COUNT} from './mesh.mjs';
import {cutMesh,queryGauge} from './cut.mjs';
import {parseGaugeSVG,loopsMatch} from './gauge-svg.mjs';

export const ENTITY_FORMAT='curve-loom-solid-entity/1';
export const PROJECT_BUNDLE_FORMAT='curve-loom-solid-project/1';

export function canonicalEntityRecord({id,role,label,build,roleCandidate,ordinaryProject,createdAt,defaultProbe,ports}){
  const c=roleCandidate;
  const m=c.mesh;
  return{
    format:ENTITY_FORMAT,
    kind:'solid-entity',
    id,
    role,                                   // 'adopted' | 'comparison'
    label,
    createdAt:createdAt??new Date().toISOString(),
    units:{length:'mm',zSpanMm:3,note:'At this station 1 Curve Loom world unit = 1 mm; layers z=3k/8.'},
    limits:c.limits??build.limits,
    ports:{
      bottom:portSnapshot(ports?.bottom??build._ports?.bottom??null),
      top:portSnapshot(ports?.top??build._ports?.top??null)
    },
    ordinaryProject,                        // the original curve-loom/1 save object
    construction:c.parameter??{family:build.strategy},
    buildStrategy:build.strategy,
    mesh:{
      vertices:m.vertices,
      faces:m.faces.map(f=>Array.isArray(f)?[...f]:[...f.v]),
      faceMeta:m.faces.map(f=>Array.isArray(f)?{kind:'side'}:{kind:f.kind,strip:f.strip,j:f.j}),
      windingFlip:m.windingFlip,
      topology:{sideFaces:768,capBottomFaces:48,capTopFaces:48,totalFaces:FACE_COUNT,ringVertices:432,capCenters:2,totalVertices:VERTEX_COUNT},
      metrics:m.metrics
    },
    defaultProbe:defaultProbe??null
  };
}

function portSnapshot(p){
  if(!p)return null;
  return{z:p.z,instanceId:p.instanceId,pathId:p.pathId,matrix:[...p.matrix],pathName:p.pathName,
    points:p.points.map(q=>({index:q.index,x:q.x,y:q.y,z:q.z,instanceId:q.instanceId,pathId:q.pathId,
      segmentId:q.segmentId,segIndex:q.segIndex,sampleJ:q.sampleJ,t:q.t,root:q.root,range:[...q.range],u:q.u}))};
}

export function parseEntityRecord(textOrObj){
  let rec=typeof textOrObj==='string'?JSON.parse(textOrObj):textOrObj;
  if(!rec||typeof rec!=='object')throw Error('Entity file is not a JSON object.');
  if(rec.format!==ENTITY_FORMAT)throw Error(`Unknown entity format "${rec.format}" — expected ${ENTITY_FORMAT}.`);
  if(!['adopted','comparison'].includes(rec.role))throw Error('Entity role must be adopted or comparison.');
  if(!rec.mesh||!Array.isArray(rec.mesh.vertices)||!Array.isArray(rec.mesh.faces))throw Error('Entity missing real mesh vertices/faces.');
  if(rec.mesh.vertices.length!==VERTEX_COUNT)throw Error(`Entity must contain ${VERTEX_COUNT} vertices (432 ring + 2 cap centers).`);
  if(rec.mesh.faces.length!==FACE_COUNT)throw Error(`Entity must contain exactly ${FACE_COUNT} faces.`);
  for(const v of rec.mesh.vertices)if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw Error('Entity has a non-finite vertex.');
  for(const f of rec.mesh.faces)if(!Array.isArray(f)||f.length!==3||f.some(i=>!Number.isInteger(i)||i<0||i>=VERTEX_COUNT))throw Error('Entity has an invalid face index.');
  if(!rec.ordinaryProject||rec.ordinaryProject.format!=='curve-loom/1')throw Error('Entity must embed the original Curve Loom ordinary project.');
  return rec;
}

export function rebuildPorts(ordinaryProject){
  const h=openProject(typeof ordinaryProject==='string'?ordinaryProject:JSON.stringify(ordinaryProject));
  const doc=replay(h);
  const pair=selectPortPair(doc);
  return{doc,bottom:samplePort(pair.first,0),top:samplePort(pair.second,3),instances:doc.instances.map(i=>({id:i.id,matrix:[...i.matrix],visible:i.visible,path:i.path}))};
}

const numEq=(a,b,tol=EPS)=>Math.abs(a-b)<=tol;

// Full independent audit. Returns {ok,errors,checks,recomputed,cut,query}.
export function verifyEntity(rec,{limits={minVolume:12,maxWall:37,maxFaces:864},cutZ=1.3125,svgText=null,probe=null}={}){
  const errors=[];const warnings=[];const checks={};
  let record;
  try{record=parseEntityRecord(rec);}catch(e){return{ok:false,errors:[e.message],checks:{}};}
  const lim={minVolume:Number(limits.minVolume)??12,maxWall:Number(limits.maxWall)??37,maxFaces:Number(limits.maxFaces)??864};
  const z=Number(cutZ);
  if(!Number.isFinite(z)||z<=0||z>=3)errors.push('Page cut height must be 0<z<3 mm.');

  // 1) Rebuild the two real ports from the embedded ordinary source project.
  let rebuilt;
  try{rebuilt=rebuildPorts(record.ordinaryProject);checks.ordinaryProjectReplayed=true;}
  catch(e){errors.push(`Ordinary source project rebuild failed: ${e.message}`);}

  if(rebuilt){
    const portErrs=comparePorts(record.ports?.bottom,rebuilt.bottom,'bottom/z=0');
    comparePorts(record.ports?.top,rebuilt.top,'top/z=3');
    for(const e of portErrs)errors.push(e);
    checks.portIdentity=portErrs.length===0;
    // End rings of the actual mesh must be exactly those real ports, in order.
    const ringErrs=[];
    for(let j=0;j<48;j++){
      const pv=rebuilt.bottom.points[j],mv=record.mesh.vertices[j];
      if(!mv||!numEq(mv[0],pv.x)||!numEq(mv[1],pv.y)||!numEq(mv[2],0))ringErrs.push(`bottom ring vertex ${j} differs from real port`);
      const pt=rebuilt.top.points[j],mt=record.mesh.vertices[48*8+j];
      if(!mt||!numEq(mt[0],pt.x)||!numEq(mt[1],pt.y)||!numEq(mt[2],3))ringErrs.push(`top ring vertex ${j} differs from real port parameter ${j}`);
    }
    const cb=record.mesh.vertices[432],ct=record.mesh.vertices[433];
    const mb=mean(record.mesh.vertices.slice(0,48)),mt=mean(record.mesh.vertices.slice(384,432));
    if(!cb||!numEq(cb[0],mb[0])||!numEq(cb[1],mb[1])||!numEq(cb[2],0))ringErrs.push('bottom cap center is not the 48-point arithmetic mean');
    if(!ct||!numEq(ct[0],mt[0])||!numEq(ct[1],mt[1])||!numEq(ct[2],3))ringErrs.push('top cap center is not the 48-point arithmetic mean');
    if(ringErrs.length)errors.push(...ringErrs.slice(0,6),...(ringErrs.length>6?[`…and ${ringErrs.length-6} more ring/center mismatches`]:[]));
    checks.endRingsFromPorts=ringErrs.length===0;
  }

  // 2) Fixed topology + global orientation audit against the canonical template.
  const canonical=buildFaces();
  let flipMismatch=0,flipValue=null;
  for(let i=0;i<FACE_COUNT;i++){
    const stored=record.mesh.faces[i];
    const canon=canonical[i].v;
    const asIs=stored.every((v,k)=>v===canon[k]);
    const reversed=stored.every((v,k)=>v===canon[2-k]);
    if(!asIs&&!reversed){flipMismatch++;continue;}
    const f=reversed;
    if(flipValue===null)flipValue=f;
    else if(flipValue!==f)flipMismatch++;
  }
  if(flipMismatch)errors.push(`Face topology/connection deviates from the fixed 864-face template (${flipMismatch} faces); bad parameter correspondence or broken connection.`);
  if(typeof record.mesh.windingFlip==='boolean'&&flipValue!==null&&record.mesh.windingFlip!==flipValue)
    errors.push('Stored windingFlip does not match the actual face orientation.');
  checks.fixedTopology=flipMismatch===0;

  const pairing=checkEdgePairing(record.mesh.faces);
  if(pairing.bad.length)errors.push(`Closed-edge check failed: ${pairing.bad.length} edges not paired twice (e.g. gap).`);
  checks.edgePairing=pairing.bad.length===0&&pairing.edges===1296;
  const quality=faceQuality(record.mesh.vertices,record.mesh.faces.map(v=>({v})));
  if(quality.nonFinite||quality.zero)errors.push(`Degenerate faces: ${quality.zero} zero-area, ${quality.nonFinite} non-finite.`);
  checks.faceQuality={...quality};

  // 3) Recompute volume / wall from the ACTUAL stored triangles (no cache trust).
  const volume=signedVolume(record.mesh.vertices,record.mesh.faces);
  const wall=sideWallArea(record.mesh.vertices,record.mesh.faces.map(v=>({v})));
  const recomputed={volume,wall,faces:record.mesh.faces.length,vertices:record.mesh.vertices.length,edges:pairing.edges};
  checks.recomputed=recomputed;
  if(!(volume>EPS))errors.push(`Directed volume is not positive (recomputed ${volume}).`);
  if(record.mesh.metrics){
    if(Math.abs(record.mesh.metrics.volume-volume)>1e-7)errors.push(`Cached volume ${record.mesh.metrics.volume} disagrees with recomputed ${volume}.`);
    if(Math.abs(record.mesh.metrics.wall-wall)>1e-7)errors.push(`Cached wall area ${record.mesh.metrics.wall} disagrees with recomputed ${wall}.`);
  }
  const qual=evaluateLimits(recomputed,lim);
  checks.limits=qual;
  if(!qual.ok)errors.push(`Fails the page hard limits: volume ${volume.toFixed(6)} ${qual.volumeOk?'>=':`< <`} ${lim.minVolume}; wall ${wall.toFixed(6)} ${qual.wallOk?'<=':'>'} ${lim.maxWall}; faces ${recomputed.faces}<=${lim.maxFaces}.`);

  // 4) Re-cut the real mesh at the page cut height.
  let cut=null,query=null;
  if(!errors.some(e=>e.includes('cut height'))){
    try{
      cut=cutMesh({vertices:record.mesh.vertices,faces:record.mesh.faces},z);
      checks.cut={z,segments:cut.segmentCount,area:cut.area,loopPoints:cut.loop.length};
      if(probe&&Number.isFinite(probe.x)&&Number.isFinite(probe.y))query=queryGauge([probe.x,probe.y],cut);
    }catch(e){errors.push(`Real mesh re-cut failed: ${e.message}`);}
  }

  // 5) Parse incoming gauge SVG and prove it is THIS entity's true section.
  let svgReport=null;
  if(svgText!=null){
    try{
      const svg=parseGaugeSVG(svgText);
      svgReport={z:svg.z,entityId:svg.entityId,loopPoints:svg.loop.length};
      if(Math.abs(svg.z-z)>1e-9)errors.push(`Gauge SVG cut z=${svg.z} does not match page cut height z=${z}.`);
      if(record.id&&svg.entityId&&svg.entityId!==record.id)errors.push(`Gauge SVG belongs to entity "${svg.entityId}", not "${record.id}".`);
      if(cut){
        const match=loopsMatch(svg.loop,cut.loop,EPS);
        svgReport.matchesRealCut=match;
        if(!match)errors.push('Gauge SVG path does not match the section re-cut from this entity’s actual triangles (wrong entity or forged/older gauge).');
      }
      checks.gaugeSVG=svgReport;
    }catch(e){errors.push(`Gauge SVG rejected: ${e.message}`);checks.gaugeSVG={rejected:e.message};}
  }

  return{ok:errors.length===0,errors,warnings,checks,recomputed,cut,query,svgReport,record:{id:record.id,role:record.role,label:record.label}};
}

function comparePorts(stored,rebuilt,label){
  const errs=[];
  if(!stored)return[`${label}: entity has no port identity snapshot.`];
  if(stored.instanceId!==rebuilt.instanceId)errs.push(`${label}: instance identity ${stored.instanceId} != rebuilt ${rebuilt.instanceId}.`);
  if(stored.pathId!==rebuilt.pathId)errs.push(`${label}: path identity mismatch.`);
  if(!Array.isArray(stored.matrix)||stored.matrix.length!==6||stored.matrix.some((v,i)=>!numEq(v,rebuilt.matrix[i])))
    errs.push(`${label}: affine matrix does not match the ordinary project.`);
  if(stored.z!==rebuilt.z)errs.push(`${label}: layer z mismatch.`);
  if(!Array.isArray(stored.points)||stored.points.length!==48)errs.push(`${label}: must retain 48 parameter points.`);
  else for(let j=0;j<48;j++){
    const s=stored.points[j],r=rebuilt.points[j];
    if(!s||!numEq(s.x,r.x)||!numEq(s.y,r.y))errs.push(`${label} point ${j} position does not match the real affine curve (possible parameter correspondence swap).`);
    if(s.segmentId!==r.segmentId||s.root!==r.root||s.sampleJ!==r.sampleJ||!numEq(s.t,r.t)||!numEq(s.u,r.u))
      errs.push(`${label} point ${j} lineage/parameter identity changed.`);
  }
  return errs;
}

function mean(arr){let x=0,y=0,z=0;for(const p of arr){x+=p[0];y+=p[1];z+=p[2];}return[x/arr.length,y/arr.length,z/arr.length];}

export function parseBundle(textOrObj){
  const b=typeof textOrObj==='string'?JSON.parse(textOrObj):textOrObj;
  if(b?.format!==PROJECT_BUNDLE_FORMAT)throw Error(`Not a Curve Loom solid project bundle (expected ${PROJECT_BUNDLE_FORMAT}).`);
  if(!Array.isArray(b.entities)||b.entities.length!==2)throw Error('Solid project bundle must contain exactly the two entity records.');
  return b;
}
