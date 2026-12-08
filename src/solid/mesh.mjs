// Closed loft mesh with the fixed 9x48 ring topology mandated by the brief.
// Index layout: ring k point j -> 48*k+j (k=0..8, j=0..47);
// vertex 432 = bottom cap arithmetic mean; vertex 433 = top cap mean.
import {RING_COUNT,PORT_SAMPLES,TOP_Z,EPS} from './ports.mjs';

export const SIDE_FACE_COUNT = (RING_COUNT-1)*PORT_SAMPLES*2; // 768
export const CAP_FACE_COUNT = PORT_SAMPLES*2;                 // 96
export const FACE_COUNT = SIDE_FACE_COUNT+CAP_FACE_COUNT;    // 864
export const VERTEX_COUNT = RING_COUNT*PORT_SAMPLES+2;       // 434

export function ringZ(k){return TOP_Z*k/(RING_COUNT-1);}     // z=3k/8

// Build canonical faces. Side order is exactly the brief's fixed connection:
//   a=48k+j, b=48k+(j+1)%48, c=48(k+1)+j, d=48(k+1)+(j+1)%48
//   [a,b,c], [b,d,c]
// Cap fans use a coherent convention for CCW xy rings (bottom reversed, top
// forward); global orientation is settled afterwards by signed volume.
export function buildFaces(){
  const faces=[];
  for(let k=0;k<RING_COUNT-1;k++){
    for(let j=0;j<PORT_SAMPLES;j++){
      const jn=(j+1)%PORT_SAMPLES;
      const a=PORT_SAMPLES*k+j,b=PORT_SAMPLES*k+jn;
      const c=PORT_SAMPLES*(k+1)+j,d=PORT_SAMPLES*(k+1)+jn;
      faces.push({v:[a,b,c],kind:'side',strip:k,j});
      faces.push({v:[b,d,c],kind:'side',strip:k,j});
    }
  }
  const cb=RING_COUNT*PORT_SAMPLES,ct=cb+1;
  for(let j=0;j<PORT_SAMPLES;j++){
    const jn=(j+1)%PORT_SAMPLES;
    faces.push({v:[cb,jn,j],kind:'cap-bottom',j});
    faces.push({v:[ct,PORT_SAMPLES*(RING_COUNT-1)+j,PORT_SAMPLES*(RING_COUNT-1)+jn],kind:'cap-top',j});
  }
  if(faces.length!==FACE_COUNT)throw Error('Internal face count mismatch.');
  return faces;
}

export function ringVertices(rings){
  if(rings.length!==RING_COUNT)throw Error('Need 9 rings.');
  const vertices=[];
  for(let k=0;k<RING_COUNT;k++){
    const ring=rings[k];
    if(ring.length!==PORT_SAMPLES)throw Error('Each ring needs 48 points.');
    for(let j=0;j<PORT_SAMPLES;j++){
      const p=ring[j];
      if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))throw Error('Non-finite ring vertex.');
      vertices.push([p[0],p[1],p[2]]);
    }
  }
  const mean=(k)=>{
    let x=0,y=0,z=0;
    for(let j=0;j<PORT_SAMPLES;j++){const p=vertices[PORT_SAMPLES*k+j];x+=p[0];y+=p[1];z+=p[2];}
    return[x/PORT_SAMPLES,y/PORT_SAMPLES,z/PORT_SAMPLES];
  };
  vertices.push(mean(0),mean(RING_COUNT-1));
  return vertices;
}

export function triangleArea(a,b,c){
  const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
  const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
  const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx;
  return 0.5*Math.hypot(cx,cy,cz);
}

