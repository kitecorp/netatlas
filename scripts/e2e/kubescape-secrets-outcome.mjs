// node scripts/e2e/kubescape-secrets-outcome.mjs <folder> <kubescape version>
// The rule of docs/kubescape.md, "How the default is chosen", as code. The decide job of
// .github/workflows/kubescape-secrets.yml runs it on the lists of the measurement's four runs, which sit side by side in
// the folder as secret-<true|false>-sbom-<enable|disable>/, each holding l1.txt to l5.txt from
// scripts/e2e/kubescape-secrets.sh and anonymous.txt from the workflow. Its checks V1 to V4 and its outcome were
// written before the first run. V5 was added before the first run that counted, once it was found that a workload
// Kubescape missed could read as an outcome. V3 was narrowed to L1, L3 and L4 after a run that read each configuration
// scan in full showed that the value changes the public workload's scan too. That narrowing settled the outcome: the
// value changes the configuration scan of private/app too, and by the rule any change there is differs.
//
// When every validity check holds it prints "outcome: same" or "outcome: differs", writes <folder>/measured.json and
// exits 0. When a check fails it prints one "void:" line for each, writes nothing and exits 1: a void run is fixed and
// measured again, never read. It exits 2 when it cannot judge: a list it cannot read is a run that did not finish, and
// an argument or a variable that names the run may be missing.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function stop(reason) {
  console.error(`kubescape-secrets-outcome: ${reason}`);
  process.exit(2);
}

const [folder, version] = process.argv.slice(2);
if (!folder || !version) stop('usage: node scripts/e2e/kubescape-secrets-outcome.mjs <folder> <kubescape version>');
// The job reads the version from Chart.yaml with yq, which prints null for a dependency it does not find.
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`the Kubescape version is <major>.<minor>.<patch>, not "${version}"`);
const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId } = process.env;
if (!server || !repository || !runId) stop('GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID name the run, and one of them is not set');

const runName = (secret, sbom) => `secret-${secret}-sbom-${sbom}`;
const SBOMS = ['enable', 'disable'];
const RUNS = SBOMS.flatMap((sbom) => ['true', 'false'].map((secret) => ({ name: runName(secret, sbom), secret, sbom })));
const FILES = ['l1.txt', 'l2.txt', 'l3.txt', 'l4.txt', 'l5.txt', 'anonymous.txt'];
// The four lists of what Kubescape recorded; L5, the accounts' access, is read by V2 alone.
const RECORDS = ['l1', 'l2', 'l3', 'l4'];

// Every file is read before any is judged, so a run that did not finish is never mistaken for a void one.
const files = {};
const unreadable = [];
for (const { name } of RUNS) {
  files[name] = {};
  for (const file of FILES) {
    const path = join(folder, name, file);
    try {
      files[name][file] = readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    } catch {
      unreadable.push(path);
    }
  }
}
if (unreadable.length > 0) {
  for (const path of unreadable) console.error(`kubescape-secrets-outcome: ${path} cannot be read`);
  process.exit(2);
}

/** The namespace a line of L1 to L4 is about: L1 to L3 start with it, and L4, JSON, names it in its workload field. */
function namespaceOf(line) {
  if (!line.startsWith('{')) return line.split('/')[0];
  try {
    const { workload } = JSON.parse(line);
    return typeof workload === 'string' ? workload.split('/')[0] : '';
  } catch {
    return '';
  }
}

/** The lines of one list of one run about one workload: private/app or public/app, each alone in its namespace. */
const linesOf = (run, list, namespace) => files[run][`${list}.txt`].filter((line) => namespaceOf(line) === namespace);

/** The lines of the first list that the second lacks, each as many times as it is missing. */
function lacking(lines, others) {
  const left = [...others];
  return lines.filter((line) => {
    const found = left.indexOf(line);
    if (found === -1) return true;
    left.splice(found, 1);
    return false;
  });
}

const sameLines = (a, b) => lacking(a, b).length === 0 && lacking(b, a).length === 0;

/** Of the lists named, those in which one run has no line about a workload. */
const unrecordedIn = (run, lists, namespace) => lists.filter((list) => linesOf(run, list, namespace).length === 0);

/** The reason V4 and V5 give for a workload that has no line in some lists of one run. */
const noLine = (namespace, lists, secret, sbom) => `${namespace}/app has no line in ${lists.join(', ')} with secret=${secret} and sbom=${sbom}`;

const voids = [];

