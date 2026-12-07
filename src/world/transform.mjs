import {matrix} from './matrix.mjs';
export function transform(p,m){return[m[0]*p[0]+m[2]*p[1]+m[4],m[1]*p[0]+m[3]*p[1]+m[5]];}
export function controls(p,m){matrix(m);return p.map(q=>transform(q,m));}
export function worldPath(path,instance){if(path.id!==instance.path)throw Error('Instance/path mismatch.');return {...path,segments:path.segments.map(s=>({...s,p:controls(s.p,instance.matrix)}))};}
