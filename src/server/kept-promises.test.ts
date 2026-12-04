import { describe, expect, it } from 'vitest';
import { keptPromises } from './kept-promises';

/** A bound of 10 on the kept values, each weighing its own number. */
const TEN = { most: 10, weight: (value: number) => value };

/**
 * The keys computed, in order, and the values given, when the keys are asked for one after the other, each computing
 * its number in `values`. `size` is the count of kept values; `bound` what they may weigh together.
 */
async function asked(keys: readonly string[], values: Readonly<Record<string, number>>, size: number, bound?: typeof TEN): Promise<{ computed: string[]; given: number[] }> {
  const computed: string[] = [];
  const given: number[] = [];
  const kept = keptPromises<number>(size, undefined, bound);
  for (const key of keys) {
    given.push(
      await kept.get(key, async () => {
        computed.push(key);
        return values[key] ?? 0;
      }),
    );
  }
  return { computed, given };
}

describe('kept values that weigh at most a bound together', () => {
  it.each<[string, readonly string[], Readonly<Record<string, number>>, { computed: string[]; given: number[] }]>([
    // 4 and 6 weigh 10, which the bound allows.
    ['values within the bound are kept', ['a', 'b', 'a', 'b'], { a: 4, b: 6 }, { computed: ['a', 'b'], given: [4, 6, 4, 6] }],
    // c's 3 would make 13, so a, the oldest, goes; b and c stay.
    ['the oldest goes when a new value would pass the bound', ['a', 'b', 'c', 'b', 'c', 'a'], { a: 4, b: 6, c: 3 }, { computed: ['a', 'b', 'c', 'a'], given: [4, 6, 3, 6, 3, 4] }],
    // c's 9 would make 17: a goes, 13 is still too much, so b goes too.
    ['the oldest go until the rest fit', ['a', 'b', 'c', 'c', 'b'], { a: 4, b: 4, c: 9 }, { computed: ['a', 'b', 'c', 'b'], given: [4, 4, 9, 9, 4] }],
    // a's 11 alone passes the bound: it is given each time, and b, kept before it, stays.
    ['a value that alone passes the bound is given and not kept', ['b', 'a', 'b', 'a'], { a: 11, b: 4 }, { computed: ['b', 'a', 'a'], given: [4, 11, 4, 11] }],
  ])('%s', async (_name, keys, values, expected) => expect(await asked(keys, values, 16, TEN)).toStrictEqual(expected));
});

// The layouts and the other details keep their values by count alone, whatever the values hold.
describe('kept values with no bound on their weight', () => {
  it.each<[string, readonly string[], number, { computed: string[]; given: number[] }]>([
    ['a value of any size is kept', ['a', 'a'], 16, { computed: ['a'], given: [1_000_000, 1_000_000] }],
    ['the oldest goes once more than the count are kept', ['a', 'b', 'c', 'b', 'a'], 2, { computed: ['a', 'b', 'c', 'a'], given: [1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000] }],
  ])('%s', async (_name, keys, size, expected) => expect(await asked(keys, { a: 1_000_000, b: 1_000_000, c: 1_000_000 }, size)).toStrictEqual(expected));
});
