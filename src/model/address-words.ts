// An address is described as written, by the range it falls in. netatlas resolves no name and reads no
// route table, so these words say what kind of address it is, never whether the Internet can reach it.
import { canonicalAddress, coversAddress, rangeOf } from './cidr';

export type AddressKind = 'public' | 'private' | 'local' | 'name';

export const NO_ADDRESS_YET = 'no address yet';

/**
 * Whether an address line says the way has no address yet. An Istio route is reached at its gateway's addresses and
 * names the Service it goes through after each (`no address yet, through Service <ns> / <name>`), so a gateway whose
 * load balancer has no address yet gives that longer line, which means the same.
 */
export const noAddressYet = (line: string): boolean => line === NO_ADDRESS_YET || line.startsWith(`${NO_ADDRESS_YET}, `);

/**
 * Whether a way's address lines say it takes no request from outside today: it has some, and none is there yet. An
 * Istio gateway whose load balancer waits is still reached at the node ports Kubernetes opens beside it, and a way that
 * writes no address line at all (a host network) is reached where its pods run, so neither is waiting. The map, the
 * panel and the first reach all ask this one question, so they never disagree about a way.
 */
export const waitingForAddress = (address: readonly string[]): boolean => address.length > 0 && address.every(noAddressYet);

/** A way's first address line that is there, where a request can reach it today; undefined where none is. */
export const firstAddressThere = (address: readonly string[]): string | undefined => address.find((line) => !noAddressYet(line));

const PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', 'fc00::/7'];
// Loopback, the unspecified address and link-local addresses never leave the host or its link, so public would be false.
const LOCAL = ['127.0.0.0/8', '0.0.0.0/8', '169.254.0.0/16', '::1/128', '::/128', 'fe80::/10'];

const WORDS: Readonly<Record<AddressKind, string>> = {
  public: 'public address',
  private: 'private address',
  local: 'local address',
  name: 'a name netatlas does not resolve',
};

/** Whether the text is one address; a CIDR is a range, not an address, and anything else is taken as a name. */
const isAddress = (text: string): boolean => !text.includes('/') && rangeOf(text) !== null;

export function addressKind(address: string): AddressKind {
  if (!isAddress(address)) return 'name';
  // The canonical form writes an IPv4-mapped IPv6 address as its IPv4 address, so it is judged as one.
  const canonical = canonicalAddress(address);
  if (PRIVATE.some((range) => coversAddress(range, canonical))) return 'private';
  if (LOCAL.some((range) => coversAddress(range, canonical))) return 'local';
  return 'public';
}

/** `<canonical address>, <words>`. */
export function addressWords(address: string): string {
  return `${canonicalAddress(address)}, ${WORDS[addressKind(address)]}`;
}
