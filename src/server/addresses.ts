import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { REFUSED_ADDRESS_CODE } from '@/model/status';

/**
 * The addresses netatlas never connects to: the pod's own loopback, and the addresses where a cloud's metadata service
 * (which answers with the node's credentials) and its other instance services answer. A BlockList also matches an IPv4
 * address written as IPv4-mapped IPv6 (`::ffff:127.0.0.1`), so each IPv4 entry below covers that form too.
 */
const REFUSED_ADDRESSES = new BlockList();

/** The well-known NAT64 prefix (RFC 6052): an address in 64:ff9b::/96 reaches the IPv4 address in its last 32 bits. */
const NAT64 = '64:ff9b::';

/**
 * The refused IPv4 blocks, each refused in its NAT64 form too: a name may resolve to one through DNS64, and the check
 * must not depend on which family the resolver answers in.
 */
const REFUSED_IPV4: readonly (readonly [address: string, prefix: number])[] = [
  // Loopback.
  ['127.0.0.0', 8],
  // "This network": a connection to 0.0.0.0 reaches the pod's own loopback, and no API server has an address in it.
  ['0.0.0.0', 8],
  // Link-local; the metadata service answers at 169.254.169.254.
  ['169.254.0.0', 16],
  // Alibaba Cloud's ECS metadata service (Alibaba Cloud help, "Instance metadata"). Only this address: the rest of
  // 100.64.0.0/10 may be a cluster's own network.
  ['100.100.100.200', 32],
  // Azure's host address (WireServer), which answers the VM agent's heartbeat, Azure's DNS and DHCP (Microsoft Learn,
  // "What is IP address 168.63.129.16?"). Only this address, a public one Microsoft owns.
  ['168.63.129.16', 32],
];
for (const [address, prefix] of REFUSED_IPV4) {
  REFUSED_ADDRESSES.addSubnet(address, prefix, 'ipv4');
  REFUSED_ADDRESSES.addSubnet(`${NAT64}${address}`, 96 + prefix, 'ipv6');
}
// ::1 (loopback), :: (which reaches the pod's own loopback as 0.0.0.0 does), and the deprecated IPv4-compatible form
// ::a.b.c.d of any IPv4 address, which no API server uses.
REFUSED_ADDRESSES.addSubnet('::', 96, 'ipv6');
// Link-local IPv6.
REFUSED_ADDRESSES.addSubnet('fe80::', 10, 'ipv6');
// AWS's instance services over IPv6: the metadata service at fd00:ec2::254, the VPC DNS server at ::253 and the Time
// Sync Service at ::123 (AWS whitepaper "IPv6 on AWS", "Supporting Amazon VPC services"), and the EKS Pod Identity
// Agent, which hands out a pod's AWS credentials, at ::23 (Amazon EKS user guide, "Set up the Amazon EKS Pod Identity
// Agent"). The block is refused whole, as 169.254.0.0/16 is for their IPv4 addresses.
REFUSED_ADDRESSES.addSubnet('fd00:ec2::', 64, 'ipv6');
// Compute Engine's metadata server on an IPv6-only VM (Google Cloud documentation, "About VM metadata", "IPv6 address
// (only for IPv6-only VMs)"). Only this address: the rest of fd00::/8 may be a cluster's own network.
REFUSED_ADDRESSES.addAddress('fd20:ce::254', 'ipv6');
// Oracle Cloud Infrastructure's instance metadata service on an IPv6-only VNIC (OCI documentation, "Getting Instance
// Metadata"). Only this address, for the same reason.
REFUSED_ADDRESSES.addAddress('fd00:c1::a9fe:a9fe', 'ipv6');

/**
 * Whether netatlas refuses to connect to `address` (IPv4, IPv6, IPv4-mapped IPv6 or NAT64). Anything that is not an IP
 * address is refused too, so a resolver's odd answer never becomes a connection.
 */
export function refusedAddress(address: string): boolean {
  const family = isIP(address);
  return family === 0 || REFUSED_ADDRESSES.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * The error a connection to `hostname` fails with. Its message holds nothing of the paste; unreachableReason reads the
 * host from `hostname` for the one sentence that names it.
 */
const refusal = (hostname: string): NodeJS.ErrnoException =>
  Object.assign(new Error('netatlas never connects to a loopback or metadata address'), { code: REFUSED_ADDRESS_CODE, hostname });

/** A URL's host as an address: the URL writes an IPv6 address in brackets. */
const hostOf = (url: URL): string => url.hostname.replace(/^\[(.*)\]$/, '$1');

/**
 * The error a connection to `server` fails with when its host is written as an address netatlas never connects to.
 * node:net connects to an address without calling `lookup`, so for these checkedLookup never runs.
 */
export function addressRefusal(server: string): NodeJS.ErrnoException | undefined {
  if (!URL.canParse(server)) return undefined;
  const url = new URL(server);
  const host = hostOf(url);
  return isIP(host) !== 0 && refusedAddress(host) ? refusal(url.hostname) : undefined;
}

const HTTPS = 'https://';
const HTTPS_ONLY = 'the server must be an https:// address with no user, password, query or fragment.';

/**
 * Whether a pasted server is one netatlas may connect to: `https://`, with no user, password, query or fragment, and no
 * host written as a refused address. A path is allowed. Every API path is written after the server, so a `?` or `#`,
 * even with nothing after it, would turn each path into a query or a fragment. A refusal names the server as written up
 * to its path, never a path or a credential.
 */
export function checkServer(server: string): { url: URL } | { refused: string } {
  if (!server.toLowerCase().startsWith(HTTPS) || !URL.canParse(server)) return { refused: HTTPS_ONLY };
  const url = new URL(server);
  // The URL parser drops an empty user and password (`https://@h`) and extra slashes (`https:///h`), so the authority
  // as written is read too: the refusal below names it.
  const authority = server.slice(HTTPS.length).split(/[/\\]/, 1)[0] ?? '';
  if (authority === '' || authority.includes('@') || url.username !== '' || url.password !== '' || /[?#]/.test(url.href)) return { refused: HTTPS_ONLY };
  if (addressRefusal(server) !== undefined) {
    return { refused: `${server.slice(0, HTTPS.length + authority.length)} is a loopback or metadata address, which netatlas never connects to.` };
  }
  return { url };
}

/**
 * A lookup that resolves with `resolve` (the system's resolver unless given) and fails, before any connection, when
 * any address it found is refused: node:net may try every address, so one refused address refuses the name. It runs at
 * every connection, so a name that later resolves to another address is caught too.
 */
export function checkedLookup(resolve: LookupFunction = dnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, options, (err, address, family) => {
      if (err) {
        callback(err, address, family);
        return;
      }
      const found = typeof address === 'string' ? [address] : address.map((a) => a.address);
      if (found.some(refusedAddress)) callback(refusal(hostname), '');
      else callback(null, address, family);
    });
  };
}
