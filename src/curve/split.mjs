import {parameter} from './evaluate.mjs';
const lerp=(a,b,t)=>a.map((v,k)=>v+(b[k]-v)*t);
export function split(p,t){parameter(t);if(t===0||t===1)throw Error('Split strictly inside the segment.');let a=lerp(p[0],p[1],t),b=lerp(p[1],p[2],t),c=lerp(p[2],p[3],t),d=lerp(a,b,t),e=lerp(b,c,t),f=lerp(d,e,t);return[[[...p[0]],a,d,f],[f,e,c,[...p[3]]]];}
export function section(p,start,end){parameter(start);parameter(end);if(start>=end)throw Error('Increasing source interval required.');let q=end===1?p:split(p,end)[0];return start===0?structuredClone(q):split(q,start/end)[1];}
