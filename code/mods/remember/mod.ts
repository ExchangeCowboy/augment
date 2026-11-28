import type { Tools } from '../../app/tools.ts';
import type { SessionPersistence } from '../../app/session-persistence.ts';
export async function sessionPersistence(tools:Tools):Promise<SessionPersistence|undefined>{
 if(!tools.enabled('remember'))return;
 const {RememberStore}=await import('./store.ts');return new RememberStore(tools.root);
}
