import type { LookupOptions } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { expect, it } from 'vitest';
import { checkedLookup, checkServer, refusedAddress } from './addresses';
import { answering } from './resolver.fixture';

it.each<[string, boolean]>([
  ['127.0.0.1', true],
  ['127.255.255.254', true],
  ['::1', true],
  ['0.0.0.0', true],
  ['169.254.169.254', true],
  // The whole link-local block, not only the metadata service's address in it.
  ['169.254.0.1', true],
  ['fe80::1', true],
  // fe80::/10 runs to febf, past the fe80 prefix, and stops before fec0.
  ['febf::1', true],
  ['fd00:ec2::254', true],
  // AWS's instance services answer in fd00:ec2::/64 (fd00:ec2::23 is the EKS Pod Identity Agent).
  ['fd00:ec2::23', true],
  ['fd00:ec2::123', true],
  ['fd00:ec2::253', true],
  ['fd00:ec3::1', false],
  ['fd00:ec2:0:1::1', false],
  // Two more clouds' metadata servers, each at one IPv6 address: alone, as the rest of fd00::/8 may be a cluster's own.
  ['fd20:ce::254', true],
  ['fd00:c1::a9fe:a9fe', true],
  ['fd20:ce::253', false],
  ['fd00:c1::a9fe:a9ff', false],
  // Alibaba Cloud's metadata service, alone: the rest of 100.64.0.0/10 may be a cluster's own network.
  ['100.100.100.200', true],
  ['100.100.100.201', false],
  ['100.64.0.1', false],
  // Azure's host agent, alone.
  ['168.63.129.16', true],
  ['168.63.129.17', false],
  // NAT64 (64:ff9b::/96) reaches the IPv4 address written in its last 32 bits: refused when that address is.
  ['64:ff9b::7f00:1', true],
  ['64:ff9b::a9fe:a9fe', true],
  ['64:ff9b::a00:5', false],
  ['::ffff:127.0.0.1', true],
  // :: reaches the pod's own loopback as 0.0.0.0 does, and ::a.b.c.d is the old IPv4-compatible form, which no API
  // server uses.
  ['::', true],
  ['::127.0.0.1', true],
  // A text that is no address: a resolver's odd answer never becomes a connection.
  ['api.example', true],
  ['10.0.0.5', false],
  ['172.18.0.3', false],
  ['2001:db8::1', false],
  ['fec0::1', false],
])('refusedAddress(%s) is %s', (address, refused) => {
  expect(refusedAddress(address)).toBe(refused);
});

const HTTPS_ONLY = 'the server must be an https:// address with no user, password, query or fragment.';

it.each<[string, { url: string } | { refused: string }]>([
  ['http://h', { refused: HTTPS_ONLY }],
  ['http://api.example', { refused: HTTPS_ONLY }],
  ['https://u:p@h', { refused: HTTPS_ONLY }],
  ['https://u@h', { refused: HTTPS_ONLY }],
  ['https://h?x=1', { refused: HTTPS_ONLY }],
  // An empty query or fragment: URL's search and hash read '' for them, yet every API path written after the server
  // would become that query or fragment.
  ['https://h:6443/any/path?', { refused: HTTPS_ONLY }],
  ['https://h#f', { refused: HTTPS_ONLY }],
  ['https://h:6443#', { refused: HTTPS_ONLY }],
  // node:net connects to an address written in the URL without a lookup, so checkedLookup never sees these: the
  // server's own check is all there is. The URL parser writes the last two as [::ffff:7f00:1] and 127.0.0.1.
  ['https://127.0.0.1:6443', { refused: 'https://127.0.0.1:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://169.254.169.254', { refused: 'https://169.254.169.254 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://[::1]:6443', { refused: 'https://[::1]:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://[::ffff:127.0.0.1]:6443', { refused: 'https://[::ffff:127.0.0.1]:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://2130706433:6443', { refused: 'https://2130706433:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://[::]:6443', { refused: 'https://[::]:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://[fd20:ce::254]', { refused: 'https://[fd20:ce::254] is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://[fd00:c1::a9fe:a9fe]', { refused: 'https://[fd00:c1::a9fe:a9fe] is a loopback or metadata address, which netatlas never connects to.' }],
  // A refusal names the server as pasted up to its path, never the path.
  ['https://[::ffff:127.0.0.1]:6443/k8s/clusters/c-1', { refused: 'https://[::ffff:127.0.0.1]:6443 is a loopback or metadata address, which netatlas never connects to.' }],
  ['https://h:6443/k8s/clusters/c-1', { url: 'https://h:6443/k8s/clusters/c-1' }],
])('checkServer(%s)', (server, expected) => {
  const checked = checkServer(server);

  expect('url' in checked ? { url: checked.url.href } : checked).toStrictEqual(expected);
});

/** A resolver that finds no address for any name, as dns.lookup fails then. */
const findingNone: LookupFunction = (hostname, _options, callback) => {
  callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), '');
};

/** What a lookup hands back: its error's code, or the address or addresses and the family. */
const lookedUp = (lookup: LookupFunction, options: LookupOptions): Promise<unknown> =>
  new Promise((resolve) => {
    lookup('api.example', options, (err, address, family) => resolve(err ? { code: err.code } : { address, family }));
  });

it.each<[string, LookupFunction, LookupOptions, unknown]>([
  ['one address, the metadata service', answering('169.254.169.254'), {}, { code: 'ERR_NETATLAS_REFUSED_ADDRESS' }],
  // node:net asks for every address when it may try both families, which it does by default.
  ['every address, the metadata service', answering('169.254.169.254'), { all: true }, { code: 'ERR_NETATLAS_REFUSED_ADDRESS' }],
  ['every address, the metadata service second', answering('10.0.0.5', '169.254.169.254'), { all: true }, { code: 'ERR_NETATLAS_REFUSED_ADDRESS' }],
  ['one address, the metadata service through NAT64', answering('64:ff9b::a9fe:a9fe'), {}, { code: 'ERR_NETATLAS_REFUSED_ADDRESS' }],
  ['one address, in the network', answering('10.0.0.5'), {}, { address: '10.0.0.5', family: 4 }],
  [
    'every address, in the network',
    answering('10.0.0.5', '2001:db8::1'),
    { all: true },
    {
      address: [
        { address: '10.0.0.5', family: 4 },
        { address: '2001:db8::1', family: 6 },
      ],
      family: undefined,
    },
  ],
  ['no address', findingNone, {}, { code: 'ENOTFOUND' }],
])('checkedLookup over a resolver answering %s', async (_name, resolver, options, expected) => {
  expect(await lookedUp(checkedLookup(resolver), options)).toStrictEqual(expected);
});
