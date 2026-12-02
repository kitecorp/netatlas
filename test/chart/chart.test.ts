import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseRegistry } from '@/server/registry';
import { grants, READ_ONLY, type Rule, WRITES } from '@/server/sources/reader-kinds.fixture';
import { fetchKubescapeChartFirst } from '../kubescape-chart';
import { helm, type Manifest, notes, objects, root } from './helm';

const CI_VALUES = ['-f', 'charts/netatlas/ci/two-clusters-values.yaml'];
/** access mode, in the one namespace it installs in. */
const ACCESS_MODE = ['--set', 'mode=access', '--namespace', 'netatlas-access'];
const KUBESCAPE_ON = [...CI_VALUES, '--set', 'kubescape-operator.enabled=true'];
const INGRESS_ON = ['--set', 'ingress.enabled=true', '--set', 'ingress.host=netatlas.example.com'];
/**
 * The two subjects access mode binds its role to: the ServiceAccount a token login reads with, and the group an EKS access
 * entry maps netatlas's IAM role to. Literals, not read from a chart file, so an edit there cannot move a subject unseen.
 */
const SA = { kind: 'ServiceAccount', name: 'netatlas', namespace: 'netatlas-access' };
const GROUP = { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'netatlas.dev:netatlas' };

const manifests = (yaml: string) => objects(yaml).map(({ doc }) => doc);

/** What helm template prints; a refusal throws with helm's message. */
function template(args: string[]) {
  const run = helm('template', args);
  if (run.status !== 0) throw new Error(`helm template failed: ${run.stderr}`);
  return run.stdout;
}

function render(args: string[] = CI_VALUES): Manifest[] {
  return manifests(template(args));
}

/** The objects of Kubescape's chart, each with the file its `# Source:` line names. */
function kubescape(args: string[]) {
  return objects(template(args)).filter(({ source }) => source.startsWith('netatlas/charts/kubescape-operator/'));
}

const find = (docs: Manifest[], kind: string) => docs.find((d) => d.kind === kind);

/** The JSON a ConfigMap holds under one key, or {} when there is none. */
const configJson = (docs: Manifest[], name: string, key: string) =>
  JSON.parse(docs.find((d) => d.kind === 'ConfigMap' && d.metadata.name === name)?.data?.[key] ?? '{}') as Record<string, unknown>;

/** Each object as `kind name`, sorted. */
const ids = (docs: Manifest[]) => docs.map((d) => `${d.kind} ${d.metadata.name}`).sort();

