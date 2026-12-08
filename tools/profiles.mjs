import { readFileSync } from 'node:fs';
import { decodePNG } from '/workspace/src/recon/png-decode.mjs';
const rgba = await decodePNG(readFileSync('/workspace/fixtures/sample-64.png'));
const W=64,H=64,d=rgba.data;
const alpha=(x,y)=>d[(y*W+x)*4+3];
console.log('Coverage profile along vertical line x=48 (world), pixels column 47/48/49 alpha:');
for(let y=0;y<38;y++) console.log('yidx',String(y).padStart(2),'center',(y+0.5).toFixed(1), 'a46',alpha(46,y),'a47',alpha(47,y),'a48',alpha(48,y),'a49',alpha(49,y),'a50',alpha(50,y));
console.log('\nHorizontal profile y=17/18/19:');
for(let x=34;x<62;x++) console.log('xidx',String(x).padStart(2),'center',(x+0.5).toFixed(1),'a16',alpha(x,16),'a17',alpha(x,17),'a18',alpha(x,18),'a19',alpha(x,19),'a20',alpha(x,20));
