/** Runs `work` on every item, a few at a time. */
export async function pool(list, work, atOnce = 8) {
  const queue = [...list];
  const next = async () => {
    while (queue.length) await work(queue.shift());
  };
  await Promise.all(Array.from({ length: atOnce }, next));
}

/** How long (ms) a calculation in steps holds the page before letting it answer. */
const SLICE_MS = 20;

/** Runs a generator's steps to its value, leaving the page between two slices of them. Rejects
 * once `signal` is aborted. */
export async function inSlices(steps, signal) {
  for (;;) {
    await new Promise((next) => setTimeout(next));
    signal?.throwIfAborted();
    const until = performance.now() + SLICE_MS;
    while (performance.now() < until) {
      const { done, value } = steps.next();
      if (done) return value;
    }
  }
}
