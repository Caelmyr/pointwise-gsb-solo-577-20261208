import {derivative} from './derivative.mjs';import {parameter} from './evaluate.mjs';import {integrate} from './quadrature.mjs';
export function length(p,t=1){parameter(t);return integrate(u=>Math.hypot(...derivative(p,u)),0,t);}
export function atLength(p,d){let total=length(p);if(!Number.isFinite(d)||d<0||d>total+1e-7)throw Error('Distance lies outside the curve.');if(d<=0)return 0;if(d>=total)return 1;let a=0,b=1;for(let i=0;i<44;i++){let t=(a+b)/2;if(length(p,t)<d)a=t;else b=t}return(a+b)/2;}
