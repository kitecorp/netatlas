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
// pasted login, `token-under-test` the token Kubernetes fills into netatlas-token, and the CA is base64 of a short
// text that no TLS library reads as a certificate.

/** The pasted cluster's CA, as its kubeconfig carries it. */
export const SETUP_CA = Buffer.from('ca-under-test').toString('base64');

/** The token Kubernetes fills into netatlas-token: the one credential the setup may keep. */
const NETATLAS_TOKEN = 'token-under-test';

/**
 * The rules the setup is given, as parsed from the two rules files. They are written here and never read from the
 * chart's files: a test that read the file it checks could not fail when the file is wrong.
 */
export const RULES = {
  reader: [
    { apiGroups: [''], resources: ['namespaces', 'pods'], verbs: ['get', 'list', 'watch'] },
    { apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['get', 'list', 'watch'] },
  ],
  writer: [{ apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['create', 'update'] }],
};

/** The SHA-256, in hex, of `JSON.stringify([RULES.reader, RULES.writer])`, measured once with node:crypto. */
export const RULES_HASH = '22b5c4b92adadb9bb42bc3a3688076905f95dbf4326c5db343642a4b82d70cb0';

/**
 * Writes the chart's two rules files into `folder`, as netatlas's ConfigMap mounts them beside settings.json, holding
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
}

/** What a writer setup of atlas-b-added at https://h:6443 keeps: netatlas's own token, never the paste. */
export const RECORD: AddedRecord = {
  server: 'https://h:6443',
  caData: SETUP_CA,
  token: NETATLAS_TOKEN,
  mode: 'writer',
  rules: RULES_HASH,
  // package.json's version, which the record names: moves with the release.
  version: '0.5.1',
  at: '2026-11-30T12:00:00.000Z',
};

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
  token: '/api/v1/namespaces/netatlas-access/secrets/netatlas-token',
  readerRole: `${RBAC}/clusterroles/netatlas-reader`,
  readerBinding: `${RBAC}/clusterrolebindings/netatlas-reader`,
  writerRole: `${RBAC}/clusterroles/netatlas-writer`,
  writerBinding: `${RBAC}/clusterrolebindings/netatlas-writer`,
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
}

