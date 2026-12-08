// Controller for solid.html — the brand-new independent receiver and the
// 390px cold-open continuation page. It re-checks everything from the embedded
// ordinary source and the actual meshes; cached flags are never trusted.
import {verifyEntity,parseEntityRecord,parseBundle,ENTITY_FORMAT,PROJECT_BUNDLE_FORMAT} from './receive.mjs';
import {parseGaugeSVG} from './gauge-svg.mjs';
import {cutMesh,queryGauge} from './cut.mjs';
import {drawSolidPreview,drawGauge,gaugeView} from './render.mjs';
import {download} from '../io/download.mjs';

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const inbox=new Map();   // entityId -> {record,fileName,card}
const svgInbox=[];       // {name,text,svg,row}
let bundle=null;

function conditions(){
  return{
    limits:{minVolume:Number($('rc-v').value),maxWall:Number($('rc-w').value),maxFaces:Number($('rc-f').value)},
    cutZ:Number($('rc-z').value),
    probe:{x:Number($('rc-px').value),y:Number($('rc-py').value)}
  };
}
function condValid(c){return Object.values(c.limits).every(Number.isFinite)&&c.limits.minVolume>0&&c.limits.maxWall>0&&c.limits.maxFaces>=864&&c.cutZ>0&&c.cutZ<3&&Number.isFinite(c.probe.x)&&Number.isFinite(c.probe.y);}

function reportHTML(r){
  if(!r)return'';
  const cls=r.ok?'pass':'fail';
  let h=`<div class="rc-report ${cls}"><b>${r.ok?'✓ 复核通过':'✗ 明确拒收'}</b> · ${esc(r.record?.id??'?')}（${esc(r.record?.role??'?')}）`;
  if(r.recomputed)h+=`<div class="rc-nums">重算：体积 ${r.recomputed.volume.toFixed(6)} mm³ · 侧壁 ${r.recomputed.wall.toFixed(6)} mm² · ${r.recomputed.faces} 面 · ${r.recomputed.edges} 边</div>`;
  if(r.cut)h+=`<div class="rc-nums">z=${r.cut.z} 真实重切：${r.cut.segmentCount} 段 · 面积 ${r.cut.area.toFixed(6)} mm² · 闭环 ${r.cut.loop.length} 点</div>`;
  if(r.query)h+=`<div class="rc-nums">查点 (${r.query.x},${r.query.y})：${r.query.inside?'在内 IN':'在外 OUT'}${r.query.boundary?'（边界）':''} · 距截线 ${r.query.distance.toFixed(9)} mm</div>`;
  if(r.svgReport)h+=`<div class="rc-nums">来件 SVG：z=${r.svgReport.z} · ${r.svgReport.loopPoints} 路径点 · 与本实体真实截线${r.svgReport.matchesRealCut===true?'<b>一致 ✓</b>':r.svgReport.matchesRealCut===false?'<b>不一致 ✗</b>':''}${r.svgReport.rejected?` · 解析拒绝：${esc(r.svgReport.rejected)}`:''}</div>`;
  if(r.errors.length)h+=`<ul class="rc-errors">${r.errors.map(e=>`<li>${esc(e)}</li>`).join('')}</ul>`;
  h+='</div>';return h;
}

function entityCard(record,report,{showCanvases=true}={}){
  const card=document.createElement('div');card.className='rc-card';
  card.innerHTML=`
    <div class="rc-card-head"><b>${esc(record.label)}</b><span class="rc-id">${esc(record.id)}</span></div>
    ${reportHTML(report)}
    <div class="rc-canvases">
      <div><span class="eyebrow">真实实体固定投影</span><canvas class="rc-3d" width="720" height="380"></canvas></div>
      <div><span class="eyebrow">真实三角截线切规（点击可查点）</span><canvas class="rc-gauge" width="720" height="340"></canvas></div>
    </div>
    <div class="rc-card-actions"><button class="rc-dl-entity">下载该实体 JSON</button></div>`;
  const c3=card.querySelector('.rc-3d').getContext('2d');
  const cg=card.querySelector('.rc-gauge').getContext('2d');
  const draw=()=>{
    const c=conditions();
    drawSolidPreview(c3,record.mesh,{cut:safeCut(record,c.cutZ)});
    const cut=safeCut(record,c.cutZ);
    if(cut){const q=queryGauge([c.probe.x,c.probe.y],cut);drawGauge(cg,cut,{probe:c.probe,query:q});}
  };
  card.querySelector('.rc-dl-entity').addEventListener('click',()=>{
    download(`${record.id}.json`,JSON.stringify(record,null,2)+'\n','application/json');
  });
  card.querySelector('.rc-gauge').addEventListener('pointerdown',e=>{
    const cv=card.querySelector('.rc-gauge');const r=cv.getBoundingClientRect();
    const sx=(e.clientX-r.left)*cv.width/r.width,sy=(e.clientY-r.top)*cv.height/r.height;
    const c=conditions();const cut=safeCut(record,c.cutZ);if(!cut)return;
    const view=gaugeView(cut,c.probe,cv.width,cv.height);
    const[px,py]=view.toPhysical(sx,sy);
    $('rc-px').value=px.toFixed(6);$('rc-py').value=py.toFixed(6);
    rerunAll();
  });
  card._draw=draw;draw();
  return card;
}

