// Background lookups asked for while rendering. Starting a process stalls the app for a few ms, so
// one per row inside a render runs into Herdr's ~50 ms limit ("interrupted"). The queue starts
// nothing during the call: each lane (one per machine) begins on a timer and runs one job at a time.
export class LookupQueue {
  constructor() {
    this.lanes = new Map();
    this.pending = new Set();
  }

  has(key) {
    return this.pending.has(key);
  }

  /** Queues `job(cx)` once per key until it has finished. */
  add(cx, lane, key, job) {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    const waiting = this.lanes.get(lane);
    if (waiting) {
      waiting.push([key, job]);
      return;
    }
    this.lanes.set(lane, [[key, job]]);
    cx.timer.after(0, (timerCx) => {
      timerCx.spawn((laneCx) => this.drain(laneCx, lane));
    });
  }

  async drain(cx, lane) {
    const jobs = this.lanes.get(lane);
    while (jobs.length > 0) {
      const [key, job] = jobs.shift();
      try {
        await job(cx);
      } catch {
        // One failed lookup must not hold up the rest of its lane.
      } finally {
        this.pending.delete(key);
      }
    }
    this.lanes.delete(lane);
  }
}
