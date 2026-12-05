import { field, text } from './is-record';

// What the page shows of a cluster added from it: each line of a setup as it comes, the form to set a cluster up again,
// and the commands a removal leaves. In the model, so the setup's server code and the page
// name the same label and namespace, and a test reads the same words the page shows.

/** The label on what a setup makes: a later setup changes only what carries it, and the removal commands delete by it. */
export const MANAGED_BY = 'app.kubernetes.io/managed-by';
export const SETUP_MANAGER = 'netatlas-setup';
/** Where netatlas's account lives in a cluster it sets up: the namespace an access release of the chart uses too. */
export const ACCESS_NAMESPACE = 'netatlas-access';

const BY_SETUP = `${MANAGED_BY}=${SETUP_MANAGER}`;

/** The rule for a cluster's name: the form says it under the field, and the setup refuses another name with it. */
export const NOT_A_LABEL = "A cluster name is a DNS label: lower case letters, digits and '-', at most 63 characters.";

/**
 * Where a command for a cluster added on the page names the person's kubectl context for it: the placeholder the docs
 * and the chart's notes write in the same commands. netatlas's name for a cluster is not that context, and a context of
 * that name may be another cluster's.
 */
export const CONTEXT_PLACEHOLDER = '<cluster>';

/** Said before every command that names a context for a cluster added on the page: what goes in the placeholder's place. */
export const ownContextSentence = (cluster: string): string => `Use your own kubectl context for ${cluster} in place of ${CONTEXT_PLACEHOLDER}.`;

/**
 * What someone with admin in the cluster runs to remove what a setup made there: the account, the Role and RoleBinding
 * that let it renew its own token, the token Secret an earlier release's setup made, the Role and RoleBinding that let
 * it read the node agent's log in `kubescapeNamespace` (settings' kubescapeNamespace, where the setup made them), then
 * the cluster roles, and the namespace last, only once no access release is left in it, since the commands delete only
 * what carries the setup's label and a namespace an access release made carries none. They name the context with the
 * placeholder, which ownContextSentence explains above them.
 */
export function removalCommands(kubescapeNamespace: string): readonly string[] {
  const context = CONTEXT_PLACEHOLDER;
  return [
    `kubectl --context ${context} -n ${ACCESS_NAMESPACE} delete serviceaccount,role,rolebinding,secret -l ${BY_SETUP}`,
    `kubectl --context ${context} -n ${kubescapeNamespace} delete role,rolebinding -l ${BY_SETUP}`,
    `kubectl --context ${context} delete clusterrolebinding,clusterrole -l ${BY_SETUP}`,
    `# Last, and only when no Helm release is left there (helm --kube-context ${context} -n ${ACCESS_NAMESPACE} list prints none):`,
    `kubectl --context ${context} delete namespace -l ${BY_SETUP}`,
  ];
}

/** What every note on a cluster added on the page asks, when the person must paste a kubeconfig for it again. */
export const setUpAgain = (cluster: string): string => `Set it up again: paste a kubeconfig for ${cluster}.`;

/** "Set it up again": the form to add a cluster, with the name filled in. */
export const setUpAgainPath = (cluster: string): string => `/clusters/add?${new URLSearchParams({ name: cluster }).toString()}`;

/** The link that leads to setting a cluster up again: its words, its address and its spoken label. */
export function setUpAgainLink(cluster: string): { readonly text: string; readonly href: string; readonly label: string } {
  const text = 'Set it up again';
  return { text, href: setUpAgainPath(cluster), label: `${text}: ${cluster}` };
}

/** What one line of a setup shows: its text, and for the last line whether the cluster was set up. */
export interface ShownLine {
  readonly text: string;
  readonly result: 'set up' | 'failed' | null;
}

/** The result line of a setup that set the cluster up; every other result is `setup failed: <reason>`. */
const SET_UP = 'set up';
/**
 * Shown for a line that is none of the three a setup sends, as something between the browser and netatlas could send.
 * The line itself is never shown: nothing on the page repeats what netatlas did not write.
 */
export const UNREADABLE_LINE = 'netatlas sent a line this page cannot read.';

function parsed(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * One line of the stream POST /api/clusters answers, as the page shows it. The setup sends three kinds, each one JSON
 * object: a step (`<step>: <status>`, or the reason netatlas wrote when no status came back); a note, which stops
 * nothing and shows as its text where it came; and the last line, the result, `set up` or `setup failed: <reason>`.
 */
export function shownLine(line: string): ShownLine {
  const v = parsed(line);
  const result = text(field(v, 'result'));
  if (result !== undefined) return { text: result, result: result === SET_UP ? 'set up' : 'failed' };
  const note = text(field(v, 'note'));
  if (note !== undefined) return { text: note, result: null };
  const step = text(field(v, 'step'));
  const status = field(v, 'status');
  const outcome = typeof status === 'number' ? String(status) : text(field(v, 'reason'));
  return step !== undefined && outcome !== undefined ? { text: `${step}: ${outcome}`, result: null } : { text: UNREADABLE_LINE, result: null };
}
