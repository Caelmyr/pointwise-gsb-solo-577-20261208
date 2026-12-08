import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {history,execute,replay} from '../src/edit/index.mjs';
import {saveProject,openProject} from '../src/io/index.mjs';
import {selectPortPair,samplePort,assessPorts,EPS} from '../src/solid/ports.mjs';
import {buildSolidPair,designRings} from '../src/solid/build.mjs';
import {assembleMesh,signedVolume,sideWallArea,buildFaces,FACE_COUNT,VERTEX_COUNT} from '../src/solid/mesh.mjs';
import {cutMesh,queryGauge} from '../src/solid/cut.mjs';
import {gaugeSVG,parseGaugeSVG,loopsMatch} from '../src/solid/gauge-svg.mjs';
import {canonicalEntityRecord,verifyEntity,parseBundle} from '../src/solid/receive.mjs';

const fixture=JSON.parse(readFileSync(new URL('../fixtures/loop.json',import.meta.url)));

// Exact mandated ordinary-page replay: Load Closed loop -> matrix loop-main
// .02 0 0 .01 0 0 -> New instance (clone offset +30,+30) -> new instance
// matrix 0 .02 -.01 0 0 0.
function mandatedProject(){
  let h=history(fixture);
  h=execute(h,{op:'matrix',instance:'loop-main',matrix:[0.02,0,0,0.01,0,0]});
  h=execute(h,{op:'addInstance',path:'loop',id:'instance-1',matrix:[0.02,0,0,0.01,30,30]});
  h=execute(h,{op:'matrix',instance:'instance-1',matrix:[0,0.02,-0.01,0,0,0]});
  return h;
}
function mandatedPorts(){
  const h=mandatedProject();const doc=replay(h);
  const pair=selectPortPair(doc);
  return{h,doc,bottom:samplePort(pair.first,0),top:samplePort(pair.second,3)};
}
const close=(a,b,e=1e-9)=>assert.ok(Math.abs(a-b)<=e,`${a} !~ ${b}`);

test('solid: mandated ordinary sequence yields the two real affine ports in instance order',()=>{
  const{h,doc,bottom,top}=mandatedPorts();
  assert.deepEqual(doc.instances.map(i=>i.id),['loop-main','instance-1']);
  assert.deepEqual(doc.instances[0].matrix,[0.02,0,0,0.01,0,0]);
  assert.deepEqual(doc.instances[1].matrix,[0,0.02,-0.01,0,0,0]);
  assert.equal(bottom.instanceId,'loop-main');assert.equal(top.instanceId,'instance-1');
  assert.equal(bottom.z,0);assert.equal(top.z,3);
  assert.equal(bottom.points.length,48);assert.equal(top.points.length,48);
  // Real transformed curve anchors (not self-reported port coordinates).
  close(bottom.points[0].x,2);close(bottom.points[0].y,0);
  close(bottom.points[12].x,0);close(bottom.points[12].y,1);
  close(top.points[0].x,0);close(top.points[0].y,2);
  close(top.points[12].x,-1);close(top.points[12].y,0);
  // Each point keeps its segment/lineage parameter identity: 12 per segment,
  // t=j/12 with j=0..11, original root u=t for the un-split loop fixture.
  for(const[p,s]of[[bottom,0],[top,0]]){
    assert.equal(p.points[0].segmentId,'loop-s1');assert.equal(p.points[11].segmentId,'loop-s1');
    assert.equal(p.points[12].segmentId,'loop-s2');assert.equal(p.points[47].segmentId,'loop-s4');
    assert.equal(p.points[0].t,0);close(p.points[1].t,1/12);close(p.points[11].t,11/12);
    assert.equal(p.points[0].root,'loop-s1');close(p.points[1].u,1/12);
    assert.equal(p.points[12].root,'loop-s2');
  }
  // Save project round-trips the original ordinary engineering.
  const restored=openProject(saveProject(h));const doc2=replay(restored);
  assert.deepEqual(doc2.instances.map(i=>i.matrix),doc.instances.map(i=>i.matrix));
});

