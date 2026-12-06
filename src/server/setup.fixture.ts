import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KubeConfig } from '@kubernetes/client-node';
import { unreachableReason } from '@/model/status';
import type { KubeAnswer, KubeMethod, KubeRequester } from './kube-request';
import type { Paste } from './paste';
import { SETTINGS } from './session.fixture';
import type { Settings } from './settings';
import type { AddedRecord, SetupDeps } from './setup';

// What the setup's tests share, and the later tests that read what a setup leaves: a fake API server for the pasted
// cluster, netatlas's own account in the cluster it runs in, a fake clock, and the setup's deps built around them.
// Nothing here opens a connection. Every credential is a placeholder that nothing accepts: `paste-under-test` is the
// pasted login, `token-under-test` the token a TokenRequest answers, and the CA is base64 of a short text that no TLS
// library reads as a certificate.

/** The pasted cluster's CA, as its kubeconfig carries it. */
export const SETUP_CA = Buffer.from('ca-under-test').toString('base64');

/** The token a TokenRequest for netatlas's account answers unless a row gives another: the one credential the setup may keep. */
const NETATLAS_TOKEN = 'token-under-test';

/** The user netatlas's own account is in Kubernetes, which a SelfSubjectReview answers for its token. */
export const NETATLAS_USER = 'system:serviceaccount:netatlas-access:netatlas';

/**
 * The rules the setup is given, as parsed from the four rules files. They are written here and never read from the
 * chart's files: a test that read the file it checks could not fail when the file is wrong.
 */
export const RULES = {
  reader: [
    { apiGroups: [''], resources: ['namespaces', 'pods'], verbs: ['get', 'list', 'watch'] },
    { apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['get', 'list', 'watch'] },
  ],
  writer: [{ apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['create', 'update'] }],
  renew: [{ apiGroups: [''], resources: ['serviceaccounts/token'], verbs: ['create'], resourceNames: ['netatlas'] }],
  logs: [{ apiGroups: [''], resources: ['pods/log'], verbs: ['get'] }],
};

/**
 * The SHA-256, in hex, of `JSON.stringify([RULES.reader, RULES.writer, RULES.renew, RULES.logs])`, measured once with
 * node:crypto. The hash of the first three lists alone is 88d8eabfe4951a1527d61be4316f88b46c33cc393207807fe54d0fd02dc7f7f9,
 * what a record of a release without the log rules keeps.
 */
export const RULES_HASH = 'e852eb257b4807e639d54215782025dde8c8df86a24e1aafbc36066d5c2f81f9';

/**
 * Writes the chart's four rules files into `folder`, as netatlas's ConfigMap mounts them beside settings.json, holding
 * RULES in YAML. The reader rules open with a comment, which changes no rule.
 */
export function writeRulesFiles(folder: string): void {
  writeFileSync(
    join(folder, 'reader-rules.yaml'),
    [
      '# A comment, which changes no rule.',
      '- apiGroups: [""]',
      '  resources: [namespaces, pods]',
      '  verbs: [get, list, watch]',
      '- apiGroups: [networking.k8s.io]',
      '  resources: [networkpolicies]',
      '  verbs: [get, list, watch]',
      '',
    ].join('\n'),
  );
  writeFileSync(join(folder, 'writer-rules.yaml'), ['- apiGroups: [networking.k8s.io]', '  resources: [networkpolicies]', '  verbs: [create, update]', ''].join('\n'));
  writeFileSync(join(folder, 'renew-rules.yaml'), ['- apiGroups: [""]', '  resources: [serviceaccounts/token]', '  verbs: [create]', '  resourceNames: [netatlas]', ''].join('\n'));
  writeFileSync(join(folder, 'log-rules.yaml'), ['- apiGroups: [""]', '  resources: [pods/log]', '  verbs: [get]', ''].join('\n'));
}

/**
 * What a writer setup of atlas-b-added at https://h:6443 keeps, at 12:00 UTC on 30 November 2026 with SETTINGS'
 * tokenMinutes of 1440: netatlas's own token, never the paste, and when the cluster issued it and when it expires.
 */
