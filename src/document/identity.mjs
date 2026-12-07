export function identifier(value) { if(typeof value!=='string'||!/^[-a-zA-Z0-9_]{1,60}$/.test(value)) throw Error('Identifiers use 1–60 letters, digits, underscores or hyphens.');return value; }
export function nextId(prefix,used){ for(let n=1;n<100000;n++){const id=`${prefix}-${n}`;if(!used.has(id))return id}throw Error('Identifier space exhausted.'); }
export function allIds(doc){return new Set([...doc.paths.flatMap(p=>[p.id,...p.segments.map(s=>s.id)]),...doc.instances.map(i=>i.id),...doc.marks.map(m=>m.id)]);}
