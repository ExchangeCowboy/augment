import type {Tools} from '../../../../app/tools.ts';
import type {Arguments} from '../../../../app/types.ts';
import {executeLite} from '../../lite.ts';
export const execute=(tools:Tools,args:Arguments)=>executeLite(tools,'vault-ssh-reset',args);
