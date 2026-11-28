import type { Entry } from './types.ts';
/** Optional mod-owned conversation persistence. No core storage fallback. */
export interface SessionPersistence {
  save(session: string, history: Entry[], complete?: boolean): Promise<void>;
  load(session: string): Promise<Entry[]>;
  retain?(session:string,history:Entry[]):Promise<Entry[]>;
}
