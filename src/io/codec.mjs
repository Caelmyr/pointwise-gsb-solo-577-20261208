export function parseJSON(text){if(typeof text!=='string'||text.length>2000000)throw Error('Project input exceeds 2 MB.');try{return JSON.parse(text)}catch{throw Error('This is not valid JSON.')}}
export function encodeJSON(value){return JSON.stringify(value,null,2);}
export function xml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}
