import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseRegistry } from '@/server/registry';
import { fetchKubescapeChartFirst } from '../kubescape-chart';
import { helm, notes, objects, root } from './helm';

/**
 * The kinds that tell the renders of the README's commands apart, counted once per object of the chart's own. A
 * Deployment: netatlas runs, which access mode does not. A second ClusterRole: writer, the default, binds netatlas-writer
 * beside the reader role, while viewer has the reader role alone, and so has access unless access.writer adds the writer
 * role; --set with a mistyped key renders writer with no error, so the count is what shows viewer, and in access mode
 * what shows that the chart read access.writer. A Namespace: the chart makes Kubescape's namespace when Kubescape is
 * on. An Ingress: ingress.enabled. Kubescape's own objects are left out, so a Kubescape version that changes them fails
 * only the chart test that holds them. The values files render as the default does; their rows tell them by what
 * netatlas reads.
 */
const KINDS = ['ClusterRole', 'Deployment', 'Ingress', 'Namespace'];

interface Command {
  name: string;
  command: string;
  kinds: string[];
}

/** The install commands both READMEs show, in their order: one per mode, then the common additions. */
const INSTALLS: Command[] = [
  {
    name: 'writer, the default',
    command: 'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --create-namespace',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment'],
  },
  {
    name: 'viewer',
    command: 'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --create-namespace --set mode=viewer',
    kinds: ['ClusterRole', 'Deployment'],
  },
  {
    name: 'access',
    command:
      'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true',
    kinds: ['ClusterRole', 'ClusterRole'],
  },
  {
    name: 'Kubescape on',
    command: 'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --create-namespace --set kubescape-operator.enabled=true',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment', 'Namespace'],
  },
  {
    name: 'a values file',
    command: 'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --create-namespace -f values.yaml',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment'],
  },
  {
    name: 'an Ingress with TLS',
    command:
      'helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --create-namespace --set ingress.enabled=true --set ingress.className=nginx --set ingress.host=netatlas.example.com --set ingress.tls.secretName=netatlas-tls',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment', 'Ingress'],
  },
];

/**
 * The upgrade commands both READMEs show, in their order: netatlas's own release given a cluster read through access
 * mode, Kubescape turned on in a release that runs, and the access release of 0.7 upgraded, which the section Upgrading
 * from 0.7 gives. helm template knows no running release, so a render holds the chart's defaults and the command's own
 * flags, not the values the release already has.
 */
const UPGRADES: Command[] = [
  {
    name: 'a cluster read through access mode',
    command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --kube-context <netatlas-cluster> --namespace netatlas --reset-then-reuse-values -f values.yaml',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment'],
  },
  {
    name: 'Kubescape on, in a release that runs',
    command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --namespace netatlas --reset-then-reuse-values --set kubescape-operator.enabled=true',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment', 'Namespace'],
  },
  {
    name: 'an access release made by 0.7',
    command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.10.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values',
    kinds: ['ClusterRole', 'ClusterRole', 'Deployment'],
  },
];

/** The values block each README shows directly above the install command with `-f values.yaml`, line by line. */
const TRAFFIC_VALUES = ['clusters:', '  - name: my-cluster', '    login:', '      type: inCluster', '    prometheus:', '      url: http://prometheus.istio-system:9090'];

/** The values block each README shows directly above the upgrade command with `-f values.yaml`, line by line. */
const ACCESS_VALUES = [
  'clusters:',
  '  - name: local',
  '    login:',
  '      type: inCluster',
  '  - name: <name>',
  '    login:',
  '      type: added',
  '    prometheus:',
  '      url: http://<prometheus-address-of-cluster-to-read>',
];

/** What the test writes in place of each placeholder of a values block before it renders. */
const PLACEHOLDERS: Record<string, string> = { '<name>': 'lab', '<prometheus-address-of-cluster-to-read>': 'prometheus.lab.example.com:9090' };

interface Block {
  /** The word after the opening fence, such as sh or yaml. */
  info: string;
  lines: string[];
}

