'use client';

import { useRef } from 'react';

/** The proxy's own sign-out: it clears its cookie and sends the browser to /, where the proxy shows its sign-in. */
const PROXY_SIGN_OUT = '/oauth2/sign_out';

/**
 * Signs out: DELETE /api/session ends the session and clears the cookie, then the sign-in page opens. A button, not a
 * link, because it changes state on the server. When the DELETE did not reach netatlas the sign-in page still opens:
 * it asks GET /api/clusters first and sends a session that is still live back to the overview, so the person sees it.
 * `proxy` is set with login.type proxy, where netatlas holds no session and the proxy in its pod signs the person
 * out: the button goes straight to its sign-out, with no address to return to and no token in the URL.
 */
export function SignOut({ proxy }: { proxy: boolean }) {
  const sending = useRef(false);
  const signOut = async () => {
    if (sending.current) return;
    sending.current = true;
    // replace: Back from the page that opens then skips the page the person signed out of.
    if (proxy) {
      window.location.replace(PROXY_SIGN_OUT);
      return;
    }
    await fetch('/api/session', { method: 'DELETE' }).catch(() => undefined);
    window.location.replace('/sign-in');
  };
  return (
    // A folded menu shows the door alone, so its words are its tooltip too.
    <button type="button" className="nav-link nav-sign-out" onClick={signOut} title="Sign out">
      {/* A door with an arrow leaving it. */}
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="icon-stroke">
        <path d="M6.5 2.25 H3.75 A1.5 1.5 0 0 0 2.25 3.75 V12.25 A1.5 1.5 0 0 0 3.75 13.75 H6.5 M10.5 5 L13.75 8 L10.5 11 M13.75 8 H6.25" />
      </svg>
      <span className="nav-text">Sign out</span>
    </button>
  );
}