export interface FakeClusterOptions {
  /** The UID of the cluster's kube-system Namespace. */
  uid?: string;
  /** Objects already in the cluster, by path. */
  objects?: Readonly<Record<string, unknown>>;
  /** Answers to the pasted login, by `<METHOD> <path>`, given in place of the cluster's own. */
  answers?: Readonly<Record<string, KubeAnswer>>;
  /** Whether Kubernetes fills netatlas-token's token as soon as the Secret is written; false until fillTokens(). */
  fillsToken?: boolean;
  /** The token Kubernetes fills in, `token-under-test` unless given: the API server chooses it, so a row may too. */
  filledToken?: string;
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
const SERVICE_ACCOUNT_TOKEN = 'kubernetes.io/service-account-token';

/** A SelfSubjectAccessReview's question as one key: `<verb> [<group>/]<resource>[ in <namespace>]`. */
function reviewKey(body: unknown): string {
  const a = record(record(record(body).spec).resourceAttributes);
  const group = typeof a.group === 'string' && a.group !== '' ? `${a.group}/` : '';
  const namespace = typeof a.namespace === 'string' && a.namespace !== '' ? ` in ${a.namespace}` : '';
  return `${String(a.verb)} ${group}${String(a.resource)}${namespace}`;
}

export type FakeCluster = ReturnType<typeof fakeCluster>;

/**
 * The pasted cluster's API server, holding objects by path. The pasted login may do anything there (cluster-admin),
 * unless `answers` says otherwise for a request. netatlas's new token may only ask its two reviews: a
 * SelfSubjectReview answers `reviewedUser`, and a SelfSubjectAccessReview allows `list pods` while the binding
 * netatlas-reader is there, `update networking.k8s.io/networkpolicies` while netatlas-writer is, and what `allows`
 * names, but never what `refuses` names; everything else it asks is refused with 403, as its rules refuse it. A PATCH
 * answers 405: the setup changes an object with a PUT, which needs the `update` the docs list, never `patch`.
 */
export function fakeCluster(o: FakeClusterOptions = {}) {
  const objects = new Map<string, unknown>(Object.entries(o.objects ?? {}).map(([path, obj]) => [path, structuredClone(obj)]));
  const calls: FakeCall[] = [];
  let fills = o.fillsToken ?? true;
  let connects = 0;

  /** The object as stored: a token Secret gets its token once Kubernetes fills them. */
  const stored = (obj: unknown): unknown => {
    const copy = structuredClone(record(obj));
    return copy.type === SERVICE_ACCOUNT_TOKEN && fills ? { ...copy, data: { token: Buffer.from(o.filledToken ?? NETATLAS_TOKEN).toString('base64') } } : copy;
  };

  function netatlasAnswer(call: FakeCall): KubeAnswer {
    if (call.method === 'POST' && call.path === PATHS.selfSubjectReviews) {
      const username = o.reviewedUser ?? 'system:serviceaccount:netatlas-access:netatlas';
      return ok(201, { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview', status: { userInfo: { username } } });
    }
    if (call.method === 'POST' && call.path === PATHS.selfSubjectAccessReviews) {
      const key = reviewKey(call.body);
      const allowed =
        !(o.refuses ?? []).includes(key) &&
        ((key === 'list pods' && objects.has(PATHS.readerBinding)) ||
          (key === 'update networking.k8s.io/networkpolicies' && objects.has(PATHS.writerBinding)) ||
          (o.allows ?? []).includes(key));
      return ok(201, { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview', spec: record(call.body).spec, status: { allowed } });
    }
    return status(403);
  }

  function pasteAnswer(call: FakeCall): KubeAnswer {
    const fixed = o.answers?.[`${call.method} ${call.path}`];
    if (fixed !== undefined) return fixed;
    if (call.method === 'GET' && call.path === PATHS.kubeSystem) {
      return ok(200, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'kube-system', uid: o.uid ?? 'uid-of-atlas-b' } });
    }
    // The pasted login is cluster-admin, so both reviews answer for an admin.
    if (call.method === 'POST' && call.path === PATHS.selfSubjectReviews) {
      return ok(201, { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview', status: { userInfo: { username: 'kubernetes-admin' } } });
    }
    if (call.method === 'POST' && call.path === PATHS.selfSubjectAccessReviews) {
      return ok(201, { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview', spec: record(call.body).spec, status: { allowed: true } });
    }
    switch (call.method) {
      case 'GET':
        return objects.has(call.path) ? ok(200, structuredClone(objects.get(call.path))) : status(404);
      case 'POST': {
        const path = `${call.path}/${String(record(record(call.body).metadata).name)}`;
        if (objects.has(path)) return status(409);
        objects.set(path, stored(call.body));
        return ok(201, structuredClone(objects.get(path)));
      }
      case 'PUT':
        if (!objects.has(call.path)) return status(404);
        objects.set(call.path, stored(call.body));
        return ok(200, structuredClone(objects.get(call.path)));
      case 'DELETE':
        return objects.delete(call.path) ? ok(200, { kind: 'Status', status: 'Success' }) : status(404);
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
    /** Kubernetes fills netatlas-token from now on, and the one already there at once. */
    fillTokens() {
      fills = true;
      const token = objects.get(PATHS.token);
      if (token !== undefined) objects.set(PATHS.token, stored(token));
    },
    /** A requester for the paste `p`; the calls are also kept in `own`, a list of one setup's calls. */
    connect(p: Paste, own: FakeCall[] = []): KubeRequester {
      connects += 1;
      const as = 'token' in p.user && p.user.token === NETATLAS_TOKEN ? 'netatlas' : 'paste';
      return {
        request(method, path, opts = {}) {
          const call: FakeCall = {
            as,
            method,
            path,
            ...(opts.body === undefined ? {} : { body: structuredClone(opts.body) }),
            ...(opts.contentType === undefined ? {} : { contentType: opts.contentType }),
          };
          calls.push(call);
          own.push(call);
          o.before?.(call);
          const answer = as === 'netatlas' ? netatlasAnswer(call) : pasteAnswer(call);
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

/**
 * The setup's clock, at 12:00 UTC on 30 November 2026 unless given. sleep() records its milliseconds and moves the clock
 * by them, then resolves after a macrotask, so a loop that only waits never keeps the test's own timers from running.
 */
export function fakeClock(start = '2026-11-30T12:00:00.000Z') {
  let t = Date.parse(start);
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => new Date(t),
    advance(ms: number) {
      t += ms;
    },
    async sleep(ms: number) {
      sleeps.push(ms);
      t += ms;
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

/**
 * The setup's deps for one request, around `cluster`: the pod's own account reads kube-system with the UID
 * `uid-of-atlas-a` (another cluster than the fake's default) unless `own` is given, or null for no inCluster entry; the
 * values list `local` unless `listed` says otherwise; `added` holds the records of clusters already added; the record's
 * patch, answered `patchAnswer` (a 200 unless given), and the start are recorded, and so is each log line.
 */
export function fakeSetupDeps(o: {
  cluster: FakeCluster;
  own?: ReturnType<typeof fakeOwn> | null;
  settings?: Settings;
  added?: Readonly<Record<string, AddedRecord>>;
  listed?: readonly string[];
  clock?: FakeClock;
  sleep?: (ms: number) => Promise<void>;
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
    listed: (name: string) => (o.listed ?? ['local']).includes(name),
    start(name: string, r: AddedRecord) {
      starts.push([name, r]);
    },
    log(line: string) {
      logs.push(line);
    },
    now: () => clock.now(),
    sleep: o.sleep ?? ((ms: number) => clock.sleep(ms)),
  };
  return { deps, clock, records, starts, logs, calls: (): FakeCall[] => [...(own?.calls ?? []), ...pasted] };
}
