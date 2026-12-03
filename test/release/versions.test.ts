import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/release-versions.sh', import.meta.url));

interface Versions {
  packageJson: string;
  version: string;
  appVersion: string;
  /** The whole image reference of the first artifacthub.io/images entry. */
  image: string;
  /** The name of the first artifacthub.io/images entry, when it is not netatlas. */
  imageName?: string;
  /** The tag in the address of the second screenshot; the first is always at v1.2.3, so every address is read. */
  screenshot: string;
  /** A last images entry with this image, when set: the last line of the list is the one easiest to lose. */
  lastImage?: string;
  /** An entry named oauth2-proxy with this image, whitelisted as the chart's is, written after every other entry, when set. */
  proxyImage?: string;
  /** A last screenshots entry with this address, when set. */
  lastScreenshot?: string;
  /** The address Chart.yaml's icon names; empty for a Chart.yaml that names no icon. */
  icon: string;
  /** The version the docs' helm command installs. */
  docsChart: string;
  /** The tag in the address of Kubescape's CRDs file the docs give. */
  crdsTag: string;
  /** The tag the docs fetch the Terraform example at: in a new clone, and again in that clone. */
  exampleTag: string;
  /**
   * The version of Kubescape's chart that Chart.yaml's dependency kubescape-operator names, the one the package builds in;
   * undefined for a Chart.yaml that names no such dependency.
   */
  kubescape: string | undefined;
  /** Kubescape's version in Chart.lock, which helm dependency update writes from Chart.yaml's dependency. */
  lock: string;
  /** Kubescape's version in the first line of deploy/kubescape-crds.yaml, the CRDs a person applies before turning Kubescape on. */
  crds: string;
  /**
   * The version of Kubescape's chart that KUBESCAPE_CHART in src/model/kubescape.ts names, the one the pages say netatlas
   * was tested with; undefined for a file without that constant.
   */
  model: string | undefined;
}

const AGREE: Versions = {
  packageJson: '1.2.3',
  version: '1.2.3',
  appVersion: '1.2.3',
  image: 'ghcr.io/kitecorp/netatlas:1.2.3',
  screenshot: 'v1.2.3',
  icon: 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/logo/netatlas-icon.svg',
  docsChart: '1.2.3',
  crdsTag: 'v1.2.3',
  exampleTag: 'v1.2.3',
  kubescape: '1.42.0',
  lock: '1.42.0',
  crds: '1.42.0',
  model: '1.42.0',
};

/** Chart.yaml's dependency on Kubescape's chart, written as the chart's is. */
const dependency = (version: string) => [
  'dependencies:',
  '  - name: kubescape-operator',
  `    version: ${version}`,
  '    repository: https://kubescape.github.io/helm-charts/',
  '    condition: kubescape-operator.enabled',
];

/** A Chart.yaml written as the chart's is, with the annotations as YAML inside a string. */
function chart(v: Versions) {
  return [
    'apiVersion: v2',
    'name: netatlas',
    `version: ${v.version}`,
    `appVersion: "${v.appVersion}"`,
    ...(v.kubescape === undefined ? [] : dependency(v.kubescape)),
    ...(v.icon === '' ? [] : [`icon: ${v.icon}`]),
    'annotations:',
    '  artifacthub.io/license: Apache-2.0',
    '  artifacthub.io/images: |',
    `    - name: ${v.imageName ?? 'netatlas'}`,
    `      image: ${v.image}`,
    '      platforms:',
    '        - linux/amd64',
    ...(v.lastImage === undefined ? [] : ['    - name: second', `      image: ${JSON.stringify(v.lastImage)}`]),
    ...(v.proxyImage === undefined ? [] : ['    - name: oauth2-proxy', `      image: ${v.proxyImage}`, '      whitelisted: true']),
    '  artifacthub.io/screenshots: |',
    '    - title: "Traffic: the calls Istio measured"',
    '      url: https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/screenshots/traffic.png',
    '    - title: Overview',
    `      url: https://raw.githubusercontent.com/kitecorp/netatlas/${v.screenshot}/docs/screenshots/overview.png`,
    ...(v.lastScreenshot === undefined ? [] : ['    - title: Fifth', `      url: ${JSON.stringify(v.lastScreenshot)}`]),
    '',
  ].join('\n');
}

