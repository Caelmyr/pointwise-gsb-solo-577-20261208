// Fully independent audit of the shipped deliverables — does NOT import the
// Curve Loom solid kernel. Reads only deliverables/*.json and *.svg and
// re-derives volume, side-wall area, the z=1.3125 triangle cut loop, the
// mandated point verdict and SVG/loop agreement.
// Run: node tools/independent-audit.mjs
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const D=join(dirname(fileURLToPath(import.meta.url)),'..','deliverables');
const A=JSON.parse(readFileSync(join(D,'solid-adopted.json'),'utf8'));
const C=JSON.parse(readFileSync(join(D,'solid-comparison.json'),'utf8'));
const Z=1.3125,P=[1.35,1.05],EPS=1e-9;
const out=[];const log=(...a)=>{const s=a.join(' ');console.log(s);out.push(s);};

function vol(rec){let v=0;for(const f of rec.mesh.faces){const a=rec.mesh.vertices[f[0]],b=rec.mesh.vertices[f[1]],c=rec.mesh.vertices[f[2]];v+=(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;}return v;}
function wall(rec){let w=0;for(let i=0;i<768;i++){const f=rec.mesh.faces[i],a=rec.mesh.vertices[f[0]],b=rec.mesh.vertices[f[1]],c=rec.mesh.vertices[f[2]];const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];const cr=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];w+=0.5*Math.hypot(...cr);}return w;}
function independentCut(rec,z){
  const V=rec.mesh.vertices,segs=[];
  const hit=(p,q)=>{if((p[2]-z)*(q[2]-z)>0)return null;if(Math.abs(p[2]-z)<=1e-10&&Math.abs(q[2]-z)<=1e-10)return null;const t=(z-p[2])/(q[2]-p[2]);if(!Number.isFinite(t))return null;return[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];};
  for(const f of rec.mesh.faces){const tv=[V[f[0]],V[f[1]],V[f[2]]],hits=[];for(let e=0;e<3;e++){const h=hit(tv[e],tv[(e+1)%3]);if(h)hits.push(h);}const uniq=hits.filter((h,i)=>!hits.some((g,j)=>j<i&&Math.hypot(h[0]-g[0],h[1]-g[1])<1e-9));if(uniq.length===2&&Math.hypot(uniq[0][0]-uniq[1][0],uniq[0][1]-uniq[1][1])>1e-12)segs.push(uniq);}
  const key=p=>p[0].toFixed(9)+','+p[1].toFixed(9);const adj=new Map();
  segs.forEach((s,i)=>{for(const p of s){const k=key(p);if(!adj.has(k))adj.set(k,[]);adj.get(k).push(i);}});
  const used=new Set(),loops=[];
  for(let i=0;i<segs.length;i++){if(used.has(i))continue;const pts=[];let si=i,cur=key(segs[i][0]),start=cur,guard=0;
    while(si!=null&&guard++<segs.length+5){used.add(si);const s=segs[si],k0=key(s[0]),k1=key(s[1]),nk=k0===cur?k1:k0;pts.push(cur.split(',').map(Number));cur=nk;if(cur===start)break;si=(adj.get(cur)||[]).find(x=>!used.has(x))??null;}
    loops.push(pts);}
  return{segs:segs.length,loops};
}
function inside(poly,p){let ins=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[j],b=poly[i];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])ins=!ins;}return ins;}
function distSeg(p,a,b){const vx=b[0]-a[0],vy=b[1]-a[1],wx=p[0]-a[0],wy=p[1]-a[1];const L=vx*vx+vy*vy;let t=L?(wx*vx+wy*vy)/L:0;t=Math.max(0,Math.min(1,t));return Math.hypot(p[0]-(a[0]+t*vx),p[1]-(a[1]+t*vy));}
function distLoop(p,poly){let d=Infinity;for(let i=0;i<poly.length;i++)d=Math.min(d,distSeg(p,poly[i],poly[(i+1)%poly.length]));return d;}
function parseSVGPath(text){const d=text.match(/<path[^>]*data-role="section"[^>]*d="([^"]+)"/)[1];const nums=d.match(/-?\d+\.?\d*(?:e[-+]?\d+)?/gi).map(Number);const pts=[];for(let i=0;i<nums.length;i+=2)pts.push([nums[i],nums[i+1]]);return{z:Number(text.match(/data-cut-z="([^"]+)"/)[1]),unit:text.match(/data-unit="([^"]+)"/)[1],pts};}

let fail=0;
for(const[name,rec,svgFile,expectIn]of[['adopted',A,'gauge-adopted-z1.3125.svg',true],['comparison',C,'gauge-comparison-z1.3125.svg',false]]){
  const V=vol(rec),W=wall(rec),cut=independentCut(rec,Z),loop=cut.loops.sort((a,b)=>b.length-a.length)[0];
  const inPoly=inside(loop,P),d=distLoop(P,loop);
  const svg=readFileSync(join(D,svgFile),'utf8'),sp=parseSVGPath(svg);
  const svgIn=inside(sp.pts,P),svgDist=distLoop(P,sp.pts);
  let cyclic=false;
  if(sp.pts.length===loop.length)for(const rev of[false,true])for(let sh=0;sh<loop.length;sh++){let ok=true;for(let i=0;i<loop.length;i++){const q=loop[(rev?loop.length-1-i+sh:i+sh+loop.length)%loop.length];if(Math.abs(q[0]-sp.pts[i][0])>1e-8||Math.abs(q[1]-sp.pts[i][1])>1e-8){ok=false;break;}}if(ok){cyclic=true;break;}if(cyclic)break;}
  log(`${name}: V=${V.toFixed(6)} (record ${rec.mesh.metrics.volume.toFixed(6)}) W=${W.toFixed(6)} (record ${rec.mesh.metrics.wall.toFixed(6)})`);
  log(`  independent cut rawSegs=${cut.segs} loops=${cut.loops.length} mainLoopPts=${loop.length} P inside=${inPoly} (expect ${expectIn}) d=${d.toFixed(6)}`);
  log(`  SVG z=${sp.z} unit=${sp.unit} pts=${sp.pts.length} P inside=${svgIn} d=${svgDist.toFixed(6)} svgMatchesIndependentLoop=${cyclic}`);
  if(Math.abs(V-rec.mesh.metrics.volume)>1e-9||Math.abs(W-rec.mesh.metrics.wall)>1e-9){log('  FAIL metric mismatch');fail++;}
  if(inPoly!==expectIn){log('  FAIL in/out expectation');fail++;}
  if(svgIn!==expectIn||!cyclic||sp.z!==Z||sp.unit!=='mm'){log('  FAIL svg cross-check');fail++;}
  if(V<12-EPS||W>37+EPS||rec.mesh.faces.length!==864){log('  FAIL limits/topology');fail++;}
}
const B=JSON.parse(readFileSync(join(D,'bad-correspondence.json'),'utf8'));
log(`bad-correspondence independent V=${vol(B).toFixed(6)} W=${wall(B).toFixed(6)}`);
if(vol(B)>=12){log('FAIL bad volume');fail++;}
log(fail===0?'INDEPENDENT AUDIT PASSED':'INDEPENDENT AUDIT FAILED ('+fail+')');
writeFileSync(join(D,'independent-audit.txt'),out.join('\n')+'\n');
process.exit(fail?1:0);
