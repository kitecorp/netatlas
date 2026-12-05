import { LINE } from '@/model/fixtures/node-agent-lines';
import { busyboxImage } from './images';
import { applyObject, ATLAS_B, kubectl } from './kube';

// A stand-in for Kubescape's node agent in atlas-b. Docker Desktop's kernel cannot run the real one (the node-agent job
// of .github/workflows/ci.yml says why), so the battery reads a DaemonSet that netatlas finds as it finds the node agent
// (Kubescape's labels, a container named node-agent, owned by a DaemonSet) and whose container writes recorded lines of
// the real node agent to its log, as the node agent writes its alerts, on standard error. It lives in Kubescape's
// namespace of atlas-b beside storage, and nothing else there is touched: the DaemonSet, its ConfigMap, one Rules object
// and one rule binding, each made here and deleted by deleteStandIn.

/** Kubescape's namespace in atlas-b, where netatlas reads the node agents' logs. */
export const STAND_IN_NAMESPACE = 'kubescape';

const DAEMON_SET = 'node-agent-stand-in';
const LINES = 'node-agent-stand-in-lines';
const RULES = 'stand-in-rules';
const BINDING = 'stand-in-binding';

/** How long the stand-in's pod may take to be ready: busybox may first have to be pulled onto atlas-b's node. */
const READY_S = 180;
/** How long the DaemonSet's deletion may take with its pod: the container leaves on SIGTERM within a second. */
const DELETE_S = 120;

/** The longest makeStandIn, replaceStandInLines or deleteStandIn may take, for a hook's or a test's time limit. */
export const STAND_IN_MS = (READY_S + DELETE_S) * 1_000;

/** The labels Kubescape's chart 1.42.0 gives the node agent's DaemonSet and its pods, which netatlas lists the pods by. */
const LABELS = { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent', app: 'node-agent' };

const linesConfigMap = (lines: string) => ({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: { name: LINES, namespace: STAND_IN_NAMESPACE },
  data: { 'node-agent.log': lines },
});

/**
 * The container writes the lines once, as it starts, and then waits: a new pod (a new uid) writes them again, which
 * netatlas reads as a node agent pod replaced. It leaves at once on SIGTERM, so a deletion does not wait out the grace.
 */
const daemonSet = () => ({
  apiVersion: 'apps/v1',
  kind: 'DaemonSet',
  metadata: { name: DAEMON_SET, namespace: STAND_IN_NAMESPACE, labels: LABELS },
  spec: {
    selector: { matchLabels: LABELS },
    template: {
      metadata: { labels: LABELS },
      spec: {
        containers: [
          {
            name: 'node-agent',
            image: busyboxImage(),
            command: ['sh', '-c', 'cat /lines/node-agent.log >&2; trap "exit 0" TERM; while true; do sleep 1; done'],
            volumeMounts: [{ name: 'lines', mountPath: '/lines' }],
          },
        ],
        volumes: [{ name: 'lines', configMap: { name: LINES } }],
      },
    },
  },
});

/** The node agent's own lines, a JSON one and a text one, which hold no alert. */
export const QUIET_LINES = `${LINE.zap}\n${LINE.text}\n`;

/** An object of a recorded line, which the lines change; any other value is no line of the node agent's alerts. */
function objectOf(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`the recorded line has no object at ${path}`);
  return value as Record<string, unknown>;
}

/** A recorded alert line with its two times moved to `at`: the metadata's timestamp, and `time`, which has whole seconds. */
function alertAt(line: string, at: Date, change: (alert: Record<string, unknown>) => void = () => {}): string {
  const alert = objectOf(JSON.parse(line), 'the line');
  objectOf(alert.BaseRuntimeMetadata, 'BaseRuntimeMetadata').timestamp = at.toISOString();
  alert.time = at.toISOString().replace(/\.\d{3}Z$/, 'Z');
  change(alert);
  return JSON.stringify(alert);
}

/** Where an alert happened: a workload of atlas-b, the running pod of it the alert names, and the container. */
interface Place {
  readonly namespace: string;
  readonly workload: string;
  readonly pod: string;
  readonly container: string;
}

/** Moves a recorded alert into `place`, a Deployment's pod in atlas-b; the recorded pod's labels are another pod's, so they go. */
function inPlace(alert: Record<string, unknown>, place: Place): void {
  const k8s = objectOf(alert.RuntimeK8sDetails, 'RuntimeK8sDetails');
  Object.assign(k8s, {
    clusterName: 'atlas-b',
    namespace: place.namespace,
    podNamespace: place.namespace,
    workloadNamespace: place.namespace,
    podName: place.pod,
    workloadName: place.workload,
    workloadKind: 'Deployment',
    containerName: place.container,
  });
  delete k8s.podLabels;
}

