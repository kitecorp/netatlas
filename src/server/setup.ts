import { createHash } from 'node:crypto';
import { ACCESS_NAMESPACE as NAMESPACE, MANAGED_BY, NOT_A_LABEL, SETUP_MANAGER } from '@/model/add-cluster';
import { count, isNamespaceName } from '@/model/format';
import { field, isRecord, text } from '@/model/is-record';
import { unreachableReason } from '@/model/status';
import { checkServer } from './addresses';
import { MAX_BODY_BYTES } from './apply';
import { healthBody } from './health';
import { misdirectedRequest } from './hosts';
import { answerReason, type KubeAnswer, type KubeMethod, type KubeRequester } from './kube-request';
import { logLine } from './log-line';
import { readPaste, tokenUser, type Paste } from './paste';
import { readJson } from './read-json';
import type { Settings } from './settings';
import { noteLine, resultLine, stepLine } from './setup-lines';
import { refusedToWrite, type SignedIn } from './signed-in';
import { issuedToken, NO_EXPIRY, NO_TOKEN, TOKEN_REQUEST_PATH, tokenRequest } from './token-renewal';
import { RELEASE_VERSIONS } from './views';

// A cluster set up from a pasted kubeconfig. The paste is read field by field (paste.ts), used for the steps below and
// then dropped with its request: no line, log line, error or record holds anything of it. What netatlas keeps is a
// token of its own account there, which the setup asks the cluster for, checks, and records in `<release>-clusters`
// with when it was received and when it expires, so that netatlas renews it (token-renewal.ts).

/**
 * The modes a setup sets a cluster up in: where the setup owns netatlas's objects, writer adds the writer role beside
 * the reader role.
 */
export type SetupMode = 'writer' | 'viewer';

/** One object the setup plans in the pasted cluster, with the body it creates or updates it with where it owns them. */
export interface SetupObject {
  kind: 'Namespace' | 'ServiceAccount' | 'Secret' | 'Role' | 'RoleBinding' | 'ClusterRole' | 'ClusterRoleBinding';
  name: string;
  namespace?: string;
  body: unknown;
}

/** What the setup does with an object it planned, from what the cluster answered about it. */
export type ObjectStep =
  | { action: 'create' }
  | { action: 'update' }
  | { action: 'use'; lacking?: true }
  | { action: 'skip' }
  | { action: 'delete' }
  | { action: 'stop'; reason: string };

/**
 * Who owns netatlas's objects in a cluster: the setup, or the access release that made netatlas's ServiceAccount there.
 * A cluster has one owner, because Helm refuses to take over an object of another owner: an upgrade of the release that
 * adds an object the setup made would stop at it, and need a person to delete it by hand.
 */
type Owner = 'setup' | 'release';

/** What `<release>-clusters` keeps for a cluster added on the page, under the cluster's name. */
export interface AddedRecord {
  server: string;
  caData: string;
  /** netatlas's own token in that cluster, never the paste's. */
  token: string;
  mode: SetupMode;
  /** rulesHash of the rules the setup granted. */
  rules: string;
  /** The netatlas that set it up. */
  version: string;
  at: string;
  /** When netatlas received the token, by its own clock: the renewal counts from it. */
  issuedAt: string;
  /** When the token expires, as the cluster that made it said. */
  expiresAt: string;
}

/**
 * What a record netatlas 0.5.x kept reads as: its token has no expiry, which this release does not use, so the cluster
 * is shown and never read, and only the version that set it up is kept.
 */
export interface OldRecord {
  old: true;
  version: string;
  /** Never set: such a record has neither time, so a caller may ask any record for them. */
  issuedAt?: undefined;
  expiresAt?: undefined;
}

/** The chart's four rules files, as parsed: what the reader and writer roles grant, the renew Role and the log Role. */
export interface ReleaseRules {
  reader: unknown[];
  writer: unknown[];
  renew: unknown[];
  logs: unknown[];
}

export interface SetupDeps {
  settings: Settings;
  /**
   * Whether start() has made the store. Until it has, netatlas cannot tell its own cluster pasted under another name
   * (`own` comes from the store), so a setup answers 503 starting, with a message the page shows.
   */
  started: boolean;
  rules: ReleaseRules;
  /** netatlas's own account in the cluster it runs in, named as the registry names that cluster; null without one. */
  own: (KubeRequester & { name: string }) | null;
  /** Requests to the pasted cluster's server with `p`'s login. */
  connect(p: Paste): KubeRequester;
  /** Writes the cluster's one key in `<release>-clusters`, or removes it for null. */
  patchRecord(name: string, record: AddedRecord | null): Promise<KubeAnswer>;
  /** The record of a cluster added earlier. */
  added(name: string): AddedRecord | OldRecord | undefined;
  /** Whether the values list a cluster of that name with a login other than added, which netatlas reads from the values. */
  listed(name: string): boolean;
  /** Starts reading a cluster that was just set up. */
  start(name: string, record: AddedRecord): void;
  log(line: string): void;
  now(): Date;
}

// Where netatlas's account lives in a cluster it sets up: the names an access release of the chart uses too, so a setup
// uses what such a release made.
const ACCOUNT = 'netatlas';
/** The token Secret an earlier release made, whose token has no expiry: looked at and never made. */
const TOKEN_SECRET = 'netatlas-token';
const RENEW = 'netatlas-renew';
const READER_ROLE = 'netatlas-reader';
const WRITER = 'netatlas-writer';
/** The Role in Kubescape's namespace that lets netatlas's account read the node agent's log, and its binding. */
const LOGS = 'netatlas-logs';
/** The user netatlas's token must be in Kubernetes: a token of anyone else is never kept. */
const ACCOUNT_USER = `system:serviceaccount:${NAMESPACE}:${ACCOUNT}`;

/** A release of netatlas as a record names it: three numbers joined by dots. */
const RELEASE_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;

