import { expect, it } from 'vitest';
import { answersTo, hostName, misdirected } from './hosts';
import { bodyOf, SETTINGS } from './session.fixture';

// settings.json's hosts for a release t in the namespace default with ingress.host netatlas.example.com, and
// allowedHosts: [proxy.example], which the chart lists after them.
const HOSTS = [...SETTINGS.hosts, 'proxy.example'];

// netatlas answers only to the host names the chart knows: localhost and any IP address, which a port-forward and the
// kubelet's probe send, and the names of its Service, its ingress and allowedHosts. A name is compared in lower case,
// without its port and with one trailing dot removed. A name that only holds one of those, as evil-localhost.example
// and 10.0.0.5.other.example do, is another name, and a request without a Host header has none.
it.each<[string | null, boolean]>([
  ['localhost', true],
  ['localhost:3000', true],
  ['10.0.0.5', true],
  ['10.0.0.5:3000', true],
  ['[::1]:3000', true],
  ['netatlas.example.com', true],
  ['NETATLAS.EXAMPLE.COM', true],
  ['netatlas.example.com.', true],
  ['netatlas.example.com:443', true],
  ['t.default.svc', true],
  ['t.default.svc.cluster.local', true],
  ['proxy.example', true],
  ['other.example', false],
  ['t.other.svc', false],
  ['evil-localhost.example', false],
  ['localhost.other.example', false],
  ['10.0.0.5.other.example', false],
  [null, false],
])('netatlas answers only to the host names the chart knows: Host %s is one of them: %s', (host, expected) => {
  expect(answersTo(hostName(host), HOSTS)).toBe(expected);
});

// The chart writes an entry as the values give it, so allowedHosts: [Proxy.Example] lists Proxy.Example, and netatlas
// compares the entries in lower case too.
const WITH_CAPITALS = [...SETTINGS.hosts, 'Proxy.Example'];

it.each<[string, boolean]>([
  ['proxy.example', true],
  ['PROXY.EXAMPLE', true],
])('an entry of hosts written with capitals answers to the same name in any case: Host %s is one of them: %s', (host, expected) => {
  expect(answersTo(hostName(host), WITH_CAPITALS)).toBe(expected);
});

// The 421 names the name netatlas does not answer to, as hostName gives it.
it.each<[string | null, string]>([
  ['other.example', 'netatlas does not answer to other.example.'],
  [null, 'netatlas does not answer to a request without a Host header.'],
])('a name netatlas does not answer to, %s, gets 421 and a sentence that names it', async (name, message) => {
  const response = misdirected(name);
  expect({ status: response.status, body: await bodyOf(response) }).toStrictEqual({ status: 421, body: { message } });
});
