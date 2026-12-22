/** Runs `work` on every item, a few at a time. */
export async function pool(list, work, atOnce = 8) {
  const queue = [...list];
  const next = async () => {
    while (queue.length) await work(queue.shift());
  };
  await Promise.all(Array.from({ length: atOnce }, next));
}