/** The Deployment's strategy, its pod spec and its one container, as plain JSON. */
function pod(docs: Manifest[]) {
  const spec = find(docs, 'Deployment')?.spec as unknown as {
    replicas: number;
    strategy?: unknown;
    template: { spec: { securityContext: unknown; volumes: unknown[]; containers: Record<string, unknown>[] } };
  };
  return { replicas: spec.replicas, strategy: spec.strategy, spec: spec.template.spec, container: spec.template.spec.containers[0] ?? {} };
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
  // for example one whose words hold ': ' unquoted. helm lint does not read it, so only this test and CI's ah lint see it.
  // The list is this release's alone: Artifact Hub shows it as what changed in this version.
  it('lists each change in the Artifact Hub annotation as a plain string', () => {
    expect(annotation('artifacthub.io/changes')).toStrictEqual([
      "netatlas's image holds no package manager and none of the libraries only it needed",
      "Artifact Hub's security report covers netatlas's image; Kubescape's images, installed only with kubescape-operator.enabled=true, are listed and not scanned",
      'Both READMEs open with three steps and show one install command for each mode',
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

  // Artifact Hub shows the chart's README as the chart's page. From 0.5.0 a person signs in, and in mode writer netatlas
  // applies NetworkPolicies with its own account, so the page says both in the sentences every public page of netatlas
  // uses for them, each once, and no line keeps 0.4.0's words that netatlas had no login and showed everything to whoever
  // reached it. The pattern is written with a class in each phrase, so that a search of the repository for those words
  // finds the pages that still say them and not this test.
  it("the chart's README says who may open netatlas and what it may change, in the words of every public page", () => {
    const lines = readFileSync(`${root}charts/netatlas/README.md`, 'utf8').split('\n');
    const saying = (sentence: string) => lines.filter((line) => line.includes(sentence)).length;

    expect({
      whoMayOpen: saying(
        'netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward.',
      ),
      whatItMayChange: saying(
        'netatlas never reads the Secrets of the clusters it shows. The only objects of yours it changes are NetworkPolicies: by default it applies them with its own account for whoever is signed in, or you apply them with your own token. With mode viewer its account changes no NetworkPolicy.',
      ),
      wordsOf040: lines.filter((line) => /has no l[o]gin|anyone who (can )?r[e]ach/i.test(line)),
    }).toStrictEqual({ whoMayOpen: 1, whatItMayChange: 1, wordsOf040: [] });
  });

  // Artifact Hub keeps one security report per version of a package, at an address that names the version. The chart's
  // README links Kubescape's for the version of Kubescape's chart that this chart installs, so a new version of the
  // dependency fails this row until the link follows. Every link to Kubescape's package is read, so one written with no
  // version or with another shows here too.
  it("the chart's README links the security report of the Kubescape chart version the chart depends on", () => {
    const links = readFileSync(`${root}charts/netatlas/README.md`, 'utf8').match(/https:\/\/artifacthub\.io\/packages\/helm\/kubescape\/kubescape-operator[^)\s]*/g) ?? [];
    const linked = links.map((link) => /kubescape-operator\/([^/?#]+)/.exec(link)?.[1]);
    const chart = parse(readFileSync(`${root}charts/netatlas/Chart.yaml`, 'utf8')) as { dependencies?: { name: string; version: string }[] };
    const dependency = chart.dependencies?.find((d) => d.name === 'kubescape-operator')?.version;

    expect({ links, linked, dependency, agree: linked.length > 0 && linked.every((version) => version === dependency) }).toStrictEqual({
      links: ['https://artifacthub.io/packages/helm/kubescape/kubescape-operator/1.42.0?modal=security-report'],
      linked: ['1.42.0'],
      dependency: '1.42.0',
      agree: true,
    });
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
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'cluster-atlas-b', secret: { secretName: 'netatlas-atlas-b' } },
        { name: 'prometheus-atlas-b', secret: { secretName: 'prometheus-atlas-b' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'login', mountPath: '/var/run/netatlas/login', readOnly: true },
        { name: 'added', mountPath: '/var/run/netatlas/added', readOnly: true },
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

  it('runs the server on port 3000 with the registry file, the settings file, the health probes and the resources', () => {
    const { container } = pod(render());

    expect([container.image, container.env, container.ports, container.readinessProbe, container.livenessProbe, container.resources]).toStrictEqual([
      'ghcr.io/kitecorp/netatlas:0.5.1',
      [
        { name: 'NETATLAS_CLUSTERS_FILE', value: '/etc/netatlas/clusters.yaml' },
        { name: 'NETATLAS_SETTINGS_FILE', value: '/etc/netatlas/settings.json' },
        { name: 'PORT', value: '3000' },
        { name: 'HOSTNAME', value: '0.0.0.0' },
      ],
      [{ name: 'http', containerPort: 3000, protocol: 'TCP' }],
      { httpGet: { path: '/api/health', port: 'http' }, periodSeconds: 10 },
      { httpGet: { path: '/api/health', port: 'http' }, periodSeconds: 20, failureThreshold: 6 },
      { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '512Mi' } },
    ]);
  });

  // The objects with the ingress on and off are the rows of "renders exactly these objects" below.
  it('serves on port 80 inside the cluster', () => {
    expect(find(render(), 'Service')?.spec).toStrictEqual({
      type: 'ClusterIP',
      selector: { 'app.kubernetes.io/name': 'netatlas', 'app.kubernetes.io/instance': 't' },
      ports: [{ name: 'http', port: 80, targetPort: 'http', protocol: 'TCP' }],
    });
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
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'prometheus-atlas-a', secret: { secretName: 'prometheus-atlas-a' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'login', mountPath: '/var/run/netatlas/login', readOnly: true },
        { name: 'added', mountPath: '/var/run/netatlas/added', readOnly: true },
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
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
      [
        { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
        { name: 'login', mountPath: '/var/run/netatlas/login', readOnly: true },
        { name: 'added', mountPath: '/var/run/netatlas/added', readOnly: true },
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

  const ACCESS_NAMESPACE = 'access mode installs the ServiceAccount netatlas in the namespace netatlas-access: install it there';
  const ACCESS_ONLY = 'access mode installs no netatlas, so it takes no clusters, no ingress and no login: remove them, or set mode: writer';
  /** The test values with mode given to --set, which reads a number or a boolean as one, not as a string. */
  const withMode = (value: string) => [...CI_VALUES, '--set', `mode=${value}`];

  // A refusal prints no object, and its error does not repeat the test password a row gives it. Helm keeps Kubescape's
  // chart on when the path its condition names is absent, and runs a subchart's templates before the parent's, so the
  // row without Kubescape's section also shows that Kubescape's templates, given values without it, do not stop the
  // render before this chart's check speaks.
  it.each<[string, string[], string]>([
    ["values without Kubescape's section", [...CI_VALUES, '--set', 'kubescape-operator=null'], 'kubescape-operator.enabled must be true or false'],
    ['an unknown mode', withMode('writr'), 'mode must be writer, viewer or access, not "writr"'],
    // 0.4.0's names get no alias, so neither of them changes meaning unseen.
    ["0.4.0's mode ui", withMode('ui'), 'mode must be writer, viewer or access, not "ui"'],
    ["0.4.0's mode reader", withMode('reader'), 'mode must be writer, viewer or access, not "reader"'],
    // A mode that is not a string stops the render in the templates' own comparison, so only the check names it.
    ['mode as a number', withMode('1'), 'mode must be writer, viewer or access, not "1"'],
    ['mode as a boolean', withMode('true'), 'mode must be writer, viewer or access, not "true"'],
    ['mode as a list', [...CI_VALUES, '--set-json', 'mode=["access"]'], 'mode must be writer, viewer or access, not "[access]"'],
    // --set mode=null deletes the key, as values that lack mode do, so the chart sees no mode at all; --set mode= gives
    // the empty string. A person reads the same words for both.
    ['mode set to null', withMode('null'), 'mode must be writer, viewer or access, not ""'],
    ['mode set to the empty string', withMode(''), 'mode must be writer, viewer or access, not ""'],
    ['mode in upper case', withMode('ACCESS'), 'mode must be writer, viewer or access, not "ACCESS"'],
    ['mode with a trailing space', [...CI_VALUES, '--set-string', 'mode=access '], 'mode must be writer, viewer or access, not "access "'],
    ['access mode in another namespace', ['--set', 'mode=access', '--namespace', 'netatlas'], ACCESS_NAMESPACE],
    // The string "false" is true to the templates' if, so it would render the ingress it means to leave out.
    ['ingress.enabled is a string', [...CI_VALUES, '--set-string', 'ingress.enabled=false'], 'ingress.enabled must be true or false'],
    // The chart's default clusters list holds netatlas's own cluster, and access mode accepts that default, so only a list
    // that differs from it is refused: here one entry read with inCluster, as the default's is, under another name.
    ['access mode with clusters other than the default', [...ACCESS_MODE, '--set-json', 'clusters=[{"name":"x","login":{"type":"inCluster"}}]'], ACCESS_ONLY],
    ['access mode with an ingress', [...ACCESS_MODE, '--set', 'ingress.enabled=true'], ACCESS_ONLY],
    ['access mode with login.password', [...ACCESS_MODE, '--set', 'login.password=secret-under-test'], ACCESS_ONLY],
    // The string "false" is true to the access check's or too, so the boolean check must come before it.
    ['ingress.enabled as a string in access mode', [...ACCESS_MODE, '--set-string', 'ingress.enabled=false'], 'ingress.enabled must be true or false'],
    // The string "false" is true to the token Secret's if too, so it would render the token it means to leave out.
    ['token.create as a string in access mode', [...ACCESS_MODE, '--set-string', 'token.create=false'], 'token.create must be true or false'],
    ['login.username empty', [...CI_VALUES, '--set', 'login.username='], 'login.username must not be empty'],
    [
      'login.password and login.existingSecret both',
      [...CI_VALUES, '--set', 'login.password=secret-under-test', '--set', 'login.existingSecret=mine'],
      'login.password and login.existingSecret: set one of them, not both',
    ],
    // 14 characters, one under the shortest password netatlas signs in with.
    ['login.password of 14 characters', [...CI_VALUES, '--set', 'login.password=fourteen-chars'], 'login.password must have at least 15 characters'],
    ['apply.refusedNamespaces as a string', [...CI_VALUES, '--set', 'apply.refusedNamespaces=kube-system'], 'apply.refusedNamespaces must be a list of namespace names'],
    // netatlas compares a namespace with each entry exactly, and a namespace's name is a lower-case DNS label, so an entry
    // that is none would refuse nothing.
    [
      'an apply.refusedNamespaces entry in capitals',
      [...CI_VALUES, '--set-json', 'apply.refusedNamespaces=["Kube-System"]'],
      'apply.refusedNamespaces must be namespace names: Kube-System',
    ],
    [
      'an apply.refusedNamespaces entry with a space',
      [...CI_VALUES, '--set-json', 'apply.refusedNamespaces=["istio system"]'],
      'apply.refusedNamespaces must be namespace names: istio system',
    ],
    // The string "false" is true to the template's if, so it would render the NetworkPolicy it means to leave out.
    ['networkPolicy.enabled as a string', [...CI_VALUES, '--set-string', 'networkPolicy.enabled=false'], 'networkPolicy.enabled must be true or false'],
    ['allowedHosts as a string', [...CI_VALUES, '--set', 'allowedHosts=proxy.example'], 'allowedHosts must be a list of host names'],
    // netatlas compares the Host header's name, without its port, with each entry: an entry holding a port, a scheme or a
    // path would never be one of them.
    [
      'an allowedHosts entry with a port',
      [...CI_VALUES, '--set-json', 'allowedHosts=["proxy.example:8443"]'],
      'allowedHosts must be host names, without a scheme or a port: proxy.example:8443',
    ],
    [
      'an allowedHosts entry with a scheme',
      [...CI_VALUES, '--set-json', 'allowedHosts=["https://proxy.example"]'],
      'allowedHosts must be host names, without a scheme or a port: https://proxy.example',
    ],
    [
      'an allowedHosts entry with a path',
      [...CI_VALUES, '--set-json', 'allowedHosts=["proxy.example/netatlas"]'],
      'allowedHosts must be host names, without a scheme or a port: proxy.example/netatlas',
    ],
    ['kubescape-operator.enabled is a string', [...CI_VALUES, '--set-string', 'kubescape-operator.enabled=false'], 'kubescape-operator.enabled must be true or false'],
    // An ingress with no host would render notes and TLS for an empty address.
    ['an ingress with no host', [...CI_VALUES, '--set', 'ingress.enabled=true', '--set', 'ingress.tls.secretName=netatlas-tls'], 'ingress.enabled needs ingress.host, the address people open netatlas on'],
  ])('refuses %s', (_name, args, message) => {
    const run = helm('template', args);

    expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1], run.stdout, run.stderr.split('secret-under-test').length - 1]).toStrictEqual([1, message, '', 0]);
  });

  // A password given from a file (helm --set-file) keeps the file's line end, and a file saved as "UTF-8 with BOM" (as
  // Windows PowerShell 5.1's -Encoding UTF8 and Notepad save it) starts with a byte order mark. netatlas reads its
  // password as the text without one byte order mark at its start and one final line end, so the chart counts it that
  // way too: 14 characters with a line end, or with the mark, are refused as 14 characters are, and 15 render. The two
  // passwords are placeholders that sign in to nothing.
  describe('login.password from a file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'netatlas-password-'));
    afterAll(() => rmSync(folder, { recursive: true, force: true }));

    it.each<[string, string, [number | null, string | undefined]]>([
      ['14 characters and a newline', 'fourteen-chars\n', [1, 'login.password must have at least 15 characters']],
      ['14 characters and a Windows line end', 'fourteen-chars\r\n', [1, 'login.password must have at least 15 characters']],
      ['15 characters and a newline', 'fifteen-letters\n', [0, undefined]],
      ['a byte order mark, 14 characters and a newline', '\uFEFFfourteen-chars\n', [1, 'login.password must have at least 15 characters']],
      ['a byte order mark, 15 characters and a newline', '\uFEFFfifteen-letters\n', [0, undefined]],
    ])('a file of %s: helm template answers as the 15-character rule says', (name, text, expected) => {
      // helm --set-file reads a comma as the start of another key=path pair, so the file's name holds none.
      const file = join(folder, `${name.replace(/[^A-Za-z0-9]+/g, '-')}.txt`);
      writeFileSync(file, text);

      const run = helm('template', [...CI_VALUES, '--set-file', `login.password=${file}`]);

      expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1]]).toStrictEqual(expected);
    });
  });

  // Helm runs against the current kubectl context unless told another, and a person who grants the access again usually
  // has netatlas's own cluster current, where access mode would install in the wrong cluster or refuse on the ClusterRole
  // writer mode made. So each helm command of the page's grant section names the cluster to read right after the chart's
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

  // writer, the default, and viewer both run netatlas; only writer renders the role that writes NetworkPolicies. With the
  // chart's own values netatlas reads its own cluster, so the reader role is there. In netatlas-access, where access mode
  // installs, writer mode still renders no access object: the token Secret follows mode, never the namespace. A password
  // from values lives in its own Secret, t-login-values, in place of t-login, the one netatlas fills. With
  // login.existingSecret the password is the person's Secret, so the chart renders neither. The ingress controller
  // must reach the pod, so with the ingress on there is no NetworkPolicy, in viewer as in writer. Clusters are added on
  // the page, so the chart does not refuse an install that lists none, and with no inCluster login it renders no
  // ClusterRole.
  it.each<[string, string[], string[]]>([
    [
      "the chart's own values",
      [],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'the default, in netatlas-access',
      [...CI_VALUES, '--namespace', 'netatlas-access'],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'mode=writer',
      withMode('writer'),
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'mode=viewer',
      withMode('viewer'),
      [
        'ClusterRole t-reader',
        'ClusterRoleBinding t-reader',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'mode=viewer with the ingress on',
      [...withMode('viewer'), ...INGRESS_ON],
      [
        'ClusterRole t-reader',
        'ClusterRoleBinding t-reader',
        'ConfigMap t',
        'Deployment t',
        'Ingress t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'login.password',
      [...CI_VALUES, '--set', 'login.password=secret-under-test'],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login-values',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'login.existingSecret',
      [...CI_VALUES, '--set', 'login.existingSecret=mine'],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'NetworkPolicy t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'the ingress on',
      [...CI_VALUES, ...INGRESS_ON],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'Ingress t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'networkPolicy.enabled=false',
      [...CI_VALUES, '--set', 'networkPolicy.enabled=false'],
      [
        'ClusterRole t-reader',
        'ClusterRole t-writer',
        'ClusterRoleBinding t-reader',
        'ClusterRoleBinding t-writer',
        'ConfigMap t',
        'Deployment t',
        'Role t',
        'RoleBinding t',
        'Secret t-clusters',
        'Secret t-login',
        'Service t',
        'ServiceAccount t',
      ],
    ],
    [
      'no clusters',
      ['--set-json', 'clusters=[]'],
      ['ConfigMap t', 'Deployment t', 'NetworkPolicy t', 'Role t', 'RoleBinding t', 'Secret t-clusters', 'Secret t-login', 'Service t', 'ServiceAccount t'],
    ],
  ])('%s renders exactly these objects, and no access object', (_name, args, objects) => {
    expect(ids(render(args))).toStrictEqual(objects);
  });

  // netatlas fills t-login (the password it makes) and t-clusters (each cluster added on the page) with its own patch.
  // Helm 4 applies server side, so a field that Helm writes into one of them belongs to Helm, and an upgrade that
  // writes it again conflicts with netatlas's patch. Helm therefore writes no field into either, neither data nor
  // stringData, in every render that has them; each row lists the two that its render has, with the fields Helm wrote.
  it.each<[string, string[], [string, string[]][]]>([
    ['the password netatlas makes', [], [['t-clusters', []], ['t-login', []]]],
    ['login.password', ['--set', 'login.password=secret-under-test'], [['t-clusters', []]]],
    ['login.existingSecret', ['--set', 'login.existingSecret=mine'], [['t-clusters', []]]],
  ])('with %s, Helm writes no data into the Secrets netatlas fills', (_name, args, secrets) => {
    expect(
      render(args)
        .filter((d) => d.kind === 'Secret' && (d.metadata.name === 't-login' || d.metadata.name === 't-clusters'))
        .map((d): [string, string[]] => [d.metadata.name, Object.keys(d).filter((key) => key === 'data' || key === 'stringData')])
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toStrictEqual(secrets);
  });

  // A password from values lives in its own Secret, which netatlas only reads, so moving between the made password and
  // one in values swaps one Secret for the other and Helm never writes a field netatlas wrote. The row counts the test
  // password in the whole render, as written and in base64, so a copy of it in another object shows here. The test
  // password signs in to nothing.
  it('with login.password, Secret t-login-values holds exactly the password', () => {
    const text = template(['--set', 'login.password=secret-under-test']);
    const secret = manifests(text).find((d) => d.kind === 'Secret' && d.metadata.name === 't-login-values');

    expect([secret?.metadata.name, secret?.data, text.split('secret-under-test').length - 1, text.split('c2VjcmV0LXVuZGVyLXRlc3Q=').length - 1]).toStrictEqual([
      't-login-values',
      { password: 'c2VjcmV0LXVuZGVyLXRlc3Q=' },
      0,
      1,
    ]);
  });

  // netatlas may patch only its own two Secrets, and so read them: t-login only while it makes the password, since a
  // password set in values (t-login-values) or in the person's Secret is never netatlas's to write.
  it.each<[string, string[], Rule[]]>([
    ['the password netatlas makes', [], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters', 't-login'] }]],
    ['login.password', ['--set', 'login.password=secret-under-test'], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters'] }]],
    ['login.existingSecret', ['--set', 'login.existingSecret=mine'], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters'] }]],
  ])("with %s, Role t's rules are exactly this one", (_name, args, rules) => {
    expect(render(args).find((d) => d.kind === 'Role' && d.metadata.name === 't')?.rules).toStrictEqual(rules);
  });

  // With the ingress off no other pod reaches the sign-in page but one that runs in the node's own network: the policy
  // selects netatlas's pod and, with no ingress rule, admits no other pod. Traffic from the node is not refused, so the
  // kubelet's probes and a port-forward still pass.
  it('NetworkPolicy t selects the pod and admits no other pod', () => {
    expect(find(render([]), 'NetworkPolicy')?.spec).toStrictEqual({
      podSelector: { matchLabels: { 'app.kubernetes.io/name': 'netatlas', 'app.kubernetes.io/instance': 't' } },
      policyTypes: ['Ingress'],
    });
  });

  // netatlas patches its two Secrets with its ServiceAccount's token, so the token is mounted whatever the clusters, with
  // only an EKS cluster too. With Recreate and one replica, one pod at a time starts, so one start makes the password.
  // A subPath mount never sees a change to its Secret, so both Secrets are mounted whole: the password's at login (the
  // file password), and t-clusters at added (one file per cluster added on the page).
  const NETATLAS_MOUNTS = [
    { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
    { name: 'login', mountPath: '/var/run/netatlas/login', readOnly: true },
    { name: 'added', mountPath: '/var/run/netatlas/added', readOnly: true },
    { name: 'next-cache', mountPath: '/app/.next/cache' },
    { name: 'tmp', mountPath: '/tmp' },
  ];

  it.each<[string, string[], unknown[]]>([
    [
      "the chart's own values",
      [],
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
    ],
    [
      'login.password',
      ['--set', 'login.password=secret-under-test'],
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'login', secret: { secretName: 't-login-values' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
    ],
    [
      'login.existingSecret',
      ['--set', 'login.existingSecret=mine'],
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'login', secret: { secretName: 'mine' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
    ],
    [
      'only an EKS cluster',
      ['--set-json', 'clusters=[{"name":"prod-eu-1","server":"https://x.eks.amazonaws.com","caData":"LS0t","login":{"type":"eks","clusterName":"prod-eu-1","region":"eu-west-1"}}]'],
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
    ],
  ])('with %s, the Deployment recreates its pod, mounts the token and both Secrets', (_name, args, volumes) => {
    const { strategy, spec, container } = pod(render(args));

    expect([strategy, (spec as { automountServiceAccountToken?: boolean }).automountServiceAccountToken, spec.volumes, container.volumeMounts]).toStrictEqual([
      { type: 'Recreate' },
      undefined,
      volumes,
      NETATLAS_MOUNTS,
    ]);
  });

  // What the server reads at start. netatlas answers only to the host names the chart knows, and every one but
  // allowedHosts comes from values the chart already has: the Service's name, alone and as the two names it has inside
  // the cluster, <release>.<namespace>.svc and <release>.<namespace>.svc.cluster.local, and ingress.host while the
  // ingress is on. netatlas refuses to apply with its own account in its own namespace too, so the chart adds it to the
  // list.
  it.each<[string, string[], unknown]>([
    [
      'writer, the default, with the ingress on',
      INGRESS_ON,
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        username: 'admin',
        makesPassword: true,
        passwordSecret: 't-login',
        passwordFile: '/var/run/netatlas/login/password',
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example.com'],
      },
    ],
    [
      'writer, with login.password, the ingress off',
      ['--set', 'login.password=secret-under-test'],
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        username: 'admin',
        makesPassword: false,
        passwordSecret: 't-login-values',
        passwordFile: '/var/run/netatlas/login/password',
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local'],
      },
    ],
    [
      'viewer, with login.existingSecret and allowedHosts, the ingress off',
      [...withMode('viewer'), '--set', 'login.existingSecret=mine', '--set-json', 'allowedHosts=["proxy.example"]'],
      {
        mode: 'viewer',
        release: 't',
        namespace: 'default',
        username: 'admin',
        makesPassword: false,
        passwordSecret: 'mine',
        passwordFile: '/var/run/netatlas/login/password',
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'proxy.example'],
      },
    ],
  ])('settings.json for %s', (_name, args, settings) => {
    expect(configJson(render(args), 't', 'settings.json')).toStrictEqual(settings);
  });

  // netatlas reads settings.json once at start, so a change of it must roll the pod: the pod template carries a hash of
  // the ConfigMap, which changes with the settings and stays the same when the values do. The hash itself is not
  // written here: any change to the ConfigMap would move it.
  it('a change of the settings changes the pod annotation checksum/config, and the same values keep it', () => {
    const annotations = (hosts: string) => {
      const spec = find(render(['--set-json', `allowedHosts=${hosts}`]), 'Deployment')?.spec as unknown as { template: { metadata: { annotations?: Record<string, string> } } };
      return spec.template.metadata.annotations ?? {};
    };
    const a = annotations('["a.example"]');
    const again = annotations('["a.example"]');
    const b = annotations('["b.example"]');

    expect([Object.keys(a), a['checksum/config'] === b['checksum/config'], a['checksum/config'] === again['checksum/config']]).toStrictEqual([['checksum/config'], false, true]);
  });

  // A cluster added on the page is set up with both rules files, and its record keeps their hash, so the ConfigMap
  // carries them as the chart grants them.
  it('the ConfigMap carries the registry, both rules files and settings.json', () => {
    const data = render([]).find((d) => d.kind === 'ConfigMap' && d.metadata.name === 't')?.data ?? {};

    expect([Object.keys(data).sort(), grants((parse(data['reader-rules.yaml'] ?? '[]') ?? []) as Rule[]), grants((parse(data['writer-rules.yaml'] ?? '[]') ?? []) as Rule[])]).toStrictEqual([
      ['clusters.yaml', 'reader-rules.yaml', 'settings.json', 'writer-rules.yaml'],
      READ_ONLY,
      WRITES,
    ]);
  });

  // access mode installs only the read access, under fixed names: the ServiceAccount a token login reads with, its token
  // Secret, and the role, which grants exactly what netatlas reads. It takes the chart's default clusters list, and an
  // empty one too: its refusal asks to remove the clusters, and an empty list is no clusters.
  it.each<[string, string[]]>([
    ["the chart's default clusters list", ACCESS_MODE],
    ['an empty clusters list', [...ACCESS_MODE, '--set-json', 'clusters=[]']],
  ])('access mode with %s renders the ServiceAccount netatlas, its token Secret netatlas-token and the role netatlas-reader, and nothing else', (_name, args) => {
    const docs = render(args);
    const role = docs.find((d) => d.kind === 'ClusterRole' && d.metadata.name === 'netatlas-reader');

    expect([ids(docs), grants(role?.rules ?? [])]).toStrictEqual([
      ['ClusterRole netatlas-reader', 'ClusterRoleBinding netatlas-reader', 'Secret netatlas-token', 'ServiceAccount netatlas'],
      READ_ONLY,
    ]);
  });

  // A cluster read through IAM on EKS never uses the token, which does not expire, so token.create=false leaves it out.
  // The default keeps it: the row "access mode's token Secret is a token of netatlas" reads that Secret.
  it('access mode with token.create=false renders no token Secret', () => {
    expect(ids(render([...ACCESS_MODE, '--set', 'token.create=false']))).toStrictEqual(['ClusterRole netatlas-reader', 'ClusterRoleBinding netatlas-reader', 'ServiceAccount netatlas']);
  });

  // Literals, not read from a chart file, so an edit there cannot move a subject unseen. writer mode binds netatlas's own
  // ServiceAccount, in the release's namespace, and no group, to each of its three roles.
  it.each<[string, string[], string, string, string, unknown]>([
    ['access mode, ClusterRoleBinding netatlas-reader', ACCESS_MODE, 'ClusterRoleBinding', 'netatlas-reader', 'ClusterRole', [SA, GROUP]],
    ['writer mode, ClusterRoleBinding t-reader', CI_VALUES, 'ClusterRoleBinding', 't-reader', 'ClusterRole', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
    ['writer mode, ClusterRoleBinding t-writer', CI_VALUES, 'ClusterRoleBinding', 't-writer', 'ClusterRole', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
    ['writer mode, RoleBinding t', CI_VALUES, 'RoleBinding', 't', 'Role', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
  ])('%s binds its role to exactly these subjects, named and namespaced', (_name, args, kind, name, roleKind, subjects) => {
    const binding = render(args).find((d) => d.kind === kind && d.metadata.name === name);

    expect([binding?.roleRef, binding?.subjects]).toStrictEqual([{ apiGroup: 'rbac.authorization.k8s.io', kind: roleKind, name }, subjects]);
  });

  // Kubernetes fills in a token of the ServiceAccount the annotation names, for a Secret of this type. Helm keeps each
  // revision's manifest in a Secret of the release's namespace, and helm get manifest prints it back, so a token written
  // in the template would be copied into every revision.
  it("access mode's token Secret is a token of netatlas, and carries no token", () => {
    const secret = find(render(ACCESS_MODE), 'Secret');

    expect([Object.keys(secret ?? {}).sort(), secret?.type, secret?.metadata.annotations]).toStrictEqual([
      ['apiVersion', 'kind', 'metadata', 'type'],
      'kubernetes.io/service-account-token',
      { 'kubernetes.io/service-account.name': 'netatlas' },
    ]);
  });

  // A later release binds these names, so no value may change them. The namespace is written in the objects: helm
  // template prints none the template leaves out, and an apply into another namespace would leave the binding naming a
  // ServiceAccount in netatlas-access that whoever may create one there could make. No value changes the binding's
  // subjects either: the group is always bound in access mode, under the same name.
  it("values cannot rename or move access mode's objects", () => {
    const docs = render([...ACCESS_MODE, '--set', 'fullnameOverride=x', '--set', 'nameOverride=x', '--set', 'serviceAccount.name=x', '--set', 'serviceAccount.namespace=x', '--set', 'serviceAccount.annotations.a=b']);

    expect([
      docs.map((d) => `${d.kind} ${d.metadata.namespace ?? '-'} ${d.metadata.name}`).sort(),
      find(docs, 'ServiceAccount')?.metadata.annotations,
      find(docs, 'ClusterRoleBinding')?.subjects,
    ]).toStrictEqual([
      ['ClusterRole - netatlas-reader', 'ClusterRoleBinding - netatlas-reader', 'Secret netatlas-access netatlas-token', 'ServiceAccount netatlas-access netatlas'],
      undefined,
      [SA, GROUP],
    ]);
  });

  // grants() reads only these keys, so a nonResourceURLs added to a rule would pass the READ_ONLY rows. The t-reader row
  // guards today's role.
  it.each<[string, string[]]>([
    ['t-reader', CI_VALUES],
    ['netatlas-reader', ACCESS_MODE],
  ])("the reader role %s's rules hold only the four rule keys", (name, args) => {
    const role = render(args).find((d) => d.kind === 'ClusterRole' && d.metadata.name === name);

    expect([...new Set((role?.rules ?? []).flatMap((r) => Object.keys(r)))].sort()).toStrictEqual(['apiGroups', 'resourceNames', 'resources', 'verbs']);
  });

  // The writer role's rules are written out whole: grants() reads only four keys, so a nonResourceURLs or a resourceNames
  // added to the rule would pass a grants() row.
  it("ClusterRole t-writer's rules are exactly create and update on NetworkPolicies", () => {
    expect(render().find((d) => d.kind === 'ClusterRole' && d.metadata.name === 't-writer')?.rules).toStrictEqual([
      { apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['create', 'update'] },
    ]);
  });

  // An aggregationRule on the role would let any ClusterRole that carries its label add rules to it, and so to every
  // subject bound to it, the group among them; grants() and the rows above look at the rules alone. The reader rows
  // guard today's objects.
  it.each<[string, string[]]>([
    ['netatlas-reader', ACCESS_MODE],
    ['t-reader', CI_VALUES],
    ['t-writer', CI_VALUES],
  ])('the role %s and its binding hold only these top-level keys', (name, args) => {
    const docs = render(args);
    const named = (kind: string) => docs.find((d) => d.kind === kind && d.metadata.name === name) ?? {};

    expect([Object.keys(named('ClusterRole')).sort(), Object.keys(named('ClusterRoleBinding')).sort()]).toStrictEqual([
      ['apiVersion', 'kind', 'metadata', 'rules'],
      ['apiVersion', 'kind', 'metadata', 'roleRef', 'subjects'],
    ]);
  });

  // Every role a binding gives one of netatlas's subjects, the group among them, matched by name only so that more roles
  // are checked, not fewer, grants exactly what its row lists: READ_ONLY, in writer also create and update on
  // NetworkPolicies (WRITES), and Role t's patch of netatlas's two Secrets, the one rule on Secrets. Kubescape is off in
  // every mode.
  it("no role bound to netatlas's subjects grants more than the read rules, writer's NetworkPolicy writes and Role t's patch", () => {
    const bound = (docs: Manifest[]) =>
      docs
        .filter(
          (d) =>
            (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') &&
            (d.subjects ?? []).some((s) => s.name === 'netatlas' || s.name === 't' || s.name === 'netatlas.dev:netatlas'),
        )
        .map((binding): [string, unknown, string[]] => {
          const rules = docs.find((d) => d.kind === binding.roleRef?.kind && d.metadata.name === binding.roleRef?.name)?.rules ?? [];
          return [`${binding.kind} ${binding.metadata.name}`, grants(rules), [...new Set(rules.flatMap((r) => r.verbs))].sort()];
        })
        .sort(([a], [b]) => a.localeCompare(b));
    const PATCH_SECRETS = [['/secrets', ['patch'], ['t-clusters', 't-login']]];

    expect([bound(render()), bound(render(withMode('viewer'))), bound(render(ACCESS_MODE))]).toStrictEqual([
      [
        ['ClusterRoleBinding t-reader', READ_ONLY, ['get', 'list', 'watch']],
        ['ClusterRoleBinding t-writer', WRITES, ['create', 'update']],
        ['RoleBinding t', PATCH_SECRETS, ['patch']],
      ],
      [
        ['ClusterRoleBinding t-reader', READ_ONLY, ['get', 'list', 'watch']],
        ['RoleBinding t', PATCH_SECRETS, ['patch']],
      ],
      [['ClusterRoleBinding netatlas-reader', READ_ONLY, ['get', 'list', 'watch']]],
    ]);
  });

  // Whoever a cluster's authenticator puts in the group netatlas.dev:netatlas, through an EKS access entry or otherwise,
  // reads what every role bound to it grants, so the group sits only in access mode's binding, with Kubescape's own
  // bindings rendered too: the battery's access mode values in atlas-b, and writer mode's.
  it('only access mode binds the group netatlas.dev:netatlas, with Kubescape on too', () => {
    const boundTo = (docs: Manifest[]) =>
      docs
        .filter((d) => (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') && (d.subjects ?? []).some((s) => s.kind === 'Group' && s.name === 'netatlas.dev:netatlas'))
        .map((d) => `${d.kind} ${d.metadata.name}`)
        .sort();

    expect([boundTo(render([...ACCESS_MODE, '-f', 'e2e/kubescape-values.yaml'])), boundTo(render(KUBESCAPE_ON))]).toStrictEqual([['ClusterRoleBinding netatlas-reader'], []]);
  });

  // The example only maps the role to a group; access mode's binding gives the group its read. A group name other than
  // the chart's would leave the role mapped to a group nothing is bound to, which reads nothing. The block list shows no
  // kubernetes provider, no access policy association and no data source: the example makes nothing in the cluster.
  it("the Terraform example maps netatlas's IAM role to the group access mode binds, and makes nothing else", () => {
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

  // The lines every writer and viewer install prints first: how to open the page.
  const PORT_FORWARD = ['Open netatlas on http://localhost:3000 after:', '  kubectl port-forward --namespace default service/t 3000:80'];
  // The lines every writer and viewer install prints last: helm uninstall leaves what netatlas made in each cluster added
  // on the page, whose tokens stay valid, so the notes list those clusters and give the commands that remove it there.
  const UNINSTALL = [
    "Before helm uninstall, list the clusters added on the page: kubectl -n default get secret t-clusters -o go-template='{{range $k, $v := .data}}{{$k}}{{\"\\n\"}}{{end}}'",
    'helm uninstall removes nothing in the other clusters. Per cluster added on the page, someone with admin there runs:',
    'kubectl --context <cluster> -n netatlas-access delete serviceaccount,secret -l app.kubernetes.io/managed-by=netatlas-setup',
    'kubectl --context <cluster> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup',
    '# Last, and only when no Helm release is left there (helm --kube-context <cluster> -n netatlas-access list prints none):',
    'kubectl --context <cluster> delete namespace -l app.kubernetes.io/managed-by=netatlas-setup',
  ];
  const READ_PASSWORD = "Sign in as admin. The password: kubectl -n default get secret t-login -o jsonpath='{.data.password}' | base64 -d";
  const ADD_CLUSTERS = 'Add other clusters on the page: paste a kubeconfig for each once.';
  const MAY_APPLY = "Whoever is signed in may apply NetworkPolicies with netatlas's account.";
  // A NetworkPolicy admits traffic from the pod's own node whatever its rules say, so a pod that runs in the node's own
  // network reaches netatlas too.
  const ONLY_PORT_FORWARD = "A NetworkPolicy keeps other pods off netatlas, except a pod that runs in its node's own network (a cluster with no NetworkPolicy enforcer ignores it).";

  // No line but these, so the notes print no password: Helm stores them with the release and prints them again with helm
  // get notes. A made password is read with the command they give; a password set in values is never repeated. Only
  // writer says that whoever is signed in may apply with netatlas's account, and with the ingress on, which makes no
  // NetworkPolicy, the notes say that signing in needs https instead.
  it.each<[string, string[], string[]]>([
    ['writer, the default, with the password netatlas makes', [], [...PORT_FORWARD, READ_PASSWORD, ADD_CLUSTERS, MAY_APPLY, ONLY_PORT_FORWARD, ...UNINSTALL]],
    ['viewer', withMode('viewer'), [...PORT_FORWARD, READ_PASSWORD, ADD_CLUSTERS, ONLY_PORT_FORWARD, ...UNINSTALL]],
    [
      'writer with login.password',
      ['--set', 'login.password=secret-under-test'],
      [...PORT_FORWARD, "Sign in as admin with the password you set (login.password is kept in Helm's release record).", ADD_CLUSTERS, MAY_APPLY, ONLY_PORT_FORWARD, ...UNINSTALL],
    ],
    [
      'writer with login.username=ops and login.existingSecret=mine',
      ['--set', 'login.username=ops', '--set', 'login.existingSecret=mine'],
      [...PORT_FORWARD, 'Sign in as ops with the password in the Secret mine.', ADD_CLUSTERS, MAY_APPLY, ONLY_PORT_FORWARD, ...UNINSTALL],
    ],
    ['writer with the ingress on', INGRESS_ON, [...PORT_FORWARD, READ_PASSWORD, ADD_CLUSTERS, MAY_APPLY, 'Serve it over TLS: signing in needs https.', ...UNINSTALL]],
  ])('the notes for %s are exactly these lines', (_name, args, lines) => {
    expect(notes(args)).toStrictEqual([0, lines]);
  });

  // The command that copies the reader token beside netatlas, which access mode's notes and docs/clusters.md both give.
  const COPY_TOKEN = [
    'kubectl --context <netatlas-cluster> create namespace netatlas --dry-run=client -o yaml | kubectl --context <netatlas-cluster> apply -f -',
    "kubectl --context <cluster-to-read> -n netatlas-access get secret netatlas-token -o go-template='apiVersion: v1",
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

  // No line but these, so the notes print no value, no looked-up field and none of writer mode's lines. Without the token
  // there is nothing to copy: such a cluster is read through IAM on EKS.
  it.each<[string, string[], string[]]>([
    [
      'the default',
      ACCESS_MODE,
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas, its token Secret netatlas-token, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. This release runs no netatlas.",
        'A cluster netatlas reads through IAM on EKS is installed with --set token.create=false and copies nothing. Any other cluster copies the token beside netatlas:',
        ...COPY_TOKEN,
      ],
    ],
    [
      'token.create=false',
      [...ACCESS_MODE, '--set', 'token.create=false'],
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. This release runs no netatlas.",
        'It holds no token: netatlas reads this cluster as its IAM role, which an EKS access entry maps to the group netatlas.dev:netatlas.',
      ],
    ],
  ])("access mode's notes with %s are exactly these lines", (_name, args, lines) => {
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

  // Artifact Hub scans every image the annotation lists and counts what it finds in the chart's security report, unless
  // the entry carries whitelisted: true. A default install runs netatlas's image alone, and Kubescape's only with
  // kubescape-operator.enabled=true, so each Kubescape entry is whitelisted, and netatlas's own entry, listed once, has no
  // whitelisted key, so its image is still scanned.
  it("Artifact Hub's security report scans netatlas's image only: each Kubescape entry is whitelisted, netatlas's is not", () => {
    const entries = annotation('artifacthub.io/images') as Record<string, unknown>[];

    expect([
      entries
        .filter((entry) => entry.name !== 'netatlas')
        .map((entry) => [entry.name, entry.whitelisted])
        .sort(([a = ''], [b = '']) => String(a).localeCompare(String(b))),
      entries.filter((entry) => entry.name === 'netatlas').map((entry) => Object.hasOwn(entry, 'whitelisted')),
    ]).toStrictEqual([
      [
        ['kubescape', true],
        ['kubescape-ops-tool', true],
        ['kubevuln', true],
        ['node-agent', true],
        ['operator', true],
        ['storage', true],
      ],
      [false],
    ]);
  });
});
