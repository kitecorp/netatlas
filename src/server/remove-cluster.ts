import { unknownCluster } from './apply';
import { misdirectedRequest } from './hosts';
import { answerReason, type KubeAnswer } from './kube-request';
import { logLine } from './log-line';
import type { Settings } from './settings';
import { hostOf, settingUp, type AddedRecord } from './setup';
import { recordDeps } from './setup-deps';
import { assertSignedIn, type SignedIn } from './signed-in';
import { removeCluster } from './start';

// Removing a cluster added on the page: netatlas patches its key in `<release>-clusters` to null, so no later start
// reads it again, then forgets it in this server and logs one line. What the setup made in that cluster stays; the
// page shows the commands that remove it (src/model/add-cluster.ts). A cluster the values list is removed there.

export interface RemoveDeps {
  settings: Settings;
  /** Whether a setup of that name is under way in this server (settingUp, setup.ts). */
  settingUp(name: string): boolean;
  /** The record of a cluster added on the page, whose server the log line names. */
  added(name: string): AddedRecord | undefined;
  /** Whether the values list a cluster of that name. */
  listed(name: string): boolean;
  /** Removes the cluster's one key from `<release>-clusters`. */
  patchRecord(name: string, record: null): Promise<KubeAnswer>;
  /** Stops reading the cluster and forgets it in this server (removeCluster, start.ts). */
  remove(name: string): Promise<void>;
  log(line: string): void;
}

/** What the removal route gives removeResponse: the records as the setup reads and writes them, and this server's registry. */
export function removeDepsFor(signedIn: SignedIn): RemoveDeps {
  // Only a session requireSession let in may change the records, as only one may read the clusters (store.ts).
  assertSignedIn(signedIn);
  return { ...recordDeps, settingUp, remove: removeCluster };
}

const refusal = (status: number, message: string): Response => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * DELETE /api/clusters/<cluster>, for a session: 204 once a cluster added on the page is forgotten. The record goes
 * first and the cluster is forgotten only once the patch succeeded: a server that forgot a cluster whose record stayed
 * would read it again at its next start, with nothing on the page to say so. A patch refused or unanswered answers 503
 * and changes nothing, so the page still shows the cluster and Remove can be pressed again. While a setup of the same
 * name runs, the removal answers 409 before it reads or patches anything: that setup would write the record back once
 * it ends.
 */
export async function removeResponse(request: Request, cluster: string, signedIn: SignedIn, deps: RemoveDeps): Promise<Response> {
  const misdirected = misdirectedRequest(request, deps.settings.hosts);
  if (misdirected) return misdirected;
  if (deps.settingUp(cluster)) return refusal(409, `${cluster} is being set up.`);
  if (deps.listed(cluster)) return refusal(409, `${cluster} is listed in values: remove it there.`);
  const record = deps.added(cluster);
  if (record === undefined) return refusal(404, unknownCluster(cluster));
  const patched = await deps.patchRecord(cluster, null);
  if (patched.type !== 'ok') return refusal(503, `netatlas could not remove the record of ${cluster} from ${deps.settings.clustersSecret}: ${answerReason(patched)}.`);
  await deps.remove(cluster);
  deps.log(logLine('cluster', { event: 'removed', cluster, server: hostOf(record.server), session: signedIn.tag }));
  return new Response(null, { status: 204 });
}
