"""Local voice state tests. No microphone, model download or network requests."""
import collections
import importlib.util
from pathlib import Path
import queue
import time
import tempfile
import unittest
import numpy as np

source = Path(__file__).resolve().parents[2] / 'app/avatar/voice.py'
spec = importlib.util.spec_from_file_location('avatar_voice', source)
voice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voice)


class Wake:
    def Reset(self): pass
    def AcceptWaveform(self, pcm): return False
    def PartialResult(self): return '{"partial":""}'
    def FinalResult(self): return '{"text":""}'


class VoiceTests(unittest.TestCase):
    def test_voice_chunks_preserve_words_and_bound_long_sentences(self):
        text = 'Hello there. ' + 'This is a long conversational reply without punctuation ' * 12
        chunks = list(voice.speech_chunks(text))
        self.assertEqual(chunks[0], 'Hello there.')
        self.assertEqual(' '.join(chunks).split(), text.split())
        self.assertTrue(all(len(chunk) <= 180 for chunk in chunks))

    def test_phrase_list_validation_and_legacy_setting(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); (root / 'config').mkdir()
            target = root / 'config/avatar.toml'
            target.write_text('dismiss_phrases = ["You Are Dismissed", "dismissed"]')
            self.assertEqual(voice.config_for(root)['dismiss_phrases'], ['you are dismissed', 'dismissed'])
            target.write_text('dismiss_phrase = "good night"')
            self.assertEqual(voice.config_for(root)['dismiss_phrases'], ['good night'])
            for invalid in ['[]', '"dismissed"', '["hey augment"]', '[3]']:
                target.write_text('dismiss_phrases = ' + invalid)
                with self.assertRaises(ValueError): voice.config_for(root)

    def setUp(self):
        self.events = []
        voice.emit = lambda kind, **data: self.events.append(dict(type=kind, **data))
        self.speech = voice.Speech.__new__(voice.Speech)
        s = self.speech
        s.config = dict(silence_ms=400, interrupt_ms=300, speech_threshold=.01, followup_seconds=20, wake_phrase='hey augment')
        s.np = np; s.wake = Wake(); s.vad = type('VAD', (), {'is_speech': lambda self, pcm, rate: True})()
        s.pre = collections.deque(maxlen=50); s.frames = []; s.active = True; s.muted = False
        s.wake_frames = collections.deque(maxlen=400); s.wake_pending = False
        s.wake_voiced = 0; s.wake_quiet = 0
        s.playing = True; s.dismissed = False; s.voiced = 0; s.quiet = 0; s.interrupted = False; s.last_activity = time.monotonic()
        s.stt_jobs = queue.Queue(maxsize=2); s.generation = 0; s.listen_epoch = 0
        self.talk = (np.ones(320) * 5000).astype('<i2').tobytes()
        self.silence = bytes(640)

    def test_interruption_preserves_utterance_and_fires_once(self):
        for _ in range(40): self.speech.audio(self.talk)
        for _ in range(25): self.speech.audio(self.silence)
        self.assertEqual(sum(e['type'] == 'interrupt' for e in self.events), 1)
        _, _, pcm = self.speech.stt_jobs.get_nowait()
        self.assertGreaterEqual(len(pcm), len(self.talk) * 40)

    def test_short_pause_separates_prior_speech_from_next_wake_candidate(self):
        s = self.speech; s.command(dict(type='sleep'))
        results = iter(['{"text":"unknown words"}', '{"text":"hey augment"}'])
        s.wake.FinalResult = lambda: next(results)
        for _ in range(30): s.audio(self.talk)
        for _ in range(14): s.audio(self.silence)
        self.assertTrue(s.wake_frames)
        s.audio(self.silence)  # 300ms, without Vosk deciding an utterance ended
        self.assertFalse(s.wake_frames)
        self.assertTrue(s.stt_jobs.empty())
        for _ in range(25): s.audio(self.talk)
        for _ in range(15): s.audio(self.silence)
        epoch, purpose, pcm = s.stt_jobs.get_nowait()
        self.assertEqual(purpose, 'wake')
        self.assertEqual(len(pcm), 40 * 640)  # no preceding conversation
        self.assertFalse(s.active)  # independent confirmation still required
        s.deliver_wake(epoch, 'Hey Augment')
        self.assertTrue(s.active)

    def test_short_internal_pause_does_not_split_wake_phrase(self):
        s = self.speech; s.command(dict(type='sleep'))
        s.wake.FinalResult = lambda: self.fail('Finalized before wake pause elapsed')
        for _ in range(20): s.audio(self.talk)
        for _ in range(10): s.audio(self.silence)
        for _ in range(20): s.audio(self.talk)
        self.assertEqual(len(s.wake_frames), 50)
        self.assertTrue(s.stt_jobs.empty())

    def test_wake_pause_can_be_configured_without_changing_conversation_pause(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); (root / 'config').mkdir()
            path = root / 'config/avatar.toml'
            path.write_text('wake_silence_ms = 200\nsilence_ms = 600')
            config = voice.config_for(root)
            self.assertEqual(config['wake_silence_ms'], 200)
            self.assertEqual(config['silence_ms'], 600)
            path.write_text('wake_silence_ms = 20')
            with self.assertRaises(ValueError): voice.config_for(root)

    def test_mute_and_sleep_prevent_transcription(self):
        self.speech.command(dict(type='mute', value=True))
        for _ in range(50): self.speech.audio(self.talk)
        self.assertTrue(self.speech.stt_jobs.empty())
        self.assertFalse(self.events)
        self.speech.command(dict(type='mute', value=False))
        for _ in range(50): self.speech.audio(self.talk)
        self.assertTrue(self.speech.stt_jobs.empty())

    def test_short_noise_does_not_interrupt_or_submit(self):
        for _ in range(5): self.speech.audio(self.talk)
        for _ in range(25): self.speech.audio(self.silence)
        self.assertTrue(self.speech.stt_jobs.empty())
        self.assertFalse(any(e['type'] == 'interrupt' for e in self.events))

    def test_dismissal_is_local_and_invalidates_pending_transcripts(self):
        self.speech.deliver_transcript(0, 'Hey Augment, YOU ARE DISMISSED!')
        self.assertEqual(self.events, [dict(type='dismiss')])
        self.assertFalse(self.speech.active)
        self.assertFalse(self.speech.playing)
        self.speech.deliver_transcript(0, 'a stale utterance')
        self.assertEqual(len(self.events), 1)

    def test_configurable_phrase_matches_whole_utterance(self):
        self.speech.config['dismiss_phrases'] = ['good night augment', 'dismissed']
        self.speech.deliver_transcript(0, 'you are dismissed')
        self.speech.deliver_transcript(0, 'Do not say good night augment.')
        self.assertTrue(all(e['type'] == 'transcript' for e in self.events))
        self.speech.deliver_transcript(0, 'Good night, Augment.')
        self.assertEqual(self.events[-1]['type'], 'dismiss')

    def test_short_dismissal_stays_asleep_despite_late_playback(self):
        self.speech.deliver_transcript(0, 'Dismissed!')
        self.speech.command(dict(type='playback', value=True))
        for _ in range(30): self.speech.audio(self.talk)
        self.assertFalse(self.speech.active)
        self.assertFalse(self.speech.playing)
        self.assertTrue(self.speech.stt_jobs.empty())
        self.speech.wake.AcceptWaveform = lambda pcm: True
        self.speech.wake.Result = lambda: '{"text":"hey augment"}'
        self.speech.audio(self.talk)
        self.assertFalse(self.speech.active)
        epoch, purpose, _ = self.speech.stt_jobs.get_nowait()
        self.assertEqual(purpose, 'wake')
        self.speech.deliver_wake(epoch, 'Hey Augment.')
        self.assertTrue(self.speech.active)
        self.assertFalse(self.speech.dismissed)
        self.assertEqual(self.events[-1]['type'], 'wake')

    def test_false_wake_candidate_is_not_enough_to_reveal(self):
        self.speech.dismiss()
        epoch = self.speech.listen_epoch
        for ordinary in ['We should go to the store.', 'I said hey augment yesterday.', 'Hey augmentric.']:
            self.speech.deliver_wake(epoch, ordinary)
            self.assertFalse(self.speech.active)
        self.assertEqual(self.events, [dict(type='dismiss')])
        self.speech.deliver_wake(epoch - 1, 'Hey Augment')
        self.assertFalse(self.speech.active)
        self.speech.deliver_wake(epoch, 'Hey Augment, what time is it?')
        self.assertEqual(self.events[-2:], [dict(type='wake'), dict(type='transcript', text='what time is it?')])

    def test_rejected_candidate_allows_next_wake_after_sleep(self):
        self.speech.command(dict(type='sleep'))
        self.speech.wake.AcceptWaveform = lambda pcm: True
        self.speech.wake.Result = lambda: '{"text":"hey augment"}'
        self.speech.audio(self.talk)
        epoch, purpose, _ = self.speech.stt_jobs.get_nowait()
        self.assertEqual(purpose, 'wake')
        self.speech.deliver_wake(epoch, 'The window is open.')
        self.assertFalse(self.speech.active)
        self.speech.wake_pending = False  # transcription worker's finally block
        self.speech.audio(self.talk)
        epoch, _, _ = self.speech.stt_jobs.get_nowait()
        self.speech.deliver_wake(epoch, 'Hey Augment!')
        self.assertTrue(self.speech.active)
        self.assertEqual(self.events, [dict(type='wake')])

    def test_full_queue_does_not_latch_wake_pending(self):
        self.speech.command(dict(type='sleep'))
        self.speech.wake.AcceptWaveform = lambda pcm: True
        self.speech.wake.Result = lambda: '{"text":"hey augment"}'
        self.speech.stt_jobs.put_nowait((0, 'utterance', self.talk))
        self.speech.stt_jobs.put_nowait((0, 'utterance', self.talk))
        self.speech.audio(self.talk)
        self.assertFalse(self.speech.wake_pending)

    def test_dismissal_after_followup_timeout_requires_completed_phrase(self):
        self.speech.active = False
        self.speech.wake.PartialResult = lambda: '{"partial":"you are dismissed"}'
        self.speech.audio(self.talk)
        self.assertFalse(self.events)
        self.speech.wake.AcceptWaveform = lambda pcm: True
        self.speech.wake.Result = lambda: '{"text":"you are dismissed"}'
        self.speech.audio(self.talk)
        self.assertEqual(self.events, [dict(type='dismiss')])

    def test_timed_mouth_shapes_follow_phoneme_duration(self):
        class Duration:
            def detach(self): return self
            def cpu(self): return self
            def reshape(self, *args): return self
            def tolist(self): return [3, 4, 8, 2]
        result = type('Result', (), dict(pred_dur=Duration(), phonemes='pa'))()
        cues = voice.cues_for(result)
        self.assertEqual(cues[0], dict(start=0, end=.1, shape='closed'))
        self.assertAlmostEqual(cues[1]['end'], .3)
        self.assertEqual(cues[1]['shape'], 'open')


if __name__ == '__main__': unittest.main()
