'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { afterSignIn } from '@/model/sign-in';
import { NO_ANSWER, reasonIn, useWhere, whereInBrowser } from './sending';

const JSON_BODY = { 'Content-Type': 'application/json' } as const;

const NEEDS_HTTPS = 'Signing in needs https, or http://localhost through kubectl port-forward.';
const COOKIE_DROPPED = "Your browser did not keep netatlas's sign-in cookie. Open netatlas on http://localhost, or over https.";

type Outcome = { readonly go: true } | { readonly go: false; readonly message: string; readonly retype: boolean };

/**
 * Signs in, then asks GET /api/clusters with the cookie the 204 set: a 401 there means the browser did not keep it,
 * which the page says rather than ask for the password again with no reason.
 */
async function signIn(username: string, password: string): Promise<Outcome> {
  try {
    const answer = await fetch('/api/session', { method: 'POST', headers: JSON_BODY, body: JSON.stringify({ username, password }) });
    if (answer.status !== 204) return { go: false, message: await reasonIn(answer), retype: answer.status === 401 };
    const clusters = await fetch('/api/clusters', { cache: 'no-store' });
    return afterSignIn(clusters.status) === 'go' ? { go: true } : { go: false, message: COOKIE_DROPPED, retype: false };
  } catch {
    return { go: false, message: NO_ANSWER, retype: false };
  }
}

/**
 * The sign-in form. The fields are a real form with the autocomplete names a password manager fills, and are read
 * from the form when it is sent, so a value put in by a manager or a script is the value sent. The password leaves the
 * browser only where canSendPassword allows it. Sign in stays off until the page runs in the browser, and Enter in a
 * field then sends nothing either: HTML's implicit submission skips a form whose default button is disabled.
 */
export function SignInForm() {
  const where = useWhere();
  const [message, setMessage] = useState<string | null>(null);
  // Each try mounts the message anew, so a screen reader reads it again when the same words come back.
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const passwordField = useRef<HTMLInputElement>(null);

  // A person already signed in goes on to the overview. Asked from the page, not when the server renders it: the cookie
  // is SameSite=Strict, so a link from another site arrives without it, while this request from the page carries it.
  // When netatlas does not answer, the form stays, which is what a person without a session sees too.
  useEffect(() => {
    const stop = new AbortController();
    fetch('/api/clusters', { cache: 'no-store', signal: stop.signal })
      .then((answer) => {
        if (answer.status === 200) window.location.replace('/');
      })
      .catch(() => undefined);
    return () => stop.abort();
  }, []);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    setAttempt((n) => n + 1);
    if (whereInBrowser() === 'kept') {
      setMessage(NEEDS_HTTPS);
      return;
    }
    const form = new FormData(event.currentTarget);
    busy.current = true;
    setSending(true);
    setMessage(null);
    const outcome = await signIn(String(form.get('username') ?? ''), String(form.get('password') ?? ''));
    if (outcome.go) {
      // Stays busy while the overview loads. replace: Back from the overview then skips the sign-in page.
      window.location.replace('/');
      return;
    }
    busy.current = false;
    setSending(false);
    setMessage(outcome.message);
    if (outcome.retype) {
      passwordField.current?.focus();
      passwordField.current?.select();
    }
  };

  const shown = message ?? (where === 'kept' ? NEEDS_HTTPS : null);
  return (
    // method="post" is the second guard: should a browser send the form itself, the password goes in a body, never in
    // the address, as a GET's would.
    <form className="sign-in-form" method="post" onSubmit={onSubmit}>
      <label className="field">
        <b>Username</b>
        <input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
      </label>
      <label className="field">
        <b>Password</b>
        <input ref={passwordField} name="password" type="password" autoComplete="current-password" required />
      </label>
      {shown ? (
        <div key={attempt} role="alert" className="note note-warn">
          {shown}
        </div>
      ) : null}
      <button type="submit" className="button button-primary" disabled={where === 'server'}>
        {sending ? 'Signing in' : 'Sign in'}
      </button>
    </form>
  );
}
