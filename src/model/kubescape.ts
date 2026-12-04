// Kubescape's summaries, read field by field into typed values. Kubescape is another project's API, so
// nothing about a record is assumed: each field netatlas uses is checked, and a record that lacks one is
// named as unreadable with the field it lacks, rather than shown with a guess.
import { compareText } from './classes';
import { field, isRecord, text } from './is-record';

export const KUBESCAPE_API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';

/**
 * The version of Kubescape's chart this release was tested with, which a page names when a Kubescape does not serve
 * what netatlas reads. scripts/release-versions.sh holds it to Chart.yaml's dependency kubescape-operator.
 */
export const KUBESCAPE_CHART = '1.42.0';

/** The containers Istio adds to a pod, so their findings can be told apart from the workload's own. */
export const ISTIO_CONTAINERS: ReadonlySet<string> = new Set(['istio-proxy', 'istio-init', 'istio-validation']);

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export interface Counts {
  readonly critical: number;
  readonly high: number;
  readonly medium: number;
  readonly low: number;
  readonly other: number;
}

export interface RecordRef {
  readonly namespace: string;
  readonly name: string;
}

/** The workload (or, for an RBAC record, the ServiceAccount, or a cluster-wide thing such as a Namespace) a record is about. */
export interface Subject {
  /** null: a cluster-wide thing, which only a configuration result can be about. */
  readonly namespace: string | null;
  /** Lower case: Kubescape writes it lower case on the vulnerability side and capitalised on the configuration side. */
  readonly kind: string;
  readonly name: string;
}

/**
 * Whether a record is about the workload. Kinds are compared without case because the vulnerability side writes
 * `deployment` and the configuration side and the profiles `Deployment` (Subject.kind is already lower case; the
 * workload's kind is as Kubernetes writes it).
 */
export const isAbout = (s: Subject, workload: { readonly namespace: string; readonly kind: string; readonly name: string }): boolean =>
  s.namespace === workload.namespace && s.kind === workload.kind.toLowerCase() && s.name === workload.name;

/**
 * The vulnerabilities in packages whose files the container ran or opened while Kubescape learned it: counts with
 * the list they come from, unknown, or a count netatlas could not read.
 */
export type Loaded =
  | { readonly kind: 'counts'; readonly counts: Counts; readonly manifest: RecordRef | null }
  | { readonly kind: 'not-known' }
  | { readonly kind: 'cannot-read'; readonly reason: string };

export interface VulnSummary {
  readonly record: RecordRef;
  readonly subject: Subject;
  readonly container: string;
  readonly status: string;
  /** ISO time of the scan. */
  readonly scannedAt: string;
  /** The image tag up to its digest; null when Kubescape wrote none. */
  readonly image: string | null;
  readonly counts: Counts;
  /** The full vulnerability manifest behind the counts; null when the scan stored none. */
  readonly manifest: RecordRef | null;
  readonly loaded: Loaded;
}

export interface ConfigSummary {
  readonly record: RecordRef;
  readonly subject: Subject;
  readonly kindAsWritten: string;
  readonly rbac: { readonly role: string; readonly binding: string } | null;
  readonly scannedAt: string;
  readonly failed: Counts;
  /** The failed controls only, sorted by id. */
  readonly controls: readonly { readonly id: string; readonly severity: Severity | 'other' }[];
  /** Which write of the record this is (`revisionOf`); null when it has no resourceVersion. */
  readonly revision: string | null;
}

/**
 * A record that could not be read. When its labels could still be read, it names what it is about and its
 * container, so the row it belongs to says cannot read; null where they could not.
 */
export type Unreadable = {
  readonly kind: 'unreadable';
  readonly record: RecordRef | null;
  readonly subject: Subject | null;
  readonly container: string | null;
  readonly reason: string;
  /** A profile's pod template hash, absent where its labels name none, so the model counts it with its version's records. */
  readonly templateHash?: string;
};

export type RecordRead<T> =
  | { readonly kind: 'read'; readonly value: T }
  | { readonly kind: 'emptied'; readonly record: RecordRef; readonly subject: Subject | null; readonly container: string | null; readonly templateHash?: string }
  | Unreadable;

export type Side = 'vulnerabilities' | 'configuration';

export interface FindingsData {
  readonly vulnerabilities: readonly VulnSummary[];
  readonly configurations: readonly ConfigSummary[];
  readonly emptied: readonly { readonly side: Side; readonly record: RecordRef; readonly subject: Subject | null; readonly container: string | null }[];
  readonly unreadable: readonly { readonly side: Side; readonly record: RecordRef | null; readonly subject: Subject | null; readonly container: string | null; readonly reason: string }[];
}