test('solid: both ports share chirality (scope gate accepts) and opposite chirality is rejected',()=>{
  const{bottom,top}=mandatedPorts();
  const gate=assessPorts(bottom,top);
  assert.equal(gate.sameHandedness,true);assert.equal(gate.handedness,1);
  const mirrored={...top,points:top.points.map(p=>({...p,x:-p.x}))};
  assert.throws(()=>assessPorts(bottom,mirrored),/opposite chirality|mirrored/);
  const degenerate={...top,points:top.points.map(p=>({...p,y:0}))};
  assert.throws(()=>assessPorts(bottom,degenerate),/degenerate/);
});

test('solid: builder produces two compliant real pieces with opposite tradeoff and mandated point split',()=>{
  const{bottom,top}=mandatedPorts();
  const build=buildSolidPair(bottom,top,{minVolume:12,maxWall:37,maxFaces:864},{demonstration:{z:1.3125,x:1.35,y:1.05}});
  for(const role of['adopted','comparison']){
    const c=build[role];const m=c.mesh.metrics;
    assert.equal(c.qualification.ok,true,`${role} qualifies`);
    assert.equal(m.faces,864);assert.equal(m.vertices,434);assert.equal(m.edges,1296);
    assert.ok(m.volume>=12-EPS);assert.ok(m.wall<=37+EPS);
    assert.ok(m.minFaceArea>0);
    // Independent recomputation of the mandated volume formula and wall sum.
    const V=signedVolume(c.mesh.vertices,c.mesh.faces.map(f=>f.v));
    const W=sideWallArea(c.mesh.vertices,c.mesh.faces);
    close(V,m.volume,1e-10);close(W,m.wall,1e-10);
    const pairing=check(c.mesh.faces);assert.equal(pairing.bad.length,0);
  }
  assert.ok(build.delta.volumeAdoptedMinusLean>5);       // adopted carries more volume
  assert.ok(build.delta.wallAdoptedMinusLean>4);         // ...and uses more wall
  assert.equal(build.demonstration.split,true);
  assert.equal(build.demonstration.adopted.inside,true);
  assert.equal(build.demonstration.comparison.inside,false);
  assert.ok(build.demonstration.adopted.distance>0.15);  // real clearance, not a tag
  assert.ok(build.demonstration.comparison.distance>0.2);
  // The two meshes are genuinely different vertex sets, not relabelled copies.
  const va=build.adopted.mesh.vertices,vc=build.comparison.mesh.vertices;
  let differ=0;for(let i=0;i<434;i++)if(Math.abs(va[i][0]-vc[i][0])>1e-9||Math.abs(va[i][1]-vc[i][1])>1e-9)differ++;
  assert.ok(differ>300,`only ${differ} vertices differ`);
});

function check(faces){
  const edges=new Map();
  for(const f of faces){const v=f.v??f;for(let e=0;e<3;e++){const x=v[e],y=v[(e+1)%3],k=x<y?`${x}_${y}`:`${y}_${x}`;edges.set(k,(edges.get(k)??0)+1);}}
  return{bad:[...edges.values()].filter(c=>c!==2),edges:edges.size};
}

test('solid: fixed connectivity template is exactly 768 side + 96 cap faces',()=>{
  const faces=buildFaces();
  assert.equal(faces.length,864);
  assert.equal(faces.filter(f=>f.kind==='side').length,768);
  assert.equal(faces.filter(f=>f.kind==='cap-bottom').length,48);
  assert.equal(faces.filter(f=>f.kind==='cap-top').length,48);
  // Spot-check the brief's exact index connection for k=0,j=0 and k=7,j=47.
  const f0=faces[0];assert.deepEqual(f0.v,[0,1,48]); // [a,b,c]=[0,1,48]
  assert.deepEqual(faces[1].v,[1,49,48]);                          // [b,d,c]
  const lastFirst=faces[766]; // k=7,j=47 first tri [a,b,c], b wraps to j=0
  assert.deepEqual(lastFirst.v,[48*7+47,48*7+0,48*8+47]);
  const lastSecond=faces[767]; // [b,d,c]
  assert.deepEqual(lastSecond.v,[48*7+0,48*8+0,48*8+47]);
  assert.equal(VERTEX_COUNT,434);assert.equal(FACE_COUNT,864);
});

