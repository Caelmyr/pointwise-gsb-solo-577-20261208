// Solid transition workshop — native geometry kernel (no framework, no deps).
// Port extraction: 4 segments x 12 samples (t=j/12, j=0..11) = 48 points per
// port, preserving segment/lineage parameters and instance identity.
import {evaluate} from '../curve/evaluate.mjs';
import {transform} from '../world/transform.mjs';

export const PORT_SAMPLES = 48;          // 4 segments * 12 samples
export const SAMPLES_PER_SEGMENT = 12;
export const RING_COUNT = 9;             // z = TOP_Z * k / 8
export const LAYER_DIVISIONS = 8;
export const BOTTOM_Z = 0;
export const TOP_Z = 3;                  // 1 world unit == 1 mm at this station
export const EPS = 1e-9;                 // coordinate / qualification tolerance
export const PLANE_EPS = 1e-10;          // exact-layer vertex-on-plane rule

export function finitePoint(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);}

// Select the scoped pair: exactly two visible instances of one closed 4-cubic
// source path, in document instance order. First -> z=0, second -> z=3.
export function selectPortPair(doc){
  if(!doc||!Array.isArray(doc.paths)||!Array.isArray(doc.instances))throw Error('Solid workshop needs a Curve Loom document.');
  const eligible=[];
  for(const inst of doc.instances){
    if(inst.visible===false)continue;
    const path=doc.paths.find(p=>p.id===inst.path);
    if(!path||path.closed!==true)continue;
    if(path.segments.length!==4)continue;
    if(!path.segments.every(s=>Array.isArray(s.p)&&s.p.length===4&&s.p.every(finitePoint)))continue;
    eligible.push({inst,path});
  }
  const groups=new Map();
  for(const e of eligible){const list=groups.get(e.path.id)??[];list.push(e);groups.set(e.path.id,list);}
  const pairs=[...groups.values()].filter(g=>g.length===2);
  if(pairs.length===0){
    if(eligible.length===0)throw Error('No two visible closed four-segment source ports found. Load “Closed loop”, apply the two matrices and New instance first.');
    throw Error(`Solid scope requires exactly two same-source visible ports (found ${eligible.length} eligible); add the matching instance.`);
  }
  if(pairs.length>1)throw Error('More than one eligible same-source port pair; the solid entry uses the ordinary project with exactly the mandated pair.');
  const [first,second]=pairs[0];
  if(first.inst.id===second.inst.id)throw Error('Port pair must be two distinct instances.');
  return{first,second};
}

// Evaluate one port's real affine curve at the mandated 48 parameter sites.
export function samplePort({inst,path},z){
  if(z!==BOTTOM_Z&&z!==TOP_Z)throw Error('Port layer z must be 0 or 3.');
  const points=[];
  for(let s=0;s<path.segments.length;s++){
    const seg=path.segments[s];
    const [r0,r1]=seg.lineage.range;
    for(let j=0;j<SAMPLES_PER_SEGMENT;j++){
      const t=j/SAMPLES_PER_SEGMENT;          // j=0..11, never t=1 here
      const local=evaluate(seg.p,t);
      const world=transform(local,inst.matrix);
      if(![...world,z].every(Number.isFinite))throw Error('Non-finite port coordinate.');
      points.push({
        index:s*SAMPLES_PER_SEGMENT+j,
        x:world[0],y:world[1],z,
        instanceId:inst.id,
        pathId:path.id,
        segmentId:seg.id,
        segIndex:s,
        sampleJ:j,
        t,                                         // parameter inside the stored segment
        root:seg.lineage.root,
        range:[r0,r1],
        u:r0+(r1-r0)*t                            // original root parameter identity
      });
    }
  }
  if(points.length!==PORT_SAMPLES)throw Error('Port must yield exactly 48 samples.');
  return{z,instanceId:inst.id,pathId:path.id,matrix:[...inst.matrix],pathName:path.name,points};
}

export function portXY(port){return port.points.map(p=>[p.x,p.y]);}

// Signed shoelace area of the 48-point port polygon (xy plane, z up).
export function signedAreaXY(xy){
  let s=0;
  for(let j=0;j<xy.length;j++){const p=xy[j],q=xy[(j+1)%xy.length];s+=p[0]*q[1]-q[0]*p[1];}
  return s/2;
}

export function centroidXY(xy){
  let x=0,y=0;for(const p of xy){x+=p[0];y+=p[1];}
  return[x/xy.length,y/xy.length];
}

// Strict simple-polygon test (non-adjacent edges must not cross).
export function isSimplePolygon(xy){
  const n=xy.length;
  const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const onSeg=(a,b,p)=>Math.abs(orient(a,b,p))<=EPS&&p[0]>=Math.min(a[0],b[0])-EPS&&p[0]<=Math.max(a[0],b[0])+EPS&&p[1]>=Math.min(a[1],b[1])-EPS&&p[1]<=Math.max(a[1],b[1])+EPS;
  for(let i=0;i<n;i++){
    const a=xy[i],b=xy[(i+1)%n];
    if(Math.hypot(b[0]-a[0],b[1]-a[1])<=EPS)return false; // zero-length ring edge
    for(let k=i+1;k<n;k++){
      if(k===i+1||(i===0&&k===n-1))continue; // adjacent edges share a vertex
      const c=xy[k],d=xy[(k+1)%n];
      const o1=orient(a,b,c),o2=orient(a,b,d),o3=orient(c,d,a),o4=orient(c,d,b);
      if(((o1>EPS&&o2<-EPS)||(o1<-EPS&&o2>EPS))&&((o3>EPS&&o4<-EPS)||(o3<-EPS&&o4>EPS)))return false;
      if(onSeg(a,b,c)||onSeg(a,b,d)||onSeg(c,d,a)||onSeg(c,d,b))return false;
    }
  }
  return true;
}

// Chirality / scope gate. Both ports must share the same xy handedness so the
// fixed parameter correspondence forms a non-folding loft. Opposite signs
// mean one end is mirrored under the same parameters -> out of scope.
export function assessPorts(bottom,top){
  const ab=signedAreaXY(portXY(bottom)),at=signedAreaXY(portXY(top));
  if(!Number.isFinite(ab)||!Number.isFinite(at)||Math.abs(ab)<=EPS||Math.abs(at)<=EPS)
    throw Error('Port is degenerate (zero effective area); cannot form the scoped solid.');
  if(!isSimplePolygon(portXY(bottom))||!isSimplePolygon(portXY(top)))
    throw Error('A port polygon is self-intersecting or has a zero edge; this scope only covers simple closed ports.');
  const sb=Math.sign(ab),st=Math.sign(at);
  if(sb!==st)
    throw Error('The two ports have opposite chirality under the same original parameters (one end is mirrored). A non-folding same-parameter transition is out of scope; the previous valid piece is retained.');
  return{areaBottom:ab,areaTop:at,handedness:sb,sameHandedness:true,flip:false};
}