export const RECORD: AddedRecord = {
  server: 'https://h:6443',
  caData: SETUP_CA,
  token: NETATLAS_TOKEN,
  mode: 'writer',
  rules: RULES_HASH,
  // package.json's version, which the record names: moves with the release.
  version: '0.15.0',
  at: '2026-11-30T12:00:00.000Z',
  issuedAt: '2026-11-30T12:00:00.000Z',
  expiresAt: '2026-12-01T12:00:00.000Z',
};

/** What netatlas 0.5.1 kept for a cluster added on the page: its token has no expiry, so the record has no times. */
export const RECORD_OF_0_5_1 = {
  server: 'https://h:6443',
  caData: SETUP_CA,
  token: NETATLAS_TOKEN,
  mode: 'writer',
  rules: 'rules-of-0-5-1',
  version: '0.5.1',
  at: '2026-11-01T12:00:00.000Z',
} as const;

/** A record's text as `<release>-clusters` holds it: base64 of the JSON the file or the patch holds. */
export const storedTextOf = (json: string): string => Buffer.from(json, 'utf8').toString('base64');

/**
 * Writes `files` into `dir` as the kubelet mounts a Secret's keys (measured in a pod of the kind battery): the files in a
 * folder named after the time of the write, a link `..data` to that folder, and a link per key to `..data/<key>`. So a
 * reader of `dir` also meets two entries that are no key of the Secret.
 */
export function mountedSecret(dir: string, files: Readonly<Record<string, string>>): void {
  const written = '..2026_11_30_12_00_00.123456789';
  mkdirSync(join(dir, written), { recursive: true });
  for (const [key, text] of Object.entries(files)) writeFileSync(join(dir, written, key), text);
  symlinkSync(written, join(dir, '..data'));
  for (const key of Object.keys(files)) symlinkSync(join('..data', key), join(dir, key));
}

/** The label and annotation on each object the setup makes, for the release t in the namespace default. */
export const SETUP_LABELS = { 'app.kubernetes.io/managed-by': 'netatlas-setup' };
export const SET_UP_BY = { 'netatlas.dev/set-up-by': 't.default' };

const RBAC = '/apis/rbac.authorization.k8s.io/v1';
/** Where each object the setup makes lives in the pasted cluster's API. */
export const PATHS = {
  kubeSystem: '/api/v1/namespaces/kube-system',
  namespaces: '/api/v1/namespaces',
  namespace: '/api/v1/namespaces/netatlas-access',
  serviceAccount: '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas',
  /** Where netatlas's account asks for a token of itself. */
  tokenRequest: '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token',
  /** The token Secret an earlier release made, which a setup looks at and never makes. */
  oldTokenSecret: '/api/v1/namespaces/netatlas-access/secrets/netatlas-token',
  renewRole: `${RBAC}/namespaces/netatlas-access/roles/netatlas-renew`,
  renewBinding: `${RBAC}/namespaces/netatlas-access/rolebindings/netatlas-renew`,
  readerRole: `${RBAC}/clusterroles/netatlas-reader`,
  readerBinding: `${RBAC}/clusterrolebindings/netatlas-reader`,
  writerRole: `${RBAC}/clusterroles/netatlas-writer`,
  writerBinding: `${RBAC}/clusterrolebindings/netatlas-writer`,
  /** Kubescape's namespace, SETTINGS' kubescapeNamespace, where the log Role lives. */
  kubescapeNamespace: '/api/v1/namespaces/kubescape',
  logsRole: `${RBAC}/namespaces/kubescape/roles/netatlas-logs`,
  logsBinding: `${RBAC}/namespaces/kubescape/rolebindings/netatlas-logs`,
  selfSubjectReviews: '/apis/authentication.k8s.io/v1/selfsubjectreviews',
  selfSubjectAccessReviews: '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews',
};

/**
 * A kubeconfig of one context, as `kubectl config view --minify --flatten` writes one: its cluster holding the lines of
 * `cluster` (`server` with SETUP_CA unless given), and its user holding the lines of `user` (the pasted token unless
 * given).
 */
export function pastedKubeconfig({
  server = 'https://h:6443',
  cluster = [`server: ${server}`, `certificate-authority-data: ${SETUP_CA}`],
  user = ['token: paste-under-test'],
}: { server?: string; cluster?: readonly string[]; user?: readonly string[] } = {}): string {
  return [
    'apiVersion: v1',
    'kind: Config',
    'current-context: pasted-context',
    'contexts:',
    '- name: pasted-context',
    '  context:',
    '    cluster: pasted-cluster',
    '    user: pasted-user',
    'clusters:',
    '- name: pasted-cluster',
    '  cluster:',
    ...cluster.map((line) => `    ${line}`),
    'users:',
    '- name: pasted-user',
    '  user:',
    ...user.map((line) => `    ${line}`),
    '',
  ].join('\n');
}