/** The annotation naming the install that set it up, `<release>.<namespace>`. */
const SET_UP_BY = 'netatlas.dev/set-up-by';
/** Helm's label naming the chart that made an object: `netatlas-<version>` on an access release's. */
const HELM_CHART = 'helm.sh/chart';

const RBAC_GROUP = 'rbac.authorization.k8s.io';
const KUBE_SYSTEM = '/api/v1/namespaces/kube-system';
const SELF_SUBJECT_REVIEWS = '/apis/authentication.k8s.io/v1/selfsubjectreviews';
const SELF_SUBJECT_REVIEW = { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview' };
export const SELF_SUBJECT_ACCESS_REVIEWS = '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews';
/** The Accept of a read that gets an object's metadata alone: a Secret's data never reaches netatlas. */
const METADATA_ONLY = 'application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1';

/** The question of the writer check: whether netatlas's account may change NetworkPolicies, as `[verb, resource, group]`. */
export const CHANGE_POLICIES = ['update', 'networkpolicies', 'networking.k8s.io'] as const;

/**
 * A SelfSubjectAccessReview asking whether its sender may `verb` `resource` of `group` ('' for the core group),
 * cluster-wide unless `scope` names a namespace: with no namespace, a grant in one namespace is not mistaken for none.
 * `scope` may name a subresource and an object, as RBAC grants create on a subresource by name.
 */
export const accessReview = (verb: string, resource: string, group: string, scope: { subresource?: string; name?: string; namespace?: string } = {}): unknown => ({
  apiVersion: 'authorization.k8s.io/v1',
  kind: 'SelfSubjectAccessReview',
  spec: { resourceAttributes: { verb, resource, ...(group === '' ? {} : { group }), ...scope } },
});

/** Whether a SelfSubjectAccessReview's answer allows what it asked. */
export const reviewAllows = (body: unknown): boolean => field(field(body, 'status'), 'allowed') === true;

/** Setups at once for the whole install, so a flood of pastes cannot keep the pod connecting everywhere. */
const MOST_SETUPS = 2;
const SETUP_MS = 60_000;

const NOT_JSON = 'netatlas takes the kubeconfig as application/json.';
const MALFORMED = 'The request needs a name and a kubeconfig.';
const TWO_AT_A_TIME = 'netatlas sets up two clusters at a time. Try again when one is done.';
const STARTING = 'netatlas is starting. Try again in a moment.';
const seconds = (ms: number): string => count(ms / 1000, 'second', 'seconds');
const TOO_LONG = `the setup took longer than ${seconds(SETUP_MS)}.`;

// Each reason below is a result line's text after "setup failed: ", which resultLine adds.
const ownCluster = (local: string) => `this is netatlas's own cluster, which netatlas reads as ${local}.`;
const notMadeByNetatlas = (o: SetupObject, cluster: string) =>
  `${o.kind} ${o.name} in ${cluster} was not made by netatlas. Delete it, or list this cluster in values with a login you made.`;
const madeByBoth = (o: SetupObject, cluster: string) =>
  `${o.kind} ${o.name} in ${cluster} carries both a setup's label ${MANAGED_BY}=${SETUP_MANAGER} and an access release's label ${HELM_CHART}, ` +
  'so netatlas cannot tell which of them made it. Remove the label of the one that did not make it.';
const mayNot = (verb: string, kind: string, name: string, cluster: string) =>
  `the pasted kubeconfig may not ${verb} ${kind} ${name} in ${cluster}. Paste one with cluster-admin, or the rights docs/clusters.md lists.`;
const anotherAccount = (cluster: string) => `netatlas's token in ${cluster} belongs to another account.`;
const noToken = (cluster: string) => `the API server's answer in ${cluster} held no token.`;
const noExpiry = (cluster: string) => `${cluster} gave netatlas a token with no expiry time, or one that has already expired.`;
const releaseLacksRenew = (cluster: string) => `netatlas's account in ${cluster} may not make its own token: upgrade the access release in ${cluster}.`;
const mayNotRenew = (cluster: string) => `netatlas's account in ${cluster} may not make its own token (checked in ${NAMESPACE}).`;
const mayMakeOthers = (cluster: string) =>
  `netatlas's account in ${cluster} may make tokens of other accounts through another binding (checked cluster-wide); netatlas will not use it.`;
/** A note, not a reason: beside an access release a writer setup goes on where netatlas's account may not apply. */
const upgradeWithWriter = (cluster: string) =>
  `upgrade the access release in ${cluster} with --set access.writer=true, so that netatlas may apply NetworkPolicies there with its own account`;
/** A note, not a reason: the cluster is set up and read without the node agent's log. */
const noKubescapeNamespace = (cluster: string, kubescapeNamespace: string) =>
  `${cluster} has no namespace ${kubescapeNamespace}, so netatlas may not read the logs of Kubescape's node agent there. Once Kubescape runs in ${kubescapeNamespace}, set ${cluster} up again.`;
/** A token's life as a note gives it: in hours when whole, else in minutes. */
const lifetime = (minutes: number): string => (minutes % 60 === 0 ? count(minutes / 60, 'hour', 'hours') : count(minutes, 'minute', 'minutes'));
const shorterToken = (cluster: string, granted: number, asked: number) =>
  `${cluster} gave netatlas a token for ${lifetime(granted)}, not ${lifetime(asked)}: a netatlas stopped for longer than that needs ${cluster} set up again.`;
const cannotReach = (where: string, reason: string) => `netatlas cannot reach ${where} from its pod: ${reason}.`;
/** An answer no step expects, such as a 500 or a 401, named with the step that got it. */
const cannot = (what: string, cluster: string, answer: KubeAnswer) => `netatlas cannot ${what} in ${cluster}: ${answerReason(answer)}.`;
const notKept = (cluster: string, secret: string, answer: KubeAnswer) => `netatlas could not keep the record of ${cluster} in ${secret}: ${answerReason(answer)}.`;

/** Why a request answered with an error status stops the setup: a 403 names the right the paste lacks. */
function refusedTo(answer: KubeAnswer, verb: string, kind: string, name: string, cluster: string): string {
  return answer.type === 'status' && answer.status === 403 ? mayNot(verb, kind, name, cluster) : cannot(`${verb} ${kind} ${name}`, cluster, answer);
}

/** The token Secret an earlier release made: only its metadata is read, so it has no body. */
const OLD_TOKEN: SetupObject = { kind: 'Secret', name: TOKEN_SECRET, namespace: NAMESPACE, body: undefined };

/**
 * What a setup makes where it owns netatlas's objects, in the order it makes them, and reads in that order beside an
 * access release: the Namespace, the ServiceAccount, the Role that lets that account make tokens of itself and its
 * binding, the reader role and its binding, the Role in Kubescape's namespace (`kubescapeNamespace`) that lets it read
 * the node agent's log and its binding, and in writer the writer role and its binding. The log Role is a Role, never a
 * ClusterRole, because the log of every other application may hold anything; whether the setup makes it depends on
 * whether that namespace is there, which steps() asks. No token Secret: netatlas asks the cluster for a token that
 * expires. Each binding's one subject is the ServiceAccount: netatlas reads the cluster with that account's token, so the
 * group an access release also binds is never bound here.
 */
export function plannedObjects(mode: SetupMode, rules: ReleaseRules, setUpBy: string, kubescapeNamespace: string): SetupObject[] {
  const metadata = (name: string, namespace?: string) => ({
    name,
    ...(namespace === undefined ? {} : { namespace }),
    labels: { [MANAGED_BY]: SETUP_MANAGER },
    annotations: { [SET_UP_BY]: setUpBy },
  });
  const rbac = { apiVersion: `${RBAC_GROUP}/v1` };
  /** A role and its binding: a Role in `roleNamespace`, netatlas-access unless named, or a ClusterRole for the whole cluster. */
  const granted = (scope: 'Role' | 'ClusterRole', name: string, rules: unknown[], roleNamespace = NAMESPACE): SetupObject[] => {
    const namespace = scope === 'Role' ? roleNamespace : undefined;
    const placed = namespace === undefined ? {} : { namespace };
    const bindingKind = scope === 'Role' ? 'RoleBinding' : 'ClusterRoleBinding';
    return [
      { kind: scope, name, ...placed, body: { ...rbac, kind: scope, metadata: metadata(name, namespace), rules } },
      {
        kind: bindingKind,
        name,
        ...placed,
        body: {
          ...rbac,
          kind: bindingKind,
          metadata: metadata(name, namespace),
          roleRef: { apiGroup: RBAC_GROUP, kind: scope, name },
          subjects: [{ kind: 'ServiceAccount', name: ACCOUNT, namespace: NAMESPACE }],
        },
      },
    ];
  };
  const read: SetupObject[] = [
    { kind: 'Namespace', name: NAMESPACE, body: { apiVersion: 'v1', kind: 'Namespace', metadata: metadata(NAMESPACE) } },
    { kind: 'ServiceAccount', name: ACCOUNT, namespace: NAMESPACE, body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: metadata(ACCOUNT, NAMESPACE) } },
    ...granted('Role', RENEW, rules.renew),
    ...granted('ClusterRole', READER_ROLE, rules.reader),
    ...granted('Role', LOGS, rules.logs, kubescapeNamespace),
  ];
  return mode === 'writer' ? [...read, ...granted('ClusterRole', WRITER, rules.writer)] : read;
}