/**
 * A docs page with the three commands that name the release: the chart to install, Kubescape's CRDs file to apply, and the tag
 * to fetch the Terraform example at.
 */
function docs(v: Pick<Versions, 'docsChart' | 'crdsTag' | 'exampleTag'>) {
  return [
    `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${v.docsChart} --namespace netatlas --reset-then-reuse-values`,
    `kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/${v.crdsTag}/deploy/kubescape-crds.yaml`,
    `git clone --branch ${v.exampleTag} --depth 1 https://github.com/kitecorp/netatlas.git`,
    `git fetch https://github.com/kitecorp/netatlas.git tag ${v.exampleTag} && git checkout ${v.exampleTag} && terraform init && terraform apply`,
    '',
  ].join('\n');
}

/** A Chart.lock written as helm dependency update writes it, with a digest and a date the check does not read. */
const lock = (version: string) =>
  [
    'dependencies:',
    '- name: kubescape-operator',
    '  repository: https://kubescape.github.io/helm-charts/',
    `  version: ${version}`,
    `digest: sha256:${'0'.repeat(64)}`,
    'generated: "2026-11-29T00:00:00Z"',
    '',
  ].join('\n');

/** The start of deploy/kubescape-crds.yaml as scripts/kubescape-crds.sh writes it: its first line, then the first CRD. */
const crds = (version: string) =>
  [
    `# Kubescape's CRDs from its chart kubescape-operator ${version}, which a first install of netatlas's chart with Kubescape on creates. Written by scripts/kubescape-crds.sh: apply it before turning Kubescape on in a release that exists.`,
    '---',
    '# Source: netatlas/charts/kubescape-operator/crds/cluster-security-exception.crd.yaml',
    'apiVersion: apiextensions.k8s.io/v1',
    'kind: CustomResourceDefinition',
    'metadata:',
    '  name: clustersecurityexceptions.kubescape.io',
    '',
  ].join('\n');

/** The lines of src/model/kubescape.ts around the version of Kubescape's chart, or the file without that constant. */
const model = (version: string | undefined) =>
  [
    "export const KUBESCAPE_API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';",
    '',
    ...(version === undefined ? [] : [`export const KUBESCAPE_CHART = '${version}';`]),
    '',
  ].join('\n');

/**
 * Runs a copy of the check in a folder laid out as the repository is, holding the package.json, Chart.yaml and
 * docs/findings.md given, any other docs pages given by file name, and a Chart.lock, deploy/kubescape-crds.yaml and
 * src/model/kubescape.ts that name Kubescape's chart at the versions given, from the folder named, or from this one.
 */
