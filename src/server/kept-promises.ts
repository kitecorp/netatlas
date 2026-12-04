/**
 * The last `size` results of a computation, by key, kept as promises: a call while the computation for
 * its key runs gets that same promise, so two callers share one computation rather than starting two.
 * A computation that fails is not kept, nor one whose value `keep` turns down, so the next call tries
 * again; once more than `size` are kept, the oldest goes. With `bound`, the kept values also weigh at most
 * `bound.most` together, each weighed once it is known: the oldest go until they do, and a value that alone
 * weighs more is served and not kept.
 */
export function keptPromises<T>(
  size: number,
  keep: (value: T) => boolean = () => true,
  bound?: { readonly most: number; readonly weight: (value: T) => number },
): { get(key: string, compute: () => Promise<T>): Promise<T> } {
  const kept = new Map<string, Promise<T>>();
  const weights = new Map<string, number>();
  let total = 0;
  const remove = (key: string) => {
    kept.delete(key);
    total -= weights.get(key) ?? 0;
    weights.delete(key);
  };
  const weigh = (key: string, value: T) => {
    if (!bound) return;
    const weight = bound.weight(value);
    if (weight > bound.most) return remove(key);
    weights.set(key, weight);
    total += weight;
    for (const k of kept.keys()) {
      if (total <= bound.most) break;
      if (k !== key) remove(k);
    }
  };
  return {
    get(key, compute) {
      const found = kept.get(key);
      if (found) return found;
      const p = compute();
      kept.set(key, p);
      // Only this promise is dropped or weighed: the oldest may have gone, and another computation of the key taken its place.
      const ours = () => kept.get(key) === p;
      p.then(
        (value) => {
          if (!ours()) return;
          if (keep(value)) weigh(key, value);
          else remove(key);
        },
        () => {
          if (ours()) remove(key);
        },
      );
      if (kept.size > size) remove(kept.keys().next().value ?? '');
      return p;
    },
  };
}
