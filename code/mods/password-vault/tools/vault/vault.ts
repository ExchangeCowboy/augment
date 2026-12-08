import {executeCombined} from '../../combined.ts';
import type {Tools} from '../../../../app/tools.ts';
import type {Arguments} from '../../../../app/types.ts';
export const execute=(tools:Tools,args:Arguments)=>executeCombined(tools,args,'full');
