/**
 * The last `size` results of a computation, by key, kept as promises: a call while the computation for
 * its key runs gets that same promise, so two callers share one computation rather than starting two.
 * A computation that fails is not kept, nor one whose value `keep` turns down, so the next call tries
 * again; once more than `size` are kept, the oldest goes.
 */
export function keptPromises<T>(size: number, keep: (value: T) => boolean = () => true): { get(key: string, compute: () => Promise<T>): Promise<T> } {
  const kept = new Map<string, Promise<T>>();
  return {
    get(key, compute) {
      const found = kept.get(key);
      if (found) return found;
      const p = compute();
      kept.set(key, p);
      // Only this promise is dropped: the oldest may have gone, and another computation of the key taken its place.
      const drop = () => {
        if (kept.get(key) === p) kept.delete(key);
      };
      p.then((value) => {
        if (!keep(value)) drop();
      }, drop);
      if (kept.size > size) kept.delete(kept.keys().next().value ?? '');
      return p;
    },
  };
}