test('solid: real cuts at non-ring z=1.27 / 1.3125 give 96 triangle pieces and z=1.5 gives the exact ring',()=>{
  const{bottom,top}=mandatedPorts();
  const build=buildSolidPair(bottom,top);
  const lean=build.comparison.mesh; // s=0 linear rings: ring k is exact affine blend
  const c127=cutMesh(lean,1.27);
  const c13125=cutMesh(lean,1.3125);
  const c15=cutMesh(lean,1.5);
  assert.equal(c127.segmentCount,96);assert.equal(c127.loop.length,96);
  assert.equal(c13125.segmentCount,96);
  assert.equal(c15.segmentCount,48);assert.equal(c15.loop.length,48);
  // At the exact ring layer the cut is ring k=4 itself (shared edges counted
  // once); stitching may rotate/reverse the cycle start, so compare as cycles.
  const ring4=Array.from({length:48},(_,j)=>[lean.vertices[48*4+j][0],lean.vertices[48*4+j][1]]);
  assert.ok(loopsMatch(c15.loop,ring4,1e-9),'z=1.5 cut must equal the k=4 ring edges');
  assert.throws(()=>cutMesh(lean,0),/strictly between/);
  assert.throws(()=>cutMesh(lean,3),/strictly between/);
});

test('solid: point queries use the real loop; boundary within 1e-9 counts inside',()=>{
  const{bottom,top}=mandatedPorts();
  const build=buildSolidPair(bottom,top,undefined,{demonstration:{z:1.3125,x:1.35,y:1.05}});
  const ca=cutMesh(build.adopted.mesh,1.3125),cc=cutMesh(build.comparison.mesh,1.3125);
  assert.equal(queryGauge([1.35,1.05],ca).inside,true);
  assert.equal(queryGauge([1.35,1.05],cc).inside,false);
  // A point exactly on a real section edge is boundary -> inside.
  const a=cc.loop[0],b=cc.loop[1];const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const q=queryGauge(mid,cc);
  assert.equal(q.boundary,true);assert.equal(q.inside,true);assert.ok(q.distance<=1e-9);
});

