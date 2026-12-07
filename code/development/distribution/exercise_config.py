#!/usr/bin/env python3
"""Real PTY configuration checks. Offline HTTP and simulated Codex; no host manager/auth."""
import argparse, fcntl, json, os, pty, select, signal, struct, subprocess, termios, threading, time, tomllib
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class Terminal:
    def __init__(self, argv, env, columns=160):
        self.master,self.slave=pty.openpty()
        fcntl.ioctl(self.slave,termios.TIOCSWINSZ,struct.pack('HHHH',32,columns,0,0))
        self.before=termios.tcgetattr(self.slave)
        def controlling():
            os.setsid();fcntl.ioctl(self.slave,termios.TIOCSCTTY,0)
        self.p=subprocess.Popen([str(x) for x in argv],stdin=self.slave,stdout=self.slave,stderr=self.slave,env=env,preexec_fn=controlling)
        self.output=b'';self.offset=0;self.closed=False
    def send(self,text): os.write(self.master,text.encode() if isinstance(text,str) else text)
    def pump(self,timeout=.1):
        if select.select([self.master],[],[],timeout)[0]:
            try:self.output+=os.read(self.master,65536)
            except OSError:pass
    def expect(self,text,timeout=30):
        text=text.encode();deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            if text in self.output[self.offset:]:
                self.offset=self.output.index(text,self.offset)+len(text);return
            self.pump()
            if self.p.poll() is not None:break
        raise AssertionError(f'Missing {text!r}: '+self.output.decode(errors='replace'))
    def close(self):
        if self.closed:return
        self.closed=True
        # The session/group is owned even after the shell leader has exited.
        try:os.killpg(self.p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
        try:self.p.wait(timeout=3)
        except subprocess.TimeoutExpired:pass
        finally:
            try:os.killpg(self.p.pid,signal.SIGKILL)
            except ProcessLookupError:pass
            self.p.wait()
        for fd in (self.master,self.slave):
            try:os.close(fd)
            except OSError:pass
    def finish(self,code=0):
        try:
            deadline=time.monotonic()+30
            while self.p.poll() is None and time.monotonic()<deadline:self.pump()
            if self.p.poll() is None:raise AssertionError('PTY stuck')
            self.pump(.05)
            assert self.p.returncode==code,self.output.decode(errors='replace')
            after=termios.tcgetattr(self.slave)
            assert after==self.before,('terminal mode not restored',self.before,after)
            return self.output.decode(errors='replace')
        finally:self.close()

class ModelFixture:
    def __init__(self):
        self.models=['fixture/exact-one:Q4','fixture/exact-two:Q8'];self.requests=[];self.auth=[];self.posts=0;self.delay=0
        owner=self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                owner.auth.append(self.headers.get('Authorization'))
                if self.path!='/v1/models' or self.headers.get('Authorization')!='Bearer '+owner.key:self.send_response(401);self.end_headers();return
                self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps({'data':[{'id':id} for id in owner.models]}).encode())
            def do_POST(self):
                request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                owner.requests.append(request);owner.auth.append(self.headers.get('Authorization'));owner.posts+=1
                # Drain acceptance needs one real in-flight boundary, not a delay on every decision.
                if owner.posts==1:time.sleep(owner.delay)
                action={'kind':'reply','message':'Offline config fixture tool turn complete.'}
                if owner.posts in (1,2):
                    tool_name='load-skill' if owner.posts==1 else 'remember'
                    spec=next(s for s in request['response_format']['json_schema']['schema']['properties']['action']['anyOf'] if s.get('properties',{}).get('tool',{}).get('enum')==[tool_name])
                    args={'name':'remember-use'} if owner.posts==1 else {'action':'search','query':'offline configuration fixture'}
                    action={'action':{'kind':'tool','tool':tool_name,'arguments':{k:args.get(k) for k in spec['properties']['arguments']['properties']}}}
                self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(action)}}]}).encode())
        self.key='synthetic-config-secret'
        self.server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.base=f'http://127.0.0.1:{self.server.server_port}/v1'
    def close(self):self.server.shutdown();self.server.server_close();self.thread.join()

