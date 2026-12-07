export function parameter(t){if(!Number.isFinite(t)||t<0||t>1)throw Error('Curve parameter must be between zero and one.');return t;}
export function evaluate(p,t){parameter(t);const s=1-t,w=[s*s*s,3*s*s*t,3*s*t*t,t*t*t];return [0,1].map(k=>p.reduce((v,q,i)=>v+w[i]*q[k],0));}
export function coefficients(p,k){return[p[0][k],3*(p[1][k]-p[0][k]),3*(p[2][k]-2*p[1][k]+p[0][k]),p[3][k]-3*p[2][k]+3*p[1][k]-p[0][k]];}
