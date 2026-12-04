'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { summaryOf } from './open-parts';

export interface StayLinkProps {
  readonly href: string;
  readonly current: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * A dropdown's choice that changes only the page's address and keeps the page: the router renders it again where it
 * is, so full screen, the drawer and the map's view stay, and the page does not jump to its top. The dropdown closes
 * and gives the focus back to its summary, as Escape does, so the keyboard goes on from where the person was. Without
 * scripts it is a plain link. No prefetch: rendering the page for a choice asks its data source for that choice, and a
 * list opened for a look must not ask for every one of them.
 */
export function StayLink({ href, current, className, children }: StayLinkProps) {
  return (
    <Link
      href={href}
      scroll={false}
      prefetch={false}
      aria-current={current ? 'page' : undefined}
      {...(className ? { className } : {})}
      onClick={(event) => {
        // A press that opens a new tab or window leaves this page, and its dropdown, as they are.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const dropdown = event.currentTarget.closest('details');
        if (!dropdown) return;
        dropdown.open = false;
        summaryOf(dropdown)?.focus();
      }}
    >
      {children}
    </Link>
  );
}
