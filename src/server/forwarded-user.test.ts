import { expect, it } from 'vitest';
import { forwardedUser } from './forwarded-user';

// With login.type proxy, oauth2-proxy deletes the X-Forwarded-User a browser sent and sets its own from the session, so
// that one header names the person. Only a name netatlas can log and compare is taken: 1 to 256 characters of visible
// ASCII and no comma, since two values of the header arrive joined by a comma, which is what a proxy that stopped
// stripping it would pass on. No other header names anyone: X-Auth-Request-User is a response header of the proxy's
// auth endpoint, and X-Forwarded-Email is no longer set, and so no longer stripped, once the proxy prefers the e-mail.
it.each<[string, Record<string, string>, string | undefined]>([
  ['a name with an @, which a typed name may hold', { 'x-forwarded-user': 'e2e@writer' }, 'e2e@writer'],
  ['no header', {}, undefined],
  ['an empty header', { 'x-forwarded-user': '' }, undefined],
  ['two names joined by a comma', { 'x-forwarded-user': 'e2e-writer,e2e-other' }, undefined],
  ['a name with a space', { 'x-forwarded-user': 'e2e writer' }, undefined],
  // U+00EF, a letter a header can carry, outside visible ASCII.
  ['a name with a letter outside ASCII', { 'x-forwarded-user': 'e2e-wrïter' }, undefined],
  ['a name of 256 characters, the longest', { 'x-forwarded-user': 'a'.repeat(256) }, 'a'.repeat(256)],
  ['a name of 257 characters', { 'x-forwarded-user': 'a'.repeat(257) }, undefined],
  ['X-Auth-Request-User alone', { 'x-auth-request-user': 'e2e-writer' }, undefined],
  ['X-Forwarded-Email alone', { 'x-forwarded-email': 'e2e-writer' }, undefined],
])('forwardedUser, given %s', (_name, headers, expected) => {
  expect(forwardedUser(new Headers(headers))).toBe(expected);
});
