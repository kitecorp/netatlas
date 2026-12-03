import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AgentOptions } from 'node:https';
import type { LookupFunction } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpMethod, KubeConfig, RequestContext } from '@kubernetes/client-node';
import { afterEach, expect, test, vi } from 'vitest';
import { addedConfig } from '../added';
import { countingServer } from '../counting-server.fixture';
import type { ClusterConfig } from '../registry';
import { answering } from '../resolver.fixture';
import { RECORD, SETUP_CA } from '../setup.fixture';
import { EXPECTED_TOKEN, REFERENCE } from './eks-token.fixture';
import { GuardedKubeConfig, kubeConfigFor, kubeConfigWithToken, pastedKubeConfig } from './kubeconfig';
import { TOKEN_FILE_PROVIDER, TokenFileAuthenticator } from './token-file';

// The resolver the address check asks, in place of the system's for one name: a row sets what `api.example` resolves to
// now, and every other name goes to the system's resolver. No row sends a query to a DNS server.
const resolving = vi.hoisted((): { now: LookupFunction | undefined } => ({ now: undefined }));
vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>();
  const system = real.lookup as unknown as LookupFunction;
  const lookup = ((hostname: string, options: never, callback: never) =>
    (hostname === 'api.example' && resolving.now !== undefined ? resolving.now : system)(hostname, options, callback)) as unknown as typeof real.lookup;
  return { ...real, default: { ...real, lookup }, lookup };
});
afterEach(() => {
  resolving.now = undefined;
});

const istio = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

const tokenCluster = (dir: string): ClusterConfig => ({
  name: 'atlas-b',
  server: 'https://172.18.0.3:6443',
  ca: { data: 'LS0t' },
  login: { type: 'token', tokenFile: join(dir, 'token') },
  istio,
});

test('sends a token file without its trailing newline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-token-'));
  writeFileSync(join(dir, 'token'), 'eyJhbGciOi.fixture\n');
  const opts: { headers?: Record<string, string> } = {};

  await kubeConfigFor(tokenCluster(dir)).applyToHTTPSOptions(opts);

  expect(opts.headers).toStrictEqual({ Authorization: 'Bearer eyJhbGciOi.fixture' });
});

// A line break inside the token cannot go into a header; the HTTP client's own error would quote the header,
// token and all, into the log. The reason names neither the token nor the file.
test('refuses a token file holding a character a header cannot carry, without quoting the token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-token-'));
  writeFileSync(join(dir, 'token'), 'fixture-a\nfixture-b\n');
  const opts: { headers?: Record<string, string> } = {};

  const outcome = await kubeConfigFor(tokenCluster(dir))
    .applyToHTTPSOptions(opts)
    .then(
      () => 'resolved',
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );

  expect(outcome).toBe('the token file holds a character an Authorization header cannot carry');
});

test('re-reads the token file once 60 s have passed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-token-'));
  const file = join(dir, 'token');
  let now = new Date('2026-11-27T10:00:00Z');
  const auth = new TokenFileAuthenticator(() => now);
  const user = { name: 'atlas-b', authProvider: { name: TOKEN_FILE_PROVIDER, config: { file } } };
  const headerAt = async (seconds: number) => {
    now = new Date(Date.parse('2026-11-27T10:00:00Z') + seconds * 1000);
    const opts: { headers?: Record<string, string> } = {};
    await auth.applyAuthentication(user, opts);
    return opts.headers?.Authorization;
  };

  writeFileSync(file, 'first\n');
  const first = await headerAt(0);
  writeFileSync(file, 'second\n');
  const before = await headerAt(60);
  const after = await headerAt(61);

  expect([first, before, after]).toEqual(['Bearer first', 'Bearer first', 'Bearer second']);
});

test('points a token cluster at its server and CA', () => {
  const kc = kubeConfigFor({
    name: 'atlas-b',
    server: 'https://172.18.0.3:6443',
    ca: { file: '/var/run/netatlas/clusters/atlas-b/ca.crt' },
    login: { type: 'token', tokenFile: '/var/run/netatlas/clusters/atlas-b/token' },
    istio,
  });

  expect(kc.getCurrentCluster()).toStrictEqual({
    name: 'atlas-b',
    server: 'https://172.18.0.3:6443',
    caFile: '/var/run/netatlas/clusters/atlas-b/ca.crt',
    skipTLSVerify: false,
  });
});

test('points a token cluster with inline CA data at that data', () => {
  expect(kubeConfigFor(tokenCluster('/unused')).getCurrentCluster()).toStrictEqual({
    name: 'atlas-b',
    server: 'https://172.18.0.3:6443',
    caData: 'LS0t',
    skipTLSVerify: false,
  });
});

