import type { FindingsRow } from '@/model/findings';
import { configurationSummary, trimConfigScan, trimManifest, type ControlDetail, type Match } from '@/model/findings-details';
import type { FindingsSnapshot } from '@/model/findings-status';
import { field } from '@/model/is-record';
import { KUBESCAPE_API, recordPath, revisionOf, type RecordRef } from '@/model/kubescape';
import { readGeneratedPolicy, type GeneratedRead } from '@/model/suggestion';
import { atMost } from './at-most';
import { keptPromises } from './kept-promises';
import { assertSignedIn, type SignedIn } from './signed-in';
import type { KubeAnswer, KubeGet } from './sources/kube-get';
import { statusReason } from './sources/kubescape';

export const DETAILS_CACHE_SIZE = 16;
/**
 * Manifest downloads at a time, in the whole process. A body near the 8 MiB cap takes several times its size
 * once parsed, a workload's page asks for every container's list at once, and the sign-in does not bound
 * how many pages render at once (whoever is signed in may open many), so without a bound a few pages could
 * take the pod's 512Mi.
 */
export const MANIFEST_DOWNLOADS_AT_ONCE = 2;

export type ManifestDetails =
  | { kind: 'read'; matches: readonly Match[] }
  | { kind: 'too-large' }
  | { kind: 'forbidden' }
  | { kind: 'gone' }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'unreadable'; reason: string };

export type ScanDetails =
  | { kind: 'read'; failed: readonly ControlDetail[] }
  | { kind: 'not-stored' }
  | { kind: 'forbidden' }
  | { kind: 'too-large' }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'unreadable'; reason: string };

export interface DetailsReader {
  manifest(ref: RecordRef): Promise<ManifestDetails>;
  /** `revision`: the revision of the workload's configuration summary (`ConfigSummary.revision`), which a kept scan is checked by; null reads it again. */
  configurationScan(ref: RecordRef, revision: string | null): Promise<ScanDetails>;
  /**
   * Kubescape's suggested NetworkPolicy `name` (`suggestionName`) in `namespace`. `key` (`suggestionKey`) names every
   * profile of the workload, an earlier version's too, by uid and resourceVersion: storage builds the suggestion from
   * them when it is asked, so a kept one is read again once one of them is written, deleted or created again.
   */
  generatedPolicy(namespace: string, name: string, key: string): Promise<GeneratedRead>;
}

type Miss = { kind: 'too-large' } | { kind: 'forbidden' } | { kind: 'unavailable'; reason: string };

/** What an answer other than `ok` or 404 says, for a manifest and a scan alike. */
function missOf(answer: Exclude<KubeAnswer, { type: 'ok' }>): Miss {
  switch (answer.type) {
    case 'too-large':
      return { kind: 'too-large' };
    case 'failed':
      return { kind: 'unavailable', reason: answer.reason };
    case 'status':
      return answer.status === 403 ? { kind: 'forbidden' } : { kind: 'unavailable', reason: statusReason(answer.status) };
  }
}

/** The manifest's revision (`revisionOf`), as a list of it by name answers it, or why there is none to ask for. */
async function revisionOfManifest(get: KubeGet, ref: RecordRef): Promise<{ revision: string } | ManifestDetails> {
  const answer = await get.get(`${KUBESCAPE_API}/namespaces/${encodeURIComponent(ref.namespace)}/vulnerabilitymanifests?fieldSelector=metadata.name%3D${encodeURIComponent(ref.name)}`);
  if (answer.type !== 'ok') return answer.type === 'status' && answer.status === 404 ? { kind: 'gone' } : missOf(answer);
  const items = field(answer.body, 'items');
  if (!Array.isArray(items)) return { kind: 'unreadable', reason: 'the list has no items' };
  if (items.length === 0) return { kind: 'gone' };
  const revision = revisionOf(field(items[0], 'metadata'));
  return revision ? { revision } : { kind: 'unreadable', reason: 'the listed manifest has no metadata.resourceVersion' };
}

/** A detail worth keeping: one read, or one above the cap, which stays above it while its revision does not change. */
const worthKeeping = (d: ManifestDetails | ScanDetails | GeneratedRead): boolean => d.kind === 'read' || d.kind === 'too-large';

// On globalThis for the reason store.ts gives, so that the bound holds for the whole process, whichever copy
// of this module a page loads.
const DOWNLOADS = Symbol.for('netatlas.manifest-downloads');
const downloadsHolder = globalThis as typeof globalThis & { [DOWNLOADS]?: ReturnType<typeof atMost> };
const manifestDownload = (downloadsHolder[DOWNLOADS] ??= atMost(MANIFEST_DOWNLOADS_AT_ONCE));

/**
 * Reads a cluster's vulnerability manifests and full configuration scans on demand, through the capped GET.
 *
 * A manifest is per image, shared by every workload and container that runs it, so the same one is asked
 * for from many pages; the last `cacheSize` read are kept, trimmed, and at most MANIFEST_DOWNLOADS_AT_ONCE
 * download at a time. Its resourceVersion is a counter of that object that grows on each rewrite (the
 * trial, "Resource versions"), so a plain list of it by name, whose items are small (their matches emptied),
 * says by name and revision whether a kept list is stale. A configuration scan is kept the same way, by the
 * revision of the workload's configuration summary, which netatlas lists every minute anyway: Kubescape
 * writes the summary again right after each scan it writes (StorePostureReportResults), so a new scan
 * comes with a new summary revision, and the role grants no list of the scans to ask theirs. A suggested
 * NetworkPolicy is kept by the key its caller gives, the revisions of the profiles it is built from.
 * Only a read detail or one above the cap is kept: anything else is asked again on the next call.
 */