const NAMESPACE_LABEL = 'kubescape.io/workload-namespace';
const KIND_LABEL = 'kubescape.io/workload-kind';
const NAME_LABEL = 'kubescape.io/workload-name';
export const CONTAINER_LABEL = 'kubescape.io/workload-container-name';
export const STATUS_ANNOTATION = 'kubescape.io/status';
/** Most severe first. */
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];
// Kubescape's grades below low; the page has no column for them, so they are counted together.
const OTHER_SEVERITIES = ['negligible', 'unknown'] as const;

type Failure = Unreadable;
export const unreadable = (record: RecordRef | null, reason: string, about: { readonly subject: Subject; readonly container?: string } | null = null): Failure => ({
  kind: 'unreadable',
  record,
  subject: about?.subject ?? null,
  container: about?.container ?? null,
  reason,
});

export interface Envelope {
  readonly record: RecordRef;
  readonly labels: Readonly<Record<string, unknown>>;
  readonly annotations: Readonly<Record<string, unknown>>;
  readonly spec: unknown;
  readonly revision: string | null;
}

/**
 * Which write of a Kubernetes object `metadata` describes: its resourceVersion, after its uid. Kubescape's
 * resourceVersion is a counter of the object that starts again at 1 when the object is deleted and written
 * again (its cleanup deletes results no pod runs), so the uid tells the two writes apart; an object
 * without a uid is told apart by its creation time. null without a resourceVersion.
 */
export function revisionOf(metadata: unknown): string | null {
  const version = text(field(metadata, 'resourceVersion'));
  if (!version) return null;
  return `${text(field(metadata, 'uid')) ?? text(field(metadata, 'creationTimestamp')) ?? ''}/${version}`;
}

/** The parts every record of Kubescape's shares, or why the item is not a record at all. */
export function readEnvelope(item: unknown): Envelope | Failure {
  if (!isRecord(item)) return unreadable(null, 'it is not an object');
  const metadata = item.metadata;
  const namespace = text(field(metadata, 'namespace'));
  const name = text(field(metadata, 'name'));
  if (!namespace || !name) return unreadable(null, 'it has no metadata.namespace or no metadata.name');
  const labels = field(metadata, 'labels');
  const annotations = field(metadata, 'annotations');
  return { record: { namespace, name }, labels: isRecord(labels) ? labels : {}, annotations: isRecord(annotations) ? annotations : {}, spec: item.spec, revision: revisionOf(metadata) };
}

/**
 * What a record is about, as its labels name it, with the kind as Kubescape wrote it. Kubescape writes no
 * namespace label on a configuration result about a cluster-wide thing (the trial's scan of the Namespace
 * `default`), so on that side a missing namespace means cluster-wide. A container always runs in a
 * namespace, so a vulnerability result or a container's profile without one names no workload.
 */
export function readSubject(e: Envelope, side: Side | 'profiles'): { readonly subject: Subject; readonly kindAsWritten: string } | Failure {
  const required = side === 'configuration' ? [KIND_LABEL, NAME_LABEL] : [NAMESPACE_LABEL, KIND_LABEL, NAME_LABEL];
  const missing = required.find((label) => !text(e.labels[label]));
  if (missing) return unreadable(e.record, `it has no ${missing} label`);
  const kindAsWritten = String(e.labels[KIND_LABEL]);
  return { subject: { namespace: text(e.labels[NAMESPACE_LABEL]) ?? null, kind: kindAsWritten.toLowerCase(), name: String(e.labels[NAME_LABEL]) }, kindAsWritten };
}

export const isFailure = (v: object): v is Failure => 'kind' in v && v.kind === 'unreadable';

/** The subject for an emptied record, or null when its labels do not name one: an emptied record is still shown. */
export function subjectOrNull(e: Envelope, side: Side | 'profiles'): Subject | null {
  const s = readSubject(e, side);
  return isFailure(s) ? null : s.subject;
}

