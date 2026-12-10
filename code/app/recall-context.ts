import type { Entry } from './types.ts';
const STOP=new Set('a an the what which where when how why is are was were do does did can could would should will i me my we you your it its this that these those of for to in on at from and or with about please tell know have has be been next comes continuing project settle settled remember decided actually because except'.split(' '));
export function recallTerms(text:string){return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu)??[])].filter(term=>!STOP.has(term));}
/** Lexical cues only. Never include tool payloads, actions, peer snapshots or
 * compaction evidence. Separate current/recent/anchor queries avoid one long
 * generic message crowding every ongoing project term out of FTS's term window.
 */
export function recallQueries(message:string,context:readonly Entry[]=[]){
 const conversation=context.filter(e=>(e.role==='user'||e.role==='assistant')&&!/^\s*[\[{]/.test(e.content)&&e.origin!=='memory_review');
 const recent=conversation.slice(-8).reverse().flatMap(e=>recallTerms(e.content).slice(0,8));
 const anchors=conversation.filter(e=>e.role==='user').slice(0,2).flatMap(e=>recallTerms(e.content).slice(0,10));
 return [...new Set([recallTerms(message).slice(0,20).join(' '),[...new Set(recent)].slice(0,20).join(' '),[...new Set(anchors)].slice(0,20).join(' ')].filter(Boolean))];
}
