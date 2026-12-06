import { describe, expect, it } from 'vitest';
import { EMPTY_UNREAD, NO_MATCH } from './alerts-page';
import { exposureFilter, exposureView } from './exposure-page';
import { countSentence, notesAfter, searchedBy, spokenAfter, tableSentence, type FilterNoun, type Note, type NotesHeard, type Spoken } from './filter-count';
import { waysIn } from './fixtures/exposure';
import { INGRESSES_REFUSED_LINE, snapshotOf, STOREFRONT_INGRESS, STOREFRONT_RESOURCES } from './fixtures/exposure-pages';

// What a screen reader hears after a table is filtered: how many rows are left, and never a count that may be short
// without saying so.

const ALERT: FilterNoun = { one: 'alert', many: 'alerts', by: 'these filters' };
const WAY_IN: FilterNoun = { one: 'way in', many: 'ways in', by: 'these filters' };
const NONE = 'No alert matches these filters.';

describe('the sentence after a filter on the six tables', () => {
  // The table's own sentence decides its words when no row is left, with or without `more`.
  it.each<[string, number, boolean, string]>([
    ['no row left', 0, false, NONE],
    ['no row left, and some may have been missed', 0, true, NONE],
    ['one row left', 1, false, '1 alert matches these filters.'],
    ['two thousand rows left, with a comma', 2000, false, '2,000 alerts match these filters.'],
    ['one row left that may be short', 1, true, '1 or more alerts match these filters.'],
  ])('%s', (_case, rows, more, expected) => {
    expect(countSentence(rows, ALERT, more, NONE)).toBe(expected);
  });

  it('says a noun of two words in the plural', () => {
    expect(countSentence(3, WAY_IN, true, 'No way in matches these filters.')).toBe('3 or more ways in match these filters.');
  });

  it('says one way in with the singular and a verb that agrees', () => {
    expect(countSentence(1, WAY_IN, false, 'No way in matches these filters.')).toBe('1 way in matches these filters.');
  });
});

describe('the sentence after a search on the Overview, Policies and Outbound pages', () => {
  const DESTINATION: FilterNoun = { one: 'destination', many: 'destinations', by: 'the search' };
  const CLUSTER: FilterNoun = { one: 'cluster', many: 'clusters', by: 'the search' };
  const POLICY: FilterNoun = { one: 'policy', many: 'policies', by: 'the search' };
  const SUGGESTION: FilterNoun = { one: 'suggestion of Kubescape', many: 'suggestions of Kubescape', by: 'the search' };

  it('a destination left by the search', () => {
    expect(countSentence(1, DESTINATION, false, 'No destination matches the search.')).toBe('1 destination matches the search.');
  });

  // A cluster netatlas has not read may hold a match, so no row left is not "none".
  it('a search that may have missed a cluster and left none', () => {
    expect(countSentence(0, CLUSTER, true, null)).toBe('0 or more clusters match the search.');
  });

  it('a search that left no cluster and missed none', () => {
    expect(countSentence(0, CLUSTER, false, 'No cluster matches the search.')).toBe('No cluster matches the search.');
  });

  it('two policies that may be more', () => {
    expect(countSentence(2, POLICY, true, null)).toBe('2 or more policies match the search.');
  });

  // The suggestions are the records netatlas holds, so their sentence never says `or more`.
  it('two suggestions of Kubescape', () => {
    expect(countSentence(2, SUGGESTION, false, '')).toBe('2 suggestions of Kubescape match the search.');
  });

  it('one policy that may be short', () => {
    expect(countSentence(1, POLICY, true, null)).toBe('1 or more policies match the search.');
  });
});