const RESOURCES: Readonly<Record<SetupObject['kind'], string>> = {
  Namespace: 'namespaces',
  ServiceAccount: 'serviceaccounts',
  Secret: 'secrets',
  Role: 'roles',
  RoleBinding: 'rolebindings',
  ClusterRole: 'clusterroles',
  ClusterRoleBinding: 'clusterrolebindings',
};

const RBAC_KINDS: readonly SetupObject['kind'][] = ['Role', 'RoleBinding', 'ClusterRole', 'ClusterRoleBinding'];

/** Where objects of `o`'s kind are created: under its namespace when it has one. */
function collectionOf(o: SetupObject): string {
  const root = RBAC_KINDS.includes(o.kind) ? `/apis/${RBAC_GROUP}/v1` : '/api/v1';
  return `${root}${o.namespace === undefined ? '' : `/namespaces/${o.namespace}`}/${RESOURCES[o.kind]}`;
}

const pathOf = (o: SetupObject): string => `${collectionOf(o)}/${o.name}`;
/** `<Kind> <name>[ in <namespace>]`, as a step line names an object. */
const named = (o: SetupObject): string => `${o.kind} ${o.name}${o.namespace === undefined ? '' : ` in ${o.namespace}`}`;

const asRecord = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const metadataOf = (body: unknown, key: 'labels' | 'annotations'): Record<string, unknown> => asRecord(field(field(body, 'metadata'), key));
const madeBySetup = (body: unknown): boolean => metadataOf(body, 'labels')[MANAGED_BY] === SETUP_MANAGER;
const madeByAccessRelease = (body: unknown): boolean => text(metadataOf(body, 'labels')[HELM_CHART])?.startsWith('netatlas-') === true;

/** A value as JSON with its keys sorted, so a rule or a subject compares the same whatever order the API server writes. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_key, x: unknown) => (isRecord(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Whether `found` lacks a rule or a subject that `planned` has, as an access release of an older chart does. */
function lacks(planned: unknown, found: unknown): boolean {
  return (['rules', 'subjects'] as const).some((key) => {
    const has = new Set(listOf(field(found, key)).map(canonical));
    return listOf(field(planned, key)).some((entry) => !has.has(canonical(entry)));
  });
}

