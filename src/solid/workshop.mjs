// Controller for the “实体过渡件与物理切规” panel embedded in index.html.
// All geometry comes from the shared native kernel; this module only wires
// controls, canvases and downloads. A failed (re)build keeps the last valid
// piece, its picture and its downloads alive.
import {selectPortPair,samplePort,EPS} from './ports.mjs';
import {buildSolidPair} from './build.mjs';
import {cutMesh,queryGauge} from './cut.mjs';
import {gaugeSVG} from './gauge-svg.mjs';
import {drawSolidPreview,drawGauge} from './render.mjs';
import {canonicalEntityRecord,PROJECT_BUNDLE_FORMAT} from './receive.mjs';
import {download,canvasPNG} from '../io/download.mjs';

const $=id=>document.getElementById(id);

function hashId(str){let h=2166136261;for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return('0000000'+(h>>>0).toString(16)).slice(-8);}

export function mountSolidWorkshop({getDoc,getOrdinaryProject}){
  const canvas3d=$('solid-3d'),gaugeCanvas=$('solid-gauge');
  if(!canvas3d||!gaugeCanvas)return{refresh(){}};
  const ctx3=canvas3d.getContext('2d'),ctxG=gaugeCanvas.getContext('2d');
  const state={build:null,ports:null,records:null,role:'adopted',cuts:{},queries:{},gaugeView:null,lastError:null};

  function setStatus(text,error=false){const el=$('solid-status');if(!el)return;el.textContent=text;el.classList.toggle('error',!!error);}
  function showReject(html){const el=$('solid-reject');if(!el)return;if(!html){el.hidden=true;el.innerHTML='';}else{el.hidden=false;el.innerHTML=html;}}

  function readLimits(){
    const v=Number($('solid-limit-v').value),w=Number($('solid-limit-w').value),f=Number($('solid-limit-f').value);
    if(![v,w,f].every(Number.isFinite)||v<=0||w<=0||f<864)throw Error('硬限输入无效：体积下限与侧壁上限需为正数，面数上限至少 864。');
    return{minVolume:v,maxWall:w,maxFaces:f};
  }
  function readZ(){const z=Number($('solid-z').value);if(!Number.isFinite(z)||z<=0||z>=3)throw Error('切高必须严格在 0 与 3 mm 之间（端盖 z=0、z=3 不作切规输入）。');return z;}
  function readProbe(){const x=Number($('solid-px').value),y=Number($('solid-py').value);if(![x,y].every(Number.isFinite))throw Error('量规点坐标必须是有限数字。');return{x,y};}

  function currentCandidate(){return state.build[state.role];}
  function recordFor(role){return state.records[role];}

  function build(){
    const limits=readLimits();
    const doc=getDoc();
    const pair=selectPortPair(doc);
    const bottom=samplePort(pair.first,0),top=samplePort(pair.second,3);
    const build=buildSolidPair(bottom,top,limits,{demonstration:{z:1.3125,x:1.35,y:1.05}});
    const key=hashId(JSON.stringify({b:bottom.points.map(p=>[p.x,p.y]),t:top.points.map(p=>[p.x,p.y]),l:limits,strategy:build.strategy}));
    const mk=(role,cand)=>(canonicalEntityRecord({
      id:`curve-loom-${role}-${key}`,role,label:cand.label,build,roleCandidate:cand,
      ordinaryProject:getOrdinaryProject(),ports:{bottom,top},
      defaultProbe:{z:1.3125,x:1.35,y:1.05}
    }));
    state.build=build;state.ports={bottom,top};
    state.records={adopted:mk('adopted',build.adopted),comparison:mk('comparison',build.comparison)};
    state.role='adopted';
    showReject(null);
    setStatus(`已从当前普通工程重建：实例顺序 ${bottom.instanceId}→z=0、${top.instanceId}→z=3；软件自动采用「${build.adopted.label}」（V=${build.adopted.mesh.metrics.volume.toFixed(4)} mm³，侧壁 ${build.adopted.mesh.metrics.wall.toFixed(4)} mm²），并生成真实对照件。`);
    refreshAll();
  }

  function safeBuild(){
    try{build();}
    catch(e){
      state.lastError=e.message;
      if(state.build){
        setStatus(`本次重新生成被拒绝：${e.message} 仍保留上一合格实件、画面与下载。`,true);
        showReject(`<strong>本次构造/资格校验失败，已保留上一合格实件。</strong><div>${escapeHtml(e.message)}</div>`);
      }else{
        setStatus(`无法从当前普通工程构造合格过渡件：${e.message}`,true);
        showReject(`<strong>当前不能交付实体。</strong><div>${escapeHtml(e.message)}</div>`);
      }
    }
  }

  function refreshCuts(){
    const z=readZ();const probe=readProbe();
    for(const role of ['adopted','comparison']){
      const cand=state.build[role];
      const cut=cutMesh(cand.mesh,z);
      const q=queryGauge([probe.x,probe.y],cut);
      state.cuts[role]=cut;state.queries[role]={probe,...q};
    }
    return{z,probe};
  }

  function refreshAll(){
    if(!state.build)return;
    let z,probe;
    try{({z,probe}=refreshCuts());}catch(e){setStatus(e.message,true);return;}
    renderRole();
    renderPanels(z,probe);
  }

  function renderRole(){
    const cand=currentCandidate();
    const cut=state.cuts[state.role];const q=state.queries[state.role];
    drawSolidPreview(ctx3,cand.mesh,{cut});
    state.gaugeView=drawGauge(ctxG,cut,{probe:q?{x:q.x,y:q.y}:null,query:q});
    $('solid-role-adopted').classList.toggle('primary',state.role==='adopted');
    $('solid-role-comparison').classList.toggle('primary',state.role==='comparison');
    const hit=$('solid-hit');
    if(q){
      hit.textContent=`${state.role==='adopted'?'采用件':'对照件'} · z=${cut.z} · 查点 (${q.x.toFixed(6)}, ${q.y.toFixed(6)}) → ${q.inside?'在内 IN':'在外 OUT'}${q.boundary?'（边界 ≤1e-9 算内）':''} · 到真实截线最近距离 ${q.distance.toFixed(9)} mm · 截线 ${cut.segmentCount} 段 / 面积 ${cut.area.toFixed(6)} mm²`;
    }
  }

  function renderPanels(z,probe){
    const a=state.build.adopted.mesh.metrics,c=state.build.comparison.mesh.metrics,d=state.build.delta;
    const role=state.role;const m=state.build[role].mesh.metrics;const q=state.queries[role];
    $('solid-metrics').innerHTML=`当前查看：<b>${escapeHtml(state.build[role].label)}</b><br>
      有向体积 <b>${m.volume.toFixed(6)}</b> mm³（≥ ${state.build.limits.minVolume}）<br>
      侧壁三角面积 <b>${m.wall.toFixed(6)}</b> mm²（≤ ${state.build.limits.maxWall}，仅 768 侧面）<br>
      面数 <b>${m.faces}</b>/864 · 顶点 ${m.vertices} · 真实边 ${m.edges}（每条两次反向）· 整体翻转 ${state.build[role].mesh.windingFlip?'是':'否'}<br>
      最小面面积 ${m.minFaceArea.toExponential(3)}`;
    $('solid-delta').innerHTML=`取舍对照（同一硬限）：自动采用件比对照件多 <b>${d.volumeAdoptedMinusLean.toFixed(4)}</b> mm³ 有效容积、多用 <b>${d.wallAdoptedMinusLean.toFixed(4)}</b> mm² 侧壁材料；对照件少 ${d.volumeAdoptedMinusLean.toFixed(4)} mm³ 容积但省 ${d.wallAdoptedMinusLean.toFixed(4)} mm² 料。两件顶点/截线/PNG 均不同。`;
    const dm=state.build.demonstration;
    if(dm){
      const row=r=>`${r.inside?'<span class="in">在内</span>':'<span class="out">在外</span>'} d=${r.distance.toFixed(4)} · ${r.segments}段 · A=${r.area.toFixed(3)}`;
      $('solid-demo').innerHTML=`规定同点查验 z=${dm.z}, P=(${dm.x},${dm.y})：<br>
        采用件：${row(dm.adopted)}<br>对照件：${row(dm.comparison)}<br>
        <b>${dm.split?'两份真实截线对同点给出相反判定 ✓':'警告：未形成相反判定'}</b>`;
    }
    // layer report for current role
    try{
      const c127=cutMesh(currentCandidate().mesh,1.27);
      const c15=cutMesh(currentCandidate().mesh,1.5);
      $('solid-layer-report').innerHTML=`${state.role==='adopted'?'采用件':'对照件'} 真实三角交线：<br>z=1.27（非环层）→ ${c127.segmentCount} 段，面积 ${c127.area.toFixed(6)} mm²，闭环 ${c127.loop.length} 点；<br>z=1.5（精确落 k=4 环层）→ ${c15.segmentCount} 段（=该环 48 条真实环边，共边不重复），面积 ${c15.area.toFixed(6)} mm²。`;
    }catch(e){$('solid-layer-report').textContent=`层核失败：${e.message}`;}
  }

  // ---- downloads -----------------------------------------------------------
  function downloadEntity(role){
    if(!state.records)return setStatus('请先构建实体。',true);
    const rec=recordFor(role);
    download(`curve-loom-solid-${role}-${rec.id}.json`,JSON.stringify(rec,null,2)+'\n','application/json');
    setStatus(`已下载${role==='adopted'?'自动采用件':'对照件'}实体 JSON（含实际顶点/面、原普通工程、参数身份与构造来源）。`);
  }
  function downloadCurrentSVG(){
    if(!state.build)return setStatus('请先构建实体。',true);
    const z=readZ();const probe=readProbe();
    const cut=cutMesh(currentCandidate().mesh,z);
    const q=queryGauge([probe.x,probe.y],cut);
    const rec=recordFor(state.role);
    const svg=gaugeSVG({entityId:rec.id,role:state.role,z,cut,probe:q,title:`Curve Loom ${state.build[state.role].label}`});
    download(`curve-loom-gauge-${state.role}-z${z}.svg`,svg,'image/svg+xml');
    setStatus(`已下载真实毫米尺度切规 SVG（z=${z}，${cut.segmentCount} 段，含路径坐标/切高/单位元数据）。`);
  }
  async function downloadGaugePNG(){
    if(!state.build)return setStatus('请先构建实体。',true);
    await canvasPNG(gaugeCanvas).then(blob=>{
      const url=URL.createObjectURL(blob);const a=document.createElement('a');
      a.href=url;a.download=`curve-loom-gauge-${state.role}-${$('solid-z').value}.png`;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setStatus('已导出当前切规实际画布 PNG。');
    }).catch(e=>setStatus(e.message,true));
  }
  function saveBundle(){
    if(!state.build||!state.records)return setStatus('请先构建实体。',true);
    const z=readZ();const probe=readProbe();
    const gauges={};
    for(const role of ['adopted','comparison']){
      const cut=cutMesh(state.build[role].mesh,z);const q=queryGauge([probe.x,probe.y],cut);
      gauges[role]=gaugeSVG({entityId:state.records[role].id,role,z,cut,probe:q});
    }
    const bundle={
      format:PROJECT_BUNDLE_FORMAT,createdAt:new Date().toISOString(),
      ordinaryProject:getOrdinaryProject(),
      session:{limits:readLimits(),cutZ:z,probe,role:state.role},
      entities:[state.records.adopted,state.records.comparison],
      gaugeSVGs:gauges
    };
    download('curve-loom-solid-project.json',JSON.stringify(bundle,null,2)+'\n','application/json');
    setStatus('已保存普通实体工程包：可在 solid.html（含 390px 全新上下文）打开，从真实源/顶点/切规复核并续作。');
  }

  // ---- events --------------------------------------------------------------
  const guard=fn=>(...args)=>{try{fn(...args);}catch(e){setStatus(e.message,true);}};
  $('solid-build').addEventListener('click',guard(safeBuild));
  $('solid-rebuild-limits').addEventListener('click',guard(safeBuild));
  $('solid-query').addEventListener('click',guard(()=>refreshAll()));
  $('solid-check-layers').addEventListener('click',guard(()=>{if(state.build){renderPanels(readZ(),readProbe());setStatus('已读取 z=1.27 非环层与 z=1.5 精确落环层的真实三角交线。');}}));
  $('solid-role-adopted').addEventListener('click',guard(()=>{if(state.build){state.role='adopted';renderRole();renderPanels(readZ(),readProbe());}}));
  $('solid-role-comparison').addEventListener('click',guard(()=>{if(state.build){state.role='comparison';renderRole();renderPanels(readZ(),readProbe());}}));
  $('solid-dl-entity').addEventListener('click',guard(()=>downloadEntity(state.role)));
  $('solid-dl-adopted').addEventListener('click',guard(()=>downloadEntity('adopted')));
  $('solid-dl-comp').addEventListener('click',guard(()=>downloadEntity('comparison')));
  $('solid-dl-svg').addEventListener('click',guard(()=>downloadCurrentSVG()));
  $('solid-dl-png').addEventListener('click',()=>{downloadGaugePNG().catch(e=>setStatus(e.message,true));});
  $('solid-save-bundle').addEventListener('click',guard(()=>saveBundle()));
  for(const id of ['solid-z','solid-px','solid-py']){$(id).addEventListener('change',guard(()=>{if(state.build)refreshAll();}));}

  gaugeCanvas.addEventListener('pointerdown',guard(e=>{
    if(!state.build||!state.gaugeView)return;
    const r=gaugeCanvas.getBoundingClientRect();
    const sx=(e.clientX-r.left)*gaugeCanvas.width/r.width;
    const sy=(e.clientY-r.top)*gaugeCanvas.height/r.height;
    const[px,py]=state.gaugeView.toPhysical(sx,sy);
    $('solid-px').value=px.toFixed(6);$('solid-py').value=py.toFixed(6);
    refreshAll();
  }));

  if(typeof globalThis!=='undefined')globalThis.__curveLoomSolidWorkshop={state,build:safeBuild,refresh:refreshAll};
  return{build:safeBuild,refresh:refreshAll,hasBuild:()=>!!state.build,state};
}

function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
