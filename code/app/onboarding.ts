import { configText } from './config-text.ts';
import { skillLearning, type SkillLearningSettings } from './config.ts';
import { withAccessLock } from './access.ts';
import { readFile, rename } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'smol-toml';
import { commitConfiguration } from './config-transaction.ts';
import { validateSoul } from './soul.ts';
import { userTimezone, type UserTimezone } from './user-timezone.ts';
import { validateUserProfile } from './user-profile.ts';
import { personalName } from './personal-name.ts';

type Proposal={soul:string;user:string;user_timezone?:UserTimezone;skill_learning?:SkillLearningSettings};
/** Session-local authority, created only by an owner input handler. Never a tool. */
export class Onboarding {
 root:string;active=false;turns=0;started=0;proposal?:Proposal;baseline?:Proposal;
 private nameBefore?:unknown;
 constructor(root:string){this.root=root;}
 cancel(){this.active=false;this.proposal=undefined;this.baseline=undefined;}
 async start(){
  this.baseline={soul:await readFile(join(this.root,'identity/soul.md'),'utf8'),user:await readFile(join(this.root,'identity/user.md'),'utf8'),user_timezone:userTimezone(parse(await readFile(join(this.root,'config/augment.toml'),'utf8')).user_timezone),skill_learning:skillLearning(parse(await readFile(join(this.root,'config/augment.toml'),'utf8')).skill_learning)};
  this.proposal=undefined;this.active=true;this.turns=0;this.started=Date.now();
  this.nameBefore=parse(await readFile(join(this.root,'config/augment.toml'),'utf8')).agent_name;
 }
 async guidance(){
  if(!this.active)return '';
  if(++this.turns>32||Date.now()-this.started>30*60*1000){this.cancel();return 'The bounded onboarding session ended without saving. Setup remains unchanged. Owner may explicitly run /onboarding again.';}
  const guide=await readFile(new URL('./prompts/onboarding.md',import.meta.url),'utf8');
  return guide+'\nCurrent fixed-destination identity documents:\n'+JSON.stringify(this.baseline);
 }
 capture(message:string){
  if(!this.active)return message;
  const markers=[...message.matchAll(/```augment-onboarding\s*\n([\s\S]*?)\n```/g)];
  if(!markers.length)return message;
  if(markers.length!==1)throw Error('Provide exactly one onboarding proposal. Nothing saved.');
  const p:unknown=JSON.parse(markers[0][1]);
  if(!p||typeof p!=='object'||Array.isArray(p)||!Object.hasOwn(p,'soul')||!Object.hasOwn(p,'user')||Object.keys(p).some(k=>!['soul','user','user_timezone','skill_learning'].includes(k)))throw Error('Setup proposal permits only soul, user and optional confirmed user_timezone. Nothing saved.');
  const v=p as Proposal;validateSoul(v.soul);validateUserProfile(v.user);
  if(v.soul.length+v.user.length>100000)throw Error('Onboarding proposal exceeds session bound. Nothing saved.');
  this.proposal={soul:v.soul,user:v.user,skill_learning:v.skill_learning===undefined?this.baseline?.skill_learning:skillLearning(v.skill_learning),...(v.user_timezone===undefined?{}:{user_timezone:userTimezone(v.user_timezone)!})};
  return message+'\n\nNothing saved yet. Review both complete documents above; run /onboarding confirm to save exactly this proposal and finish, or /onboarding cancel.';
 }
 async confirm(move:typeof rename=rename){return withAccessLock(this.root,false,()=>this.save(move));}
 private async save(move:typeof rename){
  if(this.active&&Date.now()-this.started>30*60*1000){this.cancel();throw Error('Onboarding session expired without saving; run /onboarding again.');}
  if(!this.active||!this.proposal||!this.baseline)throw Error('No active reviewed setup proposal; nothing saved.');
  const identity=join(this.root,'identity'),config=join(this.root,'config');
  // Narrow trusted exception, not a general tool grant. Reject redirected destinations.
  for(const p of [this.root,identity,config,join(identity,'soul.md'),join(identity,'user.md'),join(config,'augment.toml')])if(lstatSync(p).isSymbolicLink())throw Error('Setup destinations must not be symbolic links. Nothing saved.');
  const file=join(config,'augment.toml'),before=await readFile(file,'utf8'),doc=parse(before);
  if(this.proposal.user_timezone){
   if(JSON.stringify(userTimezone(doc.user_timezone))!==JSON.stringify(this.baseline.user_timezone))throw Error('Timezone changed since onboarding started; review again. Nothing saved.');
   doc.user_timezone=userTimezone(this.proposal.user_timezone)!;
  }
  if(JSON.stringify(skillLearning(doc.skill_learning))!==JSON.stringify(this.baseline.skill_learning))throw Error('Skill learning changed since onboarding started; review again. Nothing saved.');
  doc.skill_learning=skillLearning(this.proposal.skill_learning);
  doc.onboarding={first_run:false};
  if(doc.agent_name!==this.nameBefore)throw Error('Agent name changed since onboarding started; review again. Nothing saved.');
  // The reviewed soul contains the agreed name. An existing explicit owner override wins.
  if(typeof doc.agent_name!=='string'||!doc.agent_name.trim()){
   const agreed=personalName(this.proposal.soul);if(agreed!=='AUGMENT')doc.agent_name=agreed;
  }
  await commitConfiguration([
   {path:join(identity,'soul.md'),before:this.baseline.soul,content:this.proposal.soul},
   {path:join(identity,'user.md'),before:this.baseline.user,content:this.proposal.user},
   {path:file,before,content:configText(before,doc)}
  ],config,move);
  // Read durable completion and exact destinations before claiming success.
  const saved=parse(await readFile(file,'utf8'));
  if(JSON.stringify(skillLearning(saved.skill_learning))!==JSON.stringify(skillLearning(this.proposal.skill_learning))||(saved.onboarding as {first_run:boolean}).first_run!==false||(this.proposal.user_timezone&&JSON.stringify(userTimezone(saved.user_timezone))!==JSON.stringify(this.proposal.user_timezone))||await readFile(join(identity,'soul.md'),'utf8')!==this.proposal.soul||await readFile(join(identity,'user.md'),'utf8')!==this.proposal.user)throw Error('Setup readback failed; inspect saved state.');
  if(saved.agent_name!==doc.agent_name)throw Error('Setup agent-name readback failed; inspect saved state.');
  this.cancel();
  return 'Agreed soul and user documents saved. Onboarding durably complete.';
 }
}