def select_custom(t):
    t.expect('Up/Down move · Space selects · Enter confirms')
    t.send('\r');t.expect('Up/Down move · Space selects · Enter confirms') # Enter alone must not select
    t.send('\x1b[B');t.expect('> (   ) Custom API (Local LLM)')
    t.send(' ');t.expect('( • ) Custom API (Local LLM)')
    t.send('\x1b[A');t.expect('> (   ) OpenAI Subscription') # focus is not selection
    t.send('\r');t.expect('Enter the URL for the custom endpoint')

def custom_finish(t,fixture,service='n'):
    t.send(fixture.base+'\r');t.expect('Enter the API Key')
    t.send(fixture.key+'\r');radio(t,1);t.expect('Configure the Augment to run as a service? (Y/n):')
    t.send(service+'\r')

def main(product,node,work):
    work.mkdir(parents=True,exist_ok=False);results=[];fixture=ModelFixture()
    env={**os.environ,'HOME':str(work),'XDG_CONFIG_HOME':str(work/'xdg'),'TERM':'xterm-256color'}
    env.pop('NO_COLOR',None)
    def launch(name,columns=160,extra=None):
        data=work/name
        return Terminal([node,product/'app/cli.ts','config'],env|{'AUGMENT_DATA_DIR':str(data)}|(extra or {}),columns),data
    try:
        t,data=launch('custom');select_custom(t);custom_finish(t,fixture)
        output=t.finish();assert fixture.key not in output
        assert '\x1b[38;2;22;156;172mOur first step' in output and '\x1b[3J' in output
        assert 'Common server ports' in output and '\x1b[1;135H' in output
        assert '( • ) Custom API (Local LLM)' in output
        config=(data/'config/augment.toml').read_text();assert 'fixture/exact-two:Q8' in config
        assert (data/'config/custom-api.key').stat().st_mode&0o777==0o600
        assert fixture.key not in config and len(fixture.requests)==0 # no automatic chat
        results.append('wide PTY arrows/radio/Enter, right-side box, masked key, exact model, no auto-chat, raw restore')
        # Real subsequent CLI/tool loop through HTTP, from the settings just saved.
        p=subprocess.run([str(node),str(product/'app/cli.ts'),'chat','--prompt','offline fixture tool turn'],env=env|{'AUGMENT_DATA_DIR':str(data)},text=True,capture_output=True,timeout=30)
        assert p.returncode==0,p.stdout+p.stderr
        assert 'Offline config fixture tool turn complete.' in p.stdout
        assert len(fixture.requests)>=2 and all(x['model']==fixture.models[1] for x in fixture.requests),len(fixture.requests)
        import sqlite3
        with sqlite3.connect('file:'+str(data/'memory/mainmemory.db')+'?mode=ro',uri=True) as db:
            entries=[{'role':row[0],'content':row[1]} for row in db.execute('SELECT role,content FROM messages')]
        assert entries
        tool_results=[json.loads(entry['content']) for entry in entries if entry.get('role')=='tool']
        assert any(x.get('name')=='remember' and x.get('ok') is True for x in tool_results)
        assert all(x=='Bearer '+fixture.key for x in fixture.auth)
        results.append('saved authenticated config drives actual CLI model/tool/reply turn (offline HTTP fixture)')
        for sig in [signal.SIGINT,signal.SIGTERM,signal.SIGHUP]:
            t,data=launch('signal-'+str(sig));t.expect('Up/Down move');t.p.send_signal(sig);t.finish(1)
            assert tomllib.loads((data/'config/augment.toml').read_text()).get('provider',{})=={}
        results.append('SIGINT/SIGTERM/SIGHUP restore raw mode and preserve unconfigured provider')
        t,data=launch('cancel-secret',80);select_custom(t);t.send(fixture.base+'\r');t.expect('Enter the API Key');t.send('never-echo-this');time.sleep(.1);t.send(b'\x03');output=t.finish(1);assert 'never-echo-this' not in output and not (data/'config/custom-api.key').exists()
        results.append('narrow fallback, Ctrl+C during masked key restores raw mode/no secret write')
        t,data=launch('bad-endpoint');select_custom(t);t.send('http://127.0.0.1:1/v1\r');t.expect('Enter the API Key');t.send('\r');t.expect('Retry or cancel?');t.send('r\r');t.expect('Enter the URL');custom_finish(t,fixture);t.finish()
        results.append('real failed endpoint retry then successful catalog discovery/configuration')
        fake=work/'fake-codex'
        fake.write_text('#!/bin/sh\ncase "$*" in\n--version) echo "codex-cli 0.170.0";;\n"login status") echo "Logged in using ChatGPT";;\n*) echo "SIMULATED Codex interactive ChatGPT login; no real authentication"; printf "Fixture login confirmation: "; read answer; test "$answer" = yes;;\nesac\n');fake.chmod(0o700)
        t,data=launch('codex',extra={'AUGMENT_CODEX_BIN':str(fake)})
        provider(t);radio(t,1);t.expect('Fixture login confirmation:');t.send('yes\n');radio(t);t.expect('Configure the Augment to run as a service?');t.send('n\r');output=t.finish();assert 'SIMULATED' in output
        config=tomllib.loads((data/'config/augment.toml').read_text());assert config['provider']=={'type':'codex'}
        results.append('actual fake Codex process interactive login simulation, TTY cooked/raw handoff and Codex default model')
        result={'status':'passed','checks':results,'count':len(results),'scope':'Local isolated homes. Offline HTTP models/tool turn and fake Codex login; no real authentication/inference, remote hosts, host services, or WebUI.'}
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:fixture.close()

