// What the Alerts tests read: the recorded alerts as netatlas reads them, Kubescape's rules and rule bindings, and atlas-b's
// shop with alerts kept. The rules are three of the 34 that Kubescape's chart 1.42.0 installs as the Rules object
// `kubescape/default-rules` (its template node-agent/default-rules.yaml), written as the chart writes them, expressions
// trimmed: one on, one off and one on that the chart's own binding does not name.
import type { Alert, AlertFields } from '../alerts';
import type { AgentRead, AlertsRead, ClusterAlerts } from '../alerts-status';
import type { RuleBinding, RuntimeRule } from '../runtime-rules';
import type { ClusterResources, ClusterSnapshot } from '../types';
import { PROD } from './clusters';
import { LINE } from './node-agent-lines';
import { deployment, SHOP } from './shop';

/** The recorded unexpected process alert of the rt shell Deployment, as netatlas reads it from its line. */
export const CP_ALERT: AlertFields = {
  ruleId: 'R0001',
  ruleName: 'Unexpected process launched',
  severity: 1,
  at: '2026-11-29T11:42:50.165Z',
  namespace: 'rt',
  pod: 'shell-5d8858fd7d-rk7qd',
  container: 'app',
  workload: { namespace: 'rt', kind: 'Deployment', name: 'shell' },
  message: 'Unexpected process launched: cp with PID 32303',
  process: '/bin/cp /bin/busybox /dev/shm/echo',
};

/** The recorded service account token alert of kind's local-path-provisioner, as netatlas reads it from its line. */
export const SA_TOKEN_ALERT: AlertFields = {
  ruleId: 'R0006',
  ruleName: 'Unexpected service account token access',
  severity: 5,
  at: '2026-11-29T10:54:52.189Z',
  namespace: 'local-path-storage',
  pod: 'local-path-provisioner-75f7fc7dc5-r8zj5',
  container: 'local-path-provisioner',
  workload: { namespace: 'local-path-storage', kind: 'Deployment', name: 'local-path-provisioner' },
  // The path of the mounted token file is long: it is read from the line, so it is written once.
  message: JSON.parse(LINE.r0006).message,
  process: null,
};

/** The recorded capability alert of the alert-sink Deployment, as netatlas reads it from its line. */
export const CAPABILITY_ALERT: AlertFields = {
  ruleId: 'R0004',
  ruleName: 'Linux Capabilities Anomalies in container',
  severity: 1,
  at: '2026-11-29T11:42:22.007Z',
  namespace: 'alert-sink',
  pod: 'alert-sink-565957d79-cktqs',
  container: 'sink',
  workload: { namespace: 'alert-sink', kind: 'Deployment', name: 'alert-sink' },
  message: 'Unexpected capability used: CAP_SYS_ADMIN in syscall read with PID 14513',
  process: null,
};

/** CP_ALERT at another time, read from the node agent of `node-1`, for a pod named after `n`. */
export const alertAt = (at: string, n: number): Alert => ({ ...CP_ALERT, at, node: 'node-1', pod: `p${n}` });

const R0001 = {
  name: 'Unexpected process launched',
  enabled: true,
  id: 'R0001',
  description: 'Detects unexpected process launches that are not in the baseline',
  expressions: { message: "'Unexpected process launched: ' + event.comm + ' with PID ' + string(event.pid)" },
  profileDependency: 0,
  severity: 1,
  supportPolicy: false,
  isTriggerAlert: true,
  mitreTactic: 'TA0002',
  mitreTechnique: 'T1059',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'process', 'exec', 'applicationprofile'],
};

const R0002 = {
  name: 'Files Access Anomalies in container',
  enabled: false,
  id: 'R0002',
  description: 'Detects unexpected file access that is not in the baseline',
  expressions: { message: "'Unexpected file access detected: ' + event.comm + ' with PID ' + string(event.pid) + ' to ' + event.path" },
  profileDependency: 0,
  severity: 1,
  supportPolicy: false,
  isTriggerAlert: true,
  mitreTactic: 'TA0009',
  mitreTechnique: 'T1005',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'file', 'open', 'applicationprofile'],
};

const R1000 = {
  name: 'Process Executed from /dev/shm',
  enabled: true,
  id: 'R1000',
  description: 'Detecting exec calls whose executable path or working directory is under /dev/shm, a world-writable memory-backed (tmpfs) directory.',
  expressions: { message: "'Process executed from /dev/shm: ' + event.exepath + ' in directory ' + event.cwd" },
  profileDependency: 2,
  severity: 8,
  supportPolicy: false,
  isTriggerAlert: true,
  mitreTactic: 'TA0002',
  mitreTechnique: 'T1059',
  tags: ['context:kubernetes', 'context:host', 'exec', 'signature', 'malicious'],
};