function safeCut(record,z){try{return cutMesh({vertices:record.mesh.vertices,faces:record.mesh.faces},z);}catch{return null;}}

function renderInbox(){
  const list=$('inbox-list');list.replaceChildren();
  const c=conditions();
  for(const [id,item] of inbox){
    const r=verifyEntity(item.record,{limits:c.limits,cutZ:c.cutZ,probe:c.probe});
    item.report=r;
    const wrap=document.createElement('div');
    wrap.className='rc-inbox-item';
    wrap.appendChild(entityCard(item.record,r));
    if(item.fileName){const meta=document.createElement('div');meta.className='rc-file';meta.textContent=`来件文件：${item.fileName}`;wrap.prepend(meta);}
    list.appendChild(wrap);
  }
  renderSvgRows();
}

function renderSvgRows(){
  const box=$('svg-list');box.replaceChildren();
  const c=conditions();
  for(const item of svgInbox){
    const row=document.createElement('div');row.className='rc-svg-row';
    let parsed=null,parseError=null;
    try{parsed=parseGaugeSVG(item.text);}catch(e){parseError=e.message;}
    const opts=[...inbox.values()].map(it=>`<option value="${esc(it.record.id)}"${parsed&&parsed.entityId===it.record.id?' selected':''}>${esc(it.record.role)} · ${esc(it.record.id)}</option>`).join('');
    row.innerHTML=`<div class="rc-svg-head"><b>${esc(item.name)}</b> <span class="rc-id">${parseError?`解析拒绝：${esc(parseError)}`:`z=${parsed.z}mm · ${parsed.loop.length} 路径点 · entity=${esc(parsed.entityId??'?')}`}</span></div>
      <div class="row"><label>配对核验到实体<select class="rc-svg-target"><option value="">— 选择实体 —</option>${opts}</select></label><button class="rc-svg-check">核验配对</button></div>
      <div class="rc-svg-result"></div>`;
    const sel=row.querySelector('.rc-svg-target'),out=row.querySelector('.rc-svg-result');
    const run=()=>{
      const id=sel.value;const item2=inbox.get(id);
      if(!item2){out.innerHTML=reportHTML(null);return;}
      const r=verifyEntity(item2.record,{limits:c.limits,cutZ:c.cutZ,probe:c.probe,svgText:item.text});
      out.innerHTML=reportHTML(r);
    };
    row.querySelector('.rc-svg-check').addEventListener('click',run);
    sel.addEventListener('change',run);
    box.appendChild(row);
  }
}

function rerunAll(){
  const c=conditions();
  if(!condValid(c)){$('rc-status').textContent='复核条件无效：切高需在 0–3 mm，硬限需为正数。';return;}
  $('rc-status').textContent=`以本页硬限 V≥${c.limits.minVolume} / W≤${c.limits.maxWall} / F≤${c.limits.maxFaces}，切高 z=${c.cutZ}，查点 (${c.probe.x},${c.probe.y}) 重新复核全部来件…`;
  renderInbox();
  if(bundle)renderBundleReports();
}

