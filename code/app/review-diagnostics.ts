import {safeDiagnosticError} from './diagnostics.ts';
export type ReviewFailure={session:string;stage:string;code:string;message:string;pending:true;saved:number};
const known=new Set([
 'Reviewer attempted tool execution.','Invalid review proposal.','Invalid review change.',
 'Use a lowercase skill name with hyphens, under 64 characters.',
 'Invalid double-quoted frontmatter string; use a JSON string.',
 'Skill exceeds 32,000 characters; move detail to references.','Skill requires YAML frontmatter.',
 'Skill requires name.','Skill requires description.','Invalid name.','Invalid description.',
 'Keep the skill description under 400 characters.','Skill body is empty.','Skill name mismatch.',
 'Existing skill not supplied to reviewer.','Saved review superseded; pending evidence retained.',
 'Skill registration collision.','Skill changed during review.',
 'Review cannot introduce missing/outside supporting files.','New skill directory already exists.',
 'Invalid coordination path','Invalid coordination database',
 'Skill edit superseded.','Skill readback failed.','Skill learning path must not be a symbolic link.',
]);
const actions:Record<string,string>={
 provider:'Check the configured review provider connection, authentication, model and limits.',
 proposal:'The reviewer must return one JSON object with changes (at most three name/content pairs), not tool calls.',
 validation:'Correct the proposed skill name/frontmatter/body or supporting-file references before another review.',
 save:'Inspect current skill/revision and access/storage state before retrying; do not overwrite newer owner edits.',
 commit:'Inspect durable skill receipts and storage health before retrying.',
 capture:'Inspect learning database access and available storage; uncaptured material is not claimed retained.',
 storage:'Inspect learning database access, filesystem permissions and free space.',
 configuration:'Repair the saved skill-learning configuration before another review.',
 scheduling:'Inspect the pending-review database and access/storage state.',
};
/** No arbitrary exception text: known runtime validation text plus curated provider/OS evidence. */
export function reviewFailure(error:unknown,session:string,stage:string,saved=0,timedOut=false):ReviewFailure{
 const safe=safeDiagnosticError(error),raw=error instanceof Error?error.message:'',native=(error as {code?:unknown}|null)?.code;
 const sqliteCodes:Record<number,string>={5:'SQLITE_BUSY',6:'SQLITE_BUSY',8:'SQLITE_READONLY',10:'SQLITE_IOERR',13:'SQLITE_FULL'};
 const sqlite=typeof (error as {errcode?:unknown}|null)?.errcode==='number'?sqliteCodes[(error as {errcode:number}).errcode&255]:undefined;
 const code=timedOut?'timeout':stage==='proposal'?'malformed_proposal':stage==='validation'?'invalid_skill':sqlite??(typeof native==='string'&&['EACCES','EPERM','ENOSPC','EROFS','EIO','EBUSY','SQLITE_BUSY','SQLITE_FULL','SQLITE_READONLY','SQLITE_IOERR'].includes(native)?native:safe.category);
 const nativeCauses:Record<string,string>={EACCES:'Filesystem access denied.',EPERM:'Filesystem operation not permitted.',ENOSPC:'Storage has no free space.',EROFS:'Filesystem is read-only.',EIO:'Storage input/output failure.',EBUSY:'Storage is busy.',SQLITE_BUSY:'Learning database is busy.',SQLITE_FULL:'Learning database storage is full.',SQLITE_READONLY:'Learning database is read-only.',SQLITE_IOERR:'Learning database input/output failure.'};
 const cause=timedOut?'Review exceeded the 60-second deadline.':nativeCauses[code]??(known.has(raw)?raw:stage==='proposal'&&error instanceof SyntaxError?'Reviewer returned malformed JSON.':safe.summary+(safe.statusCode?` (HTTP ${safe.statusCode})`:''));
 const message=`Skill review failed at ${stage}: ${cause} [${code}; evidence ${safe.fingerprint}]. ${actions[stage]??actions.storage} ${saved} verified skill save(s) completed in this attempt before failure; those saves remain committed. Outstanding review evidence remains pending for a later activity or launch; no idle retry and no task replay. ${stage==='capture'?'Capture failed; retention of this material is unproven.':''}`;
 return {session,stage,code,message,pending:true,saved};
}
