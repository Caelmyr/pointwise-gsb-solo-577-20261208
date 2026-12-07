import {inspectMarks} from './validation.mjs';
export function markLabels(doc){return inspectMarks(doc).map(m=>({...m,label:m.status==='outside'?`${m.id} · outside (${m.distance.toFixed(3)} / ${m.total.toFixed(3)})`:`${m.id} · ${m.distance.toFixed(3)} / ${m.total.toFixed(3)}${m.status==='stationary'?' · stationary':''}`}));}
