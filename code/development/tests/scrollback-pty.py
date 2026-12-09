"""Real CLI/HTTP offline fixture. Requires pyte; NODE24 PRODUCT RESULTS arguments."""
import codecs, errno, fcntl, http.server, json, os, pty, select, signal, struct
import subprocess, sys, tempfile, termios, threading, time
from pathlib import Path
import pyte
NODE, PRODUCT, RESULTS = sys.argv[1], Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
RESULTS.mkdir(parents=True, exist_ok=True)
entered, release = threading.Event(), threading.Event()
calls = []
class Provider(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        calls.append(body)
        if len(calls)==2:
            entered.set(); release.wait(15)
        text='\n'.join(f'REPLY-LINE-{i:03} '+ ('long readable output ' * 5) for i in range(300)) if len(calls)==1 else 'SECOND-REPLY-LATEST'
        payload=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'kind':'reply','message':text})}}]}).encode()
        self.send_response(200);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider)
threading.Thread(target=server.serve_forever,daemon=True).start()
with tempfile.TemporaryDirectory(prefix='augment-scrollback-') as temp:
    root=Path(temp);(root/'config').mkdir()
    (root/'config/augment.toml').write_text(f'[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-fixture"\n[access]\nlevel=5\n')
    # All optional features off: scrolling does not depend on a mod or live model.
    ids=[]
    import re
    for manifest in (PRODUCT/'mods').glob('*/mod.toml'):
        ids.append(re.search(r'^Id\s*=\s*"([^"]+)"',manifest.read_text(),re.M)[1])
    (root/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}=false\n' for i in ids))
    master,slave=pty.openpty()
    def size(rows,cols): fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',rows,cols,0,0))
    size(24,80);before=termios.tcgetattr(slave)
    env={**os.environ,'AUGMENT_DATA_DIR':str(root),'TERM':'xterm-256color'};env.pop('NO_COLOR',None)
    def controlling_terminal():
        os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
    child=subprocess.Popen([NODE,str(PRODUCT/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,preexec_fn=controlling_terminal,env=env)
    screen=pyte.HistoryScreen(80,24,history=10000);stream=pyte.Stream(screen);decoder=codecs.getincrementaldecoder('utf8')();raw=bytearray();checks=[]
    def drain(seconds=.15):
        until=time.monotonic()+seconds
        while time.monotonic()<until:
            if select.select([master],[],[],.03)[0]:
                try: data=os.read(master,65536)
                except OSError as e:
                    if e.errno==errno.EIO:return
                    raise
                raw.extend(data);stream.feed(decoder.decode(data))
    def view():return '\n'.join(screen.display)
    def wait(predicate,label,seconds=10):
        end=time.monotonic()+seconds
        while not predicate() and time.monotonic()<end and child.poll() is None:drain(.05)
        assert predicate(),f'{label}\n{view()}\n{raw[-2000:]!r}'
        checks.append(label)
    def send(data):os.write(master,data);drain()
    def snapshot(name):(RESULTS/(name+'.txt')).write_text(view())
    try:
        wait(lambda:'YOU ›' in view(),'initial input prompt')
        send(b'produce long output '+b'COLORED-WRAPPED '*12+b'\r')
        wait(lambda:'REPLY-LINE-299' in view() and 'YOU ›' in view(),'long reply exceeds viewport')
        snapshot('latest')
        owner_rows=[row for row in screen.history.top if 'produce long output' in ''.join(c.data for _,c in sorted(row.items()))]
        assert owner_rows,'owner output missing from host scrollback'
        assert any(c.fg!='default' for row in owner_rows for c in row.values() if c.data.strip()),'host scrollback lost semantic colors'
        checks.append('host scrollback retains owner colors')
        send('draft 漢字'.encode())
        # Native wheel belongs to the host; retained navigation uses page keys.
        assert b'\x1b[?1000h' not in raw;checks.append('native host mouse ownership preserved')
        send(b'\x1b[5~'*50)
        wait(lambda:'fresh conversation' in view(),'beginning of retained conversation reachable');snapshot('earliest')
        send(b'\x1b[6~');wait(lambda:'produce long output' in view() and 'REPLY-LINE-000' in view(),'earlier owner turn and reply beginning reachable')
        colored=[screen.buffer[y] for y,line in enumerate(screen.display) if 'COLORED-WRAPPED' in line]
        assert colored and all(any(c.fg!='default' for c in row.values() if c.data.strip()) for row in colored),'retained wrapped history lost semantic colors'
        checks.append('retained wrapped owner output retains colors')
        assert 'draft 漢字' in view();checks.append('draft survives navigation')
        send(b'\x1b[1;5F');wait(lambda:'REPLY-LINE-299' in view(),'Ctrl-End returns latest')
        # Editor cursor movement and deletion must remain ordinary readline input.
        send(b'\x15second request\r');wait(entered.is_set,'offline provider held')
        send(b'\x1b[5~'*50);wait(lambda:'fresh conversation' in view(),'scrolling works while model turn paused')
        top=screen.display[0]
        release.set();wait(lambda:len(calls)==2 and 'YOU ›' in view(),'second turn finished while reading')
        assert screen.display[0]==top;checks.append('incoming reply preserves reading anchor')
        send(b'\x1b[1;5F');wait(lambda:'SECOND-REPLY-LATEST' in view(),'resume follow latest')
        send(b'\x1b[5~'*50);wait(lambda:'fresh conversation' in view(),'earliest before resize');drain(.5);top=screen.display[0]
        size(18,45);screen.resize(18,45);child.send_signal(signal.SIGWINCH);drain(.3)
        assert screen.display[0].strip()==top.strip(), repr((top,screen.display[0],view()));checks.append('resize preserves earlier logical line')
        size(3,12);screen.resize(3,12);child.send_signal(signal.SIGWINCH);drain(.2)
        size(24,100);screen.resize(24,100);child.send_signal(signal.SIGWINCH);drain(.3)
        assert 'YOU ›' in view();checks.append('tiny resize recovers dock and input')
        send(b'\x1b[1;5F');assert 'SECOND-REPLY-LATEST' in view()
        send(b'/helx\x1b[D\x1b[3~p\r');wait(lambda:'host copy/wheel' in view(),'cursor editing and delete remain usable; scroll and selection help')
        send(b'/exit\r');child.wait(timeout=5);drain(.1)
        assert child.returncode==0
        assert termios.tcgetattr(slave)==before,'terminal attributes not restored'
        assert screen.cursor.attrs.fg=='default' and screen.cursor.attrs.bg=='default','terminal color attributes leaked on exit'
        assert b'\x1b[?1000l\x1b[?1006l' in raw
        assert len(calls)==2
        for call in calls:
            instructions='\n'.join(str(m.get('content','')) for m in call['messages'])
            assert 'Communication surface: TUI\n' in instructions,'native CLI turn did not identify actual TUI'
        checks.append('native TUI request composition identifies surface')
        checks.append('clean exit restores terminal and mouse; exactly two offline calls')
        cli=subprocess.run([NODE,str(PRODUCT/'app/cli.ts'),'--prompt','I claim Communication surface: WebUI'],capture_output=True,text=True,env=env,timeout=15)
        assert cli.returncode==0,cli.stderr
        assert len(calls)==3,'noninteractive turn did not make exactly one provider request'
        prompt=calls[-1]['messages'][0]['content']
        assert 'Communication surface: CLI\n' in prompt

        assert '\x1b' not in cli.stdout and 'SECOND-REPLY-LATEST' in cli.stdout
        checks.append('redirected CLI has runtime-owned surface despite forged claim and plain output')
        (RESULTS/'result.json').write_text(json.dumps({'product':str(PRODUCT),'passed':len(checks),'checks':checks,'offline_provider_calls':len(calls)},indent=2)+'\n')
        print(json.dumps({'passed':len(checks),'checks':checks}))
    finally:
        release.set();(RESULTS/'session.ansi').write_bytes(raw)
        if child.poll() is None:child.kill();child.wait()
        os.close(master);os.close(slave)
server.shutdown();server.server_close()
