// Long runs of rows drawn in nested views. Herdr redraws a nested view only when it is told to, so
// rows that did not change cost nothing when the sidebar around them redraws. Views may not be made
// or told to redraw during a render, so the cache does both on a timer right after it. That also
// stages the first render: everything else first, the long runs one tick later.
export const BLOCK_ROWS = 40;
export const INLINE_ROWS = 4;

/** Splits a run so that no nested view draws more than `size` rows in one render. */
export function chunkRows(rows, size = BLOCK_ROWS) {
  const chunks = [];
  for (let at = 0; at < rows.length; at += size) chunks.push(rows.slice(at, at + size));
  return chunks;
}

export class BlockCache {
  /** `create(cx, block)` makes the nested view that draws `block.draw`. */
  constructor(create) {
    this.create = create;
    this.blocks = new Map();
    this.wanted = new Map();
    this.scheduled = false;
    this.closed = false;
  }

  /** Call at the start of a render. An aborted render never reaches `commit`, so it changes nothing. */
  begin() {
    this.wanted = new Map();
  }

  /** Asks for a block; `print` names everything it shows. Null until its view exists. */
  want(key, print, draw) {
    this.wanted.set(key, { print, draw });
    return this.blocks.get(key)?.view ?? null;
  }

  /** Call at the end of a render. */
  commit(cx) {
    const wanted = this.wanted;
    this.ready = wanted;
    let stale = wanted.size !== this.blocks.size;
    for (const [key, { print }] of wanted) {
      if (stale) break;
      stale = this.blocks.get(key)?.print !== print;
    }
    if (!stale || this.scheduled) return;
    this.scheduled = true;
    cx.timer.after(0, (timerCx) => {
      this.scheduled = false;
      if (!this.closed) this.sync(timerCx);
    });
  }

  sync(cx) {
    let added = false;
    for (const [key, { print, draw }] of this.ready) {
      const block = this.blocks.get(key);
      if (!block) {
        const made = { print, draw, view: null };
        made.view = this.create(cx, made);
        this.blocks.set(key, made);
        added = true;
      } else if (block.print !== print) {
        block.print = print;
        block.draw = draw;
        cx.notify(block.view);
      }
    }
    for (const [key, block] of this.blocks) {
      if (this.ready.has(key)) continue;
      this.blocks.delete(key);
      block.view.release();
    }
    if (added) cx.notify();
  }

  close() {
    this.closed = true;
    for (const block of this.blocks.values()) block.view.release();
    this.blocks.clear();
  }
}
