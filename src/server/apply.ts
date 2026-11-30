import { ApiException } from '@kubernetes/client-node';
import { CANNOT_APPLY, CANNOT_CREATE, count, isKubernetesName, isNamespaceName, KUBERNETES_NAME_RULE } from '@/model/format';
import { field, isRecord, text } from '@/model/is-record';
import { codeOf, PROBE_TIMEOUT_CODE } from '@/model/status';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { APPLY_TIMEOUT_MS } from './policy-writes';
import type { ClusterConfig } from './registry';
import { TOKEN_CHARACTERS } from './secret-file';
import { trimPolicy } from './sources/trim';
import type { ClusterEntry } from './store';

// Apply, which replaces a policy, and the create are the writes netatlas makes. Each writes with the
// person's own token, which lives only in this request: it is never logged, stored, or put in an answer,
// and a Kubernetes message that repeats it has it replaced.

export interface ApplyRequest {
  token: string;
  resourceVersion: string;
  spec: NetworkPolicySpec;
}

export interface CreateRequest {
  token: string;
  name: string;
  spec: NetworkPolicySpec;
}

export interface ApplyTarget {
  cluster: string;
  namespace: string;
  name: string;
}

/** Where a create writes; the policy's name comes with the request. */
type CreateTarget = { cluster: string; namespace: string };

export interface ApplyDeps {
  /** The store's entry, which holds the policy a replace starts from. */
  cluster(name: string): ClusterEntry | undefined;
  /** The registry's entry, which a create reads alone: the policy it makes is in no store yet. */
  config(name: string): ClusterConfig | undefined;
  replace(c: ClusterConfig, token: string, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  create(c: ClusterConfig, token: string, body: NetworkPolicyObject): Promise<NetworkPolicyObject>;
  log(line: string): void;
}

type ApplyRefusal = { status: 400 | 401 | 403 | 404 | 409 | 422 | 503 | 504; message: string };
/** A request refused before it was read into an ApplyRequest or a CreateRequest. */
type BodyRefusal = { status: 400 | 413 | 415; message: string };
export type ApplyResult = { status: 200; policy: NetworkPolicyObject } | ApplyRefusal;
export type CreateResult = { status: 201; name: string; namespace: string } | ApplyRefusal;

const TYPE = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' };
/** aws-iam-authenticator refuses longer tokens, and no other Kubernetes token comes near it. */
const LONGEST_TOKEN_BYTES = 16_384;
/**
 * The most of a request's body netatlas reads. The reader stops there, before any JSON is parsed, so no
 * caller can make the server hold a body of any size.
 */
const MAX_BODY_BYTES = 262_144;

const MALFORMED = 'The request needs a token, a resourceVersion and a spec.';
const MALFORMED_CREATE = 'The request needs a token, a name and a spec.';
const TOO_LONG = 'The token is longer than any Kubernetes token.';
const TOO_LARGE = 'The request is larger than netatlas takes.';
const NOT_A_NAMESPACE = 'That is not a namespace name.';
const GONE = 'This policy is no longer in the cluster.';
const CHANGED = "The policy changed in the cluster after you opened it, so nothing was written. Copy your YAML, then reload to start from the cluster's version.";
const NOT_JSON = 'netatlas takes the policy as application/json.';
const unknownCluster = (cluster: string) => `netatlas does not know a cluster named ${cluster}.`;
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

/** Checks the whole body before anything is written. */
export function parseApplyRequest(body: unknown): ApplyRequest | { status: 400; message: string } {
  if (!isRecord(body)) return { status: 400, message: MALFORMED };
  const { token, resourceVersion, spec } = body;
  const trimmed = tokenOf(token, MALFORMED);
  if (typeof trimmed !== 'string') return trimmed;
  if (typeof resourceVersion !== 'string' || resourceVersion === '') return { status: 400, message: MALFORMED };
  if (!hasPodSelector(spec)) return { status: 400, message: MALFORMED };
  return { token: trimmed, resourceVersion, spec: spec as NetworkPolicySpec };
}

/** Checks the whole body before anything is sent, and keeps only the token, the name and the spec. */
export function parseCreateRequest(body: unknown): CreateRequest | { status: 400; message: string } {
  if (!isRecord(body)) return { status: 400, message: MALFORMED_CREATE };
  const { token, name, spec } = body;
  const trimmed = tokenOf(token, MALFORMED_CREATE);
  if (typeof trimmed !== 'string') return trimmed;
  if (typeof name !== 'string' || !isKubernetesName(name)) return { status: 400, message: KUBERNETES_NAME_RULE };
  if (!hasPodSelector(spec)) return { status: 400, message: MALFORMED_CREATE };
  return { token: trimmed, name, spec: spec as NetworkPolicySpec };
}

/** A field of the V1Status Kubernetes sends with a refusal, which client-node keeps as text in the body. */
function statusField(body: unknown, name: 'message' | 'reason'): string | undefined {
  try {
    return text(field(typeof body === 'string' ? JSON.parse(body) : body, name));
  } catch {
    return undefined;
  }
}

/** What Kubernetes' answer means for the person; an error that is not an answer is a cluster netatlas cannot reach. */
function refusal(err: unknown, cluster: string, token: string): ApplyRefusal {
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
      const message = (statusField(err.body, 'message') ?? REASONS[code] ?? '').split(token).join('[token]');
      return { status: code, message: `Kubernetes refused the change: ${message}` };
    }
    default:
      return { status: 503, message: CANNOT_APPLY };
  }
}

