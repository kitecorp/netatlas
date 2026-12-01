import { describe, expect, test } from 'vitest';
import { afterSignIn, afterStreamClosed, canSendPassword, showsAddFirst } from './sign-in';

describe('canSendPassword', () => {
  // The page sends a password over https, and over http only on the three names a port-forward is opened on, the
  // names on which the session cookie leaves out Secure (src/server/sign-in.ts). Any other name over http could be a
  // page that gave itself that name, so the password stays in the browser.
  test.each<[string, boolean, string, boolean]>([
    ['sends it in a secure context', true, 'netatlas.example.com', true],
    ['sends it on http://localhost', false, 'localhost', true],
    ['sends it on http://127.0.0.1', false, '127.0.0.1', true],
    ['sends it on http://[::1]', false, '[::1]', true],
    ['keeps it on any other name over http', false, 'netatlas.example.com', false],
  ])('%s', (_name, isSecureContext, hostname, expected) => {
    expect(canSendPassword(isSecureContext, hostname)).toBe(expected);
  });
});

describe('afterSignIn', () => {
  // After a 204 the page asks GET /api/clusters with the cookie it was just given: a 401 there means the browser did
  // not keep the cookie, and the page says so rather than send the person back to sign in with no reason.
  test.each<[string, number, 'go' | 'cookie-dropped']>([
    ['goes on when the clusters answer 200', 200, 'go'],
    ['says the cookie was dropped when they answer 401', 401, 'cookie-dropped'],
  ])('%s', (_name, clustersStatus, expected) => {
    expect(afterSignIn(clustersStatus)).toBe(expected);
  });
});

describe('afterStreamClosed', () => {
  // When the live stream is closed for good, the page asks GET /api/clusters before it opens another: a 401 there means
  // the session ended (a sign-out in another tab, or its 12 hours), and the page goes to the sign-in page rather than
  // open a stream every few seconds that is refused each time. Any other answer opens the stream again.
  test.each<[string, number, 'sign-in' | 'reopen']>([
    ['goes to the sign-in page when the clusters answer 401', 401, 'sign-in'],
    ['opens the stream again when they answer 200', 200, 'reopen'],
    ['opens the stream again when netatlas answers 502', 502, 'reopen'],
    ['opens the stream again when netatlas is starting, 503', 503, 'reopen'],
  ])('%s', (_name, clustersStatus, expected) => {
    expect(afterStreamClosed(clustersStatus)).toBe(expected);
  });
});

describe('showsAddFirst', () => {
  // The first screen asks to add a cluster when netatlas reads nothing but its own cluster, the default install, or no
  // cluster at all, an install that lists none.
  test.each<[string, readonly { readonly inCluster: boolean }[], boolean]>([
    ['only its own cluster', [{ inCluster: true }], true],
    ['no cluster at all', [], true],
    ['one cluster listed in values', [{ inCluster: false }], false],
    ['its own cluster and another', [{ inCluster: true }, { inCluster: false }], false],
  ])('%s', (_name, clusters, expected) => {
    expect(showsAddFirst(clusters)).toBe(expected);
  });
});
