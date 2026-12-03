import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = join(root, 'scripts', 'e2e', 'kubescape-secrets-outcome.mjs');

// The measurement's decide job runs the outcome script on the lists its four runs uploaded, one folder per run, and the
// default of enableClusterWideSecretAccess follows what it prints. The rule it applies (docs/kubescape.md, "How the
// default is chosen") had its checks V1 to V4 and its outcome written before the first run; V5 was added before the
// first run that counted, once it was found that a workload Kubescape missed could read as an outcome, and V3 was
// narrowed after a run, which settled the outcome. Each row below holds one part of that rule on lists this file writes:
// one valid set, and the one change a row makes to it.

type Run = 'secret-true-sbom-enable' | 'secret-false-sbom-enable' | 'secret-true-sbom-disable' | 'secret-false-sbom-disable';
type File = 'l1.txt' | 'l2.txt' | 'l3.txt' | 'l4.txt' | 'l5.txt' | 'anonymous.txt';
const RUNS: readonly Run[] = ['secret-true-sbom-enable', 'secret-false-sbom-enable', 'secret-true-sbom-disable', 'secret-false-sbom-disable'];

// One line per workload in each of L1 to L4, as the job's jq and sort write them: L1 with the count of each of the six
// severities netatlas reads, in its order; L2 with the controls the configuration scan failed, did not evaluate (it
// could collect none of the resource types they read) and passed with incomplete coverage, each list sorted and empty
// when none. Both probes run the same packages, so private/app and public/app have the same counts. The disable pair's
// counts differ from the enable pair's, so a rule that compared runs across the two sbom settings, which the rule never
// does, fails the row of a valid set.
const PRIVATE_L1 = 'private/app/app context=non-filtered status=ready critical=0 high=3 medium=7 low=2 negligible=5 unknown=1';
const PUBLIC_L1 = 'public/app/app context=non-filtered status=ready critical=0 high=3 medium=7 low=2 negligible=5 unknown=1';
const PRIVATE_L1_DISABLE = 'private/app/app context=non-filtered status=ready critical=0 high=4 medium=9 low=2 negligible=6 unknown=1';
const PUBLIC_L1_DISABLE = 'public/app/app context=non-filtered status=ready critical=0 high=4 medium=9 low=2 negligible=6 unknown=1';
const PRIVATE_L2 = 'private/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=';
const PUBLIC_L2 = 'public/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=';
// L2 as the value changes it in a real run: with it off Kubescape cannot collect Secrets, so two controls that read them
// pass with incomplete coverage in every Deployment, public/app's too, and the scan of private/app's pull Secret is gone.
const PRIVATE_L2_OFF = 'private/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=C-0212,C-0255';
const PUBLIC_L2_OFF = 'public/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=C-0212,C-0255';
const SECRET_L2 = 'private/secret-regcred failed= not-evaluated= incomplete=';
const PRIVATE_L3 = 'private/app/app status=completed';
const PUBLIC_L3 = 'public/app/app status=completed';
// jq -S sorts every key, so the workload comes last: a line of L4 names its workload only inside the JSON.
const PRIVATE_L4 = '{"spec":{"egress":[],"ingress":[],"podSelector":{"matchLabels":{"app":"app"}},"policyTypes":["Ingress","Egress"]},"workload":"private/deployment-app"}';
const PUBLIC_L4 = '{"spec":{"egress":[],"ingress":[],"podSelector":{"matchLabels":{"app":"app"}},"policyTypes":["Ingress","Egress"]},"workload":"public/deployment-app"}';

/** The files of one run in a valid set: L5 as the value of the run gives it, and the anonymous read refused. */
function validFiles(run: Run): Record<File, readonly string[]> {
  const access = run.startsWith('secret-true') ? 'yes' : 'no';
  const enable = run.endsWith('sbom-enable');
  return {
    'l1.txt': enable ? [PRIVATE_L1, PUBLIC_L1] : [PRIVATE_L1_DISABLE, PUBLIC_L1_DISABLE],
    'l2.txt': [PRIVATE_L2, PUBLIC_L2],
    'l3.txt': [PRIVATE_L3, PUBLIC_L3],
    'l4.txt': [PRIVATE_L4, PUBLIC_L4],
    'l5.txt': [`kubescape list secrets -A: ${access}`, `operator list secrets -A: ${access}`, 'node-agent list secrets -A: no'],
    'anonymous.txt': ['refused'],
  };
}

