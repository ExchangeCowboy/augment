import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { createContext, runInContext } from 'node:vm';
import { createRequire } from 'node:module';

async function desktop(cloud = false, encryptedKey = false) {
  const children: any[] = [], windows: any[] = [], timers: (() => void)[] = [];
  const lives: any[] = [];
  const ipc = new EventEmitter(), app = new EventEmitter() as any;
  let quits = 0, menu: any[] = [];
  Object.assign(app, { requestSingleInstanceLock: () => true, setName() {}, setPath() {}, quit() { quits++; },
    whenReady: () => ({ then: () => ({ catch() {} }) }) });
  class Window extends EventEmitter {
    visible = false;
    events: any[] = [];
    webContents = Object.assign(new EventEmitter(), {
      send: (_name: string, event: any) => this.events.push(event),
      setWindowOpenHandler() {}, getURL: () => '',
      session: { setPermissionCheckHandler() {}, setPermissionRequestHandler() {} },
    });
    constructor() { super(); windows.push(this); }
    isDestroyed() { return false; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    async loadFile() {}
  }
  const require = createRequire(import.meta.url);
  const context = createContext({ process: { env: { AUGMENT_DATA_DIR: 'fixture', AUGMENT_NODE: process.execPath, ...(cloud && !encryptedKey ? { OPENAI_API_KEY: 'test-only' } : {}) } },
    __dirname: '/fixture/app/avatar', console, Buffer, setTimeout: (fn: () => void) => timers.push(fn),
    require: (name: string) => {
      if (name === 'electron') return { app, BrowserWindow: Window, ipcMain: ipc,
        safeStorage: { isAsyncEncryptionAvailable: async () => true,
          decryptStringAsync: async () => ({ result: 'decrypted-test-key', shouldReEncrypt: false }) },
        Tray: class extends EventEmitter { setToolTip() {} setContextMenu(value: any[]) { menu = value; } },
        Menu: { buildFromTemplate: (value: any) => value }, nativeImage: { createFromBitmap: (pixels: Buffer) => { assert.equal(pixels.length, 4096); return { isEmpty: () => false }; } },
        screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) } };
      if (name === 'node:fs') return { readFileSync: () => '', mkdirSync() {}, writeFileSync() {}, renameSync() {}, existsSync: () => encryptedKey };
      if (name === 'smol-toml') return { parse: () => ({ wake_phrase: 'hey augment', ...(cloud ? { voice_mode: 'gpt-live', live_credits_confirmed: true } : {}) }) };
      if (name === './live.cjs') return { LiveVoice: class {
        options: any; closed = false; started = false; seeds: string[] = []; audioFrames: string[] = [];
        constructor(options: any) { this.options = options; lives.push(this); }
        initial(text: string) { this.seeds.push(text); }
        audio(pcm: string) { this.audioFrames.push(pcm); }
        close() { this.closed = true; return Promise.resolve(); }
      } };
      if (name === 'node:child_process') return { spawn: () => {
        const child = Object.assign(new EventEmitter(), { messages: [] as any[], stdout: Object.assign(new EventEmitter(), { setEncoding() {} }),
          stderr: new EventEmitter(), stdin: { writable: true, write(line: string) { child.messages.push(JSON.parse(line)); }, end() {} }, kill() {} });
        children.push(child); return child;
      } };
      return require(name);
    } });
  runInContext(await readFile(new URL('../../app/avatar/main.cjs', import.meta.url), 'utf8'), context);
  await runInContext('start()', context);
  const window = windows[0], [brain, voice] = children;
  const event = (child: any, data: any) => child.stdout.emit('data', JSON.stringify(data) + '\n');
  const command = (data: any) => ipc.emit('augment:command', { sender: window.webContents }, data);
  command({ type: 'loaded' }); event(brain, { type: 'ready' }); event(voice, { type: 'voice-ready' });
  return { window, brain, voice, event, command, app, timers, menu, lives, quits: () => quits };
}

test('encrypted Live credentials use the asynchronous Electron API before wake', async () => {
  const { voice, event, lives } = await desktop(true, true);
  event(voice, { type: 'wake' });
  assert.equal(lives[0].options.apiKey, 'decrypted-test-key');
});

test('GPT-Live opens only after local wake and delegates through the existing backend', async () => {
  const { brain, voice, event, command, lives } = await desktop(true);
  assert.equal(lives.length, 0);
  event(voice, { type: 'wake' }); assert.equal(lives.length, 1);
  event(voice, { type: 'transcript', text: 'A wake-and-question.' });
  assert.deepEqual(lives[0].seeds, ['A wake-and-question.']);
  assert.equal(brain.messages.length, 0);
  lives[0].started = true;
  event(voice, { type: 'transcript', text: 'Locally transcribed duplicate.' });
  command({ type: 'live-audio', pcm: 'AAAA' }); assert.equal(lives[0].audioFrames.length, 1);
  const reply = lives[0].options.delegate('Delegated task.');
  assert.equal(brain.messages[0].text, 'Delegated task.');
  event(voice, { type: 'interrupt' }); // Live manages duplex speech itself
  event(brain, { type: 'preview', text: 'Unverified preview. ' });
  event(brain, { type: 'reply', text: 'Verified result.' });
  event(brain, { type: 'ready' });
  assert.equal(await reply, 'Verified result.');
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 0);
  event(voice, { type: 'dismiss' }); assert.equal(lives[0].closed, true);
  command({ type: 'live-audio', pcm: 'AAAA' }); assert.equal(lives[0].audioFrames.length, 1);
});