/**
 * Makes a recorded R0001 line say that `args` ran from `path` with process id `pid`, in the node agent's words: its
 * message names the program by its name, and the process tree holds the path and the whole command line. The recorded
 * hashes and size were of the recorded program, so they go.
 */
function launched(alert: Record<string, unknown>, path: string, args: readonly string[], pid: number): void {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const message = `Unexpected process launched: ${name} with PID ${pid}`;
  const meta = objectOf(alert.BaseRuntimeMetadata, 'BaseRuntimeMetadata');
  Object.assign(objectOf(meta.arguments, 'BaseRuntimeMetadata.arguments'), { args, exec: path, message });
  Object.assign(meta, {
    infectedPID: pid,
    identifiers: { process: { name, commandLine: args.join(' ') }, file: { name, directory: path.slice(0, path.lastIndexOf('/')) } },
  });
  delete meta.md5Hash;
  delete meta.sha1Hash;
  delete meta.size;
  Object.assign(objectOf(objectOf(alert.RuntimeProcessDetails, 'RuntimeProcessDetails').processTree, 'RuntimeProcessDetails.processTree'), {
    pid,
    cmdline: args.join(' '),
    comm: name,
    hardlink: path,
    path,
  });
  alert.message = message;
}

/** The path a container reads its service account's token at. */
const TOKEN_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/token';

/** Makes a recorded R0006 line say that `cat` read the service account's token, with process id `pid`, in the node agent's words. */
function tokenReadByCat(alert: Record<string, unknown>, pid: number): void {
  const message = `Unexpected access to service account token: ${TOKEN_PATH} with flags: O_RDONLY`;
  const meta = objectOf(alert.BaseRuntimeMetadata, 'BaseRuntimeMetadata');
  Object.assign(objectOf(meta.arguments, 'BaseRuntimeMetadata.arguments'), { flags: ['O_RDONLY'], message, path: TOKEN_PATH });
  Object.assign(meta, {
    infectedPID: pid,
    identifiers: { process: { name: 'cat', commandLine: `cat ${TOKEN_PATH}` }, file: { name: 'token', directory: TOKEN_PATH.slice(0, TOKEN_PATH.lastIndexOf('/')) } },
  });
  Object.assign(objectOf(objectOf(alert.RuntimeProcessDetails, 'RuntimeProcessDetails').processTree, 'RuntimeProcessDetails.processTree'), {
    pid,
    cmdline: `cat ${TOKEN_PATH}`,
    comm: 'cat',
    path: '/bin/cat',
  });
  alert.message = message;
}

/**
 * The lines the stand-in writes, built from the recorded lines with atlas-b's names and times shortly before `now`, in
 * the order the node agent would have written them:
 * - the node agent's own line, which is no alert;
 * - R0001 in recommender's app container, the running pod `recommenderPod` of shop's recommender (runningPod), 3 minutes before;
 * - R0006 in kind's local-path-provisioner, which every kind cluster runs, 2 minutes before;
 * - R0001 as recorded, in a pod of rt that atlas-b does not run, 1 minute before;
 * - R0004 in alert-sink, which atlas-b does not run either, 30 s before, its message holding markup that the page must
 *   show as text;
 * - R0003 without its namespace, which netatlas counts as an alert line it could not read;
 * - a text line of the node agent, which is not JSON.
 */
export function standInLines(now: Date, recommenderPod: string): string {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const lines = [
    LINE.zap,
    alertAt(LINE.r0001, before(180_000), (alert) => inPlace(alert, { namespace: 'shop', workload: 'recommender', pod: recommenderPod, container: 'app' })),
    alertAt(LINE.r0006, before(120_000)),
    alertAt(LINE.r0001, before(60_000)),
    alertAt(LINE.r0004, before(30_000), (alert) => {
      const message = 'Unexpected capability used: <a href="https://example.com/">CAP_SYS_ADMIN</a> with PID 14513';
      alert.message = message;
      objectOf(objectOf(alert.BaseRuntimeMetadata, 'BaseRuntimeMetadata').arguments, 'BaseRuntimeMetadata.arguments').message = message;
    }),
    (() => {
      const alert = objectOf(JSON.parse(LINE.r0003), 'the line');
      delete objectOf(alert.RuntimeK8sDetails, 'RuntimeK8sDetails').namespace;
      return JSON.stringify(alert);
    })(),
    LINE.text,
  ];
  return `${lines.join('\n')}\n`;
}

/** The running pods of atlas-b's workloads that the pictures' alerts name, each read from the cluster with runningPod. */
export interface PicturePods {
  readonly recommender: string;
  readonly cart: string;
  readonly postgres: string;
  readonly provisioner: string;
}

