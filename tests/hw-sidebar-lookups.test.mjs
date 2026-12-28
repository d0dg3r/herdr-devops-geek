import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LookupQueue } from "../mods/hw-sidebar/lookups.js";

function fakeCx() {
  const timers = [];
  const cx = { timer: { after: (_ms, fn) => timers.push(fn) }, spawn: (body) => body(cx) };
  return { cx, fire: () => Promise.all(timers.splice(0).map((fn) => fn(cx))) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("hw-sidebar lookup queue", () => {
  it("starts nothing during the call that asks, then one job at a time per lane", async () => {
    const { cx, fire } = fakeCx();
    const queue = new LookupQueue();
    const started = [];
    const finish = {};
    const job = (name) => () => {
      started.push(name);
      return new Promise((resolve) => (finish[name] = resolve));
    };
    queue.add(cx, null, "a", job("a"));
    queue.add(cx, null, "b", job("b"));
    queue.add(cx, "z13", "c", job("c"));
    queue.add(cx, null, "a", job("again"));
    assert.deepEqual(started, []);
    fire();
    assert.deepEqual(started, ["a", "c"]);
    finish.a();
    await settle();
    assert.deepEqual(started, ["a", "c", "b"]);
    assert.equal(queue.has("a"), false);
    assert.equal(queue.has("b"), true);
  });

  it("goes on after a failed job and accepts the key again", async () => {
    const { cx, fire } = fakeCx();
    const queue = new LookupQueue();
    const done = [];
    queue.add(cx, null, "bad", async () => { throw new Error("offline"); });
    queue.add(cx, null, "good", async () => done.push("good"));
    fire();
    await settle();
    assert.deepEqual(done, ["good"]);
    queue.add(cx, null, "bad", async () => done.push("bad"));
    fire();
    await settle();
    assert.deepEqual(done, ["good", "bad"]);
  });
});
