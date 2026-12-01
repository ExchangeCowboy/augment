import { join } from "node:path";
import { ConfigTerminal, ConfigCancelled } from "./config-terminal.ts";
import { ModRegistry } from "./mods.ts";

export async function modsCommand(root:string,data:string):Promise<void>{
  // Discovery reads only metadata. Cancel must not seed defaults or personal data.
  const mods=new ModRegistry(join(root,"mods"),join(data,"config"),{readOnly:true});
  const statuses=mods.statuses();const io=new ConfigTerminal();
  try {
    const choices=await io.checklist(statuses.map(row=>({id:row.id,label:row.friendlyName,description:row.friendlyDescription+(row.desired&&row.error?' '+row.error:''),enabled:row.desired,error:row.desired?null:row.error})));
    io.check();
    if(Object.keys(choices).length){await mods.setChoices(choices,Object.fromEntries(statuses.map(row=>[row.id,row.desired])));io.print("Mod choices saved. Restart Augment to apply; running sessions are unchanged.");}
    else io.print("No valid installed mods to save. Nothing changed.");
  }catch(error){if(error instanceof ConfigCancelled)io.print("Mods cancelled. Nothing was saved.");else throw error;}
  finally{io.close();}
}