/** A severity count, which Kubescape writes as `{ all: N, relevant: N }` on the vulnerability side. */
function readCount(severities: unknown, severity: string, key: 'all' | 'relevant' = 'all'): number | undefined {
  const n = field(field(severities, severity), key);
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

/** The counts by grade from `count`, with Kubescape's grades below low as other. */
const countsBy = (count: (severity: string) => number): Counts => ({
  critical: count('critical'),
  high: count('high'),
  medium: count('medium'),
  low: count('low'),
  other: OTHER_SEVERITIES.reduce((sum, severity) => sum + count(severity), 0),
});

/** A reference's list, or null when it names no namespace to ask in. */
const refOf = (ref: unknown): RecordRef | null => {
  const name = text(field(ref, 'name')), namespace = text(field(ref, 'namespace'));
  return name && namespace ? { namespace, name } : null;
};

/**
 * The loaded counts. kubevuln names the list of loaded packages only when it scanned with relevancy, so without that
 * name a count is no loaded count, and none is shown as 0; with it, a grade it left out (omitempty) is 0. A count that
 * is not a number loses the loaded side only: the counts of every package still read.
 */
function readLoaded(spec: unknown, severities: unknown): Loaded {
  const ref = field(field(spec, 'vulnerabilitiesRef'), 'relevant');
  if (!text(field(ref, 'name'))) return { kind: 'not-known' };
  const unread = [...SEVERITIES, ...OTHER_SEVERITIES].find((severity) => {
    const n = field(field(severities, severity), 'relevant');
    return n !== undefined && readCount(severities, severity, 'relevant') === undefined;
  });
  if (unread) return { kind: 'cannot-read', reason: `its count of loaded ${unread} vulnerabilities is not a number` };
  return { kind: 'counts', counts: countsBy((severity) => readCount(severities, severity, 'relevant') ?? 0), manifest: refOf(ref) };
}

export function readVulnSummary(item: unknown): RecordRead<VulnSummary> {
  const e = readEnvelope(item);
  if (isFailure(e)) return e;
  const status = text(e.annotations[STATUS_ANNOTATION]);
  if (!status) return unreadable(e.record, `it has no ${STATUS_ANNOTATION} annotation`);
  const ref = field(field(e.spec, 'vulnerabilitiesRef'), 'all');
  const manifestName = text(field(ref, 'name'));
  // A plain LIST and every watch event answer each summary with zeroed counts and an empty reference;
  // only a GET or a fullSpec LIST carries the counts. Every ready summary a GET returns names its manifest,
  // even an image with no findings, so a ready summary without one is such a body: a zero there is not a
  // scan result.
  if (status === 'ready' && !manifestName) {
    return { kind: 'emptied', record: e.record, subject: subjectOrNull(e, 'vulnerabilities'), container: text(e.labels[CONTAINER_LABEL]) ?? null };
  }
  const subject = readSubject(e, 'vulnerabilities');
  if (isFailure(subject)) return subject;
  const container = text(e.labels[CONTAINER_LABEL]);
  if (!container) return unreadable(e.record, `it has no ${CONTAINER_LABEL} label`, subject);
  const about = { subject: subject.subject, container };
  // A finite number can still be outside the dates a Date holds (microseconds would be), and toISOString
  // throws on such a Date, so the Date itself is checked.
  const scannedAt = new Date(Number(text(e.annotations['kubescape.io/timestamp'])) * 1000);
  if (Number.isNaN(scannedAt.getTime())) return unreadable(e.record, 'it has no kubescape.io/timestamp annotation in seconds', about);
  const severities = field(e.spec, 'severities');
  const missing = [...SEVERITIES, ...OTHER_SEVERITIES].find((severity) => readCount(severities, severity) === undefined);
  if (missing) return unreadable(e.record, `it has no count of ${missing} vulnerabilities`, about);
  const counts = countsBy((severity) => readCount(severities, severity) ?? 0);
  // The tag annotation carries the digest after '@'; the page names the image by its tag.
  const tag = text(e.annotations['kubescape.io/image-tag']);
  const digestAt = tag?.indexOf('@') ?? -1;
  return {
    kind: 'read',
    value: {
      record: e.record,
      subject: subject.subject,
      container,
      status,
      scannedAt: scannedAt.toISOString(),
      image: tag ? (digestAt === -1 ? tag : tag.slice(0, digestAt)) : null,
      counts,
      manifest: refOf(ref),
      loaded: readLoaded(e.spec, severities),
    },
  };
}

/** A severity as the page groups it; Kubescape writes it capitalised (`High`), with grades below low (`Negligible`) as other. */
export function severityOf(written: string): Severity | 'other' {
  const lower = written.toLowerCase();
  return (SEVERITIES as readonly string[]).includes(lower) ? (lower as Severity) : 'other';
}

/** One entry of a scan's `spec.controls`, keyed `key`, with its status as written, or why it cannot be read. */
export function readControl(key: string, control: unknown): { readonly id: string; readonly severity: Severity | 'other'; readonly status: string } | { readonly reason: string } {
  const id = text(field(control, 'controlID'));
  const written = text(field(field(control, 'severity'), 'severity'));
  const status = text(field(field(control, 'status'), 'status'));
  if (!id || !written || !status) return { reason: `its control ${key} has no controlID, severity or status` };
  return { id, severity: severityOf(written), status };
}

/** `namespace/name`, or the name alone for a cluster-wide role or binding, whose namespace label is empty. */
const qualified = (namespace: string | undefined, name: string): string => (namespace ? `${namespace}/${name}` : name);

export function readConfigSummary(item: unknown): RecordRead<ConfigSummary> {
  const e = readEnvelope(item);
  if (isFailure(e)) return e;
  const controls = field(e.spec, 'controls');
  // A plain LIST and every watch event answer spec.controls as null; only a GET or a fullSpec LIST carries
  // the controls, so a record without them has no result to show, not a clean one.
  if (!isRecord(controls)) return { kind: 'emptied', record: e.record, subject: subjectOrNull(e, 'configuration'), container: null };
  const subject = readSubject(e, 'configuration');
  if (isFailure(subject)) return subject;
  const createdAt = text(e.annotations['kubescape.io/report-created-at']);
  const scannedAt = createdAt ? new Date(createdAt) : undefined;
  if (!scannedAt || Number.isNaN(scannedAt.getTime())) return unreadable(e.record, 'it has no kubescape.io/report-created-at annotation with a time', subject);
  let rbac: ConfigSummary['rbac'] = null;
  if (e.labels['kubescape.io/rbac-resource'] === 'true') {
    const role = text(e.labels['kubescape.io/role-name']);
    const binding = text(e.labels['kubescape.io/rolebinding-name']);
    if (!role) return unreadable(e.record, 'it has no kubescape.io/role-name label', subject);
    if (!binding) return unreadable(e.record, 'it has no kubescape.io/rolebinding-name label', subject);
    rbac = {
      role: qualified(text(e.labels['kubescape.io/role-namespace']), role),
      binding: qualified(text(e.labels['kubescape.io/rolebinding-namespace']), binding),
    };
  }
  const failed: Record<Severity | 'other', number> = { critical: 0, high: 0, medium: 0, low: 0, other: 0 };
  const failedControls: { id: string; severity: Severity | 'other' }[] = [];
  for (const [key, control] of Object.entries(controls)) {
    const c = readControl(key, control);
    if ('reason' in c) return unreadable(e.record, c.reason, subject);
    if (c.status !== 'failed') continue;
    failed[c.severity] += 1;
    failedControls.push({ id: c.id, severity: c.severity });
  }
  failedControls.sort((a, b) => compareText(a.id, b.id));
  return {
    kind: 'read',
    value: { record: e.record, subject: subject.subject, kindAsWritten: subject.kindAsWritten, rbac, scannedAt: scannedAt.toISOString(), failed, controls: failedControls, revision: e.revision },
  };
}

/** The address of one of Kubescape's records of `kind` (its plural, such as `containerprofiles`). */
export const recordPath = (kind: string, ref: RecordRef): string => `${KUBESCAPE_API}/namespaces/${encodeURIComponent(ref.namespace)}/${kind}/${encodeURIComponent(ref.name)}`;

/** By namespace, then name; a missing record first. */
export const byRecord = (a: RecordRef | null, b: RecordRef | null): number =>
  compareText(a?.namespace ?? '', b?.namespace ?? '') || compareText(a?.name ?? '', b?.name ?? '');

/**
 * Both lists of summaries read into one value. Each list is sorted by record, so two reads of the same
 * records compare equal as JSON whatever order the API answered in.
 */
export function findingsData(vulnItems: readonly unknown[], configItems: readonly unknown[]): FindingsData {
  const vulnerabilities: VulnSummary[] = [];
  const configurations: ConfigSummary[] = [];
  const emptied: FindingsData['emptied'][number][] = [];
  const unread: FindingsData['unreadable'][number][] = [];
  const sort = <T>(side: Side, r: RecordRead<T>, into: T[]): void => {
    if (r.kind === 'read') into.push(r.value);
    else if (r.kind === 'emptied') emptied.push({ side, record: r.record, subject: r.subject, container: r.container });
    else unread.push({ side, record: r.record, subject: r.subject, container: r.container, reason: r.reason });
  };
  for (const item of vulnItems) sort('vulnerabilities', readVulnSummary(item), vulnerabilities);
  for (const item of configItems) sort('configuration', readConfigSummary(item), configurations);
  return {
    vulnerabilities: vulnerabilities.sort((a, b) => byRecord(a.record, b.record)),
    configurations: configurations.sort((a, b) => byRecord(a.record, b.record)),
    emptied: emptied.sort((a, b) => byRecord(a.record, b.record) || compareText(a.side, b.side)),
    unreadable: unread.sort((a, b) => byRecord(a.record, b.record) || compareText(a.side, b.side) || compareText(a.reason, b.reason)),
  };
}