def codex_only(product,node,work):
    """Affected config/dock/usage path; fake Codex, never owner authentication."""
    work.mkdir(parents=True,exist_ok=False);data=work/'data';fake=work/'codex';record=work/'requests.jsonl'
    fake.write_text('''#!/usr/bin/env python3
import json,os,sys
if '--version' in sys.argv: print('codex-cli 0.170.0');sys.exit(0)
if 'login' in sys.argv:
 if 'status' in sys.argv: print('Logged in using ChatGPT');sys.exit(0)
 assert '--device-auth' in sys.argv
 print('SIMULATED device login; no owner authentication');sys.exit(0)
def send(x): print(json.dumps(x),flush=True)
n=0
for line in sys.stdin:
 m=json.loads(line);method=m.get('method');p=m.get('params',{})
 with open(os.environ['FIXTURE_RECORD'],'a') as f:f.write(json.dumps(m)+'\\n')
 if 'id' not in m: continue
 result={}
 if method=='model/list': result={'data':[{'id':'picker-one','model':'fixture/exact-one','isDefault':True},{'id':'picker-two','model':'fixture/exact-two','isDefault':False}], 'nextCursor':None}
 if method=='config/read': result={'config':{}}
 if method=='thread/start': n+=1;result={'thread':{'id':str(n)}}
 send({'id':m['id'],'result':result})
 if method=='turn/start':
  action={'action':{'kind':'tool','tool':'load-skill','arguments':{'name':'fixture-guide'}}} if n==1 else {'action':{'kind':'reply','message':'Offline model selection verified.'}}
  send({'method':'item/completed','params':{'threadId':p['threadId'],'item':{'type':'agentMessage','text':json.dumps(action)}}})
  send({'method':'turn/completed','params':{'threadId':p['threadId'],'turn':{'status':'completed'}}})
''');fake.chmod(0o700)
    env={**os.environ,'HOME':str(work),'CODEX_HOME':str(work/'empty-codex'),'AUGMENT_DATA_DIR':str(data),'AUGMENT_CODEX_BIN':str(fake),'FIXTURE_RECORD':str(record),'TERM':'xterm-256color'}
    def launch(args):return Terminal([node,product/'app/cli.ts',*args],env)
    t=launch(['config']);provider(t);radio(t,1);radio(t,3);t.expect('Configure the Augment');t.send('n\r');(work/'config-pty.txt').write_text(t.finish())
    assert tomllib.loads((data/'config/augment.toml').read_text())['provider']=={'type':'codex','model':'fixture/exact-two'}
    # Enable only this fixture's reader, and disable background inference.
    (data/'config/mods.toml').write_text('[mods]\nload-skill=true\n')
    file=data/'config/augment.toml';file.write_text(file.read_text().replace('background = true','background = false').replace('webui = true','webui = false'))
    guide=data/'skills/custom/fixture-guide/SKILL.md';guide.parent.mkdir(parents=True,exist_ok=True);guide.write_text('---\nname: fixture-guide\ndescription: Offline measurement guide.\n---\nRetain this useful guide in context.\n')
    t=launch([]);t.expect('fixture/exact-two');t.send('Measure this offline task\r');t.expect('Offline model selection verified.');t.send('/usage\r');t.expect('uncached unknown');t.send('/exit\r');(work/'chat-pty.txt').write_text(t.finish())
    requests=[json.loads(line) for line in record.read_text().splitlines()];threads=[r['params'] for r in requests if r.get('method')=='thread/start'];turns=[r['params'] for r in requests if r.get('method')=='turn/start']
    assert len(threads)==len(turns)==2 and all(r['model']=='fixture/exact-two' for r in threads)
    assert 'Retain this useful guide' in turns[1]['input'][0]['text']
    measures=[]
    for thread,turn in zip(threads,turns):
        prompt=thread['baseInstructions'];history=json.loads(turn['input'][0]['text']);measures.append({'baseInstructionsCharacters':len(prompt),'conversationCharacters':len(turn['input'][0]['text']),'toolResultCharacters':sum(len(r['content']) for r in history if r['role']=='tool'),'historyEntries':len(history),'outputSchemaCharacters':len(json.dumps(turn['outputSchema'],separators=(',',':'))),'providerTokens':None})
    result={'status':'passed','scope':'Final artifact controlling PTY; fake Codex device login/catalog/requests, real Agent skill dispatch; no live auth/inference or efficiency claim.','model':'fixture/exact-two','requests':measures,'terminalRestored':True,'unknownUsageDisplayed':True}
    (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))

