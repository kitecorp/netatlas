import { useSyncExternalStore } from 'react';
import { isRecord } from '@/model/is-record';
import { canSendPassword } from '@/model/sign-in';

// What every form of netatlas that sends a request reads: whether the browser may send a credential from this page (the
// sign-in's password, a pasted kubeconfig), and the reason in a refusal.

/** Where the page runs: on the server, which cannot know the browser's address, or in a browser that may or may not send a credential. */
export type Where = 'server' | 'sendable' | 'kept';

export const whereInBrowser = (): Where => (canSendPassword(window.isSecureContext, window.location.hostname) ? 'sendable' : 'kept');

const never = () => () => {};

/** Where the page runs, `server` until it runs in the browser, so a form's button stays off until then. */
export const useWhere = (): Where => useSyncExternalStore(never, whereInBrowser, (): Where => 'server');

/** What a form says when fetch fails: no answer came, not even a refusal. */
export const NO_ANSWER = 'netatlas did not answer. Try again.';
const noReason = (status: number) => `netatlas answered ${status} with no reason. Try again.`;

/** The `message` netatlas answers a refusal with, or words of the page's own for an answer without one. */
export async function reasonIn(answer: Response): Promise<string> {
  const body: unknown = await answer.json().catch(() => null);
  return isRecord(body) && typeof body.message === 'string' ? body.message : noReason(answer.status);
}
