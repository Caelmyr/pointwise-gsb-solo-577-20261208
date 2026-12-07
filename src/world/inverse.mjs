import {matrix} from './matrix.mjs';import {transform} from './transform.mjs';
export function inverse(m){matrix(m);let d=m[0]*m[3]-m[1]*m[2];return[m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d];}
export function localPoint(p,m){return transform(p,inverse(m));}
