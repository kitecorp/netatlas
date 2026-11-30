// The connections Kubescape's node agent saw, read from its container profiles field by field, as kubescape.ts reads
// the findings: a profile that lacks a field netatlas uses is named as unreadable with the field it lacks.
import { compareText } from './classes';
import { field, isRecord, text } from './is-record';
import {
  byRecord,
  CONTAINER_LABEL,
  isFailure,
  readEnvelope,
  readSubject,
  STATUS_ANNOTATION,
  subjectOrNull,
  unreadable,
  type Envelope,
  type RecordRead,
  type RecordRef,
  type Subject,
  type Unreadable,
} from './kubescape';
import type { LabelSelector } from './types';

const TEMPLATE_HASH_LABEL = 'kubescape.io/instance-template-hash';
const LEARNING_PERIOD_LABEL = 'kubescape.io/learning-period';
const COMPLETION_ANNOTATION = 'kubescape.io/completion';
const SERIES_ANNOTATION = 'kubescape.io/report-series-id';

/** Why a profile above the GET's cap is one netatlas cannot read, never one with no connections; the model words it apart. */
export const PROFILE_TOO_LARGE = 'too large to read';

export interface ProfilePort {
  /** As Kubescape wrote it: a protocol a NetworkPolicy cannot name (ICMP) is still read, and judged not evaluated. */
  readonly protocol: string;
  readonly port: number;
}

/** One peer a container called (egress) or was called by (ingress), as Kubescape names it. */
export interface Neighbour {
  /** internal: a pod of the cluster, named by its selectors; external: an address outside it. */
  readonly type: 'internal' | 'external';
  readonly podSelector: LabelSelector | null;
  readonly namespaceSelector: LabelSelector | null;
  readonly ipAddress: string | null;
  readonly dns: string | null;
  readonly dnsNames: readonly string[];
  readonly ports: readonly ProfilePort[];
}

export interface ProfileRecord {
  readonly uid: string;
  readonly resourceVersion: string;
  readonly record: RecordRef;
  readonly subject: Subject;
  readonly container: string;
  /** The ReplicaSet's pod template hash, which tells a workload's rollouts apart; null for a workload without one. */
  readonly templateHash: string | null;
  readonly learningPeriod: string | null;
  /** Kubescape's own word for where the profile stands, such as `ready` while it learns or `completed`. */
  readonly status: string;
  readonly completion: 'complete' | 'partial' | null;
  /** ISO time the profile was created. */
  readonly created: string;
  readonly ingress: readonly Neighbour[];
  readonly egress: readonly Neighbour[];
}

export interface ConnectionsData {
  /** Sorted by namespace, workload and container. */
  readonly profiles: readonly ProfileRecord[];
  readonly unreadable: readonly Unreadable[];
  /** How large the list of profiles was, and how long it took: reported, never shown. */
  readonly read: { readonly bytes: number; readonly ms: number };
}

/** A copy storage keeps of a profile while it learns, which the list names beside the profile itself. */
export function isShortLivedCopy(item: unknown): boolean {
  const annotations = field(field(item, 'metadata'), 'annotations');
  return isRecord(annotations) && Object.hasOwn(annotations, SERIES_ANNOTATION);
}

/** Which write of a profile an item is, so a poll GETs only the profiles new or written since the last one; null without either. */
export function profileVersion(item: unknown): { readonly uid: string; readonly resourceVersion: string } | null {
  const metadata = field(item, 'metadata');
  const uid = text(field(metadata, 'uid'));
  const resourceVersion = text(field(metadata, 'resourceVersion'));
  return uid && resourceVersion ? { uid, resourceVersion } : null;
}

/**
 * Whether a spec is one a plain list answers: storage zeroes the spec of every item it lists without
 * `resourceVersion=fullSpec` (kubescape/storage's README), while the node agent writes each profile with its image and
 * the architecture it runs on (node-agent's containerprofilemanager/v1/monitoring.go). Its lists of connections are no
 * sign: a GET of a container that made no call and took none holds them as null too.
 */
function isEmptied(spec: unknown): boolean {
  const architectures = field(spec, 'architectures');
  return !text(field(spec, 'imageID')) && !(Array.isArray(architectures) && architectures.length > 0);
}

const selectorOf = (v: unknown): LabelSelector | null | undefined => (v === null || v === undefined ? null : isRecord(v) ? v : undefined);

function readPort(v: unknown): ProfilePort | undefined {
  const protocol = text(field(v, 'protocol'));
  const port = field(v, 'port');
  if (!protocol || typeof port !== 'number' || !Number.isInteger(port)) return undefined;
  return { protocol, port };
}

/** One entry of a spec's list, or why it cannot be read; `entry` names it in the reason. */
function readNeighbour(v: unknown, entry: string): Neighbour | { readonly reason: string } {
  const type = field(v, 'type');
  if (type !== 'internal' && type !== 'external') return { reason: `its ${entry} has no type internal or external` };
  const podSelector = selectorOf(field(v, 'podSelector'));
  const namespaceSelector = selectorOf(field(v, 'namespaceSelector'));
  if (podSelector === undefined || namespaceSelector === undefined) return { reason: `its ${entry} has a selector that is not an object` };
  const names = field(v, 'dnsNames') ?? [];
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return { reason: `its ${entry} has dnsNames that are not a list of names` };
  const portList = field(v, 'ports') ?? [];
  const ports = Array.isArray(portList) ? portList.map(readPort) : [undefined];
  if (ports.includes(undefined)) return { reason: `its ${entry} has a port without a protocol and a whole number` };
  return {
    type,
    podSelector,
    namespaceSelector,
    ipAddress: text(field(v, 'ipAddress')) ?? null,
    dns: text(field(v, 'dns')) ?? null,
    dnsNames: names,
    ports: ports.filter((p) => p !== undefined),
  };
}

