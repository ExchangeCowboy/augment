import {DatabaseSync} from 'node:sqlite';
import {mkdir,open,lstat,realpath,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,relative,extname} from 'node:path';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import type {Entry,ProviderImage} from '../types.ts';
export const MEDIA_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const CHAT_ID=/^web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const MAX_IMAGE=8*1024*1024,MAX_IMAGES=4,MAX_PIXELS=16_000_000;
export class MediaError extends Error {status:number;constructor(status:number,message:string){super(message);this.status=status;}}
function reject(status:number,message:string):never{throw new MediaError(status,message);}
export async function decodeImage(bytes:Buffer,mime:string){
 if(!bytes.length||bytes.length>MAX_IMAGE)reject(413,'Image must contain 1–8388608 bytes');
 const formats:Record<string,string>={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'};
 if(!formats[mime])reject(415,'Use PNG, JPEG or WebP images');
 try{const image=sharp(bytes,{limitInputPixels:MAX_PIXELS,failOn:'warning',animated:false});const info=await image.metadata();
 if(info.format!==formats[mime]||!info.width||!info.height||info.width>8192||info.height>8192||info.width*info.height>MAX_PIXELS||(info.pages??1)>1)throw Error();
 // Fully decode and normalize: strip metadata, animation and foreign trailing payloads.
 const normalized=await image.rotate().png().toBuffer({resolveWithObject:true});if(normalized.data.length>MAX_IMAGE)reject(413,'Decoded image is too large');
 return {bytes:normalized.data,mime:'image/png',width:normalized.info.width,height:normalized.info.height};
 }catch(e){if(e instanceof MediaError)throw e;reject(415,'Invalid, truncated, animated or oversized image');}
}
export type MediaInfo={id:string;chat:string;mime:string;name:string;width:number|null;height:number|null;size:number;kind:string};
/** Full-line transport directives only, never literal fenced code. */
export function mediaDirectives(text:string){const paths:string[]=[],lines:string[]=[];let fence='',length=0;for(const line of text.split('\n')){const mark=/^ {0,3}(`{3,}|~{3,})/.exec(line);if(mark){if(!fence){fence=mark[1][0];length=mark[1].length;}else if(mark[1][0]===fence&&mark[1].length>=length){fence='';length=0;}lines.push(line);continue;}const match=!fence&&/^(?:MEDIA|FILE):([^\r\n]+)\r?$/.exec(line);if(match){paths.push(match[1].trim());continue;}lines.push(line);}return {paths,text:lines.join('\n').trim()};}
/** Private blob store: no URL or browser-supplied path ever resolves to a host file. */
export class MediaStore {
 root:string;file:string;
 constructor(root:string){this.root=root;this.file=join(root,'memory/webui/media.db');}
 private async db(){await mkdir(join(this.file,'..'),{recursive:true,mode:0o700});for(const p of [this.root,join(this.root,'memory'),join(this.root,'memory/webui'),...['','-journal','-wal','-shm'].map(s=>this.file+s)])try{if((await lstat(p)).isSymbolicLink())throw Error('Media store must not be a symlink');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const db=new DatabaseSync(this.file);await import('node:fs/promises').then(fs=>fs.chmod(this.file,0o600));db.exec(`PRAGMA busy_timeout=5000;PRAGMA secure_delete=ON;CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,chat TEXT NOT NULL,mime TEXT,name TEXT,width INTEGER,height INTEGER,size INTEGER,kind TEXT,created INTEGER,bytes BLOB);`);return db;}
 async put(chat:string,bytes:Buffer,mime:string,name:string,kind='upload'):Promise<MediaInfo>{if(!CHAT_ID.test(chat))reject(404,'Conversation not found');
 const info=kind==='upload'||mime.startsWith('image/')?await decodeImage(bytes,mime):{bytes,mime,width:null,height:null};
 const clean=name.replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,120)||'Image';const id=randomUUID(),db=await this.db();try{db.exec('BEGIN IMMEDIATE');const used=db.prepare('SELECT COALESCE(SUM(size),0) AS n,COUNT(*) AS count FROM media WHERE chat=?').get(chat)!;if(Number(used.n)+info.bytes.length>64*1024*1024||Number(used.count)>=128)reject(413,'Conversation media quota reached');db.prepare('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,chat,info.mime,clean,info.width,info.height,info.bytes.length,kind,Date.now(),info.bytes);db.exec('COMMIT');return {id,chat,mime:info.mime,name:clean,width:info.width,height:info.height,size:info.bytes.length,kind};}finally{db.close();}}
 async get(chat:string,id:string):Promise<MediaInfo&{bytes:Buffer}>{if(!CHAT_ID.test(chat)||!MEDIA_ID.test(id))reject(404,'Media not found');const db=await this.db();try{const row=db.prepare('SELECT * FROM media WHERE id=? AND chat=?').get(id,chat);if(!row)reject(404,'Media not found');return {...row,bytes:Buffer.from(row!.bytes as Uint8Array)} as unknown as MediaInfo&{bytes:Buffer};}finally{db.close();}}
 async infos(chat:string,ids:unknown):Promise<MediaInfo[]>{if(!Array.isArray(ids)||ids.length>MAX_IMAGES||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!MEDIA_ID.test(id)))reject(400,'Invalid image IDs');const out=[];for(const id of ids){const {bytes,...info}=await this.get(chat,id);if(info.kind!=='upload')reject(400,'Only uploaded images may be attached');out.push(info);}return out;}
 async remove(chat:string,id?:string){const db=await this.db();try{if(id)db.prepare('DELETE FROM media WHERE chat=? AND id=?').run(chat,id);else db.prepare('DELETE FROM media WHERE chat=?').run(chat);}finally{db.close();}}
 async prune(chat:string,keep:Set<string>){const db=await this.db();try{for(const row of db.prepare('SELECT id,created FROM media WHERE chat=? AND kind=?').all(chat,'upload'))if(!keep.has(String(row.id))&&Number(row.created)<Date.now()-86400000)db.prepare('DELETE FROM media WHERE id=? AND chat=?').run(row.id,chat);}finally{db.close();}}
 artifactRoot(chat:string){if(!CHAT_ID.test(chat))throw Error('Invalid conversation');return join(this.root,'workspace','web-artifacts',chat);}
 /** Pin directory inodes while descending; checking realpath then reopening by
  * pathname alone would permit an intermediate symlink-swap race on Linux. */
 private async parent(target:string){let handle=await open(this.root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{for(const part of relative(this.root,target).split('/').slice(0,-1)){const next=await open(`/proc/self/fd/${handle.fd}/${part}`,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);await handle.close();handle=next;}return handle;}catch(e){await handle.close();throw e;}}
 async discardArtifacts(chat:string){const target=this.artifactRoot(chat);let parent;try{parent=await this.parent(target);await rm(`/proc/self/fd/${parent.fd}/${chat}`,{recursive:true,force:true});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}finally{await parent?.close();}}
 async capture(chat:string,path:string):Promise<MediaInfo>{const root=this.artifactRoot(chat),target=resolve(path),rel=relative(root,target);if(!rel||rel.startsWith('..')||rel.includes('\\')||resolve(root,rel)!==path)reject(404,'Artifact not accessible');
 // Every component including allowed root is plain; no symlink escape or private-file links.
 let component=this.root;for(const part of relative(this.root,target).split('/')){component=join(component,part);const s=await lstat(component);if(s.isSymbolicLink())reject(404,'Artifact not accessible');}
 if(await realpath(target)!==target)reject(404,'Artifact not accessible');const parent=await this.parent(target);let handle;try{handle=await open(`/proc/self/fd/${parent.fd}/${target.split('/').at(-1)!}`,constants.O_RDONLY|constants.O_NOFOLLOW);const s=await handle.stat();if(!s.isFile()||s.nlink!==1||s.size<1||s.size>MAX_IMAGE)reject(415,'Artifact must be a bounded regular file');const mime:Record<string,string>={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.txt':'text/plain','.csv':'text/csv','.pdf':'application/pdf','.json':'application/json'};const type=mime[extname(target).toLowerCase()];if(!type)reject(415,'Unsupported artifact type');const bytes=await handle.readFile();if(bytes.length!==s.size)reject(409,'Artifact changed');if(type==='application/pdf'&&!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))reject(415,'Invalid PDF');if(type.startsWith('text/')||type==='application/json'){try{const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(type==='application/json')JSON.parse(text);}catch{reject(415,'Invalid text file');}if(bytes.includes(0))reject(415,'Invalid text file');}return await this.put(chat,bytes,type,target.split('/').at(-1)!,'artifact');}finally{await handle?.close();await parent.close();}}
}
export async function providerImages(root:string,session:string,history:readonly Entry[]):Promise<ProviderImage[]>{const store=new MediaStore(root),out:ProviderImage[]=[];for(const [index,entry]of history.entries())for(const image of entry.images??[]){if(image.chat!==session)throw Error('Image conversation ownership mismatch');const media=await store.get(session,image.id);out.push({id:image.id,index,mime:media.mime,bytes:media.bytes});}if(out.length>32)throw Error('Image context exceeds 32 images; start a new conversation');return out;}