// V1: a probe that answers without a login needs no pull Secret, so the run would not measure what Secret access gives.
for (const { name } of RUNS) {
  if (files[name]['anonymous.txt'].join('\n') !== 'refused') voids.push(`V1: the anonymous read of the probe was not refused in ${name}`);
}

// V2: the value took effect. kubescape and operator may list every Secret only with the value true; node-agent never may.
for (const { name, secret } of RUNS) {
  const access = secret === 'true' ? 'yes' : 'no';
  for (const [account, expected] of [
    ['kubescape', access],
    ['operator', access],
    ['node-agent', 'no'],
  ]) {
    const start = `${account} list secrets -A: `;
    const line = files[name]['l5.txt'].find((each) => each.startsWith(start));
    if (line === undefined) voids.push(`V2: ${name} l5 has no line for ${account}, where the value ${secret} gives ${expected}`);
    else if (line !== `${start}${expected}`) voids.push(`V2: ${name} l5 says "${line}", where the value ${secret} gives ${expected}`);
  }
}

// V3, the control: public/app needs no Secret, so a line of it that changes with the value says that something else,
// such as Kubescape's vulnerability database, changed between the runs. Runs are compared within one sbom setting only.
// Its L2 is left out, because the value itself reaches every workload's configuration scan: with it off, a control that
// reads Secrets passes only with incomplete coverage.
const CONTROLLED = ['l1', 'l3', 'l4'];
for (const sbom of SBOMS) {
  const changed = CONTROLLED.filter((list) => !sameLines(linesOf(runName('true', sbom), list, 'public'), linesOf(runName('false', sbom), list, 'public')));
  if (changed.length > 0) voids.push(`V3: public/app differs between secret=true and secret=false with sbom=${sbom}: ${changed.join(', ')}`);
}

// V4: with the value true and node SBOM generation on, Kubescape recorded private/app in every list, so there is
// something the value false could lose.
const unrecorded = unrecordedIn(runName('true', 'enable'), RECORDS, 'private');
if (unrecorded.length > 0) voids.push(`V4: ${noLine('private', unrecorded, 'true', 'enable')}`);

// V5: every run saw both workloads. L3 and L4 come from what the node agent records, and the node agent may list no
// Secret in any run; public/app's image needs no pull Secret. So a line missing there is never what the value costs: it
// says that Kubescape missed the workload in that run, as a node agent can miss a container that starts after it, and
// the outcome would read it as a lost line. private/app's L1 and L2 lines are not asked for, because losing them is what
// the value may cost.
const SEEN = [
  ['public', RECORDS],
  ['private', ['l3', 'l4']],
];
for (const { name, secret, sbom } of RUNS) {
  for (const [namespace, lists] of SEEN) {
    const missing = unrecordedIn(name, lists, namespace);
    if (missing.length > 0) voids.push(`V5: ${noLine(namespace, missing, secret, sbom)}`);
  }
}

if (voids.length > 0) {
  for (const reason of voids) console.log(`void: ${reason}`);
  process.exit(1);
}

// The outcome comes from the sbom=enable pair alone, the setting netatlas's chart installs: each line of private/app
// that one side lacks, named by the side that has it.
const differs = RECORDS.flatMap((list) => {
  const on = linesOf(runName('true', 'enable'), list, 'private');
  const off = linesOf(runName('false', 'enable'), list, 'private');
  return [...lacking(on, off).map((line) => `${list} secret=true: ${line}`), ...lacking(off, on).map((line) => `${list} secret=false: ${line}`)];
}).sort();
const outcome = differs.length === 0 ? 'same' : 'differs';

// The sbom=disable pair decides nothing. It records whether private/app still has a vulnerability manifest when both
// node SBOM generation and the value are off, the case Kubescape's own install notes warn about. When private/app has
// none there even with the value true, something other than the value kept Kubescape from the probe, and the pair
// measured nothing about the value.
const hasPrivateManifest = (secret) => linesOf(runName(secret, 'disable'), 'l1', 'private').length > 0;
const sbomDisablePrivateManifest = !hasPrivateManifest('true') ? 'not-measured' : hasPrivateManifest('false') ? 'kept' : 'lost';

const measured = { kubescape: version, run: `${server}/${repository}/actions/runs/${runId}`, outcome, differs, sbomDisablePrivateManifest };
writeFileSync(join(folder, 'measured.json'), `${JSON.stringify(measured, null, 2)}\n`);
console.log(`outcome: ${outcome}`);