test('solid: gauge SVG is real mm path data and round-trips through the strict parser',()=>{
  const{bottom,top}=mandatedPorts();
  const build=buildSolidPair(bottom,top);
  const cut=cutMesh(build.adopted.mesh,1.3125);
  const q=queryGauge([1.35,1.05],cut);
  const svg=gaugeSVG({entityId:'test-id',role:'adopted',z:1.3125,cut,probe:q});
  assert.match(svg,/data-unit="mm"/);assert.match(svg,/data-cut-z="1.3125"/);
  assert.match(svg,/1 SVG user unit = 1 mm/);
  const parsed=parseGaugeSVG(svg);
  assert.equal(parsed.z,1.3125);assert.equal(parsed.unit,'mm');assert.equal(parsed.entityId,'test-id');
  assert.equal(parsed.loop.length,cut.loop.length);
  assert.ok(loopsMatch(parsed.loop,cut.loop,1e-9));
  // Unknown element and inconsistent scale are rejected.
  assert.throws(()=>parseGaugeSVG(svg.replace('</svg>','<script>x</script></svg>')),/unsupported element/);
  assert.throws(()=>parseGaugeSVG(svg.replace(/width="[^"]*mm"/,'width="999mm"')),/mm scale/);
  assert.throws(()=>parseGaugeSVG('<svg xmlns="http://www.w3.org/2000/svg" data-curve-loom-gauge="1" data-format="curve-loom-gauge-svg/1" data-unit="mm" data-cut-z="1.3" width="2mm" height="1mm" viewBox="0 0 1 1"><path data-role="section" d="M0 0 L1 0 L1 1 Z"/></svg>'),/mm scale/);
});

test('solid: receiver verifies both records with their own SVG and rejects bad correspondence / swapped gauge',()=>{
  const{h,doc,bottom,top}=mandatedPorts();
  const ordinaryProject={format:'curve-loom/1',base:h.base,commands:h.commands,cursor:h.cursor};
  const build=buildSolidPair(bottom,top,{minVolume:12,maxWall:37,maxFaces:864},{demonstration:{z:1.3125,x:1.35,y:1.05}});
  const recA=canonicalEntityRecord({id:'rec-a',role:'adopted',label:'A',build,roleCandidate:build.adopted,ordinaryProject,ports:{bottom,top}});
  const recC=canonicalEntityRecord({id:'rec-c',role:'comparison',label:'C',build,roleCandidate:build.comparison,ordinaryProject,ports:{bottom,top}});
  const svgA=gaugeSVG({entityId:'rec-a',role:'adopted',z:1.3125,cut:cutMesh(build.adopted.mesh,1.3125),probe:queryGauge([1.35,1.05],cutMesh(build.adopted.mesh,1.3125))});
  const svgC=gaugeSVG({entityId:'rec-c',role:'comparison',z:1.3125,cut:cutMesh(build.comparison.mesh,1.3125),probe:queryGauge([1.35,1.05],cutMesh(build.comparison.mesh,1.3125))});
  const vA=verifyEntity(recA,{cutZ:1.3125,probe:{x:1.35,y:1.05},svgText:svgA});
  const vC=verifyEntity(recC,{cutZ:1.3125,probe:{x:1.35,y:1.05},svgText:svgC});
  assert.equal(vA.ok,true,vA.errors.join(';'));assert.equal(vC.ok,true,vC.errors.join(';'));
  assert.equal(vA.query.inside,true);assert.equal(vC.query.inside,false);
  // Swapped gauge: comparison SVG checked against adopted entity -> reject.
  const vSwap=verifyEntity(recA,{cutZ:1.3125,svgText:svgC});
  assert.equal(vSwap.ok,false);assert.match(vSwap.errors.join(' '),/does not match/);
  // Bad parameter correspondence: same ports, complete closed shell, top ring
  // cyclically shifted by 12 sites -> identity and/or volume failure.
  const shiftedTop={...top,points:[...top.points.slice(12),...top.points.slice(0,12)]};
  const badMesh=assembleMesh(designRings(bottom,shiftedTop,0.368),{id:'bad'});
  const badCandidate={mesh:badMesh,limits:{minVolume:12,maxWall:37,maxFaces:864},parameter:{shift:12}};
  const recBad=canonicalEntityRecord({id:'rec-bad',role:'comparison',label:'bad',build:{strategy:'x'},roleCandidate:badCandidate,ordinaryProject,ports:{bottom,top}});
  const vBad=verifyEntity(recBad,{cutZ:1.3125});
  assert.equal(vBad.ok,false);
  assert.ok(vBad.errors.some(e=>/parameter|port|real port|volume|limits/i.test(e)),vBad.errors.join(';'));
  // Unknown / malformed entity data is reported as rejection (no trust path).
  const vUnknown=verifyEntity({format:'nope'});
  assert.equal(vUnknown.ok,false);assert.match(vUnknown.errors.join(' '),/Unknown entity format/);
  const vBadJson=verifyEntity('{not json');
  assert.equal(vBadJson.ok,false);assert.match(vBadJson.errors.join(' '),/JSON/);
  // Bundle round-trips and both entities re-verify from it.
  const bundle={format:'curve-loom-solid-project/1',entities:[recA,recC],session:{limits:{minVolume:12,maxWall:37,maxFaces:864},cutZ:1.3125,probe:{x:1.35,y:1.05}},gaugeSVGs:{adopted:svgA,comparison:svgC}};
  assert.equal(parseBundle(JSON.stringify(bundle)).entities.length,2);
});

test('solid: changed limits/ports regenerate; impossible limits refuse construction',()=>{
  const{bottom,top}=mandatedPorts();
  const tight=buildSolidPair(bottom,top,{minVolume:12,maxWall:26,maxFaces:864});
  assert.ok(tight.adopted.mesh.metrics.wall<=26+EPS);
  assert.ok(tight.comparison.mesh.metrics.wall<=26+EPS);
  assert.ok(tight.adopted.mesh.metrics.volume>=12-EPS);
  assert.throws(()=>buildSolidPair(bottom,top,{minVolume:100,maxWall:37,maxFaces:864}),/No transition|meets the shared limits/);
  assert.throws(()=>buildSolidPair(bottom,top,{minVolume:12,maxWall:5,maxFaces:864}),/No transition|meets the shared limits/);
});