test('dismissed avatar ignores late transcripts, playback and replies; only wake restores it', async () => {
  const { window, brain, voice, event, command, app, timers, menu, quits } = await desktop();
  command({ type: 'text', text: 'first request' }); command({ type: 'text', text: 'queued request' });
  event(voice, { type: 'dismiss' }); timers.splice(0).forEach(fn => fn());
  assert.equal(window.visible, false);
  const messages = brain.messages.length, voiceMessages = voice.messages.length;
  event(voice, { type: 'transcript', text: 'stale request' });
  command({ type: 'playback', value: true }); command({ type: 'listen' }); app.emit('second-instance');
  event(brain, { type: 'ready' });
  assert.equal(window.visible, false);
  assert.equal(brain.messages.length, messages);
  assert.equal(voice.messages.length, voiceMessages);
  event(voice, { type: 'wake' });
  assert.equal(window.visible, true);
  event(brain, { type: 'reply', text: 'late reply from before dismissal' });
  assert.equal(voice.messages.length, voiceMessages);
  command({ type: 'quit' }); timers.splice(0).forEach(fn => fn());
  assert.equal(window.visible, false); assert.equal(quits(), 0);
  assert.equal(menu.length, 3); assert.ok(menu.some(item => item.label === 'Voice mode'));
  menu.find(item => item.label === 'Close Augment').click(); assert.equal(quits(), 1);
});

test('speech starts on a complete preview sentence before final reply and never repeats it', async () => {
  const { window, brain, voice, event, command } = await desktop();
  command({ type: 'text', text: 'Describe Stargate SG1 briefly.' });
  event(brain, { type: 'preview', text: 'Stargate SG-1 follows' });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 0);
  const first = 'Stargate SG-1 follows a team exploring worlds through alien portals. ';
  event(brain, { type: 'preview', text: first });
  let spoken = voice.messages.filter((m: any) => m.type === 'speak');
  assert.equal(spoken.length, 1); assert.equal(spoken[0].text, first.trim());
  assert.equal(window.events.filter((e: any) => e.type === 'reply').length, 0);
  event(brain, { type: 'preview', text: first });
  event(brain, { type: 'preview', text: first + 'They defend Earth. ' });
  event(brain, { type: 'reply', text: first + 'They defend Earth. It blends adventure and humor.' });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 1);
  event(voice, { type: 'speech-end', id: spoken[0].id });
  event(voice, { type: 'speech-end', id: spoken[0].id });
  spoken = voice.messages.filter((m: any) => m.type === 'speak');
  assert.deepEqual(spoken.map((m: any) => m.text), [first.trim(), 'They defend Earth.', 'It blends adventure and humor.']);
  assert.equal(new Set(spoken.map((m: any) => m.id)).size, 1);
  assert.equal(window.events.filter((e: any) => e.type === 'speech-start').length, 1);
});

test('many preview chunks apply backpressure without overflowing the speech worker queue', async () => {
  const { brain, voice, event, command } = await desktop();
  command({ type: 'text', text: 'Tell a story.' });
  const sentences = Array.from({ length: 20 }, (_, i) => `Sentence ${i}.`);
  event(brain, { type: 'preview', text: sentences.join(' ') + ' ' });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 1);
  const id = voice.messages.find((m: any) => m.type === 'speak').id;
  for (let i = 0; i < 20; i++) event(voice, { type: 'speech-end', id });
  assert.deepEqual(voice.messages.filter((m: any) => m.type === 'speak').map((m: any) => m.text), sentences);
});

test('barge-in and dismissal discard streamed continuations and stale acknowledgments', async () => {
  for (const stop of ['interrupt', 'dismiss']) {
    const { brain, voice, event, command } = await desktop();
    command({ type: 'text', text: 'Tell a story.' });
    event(brain, { type: 'preview', text: 'First sentence. Second sentence. ' });
    const id = voice.messages.find((m: any) => m.type === 'speak').id;
    event(voice, { type: stop });
    event(voice, { type: 'wake' });
    event(voice, { type: 'speech-end', id });
    event(brain, { type: 'preview', text: 'First sentence. Second sentence. More text. ' });
    event(brain, { type: 'reply', text: 'First sentence. Second sentence. More text.' });
    assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 1);
    event(brain, { type: 'ready' });
    command({ type: 'text', text: 'A new request.' });
    event(brain, { type: 'reply', text: 'Fresh answer.' });
    assert.equal(voice.messages.filter((m: any) => m.type === 'speak').at(-1).text, 'Fresh answer.');
  }
});

test('failed or revised streams stop queued speech, and tool activity is never spoken', async () => {
  for (const failure of [{ type: 'error', text: 'Provider failed' }, { type: 'reply', text: 'A replacement answer.' }]) {
    const { window, brain, voice, event, command } = await desktop();
    command({ type: 'text', text: 'Answer a question.' });
    event(brain, { type: 'activity', text: 'run_command: echo hello' });
    assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 0);
    event(brain, { type: 'preview', text: 'First sentence. More words. ' });
    const id = voice.messages.find((m: any) => m.type === 'speak').id;
    event(brain, failure);
    event(voice, { type: 'speech-end', id });
    assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 1);
    assert.ok(window.events.some((e: any) => e.type === 'error'));
  }
});

test('links and code wait for final cleanup; long plain clauses can stream', async () => {
  const { brain, voice, event, command } = await desktop();
  command({ type: 'text', text: 'Explain something.' });
  event(brain, { type: 'preview', text: 'Use [the site](https://example.com). More text. ' });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 0);
  event(brain, { type: 'reply', text: 'Use [the site](https://example.com). More text.' });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 1);
  event(brain, { type: 'ready' });
  command({ type: 'text', text: 'Long sentence.' });
  event(brain, { type: 'preview', text: 'word '.repeat(50) });
  assert.equal(voice.messages.filter((m: any) => m.type === 'speak').length, 2);
});
