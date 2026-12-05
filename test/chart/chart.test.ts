import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseRegistry } from '@/server/registry';
import { grants, READER_GRANTS, type Rule, WRITES } from '@/server/sources/reader-kinds.fixture';
import { fetchKubescapeChartFirst } from '../kubescape-chart';
import { CHANGES } from '../release/release-changes';
import { helm, type Manifest, notes, objects, root } from './helm';

const CI_VALUES = ['-f', 'charts/netatlas/ci/two-clusters-values.yaml'];
/** access mode, in the one namespace it installs in. */
const ACCESS_MODE = ['--set', 'mode=access', '--namespace', 'netatlas-access'];
/** access mode with its writer role, for a netatlas in mode writer that applies NetworkPolicies here with its own account. */
const ACCESS_WRITER = [...ACCESS_MODE, '--set', 'access.writer=true'];
const KUBESCAPE_ON = [...CI_VALUES, '--set', 'kubescape-operator.enabled=true'];
const INGRESS_ON = ['--set', 'ingress.enabled=true', '--set', 'ingress.host=netatlas.example.com'];
/**
 * Sign-in through oauth2-proxy with the two values it needs: the name of the Secret that holds the proxy's keys, which
 * the chart only names, and the address people open netatlas on.
 */
const PROXY = ['--set', 'login.type=proxy', '--set', 'login.proxy.existingSecret=np', '--set', 'login.proxy.address=https://netatlas.example'];
/** login.type proxy behind the chart's ingress, with no address of its own. */
const PROXY_BEHIND_INGRESS = ['--set', 'login.type=proxy', '--set', 'login.proxy.existingSecret=np', '--set', 'ingress.enabled=true', '--set', 'ingress.host=n.example'];
/** oauth2-proxy's image by tag and digest, the one form Dependabot's docker updater both reads and rewrites. */
const PROXY_IMAGE_FORM = /^quay\.io\/oauth2-proxy\/oauth2-proxy:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/;
/**
 * The two subjects access mode binds its role to: the ServiceAccount a token login reads with, and the group an EKS access
 * entry maps netatlas's IAM role to. Literals, not read from a chart file, so an edit there cannot move a subject unseen.
 */
const SA = { kind: 'ServiceAccount', name: 'netatlas', namespace: 'netatlas-access' };
const GROUP = { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'netatlas.dev:netatlas' };
/**
 * The one rule that lets netatlas's account make new tokens of itself, so the token netatlas keeps can expire: create on
 * serviceaccounts/token for the name netatlas only. A literal for the same reason as SA and GROUP.
 */
const RENEW_RULES = [{ apiGroups: [''], resources: ['serviceaccounts/token'], verbs: ['create'], resourceNames: ['netatlas'] }];
/**
 * The one rule of the Role in Kubescape's namespace: get on the pods' logs there, so netatlas reads what the node agent
 * wrote and no other namespace's log. A literal for the same reason as SA and GROUP.
 */
const LOG_RULES = [{ apiGroups: [''], resources: ['pods/log'], verbs: ['get'] }];

const manifests = (yaml: string) => objects(yaml).map(({ doc }) => doc);

/** What helm template prints for the release `release`, t unless named; a refusal throws with helm's message. */
function template(args: string[], release = 't') {
  const run = helm('template', args, release);
  if (run.status !== 0) throw new Error(`helm template failed: ${run.stderr}`);
  return run.stdout;
}