/**
 * The message of the authorizer's refusal, the one 403 that says the token lacks a right: forbiddenMessage
 * in the apiserver's endpoints/handlers/responsewriters/errors.go, "User %q cannot %s resource %q ...",
 * after "<resource> is forbidden: ", with the object's name between them when the URL names one.
 */
const AUTHORIZER_REFUSAL = / is forbidden: User ".*" cannot create resource "/;

/**
 * What Kubernetes' answer to a create means: the policy is new, so a 404 is the namespace, and a 409
 * AlreadyExists is the name taken. A 403 also comes from a namespace being deleted, a quota or an
 * admission webhook, so only the authorizer's, or one with no message, reads as a missing right; any
 * other answer reads as it does for Apply, with Kubernetes' own reason.
 */
function createRefusal(err: unknown, t: CreateTarget, name: string, token: string): ApplyRefusal {
  if (err instanceof ApiException) {
    const message = statusField(err.body, 'message');
    if (err.code === 403 && (message === undefined || AUTHORIZER_REFUSAL.test(message)))
      return { status: 403, message: `Your token may not create NetworkPolicies in ${t.namespace}. It needs the verb create on networkpolicies there.` };
    if (err.code === 404) return { status: 404, message: `There is no namespace named ${t.namespace} in ${t.cluster}. Nothing was created.` };
    if (err.code === 409 && statusField(err.body, 'reason') === 'AlreadyExists')
      return { status: 409, message: `A NetworkPolicy named ${name} already exists in ${t.namespace}. Nothing was changed. Choose another name, or open that policy.` };
  }
  const r = refusal(err, t.cluster, token);
  // Apply's words for a time out and an unreachable cluster name a change applied; a create names the policy created.
  if (r.status === 504) return { status: 504, message: CREATE_NO_ANSWER_IN_TIME };
  return r.message === CANNOT_APPLY ? { status: r.status, message: CANNOT_CREATE } : r;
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
    return { status: 200, policy: trimPolicy(await deps.replace(entry.config, req.token, body), TYPE) };
  } catch (err) {
    return refusal(err, t.cluster, req.token);
  }
}

async function create(t: CreateTarget, req: CreateRequest, deps: ApplyDeps): Promise<CreateResult> {
  // Next.js decodes each path parameter, so `%2e%2e` arrives as `..`, and client-node would then send the
  // person's token to another path of the API server than the namespace's policies.
  if (!isNamespaceName(t.namespace)) return { status: 400, message: NOT_A_NAMESPACE };
  const config = deps.config(t.cluster);
  if (!config) return { status: 404, message: unknownCluster(t.cluster) };
  // Built from the checked fields alone, so nothing else the request carries reaches the cluster.
  const body: NetworkPolicyObject = { ...TYPE, metadata: { name: req.name, namespace: t.namespace }, spec: req.spec };
  try {
    await deps.create(config, req.token, body);
    // What the cluster added to the policy stays out of the answer.
    return { status: 201, name: req.name, namespace: t.namespace };
  } catch (err) {
    return createRefusal(err, t, req.name, req.token);
  }
}