/**
 * The lines the stand-in writes for the README's pictures: what a user of an ordinary cluster sees, five alerts over the
 * last hour, each in a workload atlas-b holds and naming a running pod of it, each of a rule the stand-in's Rules object
 * holds and binds (R0001 and R0006), so the line `Rules on` and the rows agree. No line netatlas cannot read, no markup.
 * Oldest first, as the node agent writes them:
 * - R0006 in kind's local-path-provisioner as recorded, 52 minutes before `now`;
 * - R0001 in cart: a shell, 41 minutes before;
 * - R0001 in recommender: curl fetching a script, 27 minutes before;
 * - R0006 in recommender: cat reading the service account's token, 26 minutes before;
 * - R0001 in payments' postgres: an interactive bash, 6 minutes before.
 */
export function pictureLines(now: Date, pods: PicturePods): string {
  const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const lines = [
    LINE.zap,
    alertAt(LINE.r0006, before(52), (alert) =>
      inPlace(alert, { namespace: 'local-path-storage', workload: 'local-path-provisioner', pod: pods.provisioner, container: 'local-path-provisioner' }),
    ),
    alertAt(LINE.r0001, before(41), (alert) => {
      inPlace(alert, { namespace: 'shop', workload: 'cart', pod: pods.cart, container: 'app' });
      launched(alert, '/bin/sh', ['sh'], 4211);
    }),
    alertAt(LINE.r0001, before(27), (alert) => {
      inPlace(alert, { namespace: 'shop', workload: 'recommender', pod: pods.recommender, container: 'app' });
      launched(alert, '/usr/bin/curl', ['curl', '-sO', 'https://example.com/install.sh'], 5873);
    }),
    alertAt(LINE.r0006, before(26), (alert) => {
      inPlace(alert, { namespace: 'shop', workload: 'recommender', pod: pods.recommender, container: 'app' });
      tokenReadByCat(alert, 5902);
    }),
    alertAt(LINE.r0001, before(6), (alert) => {
      inPlace(alert, { namespace: 'payments', workload: 'postgres', pod: pods.postgres, container: 'app' });
      launched(alert, '/bin/bash', ['bash', '-i'], 7340);
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/** The name of a running pod of the Deployment `app` of `namespace` in atlas-b, whose pods carry the label app=`app`. */
export function runningPod(namespace: string, app: string): string {
  const name = kubectl(ATLAS_B, '--namespace', namespace, 'get', 'pods', '--selector', `app=${app}`, '--field-selector', 'status.phase=Running', '--output', 'jsonpath={.items[0].metadata.name}').trim();
  if (name === '') throw new Error(`atlas-b runs no pod of ${namespace} / ${app}`);
  return name;
}

/** The running pods the pictures' alerts name, read from atlas-b. */
export const picturePods = (): PicturePods => ({
  recommender: runningPod('shop', 'recommender'),
  cart: runningPod('shop', 'cart'),
  postgres: runningPod('payments', 'postgres'),
  provisioner: runningPod('local-path-storage', 'local-path-provisioner'),
});

/** Waits until the stand-in's pod of the newest template is ready. */
const waitForStandIn = () =>
  kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'rollout', 'status', `daemonset/${DAEMON_SET}`, `--timeout=${READY_S}s`);

/** Makes the stand-in, its pod writing `lines`, and waits until that pod is ready. */
export function makeStandIn(lines: string): void {
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'List', items: [linesConfigMap(lines), daemonSet()] });
  waitForStandIn();
}

/** Gives the stand-in `lines`, then restarts it, so a new pod with a new uid writes them, and waits until that pod is ready. */
export function replaceStandInLines(lines: string): void {
  applyObject(ATLAS_B, linesConfigMap(lines));
  kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'rollout', 'restart', `daemonset/${DAEMON_SET}`);
  waitForStandIn();
}

// Three rules of the default Rules object of Kubescape's chart 1.42.0 (templates/node-agent/default-rules.yaml), with
// every field the Rules CRD requires (deploy/kubescape-crds.yaml) and their tags, as the chart writes them. Their fields
// for a node agent's evaluation alone (profileDataRequired, state) are left out: no node agent reads this object.
const PROCESS_RULE = {
  name: 'Unexpected process launched',
  enabled: true,
  id: 'R0001',
  description: 'Detects unexpected process launches that are not in the baseline',
  expressions: {
    message: "'Unexpected process launched: ' + event.comm + ' with PID ' + string(event.pid)",
    uniqueId: "event.comm + '_' + event.exepath",
    ruleExpression: [{ eventType: 'exec', expression: '!ap.was_executed(event.containerId, (event.exepath != "" ? event.exepath : parse.get_exec_path(event.args, event.comm)))' }],
  },
  profileDependency: 0,
  severity: 1,
  supportPolicy: false,
  isTriggerAlert: true,
  mitreTactic: 'TA0002',
  mitreTechnique: 'T1059',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'process', 'exec', 'applicationprofile'],
};

