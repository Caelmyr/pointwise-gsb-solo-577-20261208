// Native canvas renderers for the solid workshop: a fixed orthographic oblique
// projection of the real triangle mesh (no camera library / renderer) and the
// 2D physical gauge canvas with exact mm<->pixel mapping for click picking.

// ---- 3D fixed projection ---------------------------------------------------
const SX=[1,-0.42,0];                 // screen-x basis in world (x,y,z)
const SY=[0.26,0.20,-1.08];           // screen-y basis (z rises on screen)
const VIEW=[0.47,1.02,0.36];          // painter depth direction

export function project3(p,fit){
  const x=p[0],y=p[1],z=p[2];
  const px=x*SX[0]+y*SX[1]+z*SX[2];
  const py=x*SY[0]+y*SY[1]+z*SY[2];
  return[fit.ox+px*fit.scale,fit.oy+py*fit.scale];
}

export function solidFit(vertices,W,H,pad=46){
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const p of vertices){
    const px=p[0]*SX[0]+p[1]*SX[1]+p[2]*SX[2];
    const py=p[0]*SY[0]+p[1]*SY[1]+p[2]*SY[2];
    minX=Math.min(minX,px);maxX=Math.max(maxX,px);minY=Math.min(minY,py);maxY=Math.max(maxY,py);
  }
  const bw=Math.max(1e-6,maxX-minX),bh=Math.max(1e-6,maxY-minY);
  const scale=Math.min((W-2*pad)/bw,(H-2*pad)/bh);
  return{scale,ox:W/2-(minX+maxX)/2*scale,oy:H/2-(minY+maxY)/2*scale};
}

function normal(a,b,c){
  const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
  const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  const n=Math.hypot(nx,ny,nz)||1;
  return[nx/n,ny/n,nz/n];
}

export function drawSolidPreview(ctx,mesh,opts={}){
  const W=ctx.canvas.width,H=ctx.canvas.height;
  ctx.clearRect(0,0,W,H);
  ctx.fillStyle='#fbfcfe';ctx.fillRect(0,0,W,H);
  const fit=solidFit(mesh.vertices,W,H);
  const faces=mesh.faces.map(f=>Array.isArray(f)?f:f.v);
  const light=[-0.35,-0.55,0.76];const ll=Math.hypot(...light);light.forEach((_,i)=>light[i]/=ll);
  const drawList=faces.map((v,idx)=>{
    const a=mesh.vertices[v[0]],b=mesh.vertices[v[1]],c=mesh.vertices[v[2]];
    const depth=(a[0]+b[0]+c[0])/3*VIEW[0]+(a[1]+b[1]+c[1])/3*VIEW[1]+(a[2]+b[2]+c[2])/3*VIEW[2];
    const n=normal(a,b,c);
    const diff=Math.max(0,n[0]*light[0]+n[1]*light[1]+n[2]*light[2]);
    const shade=0.40+0.60*diff;
    const meta=mesh.faces[idx];const kind=Array.isArray(meta)?'side':meta.kind;
    return{v,depth,shade,kind};
  }).sort((p,q)=>q.depth-p.depth); // far (large depth along view) first
  for(const f of drawList){
    const pts=f.v.map(i=>project3(mesh.vertices[i],fit));
    const base=f.kind==='cap-bottom'?[96,128,196]:f.kind==='cap-top'?[74,110,190]:[48,95,209];
    const r=Math.round(base[0]*f.shade+30*(1-f.shade));
    const g=Math.round(base[1]*f.shade+34*(1-f.shade));
    const b=Math.round(base[2]*f.shade+40*(1-f.shade));
    ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);ctx.lineTo(pts[1][0],pts[1][1]);ctx.lineTo(pts[2][0],pts[2][1]);ctx.closePath();
    ctx.fillStyle=`rgb(${r},${g},${b})`;ctx.fill();
    ctx.strokeStyle='rgba(28,43,69,0.28)';ctx.lineWidth=0.7;ctx.stroke();
  }
  // Highlight the two strict end ports (rings 0 and 8).
  drawRingLine(ctx,mesh,0,fit,'#c0392b',2.2);
  drawRingLine(ctx,mesh,8,fit,'#1f9d6b',2.2);
  // Current real cut loop overlay (3D projected at its z).
  if(opts.cut&&opts.cut.loop){
    ctx.beginPath();
    opts.cut.loop.forEach((p,i)=>{const q=project3([p[0],p[1],opts.cut.z],fit);i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]);});
    ctx.closePath();
    ctx.strokeStyle='#f08a1e';ctx.lineWidth=2.6;ctx.stroke();
  }
  // Layer labels.
  ctx.font='12px ui-monospace, monospace';ctx.textBaseline='middle';
  labelAt(ctx,mesh.vertices[0],fit,'z=0 port', '#c0392b',[10,-10]);
  labelAt(ctx,mesh.vertices[48*8],fit,'z=3 port', '#1f9d6b',[10,10]);
  // Fixed axis triad.
  drawTriad(ctx,fit,W,H);
  return fit;
}

function drawRingLine(ctx,mesh,k,fit,color,lw){
  ctx.beginPath();
  for(let j=0;j<=48;j++){const i=48*k+(j%48);const q=project3(mesh.vertices[i],fit);j?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]);}
  ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.stroke();
}
function labelAt(ctx,p,fit,text,color,offset){
  const q=project3(p,fit);ctx.fillStyle=color;ctx.fillText(text,q[0]+offset[0],q[1]+offset[1]);
}
function drawTriad(ctx,fit,W,H){
  const o=[W-78,H-58];
  const axes=[{v:[1,0,0],c:'#c0392b',t:'x'},{v:[0,1,0],c:'#1f9d6b',t:'y'},{v:[0,0,1],c:'#305fd1',t:'z'}];
  ctx.font='bold 12px ui-monospace,monospace';
  for(const a of axes){
    const q=project3(a.v,{scale:26,ox:0,oy:0});
    ctx.strokeStyle=a.c;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(o[0],o[1]);ctx.lineTo(o[0]+q[0],o[1]+q[1]);ctx.stroke();
    ctx.fillStyle=a.c;ctx.fillText(a.t,o[0]+q[0]+4,o[1]+q[1]);
  }
}

