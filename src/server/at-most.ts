/**
 * Runs tasks with at most `n` of them running at a time; a task beyond that waits, in the order it came,
 * for one to end. A task that fails gives its place back as one that succeeds does.
 */
export function atMost(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= n) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await task();
    } finally {
      // The place passes straight to the next waiting task, so a task arriving now cannot take it first.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