/**
 * What the setup does with a planned object, from the cluster's answer about it: the answer to its read, or for the
 * Namespace to its create. Where the setup owns netatlas's objects, an absent one is created and one carrying the
 * setup's label is updated. Where an access release owns them, the setup makes nothing: an absent one is skipped, and
 * one carrying the setup's label, which an earlier setup made, is deleted, since the release's upgrade would stop at it.
 * For either owner, one an access release of the chart made is used as it is, `lacking` when it lacks a rule or subject
 * this release needs, and anything else stops the setup, since netatlas changes no object it did not make. The
 * Namespace is created and never read: a 409 says it is there, and it is then used as it is and never labelled, so the
 * removal commands, which delete by the setup's label, never delete a namespace someone else made. A 403 names the verb
 * the paste lacks: read as absent, it would skip an earlier setup's object, which would then stop the release's upgrade.
 * The ServiceAccount's labels say who owns the cluster's objects, so one that carries both owners' labels stops the
 * setup at its read: taken as the setup's, it would be updated, and beside the release it also names, the setup would
 * then delete its own objects.
 */
export function decideObject(cluster: string, obj: SetupObject, found: KubeAnswer, owner: Owner): ObjectStep {
  const namespace = obj.kind === 'Namespace';
  if (namespace && (found.type === 'ok' || (found.type === 'status' && found.status === 409))) return { action: 'use' };
  if (!namespace && found.type === 'status' && found.status === 404) return owner === 'release' ? { action: 'skip' } : { action: 'create' };
  if (!namespace && found.type === 'ok') {
    if (obj.kind === 'ServiceAccount' && madeBySetup(found.body) && madeByAccessRelease(found.body)) return { action: 'stop', reason: madeByBoth(obj, cluster) };
    if (madeBySetup(found.body)) return owner === 'release' ? { action: 'delete' } : { action: 'update' };
    if (madeByAccessRelease(found.body)) return lacks(obj.body, found.body) ? { action: 'use', lacking: true } : { action: 'use' };
    return { action: 'stop', reason: notMadeByNetatlas(obj, cluster) };
  }
  return { action: 'stop', reason: refusedTo(found, namespace ? 'create' : 'get', obj.kind, obj.name, cluster) };
}

/**
 * The body of an update: the plan, with the metadata the object was read with under the plan's. The resourceVersion
 * stays, so the update fails rather than overwrite a change made since the read, and so do the labels and annotations
 * it had, with the plan's set over them. Every other field comes from the plan alone: one the object holds and the
 * plan does not, such as a ClusterRole's aggregationRule, which would have the control plane write other rules over
 * the planned ones, is not sent.
 */
function updated(obj: SetupObject, current: unknown): unknown {
  const merged = (key: 'labels' | 'annotations') => ({ ...metadataOf(current, key), ...metadataOf(obj.body, key) });
  return {
    ...asRecord(obj.body),
    metadata: { ...asRecord(field(current, 'metadata')), ...asRecord(field(obj.body, 'metadata')), labels: merged('labels'), annotations: merged('annotations') },
  };
}

/** The SHA-256, in hex, of the four rule lists as JSON: what a record keeps to tell whether a later release needs other rules. */
export function rulesHash(reader: unknown[], writer: unknown[], renew: unknown[], logs: unknown[]): string {
  return createHash('sha256').update(JSON.stringify([reader, writer, renew, logs])).digest('hex');
}

/** Whether a record's time is one netatlas can count from. */
const isTime = (v: string | undefined): v is string => v !== undefined && !Number.isNaN(Date.parse(v));

/**
 * A record as `<release>-clusters` keeps it, a record of netatlas 0.5.x, or undefined for text that is neither. A record
 * of 0.5.x has neither time; one with a single time, or a time that is no time, is damaged, and so is one whose token no
 * header can carry: no setup or renewal writes such a token, and netatlas would hold it for every request. Either form's
 * version reaches a page reason, a note or a log line (a record of 0.5.x keeps only its version, and a current one's
 * shows when its rules differ), so it must be a version: other text there was written by hand and could say anything.
 */
