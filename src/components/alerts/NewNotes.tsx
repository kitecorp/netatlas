'use client';

import { useState } from 'react';
import { notesAfter, type Note } from '@/model/filter-count';

/**
 * A status region right after the Alerts notes, on the page from its first draw and empty then, that says each note a
 * live refresh adds, once. A refresh draws a new note but moves no focus, so without it a screen reader would not hear
 * it. The notes of one refresh are one update, and a new round replaces the span, so a later note is an addition. A
 * note is known by what it is about, so a count in its words that changes is not spoken again, and words spoken that are
 * no longer drawn leave the region, since a reading key would meet them as page text.
 */
export function NewNotes({ notes }: { notes: readonly Note[] }) {
  const [heard, setHeard] = useState(() => notesAfter(null, notes));
  // Worked out while rendering, from the notes of the render before, so the update lands with the notes it speaks.
  // notesAfter gives the same state back when nothing changed, which ends the loop.
  const next = notesAfter(heard, notes);
  if (next !== heard) setHeard(next);
  return (
    <p role="status" className="visually-hidden">
      <span key={next.round}>{next.spoken.join(' ')}</span>
    </p>
  );
}
