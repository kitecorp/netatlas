import { describe, expect, it } from 'vitest';
import { addressKind, addressWords } from './address-words';

describe('addressWords', () => {
  it.each([
    ['10.0.0.7', '10.0.0.7, private address'],
    ['172.16.0.1', '172.16.0.1, private address'],
    // 172.16.0.0/12 ends at 172.31.255.255.
    ['172.32.0.1', '172.32.0.1, public address'],
    ['192.168.1.10', '192.168.1.10, private address'],
    // The carrier range 100.64.0.0/10 ends at 100.127.255.255.
    ['100.64.0.1', '100.64.0.1, private address'],
    ['100.128.0.1', '100.128.0.1, public address'],
    ['198.51.100.24', '198.51.100.24, public address'],
    ['fd12:3456::1', 'fd12:3456::1, private address'],
    ['fc00::1', 'fc00::1, private address'],
    ['2001:db8::1', '2001:db8::1, public address'],
  ])('describes %s as %j', (address, expected) => {
    expect(addressWords(address)).toBe(expected);
  });

  // Loopback, the unspecified address and link-local addresses never leave the host or its link, so public would be false.
  it.each([
    ['127.0.0.1', '127.0.0.1, local address'],
    ['::1', '::1, local address'],
    ['169.254.10.1', '169.254.10.1, local address'],
    ['fe80::1', 'fe80::1, local address'],
    ['0.0.0.0', '0.0.0.0, local address'],
  ])('describes %s as a local address', (address, expected) => {
    expect(addressWords(address)).toBe(expected);
  });

  it('judges and writes an IPv4 address carried in IPv6 as the IPv4 address', () => {
    expect(addressWords('::ffff:10.1.2.3')).toBe('10.1.2.3, private address');
  });

  it('says a host name is a name it does not resolve', () => {
    expect(addressWords('lb-7f3a.example.net')).toBe('lb-7f3a.example.net, a name netatlas does not resolve');
  });
});

describe('addressKind', () => {
  it.each([
    ['10.0.0.7', 'private'],
    ['lb-7f3a.example.net', 'name'],
  ])('gives %s the kind %s', (address, expected) => {
    expect(addressKind(address)).toBe(expected);
  });
});