/** A row's change to the valid set: for a run and a file, the lines written instead, or null for no file at all. */
type Change = Partial<Record<Run, Partial<Record<File, (lines: readonly string[]) => readonly string[] | null>>>>;

const without = (line: string) => (lines: readonly string[]) => lines.filter((each) => each !== line);
const replaced = (from: string, to: string) => (lines: readonly string[]) => lines.map((each) => (each === from ? to : each));
const says = (...written: string[]) => () => written;

const lines = (text: string) => text.split('\n').filter((line) => line !== '');

/**
 * Writes the four runs' folders under a new temporary folder, the valid set with the row's change, each line ending in a
 * newline as sort and echo write it, and runs the outcome script on that folder as the decide job does, with the run's
 * address from GitHub's variables. Returns the folder's path, the script's status, the lines it printed and the lines of
 * its errors, and measured.json as JSON, or null when the script wrote none.
 */
function outcome(change: Change) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'netatlas-kubescape-secrets-'));
  try {
    for (const run of RUNS) {
      mkdirSync(join(folder, run));
      for (const [file, valid] of Object.entries(validFiles(run)) as [File, readonly string[]][]) {
        const edit = change[run]?.[file];
        const written = edit === undefined ? valid : edit(valid);
        if (written !== null) writeFileSync(join(folder, run, file), written.map((line) => `${line}\n`).join(''));
      }
    }
    const run = spawnSync(process.execPath, [script, folder, '1.42.0'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'kitecorp/netatlas', GITHUB_RUN_ID: '7' },
    });
    const measured = join(folder, 'measured.json');
    return {
      folder,
      status: run.status,
      stdout: lines(run.stdout),
      stderr: lines(run.stderr),
      measured: existsSync(measured) ? (JSON.parse(readFileSync(measured, 'utf8')) as unknown) : null,
    };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const SAME = {
  kubescape: '1.42.0',
  run: 'https://github.com/kitecorp/netatlas/actions/runs/7',
  outcome: 'same',
  differs: [],
  sbomDisablePrivateManifest: 'kept',
};

const ANSWERED = { 'secret-false-sbom-enable': { 'anonymous.txt': says('answered') } } satisfies Change;
const NO_PRIVATE_L3 = { 'secret-true-sbom-enable': { 'l3.txt': without(PRIVATE_L3) } } satisfies Change;

