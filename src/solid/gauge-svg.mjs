// Independent physical gauge SVG (real mm coordinates, cut height and units
// preserved) plus a strict parser for the same defined SVG subset. The parser
// is dependency-free so the standalone receiver page and Node tests share it.
import {EPS} from './ports.mjs';

const NUM='-?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';

export function gaugeSVG({entityId,role,z,cut,probe,title}){
  const loop=cut.loop;
  const xs=loop.map(p=>p[0]),ys=loop.map(p=>p[1]);
  let xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(...ys),ymax=Math.max(...ys);
  if(probe){xmin=Math.min(xmin,probe.x);xmax=Math.max(xmax,probe.x);ymin=Math.min(ymin,probe.y);ymax=Math.max(ymax,probe.y);}
  const pad=0.35;
  xmin-=pad;ymin-=pad;xmax+=pad;ymax+=pad;
  const w=xmax-xmin,h=ymax-ymin;
  const d=loop.map((p,i)=>`${i===0?'M':'L'} ${fmt(p[0])} ${fmt(p[1])}`).join(' ')+' Z';
  const meta={format:'curve-loom-gauge-svg/1',entityId:entityId??null,role:role??null,
    cutZ:z,unit:'mm',coordinateFrame:'mesh xy (same affine frame as the ordinary project; SVG y down)',
    areaMm2:cut.area,segmentCount:cut.segmentCount,loopPoints:loop.length,
    probe:probe?{x:probe.x,y:probe.y,inside:probe.inside,boundary:probe.boundary,distanceMm:probe.distance}:null};
  const probeMark=probe?`\n  <circle id="probe" data-role="probe" cx="${fmt(probe.x)}" cy="${fmt(probe.y)}" r="0.09" fill="${probe.inside?'#1f9d6b':'#c0392b'}" stroke="#1c2b45" stroke-width="0.03"/>
  <text x="${fmt(probe.x+0.14)}" y="${fmt(probe.y-0.14)}" font-size="0.28" fill="#1c2b45">P (${fmt(probe.x)}, ${fmt(probe.y)}) ${probe.inside?'IN':'OUT'}${probe.boundary?' boundary':''}</text>`:'';
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${fmt(w)}mm" height="${fmt(h)}mm" viewBox="${fmt(xmin)} ${fmt(ymin)} ${fmt(w)} ${fmt(h)}" data-curve-loom-gauge="1" data-format="curve-loom-gauge-svg/1" data-cut-z="${fmt(z)}" data-unit="mm" data-entity-id="${entityId??''}">
  <title>${xmlEscape(title??'Curve Loom physical cut gauge')} · z=${fmt(z)} mm</title>
  <desc>Real triangle-mesh intersection at z=${fmt(z)} mm. ${cut.segmentCount} triangle intersection segments; section area ${fmt(cut.area)} mm2. 1 SVG user unit = 1 mm.</desc>
  <metadata>${xmlEscape(JSON.stringify(meta))}</metadata>
  <path id="section" data-role="section" d="${d}" fill="rgba(48,95,209,0.16)" stroke="#244fb9" stroke-width="0.045" stroke-linejoin="round"/>${probeMark}
  <text x="${fmt(xmin+0.08)}" y="${fmt(ymin+0.3)}" font-size="0.26" fill="#697487">Curve Loom gauge · z=${fmt(z)} mm · area=${fmt(cut.area)} mm² · ${cut.segmentCount} segments</text>
</svg>\n`;
}

function fmt(n){
  if(!Number.isFinite(n))throw Error('Cannot serialize non-finite gauge coordinate.');
  // Full precision enough for 1e-9 verification, trimmed.
  return String(Number(n.toFixed(10)));
}
function xmlEscape(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}

// ---- Strict subset parser -------------------------------------------------
const ALLOWED_TAGS=new Set(['svg','title','desc','metadata','path','circle','text','g','defs']);

export function parseGaugeSVG(text){
  if(typeof text!=='string'||text.length>2_000_000)throw Error('Gauge SVG missing or too large.');
  if(/<!DOCTYPE|<!ENTITY|<!\[CDATA|<\?xml/i.test(text))throw Error('Gauge SVG subset rejects DOCTYPE/ENTITY/CDATA/processing instructions.');
  const tagRe=/<\/?([a-zA-Z][\w.-]*)((?:\s+[a-zA-Z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g;
  let m,root=null,pathEl=null,metadataText='',depth=0,metadataDepth=0;
  const attrsOf=raw=>{
    const a={};const re=/([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;let mm;
    while((mm=re.exec(raw)))a[mm[1]]=mm[2];
    return a;
  };
  while((m=tagRe.exec(text))){
    const full=m[0],name=m[1].toLowerCase(),attrRaw=m[2]??'',selfClose=m[3]==='/';
    const closing=full.startsWith('</');
    if(!ALLOWED_TAGS.has(name))throw Error(`Gauge SVG subset rejects unsupported element <${name}>.`);
    if(closing){depth--;if(name==='metadata')metadataDepth=0;continue;}
    const attrs=attrsOf(attrRaw);
    if(name==='svg'){
      if(root)throw Error('Gauge SVG must have exactly one root <svg>.');
      root={attrs};
    }
    if(name==='metadata')metadataDepth=1;
    if(name==='path'&&attrs['data-role']==='section'){
      if(pathEl)throw Error('Gauge SVG has more than one section path.');
      pathEl={attrs};
    }
    if(name==='circle'&&attrs['data-role']==='probe'){
      pathEl??=null;
    }
    if(!selfClose)depth++;
    if(name==='metadata'&&!selfClose){
      const start=tagRe.lastIndex;const end=text.indexOf('</metadata>',start);
      if(end<0)throw Error('Unclosed metadata.');
      metadataText=text.slice(start,end).trim();
      tagRe.lastIndex=end+11;
    }
  }
  if(!root)throw Error('Not an SVG document.');
  if(!pathEl)throw Error('Gauge SVG is missing the real section <path data-role="section">.');
  const a=root.attrs;
  if(a['data-curve-loom-gauge']!=='1'||a['data-format']!=='curve-loom-gauge-svg/1')
    throw Error('SVG is not a Curve Loom physical gauge (missing format marker).');
  if(a['data-unit']!=='mm')throw Error('Gauge SVG must declare physical unit mm.');
  const z=Number(a['data-cut-z']);
  if(!Number.isFinite(z)||z<=0||z>=3)throw Error('Gauge SVG cut height is invalid (must be 0<z<3).');
  const vb=(a.viewBox??'').trim().split(/[\s,]+/).map(Number);
  if(vb.length!==4||vb.some(v=>!Number.isFinite(v)))throw Error('Gauge SVG viewBox must be four numbers in mm.');
  const wMm=parseMm(a.width),hMm=parseMm(a.height);
  if(!Number.isFinite(wMm)||!Number.isFinite(hMm))throw Error('Gauge SVG width/height must be mm values.');
  if(Math.abs(wMm-vb[2])>1e-6||Math.abs(hMm-vb[3])>1e-6)
    throw Error('Gauge SVG mm scale is inconsistent: width/height must equal the viewBox span so 1 user unit = 1 mm.');
  const d=pathEl.attrs.d??'';
  const loop=parseAbsolutePath(d);
  let meta=null;
  if(metadataText){try{meta=JSON.parse(xmlUnescape(metadataText));}catch{throw Error('Gauge SVG metadata is not valid JSON.');}}
  return{
    z,unit:'mm',viewBox:vb,widthMm:wMm,heightMm:hMm,
    entityId:a['data-entity-id']??null,
    loop,
    meta
  };
}

function xmlUnescape(s){return String(s).replace(/&(amp|lt|gt|quot|apos);/g,c=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[c]));}

function parseMm(v){
  if(typeof v!=='string')return NaN;
  const mm=v.match(new RegExp(`^(${NUM})mm$`));
  return mm?Number(mm[1]):NaN;
}

// Only absolute M/L/Z with numeric coordinates are accepted for the section.
export function parseAbsolutePath(d){
  const tokens=d.match(/[MLZmlz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if(!tokens)throw Error('Section path has no data.');
  const pts=[];let cmd=null,i=0;
  while(i<tokens.length){
    const tok=tokens[i];
    if(/^[MLZ]$/.test(tok)){cmd=tok;i++;continue;}
    if(/^[mlz]$/.test(tok))throw Error('Section path must use absolute M/L/Z coordinates.');
    if(!cmd)throw Error('Section path must start with M.');
    if(cmd==='Z'){cmd=null;continue;}
    const x=Number(tok),y=Number(tokens[i+1]);
    if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Section path contains a non-finite coordinate.');
    pts.push([x,y]);i+=2;
    // allow repeated implicit lineto pairs after M/L
  }
  if(pts.length<3)throw Error('Section path needs at least 3 points.');
  // The writer emits M then L pairs then Z; token stream handles it.
  return pts;
}

// Compare a parsed SVG loop against a freshly cut real loop. Order may be
// reversed by a presentation choice? Our writer keeps order; require the same
// cyclic order up to rotation and direction (both are real polygon order).
export function loopsMatch(a,b,tol=1e-7){
  if(a.length!==b.length)return false;
  const n=a.length;
  const eq=(p,q)=>Math.abs(p[0]-q[0])<=tol&&Math.abs(p[1]-q[1])<=tol;
  for(const rev of [false,true]){
    for(let shift=0;shift<n;shift++){
      let ok=true;
      for(let i=0;i<n;i++){
        const j=rev?(n-1-i+shift)%n:(i+shift)%n;
        if(!eq(a[i],b[j])){ok=false;break;}
      }
      if(ok)return true;
    }
  }
  return false;
}
