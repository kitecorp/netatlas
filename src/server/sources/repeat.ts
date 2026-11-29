import { messageOf } from '../message-of';

/**
 * Runs `run` at once, and again `every` ms after each run ends, so a cluster slower than the interval
 * never gets two runs at once. `stop` aborts the run in flight through its signal, cancels the next one
 * and resolves once the run in flight has ended. A run that throws (a listener of the sink) is logged and
 * the next one still comes: the polling never ends by itself, so its source never reports itself lost.
 */
export function repeatAfter(every: number, run: (signal: AbortSignal) => Promise<void>): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let controller = new AbortController();
  let running: Promise<void> = Promise.resolve();

  function once() {
    controller = new AbortController();
    const { signal } = controller;
    // async, so a run that throws before its first await is caught like one that rejects.
    running = (async () => run(signal))()
      .catch((err: unknown) => console.warn(`netatlas: a poll failed: ${messageOf(err)}`))
      .then(() => {
        if (stopped) return;
        timer = setTimeout(once, every);
        timer.unref();
      });
  }

  once();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
      await running;
    },
  };
}
