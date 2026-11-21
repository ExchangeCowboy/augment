"""Local speech worker. PCM arrives after Chromium AEC; no audio API calls.

stdout is a private JSONL protocol. Model libraries write diagnostics to stderr.
"""
import argparse
import base64
import collections
import contextlib
import json
import os
from pathlib import Path
import queue
import re
import sys
import threading
import textwrap
import time
import tomllib
import urllib.request
import zipfile

WIRE = sys.stdout
sys.stdout = sys.stderr
OUTPUT_LOCK = threading.Lock()


def emit(kind, **data):
    with OUTPUT_LOCK:
        WIRE.write(json.dumps(dict(type=kind, **data), ensure_ascii=True) + '\n')
        WIRE.flush()


def config_for(data):
    with (data / 'config/avatar.toml').open('rb') as source:
        config = tomllib.load(source)
    phrase = config.get('wake_phrase', 'hey augment').strip().lower()
    if not re.fullmatch(r'[a-z]+(?: [a-z]+){0,5}', phrase):
        raise ValueError('wake_phrase must contain one to six English words.')
    config['wake_phrase'] = phrase
    dismiss = config.get('dismiss_phrases', [config['dismiss_phrase']] if 'dismiss_phrase' in config else ['you are dismissed', 'dismissed'])
    if not isinstance(dismiss, list) or not 1 <= len(dismiss) <= 20 or any(
        not isinstance(item, str) or not re.fullmatch(r'[a-z]+(?: [a-z]+){0,7}', item.strip().lower()) for item in dismiss
    ):
        raise ValueError('dismiss_phrases must be a list of 1–20 phrases, each containing one to eight English words.')
    config['dismiss_phrases'] = list(dict.fromkeys(item.strip().lower() for item in dismiss))
    if phrase in config['dismiss_phrases']:
        raise ValueError('Dismissal phrases must differ from wake_phrase.')
    for key, default, low, high in [('silence_ms', 450, 300, 3000), ('wake_silence_ms', 300, 150, 1500), ('interrupt_ms', 300, 150, 1500),
                                    ('speech_speed', 1.0, .5, 2), ('speech_threshold', .012, .001, .2),
                                    ('followup_seconds', 20, 5, 120)]:
        value = config.get(key, default)
        if not isinstance(value, (int, float)) or not low <= value <= high:
            raise ValueError(f'{key} must be between {low} and {high}.')
        config[key] = value
    if config.get('device', 'cuda') not in ('cpu', 'cuda'):
        raise ValueError('device must be cpu or cuda.')
    return config


def viseme(symbol):
    if symbol in 'pbm': return 'closed'
    if symbol in 'fvθðszʃʒ': return 'teeth'
    if symbol in 'uʊoɔOwW': return 'round'
    if symbol in 'iɪeɛEj': return 'wide'
    if symbol in 'aɑæʌɐəɜAIY': return 'open'
    return 'rest'


def cues_for(result):
    # Kokoro duration frames are 600 samples at 24 kHz (1/40 second). Map phonemes
    # than driving the jaw from volume; punctuation/whitespace keep lips at rest.
    durations = result.pred_dur
    if durations is None: return []
    durations = durations.detach().cpu().reshape(-1).tolist()
    cursor = max(0, durations[0] - 3) / 40
    cues = []
    for symbol, duration in zip(result.phonemes, durations[1:]):
        end = cursor + duration / 40
        cues.append(dict(start=cursor, end=end, shape=viseme(symbol)))
        cursor = end
    return cues


def speech_chunks(text):
    # Keep the first audio packet small even when the reply has long sentences.
    for sentence in re.split(r'(?<=[.!?])\s+|\n+', text):
        yield from textwrap.wrap(sentence, width=180, break_long_words=False, break_on_hyphens=False)


