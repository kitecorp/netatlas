import { ApiException } from '@kubernetes/client-node';
import { CANNOT_APPLY, CANNOT_CREATE, capitalised, count, isKubernetesName, isNamespaceName, KUBERNETES_NAME_RULE } from '@/model/format';
import { field, isRecord, text } from '@/model/is-record';
import { codeOf, PROBE_TIMEOUT_CODE } from '@/model/status';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { misdirectedRequest } from './hosts';
import { logLine } from './log-line';
import { APPLY_TIMEOUT_MS } from './policy-writes';
import { readJson } from './read-json';
import type { ClusterConfig } from './registry';
import { TOKEN_CHARACTERS } from './secret-file';
import type { Settings } from './settings';
import { refusedToWrite, type SignedIn } from './signed-in';
import { trimPolicy } from './sources/trim';
import type { ClusterEntry } from './store';

// Apply, which replaces a policy, and the create are the writes netatlas makes, each for a session. A write names
// whose account it uses: netatlas's own login for the cluster, which netatlas itself refuses in mode viewer, to a person
// not in login.proxy.writers and in the namespaces of apply.refusedNamespaces, because in Kubernetes that account may
// write NetworkPolicies in every namespace; or the person's own token, which lives only in this request: it is never
// logged, stored, or put in an answer, and a Kubernetes message that repeats it has it replaced. Kubernetes decides
// what the token may do.

/** Whose account a write uses: netatlas's own login for the cluster, or the person's token for this one request. */
export type ApplyAs = { as: 'netatlas' } | { as: 'token'; token: string };

export interface ApplyRequest {
  credential: ApplyAs;
  resourceVersion: string;
  spec: NetworkPolicySpec;
  /** The body's `metadata.namespace` (bodyNamespace). The write goes to the address's namespace only. */
  namespace: unknown;
}

export interface CreateRequest {
  credential: ApplyAs;
  name: string;
  spec: NetworkPolicySpec;
  /** The body's `metadata.namespace` (bodyNamespace). The create goes to the address's namespace only. */
  namespace: unknown;
}

export interface ApplyTarget {
  cluster: string;
  namespace: string;
  name: string;
}

/** Where a create writes; the policy's name comes with the request. */
type CreateTarget = { cluster: string; namespace: string };

