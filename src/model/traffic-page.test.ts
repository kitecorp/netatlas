import { expect, it } from 'vitest';
import { outboundHref } from './traffic-page';

// Outbound is the last part of the Traffic page, so every address that opens it ends with that part's fragment. The
// search is kept as the old Outbound address gave it, and a cluster's name is encoded, so a slash in it cannot make
// another path segment and the address always stays on the Traffic page.
it.each<[string | undefined, string, string]>([
  [undefined, '', '/traffic#outbound'],
  [undefined, '?q=outside-http', '/traffic?q=outside-http#outbound'],
  ['atlas-b', '', '/traffic/atlas-b#outbound'],
  ['atlas-b', '?q=outside-http&ns=shop', '/traffic/atlas-b?q=outside-http&ns=shop#outbound'],
  ['a/b', '', '/traffic/a%2Fb#outbound'],
])('the address of Outbound on the Traffic page %#: cluster %s, search %s', (cluster, search, expected) => {
  expect(outboundHref(cluster, search)).toBe(expected);
});