function check(
  packageVersion: string,
  chartYaml: string,
  tag: string[] = [],
  docsPage: string = docs(AGREE),
  from?: string,
  otherPages: Record<string, string> = {},
  kubescape: Pick<Versions, 'lock' | 'crds' | 'model'> = AGREE,
) {
  const root = mkdtempSync(join(tmpdir(), 'netatlas-versions-'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'charts', 'netatlas'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  mkdirSync(join(root, 'deploy'));
  mkdirSync(join(root, 'src', 'model'), { recursive: true });
  writeFileSync(join(root, 'docs', 'findings.md'), docsPage);
  for (const [name, page] of Object.entries(otherPages)) writeFileSync(join(root, 'docs', name), page);
  copyFileSync(script, join(root, 'scripts', 'release-versions.sh'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'netatlas', version: packageVersion }, null, 2));
  writeFileSync(join(root, 'charts', 'netatlas', 'Chart.yaml'), chartYaml);
  writeFileSync(join(root, 'charts', 'netatlas', 'Chart.lock'), lock(kubescape.lock));
  writeFileSync(join(root, 'deploy', 'kubescape-crds.yaml'), crds(kubescape.crds));
  writeFileSync(join(root, 'src', 'model', 'kubescape.ts'), model(kubescape.model));
  const run = spawnSync('bash', [join(root, 'scripts', 'release-versions.sh'), ...tag], { encoding: 'utf8', cwd: from });
  return [run.status, run.stdout.trim(), run.stderr.split('\n').filter((line) => line !== '')];
}

const PACKAGE = 'package.json version is 1.2.3';
const PUSHES = 'the release pushes ghcr.io/kitecorp/netatlas:1.2.3';
const AT_TAG = 'each address must be a file at the tag v1.2.3 on raw.githubusercontent.com';
const TRAFFIC = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/screenshots/traffic.png';
const OVERVIEW = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/screenshots/overview.png';
const CRDS_FILE = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/deploy/kubescape-crds.yaml';
const EXAMPLE = 'the example must be the one at the tag v1.2.3';

// The release publishes the image and the chart under one version, so every place that names it must agree before a tag
// is pushed (CI runs the check with no tag) and with the tag itself (the release runs it with the tag).
it.each<[string, Partial<Versions>, string[], unknown[]]>([
  ['every place names one version', {}, [], [0, '1.2.3', []]],
  ['every place names the version of the tag', {}, ['v1.2.3'], [0, '1.2.3', []]],
  ['package.json differs from the tag', { packageJson: '1.2.4' }, ['v1.2.3'], [1, '', ['::error::package.json version is 1.2.4 where the tag is v1.2.3']]],
  ['the chart version differs', { version: '1.2.4' }, [], [1, '', [`::error::Chart.yaml version is 1.2.4 where ${PACKAGE}`]]],
  ['the appVersion differs', { appVersion: '1.2.4' }, [], [1, '', [`::error::Chart.yaml appVersion is 1.2.4 where ${PACKAGE}`]]],
  [
    'the image differs',
    { image: 'ghcr.io/kitecorp/netatlas:1.2.4' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/images names ghcr.io/kitecorp/netatlas:1.2.4 where ${PACKAGE}: ${PUSHES}`]],
  ],
  // The listing would show an image the release never pushed.
  [
    'the image is of another repository, with the version as its tag',
    { image: 'docker.io/library/nginx:1.2.3' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/images names docker.io/library/nginx:1.2.3 where ${PACKAGE}: ${PUSHES}`]],
  ],
  // The chart can install Kubescape, so the listing names Kubescape's images beside netatlas's. The release runs this
  // check before it sets Helm up, so the check holds them only to Kubescape's registry; the chart test holds them to the
  // render.
  ['a second image of Kubescape', { lastImage: 'quay.io/kubescape/storage:v0.0.382' }, [], [0, '1.2.3', []]],
  [
    'a second image of another registry',
    { lastImage: 'docker.io/library/nginx:1.2.3' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/images names docker.io/library/nginx:1.2.3 where ${PACKAGE}: an image other than netatlas and oauth2-proxy must be one of Kubescape's, under quay.io/kubescape/`]],
  ],
  // With login.type proxy the chart runs oauth2-proxy beside netatlas, so the listing names its image too. values.yaml pins
  // it by tag and digest, where Dependabot moves both, and the chart test holds this entry to that image; here it is held
  // to the same form, so a copy that lost its digest fails before the release.
  ["oauth2-proxy's image by tag and digest", { proxyImage: `quay.io/oauth2-proxy/oauth2-proxy:v7.15.6@sha256:${'a'.repeat(64)}` }, [], [0, '1.2.3', []]],
  [
    "oauth2-proxy's image by tag alone",
    { proxyImage: 'quay.io/oauth2-proxy/oauth2-proxy:v7.15.6' },
    [],
    [
      1,
      '',
      [
        `::error::Chart.yaml artifacthub.io/images names quay.io/oauth2-proxy/oauth2-proxy:v7.15.6 for oauth2-proxy where ${PACKAGE}: oauth2-proxy's entry must be quay.io/oauth2-proxy/oauth2-proxy with a tag and a sha256 digest`,
      ],
    ],
  ],
  // A listing of Kubescape's images alone would leave out the one image the release pushes.
  ['no entry is named netatlas', { imageName: 'storage', image: 'quay.io/kubescape/storage:v0.0.382' }, [], [1, '', [`::error::Chart.yaml artifacthub.io/images names no entry named netatlas where ${PACKAGE}: ${PUSHES}`]]],
  [
    'the last image entry is empty',
    { lastImage: '' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/images names an entry with no image where ${PACKAGE}: ${PUSHES}`]],
  ],
  // Only an address at the release's own tag shows that version's pictures: another tag shows another version's, and a
  // branch moves after the release.
  [
    'one screenshot is at another tag',
    { screenshot: 'v1.2.4' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/screenshots names https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.4/docs/screenshots/overview.png where ${PACKAGE}: ${AT_TAG}`]],
  ],
  // ah lint passes an empty screenshot address, so this check is the one that stops a broken picture.
  [
    'the last screenshot entry is empty',
    { lastScreenshot: '' },
    [],
    [1, '', [`::error::Chart.yaml artifacthub.io/screenshots names an entry with no url where ${PACKAGE}: ${AT_TAG}`]],
  ],
  // Artifact Hub downloads the chart's icon when it indexes a version and never reads that version again, so the icon is
  // the file at the release's own tag, as each screenshot is.
  [
    'the icon is at another tag',
    { icon: 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.4/docs/logo/netatlas-icon.svg' },
    [],
    [
      1,
      '',
      [
        '::error::Chart.yaml icon is https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.4/docs/logo/netatlas-icon.svg where package.json version is 1.2.3: the icon must be a file at the tag v1.2.3 on raw.githubusercontent.com',
      ],
    ],
  ],
  [
    'the chart has no icon',
    { icon: '' },
    [],
    [1, '', ['::error::Chart.yaml names no icon where package.json version is 1.2.3: the icon must be a file at the tag v1.2.3 on raw.githubusercontent.com']],
  ],
  // A person copies these commands: one left behind installs an older chart, or applies rules of another version.
  [
    'the docs install another chart version',
    { docsChart: '1.2.4' },
    [],
    [1, '', [`::error::docs/findings.md line 1 installs the chart at --version 1.2.4 where ${PACKAGE}`]],
  ],
  [
    "the docs give Kubescape's CRDs file at another tag",
    { crdsTag: 'v1.2.4' },
    [],
    [1, '', [`::error::docs/findings.md line 2 names https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.4/deploy/kubescape-crds.yaml where ${PACKAGE}: ${AT_TAG}`]],
  ],
  [
    "the docs give Kubescape's CRDs file on a branch",
    { crdsTag: 'master' },
    [],
    [1, '', [`::error::docs/findings.md line 2 names https://raw.githubusercontent.com/kitecorp/netatlas/master/deploy/kubescape-crds.yaml where ${PACKAGE}: ${AT_TAG}`]],
  ],
  // A person applies the example the docs fetch: another tag gives the role another version's rules, and a branch moves after the release.
  [
    'the docs fetch the Terraform example at another tag',
    { exampleTag: 'v1.2.4' },
    [],
    [
      1,
      '',
      [
        `::error::docs/findings.md line 3 fetches the Terraform example at v1.2.4 where ${PACKAGE}: ${EXAMPLE}`,
        `::error::docs/findings.md line 4 fetches the Terraform example at v1.2.4 where ${PACKAGE}: ${EXAMPLE}`,
        `::error::docs/findings.md line 4 fetches the Terraform example at v1.2.4 where ${PACKAGE}: ${EXAMPLE}`,
      ],
    ],
  ],
  [
    'the docs fetch the Terraform example on a branch',
    { exampleTag: 'master' },
    [],
    [
      1,
      '',
      [
        `::error::docs/findings.md line 3 fetches the Terraform example at master where ${PACKAGE}: ${EXAMPLE}`,
        `::error::docs/findings.md line 4 fetches the Terraform example at master where ${PACKAGE}: ${EXAMPLE}`,
        `::error::docs/findings.md line 4 fetches the Terraform example at master where ${PACKAGE}: ${EXAMPLE}`,
      ],
    ],
  ],
  // Every place that names Kubescape's chart must name the version of Chart.yaml's dependency. A hand edit of Chart.yaml
  // leaves Chart.lock behind, and a Dependabot pull request moves the chart's files but never the CRDs file, so that pull
  // request fails here until a person runs scripts/kubescape-crds.sh.
  ['the lock names another Kubescape', { lock: '1.42.1' }, [], [1, '', ["::error::Chart.lock names Kubescape's chart 1.42.1 where Chart.yaml's dependency is 1.42.0"]]],
  [
    "the CRDs file's header names another Kubescape",
    { crds: '1.42.1' },
    [],
    [1, '', ["::error::deploy/kubescape-crds.yaml names Kubescape's chart 1.42.1 where Chart.yaml's dependency is 1.42.0"]],
  ],
  // A Kubescape that serves no profiles is told which chart netatlas was tested with, so that must be the one it installs.
  ['the model names another Kubescape', { model: '1.42.1' }, [], [1, '', ["::error::src/model/kubescape.ts names Kubescape's chart 1.42.1 where Chart.yaml's dependency is 1.42.0"]]],
  // A constant renamed would otherwise pass the check whatever version it names.
  [
    'the model names no Kubescape',
    { model: undefined },
    [],
    [1, '', ["::error::src/model/kubescape.ts names Kubescape's chart with no version where Chart.yaml's dependency is 1.42.0"]],
  ],
  // With no dependency to compare, the check would pass whatever the lock and the CRDs file name.
  ['the chart names no Kubescape', { kubescape: undefined }, [], [1, '', ['::error::Chart.yaml names no dependency kubescape-operator']]],
  [
    'the tag differs from every place',
    {},
    ['v1.2.4'],
    [
      1,
      '',
      [
        '::error::package.json version is 1.2.3 where the tag is v1.2.4',
        '::error::Chart.yaml version is 1.2.3 where the tag is v1.2.4',
        '::error::Chart.yaml appVersion is 1.2.3 where the tag is v1.2.4',
        '::error::Chart.yaml artifacthub.io/images names ghcr.io/kitecorp/netatlas:1.2.3 where the tag is v1.2.4: the release pushes ghcr.io/kitecorp/netatlas:1.2.4',
        `::error::Chart.yaml artifacthub.io/screenshots names ${TRAFFIC} where the tag is v1.2.4: each address must be a file at the tag v1.2.4 on raw.githubusercontent.com`,
        `::error::Chart.yaml artifacthub.io/screenshots names ${OVERVIEW} where the tag is v1.2.4: each address must be a file at the tag v1.2.4 on raw.githubusercontent.com`,
        '::error::Chart.yaml icon is https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/logo/netatlas-icon.svg where the tag is v1.2.4: the icon must be a file at the tag v1.2.4 on raw.githubusercontent.com',
        '::error::docs/findings.md line 1 installs the chart at --version 1.2.3 where the tag is v1.2.4',
        `::error::docs/findings.md line 2 names ${CRDS_FILE} where the tag is v1.2.4: each address must be a file at the tag v1.2.4 on raw.githubusercontent.com`,
        '::error::docs/findings.md line 3 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
        '::error::docs/findings.md line 4 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
        '::error::docs/findings.md line 4 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
      ],
    ],
  ],
])('%s', (_name, change, tag, expected) => {
  const v = { ...AGREE, ...change };

  expect(check(v.packageJson, chart(v), tag, docs(v), undefined, {}, v)).toStrictEqual(expected);
});

// The check reads the docs of the repository it sits in, from whatever folder it is run: run from another, it still
// finds the docs page that installs another chart version.
it('reads the docs of its own repository when run from another folder', () => {
  const v = { ...AGREE, docsChart: '1.2.4' };

  expect(check(v.packageJson, chart(v), [], docs(v), tmpdir())).toStrictEqual([1, '', [`::error::docs/findings.md line 1 installs the chart at --version 1.2.4 where ${PACKAGE}`]]);
});

// A check that finds nothing to compare would pass whatever the release publishes. The chart keeps its dependency and its
// icon, so only the annotations are missing.
it('refuses a chart whose annotations name no image and no screenshot', () => {
  const bare = ['apiVersion: v2', 'name: netatlas', 'version: 1.2.3', 'appVersion: "1.2.3"', ...dependency('1.42.0'), `icon: ${AGREE.icon}`, ''].join('\n');

  expect(check('1.2.3', bare)).toStrictEqual([
    1,
    '',
    ['::error::Chart.yaml artifacthub.io/images names no image', '::error::Chart.yaml artifacthub.io/screenshots names no address'],
  ]);
});

// yq's own reason follows on the next line; its words belong to yq, so only the first line is compared.
it('says which annotation it cannot read, rather than passing it', () => {
  const [status, stdout, stderr] = check('1.2.3', chart(AGREE).replace('    - name: netatlas\n', '    - name: [netatlas\n'));

  expect([status, stdout, (stderr as string[])[0]]).toStrictEqual([1, '', '::error::yq could not read Chart.yaml artifacthub.io/images:']);
});

// A docs check that finds no command would pass whatever the docs name, for example after the commands are reworded.
it('refuses docs that name no chart version, no file at a release tag and no tag to clone or fetch the example at', () => {
  expect(check('1.2.3', chart(AGREE), [], 'helm install netatlas ./charts/netatlas\n')).toStrictEqual([
    1,
    '',
    [
      '::error::the docs name no chart version to install',
      '::error::the docs name no file at a release tag',
      '::error::the docs name no tag to clone the Terraform example at',
      '::error::the docs name no tag to fetch the Terraform example at',
    ],
  ]);
});

const CLONE = 'git clone --branch v1.2.3 --depth 1 https://github.com/kitecorp/netatlas.git';
const FETCH = 'git fetch https://github.com/kitecorp/netatlas.git tag v1.2.3 && git checkout v1.2.3 && terraform init && terraform apply';

/** A docs page whose chart and Kubescape's CRDs file are those of 1.2.3, on lines 1 and 2, followed by these lines. */
function pageWith(...lines: string[]) {
  return [docs(AGREE).split('\n').slice(0, 2), ...lines, ''].flat().join('\n');
}

const fetchesAt = (line: number, tag: string) => `::error::docs/findings.md line ${line} fetches the Terraform example at ${tag} where ${PACKAGE}: ${EXAMPLE}`;

// A person may write the same command in another form, and a page may lose its command while another page keeps its
// own: each form is read, and each kind of command, a clone at a tag and a fetch of a tag, must be named somewhere.
it.each<[string, string, Record<string, string>, unknown[]]>([
  ['a clone with its depth first', pageWith('git clone --depth 1 --branch v1.2.4 https://github.com/kitecorp/netatlas.git', FETCH), {}, [1, '', [fetchesAt(3, 'v1.2.4')]]],
  ['a clone with -b', pageWith('git clone -b v1.2.4 --depth 1 https://github.com/kitecorp/netatlas.git', FETCH), {}, [1, '', [fetchesAt(3, 'v1.2.4')]]],
  ['a clone with --branch=', pageWith('git clone --branch=v1.2.4 --depth 1 https://github.com/kitecorp/netatlas.git', FETCH), {}, [1, '', [fetchesAt(3, 'v1.2.4')]]],
  // The error names the line the command starts on.
  ['a clone continued on the next line', pageWith('git clone --depth 1 \\', '  --branch v1.2.4 https://github.com/kitecorp/netatlas.git', FETCH), {}, [1, '', [fetchesAt(3, 'v1.2.4')]]],
  [
    'a clone of the repository that names no tag',
    pageWith('git clone https://github.com/kitecorp/netatlas.git', FETCH),
    {},
    [1, '', [`::error::docs/findings.md line 3 clones kitecorp/netatlas with no tag where ${PACKAGE}: ${EXAMPLE}`]],
  ],
  ['a clone of another repository with no tag', pageWith(CLONE, FETCH, 'git clone https://github.com/kubescape/helm-charts.git'), {}, [0, '1.2.3', []]],
  [
    'a switch to another tag after the fetch',
    pageWith(CLONE, 'git fetch https://github.com/kitecorp/netatlas.git tag v1.2.3 && git switch --detach v1.2.4 && terraform init && terraform apply'),
    {},
    [1, '', [fetchesAt(4, 'v1.2.4')]],
  ],
  [
    "the example's path at another ref",
    pageWith(CLONE, FETCH, 'terraform init -from-module="git::https://github.com/kitecorp/netatlas.git//examples/terraform/eks-access?ref=v1.2.4"'),
    {},
    [1, '', [fetchesAt(5, 'v1.2.4')]],
  ],
  // A checkout on a line that fetches nothing is a person's own work, for example a branch for a change.
  ['a later checkout of a new branch', pageWith(CLONE, FETCH, 'git checkout -b my-fix'), {}, [0, '1.2.3', []]],
  ['a second page that has the fetch but no clone', pageWith(), { 'eks.md': `${FETCH}\n` }, [1, '', ['::error::the docs name no tag to clone the Terraform example at']]],
  ['the clone and no fetch', pageWith(CLONE), {}, [1, '', ['::error::the docs name no tag to fetch the Terraform example at']]],
])('the Terraform example: %s', (_name, page, otherPages, expected) => {
  expect(check('1.2.3', chart(AGREE), [], page, undefined, otherPages)).toStrictEqual(expected);
});

/**
 * docs(AGREE)'s four commands, then the lines of docs/findings.md that name Kubescape's chart, written as the page writes
 * them: the sentence that says which version netatlas was tested with, on line 5, the command that installs Kubescape's
 * own chart, on line 6, and a sentence that says "tested with" and names no version, on line 7.
 */
const kubescapePage = (tested: string, installed: string) =>
  [
    docs(AGREE).replace(/\n$/, ''),
    `netatlas 1.2.3 was tested with Kubescape's Helm chart \`kubescape-operator\`, version ${tested}, which serves the API version \`v1beta1\`. No other version was tested.`,
    `helm upgrade --install kubescape kubescape-operator --repo https://kubescape.github.io/helm-charts/ --version ${installed} -n kubescape --create-namespace -f kubescape-values.yaml`,
    'To install Kubescape without the webhook, add this to `kubescape-values.yaml`. The install this page was tested with kept the webhook.',
    '',
  ].join('\n');

// The page tells a person which Kubescape netatlas was tested with and gives the command that installs it, so both name
// the chart netatlas's own chart depends on: a version left behind there installs a Kubescape this release was not
// tested with. The first row guards today's check, which reads neither line.
it.each<[string, string, unknown[]]>([
  ['the docs name the Kubescape the chart depends on', kubescapePage('1.42.0', '1.42.0'), [0, '1.2.3', []]],
  [
    'the docs say netatlas was tested with another Kubescape',
    kubescapePage('1.42.1', '1.42.0'),
    [1, '', ["::error::docs/findings.md line 5 names Kubescape's chart 1.42.1 where Chart.yaml's dependency is 1.42.0"]],
  ],
  [
    'the docs install another Kubescape',
    kubescapePage('1.42.0', '1.42.1'),
    [1, '', ["::error::docs/findings.md line 6 names Kubescape's chart 1.42.1 where Chart.yaml's dependency is 1.42.0"]],
  ],
])("Kubescape's version in the docs: %s", (_name, page, expected) => {
  expect(check('1.2.3', chart(AGREE), [], page)).toStrictEqual(expected);
});

/** docs(AGREE)'s four commands, then these lines of docs/findings.md, from line 5 on. */
const findingsWith = (...lines: string[]) => [docs(AGREE).replace(/\n$/, ''), ...lines, ''].join('\n');

const namesNetatlas = (file: string, line: number, named: string) => `::error::${file} line ${line} names netatlas ${named} where ${PACKAGE}`;

// A page that says which netatlas it describes names the release, so a page left behind says another release's. The
// check reads two forms as the release's own: the chart's address followed by ", version" and the version in backticks,
// as the install page lists what a release publishes, and a line that starts with netatlas, a space, the version and a
// space, the page's subject ("netatlas 0.4.0 shows", "netatlas 0.4.0 was tested"). A version anywhere else names an
// earlier release on purpose and is not read: after before, from or of, the possessive the chart's refusal quotes
// ("netatlas 0.4.0's defaults", true in every later release), inside a sentence, and the README's history lines
// ("0.3.0 adds"). The last two rows hold both sides of that rule: the forms read pass at this release's version, and
// the sentences about earlier releases pass whatever version they name.
it.each<[string, string, Record<string, string>, unknown[]]>([
  [
    'a page says an earlier netatlas was tested with Kubescape',
    findingsWith("netatlas 1.2.2 was tested with Kubescape's Helm chart `kubescape-operator`, version 1.42.0, which serves the API version `v1beta1`. No other version was tested."),
    {},
    [1, '', [namesNetatlas('docs/findings.md', 5, '1.2.2')]],
  ],
  [
    'a page says what an earlier netatlas shows',
    docs(AGREE),
    { 'todo.md': 'netatlas 1.2.2 shows the network policies of your clusters. This page lists what it does not do yet.\n' },
    [1, '', [namesNetatlas('docs/todo.md', 1, '1.2.2')]],
  ],
  [
    'the install page lists the chart at an earlier version',
    docs(AGREE),
    { 'install.md': "- Chart: `oci://ghcr.io/kitecorp/charts/netatlas`, version `1.2.2`. It carries Kubescape's chart as a dependency, off by default.\n" },
    [1, '', [namesNetatlas('docs/install.md', 1, '1.2.2')]],
  ],
  [
    "the forms read name this release's version",
    docs(AGREE),
    {
      'install.md': "- Chart: `oci://ghcr.io/kitecorp/charts/netatlas`, version `1.2.3`. It carries Kubescape's chart as a dependency, off by default.\n",
      'todo.md': 'netatlas 1.2.3 shows the network policies of your clusters. This page lists what it does not do yet.\n',
    },
    [0, '1.2.3', []],
  ],
  [
    'sentences name earlier releases on purpose',
    findingsWith(
      'A cluster whose access was set up before 1.2.3 has no rules for the connections Kubescape saw. One set up before 1.2.1 also has none for its results.',
      'A cluster that the Terraform example of 1.2.2 or earlier set up follows the steps below first.',
      "From 1.2.3 the chart's access mode holds the read access.",
      "`This release's values lack netatlas 1.2.2's defaults. Run the upgrade again with --reset-then-reuse-values in its place.`",
      'A cluster that netatlas 1.2.2 set up keeps the role it made.',
      '1.2.2 adds the Findings view, and what Kubescape found shows in the Overview.',
    ),
    {},
    [0, '1.2.3', []],
  ],
])('netatlas named in prose: %s', (_name, page, otherPages, expected) => {
  expect(check('1.2.3', chart(AGREE), [], page, undefined, otherPages)).toStrictEqual(expected);
});

// The install page also names the image the release pushes and the chart's appVersion, which the image's tag defaults
// to, so a page left behind there names another release's image. Read as the release's own: netatlas's image address,
// ghcr.io/kitecorp/netatlas: and its tag, anywhere in a line, and a version in backticks after the word appVersion on the
// same line. Another image's address, the chart repository's own tag artifacthub.io among them, and an appVersion
// sentence whose backticks hold no version are not read. The last row holds that side and this release's own values.
it.each<[string, Record<string, string>, unknown[]]>([
  [
    "the install page names an earlier release's image",
    { 'install.md': '- Image: `ghcr.io/kitecorp/netatlas:1.2.2`, for linux/amd64 and linux/arm64.\n' },
    [1, '', [`::error::docs/install.md line 1 names ghcr.io/kitecorp/netatlas:1.2.2 where ${PACKAGE}: ${PUSHES}`]],
  ],
  [
    'the install page names an earlier appVersion',
    { 'install.md': "| `image.tag` | empty | The image tag; empty means the chart's appVersion, `1.2.2`. |\n" },
    [1, '', [`::error::docs/install.md line 1 names the chart's appVersion 1.2.2 where ${PACKAGE}`]],
  ],
  [
    "this release's image and appVersion, other images, and an appVersion sentence that names no version",
    {
      'install.md': [
        '- Image: `ghcr.io/kitecorp/netatlas:1.2.3`, for linux/amd64 and linux/arm64.',
        "| `image.tag` | empty | The image tag; empty means the chart's appVersion, `1.2.3`. |",
        "Kubescape's storage runs `quay.io/kubescape/storage:v0.0.382`, and the battery's nodes run `kindest/node:v1.35.0`.",
        'The release pushes the repository metadata as `ghcr.io/kitecorp/charts/netatlas:artifacthub.io`.',
        "| `image.pullPolicy` | `IfNotPresent` | With an empty tag, which means the chart's appVersion, `IfNotPresent` pulls it once per node. |",
        '',
      ].join('\n'),
    },
    [0, '1.2.3', []],
  ],
])('the image and the appVersion in the docs: %s', (_name, otherPages, expected) => {
  expect(check('1.2.3', chart(AGREE), [], docs(AGREE), undefined, otherPages)).toStrictEqual(expected);
});