// With no search set a page filters nothing, so the sentence counts what it lists and does not say it matches anything.
describe('the sentence on a searched page while no search is set', () => {
  const CLUSTER: FilterNoun = { one: 'cluster', many: 'clusters', by: null };
  const NO_CLUSTER = 'netatlas reads no cluster yet.';

  it('one cluster', () => {
    expect(countSentence(1, CLUSTER, false, NO_CLUSTER)).toBe('1 cluster.');
  });

  it('five clusters', () => {
    expect(countSentence(5, CLUSTER, false, NO_CLUSTER)).toBe('5 clusters.');
  });

  it('five destinations that may be more', () => {
    expect(countSentence(5, { one: 'destination', many: 'destinations', by: null }, true, null)).toBe('5 or more destinations.');
  });

  it('no policy that may be more', () => {
    expect(countSentence(0, { one: 'policy', many: 'policies', by: null }, true, null)).toBe('0 or more policies.');
  });

  it('no cluster, in the empty sentence of the table', () => {
    expect(countSentence(0, CLUSTER, false, NO_CLUSTER)).toBe(NO_CLUSTER);
  });

  it('two suggestions of Kubescape', () => {
    expect(countSentence(2, { one: 'suggestion of Kubescape', many: 'suggestions of Kubescape', by: null }, false, '')).toBe('2 suggestions of Kubescape.');
  });
});

// A page names its search in the sentence only while the search holds text.
describe('what a searched page says narrowed it', () => {
  it.each<[string, string, FilterNoun['by']]>([
    ['an empty search', '', null],
    ['a search of spaces only', '   ', null],
    ['a search with text and spaces around it', '  cart ', 'the search'],
  ])('%s', (_case, query, expected) => {
    expect(searchedBy(query)).toBe(expected);
  });
});

// The six filtered tables each have an empty sentence. One that says no row matches is a claim netatlas cannot make while
// the count may be short, so it gives way to `0 or more`; one that gives a reason says what holds either way.
describe('the sentence of a filtered table whose count may be short', () => {
  const WAY_IN: FilterNoun = { one: 'way in', many: 'ways in', by: 'these filters' };
  const STOREFRONT = snapshotOf(STOREFRONT_RESOURCES);
  /** What the Exposure table says when its filters leave no way in, and what it says for a cluster with none. */
  const exposureEmpty = (ways: ReturnType<typeof waysIn>, params: Record<string, string>): string => exposureView(STOREFRONT, ways, exposureFilter(params)).empty ?? '';

  it('an alert table that left none, with a note that something was not read', () => {
    expect(tableSentence(0, ALERT, true, NO_MATCH)).toBe('0 or more alerts match these filters.');
  });

  it('an alert table that left none, with nothing unread', () => {
    expect(tableSentence(0, ALERT, false, NO_MATCH)).toBe(NO_MATCH);
  });

  it('an alert table that left some, with a note that something was not read', () => {
    expect(tableSentence(3, ALERT, true, NO_MATCH)).toBe('3 or more alerts match these filters.');
  });

  it('an Exposure table that left no way in, with Ingresses not read', () => {
    const ways = waysIn([STOREFRONT_INGRESS], { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true });
    expect(tableSentence(0, WAY_IN, true, exposureEmpty(ways, { q: 'nothing-here' }))).toBe('0 or more ways in match these filters.');
  });

  it('an Exposure table that left no way in, with every kind read', () => {
    const empty = exposureEmpty(waysIn([STOREFRONT_INGRESS]), { q: 'nothing-here' });
    expect(tableSentence(0, WAY_IN, false, empty)).toBe(empty);
  });

  // A reason says why the table is empty whatever the filters, so it stays while the count may be short.
  it('the Exposure sentence that gives a reason stays', () => {
    const ways = waysIn([], { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true });
    const reason = exposureEmpty(ways, {});
    expect([reason, tableSentence(0, WAY_IN, true, reason)]).toStrictEqual([reason, reason]);
  });

  it('the Alerts sentence of no node agent log read stays', () => {
    expect(tableSentence(0, ALERT, true, EMPTY_UNREAD)).toBe(EMPTY_UNREAD);
  });

  it('a count of rows is the count whatever the empty sentence', () => {
    expect(tableSentence(2000, ALERT, false, NO_MATCH)).toBe('2,000 alerts match these filters.');
  });
});

