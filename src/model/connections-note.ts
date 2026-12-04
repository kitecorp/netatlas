import { lastData } from './findings-status';
import { KUBESCAPE_PAGE, NODE_AGENT_NEEDS } from './help-links';
import { forbidden } from './format';
import type { ConnectionsData } from './profiles';
import type { ClusterSnapshot } from './types';

/**
 * What a page says about the connections Kubescape saw in a cluster: one note in place of the records (with its link,
 * and whether the grant hints of each login follow), or the records with a line above them and, while Kubescape does
 * not answer, the ISO time they were read, which the view writes in the reader's own zone.
 */
export type ConnectionsNote =
  | { readonly kind: 'none'; readonly text: string; readonly link: string | null; readonly grant: boolean }
  | { readonly kind: 'records'; readonly above: string | null; readonly readAt: string | null };

const NO_RECORD_YET =
  "Kubescape has recorded no connection yet. It starts a container's record a few minutes after it sees the container, and records the containers that were running when it started too.";
const CANNOT_TELL = "netatlas cannot tell whether Kubescape's node agent runs: its role may not read DaemonSets.";
/** What a page says of a Kubescape whose storage gives no answer: for the connections, and for a suggested policy. */
export const NOT_ANSWERING = 'Kubescape is not answering.';

type None = Omit<Extract<ConnectionsNote, { kind: 'none' }>, 'kind'>;
const none = (text: string, more: Partial<None> = {}): ConnectionsNote => ({ kind: 'none', text, link: null, grant: false, ...more });

/**
 * What the node agent's DaemonSet says: the line above the records, and the note for a cluster where Kubescape
 * recorded nothing, which the agent explains. A role that may not list DaemonSets reads none of them, which must not
 * read as an agent that does not run. A DaemonSet none of whose pods is ready runs no agent, as no DaemonSet does.
 */
function nodeAgentSays(c: ClusterSnapshot): { readonly above: string | null; readonly nothing: None } {
  const r = c.resources;
  if (r && forbidden(r, 'daemonsets')) return { above: CANNOT_TELL, nothing: { text: `Kubescape has recorded no connection in this cluster. ${CANNOT_TELL}`, link: null, grant: true } };
  if (r && (r.nodeAgent === null || r.nodeAgent.ready === 0)) {
    return {
      above: "Kubescape's node agent does not run in this cluster now: these records are from when it ran.",
      nothing: { text: "Kubescape's node agent does not run in this cluster, so nothing records connections.", link: NODE_AGENT_NEEDS, grant: false },
    };
  }
  const agent = r?.nodeAgent;
  if (agent && agent.ready < agent.desired) {
    const line = `Kubescape's node agent runs on ${agent.ready} of ${agent.desired} nodes: containers on the others are not recorded.`;
    return { above: line, nothing: { text: `${line} ${NO_RECORD_YET}`, link: NODE_AGENT_NEEDS, grant: false } };
  }
  return { above: null, nothing: { text: NO_RECORD_YET, link: null, grant: false } };
}

/** Whether a read holds anything to show: a profile, or one netatlas could not read, which the page names as such. */
export const holdsRecords = (data: ConnectionsData): boolean => data.profiles.length > 0 || data.unreadable.length > 0;

/**
 * The note on the connections of `c`. `versions` are netatlas's own and the Kubescape chart this release was tested
 * with (KUBESCAPE_CHART), which a Kubescape that does not serve the connections is told.
 */
export function connectionsNote(c: ClusterSnapshot, versions: { readonly netatlas: string; readonly kubescape: string }): ConnectionsNote {
  const s = c.connections ?? { state: 'connecting' };
  switch (s.state) {
    case 'connecting':
      return none('netatlas has not read the connections Kubescape saw yet.');
    case 'not-installed':
      return none('Kubescape is not installed in this cluster', { link: KUBESCAPE_PAGE });
    case 'forbidden':
      return none('netatlas may not read the connections Kubescape saw here.', { grant: true });
    case 'not-served':
      return none(`This Kubescape does not serve the connections it saw. netatlas ${versions.netatlas} was tested with Kubescape's chart ${versions.kubescape}.`);
    case 'unavailable':
      if (!s.last || !holdsRecords(s.last.data)) return none(NOT_ANSWERING);
      return { kind: 'records', above: nodeAgentSays(c).above, readAt: s.last.at.toISOString() };
    case 'read':
      if (!holdsRecords(s.data)) return { kind: 'none', ...nodeAgentSays(c).nothing };
      return { kind: 'records', above: nodeAgentSays(c).above, readAt: null };
  }
}

/** The records a page shows of `c`: only while its note shows records, and while Kubescape does not answer the last ones read. */
export const shownRecords = (c: ClusterSnapshot, note: ConnectionsNote): ConnectionsData | undefined =>
  note.kind === 'records' && c.connections ? lastData(c.connections)?.data : undefined;
