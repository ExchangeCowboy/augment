import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { statSync, readdirSync } from "node:fs";
import { envelope, a2aFixture } from "./a2a-fixture.ts";
const modulePath = "../../mods/a2a/tools/a2a/store.ts";
async function fixture() {
  const f = a2aFixture(); const { A2AStore } = await import(modulePath);
  const store = new A2AStore(f.roots[0], "Augment"); store.openContext("Trip", "ctx-1");
  return { ...f, store, reopen: () => new A2AStore(f.roots[0], "Augment") };
}
test("A2A durable duplicate returns stable task/receipt/outbox after restart and reordered keys", async () => {
  const f = await fixture();
  try {
    const first = f.store.admit("Trip", envelope());
    assert.equal(first.task.state, "TASK_STATE_SUBMITTED"); assert.equal(first.duplicate, false);
    assert.equal(first.receipt.kind, "receipt"); assert.equal(first.receipt.response_required, false);
    assert.equal(first.receipt.in_reply_to, "msg-1"); assert.equal(first.receipt.text.startsWith("@Trip"), true);
    f.store.close(); const store = f.reopen();
    try {
      const duplicate = store.admit("Trip", Object.fromEntries(Object.entries(envelope()).reverse()));
      assert.equal(duplicate.task.id, first.task.id); assert.deepEqual(duplicate.receipt, first.receipt);
      assert.equal(duplicate.duplicate, true); assert.equal(store.outbox().length, 2);
      assert.throws(() => store.admit("Trip", envelope({ text: "@Augment Changed." })), /reuse/);
      assert.throws(() => store.admit("Trip", envelope({ message_id: "msg-2" })), /sequence/);
      assert.equal(store.list("Trip").length, 1);
    } finally { store.close(); }
  } finally { f.cleanup(); }
});
test("A2A task/context ownership protects get/list/cancel and continuation", async () => {
  const f = await fixture();
  try {
    const { task } = f.store.admit("Trip", envelope());
    assert.throws(() => f.store.get("FixtureAgent", task.id), /not found/);
    assert.deepEqual(f.store.list("FixtureAgent"), []);
    assert.throws(() => f.store.requestCancel("FixtureAgent", task.id), /not found/);
    assert.throws(() => f.store.context("FixtureAgent", "ctx-1"), /not found/);
    assert.throws(() => f.store.openContext("FixtureAgent", "ctx-1"), /not found/);
    assert.throws(() => f.store.admit("FixtureAgent", envelope({ origin_agent_id: "FixtureAgent", sender_agent_id: "FixtureAgent" })), /not found/);
    assert.throws(() => f.store.get("Trip", "../secret"));
    assert.throws(() => f.store.admit("Trip", envelope({ message_id: "msg-2", origin_sequence: 2, task_id: "unknown" })), /not found/);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A admission and receipt outbox rollback together on durable write failure", async () => {
  const f = await fixture();
  try {
    const db = new DatabaseSync(join(f.roots[0], "data/a2a/a2a.db"));
    db.exec("CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT, 'fixture outbox failure'); END");
    assert.throws(() => f.store.admit("Trip", envelope()), /fixture outbox failure/);
    assert.deepEqual(f.store.list("Trip"), []); assert.deepEqual(f.store.outbox(), []);
    db.exec("DROP TRIGGER fail_outbox"); db.close();
    const result = f.store.admit("Trip", envelope()); assert.equal(result.duplicate, false);
    assert.equal(result.receipt.origin_sequence, 1); assert.equal(f.store.outbox().length, 2);
    assert.equal(f.store.context("Trip", "ctx-1").responseRequests, 1);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A observation and acknowledgements never enter durable execution queue", async () => {
  const f = await fixture();
  try {
    for (const e of [envelope({ kind: "receipt", response_required: false }), envelope({ kind: "answer", response_required: false }), envelope({ recipient_agent_id: "FixtureAgent", text: "@FixtureAgent Hi." })]) assert.throws(() => f.store.admit("Trip", e), /not actionable/);
    assert.throws(() => f.store.admit("Trip", envelope({ observation: false })), /fields/);
    assert.equal(f.store.claimNext(), undefined); assert.deepEqual(f.counts(), { modelCalls: 0, toolCalls: 0 });
    assert.deepEqual(f.store.outbox(), []);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A singleton claim, interrupted states and lawful lifecycle", async () => {
  const f = await fixture();
  try {
    const a = f.store.admit("Trip", envelope()).task;
    const b = f.store.admit("Trip", envelope({ message_id: "msg-2", origin_sequence: 2 })).task;
    assert.equal(f.store.claimNext().id, a.id); assert.equal(f.store.claimNext(), undefined);
    f.store.transition(a.id, "TASK_STATE_INPUT_REQUIRED");
    assert.equal(f.store.get("Trip", a.id).state, "TASK_STATE_INPUT_REQUIRED");
    assert.throws(() => f.store.transition(a.id, "TASK_STATE_COMPLETED"), /transition/);
    f.store.transition(a.id, "TASK_STATE_WORKING"); f.store.transition(a.id, "TASK_STATE_AUTH_REQUIRED");
    f.store.transition(a.id, "TASK_STATE_WORKING"); f.store.transition(a.id, "TASK_STATE_COMPLETED");
    assert.throws(() => f.store.transition(a.id, "TASK_STATE_WORKING"), /transition/);
    assert.equal(f.store.claimNext().id, b.id); f.store.transition(b.id, "TASK_STATE_FAILED");
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A cancellation stays requested until safe worker confirmation and never undoes completion", async () => {
  const f = await fixture();
  try {
    const { task } = f.store.admit("Trip", envelope()); f.store.claimNext();
    const pending = f.store.requestCancel("Trip", task.id);
    assert.equal(pending.state, "TASK_STATE_WORKING"); assert.equal(pending.cancelRequested, true);
    f.store.confirmCanceled(task.id); assert.equal(f.store.get("Trip", task.id).state, "TASK_STATE_CANCELED");
    assert.throws(() => f.store.transition(task.id, "TASK_STATE_WORKING"), /transition/);
    const b = f.store.admit("Trip", envelope({ message_id: "msg-2", origin_sequence: 2 })).task;
    f.store.claimNext(); f.store.transition(b.id, "TASK_STATE_COMPLETED");
    assert.throws(() => f.store.requestCancel("Trip", b.id), /not cancelable/);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A startup recovery marks in-flight uncertain, blocks automatic replay until evidence reconciliation", async () => {
  const f = await fixture();
  try {
    const task = f.store.admit("Trip", envelope()).task; f.store.claimNext(); f.handler();
    f.store.close(); const s = f.reopen();
    try {
      assert.equal(s.recoverInFlight(), 1); assert.equal(s.recoverInFlight(), 0);
      assert.equal(s.get("Trip", task.id).reconciliation, "uncertain");
      assert.equal(s.get("Trip", task.id).state, "TASK_STATE_WORKING");
      assert.equal(s.claimNext(), undefined);
      assert.throws(() => s.transition(task.id, "TASK_STATE_COMPLETED"), /reconcil/);
      assert.throws(() => s.reconcile(task.id, "TASK_STATE_COMPLETED", ""), /evidence/);
      s.reconcile(task.id, "TASK_STATE_COMPLETED", "Harmless fixture result independently inspected.");
      assert.equal(s.get("Trip", task.id).state, "TASK_STATE_COMPLETED");
      assert.equal(s.claimNext(), undefined); assert.deepEqual(f.counts(), { modelCalls: 0, toolCalls: 1 });
    } finally { s.close(); }
  } finally { f.cleanup(); }
});
test("A2A shared eight-request correlation budget survives children and restart", async () => {
  const f = await fixture();
  try {
    const root = f.store.admit("Trip", envelope()).task;
    f.store.childContext("Trip", root.id, "ctx-child", "Voss");
    for (let n = 2; n <= 8; n++) f.store.admit("Trip", envelope({ conversation_id: "ctx-child", message_id: `msg-${n}`, origin_sequence: n }));
    f.store.close(); const s = f.reopen();
    try {
      assert.equal(s.context("Trip", "ctx-child").responseRequests, 8);
      assert.throws(() => s.admit("Trip", envelope({ conversation_id: "ctx-child", message_id: "msg-9", origin_sequence: 9 })), /budget/);
      assert.equal(s.list("Trip").length, 8);
      assert.throws(() => s.admit("Trip", envelope({ conversation_id: "new-child", message_id: "msg-9", origin_sequence: 9, in_reply_to: "msg-1" })), /not found/);
    } finally { s.close(); }
  } finally { f.cleanup(); }
});
test("A2A delegation rejects ancestors and finite hops cannot reset through child contexts", async () => {
  const f = await fixture();
  try {
    let task = f.store.admit("Trip", envelope()).task;
    assert.throws(() => f.store.childContext("Trip", task.id, "cycle", "Trip"), /cycle/);
    assert.throws(() => f.store.childContext("Trip", task.id, "cycle", "Augment"), /cycle/);
    for (let n = 1; n <= 4; n++) {
      f.store.childContext("Trip", task.id, `child-${n}`, `Peer${n}`);
      task = f.store.admit("Trip", envelope({ conversation_id: `child-${n}`, message_id: `msg-${n + 1}`, origin_sequence: n + 1 })).task;
    }
    assert.throws(() => f.store.childContext("Trip", task.id, "over", "Peer5"), /hop/);
    assert.equal(f.store.context("Trip", "child-4").hops, 4);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A continuation cannot cross correlations or reactivate terminal tasks", async () => {
  const f = await fixture();
  try {
    const t = f.store.admit("Trip", envelope()).task;
    f.store.openContext("Trip", "ctx-other");
    assert.throws(() => f.store.admit("Trip", envelope({ conversation_id: "ctx-other", message_id: "msg-2", origin_sequence: 2, in_reply_to: "msg-1" })), /correlation/);
    assert.throws(() => f.store.admit("Trip", envelope({ conversation_id: "ctx-other", message_id: "msg-2", origin_sequence: 2, task_id: t.id })), /context/);
    f.store.claimNext(); f.store.transition(t.id, "TASK_STATE_INPUT_REQUIRED");
    const next = f.store.admit("Trip", envelope({ message_id: "msg-2", origin_sequence: 2, task_id: t.id, in_reply_to: "msg-1" }));
    assert.equal(next.task.id, t.id); assert.equal(next.task.state, "TASK_STATE_SUBMITTED");
    f.store.claimNext(); f.store.transition(t.id, "TASK_STATE_COMPLETED");
    assert.throws(() => f.store.admit("Trip", envelope({ message_id: "msg-3", origin_sequence: 3, task_id: t.id })), /terminal/);
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A requested cancellation cannot resume an interrupted task", async () => {
  const f = await fixture();
  try {
    const t = f.store.admit("Trip", envelope()).task; f.store.claimNext();
    f.store.transition(t.id, "TASK_STATE_INPUT_REQUIRED"); f.store.requestCancel("Trip", t.id);
    assert.throws(() => f.store.transition(t.id, "TASK_STATE_WORKING"), /cancel/);
    assert.equal(f.store.get("Trip", t.id).state, "TASK_STATE_INPUT_REQUIRED");
  } finally { f.store.close(); f.cleanup(); }
});
test("A2A only creates new private a2a database and rerunnable migration", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(readdirSync(join(f.roots[0], "data/a2a")).filter(n => !n.startsWith("a2a.db")), []);
    assert.equal(statSync(join(f.roots[0], "data/a2a/a2a.db")).mode & 0o777, 0o600);
    const s = f.reopen(); assert.deepEqual(s.list("Trip"), []); s.close();
  } finally { f.store.close(); f.cleanup(); }
});
