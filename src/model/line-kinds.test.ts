import { describe, expect, it } from 'vitest';
import { LINE_KINDS, linesSummary, listedKinds, showAfter, type LineKind } from './line-kinds';

type Show = Readonly<Record<LineKind, boolean>>;

/** What the map shows when it opens: every kind of line but the ones Kubescape saw. */
const DEFAULT: Show = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': true };
const ALL_ON: Show = { networkpolicy: true, cilium: true, istio: true, observed: true, 'ways-in': true };

const WITHOUT_CILIUM = listedKinds(false);
const WITH_CILIUM = listedKinds(true);

describe('the kinds of line', () => {
  it('are named in the order the menu lists them, the ways in from outside last', () =>
    expect(LINE_KINDS).toStrictEqual([
      { kind: 'networkpolicy', label: 'NetworkPolicy' },
      { kind: 'cilium', label: 'Cilium' },
      { kind: 'istio', label: 'Istio' },
      { kind: 'observed', label: 'Kubescape saw' },
      { kind: 'ways-in', label: 'Ways in' },
    ]));

  // A cluster that does not serve Cilium's kinds shows no Cilium word, the menu included.
  it('list Cilium only where the cluster serves it, and the ways in on every cluster', () =>
    expect([WITHOUT_CILIUM, WITH_CILIUM]).toStrictEqual([
      ['networkpolicy', 'istio', 'observed', 'ways-in'],
      ['networkpolicy', 'cilium', 'istio', 'observed', 'ways-in'],
    ]));
});

describe('the summary of the lines shown', () => {
  it.each<[string, Show, readonly LineKind[], string]>([
    ['the default, without Cilium', DEFAULT, WITHOUT_CILIUM, 'Lines: 3 of 4'],
    ['the default, with Cilium', DEFAULT, WITH_CILIUM, 'Lines: 4 of 5'],
    ['every kind on, without Cilium', ALL_ON, WITHOUT_CILIUM, 'Lines: 4 of 4'],
    ['every kind on, with Cilium', ALL_ON, WITH_CILIUM, 'Lines: 5 of 5'],
    // An address saved before Cilium had lines names three kinds: Cilium and the ways in are off, and the menu says so.
    [
      'an address saved before Cilium lines, on a cluster with Cilium',
      { networkpolicy: true, cilium: false, istio: true, observed: true, 'ways-in': false },
      WITH_CILIUM,
      'Lines: 3 of 5',
    ],
  ])('counts %s', (_case, show, listed, expected) => expect(linesSummary(show, listed)).toBe(expected));
});

describe('the address after one kind is switched', () => {
  it.each<[string, readonly LineKind[], LineKind, string]>([
    ['on a kind that was off', WITHOUT_CILIUM, 'observed', 'networkpolicy,istio,observed,ways-in'],
    ['off a kind that was on, with Cilium listed', WITH_CILIUM, 'cilium', 'networkpolicy,istio,ways-in'],
    ['off the first kind, leaving the others on', WITHOUT_CILIUM, 'networkpolicy', 'istio,ways-in'],
    ['off the ways in, the last kind', WITHOUT_CILIUM, 'ways-in', 'networkpolicy,istio'],
  ])('lists the kinds shown, in the menu order, after switching %s', (_case, listed, toggled, expected) => expect(showAfter(DEFAULT, listed, toggled)).toBe(expected));
});
