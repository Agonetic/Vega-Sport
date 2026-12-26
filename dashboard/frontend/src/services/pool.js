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

/** Lets the page answer. In a hidden tab a timer fires once a second at best, and a calculation of a
 * second would last a minute: a message, which is not held back, gives the turn there. */
const pause = () =>
  new Promise((next) => {
    if (!globalThis.document?.hidden) return setTimeout(next);
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      next();
    };
    port2.postMessage(null);
  });

/** Runs a generator's steps to its value, leaving the page between two slices of them. Rejects
 * once `signal` is aborted. */
export async function inSlices(steps, signal) {
  for (;;) {
    await pause();
    signal?.throwIfAborted();
    const until = performance.now() + SLICE_MS;
    while (performance.now() < until) {
      const { done, value } = steps.next();
      if (done) return value;
    }
  }
}
