import {parameter} from './evaluate.mjs';
export function derivative(p,t){parameter(t);return[0,1].map(k=>3*((1-t)**2*(p[1][k]-p[0][k])+2*(1-t)*t*(p[2][k]-p[1][k])+t*t*(p[3][k]-p[2][k])));}
export function secondDerivative(p,t){parameter(t);return[0,1].map(k=>6*((1-t)*(p[2][k]-2*p[1][k]+p[0][k])+t*(p[3][k]-2*p[2][k]+p[1][k])));}