export function recordOf(json: string): AddedRecord | OldRecord | undefined {
  let v: unknown;
  try {
    v = JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
  const [server, caData, token, rules, version, at] = ['server', 'caData', 'token', 'rules', 'version', 'at'].map((key) => text(field(v, key)));
  const mode = field(v, 'mode');
  if (mode !== 'writer' && mode !== 'viewer') return undefined;
  if (server === undefined || caData === undefined || token === undefined || rules === undefined || version === undefined || at === undefined) return undefined;
  if (!RELEASE_VERSION.test(version)) return undefined;
  if (field(v, 'issuedAt') === undefined && field(v, 'expiresAt') === undefined) return { old: true, version };
  const [issuedAt, expiresAt] = ['issuedAt', 'expiresAt'].map((key) => text(field(v, key)));
  if (!isTime(issuedAt) || !isTime(expiresAt) || 'refused' in tokenUser(token)) return undefined;
  return { server, caData, token, mode, rules, version, at, issuedAt, expiresAt };
}

export interface SetupSlots {
  /** Takes a place for `name`: `name` when that name is being set up, `install` when the install runs its most. */
  take(name: string): 'ok' | 'name' | 'install';
  /** Gives `name`'s place back, once its setup ended or its person left. */
  giveBack(name: string): void;
  /** Whether a setup of `name` holds its place. */
  holds(name: string): boolean;
}

/** One setup per cluster name, and at most `max` at once for the whole install. */
export function createSetupSlots(max = MOST_SETUPS): SetupSlots {
  const running = new Set<string>();
  return {
    take(name) {
      if (running.has(name)) return 'name';
      if (running.size >= max) return 'install';
      running.add(name);
      return 'ok';
    },
    giveBack(name) {
      running.delete(name);
    },
    holds: (name) => running.has(name),
  };
}

// On globalThis for the reason store.ts gives: Next.js loads a server module more than once, and every copy of the
// route, the removal's too, must count the same setups.
const SLOTS = Symbol.for('netatlas.setup-slots');
const holder = globalThis as typeof globalThis & { [SLOTS]?: SetupSlots };
const setupSlots = (): SetupSlots => (holder[SLOTS] ??= createSetupSlots());

/**
 * Whether a setup of `name` is under way in this server. A removal is refused meanwhile: the setup would write the
 * record back once it ends, and netatlas would read the cluster again after it said it forgot it.
 */
export const settingUp = (name: string): boolean => setupSlots().holds(name);

const STREAM_HEADERS = {
  'Content-Type': 'application/x-ndjson; charset=utf-8',
  'Cache-Control': 'no-store',
  // As for the events stream: nginx would hold every line back until the setup ends.
  'X-Accel-Buffering': 'no',
};

const refusal = (status: number, message: string): Response => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
/** A setup that ends before it connects: its one result line. */
const resultResponse = (failed: string): Response => new Response(`${resultLine({ failed })}\n`, { headers: STREAM_HEADERS });

/** The request's fields, or undefined when one is missing or not text. The token box is empty when not sent. */
function askedOf(body: unknown): { name: string; kubeconfig: string; token: string } | undefined {
  if (!isRecord(body)) return undefined;
  const { name, kubeconfig, token = '' } = body;
  return typeof name === 'string' && typeof kubeconfig === 'string' && typeof token === 'string' ? { name, kubeconfig, token } : undefined;
}

/** Whether two servers are the same address, however each is written. */
const sameServer = (a: string, b: string): boolean => (URL.canParse(a) && URL.canParse(b) ? new URL(a).href === new URL(b).href : a === b);
/** A server's host, as a cluster's log line and the refusal of another server name it. */
export const hostOf = (server: string): string => (URL.canParse(server) ? new URL(server).hostname : server);

/** Ends a setup, with the reason its result line gives, or with none when the person left and nobody reads a line. */
class Stop extends Error {
  readonly reason: string | null;

  constructor(reason: string | null) {
    super('the setup stopped');
    this.reason = reason;
  }
}

/** A setup under way: its request's checked fields, and where it sends its lines. */
interface Setup {
  name: string;
  paste: Paste;
  /** The server's host, which the log line names. */
  host: string;
  rules: ReleaseRules;
  signedIn: SignedIn;
  deps: SetupDeps;
  /** Aborts when the person leaves: the request was aborted or its stream cancelled. */
  signal: AbortSignal;
  send(line: string): void;
}

type Answered = Extract<KubeAnswer, { type: 'ok' | 'status' }>;
/** One request a setup sends: a body to send, and the form of the answer it asks for. */
type Asked = { body?: unknown; accept?: string };

const userOf = (review: unknown): unknown => field(field(field(review, 'status'), 'userInfo'), 'username');
const isForbidden = (answer: KubeAnswer): boolean => answer.type === 'status' && answer.status === 403;

/** The steps of a setup after its checks, in order, ending with the record it keeps; a Stop ends it before the record. */
async function steps(c: Setup): Promise<AddedRecord> {
  const { name, paste, deps } = c;
  const { mode, release, namespace, clustersSecret, tokenMinutes, kubescapeNamespace } = deps.settings;
  const startedAt = deps.now().getTime();
  // Each request has its own time limit (kubeRequester), and a series of slow ones could still pass the setup's: the
  // requests are aborted at the setup's end too.
  const deadline = AbortSignal.timeout(SETUP_MS);
  const signal = AbortSignal.any([c.signal, deadline]);
  const checkpoint = () => {
    if (c.signal.aborted) throw new Stop(null);
    if (deadline.aborted || deps.now().getTime() - startedAt > SETUP_MS) throw new Stop(TOO_LONG);
  };
  /** One request between two checks, so none is sent after the person left; no answer at all stops the setup. */
  const ask = async (api: KubeRequester, where: string, method: KubeMethod, path: string, asked: Asked = {}): Promise<Answered> => {
    checkpoint();
    const answer = await api.request(method, path, { ...asked, signal });
    checkpoint();
    if (answer.type === 'failed' || answer.type === 'too-large') throw new Stop(cannotReach(where, answerReason(answer)));
    return answer;
  };

  const pasted = deps.connect(paste);
  const askPasted = (method: KubeMethod, path: string, asked?: Asked) => ask(pasted, paste.server, method, path, asked);
  /** A write of the paste's, which stops the setup unless it succeeds. */
  const write = async (method: KubeMethod, verb: string, obj: SetupObject, path: string, body?: unknown): Promise<Answered> => {
    const answer = await askPasted(method, path, { body });
    if (answer.type !== 'ok') throw new Stop(refusedTo(answer, verb, obj.kind, obj.name, name));
    return answer;
  };
  /**
   * Every delete the setup sends, of an object it read as one a setup made: on condition that it is still the one read.
   * The UID refuses one made again under that name in between, and the resourceVersion one changed since the read, such
   * as one an access release took over (the API server answers 409 to either, which stops the setup as a write that
   * fails does). A 404 says the object went away after the read, which is what the delete was for.
   */
  const deleteAsRead = async (obj: SetupObject, read: unknown): Promise<void> => {
    const metadata = field(read, 'metadata');
    const preconditions = { uid: text(field(metadata, 'uid')), resourceVersion: text(field(metadata, 'resourceVersion')) };
    const gone = await askPasted('DELETE', pathOf(obj), { body: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions } });
    if (gone.type !== 'ok' && gone.status !== 404) throw new Stop(refusedTo(gone, 'delete', obj.kind, obj.name, name));
    c.send(stepLine(`delete ${named(obj)}`, gone));
  };

  // Before any write: a kube-system with the UID of netatlas's own cluster's is that cluster, which netatlas already
  // reads, pasted under another name.
  const kubeSystem = await askPasted('GET', KUBE_SYSTEM);
  if (kubeSystem.type !== 'ok') throw new Stop(refusedTo(kubeSystem, 'get', 'Namespace', 'kube-system', name));
  c.send(stepLine('get Namespace kube-system', kubeSystem));
  if (deps.own !== null) {
    const ours = await ask(deps.own, deps.own.name, 'GET', KUBE_SYSTEM);
    if (ours.type !== 'ok') throw new Stop(cannotReach(deps.own.name, answerReason(ours)));
    const uid = text(field(field(ours.body, 'metadata'), 'uid'));
    if (uid !== undefined && uid === text(field(field(kubeSystem.body, 'metadata'), 'uid'))) throw new Stop(ownCluster(deps.own.name));
  }

  // A token of netatlas's own account, pasted for a cluster whose access an access release installed, may make no
  // object and read no Secret: with it the setup only makes netatlas's own token and checks it. It deletes nothing
  // either, since that account may not delete RBAC objects: what an earlier setup left there waits for a setup from a
  // pasted kubeconfig.
  const pastedLogin = 'create SelfSubjectReview for the pasted login';
  const pasteReview = await askPasted('POST', SELF_SUBJECT_REVIEWS, { body: SELF_SUBJECT_REVIEW });
  if (pasteReview.type !== 'ok') throw new Stop(cannot(pastedLogin, name, pasteReview));
  c.send(stepLine(pastedLogin, pasteReview));
  const ownToken = userOf(pasteReview.body) === ACCOUNT_USER;
  // Access mode's notes give that token to paste, so the setup takes its cluster as one an access release owns: with
  // it, the setup reads no object that could say otherwise. From a paste of another login, the ServiceAccount's answer
  // below says who owns the cluster's objects.
  let owner: Owner = ownToken ? 'release' : 'setup';

  // Both causes of the note ask for the same upgrade, so it is sent once, after the first step that asks for it.
  let noted = false;
  const noteUpgrade = () => {
    if (noted) return;
    c.send(noteLine(`upgrade the access release in ${name}`));
    noted = true;
  };
  const setUpBy = `${release}.${namespace}`;
  /**
   * One planned object: its line once done, its decision, which says whether it lacks a rule or waits to be deleted, and
   * the object as read, which a delete names. A skipped object, and one to delete, get no line here.
   */
  const setUpObject = async (obj: SetupObject): Promise<{ step: ObjectStep; read: unknown }> => {
    let found: Answered;
    let step: ObjectStep;
    if (obj.kind === 'Namespace') {
      found = await askPasted('POST', collectionOf(obj), { body: obj.body });
      step = found.type === 'ok' ? { action: 'create' } : decideObject(name, obj, found, owner);
    } else {
      found = await askPasted('GET', pathOf(obj));
      step = decideObject(name, obj, found, owner);
    }
    if (step.action === 'stop') throw new Stop(step.reason);
    const read = found.type === 'ok' ? found.body : undefined;
    // The ServiceAccount is decided for the setup as owner, and every object after it for the owner it shows.
    if (obj.kind === 'ServiceAccount' && madeByAccessRelease(read)) owner = 'release';
    if (step.action === 'skip' || step.action === 'delete') return { step, read };
    let done = found;
    if (step.action === 'create' && obj.kind !== 'Namespace') done = await write('POST', 'create', obj, collectionOf(obj), obj.body);
    if (step.action === 'update') done = await write('PUT', 'update', obj, pathOf(obj), updated(obj, read));
    c.send(stepLine(`${step.action} ${named(obj)}`, done));
    return { step, read };
  };

  /**
   * Whether Kubescape's namespace is there, asked once before the log Role where the setup owns netatlas's objects: a
   * Role in a namespace that is not there cannot be made, and netatlas never makes Kubescape's namespace. Without it the
   * setup goes on with a note, since nothing else netatlas reads needs the log. Beside an access release the release
   * made the log Role or did not, and the setup reads it as it reads the release's other objects.
   */
  const kubescapeNamespaceThere = async (): Promise<boolean> => {
    const found = await askPasted('GET', `/api/v1/namespaces/${kubescapeNamespace}`);
    const absent = found.type === 'status' && found.status === 404;
    if (found.type !== 'ok' && !absent) throw new Stop(refusedTo(found, 'get', 'Namespace', kubescapeNamespace, name));
    c.send(stepLine(`get Namespace ${kubescapeNamespace}`, found));
    if (absent) c.send(noteLine(noKubescapeNamespace(name, kubescapeNamespace)));
    return !absent;
  };

  if (!ownToken) {
    // An earlier setup's objects beside an access release are deleted once every object is read, so a setup that stops
    // at a later object deletes none, and in the planned order reversed, so each binding goes before its role.
    const leftovers: { obj: SetupObject; read: unknown }[] = [];
    let kubescapeThere: boolean | undefined;
    for (const obj of plannedObjects(mode, c.rules, setUpBy, kubescapeNamespace)) {
      if (obj.name === LOGS && owner === 'setup') {
        kubescapeThere ??= await kubescapeNamespaceThere();
        if (!kubescapeThere) continue;
      }
      const { step, read } = await setUpObject(obj);
      if (step.action === 'use' && step.lacking === true) noteUpgrade();
      if (step.action === 'delete') leftovers.unshift({ obj, read });
    }

    // viewer takes back the write access an earlier writer setup gave, binding first, so the account never holds a
    // binding to a role that is gone. One the setup did not make stays: the access review below says what it grants.
    if (mode === 'viewer') {
      for (const obj of plannedObjects('writer', c.rules, setUpBy, kubescapeNamespace).filter((o) => o.name === WRITER).reverse()) {
        const found = await askPasted('GET', pathOf(obj));
        if (found.type === 'status' && found.status === 404) continue;
        if (found.type !== 'ok') throw new Stop(refusedTo(found, 'get', obj.kind, obj.name, name));
        if (madeBySetup(found.body)) await deleteAsRead(obj, found.body);
      }
    }

    // After viewer's deletes, so that beside an access release the writer pair always goes before the renew pair. They
    // run before the token and its checks, so a setup that then stops, as beside a release older than 0.6.0, has
    // already cleared the way for the release's upgrade.
    for (const { obj, read } of leftovers) await deleteAsRead(obj, read);

    // The token Secret an earlier release made holds a token of netatlas's account with no expiry. Its metadata alone is
    // read, so that token never reaches netatlas, and holds the UID its delete names. An earlier setup's is deleted. An
    // access release's goes when the release is upgraded. Any other could hold such a token too, and netatlas changes no
    // object it did not make.
    const old = await askPasted('GET', pathOf(OLD_TOKEN), { accept: METADATA_ONLY });
    if (old.type !== 'ok' && old.status !== 404) throw new Stop(refusedTo(old, 'get', OLD_TOKEN.kind, OLD_TOKEN.name, name));
    c.send(stepLine(`get ${named(OLD_TOKEN)}`, old));
    if (old.type === 'ok') {
      if (madeBySetup(old.body)) await deleteAsRead(OLD_TOKEN, old.body);
      else if (madeByAccessRelease(old.body)) noteUpgrade();
      else throw new Stop(notMadeByNetatlas(OLD_TOKEN, name));
    }
  }

  // A token of netatlas's account that expires, made with the paste. The API server chooses the token, so it is held to
  // what a header can carry, as a pasted one is.
  const tokenStep = `create token of ServiceAccount ${ACCOUNT} in ${NAMESPACE}`;
  const made = await askPasted('POST', TOKEN_REQUEST_PATH, { body: tokenRequest(tokenMinutes) });
  // netatlas's own token may make another only through the renew Role, which an access release of 0.5.x lacks.
  if (made.type !== 'ok') throw new Stop(ownToken && isForbidden(made) ? releaseLacksRenew(name) : refusedTo(made, 'create', 'token of ServiceAccount', ACCOUNT, name));
  c.send(stepLine(tokenStep, made));
  const receivedAt = deps.now();
  const issued = issuedToken(made.body, receivedAt);
  if ('refused' in issued) throw new Stop(issued.refused === NO_TOKEN ? noToken(name) : issued.refused === NO_EXPIRY ? noExpiry(name) : issued.refused);
  // To the minute: the answer's expiry has whole seconds and comes after the request, so a token of the life asked for
  // reads a moment short of it.
  const granted = Math.round((Date.parse(issued.expiresAt) - receivedAt.getTime()) / 60_000);
  if (granted < tokenMinutes) c.send(noteLine(shorterToken(name, granted, tokenMinutes)));
  const { token } = issued;

  // The checks ask as netatlas's new account, at the paste's server and CA.
  const account = deps.connect({ server: paste.server, caData: paste.caData, user: { token } });
  const review = await ask(account, paste.server, 'POST', SELF_SUBJECT_REVIEWS, { body: SELF_SUBJECT_REVIEW });
  if (review.type !== 'ok') throw new Stop(cannot('create SelfSubjectReview', name, review));
  c.send(stepLine('create SelfSubjectReview', review));
  if (userOf(review.body) !== ACCOUNT_USER) throw new Stop(anotherAccount(name));

  // Cluster-wide, with no namespace unless a check names one: a grant in one namespace is not mistaken for none, and
  // the reasons say so. The account must make tokens of itself, to renew its own, and of no other account, which could
  // be any account of the cluster.
  const may = (verb: string, resource: string) => `netatlas's account in ${name} may not ${verb} ${resource} (checked cluster-wide).`;
  const readsSecrets = `netatlas's account in ${name} may read Secrets through another binding (checked cluster-wide); netatlas will not use it.`;
  const ownTokens = { subresource: 'token', name: ACCOUNT, namespace: NAMESPACE };
  const besideRelease = owner === 'release';
  /** What a check's other answer does: stops the setup with a reason, or sends a note and lets it go on. */
  type Otherwise = { stop: string } | { note: string };
  const checks: { asks: string; review: unknown; allowed: boolean; otherwise: Otherwise }[] = [
    { asks: 'list pods', review: accessReview('list', 'pods', ''), allowed: true, otherwise: { stop: may('list', 'pods') } },
    ...(['get', 'list', 'watch'] as const).map((verb) => ({ asks: `${verb} secrets`, review: accessReview(verb, 'secrets', ''), allowed: false, otherwise: { stop: readsSecrets } })),
    // Beside an access release only the release's upgrade adds the renew Role, so the reason names that upgrade.
    {
      asks: `create serviceaccounts/token ${ACCOUNT} in ${NAMESPACE}`,
      review: accessReview('create', 'serviceaccounts', '', ownTokens),
      allowed: true,
      otherwise: { stop: besideRelease ? releaseLacksRenew(name) : mayNotRenew(name) },
    },
    { asks: 'create serviceaccounts/token', review: accessReview('create', 'serviceaccounts', '', { subresource: 'token' }), allowed: false, otherwise: { stop: mayMakeOthers(name) } },
    // Beside an access release the release decides what the account may do, and the setup made no writer role there.
    // The setup goes on and names the upgrade that adds the release's own, which then needs no setup again; until then
    // Apply with netatlas's account says the account may not change NetworkPolicies there.
    mode === 'writer'
      ? {
          asks: 'update networkpolicies',
          review: accessReview(...CHANGE_POLICIES),
          allowed: true,
          otherwise: besideRelease ? { note: upgradeWithWriter(name) } : { stop: may('update', 'networkpolicies') },
        }
      : {
          asks: 'update networkpolicies',
          review: accessReview(...CHANGE_POLICIES),
          allowed: false,
          otherwise: { stop: `netatlas's account in ${name} may still change NetworkPolicies through another binding.` },
        },
  ];
  for (const { asks, review: question, allowed, otherwise } of checks) {
    const step = `create SelfSubjectAccessReview ${asks}`;
    const answer = await ask(account, paste.server, 'POST', SELF_SUBJECT_ACCESS_REVIEWS, { body: question });
    if (answer.type !== 'ok') throw new Stop(cannot(step, name, answer));
    c.send(stepLine(step, answer));
    if (reviewAllows(answer.body) === allowed) continue;
    if ('note' in otherwise) c.send(noteLine(otherwise.note));
    else throw new Stop(otherwise.stop);
  }

  const record: AddedRecord = {
    server: paste.server,
    caData: paste.caData,
    token,
    mode,
    rules: rulesHash(c.rules.reader, c.rules.writer, c.rules.renew, c.rules.logs),
    version: RELEASE_VERSIONS.netatlas,
    at: deps.now().toISOString(),
    issuedAt: receivedAt.toISOString(),
    expiresAt: issued.expiresAt,
  };
  checkpoint();
  const kept = await deps.patchRecord(name, record);
  if (kept.type !== 'ok') throw new Stop(notKept(name, clustersSecret, kept));
  c.send(stepLine(`patch Secret ${clustersSecret} in ${namespace}`, kept));
  return record;
}

