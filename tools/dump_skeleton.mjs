import { readFileSync } from 'node:fs';
import { decodePNG } from '/workspace/src/recon/png-decode.mjs';
import { extractObjects } from '/workspace/src/recon/extract.mjs';
// Re-implement access to internals via a small copy of zhangSuen by importing? Not exported.
// Instead dump coverage mask and a JS Zhang-Suen through dynamic import of module internals is impossible;
// replicate quick skeleton here for diagnostics.
const rgba = await decodePNG(readFileSync('/workspace/fixtures/sample-64.png'));
const W = rgba.width, H = rgba.height, d = rgba.data;
const bin = new Uint8Array(W*H);
for (let y=0;y<H;y++) for(let x=0;x<W;x++){ const i=y*W+x; if(d[i*4+3]>128 && d[i*4+2]>140 && d[i*4+2]>d[i*4]+40) bin[i]=1; }
function zs(bin){
  const img=Uint8Array.from(bin); let changed=true, guard=0;
  const at=(x,y)=>(x<0||y<0||x>=W||y>=H?0:img[y*W+x]);
  while(changed&&guard++<200){ changed=false;
    for(const step of [0,1]){ const remove=[];
      for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){ const i=y*W+x; if(!img[i])continue;
        const P=[at(x,y-1),at(x+1,y-1),at(x+1,y),at(x+1,y+1),at(x,y+1),at(x-1,y+1),at(x-1,y),at(x-1,y-1)];
        const B=P.reduce((a,b)=>a+b,0); if(B<2||B>6)continue;
        let A=0; for(let k=0;k<8;k++) if(P[k]===0&&P[(k+1)%8]===1)A++;
        if(A!==1)continue;
        if(step===0){if(P[0]*P[2]*P[4]||P[2]*P[4]*P[6])continue;} else {if(P[0]*P[2]*P[6]||P[0]*P[4]*P[6])continue;}
        remove.push(i);
      }
      for(const i of remove)img[i]=0; if(remove.length)changed=true;
    }
  }
  return img;
}
const sk=zs(bin);
for(let y=0;y<H;y++){
  let row='';
  for(let x=0;x<W;x++){
    const i=y*W+x;
    if(!sk[i]){ row += bin[i]?'·':' '; continue; }
    let deg=0; for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<W&&ny<H&&sk[ny*W+nx])deg++;}
    row += deg>=3?'J':deg===1?'E':'#';
  }
  if(row.trim()) console.log(String(y).padStart(2), row);
}