export function detailsReader(get: KubeGet, opts: { cacheSize?: number } = {}): DetailsReader {
  const keptManifests = keptPromises<ManifestDetails>(opts.cacheSize ?? DETAILS_CACHE_SIZE, worthKeeping);
  const keptScans = keptPromises<ScanDetails>(opts.cacheSize ?? DETAILS_CACHE_SIZE, worthKeeping);
  const keptSuggestions = keptPromises<GeneratedRead>(opts.cacheSize ?? DETAILS_CACHE_SIZE, worthKeeping);

  async function fetchManifest(ref: RecordRef): Promise<ManifestDetails> {
    const answer = await manifestDownload(() => get.get(recordPath('vulnerabilitymanifests', ref)));
    if (answer.type === 'ok') return trimManifest(answer.body);
    // Removed between the list and the GET.
    if (answer.type === 'status' && answer.status === 404) return { kind: 'gone' };
    return missOf(answer);
  }

  async function fetchScan(ref: RecordRef): Promise<ScanDetails> {
    const answer = await get.get(recordPath('workloadconfigurationscans', ref));
    if (answer.type === 'ok') return trimConfigScan(answer.body);
    // Kubescape stores the full scan only while continuous scanning is on; the summary is there either way.
    if (answer.type === 'status' && answer.status === 404) return { kind: 'not-stored' };
    return missOf(answer);
  }

  async function fetchSuggestion(namespace: string, name: string): Promise<GeneratedRead> {
    const answer = await get.get(recordPath('generatednetworkpolicies', { namespace, name }));
    if (answer.type === 'ok') return readGeneratedPolicy(answer.body);
    if (answer.type === 'status' && answer.status === 404) return { kind: 'missing' };
    return missOf(answer).kind === 'forbidden' ? { kind: 'forbidden' } : { kind: 'failed' };
  }

  return {
    async manifest(ref) {
      const v = await revisionOfManifest(get, ref);
      if (!('revision' in v)) return v;
      return keptManifests.get(`${ref.namespace}/${ref.name}@${v.revision}`, () => fetchManifest(ref));
    },
    async configurationScan(ref, revision) {
      return revision === null ? fetchScan(ref) : keptScans.get(`${ref.namespace}/${ref.name}@${revision}`, () => fetchScan(ref));
    },
    async generatedPolicy(namespace, name, key) {
      return keptSuggestions.get(`${namespace}/${name}@${key}`, () => fetchSuggestion(namespace, name));
    },
  };
}

/** What a workload's page shows below its counts: each scanned container's image list, by container, and its full configuration scan. */
export interface WorkloadDetails {
  readonly manifests: ReadonlyMap<string, ManifestDetails>;
  /** null: nothing was asked for, because the workload has no configuration counts or Kubescape is not read. */
  readonly scan: ScanDetails | null;
}

const NO_DETAILS: WorkloadDetails = { manifests: new Map(), scan: null };

/**
 * A workload's details, asked for at once. Nothing is asked while Kubescape is not read: each GET would
 * wait up to its time limit on a Kubescape that is not answering, and one that is not installed or may not
 * be read has none to give. A list is per image, so Istio's containers ask for the same one, and the
 * reader hands the second the fetch the first started. A container with no counts has no list to ask for.
 * A result whose reference names no namespace for its list points at nothing netatlas can ask for, so it
 * reads as a list no longer in the cluster: the counts are all there is.
 */
export async function workloadDetails(reader: DetailsReader | undefined, findings: FindingsSnapshot, row: FindingsRow | null): Promise<WorkloadDetails> {
  if (!reader || !row || findings.state !== 'read') return NO_DETAILS;
  const gone: ManifestDetails = { kind: 'gone' };
  const scanRef = row.controls.kind === 'counts' ? row.configuration : null;
  const [manifests, scan] = await Promise.all([
    Promise.all(
      [...row.containers, ...row.istio].flatMap((c) => (c.state.kind === 'counts' ? [(c.manifest ? reader.manifest(c.manifest) : Promise.resolve(gone)).then((d) => [c.container, d] as const)] : [])),
    ),
    scanRef ? reader.configurationScan(scanRef, configurationSummary(findings.data, scanRef)?.revision ?? null) : null,
  ]);
  return { manifests: new Map(manifests), scan };
}

// On globalThis for the reason store.ts gives: Next.js loads server modules twice, and register() runs
// from a bundle separate from the route handlers that read the reader.
const KEY = Symbol.for('netatlas.details');
const holder = globalThis as typeof globalThis & { [KEY]?: Map<string, DetailsReader> };

/** Makes `reader` the cluster's, or, given null, removes the cluster's. */
export function registerDetails(cluster: string, reader: DetailsReader | null): void {
  const readers = (holder[KEY] ??= new Map());
  if (reader) readers.set(cluster, reader);
  else readers.delete(cluster);
}

/**
 * The cluster's reader, or undefined while its cluster is not started, for a request requireSession let in: given
 * any other object it throws, as getStore does.
 */
export function detailsOf(signedIn: SignedIn, cluster: string): DetailsReader | undefined {
  assertSignedIn(signedIn);
  return holder[KEY]?.get(cluster);
}
