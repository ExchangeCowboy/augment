import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const { LiveVoice, pieces } = createRequire(import.meta.url)('../../app/avatar/live.cjs');

function fixture(delegate = async (_message: string) => 'Verified result.') {
  const sent: any[] = [], events: any[] = [];
  const socket = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0 });
  const ws = Object.assign(new EventEmitter(), { socket, send: (event: any) => sent.push(event), close() {} });
  const live = new LiveVoice({ apiKey: 'fake-key-never-sent', instructions: 'Test voice.', delegate,
    emit: (type: string, value: any = {}) => events.push({ type, ...value }), createConnection: () => ws });
  const receive = (event: any) => ws.emit('event', event);
  const close = async () => { const done = live.close(); receive({ type: 'session.closed', usage: {} }); await done; };
  return { live, socket, ws, sent, events, receive, close };
}
test('Live access denial identifies the configured voice without exposing raw server data', async () => {
  const f = fixture();
  f.live.voice = 'arbor';
  f.receive({ type: 'error', error: { code: 'forbidden', message: 'sensitive-server-detail' } });
  await f.live.closed;
  assert.match(f.events.find((e: any) => e.type === 'error').text, /access denied for voice arbor/);
  assert.ok(!JSON.stringify(f.events).includes('sensitive-server-detail'));
});

test('Live sends no audio before readiness and uses client delegation without exposing its key', async () => {
  const f = fixture();
  try {
    f.live.initial('A complete wake-and-question.'); f.live.audio('AAAA'); f.socket.emit('open');
    assert.equal(f.sent[0].type, 'session.start');
    assert.equal(f.sent[0].session.delegation.type, 'client');
    assert.equal(f.sent[0].session.model, 'gpt-live-1');
    assert.equal(f.sent[0].session.store, false);
    assert.equal(f.sent.filter(e => e.type === 'session.input_audio.append').length, 0);
    f.receive({ type: 'session.started', session: { id: 'test' } });
    assert.equal(f.sent.at(-1).type, 'session.input_audio.append');
    assert.ok(!JSON.stringify(f.sent).includes('fake-key-never-sent'));
  } finally { await f.close(); }
});
test('Live fragments cannot execute work; delegation uses transcript context exactly once', async () => {
  const calls: string[] = [];
  const f = fixture(async text => { calls.push(text); return 'The lookup succeeded.'; });
  try {
    f.socket.emit('open'); f.receive({ type: 'session.started', session: {} });
    f.receive({ type: 'session.input_transcript.delta', event_id: 't1', delta: 'Check the ', start_ms: 0, end_ms: 100 });
    f.receive({ type: 'session.input_transcript.delta', event_id: 't2', delta: 'weather.', start_ms: 100, end_ms: 400 });
    assert.equal(calls.length, 0);
    const task = { type: 'session.delegation.created', offset_ms: 400, delegation: { id: 'd1', target: 'client' } };
    f.receive(task); f.receive(task); clearTimeout(f.live.taskTimer); await f.live.runTask();
    assert.equal(calls.length, 1); assert.match(calls[0], /Check the /); assert.match(calls[0], /weather\./);
    assert.ok(f.sent.some(e => e.type === 'session.commentary.append' && e.delegation_id === 'd1' && e.content === 'The lookup succeeded.'));
    f.receive({ ...task, delegation: { id: 'd2', target: 'client' } });
    clearTimeout(f.live.taskTimer); await f.live.runTask(); assert.equal(calls.length, 1);
  } finally { await f.close(); }
});
test('closing Live discards pending work and late output while letting dispatched work finish', async () => {
  let finish!: (text: string) => void;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  f.socket.emit('open'); f.receive({ type: 'session.started', session: {} }); f.live.initial('A request.');
  f.receive({ type: 'session.delegation.created', delegation: { id: 'd1', target: 'client' } });
  clearTimeout(f.live.taskTimer); const task = f.live.runTask();
  await f.close(); finish('Late completed result.'); await task;
  f.receive({ type: 'session.output_audio.delta', delta: 'AAAA' });
  assert.equal(f.events.filter(e => e.type === 'audio').length, 0);
  assert.ok(!f.sent.some(e => e.type === 'session.commentary.append'));
});
test('exhausted credits close Live without purchasing or retrying', async () => {
  const f = fixture(); f.socket.emit('open'); f.receive({ type: 'session.started', session: {} });
  f.receive({ type: 'error', error: { code: 'credit_balance_exhausted' } });
  assert.ok(f.events.some(e => e.type === 'error' && /credits exhausted/i.test(e.text)));
  assert.equal(f.sent.at(-1).type, 'session.close');
  await f.close();
  assert.equal(f.sent.filter(e => e.type === 'session.start').length, 1);
});
test('bounded Unicode context updates preserve text and stay below append limits', () => {
  const input = 'A🙂漢字 '.repeat(300); const chunks: string[] = pieces(input);
  assert.equal(chunks.join(''), input);
  assert.ok(chunks.every(chunk => Buffer.byteLength(chunk) <= 400));
});
