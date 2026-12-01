import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { CONTEXT_PLACEHOLDER, ownContextSentence } from '@/model/add-cluster';
import { isNamespaceName } from '@/model/format';
import { codeOf } from '@/model/status';
import { logLine } from './log-line';
import { ISTIO_DEFAULTS, type ClusterConfig } from './registry';
import { settingsFile } from './settings';
import { recordOf, type AddedRecord, type SetupMode } from './setup';

// The clusters added on the page, as `<release>-clusters` keeps them: one record per cluster, holding netatlas's own
// token there, from which netatlas reads the cluster at once and again at every start.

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

/** The rules this release grants netatlas's account in a cluster it sets up, from the chart's two rules files. */
export function releaseRules(): { reader: unknown[]; writer: unknown[] } {
  return { reader: rulesFile('reader-rules.yaml'), writer: rulesFile('writer-rules.yaml') };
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

/** The record a file holds, or undefined when it holds none or cannot be read. */
function recordIn(file: string): AddedRecord | undefined {
  try {
    return recordOf(readFileSync(/* turbopackIgnore: true */ file, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * The records of `<release>-clusters` as the pod mounts it in `dir`, by cluster: one file per cluster, named after it.
 * A folder that is not there holds none. A file that holds no record, or is named other than a cluster may be (a DNS
 * label, as every name in the URLs), is left out with one line that names it and holds nothing of its text: a key
 * written by hand may hold anything, a token included. In the order of the names, so the pages list them alike at every
 * start.
 */
export function readAddedRecords(dir: string): ReadonlyMap<string, AddedRecord> {
  let names: string[];
  try {
    names = readdirSync(/* turbopackIgnore: true */ dir);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return new Map();
    throw err;
  }
  const records = new Map<string, AddedRecord>();
  for (const name of names.filter((n) => !n.startsWith(KUBELET_ENTRY)).sort()) {
    const record = isNamespaceName(name) ? recordIn(join(/* turbopackIgnore: true */ dir, name)) : undefined;
    if (record === undefined) console.log(logLine('cluster', { event: 'record-unreadable', cluster: name }));
    else records.set(name, record);
  }
  return records;
}

/** The config netatlas reads a cluster added on the page with: its record's server and CA, and netatlas's own token there. */
export function addedConfig(name: string, r: AddedRecord): ClusterConfig {
  return { name, server: r.server, ca: { data: r.caData }, login: { type: 'added', token: r.token }, istio: { ...ISTIO_DEFAULTS } };
}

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
    return `netatlas's access in ${cluster} was set up by netatlas ${r.version}, and this release needs other rules. Set it up again: paste a kubeconfig for ${cluster}.`;
  }
  return undefined;
}
