/**
 * Run a task for every item, keeping at most `limit` tasks in flight
 */
export async function forEachConcurrently<T>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await task(item);
    }
  };

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
