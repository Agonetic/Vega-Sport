/**
 * Hard wall-clock deadline for server-side SSR/ISR bootstraps.
 *
 * Next.js's patched `fetch(..., { next: { revalidate } })` strips `signal` during stale
 * Data Cache revalidation (`patch-fetch.js`) and can hold incremental-cache locks while waiting
 * on slow upstreams. Racing the entire bootstrap against an outer timer guarantees SSR/ISR
 * pages never hang past their latency budget.
 *
 * `graceMs`: the time left to the work once its signal is aborted, to finish with the answers kept from an earlier
 * making of the page (page-read.js). Work that has none fails at once, and does not wait for it.
 */
export async function runWithDeadline(
  work,
  timeoutMs,
  fallback = null,
  { graceMs = 0 } = {},
) {
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) {
    return work(undefined);
  }
  const controller = new AbortController();
  let timer = null;
  const deadline = new Promise((resolve) => {
    const giveUp = () => resolve({ timedOut: true, value: fallback });
    timer = setTimeout(() => {
      try {
        controller.abort(
          new DOMException("Bootstrap deadline exceeded", "TimeoutError"),
        );
      } catch {}
      if (!graceMs) return giveUp();
      timer = setTimeout(giveUp, graceMs);
      timer.unref?.();
    }, timeoutMs);
    timer.unref?.();
  });
  const task = Promise.resolve()
    .then(() => work(controller.signal))
    .then((value) => ({ timedOut: false, value }))
    .catch((error) => {
      if (controller.signal.aborted) return { timedOut: true, value: fallback };
      throw error;
    });
  try {
    const outcome = await Promise.race([task, deadline]);
    return outcome.value;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
