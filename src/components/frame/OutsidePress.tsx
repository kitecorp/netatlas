'use client';

import { useEffect } from 'react';
import { outsidePress } from '@/model/dropdowns';
import { escapeCloses } from '@/model/escape-order';
import { openDropdowns, pressTarget, readOpenParts, summaryOf } from './open-parts';

/**
 * Closes an open dropdown when a press lands outside it, and on Escape. One listener for presses, in the capture phase
 * on the document, so it sees a press before the map does: a press on the map's empty ground only closes the dropdown,
 * and the map must not start a drag from it. One listener for Escape, which acts only when an open dropdown is the
 * first thing Escape closes (the drawer and full screen answer it themselves), and then keeps the key from them.
 */
export function OutsidePress() {
  useEffect(() => {
    // Whether the press under way was stopped: the browser still sends a touch's own events and the click that ends
    // it, and those must not reach the map either.
    let stopped = false;
    // A summary to give the focus to once the press ends, after anything the browser does with the focus on the way.
    let focusAfter: HTMLElement | null = null;
    const press = (event: PointerEvent) => {
      stopped = false;
      focusAfter = null;
      if (!(event.target instanceof Element)) return;
      for (const dropdown of openDropdowns(document)) {
        const outcome = outsidePress(pressTarget(event.target, dropdown), dropdown.contains(document.activeElement));
        if (!outcome.close) continue;
        dropdown.open = false;
        if (outcome.focusSummary) focusAfter = summaryOf(dropdown);
        if (outcome.stop) stopped = true;
      }
      focusAfter?.focus();
      // Cancelling the pointerdown also keeps the browser from sending the mousedown the map's drag starts from.
      if (stopped) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const swallow = (event: Event) => {
      if (stopped) event.stopPropagation();
    };
    const released = () => {
      focusAfter?.focus();
      focusAfter = null;
      // The click that ends the press comes before any timer, so it is still swallowed; a press that ended with no
      // click (one the browser took back, as when a touch turns into a scroll) must not leave the next click, a key's
      // included, swallowed.
      if (stopped) setTimeout(() => (stopped = false), 0);
    };
    const click = (event: MouseEvent) => {
      if (!stopped) return;
      stopped = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (escapeCloses(readOpenParts(document)) !== 'dropdown') return;
      const open = openDropdowns(document);
      const owner = open.find((d) => d.contains(document.activeElement)) ?? open[0];
      for (const dropdown of open) dropdown.open = false;
      if (owner) summaryOf(owner)?.focus();
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('touchstart', swallow, true);
    document.addEventListener('pointerup', released, true);
    document.addEventListener('pointercancel', released, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('touchstart', swallow, true);
      document.removeEventListener('pointerup', released, true);
      document.removeEventListener('pointercancel', released, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, []);
  return null;
}
