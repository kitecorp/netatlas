import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';
import { parseRegistry } from '@/server/registry';
import { grants, READ_ONLY, type Rule } from '@/server/sources/reader-kinds.fixture';
import { fetchKubescapeChartFirst } from '../kubescape-chart';

const root = fileURLToPath(new URL('../../', import.meta.url));
const CI_VALUES = ['-f', 'charts/netatlas/ci/two-clusters-values.yaml'];
/** reader mode, in the one namespace it installs in. */
const READER_MODE = ['--set', 'mode=reader', '--namespace', 'netatlas-access'];
const KUBESCAPE_ON = [...CI_VALUES, '--set', 'kubescape-operator.enabled=true'];
/**
 * The two subjects reader mode binds its role to: the ServiceAccount a token login reads with, and the group an EKS access
 * entry maps netatlas's IAM role to. Literals, not read from deploy/reader-access.yaml or a chart file, so an edit to
 * either cannot move a subject unseen.
 */
const SA = { kind: 'ServiceAccount', name: 'netatlas-reader', namespace: 'netatlas-access' };
const GROUP = { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'netatlas.dev:netatlas' };

interface Manifest {
  kind: string;
  metadata: { name: string; namespace?: string; annotations?: Record<string, string>; labels?: Record<string, string> };
  type?: string;
  data?: Record<string, string>;
  rules?: Rule[];
  roleRef?: { apiGroup: string; kind: string; name: string };
  subjects?: { kind: string; apiGroup?: string; name: string; namespace?: string }[];
  spec?: Record<string, never>;
}

