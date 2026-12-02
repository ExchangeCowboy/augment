import { mkdir, rename, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Entry } from './types.ts';
import type { RunUsage } from './usage.ts';
import type { SessionPersistence } from './session-persistence.ts';

export class Sessions {
 directory:string;adapter?:SessionPersistence;private transient=new Map<string,Entry[]>();
 constructor(directory:string,adapter?:SessionPersistence){this.directory=directory;this.adapter=adapter;}
 async start(label:string):Promise<{name:string;history:Entry[]}>{if(!/^[a-zA-Z0-9_-]{1,64}$/.test(label))throw Error('Invalid session label.');const name=`${label}-${randomUUID()}`;await this.save(name,[]);return {name,history:[]};}
 path(name:string){if(!/^[a-zA-Z0-9_-]{1,128}$/.test(name))throw Error('Invalid session filename.');return join(this.directory,`${name}.json`);}
 async remove(name:string){this.path(name);if(this.adapter){if(!this.adapter.remove)throw Error("Conversation adapter does not support deletion");await this.adapter.remove(name);}this.transient.delete(name);await rm(join(this.directory,`${name}.usage.json`),{force:true});}
 async load(name:string):Promise<Entry[]>{this.path(name);return this.adapter?await this.adapter.load(name):this.transient.get(name)??[];}
 async save(name:string,history:Entry[],runs?:RunUsage[]){this.path(name);if(this.adapter)await this.adapter.save(name,history,true);else this.transient.set(name,history.map(v=>Object.defineProperties({} as Entry,Object.getOwnPropertyDescriptors(v))));
 if(runs){await mkdir(this.directory,{recursive:true});const metrics=join(this.directory,`${name}.usage.json`),temp=`${metrics}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify({version:1,cachedInputIncludedInInput:true,runs},null,2),{mode:0o600});await rename(temp,metrics);}}
}