test("puts the signed token on an eks cluster's requests", async () => {
  const eksCluster: ClusterConfig = {
    name: 'prod',
    server: 'https://ABCDEF0123456789.gr7.eu-west-1.eks.amazonaws.com',
    ca: { data: 'LS0t' },
    login: { type: 'eks', clusterName: REFERENCE.clusterName, region: REFERENCE.region },
    istio,
  };
  const opts: { headers?: Record<string, string> } = {};

  await kubeConfigFor(eksCluster, { eks: { credentials: async () => REFERENCE.credentials, now: () => REFERENCE.now } }).applyToHTTPSOptions(opts);

  expect(opts.headers).toStrictEqual({ Authorization: `Bearer ${EXPECTED_TOKEN}` });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("sends the person's token, not netatlas's", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-token-'));
  writeFileSync(join(dir, 'token'), 'netatlas-token\n');
  const opts: { headers?: Record<string, string> } = {};

  await kubeConfigWithToken(tokenCluster(dir), 'person-token').applyToHTTPSOptions(opts);

  expect(opts.headers).toStrictEqual({ Authorization: 'Bearer person-token' });
});

test.each<[string, ClusterConfig, Record<string, unknown>]>([
  [
    'inCluster, at the service address with the service account CA',
    { name: 'atlas-a', login: { type: 'inCluster' }, istio },
    { name: 'atlas-a', server: 'https://10.96.0.1:443', caFile: '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt', skipTLSVerify: false },
  ],
  [
    'token, at its server with its CA file',
    { name: 'atlas-b', server: 'https://172.18.0.3:6443', ca: { file: '/var/run/netatlas/clusters/atlas-b/ca.crt' }, login: { type: 'token', tokenFile: '/unused' }, istio },
    { name: 'atlas-b', server: 'https://172.18.0.3:6443', caFile: '/var/run/netatlas/clusters/atlas-b/ca.crt', skipTLSVerify: false },
  ],
  [
    'eks, at its server with its CA data',
    { name: 'prod', server: 'https://ABCDEF.gr7.eu-west-1.eks.amazonaws.com', ca: { data: 'LS0t' }, login: { type: 'eks', clusterName: 'prod', region: 'eu-west-1' }, istio },
    { name: 'prod', server: 'https://ABCDEF.gr7.eu-west-1.eks.amazonaws.com', caData: 'LS0t', skipTLSVerify: false },
  ],
])('points the person-token config of %s', (_name, c, cluster) => {
  vi.stubEnv('KUBERNETES_SERVICE_HOST', '10.96.0.1');
  vi.stubEnv('KUBERNETES_SERVICE_PORT', '443');

  const kc = kubeConfigWithToken(c, 'person-token');

  expect([kc.getCurrentCluster(), kc.getCurrentUser()]).toStrictEqual([cluster, { name: c.name, token: 'person-token' }]);
});

// client-node's own clients connect with the options createDispatcherOptions returns, so a pasted cluster's address check
// rides on them. `localhost` resolves to a loopback address on every machine, so the check alone refuses it. With no TLS
// option client-node answers 'none', which would send through the process's shared dispatcher, which checks nothing.
test.each<[string, AgentOptions]>([
  ['with its CA', { ca: Buffer.from('LS0t', 'base64') }],
  ['with no TLS option', {}],
])("a pasted cluster's config, %s, connects only past the address check, with the pasted token as its one credential", async (_name, agentOptions) => {
  const kc = pastedKubeConfig('x', { server: 'https://h:6443', caData: 'LS0t', user: { token: 'paste-under-test' } });
  const options = kc.createDispatcherOptions(kc.getCurrentCluster(), agentOptions);
  const lookup = options.type === 'agent' ? options.connect.lookup : undefined;

  const lookedUp = await new Promise<unknown>((resolve) => {
    if (lookup === undefined) resolve('no lookup');
    else lookup('localhost', { all: true }, (err: NodeJS.ErrnoException | null) => resolve(err?.code ?? 'resolved'));
  });

  expect([kc instanceof GuardedKubeConfig, options.type, lookedUp, kc.getCurrentUser()]).toStrictEqual([
    true,
    'agent',
    'ERR_NETATLAS_REFUSED_ADDRESS',
    { name: 'x', token: 'paste-under-test' },
  ]);
});

/**
 * How `kc` connects, as client-node's clients connect: whether it is guarded, the type of its dispatcher, the header it
 * sends, and what its lookup makes of `api.example` while it resolves into the network, then to the metadata service.
 */
async function howItConnects(kc: KubeConfig) {
  const options = kc.createDispatcherOptions(kc.getCurrentCluster(), { ca: Buffer.from(SETUP_CA, 'base64') });
  const lookup = options.type === 'agent' ? options.connect.lookup : undefined;
  const lookedUp = () =>
    new Promise<unknown>((resolve) => {
      if (lookup === undefined) resolve('no lookup');
      else lookup('api.example', { all: true }, (err: NodeJS.ErrnoException | null, address: unknown) => resolve(err ? err.code : address));
    });
  const https: { headers?: Record<string, string> } = {};
  await kc.applyToHTTPSOptions(https);

  resolving.now = answering('10.0.0.5');
  const inTheNetwork = await lookedUp();
  resolving.now = answering('169.254.169.254');
  const atTheMetadataService = await lookedUp();
  return { guarded: kc instanceof GuardedKubeConfig, type: options.type, authorization: https.headers?.Authorization, inTheNetwork, atTheMetadataService };
}

/** How a guarded config sending `token` connects. */
const guardedWith = (token: string) => ({
  guarded: true,
  type: 'agent',
  authorization: `Bearer ${token}`,
  inTheNetwork: [{ address: '10.0.0.5', family: 4 }],
  atTheMetadataService: 'ERR_NETATLAS_REFUSED_ADDRESS',
});

/** A cluster added on the page whose record keeps the server `https://api.example:6443`. */
const addedAtApiExample = (): ClusterConfig => addedConfig('atlas-b-added', { ...RECORD, server: 'https://api.example:6443' });

// A cluster added on the page is read with the token netatlas holds for it at each request, which a renewal replaces,
// so the config's user names only the cluster, never a token. Its name may resolve elsewhere long after the setup
// checked it, so the address check rides on every later connection too: the same name passes while it resolves into the
// network and is refused once it resolves to the metadata service.
test("an added cluster's config sends the token netatlas holds for it to its record's server, past the address check at every connection", async () => {
  const held: Record<string, string> = { 'atlas-b-added': 'held-token-under-test' };
  const kc = kubeConfigFor(addedAtApiExample(), { heldToken: (cluster) => held[cluster] });

  expect({ cluster: kc.getCurrentCluster(), user: kc.getCurrentUser(), ...(await howItConnects(kc)) }).toStrictEqual({
    cluster: { name: 'atlas-b-added', server: 'https://api.example:6443', caData: SETUP_CA, skipTLSVerify: false },
    user: { name: 'atlas-b-added', authProvider: { name: 'netatlas-added', config: { cluster: 'atlas-b-added' } } },
    ...guardedWith('held-token-under-test'),
  });
});

// Apply with a person's own token reaches an added cluster as netatlas's reads do: past the address check at every
// connection. A cluster from values keeps the plain config it had, whose dispatcher has no lookup of its own.
test.each<[string, () => ClusterConfig, unknown]>([
  ['an added cluster', addedAtApiExample, guardedWith('person-token')],
  [
    'a cluster from values',
    () => ({ name: 'atlas-b', server: 'https://api.example:6443', ca: { data: SETUP_CA }, login: { type: 'token', tokenFile: '/unused' }, istio }),
    { guarded: false, type: 'agent', authorization: 'Bearer person-token', inTheNetwork: 'no lookup', atTheMetadataService: 'no lookup' },
  ],
])("Apply's person-token config of %s", async (_name, cluster, expected) => {
  expect(await howItConnects(kubeConfigWithToken(cluster(), 'person-token'))).toStrictEqual(expected);
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

type Dispatcher = NonNullable<ReturnType<RequestContext['getDispatcher']>>;

/**
 * What a request through `dispatcher` to `origin` comes to, sent as client-node's fetch sends a redirect's next hop:
 * the code of the error that ended it, or `answered`.
 */
function hop(dispatcher: Dispatcher, origin: string): Promise<unknown> {
  const codeOf = (err: unknown): unknown => (typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined);
  return new Promise((resolve) => {
    try {
      dispatcher.dispatch(
        { origin, path: '/api/v1/namespaces/kube-system', method: 'GET' },
        {
          onRequestStart: () => undefined,
          onResponseStart: () => undefined,
          onResponseData: () => undefined,
          onResponseEnd: () => resolve('answered'),
          onResponseError: (_controller, err) => resolve(codeOf(err)),
        },
      );
    } catch (err) {
      resolve(codeOf(err));
    }
  });
}

const atServer = (kc: KubeConfig, name: string): KubeConfig => {
  kc.loadFromClusterAndUser({ name, server: 'https://h.example:6443', caData: 'LS0t', skipTLSVerify: false }, { name, token: 'paste-under-test' });
  return kc;
};

// client-node's fetch follows a redirect through the dispatcher the config sets, which it asks for the next origin, and
// node:net connects to an address there without a lookup. So the guarded dispatcher checks each origin itself. The hop
// below is the one a redirect to the pod's own loopback makes; through a listed cluster's dispatcher it is made, which
// is what makes the pasted one's 0 mean something. No row resolves a name or leaves this machine.
test.each<[string, () => KubeConfig, { refused: boolean; connections: number }]>([
  ['a listed', () => atServer(new KubeConfig(), 'listed'), { refused: false, connections: 1 }],
  ['a pasted', () => pastedKubeConfig('pasted', { server: 'https://h.example:6443', caData: 'LS0t', user: { token: 'paste-under-test' } }), { refused: true, connections: 0 }],
])("a redirect to a loopback address, through %s cluster's dispatcher", async (_name, config, expected) => {
  const loopback = await countingServer('127.0.0.1');
  cleanups.push(loopback.close);
  const context = new RequestContext('https://h.example:6443/api/v1/namespaces/kube-system', HttpMethod.GET);
  await config().applySecurityAuthentication(context);
  const dispatcher = context.getDispatcher();

  const ended = dispatcher === undefined ? 'no dispatcher' : await hop(dispatcher, `https://127.0.0.1:${loopback.port}`);

  // The hop has ended, and a connection comes before its failure, so the count is final.
  expect({ refused: ended === 'ERR_NETATLAS_REFUSED_ADDRESS', connections: loopback.connections() }).toStrictEqual(expected);
});
