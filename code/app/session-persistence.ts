import type { Entry } from './types.ts';
/** Optional mod-owned conversation persistence. No core storage fallback. */
export interface SessionPersistence {
  readonly supportsImages?:boolean;
  save(session: string, history: Entry[], complete?: boolean): Promise<void>;
  load(session: string): Promise<Entry[]>;
  remove?(session:string):Promise<void>;
  retain?(session:string,history:Entry[]):Promise<Entry[]>;
}
