'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A heading that takes the focus when it first appears, so someone who chose a workload on the map
 * lands on what it opened. Later renders from the change stream keep it mounted and leave the focus be.
 *
 * It does not take the focus inside a closed drawer. A panel comes with the page some time after the press that asked
 * for it, and the person may have closed the drawer by then: the drawer stays on screen for its slide out and is then
 * hidden, which would drop the focus to the page's start and take it from wherever the close had put it. The drawer
 * says on the page whether it is open, and React writes that to the page before it runs this effect, also when the close
 * and the panel come in the same render, so the heading reads the state the person sees.
 */
export function FocusHeading({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const title = heading.current;
    if (title && !title.closest('[data-drawer="closed"]')) title.focus();
  }, []);
  return (
    <h2 ref={heading} id={id} className={className} tabIndex={-1}>
      {children}
    </h2>
  );
}
