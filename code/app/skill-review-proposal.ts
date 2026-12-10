import {matches} from './tool-validation.ts';
export const REVIEW_SCHEMA={type:'object',additionalProperties:false,properties:{changes:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,properties:{name:{type:'string'},content:{type:'string'}},required:['name','content']}}},required:['changes']};
/** Structural validation only; authoring admission still validates skill syntax,
 * ownership, paths and current bytes before any save. */
export function reviewProposal(message:string):{changes:{name:string;content:string}[]}{
 const value=JSON.parse(message);
 if(!matches(value,REVIEW_SCHEMA))throw Error('Invalid review proposal.');
 return value;
}
