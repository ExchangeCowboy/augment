"""The offline config model must actually load its prerequisite and dispatch remember."""
import json,os,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
from exercise_config import ModelFixture
CODE=Path(__file__).resolve().parents[2]
class ConfigModel(unittest.TestCase):
    def test_actual_agent_loads_usage_guide_and_executes_the_promised_tool(self):
        node=shutil.which('node')
        if not node:self.skipTest('capability: Node>=24 missing')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);key=root/'fixture.key';fixture=ModelFixture();key.write_text(fixture.key);key.chmod(0o600)
            script="""import assert from 'node:assert/strict';
import {initializeData} from './app/paths.ts';import {Tools} from './app/tools.ts';import {Skills} from './app/skills.ts';import {Agent} from './app/agent.ts';import {HttpProvider} from './app/providers/http.ts';import {writeFile} from 'node:fs/promises';
const [data,base,key]=process.argv.slice(1);await initializeData(process.cwd(),data);await writeFile(data+'/config/mods.toml','[mods]\\nremember=true\\nload-skill=true\\n');await writeFile(data+'/config/augment.toml','[skill_learning]\\nforeground=false\\nbackground=false\\n');
const tools=new Tools({skills:new Skills(data+'/skills'),cwd:data+'/workspace'});const provider=new HttpProvider({type:'openai-compatible',base_url:base,model:'offline',api_key_file:key},{harness:'{{instructions}}\\n{{tools}}\\n{{conversation}}',compactionHarness:'{{instructions}}\\n{{tools}}\\n{{conversation}}'});const agent=new Agent({tools,provider,personality:'Fixture'});await agent.run('offline configuration fixture');const results=agent.history.filter(e=>e.role==='tool').map(e=>JSON.parse(e.content));assert.ok(results.some(e=>e.name==='remember'&&e.ok===true),JSON.stringify(results));console.log(JSON.stringify(results.map(e=>({name:e.name,ok:e.ok}))));"""
            try:
                result=subprocess.run([node,'--input-type=module','-e',script,str(root/'data'),fixture.base,str(key)],cwd=CODE,text=True,capture_output=True,timeout=20)
                self.assertEqual(result.returncode,0,result.stdout+result.stderr)
                self.assertEqual(len(fixture.requests),3)
            finally:fixture.close()
if __name__=='__main__':unittest.main()
