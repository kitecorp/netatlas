import { expect, it } from 'vitest';
import { replacedAddress } from './replaced-address';

/** The parts of the page's address the rule reads, as `window.location` holds them. */
type At = { pathname: string; search: string; hash: string };

// The search sits in Outbound, the last part of the Traffic page: typing in it must keep the fragment, so a link copied
// after a search still opens at that part. The rows without a fragment are today's addresses of the Traffic map's
// toggles (journey 06), which stay as they were.
it.each<[At, string, string | undefined, string]>([
  [{ pathname: '/traffic/atlas-b', search: '', hash: '#outbound' }, 'q', 'outside-http', '?q=outside-http#outbound'],
  [{ pathname: '/traffic/atlas-b', search: '?q=outside-http', hash: '#outbound' }, 'q', undefined, '/traffic/atlas-b#outbound'],
  [{ pathname: '/traffic/atlas-b', search: '', hash: '' }, 'compare', '0', '?compare=0'],
  [{ pathname: '/traffic/atlas-b', search: '?compare=0', hash: '' }, 'compare', undefined, '/traffic/atlas-b'],
  [{ pathname: '/traffic/atlas-b', search: '?ns=shop', hash: '' }, 'compare', '0', '?ns=shop&compare=0'],
])('the address after one parameter is written %#: %o, %s set to %s', (at, key, value, expected) => {
  expect(replacedAddress(at, key, value)).toBe(expected);
});