const FILES_RULE = {
  name: 'Files Access Anomalies in container',
  enabled: false,
  id: 'R0002',
  description: 'Detects unexpected file access that is not in the baseline',
  expressions: {
    message: "'Unexpected file access detected: ' + event.comm + ' with PID ' + string(event.pid) + ' to ' + event.path",
    uniqueId: "event.comm + '_' + event.path",
    ruleExpression: [
      {
        eventType: 'open',
        expression:
          "(event.path.startsWith('/etc/') || event.path.startsWith('/var/log/') || event.path.startsWith('/var/run/') || event.path.startsWith('/run/') || event.path.startsWith('/var/spool/cron/') || event.path.startsWith('/var/www/') || event.path.startsWith('/var/lib/') || event.path.startsWith('/opt/') || event.path.startsWith('/usr/local/') || event.path.startsWith('/app/') || event.path == '/.dockerenv' || event.path == '/proc/self/environ') && !(event.path.startsWith('/run/secrets/kubernetes.io/serviceaccount') ||\n  event.path.startsWith('/var/run/secrets/kubernetes.io/serviceaccount') ||\n  event.path.startsWith('/tmp'))\n&& !ap.was_path_opened(event.containerId, event.path)\n",
      },
    ],
  },
  profileDependency: 0,
  severity: 1,
  supportPolicy: false,
  isTriggerAlert: false,
  mitreTactic: 'TA0009',
  mitreTechnique: 'T1005',
  tags: ['context:kubernetes', 'context:container', 'anomaly', 'file', 'open', 'applicationprofile'],
};

const TOKEN_RULE = {
  name: 'Unexpected service account token access',
  enabled: true,
  id: 'R0006',
  description: 'Detecting unexpected access to service account token.',
  expressions: {
    message: "'Unexpected access to service account token: ' + event.path + ' with flags: ' + event.flags.join(',')",
    uniqueId: 'event.comm',
    ruleExpression: [
      {
        eventType: 'open',
        expression:
          "((event.path.startsWith('/run/secrets/kubernetes.io/serviceaccount') && event.path.endsWith('/token')) || \n (event.path.startsWith('/var/run/secrets/kubernetes.io/serviceaccount') && event.path.endsWith('/token')) ||\n (event.path.startsWith('/run/secrets/eks.amazonaws.com/serviceaccount') && event.path.endsWith('/token')) ||\n (event.path.startsWith('/var/run/secrets/eks.amazonaws.com/serviceaccount') && event.path.endsWith('/token'))) &&\n!ap.was_path_opened_with_suffix(event.containerId, '/token')\n",
      },
    ],
  },
  profileDependency: 0,
  severity: 5,
  supportPolicy: false,
  isTriggerAlert: true,
  mitreTactic: 'TA0006',
  mitreTechnique: 'T1528',
  tags: ['context:kubernetes', 'anomaly', 'serviceaccount', 'applicationprofile'],
};

const RULES_OBJECT = {
  apiVersion: 'kubescape.io/v1',
  kind: 'Rules',
  metadata: { name: RULES, namespace: STAND_IN_NAMESPACE },
  spec: { rules: [PROCESS_RULE, FILES_RULE, TOKEN_RULE] },
};

/**
 * A rule binding of the kind Kubescape's chart installs cluster-wide, naming one rule by its ID and one by its exact
 * name, so the fold shows both ways of binding, and leaving R0002 bound by none.
 */
const BINDING_OBJECT = {
  apiVersion: 'kubescape.io/v1',
  kind: 'RuntimeRuleAlertBinding',
  metadata: { name: BINDING },
  spec: { rules: [{ ruleID: 'R0001' }, { ruleName: 'Unexpected service account token access' }] },
};

/** Makes the Rules object in Kubescape's namespace and, with `binding`, the rule binding; without it, no binding is left. */
export function makeStandInRules(binding: boolean): void {
  applyObject(ATLAS_B, RULES_OBJECT);
  if (binding) applyObject(ATLAS_B, BINDING_OBJECT);
  else kubectl(ATLAS_B, 'delete', 'runtimerulealertbindings.kubescape.io', BINDING, '--ignore-not-found');
}

/**
 * Deletes the stand-in's four objects, each only if it is there, so it also clears what a run stopped inside journey
 * 35 left. The DaemonSet goes in the foreground, so the call returns once its pod is gone: a pod still terminating
 * would be listed, and its log read, by the next poll.
 */
export function deleteStandIn(): void {
  kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'delete', 'daemonset', DAEMON_SET, '--cascade=foreground', '--ignore-not-found', '--wait=true', `--timeout=${DELETE_S}s`);
  kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'delete', 'configmap', LINES, '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'delete', 'rules.kubescape.io', RULES, '--ignore-not-found');
  kubectl(ATLAS_B, 'delete', 'runtimerulealertbindings.kubescape.io', BINDING, '--ignore-not-found');
}
