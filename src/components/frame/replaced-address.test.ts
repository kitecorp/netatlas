import { expect, it } from 'vitest';
import { replacedAddress } from './replaced-address';

/** The parts of the page's address the rule reads, as `window.location` holds them. */
type At = { pathname: string; search: string; hash: string };

// A choice made after the jump to the Traffic map must keep the fragment, so a link copied after it still opens at that
// part. The rows without a fragment are the Outbound search's address (journey 07) and the Traffic map's toggles
// (journey 06), which stay as they were.
it.each<[At, string, string | undefined, string]>([
  [{ pathname: '/traffic/atlas-b', search: '', hash: '#traffic-map' }, 'ns', 'shop', '?ns=shop#traffic-map'],
  [{ pathname: '/traffic/atlas-b', search: '?ns=shop', hash: '#traffic-map' }, 'ns', undefined, '/traffic/atlas-b#traffic-map'],
  [{ pathname: '/outbound/atlas-b', search: '', hash: '' }, 'q', 'outside-http', '?q=outside-http'],
  [{ pathname: '/traffic/atlas-b', search: '', hash: '' }, 'compare', '0', '?compare=0'],
  [{ pathname: '/traffic/atlas-b', search: '?compare=0', hash: '' }, 'compare', undefined, '/traffic/atlas-b'],
  [{ pathname: '/traffic/atlas-b', search: '?ns=shop', hash: '' }, 'compare', '0', '?ns=shop&compare=0'],
])('the address after one parameter is written %#: %o, %s set to %s', (at, key, value, expected) => {
  expect(replacedAddress(at, key, value)).toBe(expected);
});

// The namespaces and Compare write the address in the browser. A page reads any time but the six, and `5m`, as the last
// 5 minutes, which an address shows with no time, so the address they write drops such a time and keeps the others.
it.each<[string, At, string, string | undefined, string]>([
  ['a time netatlas does not offer', { pathname: '/traffic/atlas-b', search: '?time=2h&ns=shop', hash: '' }, 'compare', '0', '?ns=shop&compare=0'],
  ['the last 5 minutes named', { pathname: '/traffic/atlas-b', search: '?time=5m', hash: '#traffic-map' }, 'ns', 'shop', '?ns=shop#traffic-map'],
  ['the last 5 minutes named, with the last parameter removed', { pathname: '/traffic/atlas-b', search: '?time=5m&ns=shop', hash: '' }, 'ns', undefined, '/traffic/atlas-b'],
  ['the last hour', { pathname: '/traffic/atlas-b', search: '?time=1h', hash: '' }, 'compare', '0', '?time=1h&compare=0'],
])('the address after one parameter is written, with %s in it', (_name, at, key, value, expected) => {
  expect(replacedAddress(at, key, value)).toBe(expected);
});