describe('what the live region holds after a render', () => {
  const spoken = (key: string, text: string, last: string): Spoken => ({ key, text, last });
  const NBSP = '\u00a0';

  // The first draw speaks nothing: the page already holds the rows.
  it('nothing on the first draw', () => {
    expect(spokenAfter(null, 'k1', 'S')).toStrictEqual<Spoken>(spoken('k1', '', ''));
  });

  // A live refresh keeps the address, so the key stays and nothing new is spoken.
  it('nothing new while the filter stays the same and the region is empty', () => {
    const empty = spoken('k1', '', '');
    expect(spokenAfter(empty, 'k1', 'T')).toBe(empty);
  });

  it('the sentence once the filter changed', () => {
    expect(spokenAfter(spoken('k1', '', ''), 'k2', 'S')).toStrictEqual<Spoken>(spoken('k2', 'S', 'S'));
  });

  // A screen reader's reading keys meet the region as page text, so words that stopped being true must go; the exact text
  // spoken last is kept, to tell a repeat.
  it('empties the region when a refresh changes the sentence under the same filter, and keeps the sentence spoken last', () => {
    expect(spokenAfter(spoken('k2', 'S', 'S'), 'k2', 'T')).toStrictEqual<Spoken>(spoken('k2', '', 'S'));
  });

  it('keeps the same object while the sentence spoken is still the sentence', () => {
    const state = spoken('k2', 'S', 'S');
    expect(spokenAfter(state, 'k2', 'S')).toBe(state);
  });

  it('keeps an emptied region empty through later refreshes that change the sentence again', () => {
    const emptied = spoken('k2', '', 'S');
    expect(spokenAfter(emptied, 'k2', 'U')).toBe(emptied);
  });

  // Two filters in a row that leave the same count: VoiceOver may drop a message equal to the last one, so the second
  // carries a no-break space, which it reads as nothing.
  it('a trailing no-break space on the same sentence after another change of the filter', () => {
    expect(spokenAfter(spoken('k2', 'S', 'S'), 'k3', 'S')).toStrictEqual<Spoken>(spoken('k3', `S${NBSP}`, `S${NBSP}`));
  });

  it('none on the third time, so the guard alternates', () => {
    expect(spokenAfter(spoken('k3', `S${NBSP}`, `S${NBSP}`), 'k4', 'S')).toStrictEqual<Spoken>(spoken('k4', 'S', 'S'));
  });

  it('a trailing space again on the fourth time', () => {
    expect(spokenAfter(spoken('k4', 'S', 'S'), 'k5', 'S')).toStrictEqual<Spoken>(spoken('k5', `S${NBSP}`, `S${NBSP}`));
  });

  it('keeps the same object while the sentence spoken with its guard is still the sentence', () => {
    const state = spoken('k3', `S${NBSP}`, `S${NBSP}`);
    expect(spokenAfter(state, 'k3', 'S')).toBe(state);
  });

  it('another sentence after a guarded one carries no guard', () => {
    expect(spokenAfter(spoken('k3', `S${NBSP}`, `S${NBSP}`), 'k4', 'T')).toStrictEqual<Spoken>(spoken('k4', 'T', 'T'));
  });

  // The region was emptied by a refresh, so what it held is gone, but the reader's last message was still that sentence.
  it('the same sentence again after it was spoken and emptied by a refresh carries the no-break space', () => {
    const emptied = spokenAfter(spoken('k2', 'S', 'S'), 'k2', 'T');
    expect(spokenAfter(emptied, 'k3', 'S')).toStrictEqual<Spoken>(spoken('k3', `S${NBSP}`, `S${NBSP}`));
  });

  // What is sent never has the bytes of what was sent last, emptied in between or not.
  it('the same sentence plain after it was spoken with the no-break space and emptied by a refresh', () => {
    const emptied = spokenAfter(spoken('k3', `S${NBSP}`, `S${NBSP}`), 'k3', 'T');
    expect([emptied, spokenAfter(emptied, 'k4', 'S')]).toStrictEqual<Spoken[]>([spoken('k3', '', `S${NBSP}`), spoken('k4', 'S', 'S')]);
  });

  it('another sentence after an emptied region carries no guard', () => {
    expect(spokenAfter(spoken('k2', '', 'S'), 'k3', 'T')).toStrictEqual<Spoken>(spoken('k3', 'T', 'T'));
  });
});