/** POST /api/clusters as the page sends it: `body` as JSON unless `raw` gives the text, Host localhost:3000. */
export function setupRequest(body: unknown, o: { host?: string; contentType?: string; raw?: string; signal?: AbortSignal } = {}): Request {
  return new Request('http://localhost:3000/api/clusters', {
    method: 'POST',
    headers: { host: o.host ?? 'localhost:3000', 'content-type': o.contentType ?? 'application/json' },
    body: o.raw ?? JSON.stringify(body),
    ...(o.signal === undefined ? {} : { signal: o.signal }),
  });
}

/** A request a fake API server answered: which login sent it (the paste, netatlas's new token, or the pod's own account), and what. */
export interface FakeCall {
  as: 'paste' | 'netatlas' | 'own';
  method: KubeMethod;
  path: string;
  body?: unknown;
  contentType?: string;
  /** The Accept header, when the request names one. */
  accept?: string;
}

/** The Accept header of a read that gets an object's metadata alone, never its data. */
export const METADATA_ONLY = 'application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1';

export interface FakeClusterOptions {
  /** The UID of the cluster's kube-system Namespace. */
  uid?: string;
  /**
   * Whether the cluster holds Kubescape's namespace kubescape, as one where Kubescape runs: yes unless false. A row that
   * gives `objects` keeps it.
   */
  kubescape?: boolean;
  /** Objects already in the cluster, by path. */
  objects?: Readonly<Record<string, unknown>>;
  /** Answers to the pasted login, by `<METHOD> <path>`, given in place of the cluster's own. */
  answers?: Readonly<Record<string, KubeAnswer>>;
  /** Answers to any login, decided as each request arrives; undefined leaves the request to the cluster. */
  answer?: (call: FakeCall) => KubeAnswer | undefined;
  /**
   * What a TokenRequest for netatlas's account answers: `token-under-test` unless given, and an expiry the asked
   * seconds after `clock()` unless given. The API server chooses both, so a row may too.
   */
  issued?: { token?: string; expirationTimestamp?: string };
  /** The cluster's own clock, which a TokenRequest's expiry counts from: 12:00 UTC on 30 November 2026 unless given. */
  clock?: () => Date;
  /** The user a SelfSubjectReview with the pasted login answers: `kubernetes-admin` unless given. */
  pastedUser?: string;
  /** The user a SelfSubjectReview with netatlas's token answers. */
  reviewedUser?: string;
  /** What netatlas's token may do beyond its bindings in this cluster, as `<verb> [<group>/]<resource>`. */
  allows?: readonly string[];
  /**
   * What netatlas's token may not do whatever its bindings are, in the same form: what the API server answers when a
   * binding grants less than its name says (a role made without a rule), which this fake, granting by binding, cannot see.
   */
  refuses?: readonly string[];
  /** Runs as each request arrives, before it is answered: a row moves its clock here. */
  before?: (call: FakeCall) => void;
  /**
   * Holds the answer to a request, decided as the request arrived, until the promise this returns settles; undefined
   * answers at once. A row holds a request to send its answer late.
   */
  hold?: (call: FakeCall) => Promise<void> | undefined;
}

const ok = (status: number, body: unknown): KubeAnswer => ({ type: 'ok', status, body });
const status = (s: number): KubeAnswer => ({ type: 'status', status: s });
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const words = (v: unknown, prefix: string): string => (typeof v === 'string' && v !== '' ? `${prefix}${v}` : '');

/**
 * A SelfSubjectAccessReview's question as one key: `<verb> [<group>/]<resource>[/<subresource>][ <name>][ in <namespace>]`.
 * A resource written with a slash is no resource the API server knows, so its key matches no grant.
 */
function reviewKey(body: unknown): string {
  const a = record(record(record(body).spec).resourceAttributes);
  const resource = String(a.resource);
  const question = `${String(a.verb)} ${words(a.group, '')}${a.group ? '/' : ''}${resource}${words(a.subresource, '/')}${words(a.name, ' ')}${words(a.namespace, ' in ')}`;
  return resource.includes('/') ? `no such resource: ${question}` : question;
}

