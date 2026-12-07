import {validate} from '../document/index.mjs';import {apply} from './commands.mjs';
export function history(base){return{base:validate(base),commands:[],cursor:0};}
export function replay(h){if(!h||!Array.isArray(h.commands)||h.commands.length>1000||!Number.isInteger(h.cursor)||h.cursor<0||h.cursor>h.commands.length)throw Error('Invalid edit history.');let base=validate(h.base);return h.commands.slice(0,h.cursor).reduce(apply,base);}
export function execute(h,c){if(h.cursor>=1000)throw Error('Edit history is full. Save a fresh source to continue.');let commands=[...h.commands.slice(0,h.cursor),structuredClone(c)],next={...h,commands,cursor:commands.length};replay(next);return next;}
export function undo(h){return{...h,cursor:Math.max(0,h.cursor-1)};}
export function redo(h){return{...h,cursor:Math.min(h.commands.length,h.cursor+1)};}
