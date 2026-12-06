import { numberText } from './format';

/**
 * What a table counts, and what narrowed it: a filter bar or a search; null on a searched page with no search set, which
 * narrows nothing, so its sentence counts the rows and says no match.
 */
export interface FilterNoun {
  readonly one: string;
  readonly many: string;
  readonly by: 'these filters' | 'the search' | null;
}

/** What narrowed a searched page: the search while it holds text, as the pages read it, else nothing. */
export const searchedBy = (query: string): FilterNoun['by'] => (query.trim() ? 'the search' : null);

/**
 * The sentence after a filter: the table's own empty sentence for 0 rows, else the count. A count that may be short says
 * `or more`; a search that may have missed rows and left none passes no empty sentence, since "no match" would then be a
 * claim netatlas cannot make.
 */
export function countSentence(rows: number, noun: FilterNoun, more: boolean, empty: string | null): string {
  if (rows === 0 && empty !== null) return empty;
  const single = rows === 1 && !more;
  const match = noun.by === null ? '' : ` ${single ? 'matches' : 'match'} ${noun.by}`;
  return `${numberText(rows)}${more ? ' or more' : ''} ${single ? noun.one : noun.many}${match}.`;
}

/**
 * The sentence of one of the six filtered tables. Its empty sentence that says no row matches is a claim netatlas cannot
 * make while the count may be short, so it gives way to `0 or more`; an empty sentence that gives a reason holds either
 * way and stays.
 */
export function tableSentence(rows: number, noun: FilterNoun, more: boolean, empty: string): string {
  return countSentence(rows, noun, more, more && empty === `No ${noun.one} matches these filters.` ? null : empty);
}

/**
 * A no-break space, which a screen reader reads as nothing. VoiceOver may drop a message equal to the one before it, so
 * a sentence equal to the text sent last carries one at its end, and none the time after.
 */
const GUARD = '\u00a0';

/** What the filter region holds: the text for the filter it was worked out for, and the exact text sent last. */
export interface Spoken {
  readonly key: string;
  readonly text: string;
  /** The text sent last, with its guard when it carried one; kept while the region is emptied. */
  readonly last: string;
}

/** The sentence a region's text says, without the guard it may carry. */
const unguarded = (text: string): string => (text.endsWith(GUARD) ? text.slice(0, -GUARD.length) : text);

/**
 * What the region holds after a render: nothing on the first draw, the sentence when the filter changed. The first draw
 * already shows the rows, and a live refresh keeps the address and so the key: neither is a choice the person made, so
 * neither is spoken. A refresh that changes the sentence under the same key empties the region, since a reading key
 * would meet its words as page text after they stopped being true; emptying adds no node, so nothing is announced.
 */
export function spokenAfter(previous: Spoken | null, key: string, sentence: string): Spoken {
  if (previous === null) return { key, text: '', last: '' };
  if (previous.key === key) return previous.text === '' || unguarded(previous.text) === sentence ? previous : { key, text: '', last: previous.last };
  const text = previous.last === sentence ? `${sentence}${GUARD}` : sentence;
  return { key, text, last: text };
}

/** One note as a page draws it: its words, and what it is about, which stays while a count in its words changes. */
export interface Note {
  readonly id: string;
  readonly text: string;
}

/** The ids of the notes a page has shown, the words spoken by the last change, and how many changes spoke. */
export interface NotesHeard {
  readonly heard: readonly string[];
  readonly spoken: readonly string[];
  readonly round: number;
}

/**
 * Notes never seen on this page are spoken once; the first draw only records them. A note is known by its id, so one
 * whose count changes is not spoken again, and what is kept grows only with the kinds of note and what each is about.
 * `heard` keeps every id seen, so a note that leaves on a refresh and comes back on a later one is not spoken twice.
 * Words spoken that are no longer drawn are taken out of the region, which adds no node, so nothing is announced. A
 * refresh that changes nothing gives the previous state back as it is, so the region's node stays.
 */
export function notesAfter(previous: NotesHeard | null, notes: readonly Note[]): NotesHeard {
  const ids = [...new Set(notes.map((n) => n.id))];
  if (previous === null) return { heard: ids, spoken: [], round: 0 };
  const fresh = ids.filter((id) => !previous.heard.includes(id));
  if (fresh.length > 0) {
    const texts = fresh.map((id) => notes.find((n) => n.id === id)?.text ?? '');
    return { heard: [...previous.heard, ...fresh], spoken: texts, round: previous.round + 1 };
  }
  const drawn = new Set(notes.map((n) => n.text));
  return previous.spoken.every((t) => drawn.has(t)) ? previous : { heard: previous.heard, spoken: [], round: previous.round };
}
