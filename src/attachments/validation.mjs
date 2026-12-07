import {validate} from '../document/index.mjs';import {resolve} from './resolve.mjs';
export function inspectMarks(doc){validate(doc);return doc.marks.map(m=>resolve(doc,m));}
export function usableMark(doc,id){const m=doc.marks.find(m=>m.id===id);if(!m)throw Error('Unknown mark.');const r=resolve(doc,m);if(r.status!=='attached')throw Error(`Mark is ${r.status}.`);return r;}
