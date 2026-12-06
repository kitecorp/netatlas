'use client';

import { useEffect, useRef, useState } from 'react';
import { spokenAfter, type Spoken } from '@/model/filter-count';

/**
 * How long the filter stays the same before its count is spoken. The search replaces its parameter after each pause of
 * 250 ms and a filter bar sends each choice, so the filter can change several times in a row; whether a screen reader
 * speaks each state of a polite region or only its last is not settled, so the region changes once, a second after the
 * last change. The rows themselves are filtered as fast as before.
 */
const SPEAK_WAIT_MS = 1000;

export interface FilterCountProps {
  /** The filter the rows were drawn for, as a string; a live refresh keeps the address, and so the key. */
  readonly filterKey: string;
  /** What the region says for the rows drawn now. */
  readonly sentence: string;
}

/**
 * A status region on the page from its first draw, empty then, so that a screen reader announces each later change of
 * its content: a region made at the moment it speaks would announce nothing. A new key replaces the span, so the same
 * sentence after another change of the filter is an addition again and is spoken again. A screen reader's reading keys
 * also meet the region as page text, so it holds words only while they are true of the rows drawn.
 */
export function FilterCount({ filterKey, sentence }: FilterCountProps) {
  const [spoken, setSpoken] = useState<Spoken>(() => spokenAfter(null, filterKey, sentence));
  // A live refresh under the same filter is worked out while rendering, so words it made untrue leave with the render
  // that made them so. spokenAfter gives the same state back when nothing changes, which ends the loop.
  if (filterKey === spoken.key) {
    const next = spokenAfter(spoken, filterKey, sentence);
    if (next !== spoken) setSpoken(next);
  }
  // The rows may change during the wait (a live refresh), so the region takes the sentence of the latest render, read
  // when the wait ends rather than when the key changed.
  const latest = useRef(sentence);
  useEffect(() => {
    latest.current = sentence;
  }, [sentence]);
  useEffect(() => {
    if (filterKey === spoken.key) return;
    const wait = setTimeout(() => setSpoken((previous) => spokenAfter(previous, filterKey, latest.current)), SPEAK_WAIT_MS);
    return () => clearTimeout(wait);
  }, [filterKey, spoken.key]);
  // While a new filter waits to be spoken, the words said for the one before are not true of the rows drawn. Taking them
  // out adds no node, so nothing is announced.
  const text = filterKey === spoken.key ? spoken.text : '';
  return (
    <p role="status" className="visually-hidden">
      <span key={spoken.key}>{text}</span>
    </p>
  );
}