/** A Markdown file's fenced blocks, in order, each line as a person copies it, without the indent of its fence. */
function blocks(file: string): Block[] {
  const found: Block[] = [];
  let open: { indent: string; block: Block } | undefined;
  for (const line of readFileSync(`${root}${file}`, 'utf8').split('\n')) {
    const fence = /^( *)```(\S*)/.exec(line);
    if (open === undefined) {
      if (fence) open = { indent: fence[1] ?? '', block: { info: fence[2] ?? '', lines: [] } };
    } else if (fence) {
      found.push(open.block);
      open = undefined;
    } else {
      open.block.lines.push(line.startsWith(open.indent) ? line.slice(open.indent.length) : line);
    }
  }
  return found;
}

/** Every line of a fenced block that starts with `helm <verb> `, each with the block that stands directly above its own. */
const commands = (file: string, verb: 'install' | 'upgrade') =>
  blocks(file).flatMap((block, index, all) => block.lines.filter((line) => line.startsWith(`helm ${verb} `)).map((command) => ({ command, above: all[index - 1] })));

const folder = mkdtempSync(join(tmpdir(), 'netatlas-readme-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
let valuesFiles = 0;

/**
 * helm template of one README command on the chart in this repository, with the command's own release name and its
 * --namespace, --set and -f flags, the file of -f being the block above the command with its placeholders filled in,
 * written out. --version, --kube-context, --create-namespace and --reset-then-reuse-values are dropped: the chart is
 * local, and helm template creates nothing, reads no cluster and knows no release to reuse values from.
 */
function render(file: string, { command, above }: { command: string; above: Block | undefined }) {
  const [, , release = '', , ...words] = command.split(' ');
  const args: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    if (word === '--version' || word === '--kube-context') {
      i++;
    } else if (word === '-f') {
      const values = join(folder, `values-${(valuesFiles += 1)}.yaml`);
      const text = (above?.lines ?? []).map((line) => `${line}\n`).join('');
      writeFileSync(values, Object.entries(PLACEHOLDERS).reduce((filled, [placeholder, value]) => filled.replaceAll(placeholder, value), text));
      args.push('-f', values);
      i++;
    } else if (word !== '--create-namespace' && word !== '--reset-then-reuse-values') {
      args.push(word);
    }
  }
  return helm('template', args, release);
}

/** The chart's own objects in a render, Kubescape's left out. */
const own = (yaml: string) => objects(yaml).filter(({ source }) => source.startsWith('netatlas/templates/'));

/** The README's line for the command of that name with the block above it, or undefined when the README does not show it. */
function shown(file: string, verb: 'install' | 'upgrade', name: string) {
  const command = (verb === 'install' ? INSTALLS : UPGRADES).find((row) => row.name === name)?.command;
  return commands(file, verb).find((line) => line.command === command);
}

/** The render of the README's line for that command: status, stderr and the kinds that tell it apart. */
function rendered(file: string, verb: 'install' | 'upgrade', name: string) {
  const line = shown(file, verb, name);
  if (line === undefined) return `${file} does not show it`;
  const run = render(file, line);
  return {
    status: run.status,
    stderr: run.stderr,
    kinds: own(run.stdout)
      .map(({ doc }) => doc.kind)
      .filter((kind) => KINDS.includes(kind))
      .sort(),
  };
}

/** The objects of the chart's own in the render of the README's line for that command; none when it does not show it. */
function ownObjects(file: string, verb: 'install' | 'upgrade', name: string) {
  const line = shown(file, verb, name);
  return line === undefined ? [] : own(render(file, line).stdout).map(({ doc }) => doc);
}

/**
 * The clusters in the registry of a render, each as `[name, login type, Prometheus url]`: what netatlas reads from the
 * chart's ConfigMap.
 */
function registered(docs: ReturnType<typeof ownObjects>) {
  const registry = docs.find((doc) => doc.kind === 'ConfigMap')?.data?.['clusters.yaml'];
  return registry === undefined ? [] : parseRegistry(registry, '/etc/netatlas').clusters.map((cluster) => [cluster.name, cluster.login.type, cluster.prometheus?.url]);
}

fetchKubescapeChartFirst();

// Both READMEs give one command to copy for each mode and for the additions most installs make, and the upgrades that
// follow from them, and each must still render: a command whose flags the chart no longer takes fails here. The chart's
// README is the page Artifact Hub shows.
describe.each(['README.md', 'charts/netatlas/README.md'])('%s', (file) => {
  it('shows one install command per mode and per common addition, in this order', () => {
    expect(commands(file, 'install').map(({ command }) => command)).toStrictEqual(INSTALLS.map(({ command }) => command));
  });

  it('shows the three upgrade commands, in this order', () => {
    expect(commands(file, 'upgrade').map(({ command }) => command)).toStrictEqual(UPGRADES.map(({ command }) => command));
  });

  // The rows above see a command only inside the backtick fences blocks() knows. A command written any other way, in a
  // fence of tildes, an indented block or a sentence, is counted here and fails the row, so none goes unread.
  it('every line that names helm install or helm upgrade is a command the rows read', () => {
    const lines = readFileSync(`${root}${file}`, 'utf8').split('\n');

    expect([lines.filter((line) => line.includes('helm install ') || line.includes('helm upgrade ')).length, commands(file, 'install').length + commands(file, 'upgrade').length]).toStrictEqual([
      9, 9,
    ]);
  });

  // Each upgrade asks a person for steps no command of the chart takes for them, so each README lists them in one section
  // per release upgraded from, once. The row counts the section's items, from its heading to the next heading, and
  // leaves their words to the page; the row above holds that no section adds a helm command beyond the one the next
  // row names.
  it.each<[string, number]>([
    ['0.6.0', 2],
    ['0.5', 5],
  ])('has one section Upgrading from %s, a list of %i items', (version, count) => {
    const lines = readFileSync(`${root}${file}`, 'utf8').split('\n');
    const title = new RegExp(`^#{1,6} Upgrading from ${version.replaceAll('.', '\\.')}$`);
    const heading = (line: string) => title.test(line);
    const start = lines.findIndex(heading);
    const section = start === -1 ? [] : lines.slice(start + 1);
    const end = section.findIndex((line) => /^#{1,6} /.test(line));
    const items = (end === -1 ? section : section.slice(0, end)).filter((line) => /^(\d+\.|[-*]) /.test(line));

    expect([lines.filter(heading).length, items.length]).toStrictEqual([1, count]);
  });

  // The upgrade from 0.7 is one command, not a list: the access release in another cluster is upgraded for the new
  // rules, and nothing else is asked of a person.
  it('has one section Upgrading from 0.7, whose only helm command is the access release upgrade', () => {
    const lines = readFileSync(`${root}${file}`, 'utf8').split('\n');
    const heading = (line: string) => /^#{1,6} Upgrading from 0\.7$/.test(line);
    const start = lines.findIndex(heading);
    const section = start === -1 ? [] : lines.slice(start + 1);
    const end = section.findIndex((line) => /^#{1,6} /.test(line));
    const upgrades = (end === -1 ? section : section.slice(0, end)).filter((line) => line.includes('helm upgrade ') || line.includes('helm install '))
      // The command sits in a numbered step, so its fence and its lines are indented; a person copies it without that indent.
      .map((line) => line.trim());

    expect([lines.filter(heading).length, upgrades]).toStrictEqual([1, [UPGRADES.find((row) => row.name === 'an access release made by 0.7')?.command]]);
  });

  // helm prints nothing on stderr for a command that renders, so a refusal shows its message here.
  it.each(INSTALLS)('$name: the install command renders, with the kinds that tell it apart', ({ name, kinds }) => {
    expect(rendered(file, 'install', name)).toStrictEqual({ status: 0, stderr: '', kinds });
  });

  it.each(UPGRADES)('$name: the upgrade command renders, with the kinds that tell it apart', ({ name, kinds }) => {
    expect(rendered(file, 'upgrade', name)).toStrictEqual({ status: 0, stderr: '', kinds });
  });

  it('the values file of the install is the yaml block directly above it, and netatlas reads the Prometheus it names', () => {
    const docs = ownObjects(file, 'install', 'a values file');
    const registry = docs.find((doc) => doc.kind === 'ConfigMap')?.data?.['clusters.yaml'];

    expect({
      above: shown(file, 'install', 'a values file')?.above,
      prometheus: registry === undefined ? [] : parseRegistry(registry, '/etc/netatlas').clusters.map((cluster) => [cluster.name, cluster.prometheus?.url]),
    }).toStrictEqual({ above: { info: 'yaml', lines: TRAFFIC_VALUES }, prometheus: [['my-cluster', 'http://prometheus.istio-system:9090']] });
  });

  // The list replaces the default one, so it names the cluster netatlas runs in again. The second entry takes its server
  // and token from adding the cluster on the page, so the Deployment mounts no Secret for it.
  it('the values file of the access upgrade is the yaml block directly above it, and netatlas reads both clusters', () => {
    const docs = ownObjects(file, 'upgrade', 'a cluster read through access mode');
    const deployment = docs.find((doc) => doc.kind === 'Deployment')?.spec as { template?: { spec?: { volumes?: { secret?: { secretName: string } }[] } } } | undefined;

    expect({
      above: shown(file, 'upgrade', 'a cluster read through access mode')?.above,
      clusters: registered(docs),
      secrets: (deployment?.template?.spec?.volumes ?? []).flatMap((volume) => (volume.secret === undefined ? [] : [volume.secret.secretName])),
    }).toStrictEqual({
      above: { info: 'yaml', lines: ACCESS_VALUES },
      clusters: [
        ['local', 'inCluster', undefined],
        ['lab', 'added', 'http://prometheus.lab.example.com:9090'],
      ],
      secrets: ['netatlas-login', 'netatlas-clusters'],
    });
  });

  // A key of the chart mistyped in --set renders with no error, so the Ingress row's kinds alone would pass an Ingress
  // with no class and no TLS, served over plain HTTP.
  it('the Ingress command renders the class, the host and the TLS Secret it names', () => {
    const ingress = ownObjects(file, 'install', 'an Ingress with TLS').find((doc) => doc.kind === 'Ingress')?.spec as
      | { ingressClassName?: string; rules?: { host?: string }[]; tls?: unknown }
      | undefined;

    expect({ ingressClassName: ingress?.ingressClassName, hosts: ingress?.rules?.map((rule) => rule.host), tls: ingress?.tls }).toStrictEqual({
      ingressClassName: 'nginx',
      hosts: ['netatlas.example.com'],
      tls: [{ hosts: ['netatlas.example.com'], secretName: 'netatlas-tls' }],
    });
  });

  // Step 3 gives the command that reads the password netatlas made; the install's notes print it too, so a Secret
  // renamed in the chart fails here until the README follows.
  it('holds once the password command the notes of the first install print', () => {
    const [, lines] = notes(['--namespace', 'netatlas'], 'netatlas');
    const printed = lines.find((line) => line.startsWith('Sign in as admin. The password: '))?.slice('Sign in as admin. The password: '.length);

    expect({
      printed: printed !== undefined,
      inReadme: blocks(file)
        .flatMap((block) => block.lines)
        .filter((line) => line === printed).length,
    }).toStrictEqual({ printed: true, inReadme: 1 });
  });
});

// An upgrade to 0.6.0 keeps the records of the clusters added on the page, but netatlas no longer reads those an
// earlier release kept, so install.md no longer says that an upgrade keeps those clusters: the steps of an upgrade from
// 0.5 are the READMEs' section above. Each line that still says it is listed by its number.
it('docs/install.md no longer says that helm upgrade keeps the clusters you added on the page', () => {
  const lines = readFileSync(`${root}docs/install.md`, 'utf8').split('\n');

  expect(lines.flatMap((line, index) => (line.includes('keeps the password netatlas made and the clusters you added on the page') ? [index + 1] : []))).toStrictEqual([]);
});
