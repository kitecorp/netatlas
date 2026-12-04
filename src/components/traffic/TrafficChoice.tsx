'use client';

import { useCallback, useEffect, useState } from 'react';
import { readOpenParts } from '@/components/frame/open-parts';
import { usePushParam } from '@/components/frame/useReplaceParam';
import { escapeCloses } from '@/model/escape-order';

/** The address parameter that names the workload chosen on the Traffic map. */
const CHOSEN_PARAM = 'w';

/** What the live region says once a choice ends, so a screen reader hears that the map draws every call again. */
const EVERY_CALL = 'Showing every call.';

/** The box of a workload on the map: its link carries its id (WorkloadBox). */
const boxOf = (id: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('[data-workload]')].find((e) => e.dataset['workload'] === id);

/**
 * Clears the workload chosen on the Traffic map, keeping the rest of the address, and gives the focus to the box that was
 * chosen: Show all calls, which had it, leaves the page with the choice, and the box is where the person was. Choosing
 * a box is a step of history, so each way of clearing is one too: Back after a clear shows the choice again.
 */
export function useClearChoice(): (chosen: string) => void {
  const pushParam = usePushParam();
  return useCallback(
    (chosen: string) => {
      pushParam(CHOSEN_PARAM, undefined);
      // The map brings a box the keyboard reaches into sight itself (PolicyMap's MapMoves); a press leaves the page still.
      boxOf(chosen)?.focus({ preventScroll: true });
    },
    [pushParam],
  );
}

export interface TrafficChoiceProps {
  /** The workload chosen and drawn; absent while none is. */
  readonly chosen?: string;
  /** The sentence that says what the map shows for it. */
  readonly line?: string;
}

/**
 * The row under the Traffic map's toolbar controls that says a workload is chosen: what the map shows, and Show all
 * calls. The row is there at all times, with room for two lines of words (the stylesheet says when it grows). The
 * words, one sentence or two, are a polite live region that is always drawn, so a screen reader hears each new choice
 * and, once a choice ends, that every call is shown again; a page opened with no choice says nothing. `data-chosen-line` tells the page's Escape order that a
 * choice is open: Escape clears it after a dropdown and the drawer, and before full screen.
 */
export function TrafficChoice({ chosen, line }: TrafficChoiceProps) {
  const clear = useClearChoice();
  useEffect(() => {
    if (chosen === undefined) return;
    // In the bubble phase, as the room's own Escape: whichever runs first acts, and marks the key it used.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || escapeCloses(readOpenParts(document)) !== 'chosen') return;
      event.preventDefault();
      clear(chosen);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [chosen, clear]);
  const shown = chosen !== undefined && line !== undefined;
  // Whether a choice ended on this page: the server's render without one follows every way of clearing, Back included.
  const [wasShown, setWasShown] = useState(shown);
  const [cleared, setCleared] = useState(false);
  if (wasShown !== shown) {
    setWasShown(shown);
    setCleared(!shown);
  }
  return (
    <div className="map-choice" {...(shown ? { 'data-chosen-line': '' } : {})}>
      <p aria-live="polite">
        {/* With no choice the eye needs no sentence over a map that draws every call; the region keeps the words. */}
        {shown ? line : cleared ? <span className="visually-hidden">{EVERY_CALL}</span> : null}
      </p>
      {shown ? (
        <button type="button" className="toggle" onClick={() => clear(chosen)}>
          Show all calls
        </button>
      ) : null}
    </div>
  );
}
