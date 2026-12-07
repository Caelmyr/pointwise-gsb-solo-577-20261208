import {identifier} from '../document/index.mjs';import {matrix} from '../world/index.mjs';
export function newInstance(doc,path,id,transform){identifier(id);if(!doc.paths.some(p=>p.id===path))throw Error('Choose an existing source path.');if(doc.instances.some(i=>i.id===id))throw Error('Duplicate instance.');return{id,path,matrix:matrix(transform),visible:true};}
export function transformInstance(instance,transform){return{...instance,matrix:matrix(transform)};}