describe('the Alerts notes that appear after the first draw', () => {
  const note = (id: string, text: string): Note => ({ id, text });
  const A = note('a', 'A');
  const B = note('b', 'B');
  const C = note('c', 'C');

  it('the first draw only records the notes by their ids', () => {
    expect(notesAfter(null, [A])).toStrictEqual<NotesHeard>({ heard: ['a'], spoken: [], round: 0 });
  });

  // Two notes in one refresh are one update.
  it('speaks two new notes of one refresh together, once', () => {
    expect(notesAfter({ heard: ['a'], spoken: [], round: 0 }, [A, B, C])).toStrictEqual<NotesHeard>({ heard: ['a', 'b', 'c'], spoken: ['B', 'C'], round: 1 });
  });

  // A refresh with nothing new leaves the region's node as it was.
  it('gives the same object back when a refresh brings no new note', () => {
    const state: NotesHeard = { heard: ['a', 'b', 'c'], spoken: ['B', 'C'], round: 1 };
    expect(notesAfter(state, [A, B, C])).toBe(state);
  });

  // A note that leaves and comes back was heard already.
  it('does not speak a note again that left and came back', () => {
    const state: NotesHeard = { heard: ['a', 'b'], spoken: [], round: 0 };
    const left = notesAfter(state, [A]);
    expect([left, notesAfter(left, [A, B])]).toStrictEqual([state, state]);
  });

  it('speaks only the note that is new when an old one is still shown', () => {
    expect(notesAfter({ heard: ['a', 'b'], spoken: ['B'], round: 1 }, [A, B, C])).toStrictEqual<NotesHeard>({ heard: ['a', 'b', 'c'], spoken: ['C'], round: 2 });
  });

  // A note whose words carry a count is one note: a count that changes is not spoken again.
  it('does not speak a note again whose count changed, when it was not spoken before', () => {
    const state: NotesHeard = { heard: ['skipped'], spoken: [], round: 0 };
    expect(notesAfter(state, [note('skipped', 'netatlas may have skipped part of the log of node-3 3 times: one second of it filled the 4 MiB netatlas reads at once.')])).toBe(state);
  });

  it('does not speak a note again whose count changed after it was spoken, and empties the region of the old count', () => {
    const state: NotesHeard = { heard: ['a', 'skipped'], spoken: ['netatlas may have skipped part of the log of node-3 once: one second of it filled the 4 MiB netatlas reads at once.'], round: 1 };
    expect(notesAfter(state, [A, note('skipped', 'netatlas may have skipped part of the log of node-3 2 times: one second of it filled the 4 MiB netatlas reads at once.')])).toStrictEqual<NotesHeard>({ heard: ['a', 'skipped'], spoken: [], round: 1 });
  });

  // The region is page text, so a spoken note that is no longer drawn must go, with no new node: nothing is announced.
  it('empties the region when a note it spoke is no longer drawn', () => {
    expect(notesAfter({ heard: ['a', 'b'], spoken: ['B'], round: 1 }, [A])).toStrictEqual<NotesHeard>({ heard: ['a', 'b'], spoken: [], round: 1 });
  });

  it('keeps what was spoken while every note it spoke is still drawn', () => {
    const state: NotesHeard = { heard: ['a', 'b', 'c'], spoken: ['B', 'C'], round: 1 };
    expect(notesAfter(state, [B, C])).toBe(state);
  });

  it('speaks a new note and drops the words of one that left in the same refresh', () => {
    expect(notesAfter({ heard: ['a', 'b'], spoken: ['B'], round: 1 }, [A, C])).toStrictEqual<NotesHeard>({ heard: ['a', 'b', 'c'], spoken: ['C'], round: 2 });
  });

  // Each poll that reads another line it cannot read changes the count of one note, for as long as the page stays open.
  it('keeps one id for one note through 1,440 changes of its count', () => {
    const start = notesAfter(null, [note('unread-lines', 'netatlas could not read 1 alert line.')]);
    const end = Array.from({ length: 1440 }, (_, i) => i + 2).reduce((state, n) => notesAfter(state, [note('unread-lines', `netatlas could not read ${n} alert lines.`)]), start);
    expect(end.heard).toStrictEqual(['unread-lines']);
  });
});