/** Runs a setup to its end and never rejects. Every setup that connected logs one line: set-up, or setup-failed. */
async function setUp(c: Setup): Promise<void> {
  // Aborted before it connected: nothing was done in any cluster, so there is nothing to log.
  if (c.signal.aborted) return;
  const log = (event: 'set-up' | 'setup-failed') => c.deps.log(logLine('cluster', { event, cluster: c.name, server: c.host, ...c.signedIn.by }));
  try {
    const record = await steps(c);
    c.deps.start(c.name, record);
    c.send(resultLine({ ok: true }));
    log('set-up');
  } catch (err) {
    // A throw that is not a Stop is named by its error code alone, never by its message, which could quote anything.
    const reason = err instanceof Stop ? err.reason : cannotReach(c.paste.server, unreachableReason(err));
    // What a setup made in the cluster stays when it fails, so the log records each one, aborted ones too.
    if (reason !== null) c.send(resultLine({ failed: reason }));
    log('setup-failed');
  }
}

/** A stream of JSON lines, which stops taking lines once the reader cancels it. */
function lineStream(onCancel: () => void): { stream: ReadableStream<Uint8Array>; send(line: string): void; close(): void } {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      open = false;
      onCancel();
    },
  });
  return {
    stream,
    send(line) {
      if (open) controller?.enqueue(encoder.encode(`${line}\n`));
    },
    close() {
      if (!open) return;
      open = false;
      controller?.close();
    },
  };
}