/** The question netatlas's account asks to know it may make its own token, and nothing more. */
const RENEWS_ITSELF = 'create serviceaccounts/token netatlas in netatlas-access';

export type FakeCluster = ReturnType<typeof fakeCluster>;

/**
 * The pasted cluster's API server, holding objects by path, Kubescape's namespace kubescape among them unless
 * `kubescape` is false. The pasted login may do anything there (cluster-admin),
 * unless `answers` says otherwise for a request, or `pastedUser` makes it netatlas's own account, which may only make
 * its own token while the RoleBinding netatlas-renew is there. A TokenRequest answers a token of netatlas's account
 * (`issued`) while the ServiceAccount is there, and every token it issued is netatlas's from then on. netatlas's token
 * may only ask its two reviews and make its own token: a SelfSubjectReview answers `reviewedUser`, and a
 * SelfSubjectAccessReview allows `list pods` while the binding netatlas-reader is there, `update
 * networking.k8s.io/networkpolicies` while netatlas-writer is, its own token while netatlas-renew is, and what
 * `allows` names, but never what `refuses` names; everything else it asks is refused with 403, as its rules refuse it.
 * A read with METADATA_ONLY gets an object's metadata alone; a DELETE with a precondition's UID that is not the
 * object's answers 409. A PATCH answers 405: the setup changes an object with a PUT, which needs the `update` the docs
 * list, never `patch`.
 */
