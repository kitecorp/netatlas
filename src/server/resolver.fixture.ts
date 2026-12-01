import type { LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';

/** A resolver that answers every name with these addresses, the first or all of them as the caller asks, as dns.lookup does. */
export function answering(...addresses: string[]): LookupFunction {
  const all: LookupAddress[] = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  return (_hostname, options, callback) => {
    const [first] = all;
    if (options.all) callback(null, all);
    else callback(null, first?.address ?? '', first?.family);
  };
}