/**
 * The checks of a setup request that answer before anything connects, in order: the Host, whether the person may add a
 * cluster (login.proxy.writers), whether start() has made the store, the body (application/json of at most 262,144
 * bytes), the name (a values entry with another login than added is read from the values), the paste and its server. A refused paste or server answers its one result line; a setup before
 * start answers 503 with the status GET /api/clusters gives then, `starting`, and the message the Add cluster page
 * shows, which reads only `message`; every other refusal answers `{ message }`. A person who may not add one is refused
 * before the body is read, so that refusal's log line names no cluster.
 */
async function checked(request: Request, signedIn: SignedIn, deps: SetupDeps): Promise<Response | { name: string; paste: Paste; host: string }> {
  const misdirected = misdirectedRequest(request, deps.settings.hosts);
  if (misdirected) return misdirected;
  const notAWriter = refusedToWrite(signedIn, 'add');
  if (notAWriter) {
    deps.log(logLine('cluster', { event: 'setup-refused', ...signedIn.by }));
    return refusal(notAWriter.status, notAWriter.message);
  }
  if (!deps.started) return Response.json({ ...healthBody(false), message: STARTING }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  const read = await readJson(request, { maxBytes: MAX_BODY_BYTES, notJson: NOT_JSON, malformed: MALFORMED });
  if ('status' in read) return refusal(read.status, read.message);
  const asked = askedOf(read.body);
  if (asked === undefined) return refusal(400, MALFORMED);
  const { name } = asked;
  if (!isNamespaceName(name)) return refusal(400, NOT_A_LABEL);
  if (deps.listed(name))
    return refusal(409, `netatlas already reads a cluster named ${name} from its values. Only a values entry with clusters[].login.type: added can be added on the page.`);
  const paste = readPaste(asked.kubeconfig, asked.token);
  if ('refused' in paste) return resultResponse(paste.refused);
  // A record of netatlas 0.5.x is not read, so it holds the name to no server: setting the name up again replaces it.
  const before = deps.added(name);
  if (before !== undefined && !('old' in before) && !sameServer(before.server, paste.server))
    return refusal(409, `${name} is set up for ${hostOf(before.server)}. Remove it first to set it up with another server.`);
  const server = checkServer(paste.server);
  if ('refused' in server) return resultResponse(server.refused);
  return { name, paste, host: server.url.hostname };
}

/**
 * POST /api/clusters, for a session: sets the cluster up and answers a stream of JSON lines, one per step as it
 * happens, ending with the result. It answers as soon as the setup starts. A person who leaves aborts the request,
 * which gives the cluster's name back at once and stops the setup before its next request; an abort during the
 * record's own patch still keeps the record.
 */
export async function setupResponse(request: Request, signedIn: SignedIn, deps: SetupDeps): Promise<Response> {
  const asked = await checked(request, signedIn, deps);
  if (asked instanceof Response) return asked;
  const rules = deps.rules;
  const slots = setupSlots();
  const taken = slots.take(asked.name);
  if (taken === 'name') return refusal(409, `${asked.name} is being set up.`);
  if (taken === 'install') return refusal(429, TWO_AT_A_TIME);
  let held = true;
  const giveBack = () => {
    if (held) slots.giveBack(asked.name);
    held = false;
  };
  const left = new AbortController();
  const leave = () => {
    left.abort();
    giveBack();
  };
  const lines = lineStream(leave);
  request.signal.addEventListener('abort', leave, { once: true });
  // A listener never hears an abort that came before it was added.
  if (request.signal.aborted) leave();
  void setUp({ ...asked, rules, signedIn, deps, signal: left.signal, send: lines.send }).finally(() => {
    request.signal.removeEventListener('abort', leave);
    giveBack();
    lines.close();
  });
  return new Response(lines.stream, { headers: STREAM_HEADERS });
}
