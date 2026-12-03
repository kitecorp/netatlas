import { unknownCluster } from './apply';
import { misdirectedRequest } from './hosts';
import { answerReason, type KubeAnswer } from './kube-request';
import { logLine } from './log-line';
import type { Settings } from './settings';
import { hostOf, settingUp, type AddedRecord, type OldRecord } from './setup';
import { recordDeps } from './setup-deps';
import { assertSignedIn, refusedToWrite, type SignedIn } from './signed-in';
import { listedLogin, removeCluster } from './start';

// Removing a cluster added on the page: netatlas patches its key in `<release>-clusters` to null, so no later start
// reads it again, then forgets it in this server and logs one line. What the setup made in that cluster stays; the
// page shows the commands that remove it (src/model/add-cluster.ts). A cluster the values list with another login than
// added is removed there; one they list with login type added goes back to waiting to be added on the page.

export interface RemoveDeps {
  settings: Settings;
  /** Whether a setup of that name is under way in this server (settingUp, setup.ts). */
  settingUp(name: string): boolean;
  /** The record of a cluster added on the page, whose server the log line names; a record of netatlas 0.5.x names none. */
  added(name: string): AddedRecord | OldRecord | undefined;
  /** Whether the values list a cluster of that name with a login other than added. */
  listed(name: string): boolean;
  /** Whether the values list a cluster of that name with login type added, which waits until it is added on the page. */
  listedAsAdded(name: string): boolean;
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
  return { ...recordDeps, settingUp, listedAsAdded: (name) => listedLogin(name) === 'added', remove: removeCluster };
}

const refusal = (status: number, message: string): Response => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * DELETE /api/clusters/<cluster>, for a session: 204 once a cluster added on the page is forgotten. The record goes
 * first and the cluster is forgotten only once the patch succeeded: a server that forgot a cluster whose record stayed
 * would read it again at its next start, with nothing on the page to say so. A patch refused or unanswered answers 503
 * and changes nothing, so the page still shows the cluster and Remove can be pressed again. While a setup of the same
 * name runs, the removal answers 409 before it reads or patches anything: that setup would write the record back once
 * it ends. A person not in login.proxy.writers is refused right after the Host's check, before anything is read or
 * patched; the refusal's log line takes the cluster's name from the address. A values entry with login type added that
 * is waiting to be added has no record, and the page shows no Remove for it: a request for it answers 409.
 */
export async function removeResponse(request: Request, cluster: string, signedIn: SignedIn, deps: RemoveDeps): Promise<Response> {
  const misdirected = misdirectedRequest(request, deps.settings.hosts);
  if (misdirected) return misdirected;
  const notAWriter = refusedToWrite(signedIn, 'remove');
  if (notAWriter) {
    deps.log(logLine('cluster', { event: 'remove-refused', cluster, ...signedIn.by }));
    return refusal(notAWriter.status, notAWriter.message);
  }
  if (deps.settingUp(cluster)) return refusal(409, `${cluster} is being set up.`);
  if (deps.listed(cluster)) return refusal(409, `${cluster} is listed in values: remove it there.`);
  const record = deps.added(cluster);
  if (record === undefined && deps.listedAsAdded(cluster)) return refusal(409, `${cluster} was not added on the page, so there is nothing to remove.`);
  if (record === undefined) return refusal(404, unknownCluster(cluster));
  const patched = await deps.patchRecord(cluster, null);
  if (patched.type !== 'ok') return refusal(503, `netatlas could not remove the record of ${cluster} from ${deps.settings.clustersSecret}: ${answerReason(patched)}.`);
  await deps.remove(cluster);
  // A record of netatlas 0.5.x is never read, so the line names no server for it.
  const server: Record<string, string> = 'old' in record ? {} : { server: hostOf(record.server) };
  deps.log(logLine('cluster', { event: 'removed', cluster, ...server, ...signedIn.by }));
  return new Response(null, { status: 204 });
}
