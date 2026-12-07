import {replay,history} from '../edit/index.mjs';import {parseJSON,encodeJSON} from './codec.mjs';
export function saveProject(h){replay({...h,cursor:h.commands.length});return encodeJSON({format:'curve-loom/1',base:h.base,commands:h.commands,cursor:h.cursor});}
export function openProject(text){let raw=parseJSON(text);if(raw?.format!=='curve-loom/1')throw Error('Not a Curve Loom project.');let h={...history(raw.base),commands:structuredClone(raw.commands),cursor:raw.cursor};replay({...h,cursor:h.commands?.length});replay(h);return h;}