/** A spec's list of neighbours, `ingress` or `egress`, which Kubescape writes as null when it holds none. */
function readNeighbours(spec: unknown, side: 'ingress' | 'egress'): readonly Neighbour[] | { readonly reason: string } {
  const list = field(spec, side) ?? [];
  if (!Array.isArray(list)) return { reason: `its spec.${side} is not a list` };
  const neighbours: Neighbour[] = [];
  for (const [i, v] of list.entries()) {
    const n = readNeighbour(v, `spec.${side} entry ${i + 1}`);
    if ('reason' in n) return n;
    neighbours.push(n);
  }
  return neighbours;
}

const completionOf = (v: unknown): ProfileRecord['completion'] => (v === 'complete' || v === 'partial' ? v : null);

/**
 * A container profile as a GET answers it, a list item, which names the profile and holds no connection, or why it
 * cannot be read. One that is not read keeps its template hash, so the model counts it with its own version's records.
 */
export function readProfile(item: unknown): RecordRead<ProfileRecord> {
  const e = readEnvelope(item);
  if (isFailure(e)) return e;
  const r = readEnveloped(e, item);
  const templateHash = text(e.labels[TEMPLATE_HASH_LABEL]);
  return r.kind === 'read' || !templateHash ? r : { ...r, templateHash };
}

function readEnveloped(e: Envelope, item: unknown): RecordRead<ProfileRecord> {
  if (isEmptied(e.spec)) return { kind: 'emptied', record: e.record, subject: subjectOrNull(e, 'profiles'), container: text(e.labels[CONTAINER_LABEL]) ?? null };
  const subject = readSubject(e, 'profiles');
  if (isFailure(subject)) return subject;
  const container = text(e.labels[CONTAINER_LABEL]);
  if (!container) return unreadable(e.record, `it has no ${CONTAINER_LABEL} label`, subject);
  const about = { subject: subject.subject, container };
  const version = profileVersion(item);
  if (!version) return unreadable(e.record, 'it has no metadata.uid or no metadata.resourceVersion', about);
  const status = text(e.annotations[STATUS_ANNOTATION]);
  if (!status) return unreadable(e.record, `it has no ${STATUS_ANNOTATION} annotation`, about);
  const created = text(field(field(item, 'metadata'), 'creationTimestamp'));
  if (!created || Number.isNaN(new Date(created).getTime())) return unreadable(e.record, 'it has no metadata.creationTimestamp with a time', about);
  const ingress = readNeighbours(e.spec, 'ingress');
  if ('reason' in ingress) return unreadable(e.record, ingress.reason, about);
  const egress = readNeighbours(e.spec, 'egress');
  if ('reason' in egress) return unreadable(e.record, egress.reason, about);
  return {
    kind: 'read',
    value: {
      ...version,
      record: e.record,
      subject: subject.subject,
      container,
      templateHash: text(e.labels[TEMPLATE_HASH_LABEL]) ?? null,
      learningPeriod: text(e.labels[LEARNING_PERIOD_LABEL]) ?? null,
      status,
      completion: completionOf(e.annotations[COMPLETION_ANNOTATION]),
      created,
      ingress,
      egress,
    },
  };
}

/**
 * A profile netatlas could not read, named as its list item names it, so the row of its container says cannot read
 * even when the GET of the profile itself answered nothing.
 */
export function unreadableProfile(item: unknown, reason: string): Unreadable {
  const r = readProfile(item);
  const about = r.kind === 'read' ? r.value : r;
  const templateHash = r.kind === 'read' ? r.value.templateHash : r.templateHash;
  return { kind: 'unreadable', record: about.record, subject: about.subject, container: about.container, reason, ...(templateHash ? { templateHash } : {}) };
}

// What a GET answers is the profile, so an emptied one has no connections to show, and none must read as no calls.
const EMPTIED = "Kubescape's storage answered it with its spec emptied, as a plain list does";

const byWorkload = (a: ProfileRecord, b: ProfileRecord): number =>
  compareText(a.subject.namespace ?? '', b.subject.namespace ?? '') ||
  compareText(a.subject.name, b.subject.name) ||
  compareText(a.container, b.container) ||
  compareText(a.subject.kind, b.subject.kind) ||
  byRecord(a.record, b.record);

/**
 * The profiles of one poll read into one value, each list sorted, so two reads of the same profiles compare equal as
 * JSON whatever order storage answered in.
 */
export function connectionsData(reads: readonly RecordRead<ProfileRecord>[], read: ConnectionsData['read']): ConnectionsData {
  const profiles: ProfileRecord[] = [];
  const unread: Unreadable[] = [];
  for (const r of reads) {
    if (r.kind === 'read') profiles.push(r.value);
    else if (r.kind === 'emptied') unread.push({ ...r, kind: 'unreadable', reason: EMPTIED });
    else unread.push(r);
  }
  return {
    profiles: profiles.sort(byWorkload),
    unreadable: unread.sort((a, b) => byRecord(a.record, b.record) || compareText(a.reason, b.reason)),
    read,
  };
}