// sum(dot(a, cross(b,c))/6) over oriented triangles — the mandated volume rule.
export function signedVolume(vertices,faces){
  let v=0;
  for(const f of faces){
    const a=vertices[f[0]],b=vertices[f[1]],c=vertices[f[2]];
    if(!a||!b||!c)throw Error('Face references missing vertex.');
    v+=(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
  }
  return v;
}

export function sideWallArea(vertices,faces){
  let w=0;
  for(let i=0;i<SIDE_FACE_COUNT;i++){
    const [a,b,c]=faces[i].v??faces[i];
    w+=triangleArea(vertices[a],vertices[b],vertices[c]);
  }
  return w;
}

// Every undirected real edge must occur exactly twice (closed manifold).
export function checkEdgePairing(faces){
  const edges=new Map();
  for(const f of faces){
    const v=f.v??f;
    for(let e=0;e<3;e++){
      const x=v[e],y=v[(e+1)%3];
      const key=x<y?`${x}_${y}`:`${y}_${x}`;
      const rec=edges.get(key)??{count:0,a:x,b:y};
      rec.count++;edges.set(key,rec);
    }
  }
  const bad=[...edges.values()].filter(e=>e.count!==2);
  return{edges:edges.size,bad};
}

export function faceQuality(vertices,faces){
  let zero=0,nonFinite=0,minArea=Infinity;
  for(const f of faces){
    const v=f.v??f;
    const a=vertices[v[0]],b=vertices[v[1]],c=vertices[v[2]];
    if(![...a,...b,...c].every(Number.isFinite)){nonFinite++;continue;}
    const ar=triangleArea(a,b,c);
    if(!Number.isFinite(ar))nonFinite++;
    if(ar<=1e-12)zero++;
    minArea=Math.min(minArea,ar);
  }
  return{zero,nonFinite,minArea};
}

// Assemble the deliverable mesh. Orientation is settled globally: build the
// canonical winding, measure signed volume, and reverse every face once if
// needed so the actual oriented mesh has positive directed volume.
export function assembleMesh(rings,{id='solid',strategy=''}={}){
  const vertices=ringVertices(rings);
  const canonical=buildFaces();
  const rawVol=signedVolume(vertices,canonical.map(f=>f.v));
  if(!Number.isFinite(rawVol))throw Error('Non-finite directed volume.');
  const flip=rawVol<0;
  const orientedFaces=canonical.map(f=>({
    kind:f.kind,strip:f.strip,j:f.j,
    v:flip?[f.v[0],f.v[2],f.v[1]]:[...f.v]
  }));
  const volume=signedVolume(vertices,orientedFaces.map(f=>f.v));
  const wall=sideWallArea(vertices,canonical); // area invariant to winding
  const pairing=checkEdgePairing(canonical);
  const quality=faceQuality(vertices,orientedFaces);
  if(pairing.bad.length)throw Error(`Closed-edge check failed: ${pairing.bad.length} edges not paired twice.`);
  if(quality.nonFinite||quality.zero)throw Error(`Degenerate faces: ${quality.zero} zero-area, ${quality.nonFinite} non-finite.`);
  if(!(volume>EPS))throw Error('Directed volume is not positive after global orientation.');
  return{
    id,strategy,
    vertices,                       // 434 [x,y,z] mm
    faces:orientedFaces,            // 864 final oriented records (kind/tagged)
    canonicalFaces:canonical,       // exact brief template winding
    windingFlip:flip,
    metrics:{volume,wall,faces:orientedFaces.length,vertices:vertices.length,edges:pairing.edges,minFaceArea:quality.minArea},
    pairing
  };
}

export const DEFAULT_LIMITS=Object.freeze({minVolume:12,maxWall:37,maxFaces:864});

export function evaluateLimits(m,limits=DEFAULT_LIMITS){
  const l={...DEFAULT_LIMITS,...limits};
  const mm=m.metrics??m;
  const volumeOk=mm.volume>=l.minVolume-EPS;
  const wallOk=mm.wall<=l.maxWall+EPS;
  const facesOk=mm.faces<=l.maxFaces;
  return{ok:volumeOk&&wallOk&&facesOk,volumeOk,wallOk,facesOk,limits:l};
}