function render(args: string[] = CI_VALUES, release = 't'): Manifest[] {
  return manifests(template(args, release));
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

interface Container {
  name: string;
  image?: string;
  args?: string[];
  env?: { name: string; value?: string; valueFrom?: unknown }[];
  ports?: { name?: string; containerPort: number }[];
  securityContext?: unknown;
  resources?: unknown;
  readinessProbe?: { httpGet?: unknown };
  livenessProbe?: { httpGet?: unknown };
  volumeMounts?: { name: string; mountPath: string; subPath?: string; readOnly?: boolean }[];
}

/** The pod's volumes, as plain JSON. */
const podVolumes = (docs: Manifest[]) => pod(docs).spec.volumes as { name: string; secret?: { secretName?: string }; emptyDir?: object }[];

/** The Deployment's containers in order, as plain JSON; none in a render without a Deployment. */
function containers(docs: Manifest[]): Container[] {
  const spec = find(docs, 'Deployment')?.spec as unknown as { template: { spec: { containers: Container[] } } } | undefined;
  return spec?.template.spec.containers ?? [];
}

const container = (docs: Manifest[], name: string) => containers(docs).find((c) => c.name === name);

const istio = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

/** One of Chart.yaml's Artifact Hub annotations, parsed: Artifact Hub reads each as YAML written inside a string. */
const annotation = (name: string) => parse((parse(readFileSync(`${root}charts/netatlas/Chart.yaml`, 'utf8')) as { annotations: Record<string, string> }).annotations[name] ?? '') as unknown;

/** The version of Kubescape's chart that Chart.yaml's dependency names. */
const kubescapeDependency = () =>
  (parse(readFileSync(`${root}charts/netatlas/Chart.yaml`, 'utf8')) as { dependencies?: { name: string; version: string }[] }).dependencies?.find((d) => d.name === 'kubescape-operator')
    ?.version;

/** The result file the measurement of Kubescape's Secret access wrote, committed as the run wrote it. */
const measured = () => JSON.parse(readFileSync(`${root}e2e/kubescape-secrets/measured.json`, 'utf8')) as { kubescape: string; run: string; outcome: string };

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

/**
 * The answer every public page of netatlas gives on who may open it, the home page's too: the sign-in page, then the
 * sign-in through oauth2-proxy. Each README says it whole on one line, so a search for it finds every copy.
 */
const WHO_MAY_OPEN =
  'netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward. Or sign in with your identity provider through oauth2-proxy, which the chart runs beside netatlas.';

fetchKubescapeChartFirst();

describe('the netatlas chart', () => {
  // Artifact Hub reads this annotation as YAML inside a string and refuses an entry that parses as anything but a string,
  // for example one whose words hold ': ' unquoted. helm lint does not read it, so only this test and CI's ah lint see it.
  // The list is this release's alone: Artifact Hub shows it as what changed in this version.
  it('lists each change in the Artifact Hub annotation as a plain string', () => {
    expect(annotation('artifacthub.io/changes')).toStrictEqual(CHANGES);
  });

  // Artifact Hub shows these pictures on the chart's page, each fetched from the tag of the release, so a page's picture
  // that is missing from the list is a page the chart's page does not show. The names are the files under docs/screenshots/.
  it("lists a picture of every page the README shows, each at the release's tag, with the Workloads picture after Overview's, and Exposure's after Outbound's", () => {
    const shown = (annotation('artifacthub.io/screenshots') as { title: string; url: string }[]).map(({ url }) => url);

    expect(shown).toStrictEqual(
      ['traffic.png', 'overview.png', 'workloads.png', 'map.png', 'connections.png', 'suggestion.png', 'outbound.png', 'exposure.png', 'findings.png', 'alerts.png', 'access.png'].map(
        (file) => `https://raw.githubusercontent.com/kitecorp/netatlas/v0.14.0/docs/screenshots/${file}`,
      ),
    );
  });

  // The row above fixes the order; this one keeps the list whole when a page's picture is added to docs/screenshots/ and
  // the annotation is forgotten, because it reads the folder instead of a second copy of the names.
  it('names every picture file under docs/screenshots/ by exactly one address of the screenshots annotation', () => {
    const named = (annotation('artifacthub.io/screenshots') as { url: string }[]).map(({ url }) => url.split('/').pop());
    const files = readdirSync(`${root}docs/screenshots`).filter((file) => file.endsWith('.png'));

    expect(named.sort()).toStrictEqual(files.sort());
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
  // finds the pages that still say them and not this test. From 0.6.0 a person may sign in through oauth2-proxy instead,
  // so the answer on who may open it ends with that way in, as the home page's does.
  it("the chart's README says who may open netatlas and what it may change, in the words of every public page", () => {
    const lines = readFileSync(`${root}charts/netatlas/README.md`, 'utf8').split('\n');
    const saying = (sentence: string) => lines.filter((line) => line.includes(sentence)).length;

    expect({
      whoMayOpen: saying(WHO_MAY_OPEN),
      whatItMayChange: saying(
        'netatlas never reads the Secrets of the clusters it shows. The only objects of yours it changes are NetworkPolicies: by default it applies them with its own account for whoever is signed in, or you apply them with your own token. With mode viewer its account changes no NetworkPolicy.',
      ),
      wordsOf040: lines.filter((line) => /has no l[o]gin|anyone who (can )?r[e]ach/i.test(line)),
    }).toStrictEqual({ whoMayOpen: 1, whatItMayChange: 1, wordsOf040: [] });
  });

  // GitHub shows README.md as the repository's page, so it answers who may open netatlas as the chart's README and the
  // home page do, once.
  it('the README says who may open netatlas in the words of every public page', () => {
    const lines = readFileSync(`${root}README.md`, 'utf8').split('\n');

    expect(lines.filter((line) => line.includes(WHO_MAY_OPEN)).length).toBe(1);
  });

  // Artifact Hub keeps one security report per version of a package, at an address that names the version. The chart's
  // README links Kubescape's for the version of Kubescape's chart that this chart installs, so a new version of the
  // dependency fails this row until the link follows. Every link to Kubescape's package is read, so one written with no
  // version or with another shows here too.
  it("the chart's README links the security report of the Kubescape chart version the chart depends on", () => {
    const links = readFileSync(`${root}charts/netatlas/README.md`, 'utf8').match(/https:\/\/artifacthub\.io\/packages\/helm\/kubescape\/kubescape-operator[^)\s]*/g) ?? [];
    const linked = links.map((link) => /kubescape-operator\/([^/?#]+)/.exec(link)?.[1]);
    const dependency = kubescapeDependency();

    expect({ links, linked, dependency, agree: linked.length > 0 && linked.every((version) => version === dependency) }).toStrictEqual({
      links: ['https://artifacthub.io/packages/helm/kubescape/kubescape-operator/1.42.0?modal=security-report'],
      linked: ['1.42.0'],
      dependency: '1.42.0',
      agree: true,
    });
  });

  // The workflow kubescape-secrets.yml measured what Kubescape loses when its accounts may not read the cluster's
  // Secrets, on one version of Kubescape's chart, and its rule turned the four runs into an outcome: same makes the
  // default false, differs keeps it true. values.yaml writes the value out, so this row reads the chart's own default
  // and not Kubescape's. A new version of the dependency fails the row until the workflow runs on it and measured.json
  // and these literals follow; a default that does not follow the outcome fails agree.
  it("the measurement of Kubescape's Secret access is of the Kubescape version the chart depends on, and the default follows its outcome", () => {
    const result = measured();
    const secretAccess = (parse(readFileSync(`${root}charts/netatlas/values.yaml`, 'utf8')) as { 'kubescape-operator'?: { global?: { enableClusterWideSecretAccess?: unknown } } })[
      'kubescape-operator'
    ]?.global?.enableClusterWideSecretAccess;

    expect({
      measured: result.kubescape,
      dependency: kubescapeDependency(),
      outcome: result.outcome,
      secretAccess,
      agree: result.kubescape === kubescapeDependency() && (result.outcome === 'same') === (secretAccess === false),
    }).toStrictEqual({ measured: '1.42.0', dependency: '1.42.0', outcome: 'differs', secretAccess: true, agree: true });
  });

  // docs/kubescape.md is where a person reads what Kubescape's Secret access costs, so it links the run whose file the
  // row above reads, and gives the flag that turns the access off in the section that says what turning it off takes
  // away, once, so the flag is never read apart from its cost. Each list holds the section of every line that has it.
  it("docs/kubescape.md links the measurement's run and gives the flag that turns the Secret access off, each once, in Kubescape and Secrets", () => {
    const lines = readFileSync(`${root}docs/kubescape.md`, 'utf8').split('\n');
    const sectionOf = (index: number) => lines.slice(0, index).findLast((line) => line.startsWith('## '))?.slice(3);
    const sections = (text: string) => lines.flatMap((line, index) => (line.includes(text) ? [sectionOf(index)] : []));

    expect({
      run: sections(`](${measured().run})`),
      flag: sections('--set kubescape-operator.global.enableClusterWideSecretAccess=false'),
    }).toStrictEqual({ run: ['Kubescape and Secrets'], flag: ['Kubescape and Secrets'] });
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

    expect(grants(role?.rules ?? [])).toStrictEqual(READER_GRANTS);
  });

  it('runs one pod as a non-root user, with a root filesystem it cannot write to, no capabilities and the runtime default seccomp profile', () => {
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
      'ghcr.io/kitecorp/netatlas:0.14.0',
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

  // A clusters entry with login.type added names a cluster added on the page and gives it a Prometheus: its server, CA
  // and token come from the record adding it on the page wrote, so the registry entry holds none of them and the pod
  // mounts no Secret for it. The registry is read as the chart writes it, not through netatlas's parser.
  it('a clusters entry with login.type added renders its name, its login type and its Prometheus, and the pod mounts nothing for it', () => {
    const docs = render(['--set-json', 'clusters=[{"name":"local","login":{"type":"inCluster"}},{"name":"lab","login":{"type":"added"},"prometheus":{"url":"http://prometheus.lab.example.com:9090"}}]']);
    const registry = parse(find(docs, 'ConfigMap')?.data?.['clusters.yaml'] ?? '') as { clusters: { name: string }[] };

    expect([registry.clusters.find((c) => c.name === 'lab'), podVolumes(docs)]).toStrictEqual([
      { name: 'lab', login: { type: 'added' }, prometheus: { url: 'http://prometheus.lab.example.com:9090' } },
      [
        { name: 'clusters', configMap: { name: 't' } },
        { name: 'login', secret: { secretName: 't-login' } },
        { name: 'added', secret: { secretName: 't-clusters' } },
        { name: 'next-cache', emptyDir: {} },
        { name: 'tmp', emptyDir: {} },
      ],
    ]);
  });

  const ACCESS_NAMESPACE = 'access mode installs the ServiceAccount netatlas in the namespace netatlas-access: install it there';
  const ACCESS_ONLY = 'access mode installs no netatlas, so it takes no clusters, no ingress and no login: remove them, or set mode: writer';
  /** The test values with mode given to --set, which reads a number or a boolean as one, not as a string. */
  const withMode = (value: string) => [...CI_VALUES, '--set', `mode=${value}`];
  /** login.type proxy with its Secret and this address. */
  const withAddress = (address: string) => ['--set', 'login.type=proxy', '--set', 'login.proxy.existingSecret=np', '--set', `login.proxy.address=${address}`];
  /** PROXY with these entries in login.proxy.args. */
  const withProxyArgs = (...args: string[]) => [...PROXY, '--set-json', `login.proxy.args=${JSON.stringify(args)}`];
  /** PROXY with these entries in login.proxy.writers. */
  const withWriters = (...writers: string[]) => [...PROXY, '--set-json', `login.proxy.writers=${JSON.stringify(writers)}`];
  const ADDRESS = (address: string) => `login.proxy.address must be https://<host>, or http://localhost:<port> for kubectl port-forward, with no path: ${address}`;
  const WRITER_NAME = (name: string) => `login.proxy.writers must hold names as the proxy sends them, 1 to 256 visible ASCII characters with no space or comma: ${name}`;
  const PROXY_ONLY = 'login.proxy takes effect only with login.type: proxy: remove it, or set login.type: proxy';
  const PROXY_NO_PASSWORD = 'login.type proxy takes no password: remove login.password and login.existingSecret, or set login.type: password';
  const TOKEN_MINUTES = 'addedClusters.tokenMinutes must be a whole number from 10 to 1440';
  const ADDED_TAKES_NONE = 'cluster "lab" has clusters[].login.type added, so it takes no server, caData, secretName or token: adding it on the page gives netatlas those';
  /** netatlas's own cluster and lab, an entry with a Prometheus and these fields (JSON, without braces), its login among them. */
  const withAdded = (fields: string) => [
    '--set-json',
    `clusters=[{"name":"local","login":{"type":"inCluster"}},{"name":"lab",${fields},"prometheus":{"url":"http://prometheus.lab.example.com:9090"}}]`,
  ];
  /** Each flag the chart gives oauth2-proxy, with an entry of login.proxy.args that would set it again. */
  const CHART_SETS: [string, string][] = [
    ['--http-address', '--http-address=0.0.0.0:8080'],
    ['--https-address', '--https-address=0.0.0.0:8443'],
    ['--upstream', '--upstream=http://127.0.0.1:3000/'],
    ['--redirect-url', '--redirect-url=https://netatlas.example/oauth2/callback'],
    ['--pass-user-headers', '--pass-user-headers'],
    ['--pass-basic-auth', '--pass-basic-auth=true'],
    ['--basic-auth-password', '--basic-auth-password=secret-under-test'],
    ['--skip-auth-strip-headers', '--skip-auth-strip-headers=false'],
    ['--skip-auth-route', '--skip-auth-route=GET=^/'],
    ['--skip-auth-regex', '--skip-auth-regex=^/'],
    ['--api-route', '--api-route=^/nothing/'],
    ['--cookie-name', '--cookie-name=_oauth2_proxy'],
    ['--cookie-secure', '--cookie-secure=false'],
    ['--cookie-httponly', '--cookie-httponly=false'],
    ['--cookie-samesite', '--cookie-samesite=none'],
    ['--cookie-domain', '--cookie-domain=.example'],
    ['--cookie-path', '--cookie-path=/'],
    ['--exclude-logging-path', '--exclude-logging-path=/'],
    ['--silence-ping-logging', '--silence-ping-logging=false'],
    ['--config', '--config=/etc/oauth2-proxy/oauth2-proxy.cfg'],
    ['--alpha-config', '--alpha-config=/etc/oauth2-proxy/alpha.yaml'],
  ];
  /**
   * The flags that carry a secret, with an entry of login.proxy.args that sets each: the proxy's client and cookie
   * secrets, the two passwords of its session store, its signing key, its JWT key and its provider token.
   */
  const IN_THE_SECRET: [string, string][] = [
    ['--client-id', '--client-id=netatlas'],
    ['--client-secret', '--client-secret=secret-under-test'],
    ['--client-secret-file', '--client-secret-file=/etc/oauth2-proxy/client-secret'],
    ['--cookie-secret', '--cookie-secret=secret-under-test'],
    ['--cookie-secret-file', '--cookie-secret-file=/etc/oauth2-proxy/cookie-secret'],
    ['--redis-password', '--redis-password=secret-under-test'],
    ['--redis-sentinel-password', '--redis-sentinel-password=secret-under-test'],
    ['--signature-key', '--signature-key=sha256:secret-under-test'],
    ['--jwt-key', '--jwt-key=secret-under-test'],
    ['--github-token', '--github-token=secret-under-test'],
  ];
  /**
   * Entries of login.proxy.args with a URL that holds a user or a password, which oauth2-proxy's Redis client reads from
   * the URL: by name, the flag, and the entry. Each comma-separated item of a list is checked, so a list whose second
   * item alone has one is refused too.
   */
  const URLS_WITH_A_USER: [string, string, string][] = [
    ['a password in its URL', '--redis-connection-url', '--redis-connection-url=redis://:secret-under-test@redis:6379'],
    ['a user and a password in its URL', '--redis-connection-url', '--redis-connection-url=redis://netatlas:secret-under-test@redis:6379'],
    ['a user alone in its URL', '--redis-connection-url', '--redis-connection-url=redis://netatlas@redis:6379'],
    ['a password in the second of two Sentinel URLs', '--redis-sentinel-connection-urls', '--redis-sentinel-connection-urls=redis://s1:26379,redis://:secret-under-test@s2:26379'],
    ['a user and a password in the second of two cluster URLs', '--redis-cluster-connection-urls', '--redis-cluster-connection-urls=redis://c1:6379,redis://netatlas:secret-under-test@c2:6379'],
  ];
  /** The flags that would hand netatlas the person's token from the provider. */
  const TOKEN_FLAGS: [string, string][] = [
    ['--pass-access-token', '--pass-access-token=true'],
    ['--pass-authorization-header', '--pass-authorization-header=true'],
  ];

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
    // The string "false" is true to the writer role's if too, so it would render the role it means to leave out.
    ['access.writer as a string in access mode', [...ACCESS_MODE, '--set-string', 'access.writer=false'], 'access.writer must be true or false'],
    // A token lasts at least 10 minutes, the least Kubernetes makes, and at most a day. Helm hands the value over as an
    // integer from --set, but as a string when it has a fraction or comes from --set-string, so only a whole number of
    // either number kind passes.
    ['addedClusters.tokenMinutes under 10', ['--set', 'addedClusters.tokenMinutes=5'], TOKEN_MINUTES],
    ['addedClusters.tokenMinutes over 1440', ['--set', 'addedClusters.tokenMinutes=1441'], TOKEN_MINUTES],
    ['addedClusters.tokenMinutes with a fraction', ['--set', 'addedClusters.tokenMinutes=10.5'], TOKEN_MINUTES],
    ['addedClusters.tokenMinutes as a string', ['--set-string', 'addedClusters.tokenMinutes=60'], TOKEN_MINUTES],
    // The check holds in every mode, so a wrong value is refused where it is written, not only once the mode changes.
    ['addedClusters.tokenMinutes under 10 in access mode', [...ACCESS_MODE, '--set', 'addedClusters.tokenMinutes=5'], TOKEN_MINUTES],
    // Adding the cluster on the page gives netatlas its server, CA and token, so an entry that also gave one would leave
    // two answers, and a token in values would be kept in a ConfigMap and in Helm's release record.
    ['a cluster with login.type added and a server', withAdded('"server":"https://10.0.0.5:6443","login":{"type":"added"}'), ADDED_TAKES_NONE],
    ['a cluster with login.type added and caData', withAdded('"caData":"LS0t","login":{"type":"added"}'), ADDED_TAKES_NONE],
    ['a cluster with login.type added and login.secretName', withAdded('"login":{"type":"added","secretName":"netatlas-lab"}'), ADDED_TAKES_NONE],
    ['a cluster with login.type added and login.token', withAdded('"login":{"type":"added","token":"secret-under-test"}'), ADDED_TAKES_NONE],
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
    // The sign-in takes two forms; any other value would install a netatlas nobody signs in to.
    ['login.type oidc', ['--set', 'login.type=oidc'], 'login.type must be password or proxy, not "oidc"'],
    // access mode runs no netatlas, so it takes no sign-in of either form.
    ['access mode with login.type proxy', [...ACCESS_MODE, ...PROXY], ACCESS_ONLY],
    // The proxy names the person, so a password beside it would be a second way in that names nobody.
    ['login.type proxy with login.password', [...PROXY, '--set', 'login.password=secret-under-test'], PROXY_NO_PASSWORD],
    ['login.type proxy with login.existingSecret', [...PROXY, '--set', 'login.existingSecret=mine'], PROXY_NO_PASSWORD],
    // The 15-character rule reads login.password only with login.type password; with proxy, any password is refused as one.
    ['login.type proxy with a login.password of 14 characters', [...PROXY, '--set', 'login.password=fourteen-chars'], PROXY_NO_PASSWORD],
    [
      'login.type proxy without login.proxy.existingSecret',
      ['--set', 'login.type=proxy', '--set', 'login.proxy.address=https://netatlas.example'],
      'login.type proxy needs login.proxy.existingSecret: a Secret in this namespace with client-id, client-secret and cookie-secret',
    ],
    [
      'login.type proxy with no address and the ingress off',
      ['--set', 'login.type=proxy', '--set', 'login.proxy.existingSecret=np'],
      'login.type proxy needs login.proxy.address, the https address people open netatlas on, or ingress.enabled with ingress.host',
    ],
    // The proxy's cookie is Secure, which a browser keeps over https and on http://localhost only.
    ['a login.proxy.address over http to a host other than localhost', withAddress('http://netatlas.example'), ADDRESS('http://netatlas.example')],
    // An address copied from the browser's address bar ends in a slash, so the callback would hold //, which the identity
    // provider refuses after the person has typed their password, far from the cause.
    ['a login.proxy.address with a trailing slash', withAddress('https://netatlas.example.com/'), ADDRESS('https://netatlas.example.com/')],
    ['a localhost login.proxy.address with a trailing slash', withAddress('http://localhost:3001/'), ADDRESS('http://localhost:3001/')],
    ['a login.proxy.args entry that is no flag', withProxyArgs('provider=oidc'), 'login.proxy.args must be a list of oauth2-proxy flags, each one entry starting with --'],
    // oauth2-proxy names every person to netatlas, so its image is pinned by digest: a tag alone can be moved to another
    // image upstream or in a mirror, with no change to the chart and nothing in a diff of the release.
    [
      'a login.proxy.image named by its tag alone',
      [...PROXY, '--set', 'login.proxy.image=quay.io/oauth2-proxy/oauth2-proxy:v7.15.6'],
      'login.proxy.image must name the image by its digest, as the default does: quay.io/oauth2-proxy/oauth2-proxy:v7.15.6',
    ],
    // The chart's flags decide whom netatlas trusts, so login.proxy.args may not set one again. The flag is the entry's
    // text before its first =: --skip-auth-route's value holds a second one, and --pass-user-headers has none.
    ...CHART_SETS.map(([flag, entry]): [string, string[], string] => [`login.proxy.args setting ${flag}`, withProxyArgs(entry), `login.proxy.args may not set ${flag}: the chart sets it`]),
    // A secret in values is kept in Helm's release record. The message names the flag and never repeats its value.
    ...IN_THE_SECRET.map(([flag, entry]): [string, string[], string] => [
      `login.proxy.args setting ${flag}`,
      withProxyArgs(entry),
      `login.proxy.args may not set ${flag}: keep it in the Secret login.proxy.existingSecret`,
    ]),
    // A user or a password in a URL is kept in Helm's release record as surely as one set by its own flag.
    ...URLS_WITH_A_USER.map(([name, flag, entry]): [string, string[], string] => [
      `login.proxy.args setting ${flag} with ${name}`,
      withProxyArgs(entry),
      `login.proxy.args may not hold a URL with a user or a password (${flag}): keep the password in the Secret login.proxy.existingSecret`,
    ]),
    // The URL given as an entry of its own is no flag, so the first check refuses it, with a message that does not
    // repeat the URL.
    [
      'login.proxy.args setting --redis-connection-url with the URL as the next entry',
      withProxyArgs('--redis-connection-url', 'redis://:secret-under-test@redis:6379'),
      'login.proxy.args must be a list of oauth2-proxy flags, each one entry starting with --',
    ],
    // netatlas takes the person's name from the proxy and never a token.
    ...TOKEN_FLAGS.map(([flag, entry]): [string, string[], string] => [
      `login.proxy.args setting ${flag}`,
      withProxyArgs(entry),
      `login.proxy.args may not set ${flag}: netatlas takes no token from the proxy`,
    ]),
    // The chart reads login.proxy only with login.type proxy, so a value set beside the default password sign-in was
    // meant for a sign-in that would not happen.
    ['login.proxy.address with the default login.type password', ['--set', 'login.proxy.address=https://netatlas.example'], PROXY_ONLY],
    ['login.proxy.existingSecret with the default login.type password', ['--set', 'login.proxy.existingSecret=np'], PROXY_ONLY],
    ['login.proxy.args with the default login.type password', ['--set-json', 'login.proxy.args=["--provider=oidc"]'], PROXY_ONLY],
    ['login.proxy.writers with the default login.type password', ['--set-json', 'login.proxy.writers=["e2e-writer"]'], PROXY_ONLY],
    ['login.proxy.writers as a string', [...PROXY, '--set', 'login.proxy.writers=e2e-writer'], 'login.proxy.writers must be a list of user names'],
    // netatlas takes a name from the proxy's header only by this rule, so a name it refuses could never match anyone.
    ['a login.proxy.writers entry with a space', withWriters('e2e writer'), WRITER_NAME('e2e writer')],
    ['a login.proxy.writers entry with a comma', withWriters('a,b'), WRITER_NAME('a,b')],
    ['a login.proxy.writers entry of 257 characters', withWriters('a'.repeat(257)), WRITER_NAME('a'.repeat(257))],
    // alerts.logRole takes two words, and a word the chart does not know would leave whether the log Role is made unsaid.
    ['alerts.logRole set to another word', ['--set', 'alerts.logRole=sometimes'], 'alerts.logRole "sometimes" is not auto or always'],
    ['alerts.logRole set to another word in access mode', [...ACCESS_MODE, '--set', 'alerts.logRole=sometimes'], 'alerts.logRole "sometimes" is not auto or always'],
    // The log Role lives in Kubescape's namespace. A name that is no namespace (the empty one a GitOps value gives when its
    // variable is unset, among them) would make the grant a ClusterRole, which reads every pod's log in the cluster, so
    // every mode refuses it, with the log Role at its default and when it is always made.
    ...(
      [
        ['the default mode', []],
        ['viewer mode', withMode('viewer')],
        ['access mode', ACCESS_MODE],
      ] as [string, string[]][]
    ).flatMap(([mode, modeArgs]) =>
      (
        [
          ['by default', []],
          ['with alerts.logRole=always', ['--set', 'alerts.logRole=always']],
        ] as [string, string[]][]
      ).map(([role, roleArgs]): [string, string[], string] => [
        `an empty kubescape-operator.ksNamespace in ${mode} ${role}`,
        [...modeArgs, ...roleArgs, '--set', 'kubescape-operator.ksNamespace='],
        'kubescape-operator.ksNamespace "" is not a namespace name',
      ]),
    ),
    ['a kubescape-operator.ksNamespace that is no namespace name', ['--set', 'kubescape-operator.ksNamespace=Bad_Name'], 'kubescape-operator.ksNamespace "Bad_Name" is not a namespace name'],
    ['a kubescape-operator.ksNamespace that is no namespace name in viewer mode', [...withMode('viewer'), '--set', 'kubescape-operator.ksNamespace=Bad_Name'], 'kubescape-operator.ksNamespace "Bad_Name" is not a namespace name'],
    ['a kubescape-operator.ksNamespace that is no namespace name in access mode', [...ACCESS_MODE, '--set', 'kubescape-operator.ksNamespace=Bad_Name'], 'kubescape-operator.ksNamespace "Bad_Name" is not a namespace name'],
    ['a kubescape-operator.ksNamespace that is no namespace name with alerts.logRole=always', ['--set', 'alerts.logRole=always', '--set', 'kubescape-operator.ksNamespace=Bad_Name'], 'kubescape-operator.ksNamespace "Bad_Name" is not a namespace name'],
  ])('refuses %s', (_name, args, message) => {
    const run = helm('template', args);

    expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1], run.stdout, run.stderr.split('secret-under-test').length - 1]).toStrictEqual([1, message, '', 0]);
  });

  // 256 characters is the longest name the header's rule takes, so it renders, and netatlas reads it as written.
  it('a login.proxy.writers entry of 256 characters renders into settings.json as written', () => {
    const run = helm('template', [...PROXY, '--set-json', `login.proxy.writers=["${'a'.repeat(256)}"]`]);

    expect([run.status, configJson(manifests(run.stdout), 't', 'settings.json').login]).toStrictEqual([
      0,
      { type: 'proxy', address: 'https://netatlas.example', writers: ['a'.repeat(256)] },
    ]);
  });

  // Custom rules and the allow list come in Krane's own formats, its custom-rules.yaml and whitelist.yaml, as text, most
  // often with --set-file. The chart checks only their form, a text of at most 65536 bytes that is YAML, and passes them
  // to netatlas, whose start reads the rules in them and says what it cannot read.
  describe('krane.customRules and krane.allowList', () => {
    const folder = mkdtempSync(join(tmpdir(), 'netatlas-krane-'));
    afterAll(() => rmSync(folder, { recursive: true, force: true }));
    /** `text` in a file of the folder, for --set-file, which reads a comma as the start of another key=path pair: no name holds one. */
    const fileHolding = (name: string, text: string) => {
      const file = join(folder, name);
      writeFileSync(file, text);
      return file;
    };
    /** A rule written as a graph query, as a team adds one, in Krane's custom-rules.yaml. */
    const QUERY_RULE = [
      'rules:',
      '  - id: team-graph-check',
      "    group_title: Subjects a team's query names",
      "    severity: ':warning'",
      '    info: An example.',
      "    query: 'MATCH (s:Subject) RETURN s.name'",
      "    writer: 'result.name'",
      '',
    ].join('\n');
    /** An allow list in Krane's whitelist.yaml, hiding one role from one rule. */
    const ALLOW_LIST = ['rules:', '  common:', '    risky-get-secrets:', '      whitelist_role_names: [allowed-secret-reader]', ''].join('\n');
    /** YAML of exactly `bytes` bytes: an empty list of rules and a comment that fills the rest. */
    const yamlOf = (bytes: number) => `rules: []\n#${'a'.repeat(bytes - 'rules: []\n#'.length)}`;

    it.each<[string, string]>([
      ['krane.customRules', QUERY_RULE],
      ['krane.allowList', ALLOW_LIST],
    ])('%s from a file reaches settings.json byte for byte', (key, text) => {
      const file = fileHolding(`${key}.yaml`, text);

      expect(configJson(render(['--set-file', `${key}=${file}`]), 't', 'settings.json').krane).toStrictEqual({
        customRules: key === 'krane.customRules' ? text : '',
        allowList: key === 'krane.allowList' ? text : '',
      });
    });

    // 65536 bytes is the most either value may hold, so it renders, whole.
    it('krane.customRules of 65536 bytes renders into settings.json whole', () => {
      const run = helm('template', ['--set-file', `krane.customRules=${fileHolding('largest.yaml', yamlOf(65536))}`]);

      expect([run.status, run.status === 0 ? (configJson(manifests(run.stdout), 't', 'settings.json').krane as { customRules?: string } | undefined)?.customRules?.length : run.stderr]).toStrictEqual([0, 65536]);
    });

    // A refusal prints no object; each names the value and says what it must be.
    it.each<[string, () => string[], string]>([
      [
        'krane.customRules set to a map',
        () => ['--set-json', 'krane.customRules={"rules":[]}'],
        "krane.customRules must be text: Krane's custom-rules.yaml, for example with --set-file krane.customRules=custom-rules.yaml",
      ],
      [
        'krane.allowList set to a map',
        () => ['--set-json', 'krane.allowList={"rules":{}}'],
        "krane.allowList must be text: Krane's whitelist.yaml, for example with --set-file krane.allowList=allow-list.yaml",
      ],
      ['krane.customRules of 65537 bytes', () => ['--set-file', `krane.customRules=${fileHolding('too-long-rules.yaml', yamlOf(65537))}`], 'krane.customRules must be at most 65536 bytes'],
      ['krane.allowList of 65537 bytes', () => ['--set-file', `krane.allowList=${fileHolding('too-long-list.yaml', yamlOf(65537))}`], 'krane.allowList must be at most 65536 bytes'],
      // A text that does not parse, a YAML list and a single YAML value are each no map, which neither of Krane's files is.
      ['krane.customRules that does not parse as YAML', () => ['--set-file', `krane.customRules=${fileHolding('broken-rules.yaml', 'rules: [')}`], "krane.customRules must be a YAML map, as Krane's custom-rules.yaml is"],
      ['krane.allowList that does not parse as YAML', () => ['--set-file', `krane.allowList=${fileHolding('broken-list.yaml', 'rules: [')}`], "krane.allowList must be a YAML map, as Krane's whitelist.yaml is"],
      ['krane.customRules that is a YAML list', () => ['--set-file', `krane.customRules=${fileHolding('list-rules.yaml', '- id: team-graph-check\n- id: other\n')}`], "krane.customRules must be a YAML map, as Krane's custom-rules.yaml is"],
      ['krane.allowList that is a YAML list', () => ['--set-file', `krane.allowList=${fileHolding('list-list.yaml', '- alice\n- bob\n')}`], "krane.allowList must be a YAML map, as Krane's whitelist.yaml is"],
      ['krane.customRules that is a YAML scalar', () => ['--set-file', `krane.customRules=${fileHolding('scalar-rules.yaml', 'just-a-word\n')}`], "krane.customRules must be a YAML map, as Krane's custom-rules.yaml is"],
      ['krane.allowList that is a YAML scalar', () => ['--set-file', `krane.allowList=${fileHolding('scalar-list.yaml', 'just-a-word\n')}`], "krane.allowList must be a YAML map, as Krane's whitelist.yaml is"],
    ])('refuses %s', (_name, args, message) => {
      const run = helm('template', args());

      expect([run.status, run.stderr.match(/\): (.*)$/m)?.[1], run.stdout]).toStrictEqual([1, message, '']);
    });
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
  // login.existingSecret the password is the person's Secret, so the chart renders neither, and with login.type proxy
  // there is no password at all. The ingress controller must reach the pod, so with the ingress on there is no
  // NetworkPolicy, in viewer as in writer. Clusters are added on the page, so the chart does not refuse an install that
  // lists none, and with no inCluster login it renders no ClusterRole.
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
      'login.type proxy',
      PROXY,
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
  // password set in values (t-login-values) or in the person's Secret is never netatlas's to write, and login.type proxy
  // takes no password.
  it.each<[string, string[], Rule[]]>([
    ['the password netatlas makes', [], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters', 't-login'] }]],
    ['login.password', ['--set', 'login.password=secret-under-test'], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters'] }]],
    ['login.existingSecret', ['--set', 'login.existingSecret=mine'], [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters'] }]],
    ['login.type proxy', PROXY, [{ apiGroups: [''], resources: ['secrets'], verbs: ['patch'], resourceNames: ['t-clusters'] }]],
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
  // list. The password's fields sit in one login object, because the sign-in can take another form; tokenMinutes is
  // addedClusters.tokenMinutes, how long the token of each cluster added on the page lasts. With login.type proxy the
  // login object names the address and login.proxy.writers, and the address's host joins the names netatlas answers to.
  // kubescapeNamespace is kubescape-operator.ksNamespace, where netatlas reads the node agent's log. krane holds
  // krane.customRules and krane.allowList as the texts given, empty unless given: the server reads them.
  it.each<[string, string[], unknown]>([
    [
      'writer, the default, with the ingress on',
      INGRESS_ON,
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        login: { type: 'password', username: 'admin', makesPassword: true, passwordSecret: 't-login', passwordFile: '/var/run/netatlas/login/password' },
        tokenMinutes: 1440,
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example.com'],
        kubescapeNamespace: 'kubescape',
        krane: { allowList: '', customRules: '' },
      },
    ],
    [
      'writer, with login.password, the ingress off',
      ['--set', 'login.password=secret-under-test'],
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        login: { type: 'password', username: 'admin', makesPassword: false, passwordSecret: 't-login-values', passwordFile: '/var/run/netatlas/login/password' },
        tokenMinutes: 1440,
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local'],
        kubescapeNamespace: 'kubescape',
        krane: { allowList: '', customRules: '' },
      },
    ],
    [
      'viewer, with login.existingSecret and allowedHosts, the ingress off',
      [...withMode('viewer'), '--set', 'login.existingSecret=mine', '--set-json', 'allowedHosts=["proxy.example"]'],
      {
        mode: 'viewer',
        release: 't',
        namespace: 'default',
        login: { type: 'password', username: 'admin', makesPassword: false, passwordSecret: 'mine', passwordFile: '/var/run/netatlas/login/password' },
        tokenMinutes: 1440,
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'proxy.example'],
        kubescapeNamespace: 'kubescape',
        krane: { allowList: '', customRules: '' },
      },
    ],
    [
      'writer, with login.type proxy, the ingress off',
      PROXY,
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        login: { type: 'proxy', address: 'https://netatlas.example', writers: [] },
        tokenMinutes: 1440,
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example'],
        kubescapeNamespace: 'kubescape',
        krane: { allowList: '', customRules: '' },
      },
    ],
    [
      'writer, with login.type proxy and login.proxy.writers, the ingress off',
      [...PROXY, '--set', 'login.proxy.writers={e2e-ops,e2e-writer}'],
      {
        mode: 'writer',
        release: 't',
        namespace: 'default',
        login: { type: 'proxy', address: 'https://netatlas.example', writers: ['e2e-ops', 'e2e-writer'] },
        tokenMinutes: 1440,
        clustersSecret: 't-clusters',
        addedDir: '/var/run/netatlas/added',
        refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
        hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example'],
        kubescapeNamespace: 'kubescape',
        krane: { allowList: '', customRules: '' },
      },
    ],
  ])('settings.json for %s', (_name, args, settings) => {
    expect(configJson(render(args), 't', 'settings.json')).toStrictEqual(settings);
  });

  // A values file hands addedClusters.tokenMinutes to the templates as a floating-point number and --set as an integer,
  // so a check that took one number kind would refuse a whole number given the other way. The values that it refuses
  // are rows of "refuses %s".
  describe('addedClusters.tokenMinutes in each form Helm hands it over', () => {
    const folder = mkdtempSync(join(tmpdir(), 'netatlas-token-minutes-'));
    afterAll(() => rmSync(folder, { recursive: true, force: true }));

    it.each<[string, () => string[], number]>([
      [
        '60 from a values file',
        () => {
          const file = join(folder, 'token-minutes.yaml');
          writeFileSync(file, 'addedClusters:\n  tokenMinutes: 60\n');
          return ['-f', file];
        },
        60,
      ],
      ['60 from --set', () => ['--set', 'addedClusters.tokenMinutes=60'], 60],
      ['10, the least, from --set', () => ['--set', 'addedClusters.tokenMinutes=10'], 10],
    ])('%s renders into settings.json as that number', (_name, args, minutes) => {
      expect(configJson(render(args()), 't', 'settings.json').tokenMinutes).toBe(minutes);
    });
  });

  // netatlas reads settings.json once at start, so a change of it must roll the pod: the pod template carries a hash of
  // the ConfigMap, which changes with the settings and stays the same when the values do. The hash itself is not
  // written here: any change to the ConfigMap would move it.
  it.each<[string, (value: string) => string[]]>([
    ['allowedHosts', (value) => ['--set-json', `allowedHosts=["${value}.example"]`]],
    ['krane.allowList', (value) => ['--set-json', `krane.allowList=${JSON.stringify(`rules:\n  global:\n    whitelist_role_names: [${value}]\n`)}`]],
  ])('a change of %s changes the pod annotation checksum/config, and the same values keep it', (_name, set) => {
    const annotations = (value: string) => {
      const spec = find(render(set(value)), 'Deployment')?.spec as unknown as { template: { metadata: { annotations?: Record<string, string> } } };
      return spec.template.metadata.annotations ?? {};
    };
    const a = annotations('a');
    const again = annotations('a');
    const b = annotations('b');

    expect([Object.keys(a), a['checksum/config'] === b['checksum/config'], a['checksum/config'] === again['checksum/config']]).toStrictEqual([['checksum/config'], false, true]);
  });

  // A cluster added on the page is set up with the four rules files, and its record keeps their hash, so the ConfigMap
  // carries them as the chart grants them. The renew and log rules are written out whole: grants() reads only four keys.
  it('the ConfigMap carries the registry, the four rules files and settings.json', () => {
    const data = render([]).find((d) => d.kind === 'ConfigMap' && d.metadata.name === 't')?.data ?? {};

    expect([
      Object.keys(data).sort(),
      grants((parse(data['reader-rules.yaml'] ?? '[]') ?? []) as Rule[]),
      grants((parse(data['writer-rules.yaml'] ?? '[]') ?? []) as Rule[]),
      parse(data['renew-rules.yaml'] ?? '[]') as unknown,
      parse(data['log-rules.yaml'] ?? '[]') as unknown,
    ]).toStrictEqual([
      ['clusters.yaml', 'log-rules.yaml', 'reader-rules.yaml', 'renew-rules.yaml', 'settings.json', 'writer-rules.yaml'],
      READER_GRANTS,
      WRITES,
      RENEW_RULES,
      LOG_RULES,
    ]);
  });

  // access mode installs only the read access, under fixed names: the ServiceAccount a token login reads with, the role,
  // which grants exactly what netatlas reads, and the Role netatlas-renew, whose one rule lets that ServiceAccount make
  // new tokens of itself, so the token netatlas keeps can expire. It makes no token Secret: a person adds the cluster on
  // the page with a short token of the account, which netatlas replaces with its own. Without access.writer nothing here
  // writes NetworkPolicies. It takes the chart's default clusters list, and an empty one too: its refusal asks to remove
  // the clusters, and an empty list is no clusters.
  it.each<[string, string[]]>([
    ["the chart's default clusters list", ACCESS_MODE],
    ['an empty clusters list', [...ACCESS_MODE, '--set-json', 'clusters=[]']],
    ['access.writer=false', [...ACCESS_MODE, '--set', 'access.writer=false']],
  ])('access mode with %s renders the ServiceAccount netatlas, the role netatlas-reader and the Role netatlas-renew, and nothing else', (_name, args) => {
    const docs = render(args);
    const role = docs.find((d) => d.kind === 'ClusterRole' && d.metadata.name === 'netatlas-reader');
    const renew = docs.find((d) => d.kind === 'Role' && d.metadata.name === 'netatlas-renew');

    expect([ids(docs), grants(role?.rules ?? []), renew?.rules]).toStrictEqual([
      ['ClusterRole netatlas-reader', 'ClusterRoleBinding netatlas-reader', 'Role netatlas-renew', 'RoleBinding netatlas-renew', 'ServiceAccount netatlas'],
      READER_GRANTS,
      RENEW_RULES,
    ]);
  });

  // With access.writer, a netatlas in mode writer applies NetworkPolicies in this cluster with its own account, as it does
  // in a cluster it set up itself, so the writer role joins the others with the writer rules and nothing more.
  it('access mode with access.writer=true also renders the role netatlas-writer, whose rules are exactly create and update on NetworkPolicies', () => {
    const docs = render(ACCESS_WRITER);

    expect([ids(docs), docs.find((d) => d.kind === 'ClusterRole' && d.metadata.name === 'netatlas-writer')?.rules]).toStrictEqual([
      [
        'ClusterRole netatlas-reader',
        'ClusterRole netatlas-writer',
        'ClusterRoleBinding netatlas-reader',
        'ClusterRoleBinding netatlas-writer',
        'Role netatlas-renew',
        'RoleBinding netatlas-renew',
        'ServiceAccount netatlas',
      ],
      [{ apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'], verbs: ['create', 'update'] }],
    ]);
  });

  // netatlas reads the node agent's log with a Role in Kubescape's namespace, never a ClusterRole: the log of every other
  // application may hold anything. The chart makes it where that namespace will be there: when it installs Kubescape
  // itself, or with alerts.logRole=always, for a render that asks no cluster (helm template, a GitOps tool) while
  // Kubescape is installed apart. access mode binds it to the reader role's two subjects.
  it.each<[string, string[]]>([
    ['Kubescape on', [...ACCESS_MODE, '--set', 'kubescape-operator.enabled=true']],
    ['Kubescape off and alerts.logRole=always', [...ACCESS_MODE, '--set', 'alerts.logRole=always']],
  ])("access mode with %s renders the Role netatlas-logs in kubescape, whose one rule is get on pods/log, bound to the two subjects", (_name, args) => {
    const docs = render(args);
    const role = docs.find((d) => d.kind === 'Role' && d.metadata.name === 'netatlas-logs');
    const binding = docs.find((d) => d.kind === 'RoleBinding' && d.metadata.name === 'netatlas-logs');

    expect([role?.metadata.namespace, role?.rules, binding?.metadata.namespace, binding?.roleRef, binding?.subjects]).toStrictEqual([
      'kubescape',
      LOG_RULES,
      'kubescape',
      { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-logs' },
      [SA, GROUP],
    ]);
  });

  // Whatever the mode and the namespace, a log grant is a Role and RoleBinding in one namespace and no ClusterRole or
  // ClusterRoleBinding holds it: not by a rule on pods/log, and not by a binding to a role that does. The mode's own
  // cluster-wide roles stay, so the row looks for the grant, not for the absence of cluster-wide roles.
  describe.each<[string, string[]]>([
    ['the default mode', []],
    ['viewer mode', withMode('viewer')],
    ['writer mode', withMode('writer')],
    ['access mode', ACCESS_MODE],
    ['access mode with the writer role', ACCESS_WRITER],
  ])('with alerts.logRole=always in %s', (_mode, modeArgs) => {
    it.each<[string, string[], string]>([
      ['the default namespace', [], 'kubescape'],
      ['the namespace security', ['--set', 'kubescape-operator.ksNamespace=security'], 'security'],
    ])('the log grant is a Role and RoleBinding in %s and no cluster-wide role grants pods/log', (_name, namespaceArgs, namespace) => {
      const docs = render([...modeArgs, '--set', 'alerts.logRole=always', ...namespaceArgs]);
      const grantsLog = (d: Manifest) => (d.rules ?? []).some((rule) => rule.resources.includes('pods/log'));
      const logRoles = docs.filter((d) => d.kind === 'Role' && grantsLog(d));
      const clusterRoles = docs.filter((d) => d.kind === 'ClusterRole' && grantsLog(d)).map((d) => d.metadata.name);
      const clusterBindings = docs
        .filter((d) => d.kind === 'ClusterRoleBinding' && (clusterRoles.includes(d.roleRef?.name ?? '') || d.roleRef?.name === logRoles[0]?.metadata.name))
        .map((d) => d.metadata.name);
      const bindings = docs.filter((d) => d.kind === 'RoleBinding' && d.roleRef?.name === logRoles[0]?.metadata.name);

      expect([clusterRoles, clusterBindings, logRoles.map((d) => d.metadata.namespace), bindings.map((d) => d.metadata.namespace)]).toStrictEqual([
        [],
        [],
        [namespace],
        [namespace],
      ]);
    });
  });

  // In viewer and writer the log Role is <release>-logs beside <release>-reader, in the namespace
  // kubescape-operator.ksNamespace names, and settings.json names that namespace, where netatlas asks for the log. The
  // reader role lists Kubescape's runtime rules and their bindings, to say whether detection is set up and name each rule.
  it("viewer with Kubescape in the namespace security renders the Role netatlas-logs there, names it in settings.json, and lists Kubescape's rules", () => {
    const docs = render([...withMode('viewer'), '--set', 'kubescape-operator.enabled=true', '--set', 'kubescape-operator.ksNamespace=security'], 'netatlas');
    const role = docs.find((d) => d.kind === 'Role' && d.metadata.name === 'netatlas-logs');
    const binding = docs.find((d) => d.kind === 'RoleBinding' && d.metadata.name === 'netatlas-logs');
    const reader = docs.find((d) => d.kind === 'ClusterRole' && d.metadata.name === 'netatlas-reader');

    expect([
      role?.metadata.namespace,
      role?.rules,
      binding?.subjects,
      configJson(docs, 'netatlas', 'settings.json').kubescapeNamespace,
      grants(reader?.rules ?? []).filter(([kind]) => kind.startsWith('kubescape.io/')),
    ]).toStrictEqual([
      'security',
      LOG_RULES,
      [{ kind: 'ServiceAccount', name: 'netatlas', namespace: 'default' }],
      'security',
      [
        ['kubescape.io/rules', ['list'], []],
        ['kubescape.io/runtimerulealertbindings', ['list'], []],
      ],
    ]);
  });

  /** access mode with every value that would rename or move a writer or viewer object. */
  const ACCESS_RENAMED = [...ACCESS_MODE, '--set', 'fullnameOverride=x', '--set', 'nameOverride=x', '--set', 'serviceAccount.name=x', '--set', 'serviceAccount.namespace=x', '--set', 'serviceAccount.annotations.a=b'];

  // A token Secret in netatlas-access would hold a token of netatlas's account with no expiry, which anyone who reads
  // Secrets there could copy. Each set of values these tests install access mode with is listed, the battery's with
  // Kubescape among them; Kubescape's own Secrets come from its chart, not this one, so the row lists this chart's only.
  it.each<[string, string[]]>([
    ["the chart's default clusters list", ACCESS_MODE],
    ['an empty clusters list', [...ACCESS_MODE, '--set-json', 'clusters=[]']],
    ['access.writer=true', ACCESS_WRITER],
    ['values that try to rename its objects', ACCESS_RENAMED],
    ["the battery's Kubescape values", [...ACCESS_MODE, '-f', 'e2e/kubescape-values.yaml']],
  ])('access mode with %s renders no Secret of its own', (_name, args) => {
    expect(
      objects(template(args))
        .filter(({ source, doc }) => doc.kind === 'Secret' && source.startsWith('netatlas/templates/'))
        .map(({ source, doc }) => `${source} ${doc.metadata.name}`),
    ).toStrictEqual([]);
  });

  // Literals, not read from a chart file, so an edit there cannot move a subject unseen. writer mode binds netatlas's own
  // ServiceAccount, in the release's namespace, and no group, to each of its three roles. access mode binds the renew
  // Role to the ServiceAccount alone: a member of the group, which an authenticator of the cluster fills, could otherwise
  // make tokens that work outside IAM. Its writer role has the reader role's two subjects, so a netatlas that reads the
  // cluster through IAM on EKS applies with that identity too.
  it.each<[string, string[], string, string, string, unknown]>([
    ['access mode, ClusterRoleBinding netatlas-reader', ACCESS_MODE, 'ClusterRoleBinding', 'netatlas-reader', 'ClusterRole', [SA, GROUP]],
    ['access mode, RoleBinding netatlas-renew', ACCESS_MODE, 'RoleBinding', 'netatlas-renew', 'Role', [SA]],
    ['access mode with access.writer=true, ClusterRoleBinding netatlas-writer', ACCESS_WRITER, 'ClusterRoleBinding', 'netatlas-writer', 'ClusterRole', [SA, GROUP]],
    ['writer mode, ClusterRoleBinding t-reader', CI_VALUES, 'ClusterRoleBinding', 't-reader', 'ClusterRole', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
    ['writer mode, ClusterRoleBinding t-writer', CI_VALUES, 'ClusterRoleBinding', 't-writer', 'ClusterRole', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
    ['writer mode, RoleBinding t', CI_VALUES, 'RoleBinding', 't', 'Role', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
    ['writer mode with Kubescape on, RoleBinding t-logs', KUBESCAPE_ON, 'RoleBinding', 't-logs', 'Role', [{ kind: 'ServiceAccount', name: 't', namespace: 'default' }]],
  ])('%s binds its role to exactly these subjects, named and namespaced', (_name, args, kind, name, roleKind, subjects) => {
    const binding = render(args).find((d) => d.kind === kind && d.metadata.name === name);

    expect([binding?.roleRef, binding?.subjects]).toStrictEqual([{ apiGroup: 'rbac.authorization.k8s.io', kind: roleKind, name }, subjects]);
  });

  // A later release binds these names, so no value may change them. The namespace is written in the objects: helm
  // template prints none the template leaves out, and an apply into another namespace would leave the binding naming a
  // ServiceAccount in netatlas-access that whoever may create one there could make. No value changes the bindings'
  // subjects either: the group is always bound to the reader role in access mode, under the same name, and never to the
  // renew Role.
  it("values cannot rename or move access mode's objects", () => {
    const docs = render(ACCESS_RENAMED);

    expect([
      docs.map((d) => `${d.kind} ${d.metadata.namespace ?? '-'} ${d.metadata.name}`).sort(),
      find(docs, 'ServiceAccount')?.metadata.annotations,
      find(docs, 'ClusterRoleBinding')?.subjects,
      find(docs, 'RoleBinding')?.subjects,
    ]).toStrictEqual([
      [
        'ClusterRole - netatlas-reader',
        'ClusterRoleBinding - netatlas-reader',
        'Role netatlas-access netatlas-renew',
        'RoleBinding netatlas-access netatlas-renew',
        'ServiceAccount netatlas-access netatlas',
      ],
      undefined,
      [SA, GROUP],
      [SA],
    ]);
  });

  // grants() reads only these keys, so a nonResourceURLs added to a rule would pass the READER_GRANTS rows. The t-reader row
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
    ['netatlas-writer', ACCESS_WRITER],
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
  // are checked, not fewer, grants exactly what its row lists: READER_GRANTS, in writer also create and update on
  // NetworkPolicies (WRITES), and Role t's patch of netatlas's two Secrets, the one rule on Secrets. In access mode the
  // Role netatlas-renew adds create on serviceaccounts/token for netatlas alone, the one rule on ServiceAccounts, and only
  // access.writer adds the NetworkPolicy writes. Kubescape is off in every mode.
  it("no role bound to netatlas's subjects grants more than the read rules, the NetworkPolicy writes of the writer roles, Role t's patch and Role netatlas-renew's tokens of netatlas", () => {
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
    const RENEW = [['/serviceaccounts/token', ['create'], ['netatlas']]];

    expect([bound(render()), bound(render(withMode('viewer'))), bound(render(ACCESS_MODE)), bound(render(ACCESS_WRITER))]).toStrictEqual([
      [
        ['ClusterRoleBinding t-reader', READER_GRANTS, ['get', 'list', 'watch']],
        ['ClusterRoleBinding t-writer', WRITES, ['create', 'update']],
        ['RoleBinding t', PATCH_SECRETS, ['patch']],
      ],
      [
        ['ClusterRoleBinding t-reader', READER_GRANTS, ['get', 'list', 'watch']],
        ['RoleBinding t', PATCH_SECRETS, ['patch']],
      ],
      [
        ['ClusterRoleBinding netatlas-reader', READER_GRANTS, ['get', 'list', 'watch']],
        ['RoleBinding netatlas-renew', RENEW, ['create']],
      ],
      [
        ['ClusterRoleBinding netatlas-reader', READER_GRANTS, ['get', 'list', 'watch']],
        ['ClusterRoleBinding netatlas-writer', WRITES, ['create', 'update']],
        ['RoleBinding netatlas-renew', RENEW, ['create']],
      ],
    ]);
  });

  // Roles, ClusterRoles and their bindings hold no secret, and name users and groups, which the Access page shows and
  // netatlas never logs: every mode's reader role reads them with get, list and watch, in one rule and with no other verb.
  it.each<[string, string, string[]]>([
    ['t-reader', 'writer mode, with an in-cluster cluster', CI_VALUES],
    ['t-reader', 'viewer mode', withMode('viewer')],
    ['netatlas-reader', 'access mode', ACCESS_MODE],
  ])('the role %s in %s reads Roles, ClusterRoles and their bindings with get, list and watch alone', (name, _mode, args) => {
    const role = render(args).find((d) => d.kind === 'ClusterRole' && d.metadata.name === name);

    expect((role?.rules ?? []).filter((r) => r.apiGroups.includes('rbac.authorization.k8s.io'))).toStrictEqual([
      { apiGroups: ['rbac.authorization.k8s.io'], resources: ['clusterrolebindings', 'clusterroles', 'rolebindings', 'roles'], verbs: ['get', 'list', 'watch'] },
    ]);
  });

  // Whoever a cluster's authenticator puts in the group netatlas.dev:netatlas, through an EKS access entry or otherwise,
  // reads what every role bound to it grants, so the group sits only in access mode's bindings, with Kubescape's own
  // bindings rendered too: the battery's access mode values in atlas-b, and writer mode's. With Kubescape on, access mode
  // also binds the log Role to it, so netatlas read through IAM on EKS reads the node agent's log too.
  it('only access mode binds the group netatlas.dev:netatlas, with Kubescape on too', () => {
    const boundTo = (docs: Manifest[]) =>
      docs
        .filter((d) => (d.kind === 'ClusterRoleBinding' || d.kind === 'RoleBinding') && (d.subjects ?? []).some((s) => s.kind === 'Group' && s.name === 'netatlas.dev:netatlas'))
        .map((d) => `${d.kind} ${d.metadata.name}`)
        .sort();

    expect([boundTo(render([...ACCESS_MODE, '-f', 'e2e/kubescape-values.yaml'])), boundTo(render(KUBESCAPE_ON))]).toStrictEqual([['ClusterRoleBinding netatlas-reader', 'RoleBinding netatlas-logs'], []]);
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
  // Kubescape's CRDs, and it renders nothing. _helpers.tpl looks up Kubescape's namespace, to tell whether the log Role
  // can be made there, and keeps nothing of it.
  it('no template but validate.yaml and the helpers read from the cluster', () => {
    const lookups = (file: string) => readFileSync(`${root}charts/netatlas/templates/${file}`, 'utf8').split('lookup').length - 1;

    expect(readdirSync(`${root}charts/netatlas/templates`).filter((file) => lookups(file) > 0).sort()).toStrictEqual(['_helpers.tpl', 'validate.yaml']);
  });

  // The lines every writer and viewer install prints first: how to open the page.
  const PORT_FORWARD = ['Open netatlas on http://localhost:3000 after:', '  kubectl port-forward --namespace default service/t 3000:80'];
  // The lines every writer and viewer install prints last: helm uninstall leaves what netatlas made in each cluster added
  // on the page, whose tokens stay valid until they expire, so the notes list those clusters and give the commands that
  // remove it there. The first takes netatlas's account with its renew Role and binding, and the token Secret an earlier
  // release's setup made; the second the log Role and its binding in Kubescape's namespace (kubescape-operator.ksNamespace).
  const UNINSTALL = [
    "Before helm uninstall, list the clusters added on the page: kubectl -n default get secret t-clusters -o go-template='{{range $k, $v := .data}}{{$k}}{{\"\\n\"}}{{end}}'",
    'helm uninstall removes nothing in the other clusters. Per cluster added on the page, someone with admin there runs:',
    'kubectl --context <cluster> -n netatlas-access delete serviceaccount,role,rolebinding,secret -l app.kubernetes.io/managed-by=netatlas-setup',
    'kubectl --context <cluster> -n kubescape delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup',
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
  // With login.type proxy, the lines that open the notes in place of the port-forward and the password: where to open
  // netatlas, who signs people in, and what a port-forward to the pod still allows.
  const PROXY_OPEN = [
    'Open netatlas on https://netatlas.example.',
    'People sign in there through oauth2-proxy, which runs beside netatlas in its pod, with the flags in login.proxy.args.',
    "netatlas shows and logs the name oauth2-proxy sends. Whoever can run kubectl port-forward to netatlas's pod can act as anyone in it.",
  ];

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
    [
      'writer with login.type proxy and no login.proxy.writers',
      PROXY,
      [...PROXY_OPEN, ADD_CLUSTERS, "Whoever oauth2-proxy lets in may apply NetworkPolicies with netatlas's account.", ONLY_PORT_FORWARD, ...UNINSTALL],
    ],
    [
      'viewer with login.type proxy and login.proxy.writers',
      [...withMode('viewer'), ...PROXY, '--set', 'login.proxy.writers={e2e-ops,e2e-writer}'],
      [...PROXY_OPEN, ADD_CLUSTERS, 'Only the people in login.proxy.writers may add, set up again and remove clusters on the page.', ONLY_PORT_FORWARD, ...UNINSTALL],
    ],
    [
      'writer with login.type proxy and login.proxy.writers',
      [...PROXY, '--set', 'login.proxy.writers={e2e-ops,e2e-writer}'],
      [
        ...PROXY_OPEN,
        ADD_CLUSTERS,
        "Only the people in login.proxy.writers may apply NetworkPolicies with netatlas's account, or add, set up again and remove clusters on the page.",
        ONLY_PORT_FORWARD,
        ...UNINSTALL,
      ],
    ],
  ])('the notes for %s are exactly these lines', (_name, args, lines) => {
    expect(notes(args)).toStrictEqual([0, lines]);
  });

  describe('login.type proxy', () => {
    // With login.type proxy the pod runs oauth2-proxy beside netatlas, and netatlas listens on 127.0.0.1 only, so the
    // Service and an ingress reach it only through the proxy. The chart's own values run netatlas alone, on every address.
    it.each<[string, string[], [string[], string | undefined]]>([
      ["the chart's own values", [], [['netatlas'], '0.0.0.0']],
      ['login.type proxy', PROXY, [['netatlas', 'oauth2-proxy'], '127.0.0.1']],
    ])('with %s, the pod runs these containers, and netatlas listens on this address', (_name, args, expected) => {
      const docs = render(args);

      expect([containers(docs).map((c) => c.name), container(docs, 'netatlas')?.env?.find((e) => e.name === 'HOSTNAME')?.value]).toStrictEqual(expected);
    });

    // These flags decide whom netatlas trusts, so the chart owns them: the proxy forwards only to netatlas in the pod,
    // strips any X-Forwarded-User a person sends before it sets its own, sends no Authorization header, lets the
    // kubelet's probe reach /api/health with no sign-in, answers an API call without its cookie with 401, and keeps its
    // cookie to this host over https.
    it("the proxy runs with the chart's 14 flags, in order, its callback under login.proxy.address", () => {
      expect(container(render(PROXY), 'oauth2-proxy')?.args).toStrictEqual([
        '--http-address=0.0.0.0:4180',
        '--upstream=http://127.0.0.1:3000/',
        '--redirect-url=https://netatlas.example/oauth2/callback',
        '--pass-user-headers=true',
        '--pass-basic-auth=false',
        '--skip-auth-strip-headers=true',
        '--skip-auth-route=GET=^/api/health$',
        '--api-route=^/api/',
        '--cookie-name=__Host-netatlas-proxy',
        '--cookie-secure=true',
        '--cookie-httponly=true',
        '--cookie-samesite=lax',
        '--exclude-logging-path=/api/health',
        '--silence-ping-logging=true',
      ]);
    });

    // With no address the proxy's callback is under the ingress's host, over https.
    it('with the ingress on and no login.proxy.address, the callback is under https://<ingress.host>', () => {
      const docs = render(PROXY_BEHIND_INGRESS);

      expect((container(docs, 'oauth2-proxy')?.args ?? []).filter((arg) => arg.startsWith('--redirect-url='))).toStrictEqual(['--redirect-url=https://n.example/oauth2/callback']);
    });

    // An empty login.proxy.address means https://<ingress.host> while the ingress is on, and netatlas refuses
    // settings whose login.address is empty, so settings.json names that address too.
    it('with the ingress on and no login.proxy.address, settings.json names https://<ingress.host> as the address', () => {
      expect(configJson(render(PROXY_BEHIND_INGRESS), 't', 'settings.json').login).toStrictEqual({ type: 'proxy', address: 'https://n.example', writers: [] });
    });

    // The chart takes an https address with or without a port, and http only to localhost or 127.0.0.1 with a port,
    // for kubectl port-forward. Each renders, with the callback under the address as given and the address's host,
    // without its port, last among the names netatlas answers to.
    it.each<[string, [number | null, string | undefined, string | undefined]]>([
      ['http://localhost:3001', [0, '--redirect-url=http://localhost:3001/oauth2/callback', 'localhost']],
      ['http://127.0.0.1:3001', [0, '--redirect-url=http://127.0.0.1:3001/oauth2/callback', '127.0.0.1']],
      ['https://netatlas.example:8443', [0, '--redirect-url=https://netatlas.example:8443/oauth2/callback', 'netatlas.example']],
    ])('login.proxy.address %s renders', (address, expected) => {
      const run = helm('template', withAddress(address));
      const docs = run.status === 0 ? manifests(run.stdout) : [];

      expect([
        run.status,
        container(docs, 'oauth2-proxy')?.args?.find((arg) => arg.startsWith('--redirect-url=')),
        (configJson(docs, 't', 'settings.json').hosts as string[] | undefined)?.at(-1),
      ]).toStrictEqual(expected);
    });

    // login.username names the password sign-in's one user, so login.type proxy reads none, and an empty one renders.
    // With the default login.type password the row 'refuses login.username empty' holds that the check still fires.
    it('an empty login.username renders with login.type proxy', () => {
      const run = helm('template', [...PROXY, '--set', 'login.username=']);

      expect([run.status, run.status === 0 ? configJson(manifests(run.stdout), 't', 'settings.json').login : run.stderr.match(/\): (.*)$/m)?.[1]]).toStrictEqual([
        0,
        { type: 'proxy', address: 'https://netatlas.example', writers: [] },
      ]);
    });

    // The same restrictions as netatlas's container, written out whole, because they are the pod's limits and nothing in
    // them may go unseen; the pod's runAsUser 1000 applies, so the container names no user of its own. The resources
    // are the chart's starting values for the proxy.
    it("the proxy's container runs with netatlas's restrictions and the proxy's own resources", () => {
      const proxy = container(render(PROXY), 'oauth2-proxy');

      expect([proxy?.securityContext, proxy?.resources]).toStrictEqual([
        { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
        { requests: { cpu: '10m', memory: '32Mi' }, limits: { memory: '128Mi' } },
      ]);
    });

    // netatlas listens on 127.0.0.1 and names no port, so the kubelet reaches its health through the proxy's port, by
    // number, since a named port resolves only within its own container: a dead proxy fails netatlas's probes too, and
    // netatlas restarts after 6 x 20 s. Only the port moves; the timings stay. The proxy answers its own liveness on
    // /ping and its readiness on /ready.
    it('netatlas is probed through the proxy on 4180, and the proxy on /ping and /ready', () => {
      const docs = render(PROXY);
      const netatlas = container(docs, 'netatlas');
      const proxy = container(docs, 'oauth2-proxy');

      expect([netatlas?.readinessProbe, netatlas?.livenessProbe, proxy?.livenessProbe?.httpGet, proxy?.readinessProbe?.httpGet]).toStrictEqual([
        { httpGet: { path: '/api/health', port: 4180 }, periodSeconds: 10 },
        { httpGet: { path: '/api/health', port: 4180 }, periodSeconds: 20, failureThreshold: 6 },
        { path: '/ping', port: 4180 },
        { path: '/ready', port: 4180 },
      ]);
    });

    // The person's Secret is mounted whole, with no subPath and no keys picked, for a file a flag names, such as a
    // provider's CA or an htpasswd file. The proxy is the one container a person outside the pod reaches, so an empty
    // volume sits where Kubernetes mounts the ServiceAccount's token: Kubernetes mounts no token into a container that
    // mounts that path itself, so the proxy holds no token of netatlas's account. The pod leaves
    // automountServiceAccountToken unset, so netatlas's own container still gets its token. Each mount is given whole,
    // and then the volume it reads: the proxy has no other mount.
    it("the proxy mounts the Secret login.proxy.existingSecret names, whole, at /etc/oauth2-proxy, and an empty volume where the token would be, and nothing else", () => {
      const docs = render(PROXY);
      const mounts = container(docs, 'oauth2-proxy')?.volumeMounts ?? [];

      expect([(pod(docs).spec as { automountServiceAccountToken?: boolean }).automountServiceAccountToken, mounts, mounts.map((m) => podVolumes(docs).find((v) => v.name === m.name))]).toStrictEqual([
        undefined,
        [
          { name: 'oauth2-proxy', mountPath: '/etc/oauth2-proxy', readOnly: true },
          { name: 'no-token', mountPath: '/var/run/secrets/kubernetes.io/serviceaccount', readOnly: true },
        ],
        [
          { name: 'oauth2-proxy', secret: { secretName: 'np' } },
          { name: 'no-token', emptyDir: {} },
        ],
      ]);
    });

    // netatlas takes no password in proxy mode, and nothing outside the pod reaches it but through the proxy, so its
    // container names no port and mounts no login Secret, and the pod has no login volume. The proxy's two volumes, its
    // Secret and the empty one where the token would be, are the pod's other volumes, which the row above reads; neither
    // is mounted into netatlas's container, whose mounts are those of password mode but the login Secret. HOSTNAME is the
    // first row of this block.
    it("netatlas's container names no port and mounts no password, and the pod has no login volume", () => {
      const docs = render(PROXY);
      const netatlas = container(docs, 'netatlas');

      expect([netatlas?.ports, netatlas?.volumeMounts, podVolumes(docs).filter((v) => v.name !== 'oauth2-proxy' && v.name !== 'no-token')]).toStrictEqual([
        undefined,
        [
          { name: 'clusters', mountPath: '/etc/netatlas', readOnly: true },
          { name: 'added', mountPath: '/var/run/netatlas/added', readOnly: true },
          { name: 'next-cache', mountPath: '/app/.next/cache' },
          { name: 'tmp', mountPath: '/tmp' },
        ],
        [
          { name: 'clusters', configMap: { name: 't' } },
          { name: 'added', secret: { secretName: 't-clusters' } },
          { name: 'next-cache', emptyDir: {} },
          { name: 'tmp', emptyDir: {} },
        ],
      ]);
    });

    // login.proxy.args is the person's provider and who may sign in; it comes after the chart's own flags.
    it("login.proxy.args come after the chart's flags", () => {
      expect(container(render([...PROXY, '--set-json', 'login.proxy.args=["--provider=oidc"]']), 'oauth2-proxy')?.args?.slice(-2)).toStrictEqual([
        '--silence-ping-logging=true',
        '--provider=oidc',
      ]);
    });

    // A URL with no user part holds no secret, so it renders as written.
    it('a Redis connection URL with no user part renders in the proxy args', () => {
      expect(container(render([...PROXY, '--set-json', 'login.proxy.args=["--redis-connection-url=redis://redis:6379"]']), 'oauth2-proxy')?.args?.slice(-1)).toStrictEqual([
        '--redis-connection-url=redis://redis:6379',
      ]);
    });

    // The proxy reads its client and cookie secrets from the Secret the person makes, by key, so none of them is a value
    // that Helm keeps in its release record. The five other secrets login.proxy.args may not set are read the same way,
    // each from the key of its flag's name where the Secret has it: optional, so a Secret without them still starts.
    it('the proxy takes its three keys from the Secret login.proxy.existingSecret names, and five more where the Secret has them', () => {
      expect(container(render(PROXY), 'oauth2-proxy')?.env).toStrictEqual([
        { name: 'OAUTH2_PROXY_CLIENT_ID', valueFrom: { secretKeyRef: { name: 'np', key: 'client-id' } } },
        { name: 'OAUTH2_PROXY_CLIENT_SECRET', valueFrom: { secretKeyRef: { name: 'np', key: 'client-secret' } } },
        { name: 'OAUTH2_PROXY_COOKIE_SECRET', valueFrom: { secretKeyRef: { name: 'np', key: 'cookie-secret' } } },
        { name: 'OAUTH2_PROXY_REDIS_PASSWORD', valueFrom: { secretKeyRef: { name: 'np', key: 'redis-password', optional: true } } },
        { name: 'OAUTH2_PROXY_REDIS_SENTINEL_PASSWORD', valueFrom: { secretKeyRef: { name: 'np', key: 'redis-sentinel-password', optional: true } } },
        { name: 'OAUTH2_PROXY_SIGNATURE_KEY', valueFrom: { secretKeyRef: { name: 'np', key: 'signature-key', optional: true } } },
        { name: 'OAUTH2_PROXY_JWT_KEY', valueFrom: { secretKeyRef: { name: 'np', key: 'jwt-key', optional: true } } },
        { name: 'OAUTH2_PROXY_GITHUB_TOKEN', valueFrom: { secretKeyRef: { name: 'np', key: 'github-token', optional: true } } },
      ]);
    });

    // The Service targets the port named http, unchanged, and with login.type proxy only the proxy has a port of that name.
    it("the Service targets the port named http, which only the proxy's container has, on 4180", () => {
      const docs = render(PROXY);

      expect([find(docs, 'Service')?.spec, containers(docs).flatMap((c) => (c.ports ?? []).filter((p) => p.name === 'http').map((p) => [c.name, p.containerPort]))]).toStrictEqual([
        {
          type: 'ClusterIP',
          selector: { 'app.kubernetes.io/name': 'netatlas', 'app.kubernetes.io/instance': 't' },
          ports: [{ name: 'http', port: 80, targetPort: 'http', protocol: 'TCP' }],
        },
        [['oauth2-proxy', 4180]],
      ]);
    });

    // The proxy's keys stay in the person's Secret, which the chart only names, and the sign-in takes no password, so no
    // Secret the chart renders holds data for signing in: each is listed with the data fields Helm wrote into it.
    it('the chart renders no Secret for signing in, and writes no data into t-clusters', () => {
      expect(
        render(PROXY)
          .filter((d) => d.kind === 'Secret')
          .map((d) => [d.metadata.name, Object.keys(d).filter((key) => key === 'data' || key === 'stringData')]),
      ).toStrictEqual([['t-clusters', []]]);
    });
  });

  // The lines access mode's notes end with: how a person adds the cluster on netatlas's page with a short token of
  // netatlas's account, and how to list it in the values for its traffic or for IAM on EKS.
  const ACCESS_ADD = [
    "Add this cluster on netatlas's page: paste its kubeconfig, and in the token box a token of netatlas's account, which netatlas replaces with its own and renews at least every hour:",
    'kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration 10m',
    "To show its traffic, list it in netatlas's values with clusters[].login.type: added and its Prometheus. A cluster netatlas reads through IAM on EKS needs no token: list it with clusters[].login.type: eks.",
  ];

  // No line but these, so the notes print no value, no looked-up field and none of writer mode's lines. They name every
  // object the release made, and with access.writer the writer role too.
  it.each<[string, string[], string[]]>([
    [
      'the default',
      ACCESS_MODE,
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas, the Role and RoleBinding netatlas-renew, which let that ServiceAccount make new tokens of itself and nothing else, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. This release runs no netatlas.",
        // A setup from netatlas's page makes no writer role beside an access release, so the notes say how to add it.
        'A netatlas in mode writer may apply NetworkPolicies in this cluster with its own account once this release lets it create and update them: upgrade it with --set access.writer=true.',
        ...ACCESS_ADD,
      ],
    ],
    [
      'access.writer=true',
      ACCESS_WRITER,
      [
        "netatlas's read access is installed in netatlas-access: the ServiceAccount netatlas, the Role and RoleBinding netatlas-renew, which let that ServiceAccount make new tokens of itself and nothing else, and the ClusterRole and ClusterRoleBinding netatlas-reader, which binds the role to that ServiceAccount and to the group netatlas.dev:netatlas. The ClusterRole and ClusterRoleBinding netatlas-writer let them create and update NetworkPolicies too. This release runs no netatlas.",
        ...ACCESS_ADD,
      ],
    ],
  ])("access mode's notes with %s are exactly these lines", (_name, args, lines) => {
    expect(notes(args)).toStrictEqual([0, lines]);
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

  // Runtime detection is on wherever this chart installs Kubescape, and with it Kubescape's default Rules and the rule
  // binding that sends each rule to every pod: without a binding the node agent raises no alert. Each fact is read where
  // Kubescape's chart writes it: the capability in ks-capabilities and in the node agent's own config.json, the two
  // objects by kind and name, and the Role for the node agent's log in Kubescape's namespace. The binding has no
  // namespace: Kubescape's chart makes it cluster-scoped.
  const runtimeDetection = (docs: Manifest[]) => ({
    capability: (configJson(docs, 'ks-capabilities', 'capabilities').capabilities as Record<string, unknown> | undefined)?.runtimeDetection,
    nodeAgentEnabled: configJson(docs, 'node-agent', 'config.json').runtimeDetectionEnabled,
    rules: docs.filter((d) => d.kind === 'Rules').map((d) => `${d.metadata.namespace} ${d.metadata.name}`),
    bindings: docs.filter((d) => d.kind === 'RuntimeRuleAlertBinding').map((d) => `${d.metadata.namespace ?? '-'} ${d.metadata.name}`),
  });

  it('with Kubescape on and no other value, runtime detection is on with its default Rules and rule binding, and the node agent log has its Role', () => {
    const docs = render(['--set', 'kubescape-operator.enabled=true']);
    const logRoles = docs.filter((d) => d.kind === 'Role' && JSON.stringify(d.rules) === JSON.stringify(LOG_RULES)).map((d) => `${d.metadata.namespace} ${d.metadata.name}`);

    expect([runtimeDetection(docs), logRoles]).toStrictEqual([
      { capability: 'enable', nodeAgentEnabled: true, rules: ['kubescape default-rules'], bindings: ['- all-rules-all-pods'] },
      ['kubescape t-logs'],
    ]);
  });

  // The way out: the two values a person sets to have what Kubescape's own chart gives, runtime detection off and no
  // default Rules or binding.
  it('with kubescape-operator.capabilities.runtimeDetection=disable and kubescape-operator.alertCRD.installDefault=false, runtime detection is off and neither default object is rendered', () => {
    const docs = render(['--set', 'kubescape-operator.enabled=true', '--set', 'kubescape-operator.capabilities.runtimeDetection=disable', '--set', 'kubescape-operator.alertCRD.installDefault=false']);

    expect(runtimeDetection(docs)).toStrictEqual({ capability: 'disable', nodeAgentEnabled: false, rules: [], bindings: [] });
  });

  // Kubescape stays optional: a release that does not install it holds nothing of this.
  it('with Kubescape not enabled, no runtime detection setting, Rules or rule binding is rendered', () => {
    expect(runtimeDetection(render(CI_VALUES))).toStrictEqual({ capability: undefined, nodeAgentEnabled: undefined, rules: [], bindings: [] });
  });

  // HTTP detection runs on top of runtime detection and sends what it sees of each request to the alert, so turning
  // runtime detection on does not turn it on: the setting and the node agent's own flag both stay off, and Kubescape
  // warns of nothing.
  it('with Kubescape on and runtime detection on, HTTP detection stays off', () => {
    const docs = render(['--set', 'kubescape-operator.enabled=true']);
    const { capabilities, capabilityWarnings } = configJson(docs, 'ks-capabilities', 'capabilities') as { capabilities?: Record<string, unknown>; capabilityWarnings?: unknown };

    expect([capabilities?.httpDetection, configJson(docs, 'node-agent', 'config.json').httpDetectionEnabled, capabilityWarnings]).toStrictEqual(['disable', false, []]);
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

  // Every rule on Secrets that a release with Kubescape on renders, netatlas's own and Kubescape's, whatever binds it, so
  // a rule that is added, widened or taken away shows here. netatlas's Role may patch its own two Secrets, by name, and
  // Kubescape's Role operator reaches only the namespace kubescape. The chart keeps Kubescape's Secret access, as the
  // measurement found (the row on the measurement above), so Kubescape's ClusterRoles kubescape and operator may get,
  // watch and list every Secret of the cluster. Each rule is one line: kind, namespace or -, name, verbs, and the names
  // it is limited to.
  it('the rules on Secrets that the chart renders with Kubescape on and no other value', () => {
    const rules = render(['--set', 'kubescape-operator.enabled=true'])
      .filter((d) => d.kind === 'Role' || d.kind === 'ClusterRole')
      .flatMap((d) =>
        (d.rules ?? [])
          .filter((rule) => rule.resources?.includes('secrets'))
          .map((rule) => `${d.kind} ${d.metadata.namespace ?? '-'} ${d.metadata.name}: ${rule.verbs.join(',')}${rule.resourceNames ? ` on ${rule.resourceNames.join(',')}` : ''}`),
      )
      .sort();

    expect(rules).toStrictEqual([
      'ClusterRole - kubescape: get,watch,list',
      'ClusterRole - operator: get,watch,list',
      'Role - t: patch on t-clusters,t-login',
      'Role kubescape operator: create,get,update,watch,list,patch,delete',
    ]);
  });

  // Kubescape's own default lets its accounts get, list and watch every Secret of the cluster it runs in, netatlas's
  // password and the token it holds for each cluster it reads among them, for its scans of private images. netatlas's
  // chart writes that default out, as the measurement found, and kubescape-operator.global.enableClusterWideSecretAccess:
  // false takes every ClusterRole rule on Secrets from them. Each row lists the ClusterRoles bound to a ServiceAccount of
  // the namespace kubescape that hold a rule on secrets; the first shows what the second takes away. A Role in kubescape
  // itself reaches only that namespace, which holds no token of netatlas's, and is not listed.
  it.each<[string, string[], string[]]>([
    ["netatlas's default", KUBESCAPE_ON, ['kubescape', 'operator']],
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

  // The release check runs before Helm is set up, so it holds the annotation's Kubescape entries only to Kubescape's
  // registry. These rows hold the annotation and the render with Kubescape on to one list, so each fails for its own
  // reason: an entry missing or misnamed, or a Kubescape version that moves an image, until the list and the annotation
  // follow. The render's images include the scan jobs' templates that the operator keeps in ConfigMaps. The render row
  // guards today's render. oauth2-proxy's entry has a row of its own, below.
  it.each<[string, () => unknown, unknown]>([
    [
      "the annotation's Kubescape entries, as name and image",
      () =>
        (annotation('artifacthub.io/images') as { name: string; image: string }[])
          .filter((entry) => entry.name !== 'netatlas' && entry.name !== 'oauth2-proxy')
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

  // Dependabot moves oauth2-proxy's tag and digest in values.yaml only, and the annotation's copy follows by hand in the
  // same pull request, so this row fails until it does. The image is held to a tag and a digest too, so the row cannot
  // pass with no image on either side.
  it("the images annotation's oauth2-proxy entry names the image the proxy runs, by tag and digest", () => {
    const image = container(render(PROXY), 'oauth2-proxy')?.image;
    const entry = (annotation('artifacthub.io/images') as { name: string; image: string }[]).find((e) => e.name === 'oauth2-proxy');

    expect({ annotation: entry?.image, pinned: PROXY_IMAGE_FORM.test(image ?? '') }).toStrictEqual({
      annotation: image,
      pinned: true,
    });
  });

  // Dependabot's docker entry for /charts/netatlas finds each image: scalar in values.yaml and rewrites the whole line
  // with the new tag and digest, and its pattern matches an unquoted value on one line, so the pin keeps that form: a
  // quoted or folded value would leave the pin where it is, with no pull request. Read from the file's text, since
  // parsing would read a quoted value the same.
  it("values.yaml pins oauth2-proxy under login.proxy on one unquoted line, by tag and digest, the form Dependabot rewrites", () => {
    const text = readFileSync(`${root}charts/netatlas/values.yaml`, 'utf8');
    const image = String((parse(text) as { login?: { proxy?: { image?: unknown } } }).login?.proxy?.image);

    expect([PROXY_IMAGE_FORM.test(image), text.split('\n').filter((line) => line.trim() === `image: ${image}`).length]).toStrictEqual([true, 1]);
  });

  // Artifact Hub scans every image the annotation lists and counts what it finds in the chart's security report, unless
  // the entry carries whitelisted: true. A default install runs netatlas's image alone, Kubescape's only with
  // kubescape-operator.enabled=true and oauth2-proxy's only with login.type proxy, so each of those entries is
  // whitelisted, and netatlas's own entry, listed once, has no whitelisted key, so its image is still scanned.
  it("Artifact Hub's security report scans netatlas's image only: each Kubescape entry and oauth2-proxy's are whitelisted, netatlas's is not", () => {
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
        ['oauth2-proxy', true],
        ['operator', true],
        ['storage', true],
      ],
      [false],
    ]);
  });

  // Artifact Hub shows these charts beside netatlas's. Kubescape's is the one whose findings netatlas reads. oauth2-proxy's
  // own chart is none: the chart runs oauth2-proxy's image in netatlas's pod, and that chart's proxy in front of netatlas
  // would send no name netatlas reads.
  it("Chart.yaml recommends Kubescape's chart alone", () => {
    expect(annotation('artifacthub.io/recommendations')).toStrictEqual([{ url: 'https://artifacthub.io/packages/helm/kubescape/kubescape-operator' }]);
  });
});