it.each<[string, Change, unknown[]]>([
  ['same, when every check holds and private/app has the same lines with the value on and off', {}, [0, ['outcome: same'], SAME]],
  // No check asks private/app for an L1 line in the run with the value off: a private image Kubescape could not pull is
  // what the value may cost, so the line it loses is the outcome.
  [
    'differs, naming the L1 line private/app loses with the value off',
    { 'secret-false-sbom-enable': { 'l1.txt': without(PRIVATE_L1) } },
    [
      0,
      ['outcome: differs'],
      {
        ...SAME,
        outcome: 'differs',
        differs: ['l1 secret=true: private/app/app context=non-filtered status=ready critical=0 high=3 medium=7 low=2 negligible=5 unknown=1'],
      },
    ],
  ],
  // Without Secret access a control can leave failed= for not-evaluated=, when Kubescape could collect none of the
  // resource types it reads. The line is there with both values but not the same, so each side's line is named whole.
  [
    'differs, naming both L2 lines whole, when a control of private/app moves from failed to not evaluated with the value off',
    {
      'secret-false-sbom-enable': {
        'l2.txt': replaced(PRIVATE_L2, 'private/deployment-app failed=C-0016,C-0017,C-0030,C-0055,C-0056,C-0260 not-evaluated=C-0034 incomplete='),
      },
    },
    [
      0,
      ['outcome: differs'],
      {
        ...SAME,
        outcome: 'differs',
        differs: [
          'l2 secret=false: private/deployment-app failed=C-0016,C-0017,C-0030,C-0055,C-0056,C-0260 not-evaluated=C-0034 incomplete=',
          'l2 secret=true: private/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=',
        ],
      },
    ],
  ],
  [
    'void, when the probe answered an anonymous read in one run',
    ANSWERED,
    [1, ['void: V1: the anonymous read of the probe was not refused in secret-false-sbom-enable'], null],
  ],
  [
    'void, when L5 shows that the value true left the kubescape account without Secret access',
    { 'secret-true-sbom-enable': { 'l5.txt': replaced('kubescape list secrets -A: yes', 'kubescape list secrets -A: no') } },
    [1, ['void: V2: secret-true-sbom-enable l5 says "kubescape list secrets -A: no", where the value true gives yes'], null],
  ],
  [
    'void, when public/app, the control, differs between the value on and off',
    { 'secret-false-sbom-enable': { 'l3.txt': replaced(PUBLIC_L3, 'public/app/app status=incomplete') } },
    [1, ['void: V3: public/app differs between secret=true and secret=false with sbom=enable: l3'], null],
  ],
  [
    'void, when the L1 line of public/app, the control, differs between the value on and off',
    { 'secret-false-sbom-enable': { 'l1.txt': replaced(PUBLIC_L1, 'public/app/app context=non-filtered status=ready critical=0 high=4 medium=7 low=2 negligible=5 unknown=1') } },
    [1, ['void: V3: public/app differs between secret=true and secret=false with sbom=enable: l1'], null],
  ],
  // The value reaches every workload's configuration scan: with it off, a control that reads Secrets passes with
  // incomplete coverage, in public/app's scan too. So public/app's L2 is no control, and the control compares L1, L3
  // and L4, which the value cannot reach.
  [
    'same, when only the L2 line of public/app differs between the value on and off',
    { 'secret-false-sbom-enable': { 'l2.txt': replaced(PUBLIC_L2, PUBLIC_L2_OFF) } },
    [0, ['outcome: same'], SAME],
  ],
  [
    'differs, naming the L2 lines of private/app, when the value off changes the scan of both Deployments and drops the scan of the pull Secret, as in a real run',
    {
      'secret-true-sbom-enable': { 'l2.txt': says(PRIVATE_L2, SECRET_L2, PUBLIC_L2) },
      'secret-false-sbom-enable': { 'l2.txt': says(PRIVATE_L2_OFF, PUBLIC_L2_OFF) },
      'secret-true-sbom-disable': { 'l2.txt': says(PRIVATE_L2, SECRET_L2, PUBLIC_L2) },
      'secret-false-sbom-disable': { 'l2.txt': says(PRIVATE_L2_OFF, PUBLIC_L2_OFF) },
    },
    [
      0,
      ['outcome: differs'],
      {
        ...SAME,
        outcome: 'differs',
        differs: [
          'l2 secret=false: private/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=C-0212,C-0255',
          'l2 secret=true: private/deployment-app failed=C-0016,C-0017,C-0030,C-0034,C-0055,C-0056,C-0260 not-evaluated= incomplete=',
          'l2 secret=true: private/secret-regcred failed= not-evaluated= incomplete=',
        ],
      },
    ],
  ],
  // The run with the value on and node SBOM generation on is one of the four runs V5 reads, so its missing L3 line of
  // private/app fails V4 and V5 both, each named in the rule's order.
  [
    'void, when the run with the value on has no L3 line for private/app',
    NO_PRIVATE_L3,
    [1, ['void: V4: private/app has no line in l3 with secret=true and sbom=enable', 'void: V5: private/app has no line in l3 with secret=true and sbom=enable'], null],
  ],
  // V5: L3 and L4 come from what the node agent records, and the node agent may list no Secret in any run; public/app's
  // image needs no pull Secret. So a line missing there says that Kubescape missed the workload in that run, as a node
  // agent can miss a container that starts after it, and never what the value costs.
  [
    'void, when the run with the value off and node SBOM generation on has no L3 line for private/app',
    { 'secret-false-sbom-enable': { 'l3.txt': without(PRIVATE_L3) } },
    [1, ['void: V5: private/app has no line in l3 with secret=false and sbom=enable'], null],
  ],
  [
    'void, naming both lists in one line, when the run with the value off and node SBOM generation on has neither an L3 nor an L4 line for private/app',
    { 'secret-false-sbom-enable': { 'l3.txt': without(PRIVATE_L3), 'l4.txt': without(PRIVATE_L4) } },
    [1, ['void: V5: private/app has no line in l3, l4 with secret=false and sbom=enable'], null],
  ],
  [
    'void, when a run with node SBOM generation off has no L4 line for private/app',
    { 'secret-true-sbom-disable': { 'l4.txt': without(PRIVATE_L4) } },
    [1, ['void: V5: private/app has no line in l4 with secret=true and sbom=disable'], null],
  ],
  // Both runs of the pair lack the line, so the control V3 finds them the same.
  [
    'void, when both runs with node SBOM generation on have no L3 line for public/app',
    { 'secret-true-sbom-enable': { 'l3.txt': without(PUBLIC_L3) }, 'secret-false-sbom-enable': { 'l3.txt': without(PUBLIC_L3) } },
    [1, ['void: V5: public/app has no line in l3 with secret=true and sbom=enable', 'void: V5: public/app has no line in l3 with secret=false and sbom=enable'], null],
  ],
  [
    'void, V3 first, when one run has no L1 line for public/app',
    { 'secret-false-sbom-enable': { 'l1.txt': without(PUBLIC_L1) } },
    [1, ['void: V3: public/app differs between secret=true and secret=false with sbom=enable: l1', 'void: V5: public/app has no line in l1 with secret=false and sbom=enable'], null],
  ],
  [
    'void, when both runs with node SBOM generation off have no L1 line for public/app',
    { 'secret-true-sbom-disable': { 'l1.txt': without(PUBLIC_L1_DISABLE) }, 'secret-false-sbom-disable': { 'l1.txt': without(PUBLIC_L1_DISABLE) } },
    [1, ['void: V5: public/app has no line in l1 with secret=true and sbom=disable', 'void: V5: public/app has no line in l1 with secret=false and sbom=disable'], null],
  ],
  // The disable pair decides nothing: it records whether private/app keeps its L1 line with the value off, or that the
  // pair measured nothing about the value, when private/app has no L1 line there even with the value on.
  [
    'same, and records that private/app lost its L1 line with node SBOM generation off',
    { 'secret-false-sbom-disable': { 'l1.txt': without(PRIVATE_L1_DISABLE) } },
    [0, ['outcome: same'], { ...SAME, sbomDisablePrivateManifest: 'lost' }],
  ],
  [
    'not-measured, when private/app has no L1 line with node SBOM generation off even with the value true',
    {
      'secret-true-sbom-disable': { 'l1.txt': without(PRIVATE_L1_DISABLE) },
      'secret-false-sbom-disable': { 'l1.txt': without(PRIVATE_L1_DISABLE) },
    },
    [0, ['outcome: same'], { ...SAME, sbomDisablePrivateManifest: 'not-measured' }],
  ],
  [
    'not-measured, when the run with the value true and node SBOM generation off has no L1 line for private/app, whatever the run with false has',
    { 'secret-true-sbom-disable': { 'l1.txt': without(PRIVATE_L1_DISABLE) } },
    [0, ['outcome: same'], { ...SAME, sbomDisablePrivateManifest: 'not-measured' }],
  ],
  [
    'void, naming every check that failed, V1 first',
    { 'secret-false-sbom-enable': ANSWERED['secret-false-sbom-enable'], 'secret-true-sbom-enable': NO_PRIVATE_L3['secret-true-sbom-enable'] },
    [
      1,
      [
        'void: V1: the anonymous read of the probe was not refused in secret-false-sbom-enable',
        'void: V4: private/app has no line in l3 with secret=true and sbom=enable',
        'void: V5: private/app has no line in l3 with secret=true and sbom=enable',
      ],
      null,
    ],
  ],
])('%s', (_name, change, expected) => {
  const { status, stdout, measured } = outcome(change);
  expect([status, stdout, measured]).toStrictEqual(expected);
});

// A list that cannot be read is a run that did not finish, not a result, so the script stops with a status of its own
// and names the file. Only the lines the script writes under its own name are compared: Node may add a warning of its own
// to the errors.
it('stops with status 2 and names the list it cannot read', () => {
  const { folder, status, stdout, measured, stderr } = outcome({ 'secret-true-sbom-enable': { 'l1.txt': () => null } });
  expect([status, stdout, measured, stderr.filter((line) => line.startsWith('kubescape-secrets-outcome: '))]).toStrictEqual([
    2,
    [],
    null,
    [`kubescape-secrets-outcome: ${folder}/secret-true-sbom-enable/l1.txt cannot be read`],
  ]);
});
