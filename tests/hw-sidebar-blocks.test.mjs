import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BlockCache, chunkRows } from "../mods/hw-sidebar/blocks.js";

function setup() {
  const timers = [];
  const log = [];
  let made = 0;
  const cx = {
    timer: { after: (_ms, fn) => timers.push(fn) },
    notify: (view) => log.push(view ? `redraw ${view.name}` : "redraw parent"),
  };
  const cache = new BlockCache(() => {
    const name = `v${++made}`;
    return { name, release: () => log.push(`release ${name}`) };
  });
  const render = (blocks) => {
    cache.begin();
    const views = Object.entries(blocks).map(([key, print]) => cache.want(key, print, () => print));
    cache.commit(cx);
    return views.map((v) => v?.name ?? null);
  };
  const tick = () => {
    timers.splice(0).forEach((fn) => fn(cx));
    return log.splice(0);
  };
  return { cache, render, tick, timers };
}

describe("hw-sidebar BlockCache", () => {
  it("makes views after the first render, then leaves unchanged ones alone", () => {
    const { render, tick, timers } = setup();
    assert.deepEqual(render({ a: "1", b: "1" }), [null, null]);
    assert.deepEqual(tick(), ["redraw parent"]);
    assert.deepEqual(render({ a: "1", b: "1" }), ["v1", "v2"]);
    assert.equal(timers.length, 0);
  });

  it("redraws only the block whose content changed", () => {
    const { cache, render, tick } = setup();
    render({ a: "1", b: "1" });
    tick();
    render({ a: "1", b: "2" });
    assert.deepEqual(tick(), ["redraw v2"]);
    assert.equal(cache.blocks.get("b").draw(), "2");
  });

  it("releases blocks that left, and keeps them when a render was aborted", () => {
    const { cache, render, tick } = setup();
    render({ a: "1", b: "1" });
    tick();
    cache.begin();
    cache.want("a", "1", () => {});
    assert.deepEqual(tick(), []);
    render({ a: "1" });
    assert.deepEqual(tick(), ["release v2"]);
  });

  it("does not make views after closing", () => {
    const { cache, render, tick } = setup();
    render({ a: "1" });
    cache.close();
    assert.deepEqual(tick(), []);
    assert.equal(cache.blocks.size, 0);
  });

  it("splits long runs without losing rows", () => {
    assert.deepEqual(chunkRows([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunkRows([]), []);
  });
});