// ---- 2D gauge canvas (physical mm frame, y down like the ordinary page) ---
export function gaugeView(cut,probe,W,H,pad=34){
  const pts=cut.loop;
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  for(const p of pts){xmin=Math.min(xmin,p[0]);xmax=Math.max(xmax,p[0]);ymin=Math.min(ymin,p[1]);ymax=Math.max(ymax,p[1]);}
  if(probe){xmin=Math.min(xmin,probe.x);xmax=Math.max(xmax,probe.x);ymin=Math.min(ymin,probe.y);ymax=Math.max(ymax,probe.y);}
  const bw=Math.max(1e-6,xmax-xmin),bh=Math.max(1e-6,ymax-ymin);
  const scale=Math.min((W-2*pad)/bw,(H-2*pad)/bh);
  const ox=pad+(W-2*pad-bw*scale)/2-xmin*scale;
  const oy=pad+(H-2*pad-bh*scale)/2-ymin*scale;
  return{scale,ox,oy,xmin,ymin,toScreen:p=>[p[0]*scale+ox,p[1]*scale+oy],toPhysical:(sx,sy)=>[(sx-ox)/scale,(sy-oy)/scale]};
}

export function drawGauge(ctx,cut,{probe=null,query=null}={}){
  const W=ctx.canvas.width,H=ctx.canvas.height;
  ctx.clearRect(0,0,W,H);
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
  const view=gaugeView(cut,probe,W,H);
  // grid in nice mm steps
  const step=view.scale>150?0.25:view.scale>70?0.5:1;
  ctx.lineWidth=1;ctx.font='10px ui-monospace,monospace';ctx.fillStyle='#9aa4b4';
  const gx0=Math.ceil(view.xmin/step)*step,gxMax=(W-view.ox)/view.scale;
  for(let x=gx0;x<=gxMax+1e-9;x+=step){
    const[sx]=view.toScreen([x,0]);
    ctx.strokeStyle=Math.abs(x)<1e-9?'#c8d0dc':'#eef1f6';
    ctx.beginPath();ctx.moveTo(sx,0);ctx.lineTo(sx,H);ctx.stroke();
    if(Math.abs(x-Math.round(x))<1e-9||step<1){ctx.fillText(x.toFixed(step<1?2:0),sx+2,H-6);}
  }
  const gy0=Math.ceil(view.ymin/step)*step,gyMax=(H-view.oy)/view.scale;
  for(let y=gy0;y<=gyMax+1e-9;y+=step){
    const[,sy]=view.toScreen([0,y]);
    ctx.strokeStyle=Math.abs(y)<1e-9?'#c8d0dc':'#eef1f6';
    ctx.beginPath();ctx.moveTo(0,sy);ctx.lineTo(W,sy);ctx.stroke();
    ctx.fillText(y.toFixed(step<1?2:0),2,sy-2);
  }
  // section loop fill + stroke
  ctx.beginPath();
  cut.loop.forEach((p,i)=>{const s=view.toScreen(p);i?ctx.lineTo(s[0],s[1]):ctx.moveTo(s[0],s[1]);});
  ctx.closePath();
  ctx.fillStyle='rgba(48,95,209,0.14)';ctx.fill();
  ctx.strokeStyle='#244fb9';ctx.lineWidth=2.2;ctx.lineJoin='round';ctx.stroke();
  // real triangle intersection vertices
  ctx.fillStyle='#244fb9';
  for(const p of cut.loop){const s=view.toScreen(p);ctx.beginPath();ctx.arc(s[0],s[1],1.6,0,Math.PI*2);ctx.fill();}
  // probe marker
  if(probe){
    const s=view.toScreen([probe.x,probe.y]);
    const inside=query?query.inside:null;
    const color=inside===null?'#7b8390':inside?'#1f9d6b':'#c0392b';
    ctx.strokeStyle=color;ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(s[0],s[1],7,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(s[0]-11,s[1]);ctx.lineTo(s[0]-4,s[1]);ctx.moveTo(s[0]+4,s[1]);ctx.lineTo(s[0]+11,s[1]);
    ctx.moveTo(s[0],s[1]-11);ctx.lineTo(s[0],s[1]-4);ctx.moveTo(s[0],s[1]+4);ctx.lineTo(s[0],s[1]+11);ctx.stroke();
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(s[0],s[1],2.6,0,Math.PI*2);ctx.fill();
    const tag=`P (${probe.x.toFixed(3)}, ${probe.y.toFixed(3)}) ${inside===null?'':inside?'IN':'OUT'}`;
    ctx.font='bold 12px ui-monospace,monospace';
    const tw=ctx.measureText(tag).width+12;
    let tx=s[0]+12,ty=s[1]-14;if(tx+tw>W-4)tx=s[0]-tw-12;if(ty<14)ty=s[1]+22;
    ctx.fillStyle='rgba(255,255,255,0.92)';ctx.strokeStyle=color;ctx.lineWidth=1;
    roundRect(ctx,tx,ty-12,tw,20,5);ctx.fill();ctx.stroke();
    ctx.fillStyle=color;ctx.fillText(tag,tx+6,ty+2);
  }
  return view;
}

function roundRect(ctx,x,y,w,h,r){
  ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
}
