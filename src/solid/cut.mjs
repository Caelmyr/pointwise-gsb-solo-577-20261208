// Physical cut gauge: slice the ACTUAL triangle mesh at z in (0,3) with the
// mandated consistent layering rule, stitch real triangle intersections into
// closed loops, and answer point-inside / nearest-distance queries.
import {PLANE_EPS,EPS,TOP_Z} from './ports.mjs';

function keyPoint(p){return `${p[0].toFixed(12)}|${p[1].toFixed(12)}`;}

// Intersect one triangle with the plane using the low/on -> strict-upper rule.
function triangleHits(triVerts,zcut){
  const hits=[];
  const onPlane=p=>Math.abs(p[2]-zcut)<=PLANE_EPS;
  const lowSide=p=>p[2]<=zcut+PLANE_EPS;          // below or on the plane
  const strictUp=p=>p[2]>zcut+PLANE_EPS;
  const edgeHit=(p,q)=>{
    // exactly one endpoint is low/on and the other strictly above
    const pLow=lowSide(p),qLow=lowSide(q);
    if(pLow===qLow)return null;
    const lo=pLow?p:q,hi=pLow?q:p;
    if(!strictUp(hi))return null;
    if(onPlane(lo))return[lo[0],lo[1],zcut];      // vertex treated as on plane
    const den=hi[2]-lo[2];
    if(Math.abs(den)<1e-15)return null;
    const t=(zcut-lo[2])/den;
    return[lo[0]+(hi[0]-lo[0])*t,lo[1]+(hi[1]-lo[1])*t,zcut];
  };
  for(let e=0;e<3;e++){
    const h=edgeHit(triVerts[e],triVerts[(e+1)%3]);
    if(h)hits.push(h);
  }
  // Deduplicate coincident hits within the same triangle (on-plane vertex case).
  const uniq=[];
  for(const h of hits){
    if(!uniq.some(u=>Math.hypot(u[0]-h[0],u[1]-h[1])<=EPS))uniq.push(h);
  }
  return uniq;
}

function sameSegment(s,t){
  const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  return (d(s[0],t[0])<=EPS&&d(s[1],t[1])<=EPS)||
         (d(s[0],t[1])<=EPS&&d(s[1],t[0])<=EPS);
}

// Cut a mesh (assembleMesh output or raw {vertices,faces:[indices...]}).
export function cutMesh(mesh,zcut){
  const z=Number(zcut);
  if(!Number.isFinite(z)||z<=0||z>=TOP_Z)
    throw Error('Cut height must be strictly between z=0 and z=3 mm; the end caps at z=0 and z=3 are not gauge inputs.');
  const vertices=mesh.vertices;
  const faceList=mesh.faces.map(f=>Array.isArray(f)?f:f.v);
  const raw=[];
  for(const f of faceList){
    const tv=[vertices[f[0]],vertices[f[1]],vertices[f[2]]];
    const hits=triangleHits(tv,z);
    if(hits.length===2){
      const a=hits[0],b=hits[1];
      if(Math.hypot(a[0]-b[0],a[1]-b[1])>1e-12)raw.push([a,b]);
    }
  }
  // Same undirected intersection line counts once.
  const segments=[];
  for(const s of raw){
    if(!segments.some(t=>sameSegment(s,t)))segments.push(s);
  }
  // Merge endpoints that coincide (shared edge crossings / exact layer vertices).
  const nodes=[];
  const nodeOf=p=>{
    for(let i=0;i<nodes.length;i++)if(Math.hypot(nodes[i][0]-p[0],nodes[i][1]-p[1])<=EPS)return i;
    nodes.push([p[0],p[1]]);return nodes.length-1;
  };
  const edges=segments.map(s=>({a:nodeOf(s[0]),b:nodeOf(s[1]),p0:s[0],p1:s[1]}));
  const adj=new Map();
  for(let i=0;i<edges.length;i++){
    for(const n of [edges[i].a,edges[i].b]){
      const list=adj.get(n)??[];list.push(i);adj.set(n,list);
    }
  }
  // Walk cycles. Our scope guarantees one simple closed loop; still return all.
  const used=new Array(edges.length).fill(false);
  const loops=[];
  for(let i=0;i<edges.length;i++){
    if(used[i])continue;
    const loopPts=[];
    let edgeIdx=i,fromNode=edges[i].a;
    const startNode=fromNode;
    let guard=0;
    while(edgeIdx!==-1&&guard++<=edges.length+2){
      const e=edges[edgeIdx];used[edgeIdx]=true;
      const nextNode=e.a===fromNode?e.b:e.a;
      loopPts.push(nodes[fromNode]);
      fromNode=nextNode;
      if(fromNode===startNode)break;
      const candidates=adj.get(fromNode)??[];
      edgeIdx=candidates.find(ei=>!used[ei])??-1;
      if(edgeIdx===-1)break;
    }
    if(loopPts.length>=3)loops.push(loopPts);
  }
  const loopsOut=loops.map(loop=>{
    const area=Math.abs(shoelace(loop));
    return{points:loop.map(p=>[p[0],p[1]]),area};
  });
  if(loopsOut.length!==1)
    throw Error(`Expected one simple closed section loop at z=${z}, found ${loopsOut.length}; this scope only supports the single simple cut of the generated shell.`);
  const loop=loopsOut[0];
  return{
    z,
    segmentCount:segments.length,   // real triangle intersection pieces after dedup
    rawSegmentCount:raw.length,
    loop:loop.points,
    area:loop.area,
    segments
  };
}

export function shoelace(pts){
  let s=0;for(let i=0;i<pts.length;i++){const p=pts[i],q=pts[(i+1)%pts.length];s+=p[0]*q[1]-q[0]*p[1];}
  return s/2;
}

function distPointSegment(p,a,b){
  const vx=b[0]-a[0],vy=b[1]-a[1],wx=p[0]-a[0],wy=p[1]-a[1];
  const L2=vx*vx+vy*vy;
  let t=L2>0?(wx*vx+wy*vy)/L2:0;t=Math.max(0,Math.min(1,t));
  const qx=a[0]+t*vx,qy=a[1]+t*vy;
  return Math.hypot(p[0]-qx,p[1]-qy);
}

export function distanceToLoop(p,loop){
  let d=Infinity;
  for(let i=0;i<loop.length;i++)d=Math.min(d,distPointSegment(p,loop[i],loop[(i+1)%loop.length]));
  return d;
}

// Real closed-loop test: boundary within 1e-9 counts as inside; otherwise
// even-odd ray casting against the actual cut polyline (never the bbox).
export function queryGauge(p,cut){
  const pt=[Number(p[0]),Number(p[1])];
  if(!pt.every(Number.isFinite))throw Error('Gauge point must be two finite numbers.');
  const d=distanceToLoop(pt,cut.loop);
  const boundary=d<=EPS;
  let inside=false;
  if(!boundary){
    let insideCount=0;
    const loop=cut.loop;
    for(let i=0;i<loop.length;i++){
      const a=loop[i],b=loop[(i+1)%loop.length];
      if((a[1]>pt[1])!==(b[1]>pt[1])){
        const xCross=a[0]+(pt[1]-a[1])*(b[0]-a[0])/(b[1]-a[1]);
        if(xCross>pt[0])insideCount++;
      }
    }
    inside=insideCount%2===1;
  }
  return{x:pt[0],y:pt[1],distance:d,boundary,inside:boundary||inside,rule:boundary?'boundary<=1e-9':'ray-cast on real section loop'};
}
