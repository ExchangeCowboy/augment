const command = (type, rest = {}) => window.augment.command({ type, ...rest });
let context, stream, capture, playing = [], nextAudio = 0, speechId = 0;
let analyser, voiceWaveform, state = 'starting', voiceReady = false, brainReady = false;
let liveCapture, liveActive = false;
function diagnostic(text) { command('diagnostic', { text }); }
function stopAudio() {
  for (const source of playing) { try { source.stop(); } catch {} }
  playing = []; nextAudio = 0; command('playback', { value: false });
}
async function microphone() {
  context = new AudioContext({ sampleRate: 48000 }); await context.resume();
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  await context.audioWorklet.addModule('capture.js');
  capture = new AudioWorkletNode(context, 'augment-capture');
  capture.port.onmessage = event => {
    if (!voiceReady) return;
    let binary = '';
    for (const byte of new Uint8Array(event.data)) binary += String.fromCharCode(byte);
    command('audio', { pcm: btoa(binary) });
  };
  const zero = context.createGain(); zero.gain.value = 0;
  const input = context.createMediaStreamSource(stream);
  input.connect(capture); capture.connect(zero); zero.connect(context.destination);
  liveCapture = new AudioWorkletNode(context, 'augment-capture', { processorOptions: { rate: 24000 } });
  liveCapture.port.onmessage = event => {
    if (!liveActive) return;
    let binary = ''; for (const byte of new Uint8Array(event.data)) binary += String.fromCharCode(byte);
    command('live-audio', { pcm: btoa(binary) });
  };
  input.connect(liveCapture); liveCapture.connect(zero);
  stream.getAudioTracks()[0].onended = () => { state = 'error'; diagnostic('Microphone disconnected. Restart Augment.'); };
  if (!stream.getAudioTracks()[0].getSettings().echoCancellation) diagnostic('Microphone echo cancellation unavailable.');
}
function audio(event) {
  if (event.id !== speechId || !context) return;
  const binary = atob(event.pcm), bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer), buffer = context.createBuffer(1, pcm.length, 24000), output = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) output[i] = pcm[i] / 32768;
  if (!analyser) {
    analyser = context.createAnalyser(); analyser.fftSize = 256;
    voiceWaveform = new Uint8Array(analyser.fftSize); analyser.connect(context.destination);
  }
  const source = context.createBufferSource(); source.buffer = buffer; source.connect(analyser);
  const start = Math.max(context.currentTime + .04, nextAudio); nextAudio = start + buffer.duration;
  playing.push(source); source.start(start); state = 'speaking'; command('playback', { value: true });
  source.onended = () => {
    if (!playing.includes(source)) return;
    playing = playing.filter(item => item !== source);
    if (!playing.length) { state = brainReady ? 'idle' : 'thinking'; command('playback', { value: false }); }
  };
}
window.augment.onEvent(async event => {
  switch (event.type) {
    case 'live-start': liveActive = true; state = 'thinking'; break;
    case 'live-stop': liveActive = false; stopAudio(); break;
    case 'config':
      if (!event.demo) try { await microphone(); } catch (error) { state = 'error'; diagnostic(error.message); }
      break;
    case 'unfold': document.getElementById('panel').classList.remove('closed'); break;
    case 'fold': stopAudio(); document.getElementById('panel').classList.add('closed'); break;
    case 'busy': brainReady = false; state = 'thinking'; break;
    case 'ready': brainReady = true; if (state !== 'speaking' && state !== 'error') state = 'idle'; break;
    case 'voice-ready': voiceReady = true; if (brainReady && state !== 'error') state = 'idle'; break;
    case 'listening': state = 'listening'; break;
    case 'transcribing': state = 'thinking'; break;
    case 'idle': if (brainReady && !playing.length && state !== 'error') state = 'idle'; break;
    case 'error': state = 'error'; diagnostic(event.text); break;
    case 'speech-start': stopAudio(); speechId = event.id; break;
    case 'audio-output': audio(event); break;
    case 'interrupt': stopAudio(); speechId = -1; state = 'listening'; break;
  }
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') command('dismiss'); });
const presence = new window.AugmentPresence(document.getElementById('pattern'), () => state, () => {
  if (!analyser || !playing.length) return 0;
  analyser.getByteTimeDomainData(voiceWaveform);
  let power = 0;
  for (const value of voiceWaveform) power += ((value - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(power / voiceWaveform.length) * 5);
});
command('loaded');