// The names come from the URL, which Next.js decodes, so they are written as JSON: a newline in one
// stays escaped and cannot start a line that looks like another Apply. JSON.stringify leaves U+0085,
// U+2028 and U+2029 as they are, and a log reader may start a line at each, so they are escaped too.
const BREAKS_JSON_KEEPS = /[\u0085\u2028\u2029]/g;
const logLine = (t: { cluster: string; namespace: string | null; name: string | null }, status: number, action: 'create' | 'replace') =>
  `apply ${JSON.stringify({ cluster: t.cluster, namespace: t.namespace, name: t.name, status, action }).replace(BREAKS_JSON_KEEPS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}`;

/**
 * A create's log line. The namespace is logged only when it passed its rule, and a caller passes the
 * name only once it passed its own, so neither logs a value its check refused, a pasted token among them.
 * The cluster is logged as the URL gave it, also where the registry holds no cluster of that name.
 */
const createLine = (t: CreateTarget, name: string | null, status: number) =>
  logLine({ cluster: t.cluster, namespace: isNamespaceName(t.namespace) ? t.namespace : null, name }, status, 'create');

/** Replaces one NetworkPolicy with the person's token, and never one that changed since the draft began. */
export async function applyPolicy(t: ApplyTarget, req: ApplyRequest, deps: ApplyDeps): Promise<ApplyResult> {
  const result = await decide(t, req, deps);
  deps.log(logLine(t, result.status, 'replace'));
  return result;
}

/** Creates one NetworkPolicy in the registry's cluster with the person's token. A name already taken is refused, never replaced. */
export async function createInCluster(t: CreateTarget, req: CreateRequest, deps: ApplyDeps): Promise<CreateResult> {
  const result = await create(t, req, deps);
  deps.log(createLine(t, req.name, result.status));
  return result;
}

/**
 * The body as JSON, for both write routes. Only application/json is read, and no more than MAX_BODY_BYTES
 * of it: a Content-Length over the cap is refused before a byte is read, and a body that runs past it as
 * soon as it does, before any JSON is parsed. A body that is not JSON is refused with `malformed`.
 */
async function readJson(request: Request, malformed: string): Promise<{ body: unknown } | BodyRefusal> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') return { status: 415, message: NOT_JSON };
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return { status: 413, message: TOO_LARGE };
  if (!request.body) return { status: 400, message: malformed };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      read += next.value.byteLength;
      if (read > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return { status: 413, message: TOO_LARGE };
      }
      chunks.push(next.value);
    }
    // TextDecoder drops a leading byte order mark, as request.json() does.
    return { body: JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) };
  } catch {
    return { status: 400, message: malformed };
  }
}

const messageResponse = (r: { status: number; message: string }) => Response.json({ message: r.message }, { status: r.status });

/** The PUT route's answer: `{ policy }` on 200, `{ message }` otherwise, which the editor reads. The body is never logged. */
export async function applyResponse(request: Request, t: ApplyTarget, deps: ApplyDeps): Promise<Response> {
  const refuse = (r: BodyRefusal) => {
    deps.log(logLine(t, r.status, 'replace'));
    return messageResponse(r);
  };
  const read = await readJson(request, MALFORMED);
  if ('status' in read) return refuse(read);
  const req = parseApplyRequest(read.body);
  if ('status' in req) return refuse(req);
  const result = await applyPolicy(t, req, deps);
  return result.status === 200 ? Response.json({ policy: result.policy }, { status: 200 }) : messageResponse(result);
}

/** The POST route's answer: the policy's name and namespace on 201, `{ message }` otherwise. The body is never logged. */
export async function createResponse(request: Request, t: CreateTarget, deps: ApplyDeps): Promise<Response> {
  const refuse = (r: BodyRefusal) => {
    deps.log(createLine(t, null, r.status));
    return messageResponse(r);
  };
  const read = await readJson(request, MALFORMED_CREATE);
  if ('status' in read) return refuse(read);
  const req = parseCreateRequest(read.body);
  if ('status' in req) return refuse(req);
  const result = await createInCluster(t, req, deps);
  return result.status === 201 ? Response.json({ name: result.name, namespace: result.namespace }, { status: 201 }) : messageResponse(result);
}