export function fakeCluster(o: FakeClusterOptions = {}) {
  const objects = new Map<string, unknown>(Object.entries(o.objects ?? {}).map(([path, obj]) => [path, structuredClone(obj)]));
  if (o.kubescape !== false && !objects.has(PATHS.kubescapeNamespace)) {
    objects.set(PATHS.kubescapeNamespace, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'kubescape' } });
  }
  const calls: FakeCall[] = [];
  const issuedTokens = new Set<string>([o.issued?.token ?? NETATLAS_TOKEN]);
  let connects = 0;
  const clock = o.clock ?? (() => new Date('2026-11-30T12:00:00.000Z'));

  /** A TokenRequest's answer: a token of netatlas's account for the seconds asked, or refused while the account is gone. */
  function tokenAnswer(call: FakeCall): KubeAnswer {
    if (!objects.has(PATHS.serviceAccount)) return status(404);
    const spec = record(record(call.body).spec);
    const seconds = typeof spec.expirationSeconds === 'number' ? spec.expirationSeconds : 3600;
    const token = o.issued?.token ?? NETATLAS_TOKEN;
    issuedTokens.add(token);
    const expirationTimestamp = o.issued?.expirationTimestamp ?? new Date(clock().getTime() + seconds * 1000).toISOString().replace('.000Z', 'Z');
    return ok(201, { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec, status: { token, expirationTimestamp } });
  }

  function netatlasAnswer(call: FakeCall): KubeAnswer {
    if (call.method === 'POST' && call.path === PATHS.selfSubjectReviews) {
      const username = o.reviewedUser ?? NETATLAS_USER;
      return ok(201, { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview', status: { userInfo: { username } } });
    }
    if (call.method === 'POST' && call.path === PATHS.selfSubjectAccessReviews) {
      const key = reviewKey(call.body);
      const allowed =
        !(o.refuses ?? []).includes(key) &&
        ((key === 'list pods' && objects.has(PATHS.readerBinding)) ||
          (key === 'update networking.k8s.io/networkpolicies' && objects.has(PATHS.writerBinding)) ||
          (key === RENEWS_ITSELF && objects.has(PATHS.renewBinding)) ||
          (o.allows ?? []).includes(key));
      return ok(201, { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview', spec: record(call.body).spec, status: { allowed } });
    }
    if (call.method === 'POST' && call.path === PATHS.tokenRequest) return objects.has(PATHS.renewBinding) ? tokenAnswer(call) : status(403);
    return status(403);
  }

  function pasteAnswer(call: FakeCall): KubeAnswer {
    const fixed = o.answers?.[`${call.method} ${call.path}`];
    if (fixed !== undefined) return fixed;
    if (call.method === 'GET' && call.path === PATHS.kubeSystem) {
      return ok(200, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'kube-system', uid: o.uid ?? 'uid-of-atlas-b' } });
    }
    if (call.method === 'POST' && call.path === PATHS.selfSubjectReviews) {
      return ok(201, { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview', status: { userInfo: { username: o.pastedUser ?? 'kubernetes-admin' } } });
    }
    // A paste of netatlas's own token may do what that account may: make its own token, through netatlas-renew.
    if (o.pastedUser === NETATLAS_USER) return netatlasAnswer(call);
    // Otherwise the pasted login is cluster-admin, so both reviews answer for an admin.
    if (call.method === 'POST' && call.path === PATHS.selfSubjectAccessReviews) {
      return ok(201, { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview', spec: record(call.body).spec, status: { allowed: true } });
    }
    if (call.method === 'POST' && call.path === PATHS.tokenRequest) return tokenAnswer(call);
    switch (call.method) {
      case 'GET': {
        if (!objects.has(call.path)) return status(404);
        const found = structuredClone(objects.get(call.path));
        return call.accept === METADATA_ONLY ? ok(200, { apiVersion: 'meta.k8s.io/v1', kind: 'PartialObjectMetadata', metadata: record(found).metadata }) : ok(200, found);
      }
      case 'POST': {
        const path = `${call.path}/${String(record(record(call.body).metadata).name)}`;
        if (objects.has(path)) return status(409);
        objects.set(path, structuredClone(call.body));
        return ok(201, structuredClone(objects.get(path)));
      }
      case 'PUT':
        if (!objects.has(call.path)) return status(404);
        objects.set(call.path, structuredClone(call.body));
        return ok(200, structuredClone(objects.get(call.path)));
      case 'DELETE': {
        if (!objects.has(call.path)) return status(404);
        const uid = record(record(call.body).preconditions).uid;
        if (uid !== undefined && uid !== record(record(objects.get(call.path)).metadata).uid) return status(409);
        objects.delete(call.path);
        return ok(200, { kind: 'Status', status: 'Success' });
      }
      case 'PATCH':
        return status(405);
    }
  }

  return {
    objects,
    /** Every request, in order, from every setup that connected. */
    calls,
    /** How many times a setup built a requester: it builds none before the paste and its server pass. */
    connects: () => connects,
    /** A requester for the paste `p`; the calls are also kept in `own`, a list of one setup's calls. */
    connect(p: Paste, own: FakeCall[] = []): KubeRequester {
      connects += 1;
      return {
        request(method, path, opts = {}) {
          const as = 'token' in p.user && issuedTokens.has(p.user.token) ? 'netatlas' : 'paste';
          const call: FakeCall = {
            as,
            method,
            path,
            ...(opts.body === undefined ? {} : { body: structuredClone(opts.body) }),
            ...(opts.contentType === undefined ? {} : { contentType: opts.contentType }),
            ...(opts.accept === undefined ? {} : { accept: opts.accept }),
          };
          calls.push(call);
          own.push(call);
          o.before?.(call);
          const answer = o.answer?.(call) ?? (as === 'netatlas' ? netatlasAnswer(call) : pasteAnswer(call));
          const held = o.hold?.(call);
          return held === undefined ? Promise.resolve(answer) : held.then(() => answer);
        },
      };
    },
  };
}

/**
 * kubeRequester in front of fake API servers, by server address: a request sent with a KubeConfig goes to the fake at
 * its cluster's server, with the token the KubeConfig puts in its Authorization header, so the fake tells netatlas's
 * token from any other. A KubeConfig that refuses to make a request fails as kubeRequester fails then, and a server with
 * no fake answers as one netatlas cannot reach.
 */
export function fakeApiAt(fakes: ReadonlyMap<string, FakeCluster>): (kc: KubeConfig) => KubeRequester {
  return (kc) => ({
    async request(method, path, opts = {}) {
      const server = kc.getCurrentCluster()?.server ?? '';
      const fake = fakes.get(server);
      if (fake === undefined) return { type: 'failed', reason: `no fake API server at ${server}` };
      const https: { headers?: Record<string, string> } = {};
      try {
        await kc.applyToHTTPSOptions(https);
      } catch (err) {
        return { type: 'failed', reason: unreachableReason(err) };
      }
      const token = (https.headers?.Authorization ?? '').replace(/^Bearer /, '');
      return fake.connect({ server, caData: kc.getCurrentCluster()?.caData ?? '', user: { token } }).request(method, path, opts);
    },
  });
}

/** The `<METHOD> <path>` of each request in `calls` that changed something, which only the paste may do. */
export const writesIn = (calls: readonly FakeCall[]): string[] => calls.filter((c) => c.method !== 'GET' && c.as === 'paste' && !c.path.includes('/selfsubject')).map((c) => `${c.method} ${c.path}`);

/** The questions netatlas's new token asked in SelfSubjectAccessReviews, as `<verb> [<group>/]<resource>[ in <namespace>]`. */
export const reviewsIn = (calls: readonly FakeCall[]): string[] =>
  calls.filter((c) => c.as === 'netatlas' && c.method === 'POST' && c.path === PATHS.selfSubjectAccessReviews).map((c) => reviewKey(c.body));

/**
 * netatlas's own account in the cluster it runs in, the registry's inCluster entry `name`: it reads kube-system's UID,
 * or gets `kubeSystem` in its place when a row gives one.
 */
export function fakeOwn(uid: string, name = 'local', kubeSystem: KubeAnswer = ok(200, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'kube-system', uid } })) {
  const calls: FakeCall[] = [];
  return {
    name,
    calls,
    request(method: KubeMethod, path: string): Promise<KubeAnswer> {
      calls.push({ as: 'own', method, path });
      return Promise.resolve(method === 'GET' && path === PATHS.kubeSystem ? kubeSystem : status(403));
    },
  };
}

export type FakeClock = ReturnType<typeof fakeClock>;

/** The setup's clock, at 12:00 UTC on 30 November 2026 unless given; only a row moves it. */
export function fakeClock(start = '2026-11-30T12:00:00.000Z') {
  let t = Date.parse(start);
  return {
    now: () => new Date(t),
    advance(ms: number) {
      t += ms;
    },
  };
}

/** Whether the values list a name: the names given, `local` unless given, or what the function given says. */
function listedBy(listed: readonly string[] | ((name: string) => boolean) | undefined): (name: string) => boolean {
  if (typeof listed === 'function') return listed;
  const names = listed ?? ['local'];
  return (name) => names.includes(name);
}

/**
 * The setup's deps for one request, around `cluster`: the pod's own account reads kube-system with the UID
 * `uid-of-atlas-a` (another cluster than the fake's default) unless `own` is given, or null for no inCluster entry; the
 * values list `local` unless `listed` names others or says which; `added` holds the records of clusters already added,
 * a record of 0.5.x in the form recordOf answers for it; the record's patch, answered `patchAnswer` (a 200 unless given), and the
 * start are recorded, and so is each log line.
 */
export function fakeSetupDeps(o: {
  cluster: FakeCluster;
  own?: ReturnType<typeof fakeOwn> | null;
  settings?: Settings;
  added?: Readonly<Record<string, AddedRecord | { old: true; version: string }>>;
  listed?: readonly string[] | ((name: string) => boolean);
  clock?: FakeClock;
  patchAnswer?: KubeAnswer;
}) {
  const clock = o.clock ?? fakeClock();
  const own = o.own === undefined ? fakeOwn('uid-of-atlas-a') : o.own;
  const pasted: FakeCall[] = [];
  const records: [name: string, record: AddedRecord | null][] = [];
  const starts: [name: string, record: AddedRecord][] = [];
  const logs: string[] = [];
  const deps: SetupDeps = {
    settings: o.settings ?? SETTINGS,
    // The server has started: its store exists, so a setup goes on (setup.test.ts holds the 503 before it has).
    started: true,
    rules: RULES,
    own,
    connect: (p: Paste) => o.cluster.connect(p, pasted),
    patchRecord(name: string, r: AddedRecord | null) {
      records.push([name, r]);
      return Promise.resolve(o.patchAnswer ?? ok(200, { kind: 'Secret' }));
    },
    added: (name: string) => o.added?.[name],
    listed: listedBy(o.listed),
    start(name: string, r: AddedRecord) {
      starts.push([name, r]);
    },
    log(line: string) {
      logs.push(line);
    },
    now: () => clock.now(),
  };
  return { deps, clock, records, starts, logs, calls: (): FakeCall[] => [...(own?.calls ?? []), ...pasted] };
}
