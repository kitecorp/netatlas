import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { CONTEXT_PLACEHOLDER, ownContextSentence, setUpAgain } from '@/model/add-cluster';
import { isNamespaceName } from '@/model/format';
import { codeOf } from '@/model/status';
import { logLine } from './log-line';
import { ISTIO_DEFAULTS, type ClusterConfig } from './registry';
import { settingsFile } from './settings';
import { recordOf, type AddedRecord, type OldRecord, type ReleaseRules, type SetupMode } from './setup';
import { utcMinute } from './token-renewal';

// The clusters added on the page, as `<release>-clusters` keeps them: one record per cluster, holding netatlas's own
// token there and when it expires, from which netatlas reads the cluster at once and again at every start.

/**
 * One of the chart's rules files, which its ConfigMap mounts beside settings.json, as parsed: a comment changes
 * nothing, and the setup grants and hashes exactly what the chart grants netatlas in its own cluster.
 */
function rulesFile(file: string): unknown[] {
  // Mounted at run time, so the build must not trace the path (registry.ts says why).
  const path = join(/* turbopackIgnore: true */ dirname(settingsFile()), file);
  const rules: unknown = parse(readFileSync(/* turbopackIgnore: true */ path, 'utf8'));
  if (!Array.isArray(rules)) throw new Error(`netatlas cannot read its rules (${path}): they are not a list.`);
  return rules;
}

/** The rules this release grants netatlas's account in a cluster it sets up, from the chart's four rules files. */
export function releaseRules(): ReleaseRules {
  return { reader: rulesFile('reader-rules.yaml'), writer: rulesFile('writer-rules.yaml'), renew: rulesFile('renew-rules.yaml'), logs: rulesFile('log-rules.yaml') };
}

/** What this release gives a cluster it sets up: the rulesHash of its rules, and the mode it runs in. */
export interface ReleaseAccess {
  rules: string;
  mode: SetupMode;
}

/**
 * The kubelet mounts a Secret as a folder holding a link per key beside two entries of its own, `..data` and the
 * folder of its last write, whose names start so. No key of a Secret may start so (Kubernetes refuses one).
 */
const KUBELET_ENTRY = '..';

/**
 * A record with its text as `<release>-clusters` holds it, base64 of its bytes: what a renewal's patch tests the key
 * against, so it must be the very text the Secret holds, the mounted file's bytes or what the setup wrote, never the
 * record written out again in another form.
 */
export interface StoredRecord {
  record: AddedRecord;
  stored: string;
}

/** A key of `<release>-clusters` as start reads it: a record with its text, or a record of netatlas 0.5.x, whose text is not kept. */
export type ReadRecord = StoredRecord | OldRecord;

/** What a file holds, or undefined when it holds no record or cannot be read. */
function recordIn(file: string): ReadRecord | undefined {
  let bytes: Buffer;
  try {
    bytes = readFileSync(/* turbopackIgnore: true */ file);
  } catch {
    return undefined;
  }
  const record = recordOf(bytes.toString('utf8'));
  if (record === undefined || 'old' in record) return record;
  return { record, stored: bytes.toString('base64') };
}

/**
 * The records of `<release>-clusters` as the pod mounts it in `dir`, by cluster: one file per cluster, named after it.
 * A folder that is not there holds none. A file that holds no record, or is named other than a cluster may be (a DNS
 * label, as every name in the URLs), is left out with one line that names it and holds nothing of its text: a key
 * written by hand may hold anything, a token included. In the order of the names, so the pages list them alike at every
 * start.
 */
export function readAddedRecords(dir: string): ReadonlyMap<string, ReadRecord> {
  let names: string[];
  try {
    names = readdirSync(/* turbopackIgnore: true */ dir);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return new Map();
    throw err;
  }
  const records = new Map<string, ReadRecord>();
  for (const name of names.filter((n) => !n.startsWith(KUBELET_ENTRY)).sort()) {
    const read = isNamespaceName(name) ? recordIn(join(/* turbopackIgnore: true */ dir, name)) : undefined;
    if (read === undefined) console.log(logLine('cluster', { event: 'record-unreadable', cluster: name }));
    else records.set(name, read);
  }
  return records;
}

/**
 * The config of a cluster added on the page that netatlas does not read: its values entry when the values list it with
 * login type added, which gives its Istio settings, Prometheus and cluster domain, else Istio's defaults.
 */
export function shownConfig(name: string, listed?: ClusterConfig): ClusterConfig {
  return { ...(listed ?? { istio: { ...ISTIO_DEFAULTS } }), name, login: { type: 'added' } };
}

/**
 * The config netatlas reads a cluster added on the page with: its record's server and CA, and the rest from its values
 * entry, if any. It holds no token: each request asks for the token netatlas holds then, which a renewal replaces.
 */
export function addedConfig(name: string, r: AddedRecord, listed?: ClusterConfig): ClusterConfig {
  return { ...shownConfig(name, listed), server: r.server, ca: { data: r.caData } };
}

/** Why the pages show a cluster netatlas does not read, and what they tell a person to do about it. */
export interface NotRead {
  reason: string;
  note: string;
}

/** A record whose token expired while netatlas was stopped: the token is not sent, so the cluster is not read. */
export const expiredWhileStopped = (cluster: string, expiresAt: string): NotRead => ({
  reason: `netatlas's token in ${cluster} expired at ${utcMinute(new Date(expiresAt))} UTC, while netatlas was stopped`,
  note: `netatlas's token in ${cluster} expired while netatlas was stopped. ${setUpAgain(cluster)}`,
});

/** A record of netatlas 0.5.x, whose token has no expiry: shown, never read, until it is set up again or removed. */
export const keptByEarlierVersion = (cluster: string, version: string): NotRead => ({
  reason: `netatlas ${version} set up ${cluster} with a token that has no expiry, which this release does not use`,
  note: `${setUpAgain(cluster)} Until then netatlas does not read ${cluster}.`,
});

/** A values entry with login type added and no record: the page gives netatlas its access there. */
export const notAddedYet = (cluster: string): NotRead => ({
  reason: `${cluster} has not been added on the page yet`,
  note: `Add ${cluster} on the page: paste a kubeconfig for it. Its values give its Prometheus and Istio settings; the paste gives netatlas its access there.`,
});

/**
 * What the pages say of a cluster added on the page, from its record, what this release gives a cluster it sets up
 * (`now`), and whether netatlas's account there may change NetworkPolicies (undefined until that is known). An account
 * that may still write in viewer comes first, as it holds a right it should not; setting the cluster up again clears
 * both notes. netatlas reads the cluster all the same.
 */
export function setupNote(cluster: string, r: AddedRecord, now: ReleaseAccess, writeAllowed: boolean | undefined): string | undefined {
  if (now.mode === 'viewer' && writeAllowed === true) {
    return `netatlas's account in ${cluster} may still change NetworkPolicies, from an earlier writer setup. ${ownContextSentence(cluster)} Set it up again with a pasted kubeconfig, or run: kubectl --context ${CONTEXT_PLACEHOLDER} delete clusterrolebinding,clusterrole netatlas-writer`;
  }
  if (r.rules !== now.rules) {
    return `netatlas's access in ${cluster} was set up by netatlas ${r.version}, and this release needs other rules. ${setUpAgain(cluster)}`;
  }
  return undefined;
}