/** The API server's list of Rules objects: one object, `kubescape/default-rules`, with R0001, R0002 and R1000. */
export const RULES = {
  apiVersion: 'kubescape.io/v1',
  kind: 'RulesList',
  metadata: { resourceVersion: '1234' },
  items: [{ apiVersion: 'kubescape.io/v1', kind: 'Rules', metadata: { name: 'default-rules', namespace: 'kubescape' }, spec: { rules: [R0001, R0002, R1000] } }],
};

/** The three rules of RULES as netatlas reads them. */
export const PROCESS_RULE: RuntimeRule = {
  namespace: 'kubescape',
  object: 'default-rules',
  id: 'R0001',
  name: 'Unexpected process launched',
  enabled: true,
  severity: 1,
  tactic: 'TA0002',
  technique: 'T1059',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'process', 'exec', 'applicationprofile'],
};
export const FILES_RULE: RuntimeRule = {
  namespace: 'kubescape',
  object: 'default-rules',
  id: 'R0002',
  name: 'Files Access Anomalies in container',
  enabled: false,
  severity: 1,
  tactic: 'TA0009',
  technique: 'T1005',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'file', 'open', 'applicationprofile'],
};
export const DEV_SHM_RULE: RuntimeRule = {
  namespace: 'kubescape',
  object: 'default-rules',
  id: 'R1000',
  name: 'Process Executed from /dev/shm',
  enabled: true,
  severity: 8,
  tactic: 'TA0002',
  technique: 'T1059',
  tags: ['context:kubernetes', 'context:host', 'exec', 'signature', 'malicious'],
};
export const READ_RULES: readonly RuntimeRule[] = [PROCESS_RULE, FILES_RULE, DEV_SHM_RULE];

/** The chart's binding as these tests change it: it names the unexpected process rule by its ID alone. */
export const PROCESS_BINDING: RuleBinding = { namespace: null, name: 'all-rules-all-pods', rules: [{ ruleID: 'R0001' }] };

/** The one node agent of atlas-b, read, with nothing unread, skipped, missed, left out for its date or still waiting. */
export const ATLAS_B_AGENT: AgentRead = { pod: 'node-agent-abcde', node: 'atlas-b-control-plane', read: { state: 'read' }, unread: [], skipped: 0, gaps: [], ahead: null, waiting: false };

/** The read of atlas-b's node agents at 10:00: its one agent read, and the three rules read with one binding. */
export const ATLAS_B_READ: AlertsRead = {
  at: '2026-12-05T10:00:00.000Z',
  agents: [ATLAS_B_AGENT],
  rules: { kind: 'read', served: true, rules: READ_RULES, bindings: [PROCESS_BINDING] },
};

/**
 * The shop with its recommender pod named as the alerts of these tests name it, and kind's local-path-provisioner,
 * which every kind cluster runs. No policy selects local-path-provisioner, so it is open, as recommender is.
 */
export const ALERTS_SHOP: ClusterResources = {
  ...SHOP,
  namespaces: [...SHOP.namespaces, { name: 'local-path-storage', labels: { 'kubernetes.io/metadata.name': 'local-path-storage' } }],
  pods: [
    ...SHOP.pods.filter((p) => p.workload.name !== 'recommender'),
    ...deployment('shop', 'recommender', ['recommender-587c8cb65-x'], []),
    ...deployment('local-path-storage', 'local-path-provisioner', ['local-path-provisioner-75f7fc7dc5-r8zj5'], []),
  ],
};

/**
 * atlas-b's snapshot with the shop and these alerts kept. `read` changes the read of 10:00, and `more` the rest of what
 * netatlas keeps; first listed at 09:00.
 */
export function atlasB(alerts: readonly Alert[], read: Partial<AlertsRead> = {}, more: Partial<ClusterAlerts> = {}): ClusterSnapshot {
  const kept: ClusterAlerts = { read: { ...ATLAS_B_READ, ...read }, failed: null, since: '2026-12-05T09:00:00.000Z', alerts, cut: false, ...more };
  return { ...PROD, name: 'atlas-b', resources: ALERTS_SHOP, alerts: kept };
}

/** CP_ALERT as raised in the shop's recommender at `at`, read from atlas-b's node agent. */
export const recommenderAlert = (at: string): Alert => ({
  ...CP_ALERT,
  at,
  namespace: 'shop',
  pod: 'recommender-587c8cb65-x',
  workload: { namespace: 'shop', kind: 'Deployment', name: 'recommender' },
  node: 'atlas-b-control-plane',
});