class Speech:
    def __init__(self, data):
        self.data = data
        self.config = config_for(data)
        os.environ.setdefault('HF_HOME', str(data / 'models/avatar/huggingface'))
        os.environ['HF_HUB_DISABLE_SYMLINKS_WARNING'] = '1'
        import numpy as np
        import torch
        import webrtcvad
        import vosk
        from kokoro import KPipeline
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor
        self.np, self.torch = np, torch
        torch.set_num_threads(4)
        device = self.config.get('device', 'cuda')
        if device == 'cuda' and not torch.cuda.is_available():
            raise RuntimeError('CUDA is unavailable. Repair the GPU runtime or explicitly set device = "cpu" in avatar.toml.')
        self.device = device
        self.dtype = torch.float16 if device == 'cuda' else torch.float32
        self.gpu_lock = threading.Lock()
        emit('loading', text='Loading local hearing…')
        model_id = self.config.get('recognition_model', 'openai/whisper-large-v3-turbo')
        self.processor = AutoProcessor.from_pretrained(model_id)
        self.whisper = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=self.dtype, use_safetensors=True).to(device).eval()
        emit('loading', text='Loading local voice…')
        self.tts = KPipeline(lang_code='a', device=device)
        self.voice = self.config.get('voice', 'am_michael')
        self.tts.load_voice(self.voice)
        # Pay lazy model/kernel initialization during startup, not the first reply.
        with torch.inference_mode():
            list(self.tts('Ready.', voice=self.voice, speed=self.config['speech_speed']))
        vosk.SetLogLevel(-1)
        model_path = data / 'models/avatar/vosk-model-small-en-us-0.15'
        if not model_path.exists():
            emit('loading', text='Downloading local wake recognition…')
            model_path.parent.mkdir(parents=True, exist_ok=True)
            archive = model_path.parent / 'vosk-download.zip'
            urllib.request.urlretrieve('https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip', archive)
            with zipfile.ZipFile(archive) as bundle:
                for entry in bundle.infolist():
                    target = (model_path.parent / entry.filename).resolve()
                    if not target.is_relative_to(model_path.parent.resolve()):
                        raise ValueError('Unsafe wake model archive path.')
                bundle.extractall(model_path.parent)
            archive.unlink()
        self.wake_model = vosk.Model(str(model_path))
        # Bias the cheap candidate detector toward our wake phrase. This decoder
        # never authorizes a wake: unrestricted Whisper must independently confirm
        # the actual audio. Requiring two unrestricted exact matches loses wakes.
        grammar = [self.config['wake_phrase'], *self.config['dismiss_phrases'], '[unk]']
        self.wake = vosk.KaldiRecognizer(self.wake_model, 16000, json.dumps(grammar))
        self.vad = webrtcvad.Vad(2)
        self.pre = collections.deque(maxlen=50)
        self.wake_frames = collections.deque(maxlen=400)
        self.wake_pending = False
        self.wake_voiced = 0; self.wake_quiet = 0
        self.frames = []
        self.active = False
        self.dismissed = False
        self.muted = False
        self.playing = False
        self.voiced = 0
        self.quiet = 0
        self.last_activity = time.monotonic()
        self.interrupted = False
        self.generation = 0
        self.listen_epoch = 0
        self.stt_jobs = queue.Queue(maxsize=2)
        self.tts_jobs = queue.Queue(maxsize=2)
        threading.Thread(target=self.transcriptions, daemon=True).start()
        threading.Thread(target=self.speaking, daemon=True).start()

    def recognize(self, pcm):
        audio = self.np.frombuffer(pcm, dtype=self.np.int16).astype(self.np.float32) / 32768
        inputs = self.processor(audio, sampling_rate=16000, return_tensors='pt', return_attention_mask=True)
        features = inputs.input_features.to(self.device, dtype=self.dtype)
        with self.gpu_lock, self.torch.inference_mode():
            tokens = self.whisper.generate(features, attention_mask=inputs.attention_mask.to(self.device), language='en', task='transcribe', max_new_tokens=256)
        return self.processor.batch_decode(tokens, skip_special_tokens=True)[0].strip()

    def transcriptions(self):
        while True:
            epoch, purpose, pcm = self.stt_jobs.get()
            try:
                if epoch != self.listen_epoch: continue
                if purpose != 'wake': emit('transcribing')
                text = self.recognize(pcm)
                if purpose == 'wake': self.deliver_wake(epoch, text)
                else: self.deliver_transcript(epoch, text)
            except Exception as error: emit('error', text=f'Local recognition failed: {error}')
            finally:
                if purpose == 'wake' and epoch == self.listen_epoch: self.wake_pending = False
                self.stt_jobs.task_done()

    def wake_remainder(self, text):
        words = r'[\s,]+'.join(map(re.escape, self.config['wake_phrase'].split()))
        match = re.match(r'^\s*' + words + r'\b[\s,.!?]*', text, flags=re.I)
        return None if match is None else text[match.end():].strip()

    def deliver_wake(self, epoch, text):
        if epoch != self.listen_epoch or self.active or self.muted: return
        remainder = self.wake_remainder(text)
        if remainder is None: return
        self.listen()
        if remainder: self.deliver_transcript(epoch, remainder)

    def is_dismissal(self, text):
        return ' '.join(re.findall(r"[a-z]+(?:'[a-z]+)?", text.lower())) in self.config.get('dismiss_phrases', ['you are dismissed', 'dismissed'])

    def dismiss(self):
        self.listen_epoch += 1
        self.dismissed = True
        self.active = False
        self.playing = False
        self.reset()
        emit('dismiss')

    def deliver_transcript(self, epoch, text):
        if epoch != self.listen_epoch: return
        phrase = self.config['wake_phrase']
        text = re.sub(r'^\s*' + r'[\s,]+'.join(map(re.escape, phrase.split())) + r'[\s,.!?]*', '', text, flags=re.I).strip()
        if self.is_dismissal(text): self.dismiss()
        elif text: emit('transcript', text=text)
        else: emit('idle')

    def speaking(self):
        while True:
            job = self.tts_jobs.get()
            try:
                if job['id'] != self.generation: continue
                # Avoid reading Markdown syntax; preserve the actual reply in UI/history.
                text = re.sub(r'```[\s\S]*?```', ' Code is shown in the conversation. ', job['text'])
                text = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', text)
                text = re.sub(r'[*#`_]', '', text)
                for chunk in speech_chunks(text):
                    if job['id'] != self.generation: break
                    if not chunk.strip(): continue
                    results = iter(self.tts(chunk, voice=self.voice, speed=self.config['speech_speed']))
                    while job['id'] == self.generation:
                        with self.gpu_lock, self.torch.inference_mode():
                            result = next(results, None)
                        if result is None: break
                        if job['id'] != self.generation: break
                        pcm = (result.audio.detach().cpu().numpy().clip(-1, 1) * 32767).astype('<i2').tobytes()
                        emit('audio-output', id=job['id'], pcm=base64.b64encode(pcm).decode('ascii'), cues=cues_for(result))
                emit('speech-end', id=job['id'])
            except Exception as error: emit('error', text=f'Local speech failed: {error}')
            finally: self.tts_jobs.task_done()

    def reset(self):
        self.frames = []; self.pre.clear(); self.voiced = 0; self.quiet = 0; self.interrupted = False
        self.wake_frames.clear(); self.wake_pending = False
        self.wake_voiced = 0; self.wake_quiet = 0
        self.wake.Reset()

    def listen(self):
        self.dismissed = False
        self.active = True; self.reset(); self.last_activity = time.monotonic(); emit('wake')

    def audio(self, pcm):
        if self.muted or len(pcm) != 640: return
        now = time.monotonic()
        self.pre.append(pcm)
        samples = self.np.frombuffer(pcm, dtype=self.np.int16).astype(self.np.float32) / 32768
        speech = self.vad.is_speech(pcm, 16000) and float(self.np.sqrt(self.np.mean(samples * samples))) >= self.config['speech_threshold']
        if not self.active:
            self.wake_frames.append(pcm)
            if speech: self.wake_voiced += 20; self.wake_quiet = 0
            else: self.wake_quiet += 20
            complete = self.wake.AcceptWaveform(pcm)
            # Vosk's default endpoint can join earlier speech to "Hey Augment"
            # unless the user waits a long time. Finalize at our short pause so
            # the next utterance starts with a clean recognizer and audio buffer.
            boundary = self.wake_voiced > 0 and self.wake_quiet >= self.config.get('wake_silence_ms', 300)
            if not complete and not boundary: return
            heard = json.loads(self.wake.Result() if complete else self.wake.FinalResult()).get('text', '')
            candidate = b''.join(self.wake_frames); self.wake_frames.clear()
            self.wake.Reset(); self.wake_voiced = 0; self.wake_quiet = 0
            if self.is_dismissal(heard):
                self.dismiss()
                return
            if self.wake_remainder(heard) is not None and not self.wake_pending:
                try:
                    self.wake_pending = True
                    self.stt_jobs.put_nowait((self.listen_epoch, 'wake', candidate))
                except queue.Full: self.wake_pending = False
            return
        if speech:
            self.last_activity = now; self.voiced += 20; self.quiet = 0
            if not self.frames: self.frames = list(self.pre)[:-1]
            if self.playing and not self.interrupted and self.voiced >= self.config['interrupt_ms']:
                self.interrupted = True; emit('interrupt')
        else:
            self.quiet += 20
            if not self.frames: self.voiced = 0
        if self.frames or speech: self.frames.append(pcm)
        if self.frames and (self.quiet >= self.config['silence_ms'] or len(self.frames) >= 1400):
            if self.voiced >= 200:
                try: self.stt_jobs.put_nowait((self.listen_epoch, 'utterance', b''.join(self.frames)))
                except queue.Full: emit('error', text='Speech recognition is catching up. Please pause a moment.')
            self.reset()
        if not self.frames and not self.playing and now - self.last_activity > self.config['followup_seconds']:
            self.active = False; self.reset(); emit('idle')

    def command(self, message):
        kind = message.get('type')
        if kind == 'audio': self.audio(base64.b64decode(message['pcm'], validate=True))
        elif kind == 'listen': self.listen()
        elif kind == 'sleep': self.listen_epoch += 1; self.dismissed = True; self.playing = False; self.active = False; self.reset()
        elif kind == 'mute': self.listen_epoch += 1; self.muted = bool(message['value']); self.active = False; self.reset()
        elif kind == 'playback':
            if self.dismissed: return True
            self.playing = bool(message['value']); self.last_activity = time.monotonic()
            if self.playing: self.active = True
        elif kind == 'cancel': self.generation = message['id']
        elif kind == 'speak':
            self.generation = message['id']
            try: self.tts_jobs.put_nowait(message)
            except queue.Full: emit('error', text='Voice queue is full. Reply remains available as text.')
        elif kind == 'quit': return False
        return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data', required=True, type=Path)
    parser.add_argument('--prepare', action='store_true')
    parser.add_argument('--self-test', type=Path)
    args = parser.parse_args()
    speech = Speech(args.data.resolve())
    if args.prepare or args.self_test:
        import soundfile as sf
        begin = time.monotonic()
        with speech.torch.inference_mode():
            results = list(speech.tts('Hello. I am Augment. My voice is running on this computer.', voice=speech.voice))
        seconds = time.monotonic() - begin
        audio = speech.np.concatenate([result.audio.detach().cpu().numpy() for result in results])
        # A deterministic local generated-speech fixture; never open the microphone.
        from scipy.signal import resample_poly
        pcm = (resample_poly(audio, 2, 3).clip(-1, 1) * 32767).astype('<i2').tobytes()
        begin = time.monotonic(); transcript = speech.recognize(pcm); recognition_seconds = time.monotonic() - begin
        report = dict(device=speech.device, gpu=speech.torch.cuda.get_device_name(0) if speech.device == 'cuda' else None,
                      synthesis_seconds=seconds, audio_seconds=len(audio) / 24000, recognition_seconds=recognition_seconds,
                      transcript=transcript, cue_count=sum(len(cues_for(result)) for result in results))
        if args.self_test:
            args.self_test.mkdir(parents=True, exist_ok=True)
            sf.write(str(args.self_test / 'augment-voice.wav'), audio, 24000)
            (args.self_test / 'speech-results.json').write_text(json.dumps(report, indent=2), encoding='utf8')
        emit('prepared', **report)
        return
    emit('voice-ready')
    for line in sys.stdin:
        try:
            if len(line) > 100000: raise ValueError('Oversized speech command')
            if not speech.command(json.loads(line)): break
        except Exception as error: emit('error', text=f'Local speech: {error}')


if __name__ == '__main__':
    try: main()
    except Exception as error:
        emit('error', text=str(error))
        raise
