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
  /** The tag in the address of the second screenshot; the first is always at v1.2.3, so every address is read. */
  screenshot: string;
  /** A last images entry with this image, when set: the last line of the list is the one easiest to lose. */
  lastImage?: string;
  /** A last screenshots entry with this address, when set. */
  lastScreenshot?: string;
  /** The version the docs' helm command installs. */
  docsChart: string;
  /** The tag in the address of the grant file the docs give. */
  grantTag: string;
  /** The tag the docs fetch the Terraform example at: in a new clone, and again in that clone. */
  exampleTag: string;
}

const AGREE: Versions = { packageJson: '1.2.3', version: '1.2.3', appVersion: '1.2.3', image: 'ghcr.io/kitecorp/netatlas:1.2.3', screenshot: 'v1.2.3', docsChart: '1.2.3', grantTag: 'v1.2.3', exampleTag: 'v1.2.3' };

/** A Chart.yaml written as the chart's is, with the annotations as YAML inside a string. */
function chart(v: Versions) {
  return [
    'apiVersion: v2',
    'name: netatlas',
    `version: ${v.version}`,
    `appVersion: "${v.appVersion}"`,
    'annotations:',
    '  artifacthub.io/license: Apache-2.0',
    '  artifacthub.io/images: |',
    '    - name: netatlas',
    `      image: ${v.image}`,
    '      platforms:',
    '        - linux/amd64',
    ...(v.lastImage === undefined ? [] : ['    - name: second', `      image: ${JSON.stringify(v.lastImage)}`]),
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
 * A docs page with the three commands that name the release: the chart to install, the grant file to apply, and the tag
 * to fetch the Terraform example at.
 */
function docs(v: Pick<Versions, 'docsChart' | 'grantTag' | 'exampleTag'>) {
  return [
    `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${v.docsChart} --namespace netatlas --reuse-values`,
    `kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/${v.grantTag}/deploy/reader-access.yaml`,
    `git clone --branch ${v.exampleTag} --depth 1 https://github.com/kitecorp/netatlas.git`,
    `git fetch https://github.com/kitecorp/netatlas.git tag ${v.exampleTag} && git checkout ${v.exampleTag} && terraform init && terraform apply`,
    '',
  ].join('\n');
}

/**
 * Runs a copy of the check in a folder laid out as the repository is, holding the package.json, Chart.yaml and
 * docs/findings.md given, and any other docs pages given by file name, from the folder named, or from this one.
 */
function check(packageVersion: string, chartYaml: string, tag: string[] = [], docsPage: string = docs(AGREE), from?: string, otherPages: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'netatlas-versions-'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'charts', 'netatlas'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'findings.md'), docsPage);
  for (const [name, page] of Object.entries(otherPages)) writeFileSync(join(root, 'docs', name), page);
  copyFileSync(script, join(root, 'scripts', 'release-versions.sh'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'netatlas', version: packageVersion }, null, 2));
  writeFileSync(join(root, 'charts', 'netatlas', 'Chart.yaml'), chartYaml);
  const run = spawnSync('bash', [join(root, 'scripts', 'release-versions.sh'), ...tag], { encoding: 'utf8', cwd: from });
  return [run.status, run.stdout.trim(), run.stderr.split('\n').filter((line) => line !== '')];
}

const PACKAGE = 'package.json version is 1.2.3';
const PUSHES = 'the release pushes ghcr.io/kitecorp/netatlas:1.2.3';
const AT_TAG = 'each address must be a file at the tag v1.2.3 on raw.githubusercontent.com';
const TRAFFIC = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/screenshots/traffic.png';
const OVERVIEW = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/docs/screenshots/overview.png';
const GRANT = 'https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.3/deploy/reader-access.yaml';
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
  // A person copies these commands: one left behind installs an older chart, or applies rules of another version.
  [
    'the docs install another chart version',
    { docsChart: '1.2.4' },
    [],
    [1, '', [`::error::docs/findings.md line 1 installs the chart at --version 1.2.4 where ${PACKAGE}`]],
  ],
  [
    'the docs give the grant file at another tag',
    { grantTag: 'v1.2.4' },
    [],
    [1, '', [`::error::docs/findings.md line 2 names https://raw.githubusercontent.com/kitecorp/netatlas/v1.2.4/deploy/reader-access.yaml where ${PACKAGE}: ${AT_TAG}`]],
  ],
  [
    'the docs give the grant file on a branch',
    { grantTag: 'master' },
    [],
    [1, '', [`::error::docs/findings.md line 2 names https://raw.githubusercontent.com/kitecorp/netatlas/master/deploy/reader-access.yaml where ${PACKAGE}: ${AT_TAG}`]],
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
        '::error::docs/findings.md line 1 installs the chart at --version 1.2.3 where the tag is v1.2.4',
        `::error::docs/findings.md line 2 names ${GRANT} where the tag is v1.2.4: each address must be a file at the tag v1.2.4 on raw.githubusercontent.com`,
        '::error::docs/findings.md line 3 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
        '::error::docs/findings.md line 4 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
        '::error::docs/findings.md line 4 fetches the Terraform example at v1.2.3 where the tag is v1.2.4: the example must be the one at the tag v1.2.4',
      ],
    ],
  ],
])('%s', (_name, change, tag, expected) => {
  const v = { ...AGREE, ...change };

  expect(check(v.packageJson, chart(v), tag, docs(v))).toStrictEqual(expected);
});

// The check reads the docs of the repository it sits in, from whatever folder it is run: run from another, it still
// finds the docs page that installs another chart version.
it('reads the docs of its own repository when run from another folder', () => {
  const v = { ...AGREE, docsChart: '1.2.4' };

  expect(check(v.packageJson, chart(v), [], docs(v), tmpdir())).toStrictEqual([1, '', [`::error::docs/findings.md line 1 installs the chart at --version 1.2.4 where ${PACKAGE}`]]);
});

// A check that finds nothing to compare would pass whatever the release publishes.
it('refuses a chart whose annotations name no image and no screenshot', () => {
  const bare = ['apiVersion: v2', 'name: netatlas', 'version: 1.2.3', 'appVersion: "1.2.3"', ''].join('\n');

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

/** A docs page whose chart and grant file are those of 1.2.3, on lines 1 and 2, followed by these lines. */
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
