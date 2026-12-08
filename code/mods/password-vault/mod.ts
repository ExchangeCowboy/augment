import {vaultScopeEnabled,legacyVaultSettings} from './capability.ts';
import type {Tools} from '../../app/tools.ts';
export const extensions={
 async passwordVaultCapability(tools:Tools){if(!vaultScopeEnabled(tools,'full'))return;const {EXTENSION}=await import('./transport.ts');return {uri:EXTENSION,description:'Authenticated encrypted runtime credential transfer v1',required:false};},
 async passwordVaultReceive(tools:Tools,peer:string,body:string,environment:NodeJS.ProcessEnv){if(!vaultScopeEnabled(tools,'full'))throw Error('Password vault disabled');const {receive}=await import('./transport.ts');return receive(tools,peer,body,environment);}
};