// ---- cold-open bundle ------------------------------------------------------
function renderBundle(){
  const box=$('bundle-reports');box.replaceChildren();
  const c=conditions();
  const summary=document.createElement('div');summary.className='rc-bundle-summary';
  const results=bundle.entities.map((rec,i)=>{
    const role=rec.role;const svg=bundle.gaugeSVGs?.[role]??null;
    const r=verifyEntity(rec,{limits:c.limits,cutZ:c.cutZ,probe:c.probe,svgText:svg});
    return{rec,r};
  });
  const allOk=results.every(x=>x.r.ok);
  summary.innerHTML=`<div class="rc-report ${allOk?'pass':'fail'}"><b>${allOk?'✓ 冷开续作复核通过：两件均从真实源/顶点/切规重算一致':'✗ 包内件复核存在拒收项'}</b>
    <div class="rc-nums">保存会话：硬限 V≥${bundle.session?.limits?.minVolume} / W≤${bundle.session?.limits?.maxWall}；切高 z=${bundle.session?.cutZ}；查点 (${bundle.session?.probe?.x},${bundle.session?.probe?.y})；选择 ${bundle.session?.role}</div></div>`;
  box.appendChild(summary);
  for(const{rec,r}of results){
    const card=entityCard(rec,r);
    const dl=document.createElement('button');dl.className='rc-dl-bundle-entity';dl.textContent=`下载${rec.role==='adopted'?'原采用件':'对照件'} JSON（包内逐字记录）`;
    dl.addEventListener('click',()=>download(`${rec.id}.json`,JSON.stringify(rec,null,2)+'\n','application/json'));
    card.appendChild(dl);
    box.appendChild(card);
  }
  $('bundle-actions').hidden=false;
}
function renderBundleReports(){if(bundle)renderBundle();}

$('bundle-open').addEventListener('change',async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    const text=await file.text();
    const b=parseBundle(text);
    bundle=b;
    if(b.session?.limits){$('rc-v').value=b.session.limits.minVolume;$('rc-w').value=b.session.limits.maxWall;$('rc-f').value=b.session.limits.maxFaces??864;}
    if(b.session?.cutZ!=null)$('rc-z').value=b.session.cutZ;
    if(b.session?.probe){$('rc-px').value=b.session.probe.x;$('rc-py').value=b.session.probe.y;}
    $('rc-status').textContent=`已冷开实体工程包 ${file.name}：${b.entities.length} 件，正在从普通源重建端口并全量复核…`;
    renderBundle();
    $('rc-status').textContent='冷开复核完成：可查看两件真实投影/截线，或下载包内原采用件（内容与首次下载一致）。';
  }catch(err){
    bundle=null;$('bundle-reports').innerHTML=`<div class="rc-report fail"><b>✗ 工程包被明确拒绝</b><ul class="rc-errors"><li>${esc(err.message)}</li></ul></div>`;
    $('rc-status').textContent=`工程包拒绝：${err.message}`;
  }
  e.target.value='';
});
$('bundle-download-adopted').addEventListener('click',()=>{
  if(!bundle)return;const rec=bundle.entities.find(e=>e.role==='adopted')??bundle.entities[0];
  download(`${rec.id}.json`,JSON.stringify(rec,null,2)+'\n','application/json');
});

// ---- independent inbox: exactly the two entity files ----------------------
$('entity-open').addEventListener('change',async e=>{
  const files=[...e.target.files];
  for(const file of files){
    try{
      const text=await file.text();
      const rec=parseEntityRecord(text);
      inbox.set(rec.id,{record:rec,fileName:file.name});
      $('rc-status').textContent=`已接收实体 ${rec.id}（${rec.role}）：${file.name}，独立复核中…`;
    }catch(err){
      const box=$('inbox-list');
      const d=document.createElement('div');d.className='rc-inbox-item';
      d.innerHTML=`<div class="rc-file">来件文件：${esc(file.name)}</div><div class="rc-report fail"><b>✗ 坏数据/未知格式被拒绝</b><ul class="rc-errors"><li>${esc(err.message)}</li></ul></div>`;
      box.appendChild(d);
    }
  }
  renderInbox();
  e.target.value='';
});

$('svg-open').addEventListener('change',async e=>{
  for(const file of [...e.target.files]){
    const text=await file.text();
    svgInbox.push({name:file.name,text});
  }
  renderSvgRows();
  e.target.value='';
});

$('rc-rerun').addEventListener('click',rerunAll);
for(const id of ['rc-v','rc-w','rc-f','rc-z','rc-px','rc-py'])$(id).addEventListener('change',()=>{if(inbox.size||bundle)rerunAll();});

$('rc-status').textContent='收件页就绪：选择两件实体 JSON（可再加切规 SVG）。所有判定均从普通源与实际三角网重算。';
