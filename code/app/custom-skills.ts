import {existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
/** Known shipped guide names, including retired/edited stock guides. Such edits are
 * preserved in place, not reclassified as owner-created automatic-learning targets. */
const STOCK=new Set(['backup-use','augment-core-profiler','self-development','apply-patch-use','command-runner-use','web-research','personal-onboarding','onboarding-skill']);
export function migrateCustomSkills(library:string,provenanceFile=join(library,"..",".augment-shipped.json")):string {
 mkdirSync(library,{recursive:true});if(lstatSync(library).isSymbolicLink())throw Error('Skill library must not be a symlink.');
 const custom=join(library,'custom');mkdirSync(custom,{recursive:true});if(lstatSync(custom).isSymbolicLink())throw Error('Custom skill library must not be a symlink.');
 const shipped=new Set(STOCK),record=join(library,'.shipped-guides.json');
 if(existsSync(record)){if(lstatSync(record).isSymbolicLink())throw Error('Invalid skill provenance path.');const names=JSON.parse(readFileSync(record,'utf8'));if(!Array.isArray(names)||names.some(n=>typeof n!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(n)))throw Error('Invalid skill provenance.');for(const name of names)shipped.add(name);}
 try{for(const row of JSON.parse(readFileSync(provenanceFile,'utf8')))if(/^skills\/[^/]+\/SKILL\.md$/.test(row.path))shipped.add(row.path.split('/')[1]);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const moves:[string,string][]=[];
 const reserved=new Set<string>();
 const packageRoots=[join(library,'..','mods'),fileURLToPath(new URL('../mods',import.meta.url))];
 for(const root of packageRoots)if(existsSync(root))for(const mod of readdirSync(root,{withFileTypes:true}))if(mod.isDirectory()){const skills=join(root,mod.name,'skills');if(existsSync(skills))for(const e of readdirSync(skills,{withFileTypes:true}))if(e.isDirectory())reserved.add(e.name);}
 for(const entry of readdirSync(library,{withFileTypes:true})){
  if(entry.name==='custom'||shipped.has(entry.name)||!entry.isDirectory()||!existsSync(join(library,entry.name,'SKILL.md')))continue;
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name))continue;
  const from=join(library,entry.name),to=join(custom,entry.name);
  if(reserved.has(entry.name))throw Error(`Custom skill migration collides with a packaged skill: ${entry.name}. Original retained.`);
  if(existsSync(to))throw Error(`Custom skill migration collision: ${entry.name}. Both copies retained; resolve explicitly.`);
  moves.push([from,to]);
 }
 const revisions=join(library,'.revisions');if(existsSync(revisions)&&!existsSync(join(custom,'.revisions')))moves.push([revisions,join(custom,'.revisions')]);
 // Same-filesystem rename preserves the complete package, supporting files and revisions.
 // A stopped migration is idempotent: already moved folders are no longer candidates.
 for(const [from,to]of moves)renameSync(from,to);
 const names=JSON.stringify([...shipped].sort())+'\n';if(!existsSync(record)||readFileSync(record,'utf8')!==names){const temp=record+'.'+randomUUID()+'.new';writeFileSync(temp,names,{mode:0o600,flag:'wx'});renameSync(temp,record);}
 return custom;
}
