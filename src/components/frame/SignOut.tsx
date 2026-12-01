'use client';

import { useRef } from 'react';

/**
 * Signs out: DELETE /api/session ends the session and clears the cookie, then the sign-in page opens. A button, not a
 * link, because it changes state on the server. When the DELETE did not reach netatlas the sign-in page still opens:
 * it asks GET /api/clusters first and sends a session that is still live back to the overview, so the person sees it.
 */
export function SignOut() {
  const sending = useRef(false);
  const signOut = async () => {
    if (sending.current) return;
    sending.current = true;
    await fetch('/api/session', { method: 'DELETE' }).catch(() => undefined);
    // replace: Back from the sign-in page then skips the page the person signed out of.
    window.location.replace('/sign-in');
  };
  return (
    <button type="button" className="nav-link nav-sign-out" onClick={signOut}>
      {/* A door with an arrow leaving it. */}
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="icon-stroke">
        <path d="M6.5 2.25 H3.75 A1.5 1.5 0 0 0 2.25 3.75 V12.25 A1.5 1.5 0 0 0 3.75 13.75 H6.5 M10.5 5 L13.75 8 L10.5 11 M13.75 8 H6.25" />
      </svg>
      Sign out
    </button>
  );
}
