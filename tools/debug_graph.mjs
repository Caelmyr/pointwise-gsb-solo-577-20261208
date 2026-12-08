import { readFileSync } from 'node:fs';
import { decodePNG } from '/workspace/src/recon/png-decode.mjs';
import { zhangSuen, skeletonGraph, coverageField } from '/workspace/src/recon/extract.mjs';
const rgba = await decodePNG(readFileSync('/workspace/fixtures/sample-64.png'));
const W=64,H=64;
const mask=new Uint8Array(W*H);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x; if(rgba.data[i*4+3]>=8) mask[i]=1;}
// restrict to blue component seed
const seed=18*W+48;
const comp=new Uint8Array(W*H); const q=[seed]; comp[seed]=1; let h=0;
while(h<q.length){const i=q[h++];const x=i%W,y=(i/W)|0;for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){if(nx<0||ny<0||nx>=W||ny>=H)continue;const ni=ny*W+nx;if(!comp[ni]&&rgba.data[ni*4+3]>=8){comp[ni]=1;q.push(ni);}}}
const opacity=1;
const cov=coverageField(rgba,comp,opacity);
const bin=new Uint8Array(W*H); for(const i of q) bin[i]=cov[i]>=0.5?1:0;
const sk=zhangSuen(bin,W,H);
const g=skeletonGraph(sk,W,H);
console.log('clusters', g.clusters.map(c=>({point:c.point.map(v=>v.toFixed(2)), cells:c.cells.map(i=>[i%W,(i/W)|0])})));
console.log('endpoints', g.endpoints.map(i=>[i%W,(i/W)|0]));
console.log('edges', g.edges.length);
for(const e of g.edges){
  console.log(' edge fromCluster',e.fromCluster,'to',e.toCluster,'len',e.pixels.length,'path', e.pixels.map(i=>`${i%W},${(i/W)|0}`).join(' '));
}
