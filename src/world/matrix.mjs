export function matrix(m){if(!Array.isArray(m)||m.length!==6||m.some(x=>!Number.isFinite(x)||Math.abs(x)>100000)||Math.abs(m[0]*m[3]-m[1]*m[2])<1e-10)throw Error('Use a finite nonsingular affine transform.');return [...m];}
export function compose(a,b){return matrix([a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]);}
export function affine({x=0,y=0,angle=0,sx=1,sy=1}){let r=angle*Math.PI/180,c=Math.cos(r),s=Math.sin(r);return matrix([c*sx,s*sx,-s*sy,c*sy,x,y]);}
