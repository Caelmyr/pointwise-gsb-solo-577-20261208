// Generate reviewable Curve Loom solid deliverables with the SAME native kernel
// the browser page uses. Run: node tools/build-deliverables.mjs
// Outputs into /workspace/deliverables (JSON entities, ordinary project, gauge
// SVGs, a cold-open bundle, negative fixtures and a verification manifest).
import {writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {history,execute,replay} from '../src/edit/index.mjs';
import {selectPortPair,samplePort} from '../src/solid/ports.mjs';
import {buildSolidPair,designRings} from '../src/solid/build.mjs';
import {assembleMesh} from '../src/solid/mesh.mjs';
import {cutMesh,queryGauge} from '../src/solid/cut.mjs';
import {gaugeSVG,parseGaugeSVG,loopsMatch} from '../src/solid/gauge-svg.mjs';
import {canonicalEntityRecord,verifyEntity,parseBundle} from '../src/solid/receive.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const out=join(root,'deliverables');mkdirSync(out,{recursive:true});
const W=(name,text)=>{writeFileSync(join(out,name),text);console.log('wrote',name,text.length,'bytes');};

// --- 1. Reproduce the exact mandated ordinary-page sequence ----------------
const fixture=JSON.parse(readFileSync(join(root,'fixtures/loop.json'),'utf8'));
let h=history(fixture);
h=execute(h,{op:'matrix',instance:'loop-main',matrix:[0.02,0,0,0.01,0,0]});
h=execute(h,{op:'addInstance',path:'loop',id:'instance-1',matrix:[0.02,0,0,0.01,30,30]});
h=execute(h,{op:'matrix',instance:'instance-1',matrix:[0,0.02,-0.01,0,0,0]});
const ordinaryProject={format:'curve-loom/1',base:h.base,commands:h.commands,cursor:h.cursor};
const doc=replay(h);
W('ordinary-project.json',JSON.stringify(ordinaryProject,null,2)+'\n');

const pair=selectPortPair(doc);
const bottom=samplePort(pair.first,0),top=samplePort(pair.second,3);
const limits={minVolume:12,maxWall:37,maxFaces:864};
const demo={z:1.3125,x:1.35,y:1.05};
const build=buildSolidPair(bottom,top,limits,{demonstration:demo});
const key='deliverable577';
const idA=`curve-loom-adopted-${key}`,idC=`curve-loom-comparison-${key}`;
const recA=canonicalEntityRecord({id:idA,role:'adopted',label:build.adopted.label,build,roleCandidate:build.adopted,ordinaryProject,ports:{bottom,top},defaultProbe:demo,createdAt:'2026-12-08T00:00:00.000Z'});
const recC=canonicalEntityRecord({id:idC,role:'comparison',label:build.comparison.label,build,roleCandidate:build.comparison,ordinaryProject,ports:{bottom,top},defaultProbe:demo,createdAt:'2026-12-08T00:00:00.000Z'});
W('solid-adopted.json',JSON.stringify(recA,null,2)+'\n');
W('solid-comparison.json',JSON.stringify(recC,null,2)+'\n');

// --- 2. Real gauge SVGs at the mandated height + probe queries -------------
function gaugeFor(rec,role){
  const cut=cutMesh(rec.mesh,demo.z);
  const q=queryGauge([demo.x,demo.y],cut);
  const svg=gaugeSVG({entityId:rec.id,role,z:demo.z,cut,probe:q,title:`Curve Loom ${rec.label}`});
  return{cut,q,svg};
}
const gA=gaugeFor(recA,'adopted'),gC=gaugeFor(recC,'comparison');
W('gauge-adopted-z1.3125.svg',gA.svg);
W('gauge-comparison-z1.3125.svg',gC.svg);

// Additional layer cuts for the review manifest.
function layerInfo(rec,z){const c=cutMesh(rec.mesh,z);return{z,segments:c.segmentCount,loopPoints:c.loop.length,area:c.area};}
const layers={adopted:[1.27,1.3125,1.5].map(z=>layerInfo(recA,z)),comparison:[1.27,1.3125,1.5].map(z=>layerInfo(recC,z))};

// --- 3. Cold-open bundle ----------------------------------------------------
const bundle={
  format:'curve-loom-solid-project/1',createdAt:'2026-12-08T00:00:00.000Z',
  ordinaryProject,session:{limits,cutZ:demo.z,probe:{x:demo.x,y:demo.y},role:'adopted'},
  entities:[recA,recC],gaugeSVGs:{adopted:gA.svg,comparison:gC.svg}
};
W('curve-loom-solid-project.json',JSON.stringify(bundle,null,2)+'\n');
parseBundle(JSON.stringify(bundle));

// --- 4. Negative fixture: complete closed shell, wrong parameter correspondence
// Shift the TOP 48-sample correspondence by 12 sites (one whole source segment)
// while keeping the same port point set; topology/edge-pairing stay valid.
const shiftedTop={...top,points:[...top.points.slice(12),...top.points.slice(0,12)]};
const badRings=designRings(bottom,shiftedTop,0.368);
const badMesh=assembleMesh(badRings,{id:'bad-correspondence'});
const badCandidate={role:'comparison',label:'坏参数对应件（上端循环移位12点）',parameter:{family:'bad-shift',belliness:0.368,shift:12},mesh:badMesh,limits,
  qualification:{ok:true,volumeOk:true,wallOk:true,facesOk:true}};
const recBad=canonicalEntityRecord({id:'curve-loom-bad-correspondence-shift12',role:'comparison',label:badCandidate.label,
  build:{strategy:'bad-correspondence'},roleCandidate:badCandidate,ordinaryProject,ports:{bottom,top},createdAt:'2026-12-08T00:00:00.000Z'});
W('bad-correspondence.json',JSON.stringify(recBad,null,2)+'\n');

// Wrong-gauge pairing: the comparison's genuine section path, re-labelled to
// the adopted entity id (the receiver must still catch the geometric mismatch).
const wrongSvg=gC.svg.replaceAll(idC,idA).replace('curve-loom-comparison-'+key,'curve-loom-adopted-'+key);
W('wrong-gauge-paired-to-adopted.svg',wrongSvg);

// --- 5. Independent verification manifest ----------------------------------
const vA=verifyEntity(recA,{limits,cutZ:demo.z,probe:demo,svgText:gA.svg});
const vC=verifyEntity(recC,{limits,cutZ:demo.z,probe:demo,svgText:gC.svg});
const vBad=verifyEntity(recBad,{limits,cutZ:demo.z,probe:demo});
const vWrong=verifyEntity(recA,{limits,cutZ:demo.z,probe:demo,svgText:wrongSvg});
const parsedWrong=parseGaugeSVG(wrongSvg);
const manifest={
  generatedBy:'tools/build-deliverables.mjs using src/solid kernel (same code as index.html / solid.html)',
  mandatedSequence:{example:'loop',steps:['Load Closed loop','matrix loop-main .02 0 0 .01 0 0','New instance (instance-1)','matrix instance-1 0 .02 -.01 0 0 0'],
    instances:doc.instances.map(i=>({id:i.id,matrix:i.matrix,visible:i.visible,path:i.path}))},
  selection:{bottomInstanceId:bottom.instanceId,topInstanceId:top.instanceId,
    bottomSample0:[bottom.points[0].x,bottom.points[0].y],bottomSample12:[bottom.points[12].x,bottom.points[12].y],
    topSample0:[top.points[0].x,top.points[0].y],topSample12:[top.points[12].x,top.points[12].y]},
  adopted:{id:idA,parameter:build.adopted.parameter,metrics:recA.mesh.metrics,queryAtDemo:gA.q,layerCuts:layers.adopted,verifyOk:vA.ok,verifyErrors:vA.errors},
  comparison:{id:idC,parameter:build.comparison.parameter,metrics:recC.mesh.metrics,queryAtDemo:gC.q,layerCuts:layers.comparison,verifyOk:vC.ok,verifyErrors:vC.errors},
  delta:build.delta,demonstration:build.demonstration,
  negatives:{badCorrespondenceVerifyOk:vBad.ok,badCorrespondenceErrors:vBad.errors.slice(0,10),
    wrongGaugePairVerifyOk:vWrong.ok,wrongGaugeErrors:vWrong.errors,
    wrongSvgParsedEntity:parsedWrong.entityId,loopsMatchAdoptedVsWrong:loopsMatch(parseGaugeSVG(wrongSvg).loop,cutMesh(recA.mesh,demo.z).loop,1e-9)},
  files:['ordinary-project.json','solid-adopted.json','solid-comparison.json','gauge-adopted-z1.3125.svg','gauge-comparison-z1.3125.svg','curve-loom-solid-project.json','bad-correspondence.json','wrong-gauge-paired-to-adopted.svg','manifest.json']
};
W('manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.log('\nADOPTED',recA.mesh.metrics);
console.log('COMPARISON',recC.mesh.metrics);
console.log('demo split',build.demonstration.split,'A in',gA.q.inside,'C in',gC.q.inside);
console.log('verify A/C',vA.ok,vC.ok,'| bad rejected',!vBad.ok,'| wrong-gauge rejected',!vWrong.ok);
if(!vA.ok||!vC.ok||vBad.ok||vWrong.ok||!build.demonstration.split)process.exit(1);