/** Runs helm in the repository root; `args` follow `helm <command> t charts/netatlas`. */
function helm(command: 'template' | 'install', args: string[]) {
  const run = spawnSync('helm', [command, 't', 'charts/netatlas', ...args], { cwd: root, encoding: 'utf8' });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

const manifests = (yaml: string) => parseAllDocuments(yaml).map((d) => d.toJS() as Manifest).filter(Boolean);

/** What helm template prints; a refusal throws with helm's message. */
function template(args: string[]) {
  const run = helm('template', args);
  if (run.status !== 0) throw new Error(`helm template failed: ${run.stderr}`);
  return run.stdout;
}

function render(args: string[] = CI_VALUES): Manifest[] {
  return manifests(template(args));
}

/** The objects of Kubescape's chart, each with the file its `# Source:` line names, a comment manifests() drops. */
function kubescape(args: string[]) {
  return template(args)
    .split(/^---$/m)
    .map((text) => ({ source: text.match(/^# Source: (.*)$/m)?.[1] ?? '', doc: parse(text) as Manifest | null }))
    .filter((part): part is { source: string; doc: Manifest } => part.doc !== null && part.source.startsWith('netatlas/charts/kubescape-operator/'));
}

const find = (docs: Manifest[], kind: string) => docs.find((d) => d.kind === kind);

/** The JSON a ConfigMap holds under one key, or {} when there is none. */
const configJson = (docs: Manifest[], name: string, key: string) =>
  JSON.parse(docs.find((d) => d.kind === 'ConfigMap' && d.metadata.name === name)?.data?.[key] ?? '{}') as Record<string, unknown>;

/** Each object as `kind name`, sorted. */
const ids = (docs: Manifest[]) => docs.map((d) => `${d.kind} ${d.metadata.name}`).sort();

/** The lines of the notes `helm install --dry-run=client` prints, without the blank ones. */
function notes(args: string[]) {
  const run = helm('install', [...args, '--dry-run=client']);
  return [run.status, run.stdout.slice(run.stdout.indexOf('NOTES:') + 'NOTES:'.length).trim().split('\n').filter((l) => l !== '')];
}

/** The Deployment's pod spec and its one container, as plain JSON. */
function pod(docs: Manifest[]) {
  const spec = find(docs, 'Deployment')?.spec as unknown as { replicas: number; template: { spec: { securityContext: unknown; volumes: unknown[]; containers: Record<string, unknown>[] } } };
  return { replicas: spec.replicas, spec: spec.template.spec, container: spec.template.spec.containers[0] ?? {} };
}

const istio = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

/** One of Chart.yaml's Artifact Hub annotations, parsed: Artifact Hub reads each as YAML written inside a string. */
const annotation = (name: string) => parse((parse(readFileSync(`${root}charts/netatlas/Chart.yaml`, 'utf8')) as { annotations: Record<string, string> }).annotations[name] ?? '') as unknown;

/**
 * The lines that are not empty in a file's `## Made by` section, from its heading to the next line starting `## ` or the
 * file's end; none for a file without the section.
 */
function madeBy(file: string): string[] {
  const lines = readFileSync(`${root}${file}`, 'utf8').split('\n');
  const start = lines.indexOf('## Made by');
  if (start === -1) return [];
  const section = lines.slice(start + 1);
  const end = section.findIndex((line) => line.startsWith('## '));
  return (end === -1 ? section : section.slice(0, end)).filter((line) => line.trim() !== '');
}

/** The maker the README credits: the first `[text](url)` of its Made by section's first line. */
const credit = /\[([^\]]+)\]\(([^)]+)\)/.exec(madeBy('README.md')[0] ?? '');
const maker = { text: credit?.[1], url: credit?.[2] };

fetchKubescapeChartFirst();

describe('the netatlas chart', () => {
  // Artifact Hub reads this annotation as YAML inside a string and refuses an entry that parses as anything but a string,
  // for example one whose words hold ': '. helm lint does not read it, so only this test and CI's ah lint see it.
  it('lists each change in the Artifact Hub annotation as a plain string', () => {
    expect(annotation('artifacthub.io/changes')).toStrictEqual([
      'Reader mode: in each cluster netatlas reads, the chart installs only the read access',
      "Reader mode binds its role to the group netatlas.dev:netatlas, which an EKS access entry maps netatlas's IAM role to, and token.create=false leaves its token out; the Terraform example keeps only the access entry",
      "Kubescape's chart as an optional dependency of the chart, off by default",
      'The connections Kubescape saw, on the Policy map, in the workload panel and in Outbound',
      "Kubescape's suggested NetworkPolicy per workload, created with your own token",
      'A workload that a DENY policy refusing every request selects is no longer counted open',
      "The read access gains Kubescape's profiles and generated policies",
      'Traffic and Outbound are one page: the Traffic map, then what leaves the cluster, and the old Outbound addresses lead there',
      'The views menu has an icon for each view and quieter group labels, and every link and button shows a focus ring',
      'The views menu stays in view while a long page scrolls',
      "netatlas has a logo: in the views menu, on the browser tab and as the chart's icon",
      'The Policy map keeps its port labels and its lines clear of the namespace frames',
      "The chart's page on Artifact Hub names who makes netatlas",
      'An upgrade from 0.3.1 runs with --reset-then-reuse-values, and a cluster set up with the Terraform example of 0.3.1 follows the EKS page first',
    ]);
  });

  // The maker's name is written in three places only, the credit line of the two READMEs and the chart's one link that
  // names the maker, so these rows read the expected credit from README.md rather than write it a fourth time. What they
  // require is that the chart says the credit the README says.
  it("the chart's README carries the README's Made by section, word for word", () => {
    expect([madeBy('charts/netatlas/README.md'), madeBy('README.md').length]).toStrictEqual([madeBy('README.md'), 1]);
  });

  it("the chart's links end with the maker the README credits", () => {
    const links = annotation('artifacthub.io/links') as { name: string; url: string }[];

    expect([links.map((link) => link.name), links.at(-1)?.url]).toStrictEqual([['Documentation', 'Source', 'support', 'Release notes', 'Made by ' + maker.text], maker.url]);
  });

  it('renders a registry netatlas parses into the clusters in the values', () => {
    const registry = find(render(), 'ConfigMap')?.data?.['clusters.yaml'] ?? '';

    expect(parseRegistry(registry, '/etc/netatlas').clusters).toStrictEqual([
      { name: 'atlas-a', login: { type: 'inCluster' }, istio },
      {
        name: 'atlas-b',
        server: 'https://172.18.0.3:6443',
        ca: { file: '/var/run/netatlas/clusters/atlas-b/ca.crt' },
        login: { type: 'token', tokenFile: '/var/run/netatlas/clusters/atlas-b/token' },
        istio,
        prometheus: {
          url: 'http://prometheus.istio-system:9090',
          auth: { type: 'bearer', tokenFile: '/var/run/netatlas/prometheus/atlas-b/token' },
          clusterLabel: { name: 'cluster', value: 'atlas-b' },
        },
      },
      {
        name: 'prod-eu-1',
        server: 'https://ABCDEF0123456789.gr7.eu-west-1.eks.amazonaws.com',
        ca: { data: 'LS0t' },
        login: { type: 'eks', clusterName: 'prod-eu-1', region: 'eu-west-1' },
        istio: { rootNamespace: 'istio-system', trustDomain: 'prod.example' },
      },
    ]);
  });

  it("mounts each token cluster's and each Prometheus Secret where its registry entry points", () => {
    const { spec, container } = pod(render());

    expect([spec.volumes, container.volumeMounts]).toStrictEqual([
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'cluster-atlas-b', secret: { secretName: 'netatlas-atlas-b' } },
        { name: 'prometheus-atlas-b', secret: { secretName: 'prometheus-atlas-b' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'cluster-atlas-b', mountPath: '/var/run/netatlas/clusters/atlas-b', readOnly: true },
        { name: 'prometheus-atlas-b', mountPath: '/var/run/netatlas/prometheus/atlas-b', readOnly: true },
        { name: 'next-cache', mountPath: '/app/.next/cache' },
        { name: 'tmp', mountPath: '/tmp' },
      ],
    ]);
  });

  it('grants its reader role read on exactly the kinds netatlas reads', () => {
    const role = render().find((d) => d.kind === 'ClusterRole' && d.metadata.name === 't-reader');

    expect(grants(role?.rules ?? [])).toStrictEqual(READ_ONLY);
  });

  it('runs one pod as a non-root user, with a read-only root filesystem, no capabilities and the runtime default seccomp profile', () => {
    const { replicas, spec, container } = pod(render());

    expect([replicas, spec.securityContext, container.securityContext]).toStrictEqual([
      1,
      { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
      { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
    ]);
  });

  it('runs the server on port 3000 with the registry file, the health probes and the resources', () => {
    const { container } = pod(render());

    expect([container.image, container.env, container.ports, container.readinessProbe, container.livenessProbe, container.resources]).toStrictEqual([
      'ghcr.io/kitecorp/netatlas:0.4.0',
      [
        { name: 'NETATLAS_CLUSTERS_FILE', value: '/etc/netatlas/clusters.yaml' },
        { name: 'PORT', value: '3000' },
        { name: 'HOSTNAME', value: '0.0.0.0' },
      ],
      [{ name: 'http', containerPort: 3000, protocol: 'TCP' }],
      { httpGet: { path: '/api/health', port: 'http' }, periodSeconds: 10 },
      { httpGet: { path: '/api/health', port: 'http' }, periodSeconds: 20, failureThreshold: 6 },
      { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '512Mi' } },
    ]);
  });

  it('serves on port 80 inside the cluster, and renders an ingress only when it is turned on', () => {
    const kinds = (args: string[]) => render([...CI_VALUES, ...args]).map((d) => d.kind).sort();

    expect([find(render(), 'Service')?.spec, kinds([]), kinds(['--set', 'ingress.enabled=true', '--set', 'ingress.host=netatlas.example.com'])]).toStrictEqual([
      { type: 'ClusterIP', selector: { 'app.kubernetes.io/name': 'netatlas', 'app.kubernetes.io/instance': 't' }, ports: [{ name: 'http', port: 80, targetPort: 'http', protocol: 'TCP' }] },
      ['ClusterRole', 'ClusterRoleBinding', 'ConfigMap', 'Deployment', 'Service', 'ServiceAccount'],
      ['ClusterRole', 'ClusterRoleBinding', 'ConfigMap', 'Deployment', 'Ingress', 'Service', 'ServiceAccount'],
    ]);
  });

  it.each([
    ['atlas-b', '{"type":"token"}', 'cluster "atlas-b" uses token login, so it needs login.secretName'],
    // 56 characters: the volume cluster-<name> would be 64, one over what Kubernetes accepts.
    [
      'atlas-b-a-cluster-name-of-fifty-six-characters-in-length',
      '{"type":"token","secretName":"netatlas-atlas-b"}',
      'cluster "atlas-b-a-cluster-name-of-fifty-six-characters-in-length" is too long to name its Secret volume: at most 52 characters with a Prometheus Secret, 55 with a token Secret',
    ],
  ])('refuses a token cluster it cannot mount %#', (name, login, message) => {
    const run = helm('template', ['--set-json', `clusters=[{"name":"${name}","server":"https://172.18.0.3:6443","login":${login}}]`]);

    expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1]]).toStrictEqual([1, message]);
  });

  it.each([
    ['atlas-a', '{"clusterLabel":{"name":"cluster","value":"atlas-a"}}', 'cluster "atlas-a" sets prometheus, so it needs prometheus.url'],
    ['atlas-a', '{"url":"http://prometheus.istio-system:9090","auth":{"type":"token"}}', 'cluster "atlas-a" prometheus.auth.type "token" is not none, bearer or basic'],
    ['atlas-a', '{"url":"http://prometheus.istio-system:9090","auth":{"type":"basic"}}', 'cluster "atlas-a" uses prometheus basic auth, so it needs prometheus.auth.secretName'],
    // 53 characters: the volume prometheus-<name> would be 64, one over what Kubernetes accepts.
    [
      'atlas-b-a-cluster-name-of-fifty-three-characters-long',
      '{"url":"http://prometheus.istio-system:9090","auth":{"type":"bearer","secretName":"prometheus-atlas-b"}}',
      'cluster "atlas-b-a-cluster-name-of-fifty-three-characters-long" is too long to name its Secret volume: at most 52 characters with a Prometheus Secret, 55 with a token Secret',
    ],
    // A password does not belong in a ConfigMap or the release history; the message leaves the address out, as it holds the password.
    [
      'atlas-a',
      '{"url":"https://reader:pw-fixture@prom.example","auth":{"type":"none"}}',
      'cluster "atlas-a" prometheus.url must not carry a user or password: use prometheus.auth basic with a Secret',
    ],
  ])('refuses a Prometheus it cannot use %#', (name, prometheus, message) => {
    const run = helm('template', ['--set-json', `clusters=[{"name":"${name}","login":{"type":"inCluster"},"prometheus":${prometheus}}]`]);

    expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1]]).toStrictEqual([1, message]);
  });

  // The registry entry points at the files the chart mounts from the Secret; no auth mounts nothing.
  it.each<[string, string, unknown, unknown[], unknown[]]>([
    [
      'basic',
      '{"url":"https://prometheus.example","auth":{"type":"basic","secretName":"prometheus-atlas-a"}}',
      { url: 'https://prometheus.example', auth: { type: 'basic', usernameFile: '/var/run/netatlas/prometheus/atlas-a/username', passwordFile: '/var/run/netatlas/prometheus/atlas-a/password' } },
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'prometheus-atlas-a', secret: { secretName: 'prometheus-atlas-a' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'prometheus-atlas-a', mountPath: '/var/run/netatlas/prometheus/atlas-a', readOnly: true },
        { name: 'next-cache', mountPath: '/app/.next/cache' },
        { name: 'tmp', mountPath: '/tmp' },
      ],
    ],
    [
      'no auth',
      '{"url":"http://prometheus.istio-system:9090","auth":{"type":"none"}}',
      { url: 'http://prometheus.istio-system:9090', auth: { type: 'none' } },
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'next-cache', mountPath: '/app/.next/cache' },
        { name: 'tmp', mountPath: '/tmp' },
      ],
    ],
  ])('renders a Prometheus with %s login as netatlas reads it', (_name, prometheus, entry, volumes, mounts) => {
    const docs = render(['--set-json', `clusters=[{"name":"atlas-a","login":{"type":"inCluster"},"prometheus":${prometheus}}]`]);
    const registry = find(docs, 'ConfigMap')?.data?.['clusters.yaml'] ?? '';
    const { spec, container } = pod(docs);

    expect([parseRegistry(registry, '/etc/netatlas').clusters[0]?.prometheus, spec.volumes, container.volumeMounts]).toStrictEqual([entry, volumes, mounts]);
  });

  // The defaults message names the 0.4.0 that added the two keys, so it stays true for every later release.
  const DEFAULTS = "This release's values lack netatlas 0.4.0's defaults (mode, kubescape-operator.enabled). That happens when a chart is upgraded with --reuse-values. Run the upgrade again with --reset-then-reuse-values in its place.";
  const READER_NAMESPACE = 'reader mode installs the ServiceAccount netatlas-reader in the namespace netatlas-access, which a later release binds by that name: install it there';
  const READER_ONLY = 'reader mode installs no netatlas, so it takes no clusters and no ingress: remove them, or set mode: ui';
  /** The refusal of ui mode with no clusters, which docs/install.md quotes. */
  const NO_CLUSTERS = 'clusters is empty: list at least one cluster for netatlas to read, or set mode: reader to install only the read access in a cluster netatlas reads';

  // A refusal prints no object. Helm keeps Kubescape's chart on when the path its condition names is absent, and runs a
  // subchart's templates before the parent's, so the two defaults rows also show that Kubescape's templates, given
  // values that lack the defaults, do not stop the render before this chart's check speaks.
  it.each<[string, string[], string]>([
    // Without mode every object would be left out, so the release would install nothing and say nothing.
    ['values without the defaults', [...CI_VALUES, '--set', 'mode=null', '--set', 'kubescape-operator.enabled=null'], DEFAULTS],
    ["values without Kubescape's section", [...CI_VALUES, '--set', 'kubescape-operator=null'], DEFAULTS],
    ['an unknown mode', [...CI_VALUES, '--set', 'mode=readr'], 'mode must be ui or reader, not "readr"'],
    // A mode that is not a string stops the render in the templates' own comparison, so only the check names it.
    ['mode as a number', [...CI_VALUES, '--set', 'mode=1'], 'mode must be ui or reader, not "1"'],
    ['mode as a boolean', [...CI_VALUES, '--set', 'mode=true'], 'mode must be ui or reader, not "true"'],
    ['mode as a list', [...CI_VALUES, '--set-json', 'mode=["reader"]'], 'mode must be ui or reader, not "[reader]"'],
    ['mode empty', [...CI_VALUES, '--set', 'mode='], 'mode must be ui or reader, not ""'],
    ['mode in upper case', [...CI_VALUES, '--set', 'mode=READER'], 'mode must be ui or reader, not "READER"'],
    ['mode with a trailing space', [...CI_VALUES, '--set-string', 'mode=reader '], 'mode must be ui or reader, not "reader "'],
    ['reader mode in another namespace', ['--set', 'mode=reader', '--namespace', 'netatlas'], READER_NAMESPACE],
    // The string "false" is true to the templates' if, so it would render the ingress it means to leave out.
    ['ingress.enabled is a string', [...CI_VALUES, '--set-string', 'ingress.enabled=false'], 'ingress.enabled must be true or false'],
    ['reader mode with clusters', [...CI_VALUES, ...READER_MODE], READER_ONLY],
    ['reader mode with an ingress', [...READER_MODE, '--set', 'ingress.enabled=true'], READER_ONLY],
    // The string "false" is true to the reader check's or too, so the boolean check must come before it.
    ['ingress.enabled as a string in reader mode', [...READER_MODE, '--set-string', 'ingress.enabled=false'], 'ingress.enabled must be true or false'],
    // The string "false" is true to the token Secret's if too, so it would render the token it means to leave out.
    ['token.create as a string in reader mode', [...READER_MODE, '--set-string', 'token.create=false'], 'token.create must be true or false'],
    // netatlas refuses an empty registry at start, so the chart refuses it instead of starting a pod that stops.
    ['ui mode with no clusters', [], NO_CLUSTERS],
    ['kubescape-operator.enabled is a string', [...CI_VALUES, '--set-string', 'kubescape-operator.enabled=false'], 'kubescape-operator.enabled must be true or false'],
    // An ingress with no host would render notes and TLS for an empty address.
    ['an ingress with no host', [...CI_VALUES, '--set', 'ingress.enabled=true', '--set', 'ingress.tls.secretName=netatlas-tls'], 'ingress.enabled needs ingress.host, the address people open netatlas on'],
  ])('refuses %s', (_name, args, message) => {
    const run = helm('template', args);

    expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1], run.stdout]).toStrictEqual([1, message, '']);
  });

  // A person who meets the refusal looks for its words in the docs, so the page quotes the whole of it.
  it('docs/install.md quotes the refusal of ui mode with no clusters word for word', () => {
    const page = readFileSync(`${root}docs/install.md`, 'utf8');

    expect(page.match(/The install fails with `([^`]*)`/)?.[1]).toBe(NO_CLUSTERS);
  });

  // Helm runs against the current kubectl context unless told another, and a person who grants the access again usually
  // has netatlas's own cluster current, where reader mode would install in the wrong cluster or refuse on the ClusterRole
  // ui mode made. So each helm command of the page's grant section names the cluster to read right after the chart's
  // address and version, as the kubectl command beside them names it with --context, and the release check still reads
  // the version right after the address. A command that names none shows here whole.
  it("every helm command in docs/findings.md's grant section names the cluster to read right after the chart's version", () => {
    const lines = readFileSync(`${root}docs/findings.md`, 'utf8').split('\n');
    const start = lines.indexOf('## Grant the access again');
    const section = lines.slice(start + 1);
    const end = section.findIndex((line) => line.startsWith('## '));
    const commands = (end === -1 ? section : section.slice(0, end)).map((line) => line.trim()).filter((line) => line.startsWith('helm '));

    expect(commands.map((command) => command.match(/ oci:\/\/ghcr\.io\/kitecorp\/charts\/netatlas --version \S+ (--kube-context \S+) /)?.[1] ?? command)).toStrictEqual([
      '--kube-context <cluster-to-read>',
      '--kube-context <cluster-to-read>',
      '--kube-context <cluster-to-read>',
    ]);
  });

  // The reader role and the mounted token serve only an inCluster login; the EKS logins' webhook mounts its own token.
  it.each<[string, string[], string[], boolean | undefined]>([
    ['a cluster read with inCluster', CI_VALUES, ['ClusterRole', 'ClusterRoleBinding', 'ConfigMap', 'Deployment', 'Service', 'ServiceAccount'], undefined],
    [
      'EKS clusters only',
      ['--set-json', 'clusters=[{"name":"prod-eu-1","server":"https://x.eks.amazonaws.com","caData":"LS0t","login":{"type":"eks","clusterName":"prod-eu-1","region":"eu-west-1"}}]'],
      ['ConfigMap', 'Deployment', 'Service', 'ServiceAccount'],
      false,
    ],
  ])('grants the reader role and mounts the token for %s only when it is used', (_name, args, kinds, automount) => {
    const docs = render(args);
    expect([docs.map((d) => d.kind).sort(), (pod(docs).spec as { automountServiceAccountToken?: boolean }).automountServiceAccountToken]).toStrictEqual([kinds, automount]);
  });

  // These rows guard today's objects. In netatlas-access, where reader mode installs, ui mode still renders no reader
  // object: the token Secret follows mode, never the namespace.
  it.each<[string, string[]]>([
    ['in the namespace default', CI_VALUES],
    ['in netatlas-access', [...CI_VALUES, '--namespace', 'netatlas-access']],
  ])('ui mode renders the objects of 0.3.1 and no reader object %s', (_name, args) => {
    expect(ids(render(args))).toStrictEqual(['ClusterRole t-reader', 'ClusterRoleBinding t-reader', 'ConfigMap t', 'Deployment t', 'Service t', 'ServiceAccount t']);
  });

  // reader mode installs deploy/reader-access.yaml's objects but its Namespace, which helm's --namespace stands for.
  // Labels are left out, as the chart adds Helm's. The file binds the ServiceAccount only, for a cluster read with a
  // token; the chart's binding also names the group an EKS access entry maps netatlas's IAM role to.
  it("reader mode renders deploy/reader-access.yaml's objects but its Namespace, its binding also naming the group netatlas.dev:netatlas", () => {
    const fields = (d: Manifest) => ({
      kind: d.kind,
      name: d.metadata.name,
      namespace: d.metadata.namespace,
      type: d.type,
      annotations: d.metadata.annotations,
      rules: d.rules,
      roleRef: d.roleRef,
      subjects: d.subjects,
    });
    const byId = (docs: Manifest[]) => Object.fromEntries(docs.map((d) => [`${d.kind} ${d.metadata.name}`, fields(d)]));
    const file = byId(manifests(readFileSync(`${root}deploy/reader-access.yaml`, 'utf8')).filter((d) => d.kind !== 'Namespace'));
    const docs = render(READER_MODE);
    const role = docs.find((d) => d.kind === 'ClusterRole' && d.metadata.name === 'netatlas-reader');

    expect([ids(docs), byId(docs), grants(role?.rules ?? [])]).toStrictEqual([
      ['ClusterRole netatlas-reader', 'ClusterRoleBinding netatlas-reader', 'Secret netatlas-reader-token', 'ServiceAccount netatlas-reader'],
      { ...file, 'ClusterRoleBinding netatlas-reader': { ...file['ClusterRoleBinding netatlas-reader'], subjects: [SA, GROUP] } },
      READ_ONLY,
    ]);
  });

  // A cluster read through IAM on EKS never uses the token, which does not expire, so token.create=false leaves it out.
  // The default keeps it: the row "reader mode's token Secret carries no token" reads that Secret.
  it('reader mode with token.create=false renders no token Secret', () => {
    expect(ids(render([...READER_MODE, '--set', 'token.create=false']))).toStrictEqual(['ClusterRole netatlas-reader', 'ClusterRoleBinding netatlas-reader', 'ServiceAccount netatlas-reader']);
  });

  // Literals, not read from deploy/reader-access.yaml or a chart file, so an edit to either cannot move a subject unseen.
  // ui mode binds netatlas's own ServiceAccount, in the release's namespace, and no group.
  it.each<[string, string[], string, unknown]>([
    ['reader mode', READER_MODE, 'netatlas-reader', [SA, GROUP]],
    ['ui mode', CI_VALUES, 't-reader', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
  ])('%s binds exactly these subjects, named and namespaced', (_mode, args, name, subjects) => {
    const binding = render(args).find((d) => d.kind === 'ClusterRoleBinding' && d.metadata.name === name);

    expect([binding?.roleRef, binding?.subjects]).toStrictEqual([{ apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name }, subjects]);
  });

  // Helm keeps each revision's manifest in a Secret of the release's namespace, and helm get manifest prints it back, so a
  // token written in the template would be copied into every revision. Kubernetes fills the token in.
  it("reader mode's token Secret carries no token", () => {
    const secret = find(render(READER_MODE), 'Secret');

    expect([Object.keys(secret ?? {}).sort(), secret?.metadata.annotations]).toStrictEqual([
      ['apiVersion', 'kind', 'metadata', 'type'],
      { 'kubernetes.io/service-account.name': 'netatlas-reader' },
    ]);
  });

  // A later release binds these names, so no value may change them. The namespace is written in the objects: helm
  // template prints none the template leaves out, and an apply into another namespace would leave the binding naming a
  // ServiceAccount in netatlas-access that whoever may create one there could make. No value changes the binding's
  // subjects either: the group is always bound in reader mode, under the same name.
  it("values cannot rename or move reader mode's objects", () => {
    const docs = render([...READER_MODE, '--set', 'fullnameOverride=x', '--set', 'nameOverride=x', '--set', 'serviceAccount.name=x', '--set', 'serviceAccount.namespace=x', '--set', 'serviceAccount.annotations.a=b']);

    expect([
      docs.map((d) => `${d.kind} ${d.metadata.namespace ?? '-'} ${d.metadata.name}`).sort(),
      find(docs, 'ServiceAccount')?.metadata.annotations,
      find(docs, 'ClusterRoleBinding')?.subjects,
    ]).toStrictEqual([
      ['ClusterRole - netatlas-reader', 'ClusterRoleBinding - netatlas-reader', 'Secret netatlas-access netatlas-reader-token', 'ServiceAccount netatlas-access netatlas-reader'],
      undefined,
      [SA, GROUP],
    ]);
  });

  // grants() reads only these keys, so a nonResourceURLs added to a rule would pass the READ_ONLY rows. The t-reader row
  // guards today's role.
  it.each<[string, string[]]>([
    ['t-reader', CI_VALUES],
    ['netatlas-reader', READER_MODE],
  ])("the reader role %s's rules hold only the four rule keys", (name, args) => {
    const role = render(args).find((d) => d.kind === 'ClusterRole' && d.metadata.name === name);

    expect([...new Set((role?.rules ?? []).flatMap((r) => Object.keys(r)))].sort()).toStrictEqual(['apiGroups', 'resourceNames', 'resources', 'verbs']);
  });

  // An aggregationRule on the role would let any ClusterRole that carries its label add rules to it, and so to every
  // subject bound to it, the group among them; grants() and the rows above read only the rules. Both rows guard today's
  // objects.
  it.each<[string, string[]]>([
    ['netatlas-reader', READER_MODE],
    ['t-reader', CI_VALUES],
  ])('the reader role %s and its binding hold only these top-level keys', (name, args) => {
    const docs = render(args);
    const named = (kind: string) => docs.find((d) => d.kind === kind && d.metadata.name === name) ?? {};

    expect([Object.keys(named('ClusterRole')).sort(), Object.keys(named('ClusterRoleBinding')).sort()]).toStrictEqual([
      ['apiVersion', 'kind', 'metadata', 'rules'],
      ['apiVersion', 'kind', 'metadata', 'roleRef', 'subjects'],
    ]);
  });

  // Every role a binding gives a read subject, the group among them, matched by name only so that more roles are checked,
  // not fewer, grants exactly READ_ONLY: no Secrets, no other kind and no verb but get, list and watch. Kubescape is off
  // in both modes.
  it('no role bound to the read subjects grants a verb but get, list and watch', () => {
    const bound = (docs: Manifest[]) =>
      docs
        .filter(
          (d) =>
            (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') &&
            (d.subjects ?? []).some((s) => s.name === 'netatlas-reader' || s.name === 't' || s.name === 'netatlas.dev:netatlas'),
        )
        .map((binding) => {
          const rules = docs.find((d) => d.kind === binding.roleRef?.kind && d.metadata.name === binding.roleRef?.name)?.rules ?? [];
          return [`${binding.kind} ${binding.metadata.name}`, grants(rules), [...new Set(rules.flatMap((r) => r.verbs))].sort()];
        });

    expect([bound(render()), bound(render(READER_MODE))]).toStrictEqual([
      [['ClusterRoleBinding t-reader', READ_ONLY, ['get', 'list', 'watch']]],
      [['ClusterRoleBinding netatlas-reader', READ_ONLY, ['get', 'list', 'watch']]],
    ]);
  });

  // Whoever a cluster's authenticator puts in the group netatlas.dev:netatlas, through an EKS access entry or otherwise,
  // reads what every role bound to it grants, so the group sits only in reader mode's binding, with Kubescape's own
  // bindings rendered too: the battery's reader-mode values in atlas-b, and ui mode's.
  it('only reader mode binds the group netatlas.dev:netatlas, with Kubescape on too', () => {
    const boundTo = (docs: Manifest[]) =>
      docs
        .filter((d) => (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') && (d.subjects ?? []).some((s) => s.kind === 'Group' && s.name === 'netatlas.dev:netatlas'))
        .map((d) => `${d.kind} ${d.metadata.name}`)
        .sort();

    expect([boundTo(render([...READER_MODE, '-f', 'e2e/kubescape-values.yaml'])), boundTo(render(KUBESCAPE_ON))]).toStrictEqual([['ClusterRoleBinding netatlas-reader'], []]);
  });

  // The example only maps the role to a group; reader mode's binding gives the group its read. A group name other than
  // the chart's would leave the role mapped to a group nothing is bound to, which reads nothing. The block list shows no
  // kubernetes provider, no access policy association and no data source: the example makes nothing in the cluster.
  it("the Terraform example maps netatlas's IAM role to the group reader mode binds, and makes nothing else", () => {
    const text = readFileSync(`${root}examples/terraform/eks-access/main.tf`, 'utf8');

    expect([
      [...text.matchAll(/^(provider|resource|data) "([^"]+)"(?: "([^"]+)")?/gm)].map((m) => m.slice(1).filter(Boolean).join(' ')),
      text.match(/^\s*group\s*=\s*"([^"]*)"/m)?.[1],
      [...text.matchAll(/kubernetes_groups\s*=\s*\[([^\]]*)\]/g)].map((m) => (m[1] ?? '').trim()),
      text.match(/type\s*=\s*"([^"]*)"/)?.[1],
    ]).toStrictEqual([['provider aws', 'resource aws_eks_access_entry netatlas'], 'netatlas.dev:netatlas', ['local.group'], 'STANDARD']);
  });

  // Helm runs the templates of one folder from the last name to the first and stops at the first fail, so the checks in
  // validate.yaml speak before any other template's only while it sorts last.
  it('no template sorts after validate.yaml', () => {
    const templates = readdirSync(`${root}charts/netatlas/templates`).filter((f) => !f.startsWith('_')).sort();

    expect(templates.at(-1)).toBe('validate.yaml');
  });

  // lookup answers empty under helm template and a client-side dry run, so only the text shows which templates read the
  // cluster: one that does may render on an install what no test here sees. Notes are stored with the release and printed
  // by helm get notes, so a looked-up Secret there would keep its token and print it each time. validate.yaml looks up
  // Kubescape's CRDs, and it renders nothing.
  it('no template but validate.yaml reads from the cluster', () => {
    const lookups = (file: string) => readFileSync(`${root}charts/netatlas/templates/${file}`, 'utf8').split('lookup').length - 1;

    expect(readdirSync(`${root}charts/netatlas/templates`).filter((file) => lookups(file) > 0).sort()).toStrictEqual(['validate.yaml']);
  });

  // The warning names everything an unauthenticated visitor sees, the findings among it: the list of open workloads with a
  // critical or high vulnerability is a list of targets. Create policy sends a token as Apply does, so the TLS lines name
  // both.
  const EXPOSED =
    "Anyone who can reach netatlas.example.com sees every cluster's policies, the traffic measured between their workloads and the outside hosts they call, the connections Kubescape saw between them and the NetworkPolicy it suggests for each, and the vulnerabilities and failed controls Kubescape found in each workload, with a list of the open workloads that have a critical or high vulnerability. netatlas has no login of its own, so protect this ingress. Apply and Create policy send a Kubernetes token: serve it over TLS only.";

  it.each<[string, string[], string[]]>([
    ['no ingress', [], []],
    [
      'an ingress without TLS',
      ['--set', 'ingress.enabled=true', '--set', 'ingress.host=netatlas.example.com'],
      [
        EXPOSED,
        'This ingress names no TLS secret. netatlas offers Apply and Create policy only over HTTPS, so unless TLS ends in front of the ingress, both stay off there and Copy YAML still works.',
      ],
    ],
    [
      'an ingress with TLS',
      ['--set', 'ingress.enabled=true', '--set', 'ingress.host=netatlas.example.com', '--set', 'ingress.tls.secretName=netatlas-tls'],
      [EXPOSED],
    ],
  ])('notes for %s give the port-forward line and the ingress warnings', (_name, args, warnings) => {
    expect(notes([...CI_VALUES, ...args])).toStrictEqual([0, ['Open netatlas on http://localhost:3000 after:', '  kubectl port-forward --namespace default service/t 3000:80', ...warnings]]);
  });

  // The command that copies the reader token beside netatlas, which reader mode's notes and docs/clusters.md both give.
  const COPY_TOKEN = [
    'kubectl --context <netatlas-cluster> create namespace netatlas --dry-run=client -o yaml | kubectl --context <netatlas-cluster> apply -f -',
    "kubectl --context <cluster-to-read> -n netatlas-access get secret netatlas-reader-token -o go-template='apiVersion: v1",
    'kind: Secret',
    'type: Opaque',
    'metadata:',
    '  name: netatlas-<name>',
    '  namespace: netatlas',
    'data:',
    '  token: {{index .data "token"}}',
    '  ca.crt: {{index .data "ca.crt"}}',
    "' | kubectl --context <netatlas-cluster> apply -f -",
  ];

  // No line but these, so the notes print no value, no looked-up field and none of ui mode's lines. Without the token
  // there is nothing to copy: such a cluster is read through IAM on EKS.
  it.each<[string, string[], string[]]>([
    [
      'the default',
      READER_MODE,
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas-reader, its token Secret netatlas-reader-token, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. This release runs no netatlas.",
        'A cluster netatlas reads through IAM on EKS is installed with --set token.create=false and copies nothing. Any other cluster copies the token beside netatlas:',
        ...COPY_TOKEN,
      ],
    ],
    [
      'token.create=false',
      [...READER_MODE, '--set', 'token.create=false'],
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas-reader, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. This release runs no netatlas.",
        'It holds no token: netatlas reads this cluster as its IAM role, which an EKS access entry maps to the group netatlas.dev:netatlas.',
      ],
    ],
  ])("reader mode's notes with %s are exactly these lines", (_name, args, lines) => {
    expect(notes(args)).toStrictEqual([0, lines]);
  });

  // The notes and the docs give one command, so an edit to either shows here. Step 2's block is read as a person copies it,
  // out of the list item's indent.
  it("the notes' copy command is the one docs/clusters.md gives", () => {
    const text = readFileSync(`${root}docs/clusters.md`, 'utf8');
    const step = text.indexOf('2. Copy the token and the CA into a Secret beside netatlas');
    const start = text.indexOf('```sh\n', step) + '```sh\n'.length;
    const block = text.slice(start, text.indexOf('\n   ```', start));

    expect(block.split('\n').map((l) => l.replace(/^ {3}/, ''))).toStrictEqual(COPY_TOKEN);
  });

  // Kubescape's chart creates no Namespace for the objects it writes into ksNamespace, so this chart renders it.
  it('the Namespace kubescape is rendered with Kubescape on, and not with it off', () => {
    const namespaces = (args: string[]) => render(args).filter((d) => d.kind === 'Namespace').map((d) => d.metadata.name);

    expect([namespaces(KUBESCAPE_ON), namespaces(CI_VALUES)]).toStrictEqual([['kubescape'], []]);
  });

  // These two labels on a DaemonSet in Kubescape's namespace are how netatlas tells the node agent among the DaemonSets it
  // watches. The values' maxLearningPeriod reaches the agent as maxSniffingTimePerContainer: how long it learns a
  // container before it marks the record complete.
  it('the node agent runs in kubescape with the labels netatlas finds it by, and learns each container for 24 hours', () => {
    const docs = render(KUBESCAPE_ON);
    const agent = docs.find((d) => d.kind === 'DaemonSet' && d.metadata.name === 'node-agent');
    const labels = agent?.metadata.labels ?? {};

    expect([agent?.metadata.namespace, labels['app.kubernetes.io/part-of'], labels['app.kubernetes.io/component'], configJson(docs, 'node-agent', 'config.json').maxSniffingTimePerContainer]).toStrictEqual([
      'kubescape',
      'kubescape',
      'node-agent',
      '24h',
    ]);
  });

  // Read from what Kubescape's chart renders, so a value set under the wrong section would show here as Kubescape's own
  // default. Kubescape warns about each capability it turns off because what it needs is missing, a backend or runtime
  // detection; the values turn those off themselves.
  it('the capabilities are the ones the values set, with no warning', () => {
    const SET = {
      runtimeObservability: 'enable',
      networkPolicyService: 'enable',
      continuousScan: 'enable',
      kubescapeOffline: 'enable',
      admissionController: 'disable',
      seccompProfileService: 'disable',
      nodeProfileService: 'disable',
      networkEventsStreaming: 'disable',
      httpDetection: 'disable',
    };
    const { capabilities, capabilityWarnings } = configJson(render(KUBESCAPE_ON), 'ks-capabilities', 'capabilities') as { capabilities?: Record<string, unknown>; capabilityWarnings?: unknown };

    expect([Object.fromEntries(Object.keys(SET).map((key) => [key, capabilities?.[key]])), capabilityWarnings]).toStrictEqual([SET, []]);
  });

  // An empty list means every namespace; Kubescape's own default scans the namespace default only (docs/findings.md).
  it('the matching rules name no namespace, so every namespace is scanned', () => {
    expect(configJson(render(KUBESCAPE_ON), 'cs-matching-rules', 'matchingRules.json').namespaces).toStrictEqual([]);
  });

  // Kubescape's objects get a namespace of their own. Storage's aggregated API needs its RoleBinding storage-auth-reader in
  // kube-system. The namespace does not keep Kubescape's accounts from the token Secrets in netatlas's namespace and in
  // netatlas-access: they read every Secret of the cluster unless kubescape-operator.global.enableClusterWideSecretAccess
  // is false (the rows after this one).
  it('every namespaced Kubescape object is in kubescape but one', () => {
    const elsewhere = kubescape(KUBESCAPE_ON).filter(({ doc }) => doc.metadata.namespace !== undefined && doc.metadata.namespace !== 'kubescape');

    expect(elsewhere.map(({ doc }) => `${doc.metadata.namespace} ${doc.kind} ${doc.metadata.name}`).sort()).toStrictEqual(['kube-system RoleBinding storage-auth-reader']);
  });

  // Kubescape's own default lets its accounts get, list and watch every Secret of the cluster it runs in, the token
  // Secrets of every cluster netatlas reads and the reader token among them, for its scans of private images. The chart
  // keeps that default, and kubescape-operator.global.enableClusterWideSecretAccess: false takes every ClusterRole rule
  // on Secrets from them. Each row lists the ClusterRoles bound to a ServiceAccount of the namespace kubescape that hold a
  // rule on secrets; the first shows what the second takes away. A Role in kubescape itself reaches only that namespace,
  // which holds no token of netatlas's, and is not listed.
  it.each<[string, string[], string[]]>([
    ["Kubescape's default", KUBESCAPE_ON, ['kubescape', 'operator']],
    ['enableClusterWideSecretAccess false', [...KUBESCAPE_ON, '--set', 'kubescape-operator.global.enableClusterWideSecretAccess=false'], []],
  ])("the ClusterRoles that let Kubescape's accounts read Secrets with %s", (_name, args, roles) => {
    const docs = render(args);
    const kubescapeAccount = (d: Manifest) => (d.subjects ?? []).some((s) => s.kind === 'ServiceAccount' && s.namespace === 'kubescape');
    const bound = new Set(
      docs.filter((d) => (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') && d.roleRef?.kind === 'ClusterRole' && kubescapeAccount(d)).map((d) => d.roleRef?.name),
    );

    expect(
      docs
        .filter((d) => d.kind === 'ClusterRole' && bound.has(d.metadata.name) && (d.rules ?? []).some((rule) => rule.resources?.includes('secrets')))
        .map((d) => d.metadata.name)
        .sort(),
    ).toStrictEqual(roles);
  });

  // Helm installs a chart's crds/ folders only on a first install, so deploy/kubescape-crds.yaml carries them for a
  // release that turns Kubescape on later, and the chart's CRD check looks up the names files/kubescape-crds.txt holds.
  // Kubescape's templates render other CRDs, which are ordinary objects of the release, so only the crds/ folders count.
  it("Kubescape's CRDs: --include-crds adds the six that deploy/kubescape-crds.yaml and files/kubescape-crds.txt hold", () => {
    const KUBESCAPE_CRDS = [
      'clustersecurityexceptions.kubescape.io',
      'operatorcommands.kubescape.io',
      'rules.kubescape.io',
      'runtimerulealertbindings.kubescape.io',
      'securityexceptions.kubescape.io',
      'servicesscanresults.kubescape.io',
    ];
    const crds = kubescape([...KUBESCAPE_ON, '--include-crds'])
      .filter(({ source }) => source.includes('/crds/'))
      .map(({ doc }) => doc);
    const file = manifests(readFileSync(`${root}deploy/kubescape-crds.yaml`, 'utf8'));
    const names = readFileSync(`${root}charts/netatlas/files/kubescape-crds.txt`, 'utf8').replace(/\n$/, '').split('\n');

    expect([crds.map((d) => d.metadata.name).sort(), crds, names]).toStrictEqual([KUBESCAPE_CRDS, file, KUBESCAPE_CRDS]);
  });

  // Helm drops a dependency its condition turns off before it renders, with its crds/ and its own subcharts.
  it('no CRD with Kubescape off', () => {
    expect(render([...CI_VALUES, '--include-crds']).filter((d) => d.kind === 'CustomResourceDefinition').map((d) => d.metadata.name)).toStrictEqual([]);
  });

  // Kubescape's entries of the images annotation, each named after the last part of its image's path, in name order.
  const KUBESCAPE_IMAGES: [string, string][] = [
    ['kubescape', 'quay.io/kubescape/kubescape:v4.0.20'],
    ['kubescape-ops-tool', 'quay.io/kubescape/kubescape-ops-tool:0.2.0-r1'],
    ['kubevuln', 'quay.io/kubescape/kubevuln:v0.3.578'],
    ['node-agent', 'quay.io/kubescape/node-agent:v0.3.310'],
    ['operator', 'quay.io/kubescape/operator:v0.2.209'],
    ['storage', 'quay.io/kubescape/storage:v0.0.382'],
  ];

  // The release check runs before Helm is set up, so it holds the annotation's other entries only to Kubescape's registry.
  // These rows hold the annotation and the render with Kubescape on to one list, so each fails for its own reason: an
  // entry missing or misnamed, or a Kubescape version that moves an image, until the list and the annotation follow. The
  // render's images include the scan jobs' templates that the operator keeps in ConfigMaps. The render row guards today's
  // render.
  it.each<[string, () => unknown, unknown]>([
    [
      "the annotation's Kubescape entries, as name and image",
      () =>
        (annotation('artifacthub.io/images') as { name: string; image: string }[])
          .filter((entry) => entry.name !== 'netatlas')
          .map((entry) => [entry.name, entry.image])
          .sort(([a = ''], [b = '']) => a.localeCompare(b)),
      KUBESCAPE_IMAGES,
    ],
    [
      'the images the render with Kubescape on names',
      () =>
        [...new Set([...template(KUBESCAPE_ON).matchAll(/^ *(?:- )?image: "?([^"\s]+)"?$/gm)].map((match) => match[1] ?? ''))]
          .filter((image) => !image.startsWith('ghcr.io/kitecorp/netatlas:'))
          .sort(),
      KUBESCAPE_IMAGES.map(([, image]) => image).sort(),
    ],
  ])('the images annotation lists what the chart can install: %s', (_name, actual, expected) => {
    expect(actual()).toStrictEqual(expected);
  });
});