export interface ApplyDeps {
  /** The install's mode and refused namespaces, which decide where netatlas's account writes, and the hosts it answers to. */
  settings: Pick<Settings, 'mode' | 'refusedNamespaces' | 'hosts'>;
  /** The store's entry, which holds the policy a replace starts from. */
  cluster(name: string): ClusterEntry | undefined;
  /** The cluster's registry entry, which a create reads alone: the policy it makes is in no store yet. */
  config(name: string): ClusterConfig | undefined;
  /** Writes with the person's token as the only credential. */
  replace(c: ClusterConfig, token: string, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  create(c: ClusterConfig, token: string, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  /** Writes with netatlas's own login for the cluster, the one it reads the cluster with. */
  replaceAsNetatlas(c: ClusterConfig, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  createAsNetatlas(c: ClusterConfig, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  log(line: string): void;
}

type ApplyRefusal = { status: 400 | 401 | 403 | 404 | 409 | 422 | 503 | 504; message: string };
/** A request refused before it was read into an ApplyRequest or a CreateRequest. */
type BodyRefusal = { status: 400 | 413 | 415; message: string };
export type ApplyResult = { status: 200; policy: NetworkPolicyObject } | ApplyRefusal;
export type CreateResult = { status: 201; name: string; namespace: string } | ApplyRefusal;

const TYPE = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' };
/** aws-iam-authenticator refuses longer tokens, and no other Kubernetes token comes near it. */
export const LONGEST_TOKEN_BYTES = 16_384;
/**
 * The most of a request's body netatlas reads, for a write and for a cluster's setup. The reader stops there, before
 * any JSON is parsed, so no caller can make the server hold a body of any size.
 */
export const MAX_BODY_BYTES = 262_144;

const MALFORMED = 'The request needs a token, a resourceVersion and a spec.';
const MALFORMED_CREATE = 'The request needs a token, a name and a spec.';
/** A token over LONGEST_TOKEN_BYTES, as a reason after other words ("setup failed: ..."); Apply's message starts it capitalised. */
export const TOKEN_TOO_LONG = 'the token is longer than any Kubernetes token.';
const TOO_LONG = capitalised(TOKEN_TOO_LONG);
const NOT_A_NAMESPACE = 'That is not a namespace name.';
const GONE = 'This policy is no longer in the cluster.';
const CHANGED = "The policy changed in the cluster after you opened it, so nothing was written. Copy your YAML, then reload to start from the cluster's version.";
const NOT_JSON = 'netatlas takes the policy as application/json.';
const AS_NEEDED = 'The request needs "as": "netatlas" or "token".';
const OTHER_NAMESPACE = "The policy's namespace is not the one in the address. Nothing was written.";
const VIEWER_ONLY = 'This netatlas is installed in mode viewer: Apply takes your own token.';
const refusedNamespace = (namespace: string) => `netatlas does not apply with its own account in ${namespace} (apply.refusedNamespaces). Apply with your own token.`;
const readAccessOnly = (cluster: string) => `netatlas's account may not change NetworkPolicies in ${cluster}: it was given read access only. Apply with your own token.`;
const loginNotAccepted = (cluster: string) => `${cluster} did not accept netatlas's own login. Apply with your own token.`;
/** A cluster name the registry does not hold, as every write route that names a cluster refuses it. */
export const unknownCluster = (cluster: string) => `netatlas does not know a cluster named ${cluster}.`;
/** The write may or may not have reached the cluster before the time limit `timeoutMs`, so the message claims neither. */
export const noAnswerInTime = (timeoutMs: number): string =>
  `The cluster did not answer within ${count(timeoutMs / 1000, 'second', 'seconds')}, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version.`;
const NO_ANSWER_IN_TIME = noAnswerInTime(APPLY_TIMEOUT_MS);
/** A create's time out: what it says may be in the cluster is the new policy, not a change. */
const CREATE_NO_ANSWER_IN_TIME = `The cluster did not answer within ${count(APPLY_TIMEOUT_MS / 1000, 'second', 'seconds')}, so netatlas cannot tell whether the policy was created. Copy your YAML, then reload to see whether the cluster has it.`;
/** Used when a refusal carries no Status message. */
const REASONS: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 422: 'Unprocessable Entity' };

/** The token trimmed, because a pasted token keeps its trailing newline, or the refusal of one no header can carry. */
function tokenOf(token: unknown, malformed: string): string | { status: 400; message: string } {
  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (Buffer.byteLength(trimmed, 'utf8') > LONGEST_TOKEN_BYTES) return { status: 400, message: TOO_LONG };
  if (!TOKEN_CHARACTERS.test(trimmed)) return { status: 400, message: malformed };
  return trimmed;
}

const hasPodSelector = (spec: unknown): boolean => isRecord(spec) && isRecord(spec.podSelector);

/** The account `as` names. A token goes with `as: token` only; netatlas's account keeps none the body also carries. */
function credentialOf(body: Record<string, unknown>, malformed: string): ApplyAs | { status: 400; message: string } {
  if (body.as === 'netatlas') return { as: 'netatlas' };
  if (body.as !== 'token') return { status: 400, message: AS_NEEDED };
  const token = tokenOf(body.token, malformed);
  return typeof token === 'string' ? { as: 'token', token } : token;
}

/**
 * The body's `metadata.namespace`, where Kubernetes reads a policy's namespace, as it was sent: null when it is absent or
 * null, which names none. Any other value, a number or an empty text among them, is kept as it is, so the check before
 * the write compares it with the address's namespace exactly and refuses it unless it is that text.
 */
const bodyNamespace = (body: Record<string, unknown>): unknown => field(body.metadata, 'namespace') ?? null;

/** Checks the whole body before anything is written. */
export function parseApplyRequest(body: unknown): ApplyRequest | { status: 400; message: string } {
  if (!isRecord(body)) return { status: 400, message: MALFORMED };
  const credential = credentialOf(body, MALFORMED);
  if ('status' in credential) return credential;
  const { resourceVersion, spec } = body;
  if (typeof resourceVersion !== 'string' || resourceVersion === '') return { status: 400, message: MALFORMED };
  if (!hasPodSelector(spec)) return { status: 400, message: MALFORMED };
  return { credential, resourceVersion, spec: spec as NetworkPolicySpec, namespace: bodyNamespace(body) };
}

/** Checks the whole body before anything is sent, and keeps only the credential, the name, the spec and the policy's namespace. */
export function parseCreateRequest(body: unknown): CreateRequest | { status: 400; message: string } {
  if (!isRecord(body)) return { status: 400, message: MALFORMED_CREATE };
  const credential = credentialOf(body, MALFORMED_CREATE);
  if ('status' in credential) return credential;
  const { name, spec } = body;
  if (typeof name !== 'string' || !isKubernetesName(name)) return { status: 400, message: KUBERNETES_NAME_RULE };
  if (!hasPodSelector(spec)) return { status: 400, message: MALFORMED_CREATE };
  return { credential, name, spec: spec as NetworkPolicySpec, namespace: bodyNamespace(body) };
}

/** The person's token, which a Kubernetes message that repeats it has replaced; null for netatlas's own account. */
const tokenIn = (credential: ApplyAs): string | null => (credential.as === 'token' ? credential.token : null);

/** A field of the V1Status Kubernetes sends with a refusal, which client-node keeps as text in the body. */
function statusField(body: unknown, name: 'message' | 'reason'): string | undefined {
  try {
    return text(field(typeof body === 'string' ? JSON.parse(body) : body, name));
  } catch {
    return undefined;
  }
}

/**
 * What Kubernetes' answer means for the person; an error that is not an answer is a cluster netatlas cannot reach.
 * `token` is the person's, replaced wherever Kubernetes' message repeats it; null for netatlas's own account.
 */
function refusal(err: unknown, cluster: string, token: string | null): ApplyRefusal {
  if (codeOf(err) === PROBE_TIMEOUT_CODE) return { status: 504, message: NO_ANSWER_IN_TIME };
  if (!(err instanceof ApiException)) return { status: 503, message: CANNOT_APPLY };
  const code: number = err.code;
  switch (code) {
    case 401:
      return { status: 401, message: `Kubernetes did not accept this token. Check that it is for ${cluster} and has not expired.` };
    case 404:
      return { status: 404, message: GONE };
    case 409:
      return { status: 409, message: CHANGED };
    case 400:
    case 403:
    case 422: {
      const said = statusField(err.body, 'message') ?? REASONS[code] ?? '';
      return { status: code, message: `Kubernetes refused the change: ${token === null ? said : said.split(token).join('[token]')}` };
    }
    default:
      return { status: 503, message: CANNOT_APPLY };
  }
}

/**
 * Whether a refusal says the account lacks the right to `verb`. A 403 also comes from a namespace being deleted, a
 * quota or an admission webhook, so only the authorizer's, or one with no message, says so. The authorizer's message is
 * forbiddenMessage in the apiserver's endpoints/handlers/responsewriters/errors.go, "User %q cannot %s resource %q ...",
 * after "<resource> is forbidden: ", with the object's name between them when the URL names one (an update's does).
 */
function lacksRight(err: ApiException<unknown>, verb: 'create' | 'update'): boolean {
  if (err.code !== 403) return false;
  const message = statusField(err.body, 'message');
  return message === undefined || new RegExp(` is forbidden: User ".*" cannot ${verb} resource "`).test(message);
}

/**
 * What a refusal of netatlas's own account means, where the token's words would not be true; undefined for an answer
 * that reads as it does for a token. A missing right is the one that account was not given. A 401 says the cluster did
 * not take netatlas's login, and answers 503, so that a person never reads netatlas's own failed login as the end of
 * their session.
 */
function netatlasRefusal(err: unknown, cluster: string, verb: 'create' | 'update'): ApplyRefusal | undefined {
  if (!(err instanceof ApiException)) return undefined;
  if (lacksRight(err, verb)) return { status: 403, message: readAccessOnly(cluster) };
  if (err.code === 401) return { status: 503, message: loginNotAccepted(cluster) };
  return undefined;
}

/**
 * What Kubernetes' answer to a create means: the policy is new, so a 404 is the namespace, and a 409
 * AlreadyExists is the name taken. Only a missing right (lacksRight) gets the sentence about the verb; any
 * other answer reads as it does for Apply, with Kubernetes' own reason.
 */
function createRefusal(err: unknown, t: CreateTarget, name: string, credential: ApplyAs): ApplyRefusal {
  const own = credential.as === 'netatlas' ? netatlasRefusal(err, t.cluster, 'create') : undefined;
  if (own) return own;
  if (err instanceof ApiException) {
    if (lacksRight(err, 'create')) return { status: 403, message: `Your token may not create NetworkPolicies in ${t.namespace}. It needs the verb create on networkpolicies there.` };
    if (err.code === 404) return { status: 404, message: `There is no namespace named ${t.namespace} in ${t.cluster}. Nothing was created.` };
    if (err.code === 409 && statusField(err.body, 'reason') === 'AlreadyExists')
      return { status: 409, message: `A NetworkPolicy named ${name} already exists in ${t.namespace}. Nothing was changed. Choose another name, or open that policy.` };
  }
  const r = refusal(err, t.cluster, tokenIn(credential));
  // Apply's words for a time out and an unreachable cluster name a change applied; a create names the policy created.
  if (r.status === 504) return { status: 504, message: CREATE_NO_ANSWER_IN_TIME };
  return r.message === CANNOT_APPLY ? { status: r.status, message: CANNOT_CREATE } : r;
}

/**
 * The checks before any write, in this order, the first that fails giving the refusal. Both accounts write only in the
 * address's namespace, so a body whose policy names another is refused, before the refused namespaces are read.
 * netatlas's own account then writes only in mode writer, only for a person in login.proxy.writers (refusedToWrite; the
 * mode's refusal comes first, since in mode viewer that account writes for nobody), and never in a namespace of
 * apply.refusedNamespaces, which holds netatlas's own namespace too (the chart adds it), so the same name is refused in
 * every cluster, its own added under a second name among them. The person's token passes the last three: Kubernetes
 * decides what it may do.
 */
function refusedBeforeWrite(namespace: string, req: { credential: ApplyAs; namespace: unknown }, settings: ApplyDeps['settings'], signedIn: SignedIn): ApplyRefusal | undefined {
  if (req.namespace !== null && req.namespace !== namespace) return { status: 400, message: OTHER_NAMESPACE };
  if (req.credential.as === 'token') return undefined;
  if (settings.mode !== 'writer') return { status: 403, message: VIEWER_ONLY };
  const notAWriter = refusedToWrite(signedIn, 'apply');
  if (notAWriter) return notAWriter;
  if (settings.refusedNamespaces.includes(namespace)) return { status: 403, message: refusedNamespace(namespace) };
  return undefined;
}

async function decide(t: ApplyTarget, req: ApplyRequest, deps: ApplyDeps): Promise<ApplyResult> {
  const entry = deps.cluster(t.cluster);
  if (!entry) return { status: 404, message: unknownCluster(t.cluster) };
  if (entry.status.state !== 'reachable') return { status: 503, message: CANNOT_APPLY };
  const current = entry.resources?.networkPolicies.find((p) => p.metadata.namespace === t.namespace && p.metadata.name === t.name);
  if (!current) return { status: 404, message: GONE };
  if (current.metadata.resourceVersion !== req.resourceVersion) return { status: 409, message: CHANGED };
  // Everything the cluster holds stays, the fields the editor never models among them; only the spec
  // changes, and the draft's resourceVersion makes Kubernetes refuse the write if the policy moved on.
  const kept = trimPolicy(current, TYPE);
  const body: NetworkPolicyObject = { ...kept, metadata: { ...kept.metadata, resourceVersion: req.resourceVersion }, spec: req.spec };
  try {
    const { credential } = req;
    const written = credential.as === 'netatlas' ? await deps.replaceAsNetatlas(entry.config, body) : await deps.replace(entry.config, credential.token, body);
    return { status: 200, policy: trimPolicy(written, TYPE) };
  } catch (err) {
    return (req.credential.as === 'netatlas' ? netatlasRefusal(err, t.cluster, 'update') : undefined) ?? refusal(err, t.cluster, tokenIn(req.credential));
  }
}

async function create(t: CreateTarget, req: CreateRequest, deps: ApplyDeps): Promise<CreateResult> {
  // Next.js decodes each path parameter, so `%2e%2e` arrives as `..`, and client-node would then send the
  // write to another path of the API server than the namespace's policies.
  if (!isNamespaceName(t.namespace)) return { status: 400, message: NOT_A_NAMESPACE };
  const config = deps.config(t.cluster);
  if (!config) return { status: 404, message: unknownCluster(t.cluster) };
  // Built from the checked fields alone, so nothing else the request carries reaches the cluster.
  const body: NetworkPolicyObject = { ...TYPE, metadata: { name: req.name, namespace: t.namespace }, spec: req.spec };
  try {
    const { credential } = req;
    await (credential.as === 'netatlas' ? deps.createAsNetatlas(config, body) : deps.create(config, credential.token, body));
    // What the cluster added to the policy stays out of the answer.
    return { status: 201, name: req.name, namespace: t.namespace };
  } catch (err) {
    return createRefusal(err, t, req.name, req.credential);
  }
}

/**
 * Apply's one log line. The names come from the URL, which Next.js decodes; logLine keeps a newline in one from starting
 * a line that looks like another Apply. `as` is the account the body named, null for a body refused before it was parsed
 * whole, whose values are logged nowhere; the last field names who wrote (SignedIn.by): `session`, the session's tag and
 * never its cookie, or `user`, the name the proxy gave.
 */
const applyLine = (t: { cluster: string; namespace: string | null; name: string | null }, status: number, action: 'create' | 'replace', as: ApplyAs['as'] | null, signedIn: SignedIn) =>
  logLine('apply', { cluster: t.cluster, namespace: t.namespace, name: t.name, status, action, as, ...signedIn.by });

/**
 * A create's log line. The namespace is logged only when it passed its rule, and a caller passes the
 * name only once it passed its own, so neither logs a value its check refused, a pasted token among them.
 * The cluster is logged as the URL gave it, also where the registry holds no cluster of that name.
 */
const createLine = (t: CreateTarget, name: string | null, status: number, as: ApplyAs['as'] | null, signedIn: SignedIn) =>
  applyLine({ cluster: t.cluster, namespace: isNamespaceName(t.namespace) ? t.namespace : null, name }, status, 'create', as, signedIn);

/** Replaces one NetworkPolicy with the account the request names, and never one that changed since the draft began. */
async function applyPolicy(t: ApplyTarget, req: ApplyRequest, deps: ApplyDeps, signedIn: SignedIn): Promise<ApplyResult> {
  const result = refusedBeforeWrite(t.namespace, req, deps.settings, signedIn) ?? (await decide(t, req, deps));
  deps.log(applyLine(t, result.status, 'replace', req.credential.as, signedIn));
  return result;
}

/** Creates one NetworkPolicy in the registry's cluster with the account the request names. A name already taken is refused, never replaced. */
async function createInCluster(t: CreateTarget, req: CreateRequest, deps: ApplyDeps, signedIn: SignedIn): Promise<CreateResult> {
  const result = refusedBeforeWrite(t.namespace, req, deps.settings, signedIn) ?? (await create(t, req, deps));
  deps.log(createLine(t, req.name, result.status, req.credential.as, signedIn));
  return result;
}

/** The body as JSON, for both write routes, refused with `malformed` when it is not JSON. */
const readBody = (request: Request, malformed: string) => readJson(request, { maxBytes: MAX_BODY_BYTES, notJson: NOT_JSON, malformed });

const messageResponse = (r: { status: number; message: string }) => Response.json({ message: r.message }, { status: r.status });

/**
 * The PUT route's answer: `{ policy }` on 200, `{ message }` otherwise, which the editor reads. The body is never logged.
 * The route checked the session; the Host comes first here, before the body is read, as for the setup and the removal.
 */
export async function applyResponse(request: Request, t: ApplyTarget, deps: ApplyDeps, signedIn: SignedIn): Promise<Response> {
  const misdirected = misdirectedRequest(request, deps.settings.hosts);
  if (misdirected) return misdirected;
  const refuse = (r: BodyRefusal) => {
    deps.log(applyLine(t, r.status, 'replace', null, signedIn));
    return messageResponse(r);
  };
  const read = await readBody(request, MALFORMED);
  if ('status' in read) return refuse(read);
  const req = parseApplyRequest(read.body);
  if ('status' in req) return refuse(req);
  const result = await applyPolicy(t, req, deps, signedIn);
  return result.status === 200 ? Response.json({ policy: result.policy }, { status: 200 }) : messageResponse(result);
}

/**
 * The POST route's answer: the policy's name and namespace on 201, `{ message }` otherwise. The body is never logged.
 * The route checked the session; the Host comes first here, before the body is read, as for the setup and the removal.
 */
export async function createResponse(request: Request, t: CreateTarget, deps: ApplyDeps, signedIn: SignedIn): Promise<Response> {
  const misdirected = misdirectedRequest(request, deps.settings.hosts);
  if (misdirected) return misdirected;
  const refuse = (r: BodyRefusal) => {
    deps.log(createLine(t, null, r.status, null, signedIn));
    return messageResponse(r);
  };
  const read = await readBody(request, MALFORMED_CREATE);
  if ('status' in read) return refuse(read);
  const req = parseCreateRequest(read.body);
  if ('status' in req) return refuse(req);
  const result = await createInCluster(t, req, deps, signedIn);
  return result.status === 201 ? Response.json({ name: result.name, namespace: result.namespace }, { status: 201 }) : messageResponse(result);
}
