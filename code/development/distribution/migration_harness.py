"""Small owned loopback/download/PTY setup shared by migration exercises."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal

class MigrationHarness:
    def __init__(self,payload,node,work):
        self.payload,self.node,self.work=Path(payload),Path(node),Path(work)
        self.info=json.loads((self.payload/'payload.json').read_text())
        self.route=self.work/'route';self.route.mkdir()
        self.curl=shutil.which('curl');assert self.curl,'curl capability required'
        self.servers=[]
    def serve(self,directory):
        spec=importlib.util.spec_from_file_location('migration_payload_server',Path(directory)/'serve.py');assert spec and spec.loader
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        server=ThreadingHTTPServer(('127.0.0.1',0),module.Handler);server.root=Path(directory)
        thread=threading.Thread(target=lambda:server.serve_forever(poll_interval=.05),daemon=True);thread.start();self.servers.append((server,thread))
        origin=urlsplit(self.info['origin']);assert origin.scheme in ('http','https') and origin.hostname
        port=origin.port or (443 if origin.scheme=='https' else 80)
        # --connect-to rewrites transport only; existing exercises use pinned HTTP origins.
        assert origin.scheme=='http','migration harness requires an explicit local-routable HTTP payload origin'
        pin=f'{origin.hostname}:{port}:127.0.0.1:{server.server_port}'
        wrapper=self.route/'curl';wrapper.write_text('#!/bin/sh\nexec '+shlex.quote(self.curl)+' --noproxy "*" --connect-to '+shlex.quote(pin)+' "$@"\n');wrapper.chmod(0o700)
    def env(self,home):
        value=dict(os.environ,HOME=str(home),XDG_CONFIG_HOME=str(Path(home)/'.config'),PATH=str(self.route)+':'+str(self.node.parent)+':'+os.environ['PATH'],TERM='xterm-256color')
        for key in ('AUGMENT_DATA_DIR','AUGMENT_PREPARE_ONLY','AUGMENT_INSTALL_WORKER','AUGMENT_CODEX_BIN','NODE_OPTIONS','OPENAI_API_KEY','CODEX_API_KEY'):value.pop(key,None)
        return value
    def download(self,home):
        script=Path(home)/'bootstrap.sh'
        subprocess.run([str(self.route/'curl'),'--fail','--silent','--show-error','--max-time','30','-o',str(script),self.info['origin']+'/bootstrap.sh'],env=self.env(home),check=True,timeout=35)
        return script
    def bootstrap(self,home,update=False,script=None):
        terminal=Terminal(['bash',script or self.download(home)],self.env(home))
        try:
            terminal.expect('Would you like to '+('update' if update else 'install')+' the Augment? (Y/n)');terminal.send('\n')
            if update:terminal.expect('The Augment is now updated.',600)
            else:
                deadline=time.monotonic()+600
                prompts=(b'Please make a selection and hit <Enter>.',b'Our first step is to configure the Augment to use an LLM.')
                while not any(prompt in terminal.output for prompt in prompts):
                    terminal.pump()
                    if terminal.p.poll() is not None or time.monotonic()>=deadline:raise AssertionError('Configuration did not become ready: '+terminal.output.decode(errors='replace'))
                terminal.send(b'\x03')
            output=terminal.finish(0 if update else 1)
            (self.work/(Path(home).name+('-update' if update else '-install')+'.log')).write_text(output)
            return output
        finally:terminal.close()
    def close(self):
        for server,thread in self.servers:server.shutdown();server.server_close();thread.join(timeout=2);assert not thread.is_alive()
        self.servers.clear()
