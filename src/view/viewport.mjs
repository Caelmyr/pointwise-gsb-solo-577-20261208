export function viewport({scale=1,x=0,y=0}={}){if(![scale,x,y].every(Number.isFinite)||scale<.05||scale>20)throw Error('Viewport scale must be 0.05–20.');return{scale,x,y};}
export function screen(p,v){return[p[0]*v.scale+v.x,p[1]*v.scale+v.y];}
export function world(p,v){return[(p[0]-v.x)/v.scale,(p[1]-v.y)/v.scale];}
export function fit(box,width,height,padding=40){let w=Math.max(1,box[2]-box[0]),h=Math.max(1,box[3]-box[1]),scale=Math.max(.05,Math.min(20,(width-2*padding)/w,(height-2*padding)/h));return{scale,x:(width-w*scale)/2-box[0]*scale,y:(height-h*scale)/2-box[1]*scale};}