def radio(t, index=0):
    t.expect('Up/Down move · Space selects · Enter confirms')
    # Enter alone does not commit; focus moves independently of the single selection.
    t.send('\r');t.expect('Up/Down move · Space selects · Enter confirms')
    if index:t.send('\x1b[B'*index)
    t.send(' ');t.expect('( • )')
    t.send('\x1b[A\r')

def provider(t, custom=False):
    t.expect('Our first step is to configure the Augment to use an LLM.')
    radio(t,1 if custom else 0)

def reuse_only(product,node,work):
    """Final-package model-only flow using stock settings and synthetic auth."""
    work.mkdir(parents=True,exist_ok=False);fixture=ModelFixture();data=work/'data';(data/'config').mkdir(parents=True)
    fake=work/'codex';record=work/'codex-calls.jsonl'
    fake.write_text('''#!/usr/bin/env python3
import json,os,sys
with open(os.environ['FIXTURE_RECORD'],'a') as f:f.write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:]==['login','status']:
 print('Logged in using ChatGPT' if not os.environ.get('FIXTURE_EXPIRED') else 'Not logged in');sys.exit(1 if os.environ.get('FIXTURE_EXPIRED') else 0)
if '--version' in sys.argv: print('codex-cli 0.170.0');sys.exit(0)
if '--device-auth' in sys.argv:
 assert sys.argv[1:]==['-c','forced_login_method="chatgpt"','login','--device-auth']
 print('SYNTHETIC standard device-auth: https://example.invalid/device code TEST-ONLY',flush=True)
 print('Fixture device confirmation: ',end='',flush=True)
 assert input()=='yes';sys.exit(0)
assert 'app-server' in sys.argv
for line in sys.stdin:
 m=json.loads(line)
 if 'id' not in m:continue
 result={'data':[{'model':'fixture/new','isDefault':False}],'nextCursor':None} if m.get('method')=='model/list' else {}
 print(json.dumps({'id':m['id'],'result':result}),flush=True)
''');fake.chmod(0o700)
    env={**os.environ,'HOME':str(work),'CODEX_HOME':str(work/'empty-codex'),'AUGMENT_DATA_DIR':str(data),'AUGMENT_CODEX_BIN':str(fake),'FIXTURE_RECORD':str(record),'TERM':'xterm-256color'}
    env.pop('OPENAI_API_KEY',None);env.pop('CODEX_API_KEY',None);(work/'empty-codex').mkdir()
    file=data/'config/augment.toml';stock=(product/'config/augment.toml').read_text();assert '[provider]' in stock
    source=stock.replace('[provider]','[provider]\ntype = "codex"\nmodel = "fixture/old" # owner choice')
    def launch(extra=None):return Terminal([node,product/'app/cli.ts','config'],env|(extra or {}))
    try:
        file.write_text(source)
        t=launch();provider(t);radio(t);radio(t,2);output=t.finish();(work/'codex-pty.txt').write_text(output)
        assert file.read_text()==source.replace('"fixture/old"','"fixture/new"')
        assert output.index('OpenAI Subscription')<output.index('Use existing configuration')<output.index('fixture/new')
        assert '\x1b[38;2;22;156;172m' in output and '( • )' in output
        assert 'Select model number' not in output and '1. Change model' not in output
        calls=[json.loads(x) for x in record.read_text().splitlines()];assert calls[0]==['login','status'];assert len(calls)==2 and 'app-server' in calls[1]
        assert 'Configure the Augment' not in output and 'device' not in output and 'Configuration action' not in output
        before=file.read_bytes();t=launch();provider(t);radio(t);t.expect('Select a model');t.send(b'\x03');t.finish(1);assert file.read_bytes()==before
        t=launch({'FIXTURE_EXPIRED':'1'});provider(t);radio(t);output=t.finish(1);assert 'Reauthenticate with Codex' in output;assert file.read_bytes()==before
        # Reauthenticate is the actual standard external-process/device-auth route.
        t=launch();provider(t);radio(t,1);t.expect('Fixture device confirmation:');t.send('yes\n');radio(t,2);t.expect('Configure the Augment');t.send('n\r');reauth=t.finish();(work/'reauth-pty.txt').write_text(reauth)
        assert 'SYNTHETIC standard device-auth' in reauth
        calls=[json.loads(x) for x in record.read_text().splitlines()]
        assert ['-c','forced_login_method="chatgpt"','login','--device-auth'] in calls
        # Cancel at each radio screen, with no save and exact terminal restoration.
        for stage in range(3):
            prior=file.read_bytes();t=launch();t.expect('Our first step')
            if stage:radio(t);t.expect('ChatGPT configuration')
            if stage==2:radio(t);t.expect('Select a model')
            t.send(b'\x1b');(work/f'cancel-{stage}-pty.txt').write_text(t.finish(1));assert file.read_bytes()==prior
        key=data/'config/custom-api.key';key.write_text(fixture.key+'\n');key.chmod(0o600);key_before=key.stat()
        source=stock.replace('[provider]',f'[provider]\ntype = "openai-compatible"\nbase_url = "{fixture.base}" # owner endpoint\napi_key_file = {json.dumps(str(key))}\nmodel = "fixture/old" # owner model')
        file.write_text(source)
        t=launch();provider(t,True);radio(t);radio(t,2);output=t.finish();(work/'custom-pty.txt').write_text(output)
        assert file.read_text()==source.replace('"fixture/old"',json.dumps(fixture.models[1]))
        assert key.read_text()==fixture.key+'\n' and key.stat().st_ino==key_before.st_ino and key.stat().st_mtime_ns==key_before.st_mtime_ns and key.stat().st_mode&0o777==0o600
        assert fixture.auth==['Bearer '+fixture.key] and not fixture.requests and fixture.key not in output
        assert 'Enter the URL' not in output and 'Enter the API Key' not in output and 'Configure the Augment' not in output
        result={'status':'passed','checks':['Codex existing status + catalog only; exact model-only edit','Ctrl+C leaves prior bytes; terminal restored','missing/expired status actionable without login or save','custom endpoint/private key reused; exact model-only edit; key inode/mtime/mode intact','provider-first refined blue radios; actual discovered names; no numbered action/model menu','standard device-auth reauthentication process then radio catalog','Escape cancellation at provider/auth/model; Ctrl+C; exact terminal restoration','existing route skips service setup and inference'],'terminalRestored':True,'scope':'Exact final extracted package, controlling PTY, synthetic Codex status/catalog and authenticated local HTTP; no owner credentials or guests.'}
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:fixture.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--product',type=Path,required=True);p.add_argument('--node',type=Path,required=True);p.add_argument('--work',type=Path,required=True);p.add_argument('--codex-only',action='store_true');p.add_argument('--reuse-only',action='store_true');a=p.parse_args();(reuse_only if a.reuse_only else codex_only if a.codex_only else main)(a.product.resolve(),a.node.resolve(),a.work.resolve())
