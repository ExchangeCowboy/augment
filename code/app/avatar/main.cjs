const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, safeStorage } = require('electron');
const { spawn } = require('node:child_process');
const { join, resolve } = require('node:path');
const { readFileSync, mkdirSync, existsSync, writeFileSync, renameSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { parse } = require('smol-toml');
const root = resolve(__dirname, '../..');
const data = process.env.AUGMENT_DATA_DIR;
const demo = process.env.AUGMENT_AVATAR_DEMO === '1';
const settings = parse(readFileSync(join(data, 'config/avatar.toml'), 'utf8'));
const profile = join(data, 'app/runtime/avatar-electron');
mkdirSync(profile, { recursive: true });
app.setName('Augment Avatar'); app.setPath('userData', profile);
let win, tray, brain, voice, ready = false, speechReady = false, pending = [], speechId = 0;
let quitting = false, lastError = '', hidden = false, replySuppressed = false;
let speechPrefix = '', speechChunks = [], speechInFlight = false, speechStarted = false;
let live = null, activeLiveRequest = null, liveRequests = [], setupWindow = null;
let mode = settings.voice_mode ?? 'local';
if (!['local', 'gpt-live'].includes(mode)) throw new Error('voice_mode must be local or gpt-live.');
function keyPath() { return join(data, 'app/runtime/gpt-live-key.bin'); }
let storedLiveKey = '';
async function loadLiveKey() {
  try {
    if (existsSync(keyPath()) && await safeStorage.isAsyncEncryptionAvailable()) {
      const decoded = await safeStorage.decryptStringAsync(readFileSync(keyPath()));
      storedLiveKey = decoded.result;
      if (decoded.shouldReEncrypt) {
        const encrypted = await safeStorage.encryptStringAsync(storedLiveKey);
        const temporary = keyPath() + '.tmp'; writeFileSync(temporary, encrypted); renameSync(temporary, keyPath());
      }
    }
  } catch { storedLiveKey = ''; }
}
function liveKey() {
  const value = process.env[settings.live_api_key_env ?? 'OPENAI_API_KEY'];
  if (value) return value;
  return storedLiveKey;
}
function saveSetting(key, value) {
  const path = join(data, 'config/avatar.toml'); let text = readFileSync(path, 'utf8');
  const line = `${key} = ${JSON.stringify(value)}`;
  const pattern = new RegExp(`^${key}\\s*=.*$`, 'm');
  text = pattern.test(text) ? text.replace(pattern, line) : `${line}\n${text}`;
  const temporary = path + '.tmp'; writeFileSync(temporary, text); renameSync(temporary, path);
  settings[key] = value;
}
function chooseMode(next) {
  if (next === 'gpt-live' && (!settings.live_credits_confirmed || !liveKey())) { openLiveSetup(); return; }
  dismiss(); mode = next; saveSetting('voice_mode', mode); updateTray();
  tray.setToolTip(`Augment — ${mode === 'local' ? 'local voice' : 'GPT-Live'}; say the wake phrase`);
}
function updateTray() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Voice mode', submenu: [
      { label: 'Local voice + Augment', type: 'radio', checked: mode === 'local', click: () => chooseMode('local') },
      { label: 'OpenAI GPT-Live + Augment', type: 'radio', checked: mode === 'gpt-live', click: () => chooseMode('gpt-live') },
    ] },
    { label: 'GPT-Live settings…', click: openLiveSetup },
    { label: 'Close Augment', click: () => app.quit() },
  ]));
}
function openLiveSetup() {
  if (setupWindow && !setupWindow.isDestroyed()) { setupWindow.show(); return; }
  setupWindow = new BrowserWindow({ width: 540, height: 650, resizable: false, title: 'Augment voice settings',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  setupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  setupWindow.webContents.on('will-navigate', event => event.preventDefault());
  setupWindow.on('closed', () => { setupWindow = null; });
  setupWindow.loadFile(join(__dirname, 'live-setup.html'));
}
function delegateLive(text) {
  return new Promise((resolve, reject) => { liveRequests.push({ text, resolve, reject }); pumpLiveBackend(); });
}
function pumpLiveBackend() {
  if (!ready || activeLiveRequest || !liveRequests.length) return;
  activeLiveRequest = liveRequests.shift(); ready = false;
  write(brain, { text: activeLiveRequest.text });
}
function startLive() {
  if (live || demo) return;
  if (!settings.live_credits_confirmed || !liveKey()) { openLiveSetup(); return; }
  const { LiveVoice } = require('./live.cjs');
  const read = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
  const prompt = read(join(root, 'app/avatar/live-voice.md')) || read(join(root, 'app/avatar/live-voice.md'));
  const personality = ['soul.md', 'souloverride.md'].map(name => read(join(data, 'identity', name))).join('\n');
  const directory = join(data, 'memory/history'); mkdirSync(directory, { recursive: true });
  const log = join(directory, `avatar-live-${randomUUID()}.json`);
  let history = [], logTimer;
  const flush = () => { clearTimeout(logTimer); const temp = log + '.tmp'; writeFileSync(temp, JSON.stringify(history, null, 2)); renameSync(temp, log); };
  send('live-start'); tray.setToolTip('Augment — connecting GPT-Live');
  const id = ++speechId; send('speech-start', { id });
  const instance = new LiveVoice({ apiKey: liveKey(), instructions: prompt + '\nPersonality:\n' + personality,
    voice: settings.live_voice ?? 'marin', maxSeconds: Math.max(60, Math.min(3600, settings.live_max_session_seconds ?? 600)),
    delegate: delegateLive, emit: (type, value = {}) => {
      if (type === 'history') { history = value.history; if (!logTimer) logTimer = setTimeout(() => { logTimer = null; flush(); }, 500); return; }
      if (type === 'usage') { writeFileSync(join(data, 'app/runtime/avatar-live-last-usage.json'), JSON.stringify(value.usage ?? {})); return; }
      if (type === 'closed') {
        flush(); if (live === instance) { live = null; send('live-stop'); dismiss(); } return;
      }
      if (live !== instance) return;
      if (type === 'ready') { send('listening'); tray.setToolTip('Augment — GPT-Live active'); }
      else if (type === 'audio') send('audio-output', { id, pcm: value.pcm });
      else if (type === 'error' || type === 'notice') {
        tray.setToolTip(('Augment: ' + value.text).slice(0, 120)); send(type, value);
        if (type === 'error') { console.error(value.text); tray.displayBalloon?.({ title: 'Augment voice', content: value.text, iconType: 'error' }); }
      }
    } });
  live = instance;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
app.on('second-instance', () => { if (!hidden) reveal(); });
app.whenReady().then(start).catch(error => { console.error(error.message); app.exit(1); });
}
function send(type, rest = {}) { if (win && !win.isDestroyed()) win.webContents.send('augment:event', { type, ...rest }); }
function write(child, value) { if (child?.stdin.writable) child.stdin.write(JSON.stringify(value) + '\n'); }
function runtimeFailure(text) {
  if (activeLiveRequest) activeLiveRequest.reject(new Error(text));
  if (live) live.fail(text); else { interrupt(); send('error', { text }); }
}
function reveal() { hidden = false; win?.showInactive(); send('unfold'); }
function interrupt() {
  speechId++; replySuppressed = true;
  speechPrefix = ''; speechChunks = []; speechInFlight = false; speechStarted = false;
  write(voice, { type: 'cancel', id: speechId }); send('interrupt');
}
function pumpSpeech() {
  if (speechInFlight || !speechChunks.length || hidden || replySuppressed || !speechReady) return;
  if (!speechStarted) { speechStarted = true; send('speech-start', { id: speechId }); }
  speechInFlight = true;
  write(voice, { type: 'speak', text: speechChunks.shift(), id: speechId });
}
function speakReply(text, final = false) {
  if (!speechReady || pending.length || hidden || replySuppressed || typeof text !== 'string' || text.length > 64000) return;
  // Previews are cumulative. Never repeat a prefix already queued for speech.
  // If a provider revises it, stop rather than speak a contradictory continuation.
  if (!text.startsWith(speechPrefix)) {
    interrupt(); send('error', { text: 'The streamed answer changed. Speech stopped; please ask again.' }); return;
  }
  let tail = text.slice(speechPrefix.length);
  while (tail) {
    let end = 0;
    if (final) end = tail.length;
    else {
      // Keep Markdown code/links intact for the worker's final-text cleanup.
      const markdown = tail.search(/[`\[]/);
      const plain = markdown < 0 ? tail : tail.slice(0, markdown);
      const sentence = /[.!?]["'”’)]*(?:\s+)/.exec(plain);
      if (sentence) end = sentence.index + sentence[0].length;
      else if (plain.length >= 180) end = plain.lastIndexOf(' ', 180) + 1;
    }
    if (!end) break;
    const chunk = tail.slice(0, end);
    speechPrefix += chunk; tail = tail.slice(end);
    if (chunk.trim()) speechChunks.push(chunk.trim());
  }
  pumpSpeech();
}
function dismiss() {
  if (live) { const ending = live; live = null; ending.close(); send('live-stop'); }
  for (const request of liveRequests.splice(0)) request.reject(new Error('Dismissed before dispatch'));
  interrupt(); hidden = true; pending = []; replySuppressed = true; write(voice, { type: 'sleep' }); send('fold'); setTimeout(() => { if (hidden) win.hide(); }, 400);
}
function submit(text) {
  if (hidden || typeof text !== 'string' || !text.trim() || text.length > 16000) return;
  interrupt(); reveal(); send('user', { text });
  // A spoken interruption stops audio immediately. Already-dispatched host work
  // finishes normally; the next utterance is processed sequentially, never replayed.
  if (pending.length >= 4) { send('error', { text: 'Too many waiting messages. Please wait for Augment.' }); return; }
  pending.push(text.trim()); dispatch();
}
function dispatch() {
  if (!ready || !pending.length) return;
  ready = false; replySuppressed = false; const text = pending.shift();
  if (demo) {
    send('busy'); setTimeout(() => { send('reply', { text: 'This is the offline avatar preview. My window, expressions and controls are ready to try.' }); ready = true; send('ready'); dispatch(); }, 500);
  } else write(brain, { text });
}
function lines(child, receive, label) {
  let buffered = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffered += chunk;
    if (buffered.length > 8_000_000) { runtimeFailure(`${label}: oversized response`); child.kill(); return; }
    let end;
    while ((end = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, end); buffered = buffered.slice(end + 1);
      if (!line.trim()) continue;
      try { receive(JSON.parse(line)); }
      catch { runtimeFailure(`${label}: invalid response`); }
    }
  });
  // Keep raw provider/runtime diagnostics out of UI and persistent logs.
  child.stderr.on('data', () => {});
  child.on('error', error => runtimeFailure(`${label}: ${error.message}`));
  child.on('exit', code => { if (!quitting) runtimeFailure(`${label} stopped (${code}). Restart the avatar.`); });
}
async function start() {
  await loadLiveKey();
  const area = screen.getPrimaryDisplay().workArea;
  const number = (key, fallback, min, max) => Number.isFinite(settings[key]) ? Math.max(min, Math.min(max, settings[key])) : fallback;
  const width = Math.round(number('width', 320, 280, 640));
  const height = Math.round(number('height', 320, 280, 640));
  const x = Math.round(Math.max(area.x, Math.min(area.x + area.width - width, area.x + area.width * number('center_x', .8, 0, 1) - width / 2)));
  const y = Math.round(Math.max(area.y, Math.min(area.y + area.height - height, area.y + area.height * number('center_y', .2, 0, 1) - height / 2)));
  win = new BrowserWindow({ width, height, x, y, frame: false, transparent: true, resizable: false, alwaysOnTop: true, show: false, skipTaskbar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const page = pathToFileURL(join(__dirname, 'index.html')).href;
  win.on('close', event => { if (!quitting) { event.preventDefault(); dismiss(); } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  const trusted = contents => contents === win.webContents && contents.getURL() === page;
  win.webContents.session.setPermissionCheckHandler((contents, permission) => trusted(contents) && permission === 'media');
  win.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => callback(trusted(contents) && permission === 'media' && details.mediaTypes?.every(type => type === 'audio')));
  // A native bitmap avoids silently accepting an invalid encoded tray image.
  const pixels = Buffer.alloc(32 * 32 * 4);
  const glyph = ['11110', '10001', '10001', '11110', '10001', '10001', '11110'];
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    if ((x - 15.5) ** 2 + (y - 15.5) ** 2 > 15 ** 2) continue;
    const row = Math.floor((y - 5) / 3), column = Math.floor((x - 8) / 3);
    const letter = row >= 0 && row < 7 && column >= 0 && column < 5 && glyph[row][column] === '1';
    const offset = (y * 32 + x) * 4;
    pixels.set(letter ? [238, 246, 240, 255] : [80, 118, 67, 255], offset);
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: 32, height: 32 });
  if (icon.isEmpty()) throw new Error('Could not create Augment tray icon.');
  tray = new Tray(icon); tray.setToolTip('Augment — local voice');
  updateTray();
  ipcMain.on('augment:command', async (event, message) => {
    if (setupWindow && event.sender === setupWindow.webContents && message?.type === 'save-live-settings') {
      try {
        if (message.creditsConfirmed !== true) throw new Error('Confirm included credits and Auto Recharge settings first.');
        if (typeof message.key !== 'string' || message.key.length > 512) throw new Error('Invalid API key.');
        if (message.key.trim()) {
          if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows credential encryption is unavailable.');
          const encrypted = await safeStorage.encryptStringAsync(message.key.trim());
          writeFileSync(keyPath(), encrypted); storedLiveKey = message.key.trim();
        } else if (!liveKey()) throw new Error('Enter the project API key.');
        saveSetting('live_credits_confirmed', true); setupWindow.close(); chooseMode('gpt-live');
      } catch (error) { if (setupWindow && !setupWindow.isDestroyed()) setupWindow.webContents.send('augment:event', { type: 'error', text: error.message }); }
      return;
    }
    if (event.sender !== win.webContents || !message || typeof message.type !== 'string') return;
    switch (message.type) {
      case 'loaded':
        send('config', { wakePhrase: settings.wake_phrase, demo }); if (!hidden) reveal();
        if (lastError) send('error', { text: lastError });
        break;
      case 'text': submit(message.text); break;
      case 'diagnostic': if (typeof message.text === 'string') tray.setToolTip(('Augment: ' + message.text).slice(0, 120)); break;
      case 'audio':
        if (speechReady && typeof message.pcm === 'string' && message.pcm.length <= 20000) write(voice, { type: 'audio', pcm: message.pcm });
        break;
      case 'live-audio': if (mode === 'gpt-live') live?.audio(message.pcm); break;
      case 'listen': if (!hidden) { reveal(); write(voice, { type: 'listen' }); } break;
      case 'mute': interrupt(); write(voice, { type: 'mute', value: !!message.value }); break;
      case 'stop': interrupt(); break;
      case 'dismiss': dismiss(); break;
      case 'playback': if (!hidden) write(voice, { type: 'playback', value: !!message.value }); break;
      case 'quit': dismiss(); break;
    }
  });
  await win.loadFile(join(__dirname, 'index.html'));
  if (demo) { ready = true; send('ready'); return; }
  brain = spawn(process.env.AUGMENT_NODE, [join(root, 'app/cli.ts'), '--avatar-stdio', '--session', 'avatar'], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  lines(brain, event => {
    if (activeLiveRequest) {
      if (event.type === 'reply') activeLiveRequest.resolve(event.text);
      if (event.type === 'error') activeLiveRequest.reject(new Error('Augment backend failed'));
      if (event.type === 'ready') { activeLiveRequest = null; ready = true; pumpLiveBackend(); dispatch(); }
      return;
    }
    if (event.type === 'error' || (event.type === 'activity' && speechStarted)) interrupt();
    send(event.type, event);
    if (event.type === 'preview' || event.type === 'reply') speakReply(event.text, event.type === 'reply');
    if (event.type === 'ready') { ready = true; pumpLiveBackend(); dispatch(); }
  }, 'Augment');
  voice = spawn(join(data, 'app/runtime/avatar/Scripts/python.exe'), ['-B', '-u', join(__dirname, 'voice.py'), '--data', data], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1', HF_HOME: join(data, 'app/runtime/avatar/models/huggingface') } });
  lines(voice, event => {
    if (event.type === 'voice-ready') { speechReady = true; send('voice-ready'); }
    else if (event.type === 'wake') { reveal(); send('listening'); if (mode === 'gpt-live') startLive(); }
    else if (event.type === 'dismiss') dismiss();
    else if (event.type === 'interrupt') { if (mode === 'local') { interrupt(); send('listening'); } }
    else if (event.type === 'transcript') { if (mode === 'local') submit(event.text); else if (live && !live.started) live.initial(event.text); }
    else if (event.type === 'audio-output' || event.type === 'speech-end') {
      if (event.id === speechId) {
        send(event.type, event);
        if (event.type === 'speech-end') { speechInFlight = false; pumpSpeech(); }
      }
    }
    else { if (event.type === 'error') { lastError = event.text; if (live) dismiss(); else interrupt(); } send(event.type, event); }
  }, 'Local speech');
}
app.on('before-quit', event => {
  if (live && !quitting) { event.preventDefault(); const ending = live; live = null; send('live-stop'); ending.close().finally(() => app.quit()); return; }
  quitting = true; write(brain, { text: '/exit' }); write(voice, { type: 'quit' });
  voice?.kill(); brain?.stdin.end();
  // Child provider exits on EOF. Do not forcibly terminate an in-flight host action.
});
app.on('window-all-closed', () => app.quit());
