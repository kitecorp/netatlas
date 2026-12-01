import { execFileSync, spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canI, kubectl } from '../../e2e/kind/kube';
import { fetchKubescapeChartFirst } from '../kubescape-chart';

// The battery installs netatlas with a password it sets, so it never walks the path a person walks: the chart's defaults
// first, a value later. This file installs a second release, fresh, in a namespace of its own in atlas-a, as a person
// installs it, with no password given, and upgrades it as a person would. Its rows run in order on that one release.
// The made password is read at run time and compared only by equality, so no test name, assertion message or log line
// holds it; helm's errors are shown with every password replaced (redacted).

const root = fileURLToPath(new URL('../../', import.meta.url));
const ATLAS_A = 'kind-atlas-a';
const RELEASE = 'fresh';
const NAMESPACE = 'netatlas-fresh';
const ACCOUNT = `system:serviceaccount:${NAMESPACE}:${RELEASE}`;
/** The pod in atlas-a's default that calls netatlas from another namespace, as any pod of the cluster could. */
const CALLER = 'fresh-caller';
const SIGN_IN_FROM_DEFAULT = `http://${RELEASE}.${NAMESPACE}.svc/sign-in`;

/** The battery's image, which scripts/e2e/install.sh built from the working tree and loaded into atlas-a. */
const IMAGE = ['--set', 'image.repository=netatlas', '--set', 'image.tag=e2e', '--set', 'image.pullPolicy=Never'];
/** A person's values: mode viewer, Kubescape off, and no password, so netatlas makes one. */
const VIEWER = ['--set', 'mode=viewer', '--set', 'kubescape-operator.enabled=false', ...IMAGE];
/**
 * The upgrades keep the chart's default NetworkPolicy, which the install turned off, and change a pod annotation, as a new
 * chart or image version changes the pod: an upgrade that changes only the NetworkPolicy starts no new pod, and only a
 * new pod could make a second password.
 */
const UPGRADE = [...VIEWER, '--set-string', 'podAnnotations.upgraded=true'];

/** The sentence and the link of the first screen, as React renders them: the link right after the sentence. */
const ADD_FIRST = /<p>Add a cluster: paste a kubeconfig for it\. netatlas uses it once and keeps only its own access\.<\/p><a [^>]*href="\/clusters\/add"/;

/** The passwords this run knows, so that helm's errors can be shown without them. */
const passwords: string[] = [];
const redacted = (text: string) => passwords.reduce((shown, password) => shown.replaceAll(password, '<password>'), text);

/** helm against atlas-a in fresh's namespace, read as its exit status and its output. */
function helm(...args: string[]) {
  const run = spawnSync('helm', [...args, '--kube-context', ATLAS_A, '--namespace', NAMESPACE], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** helm upgrade of fresh with `values`, waiting until the new pod is ready. */
const upgrade = (...values: string[]) => helm('upgrade', RELEASE, 'charts/netatlas', ...values, '--wait', '--timeout', '300s');

/**
 * The made password, read with the command fresh's notes print. The notes name no context, so atlas-a's is added after
 * kubectl; the rest runs as printed. Its error shows kubectl's stderr only: stdout would be the password.
 */
function readMadePassword(): string {
  const notes = helm('get', 'notes', RELEASE);
  const command = /The password: (kubectl .*)$/m.exec(notes.stdout)?.[1];
  if (command === undefined) throw new Error(`fresh's notes print no command that reads the password:\n${notes.stdout}${notes.stderr}`);
  const run = spawnSync('bash', ['-o', 'pipefail', '-c', command.replace(/^kubectl /, `kubectl --context ${ATLAS_A} `)], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`the notes' command failed: ${run.stderr}`);
  return run.stdout;
}

/** The name of fresh's one pod: with Recreate, the old pod is gone before a new one starts. */
const podName = () => kubectl(ATLAS_A, '--namespace', NAMESPACE, 'get', 'pods', '--selector', `app.kubernetes.io/instance=${RELEASE}`, '--output', 'jsonpath={.items[*].metadata.name}');

/** The Secrets that may hold fresh's password or its added clusters, as `secret/<name>` lines, those absent left out. */
const freshSecrets = () =>
  kubectl(ATLAS_A, '--namespace', NAMESPACE, 'get', 'secret', `${RELEASE}-clusters`, `${RELEASE}-login`, `${RELEASE}-login-values`, '--ignore-not-found', '--output', 'name');

/**
 * What the pod in default gets from `url`, as [HTTP status, why there was none]: fortio curl with a 5 s connection and
 * read timeout (-timeout, from fortio 1.76.0's own help). Measured with that fortio: a 2xx prints its status line on
 * stderr and exits 0; any other answer exits 1 with the log line "Error status <n>", and no connection made gives
 * "Error status -1" after an "Unable to connect" line whose err ends with the reason, "i/o timeout" when nothing
 * answered in time.
 */
function fromDefault(url: string): [number, string] {
  const run = spawnSync('kubectl', ['--context', ATLAS_A, '--namespace', 'default', 'exec', CALLER, '--', 'fortio', 'curl', '-timeout', '5s', url], { encoding: 'utf8' });
  const status = /^HTTP\/1\.1 (\d{3})/m.exec(run.stderr)?.[1] ?? /"msg":"Error status (-?\d+)"/.exec(run.stderr)?.[1];
  if (status === undefined) throw new Error(`fortio curl gave no status: ${run.stderr}`);
  return [Number(status), /"msg":"Unable to connect".*"err":"[^"]*: ([^"]+)"/.exec(run.stderr)?.[1] ?? ''];
}

/** FORTIO_IMAGE, read from scripts/e2e/images.sh, the one place it is written, which the battery's pods run. */
const fortioImage = () => execFileSync('bash', ['-c', 'source scripts/e2e/images.sh && printf %s "$FORTIO_IMAGE"'], { cwd: root, encoding: 'utf8' });

interface Forward {
  url: string;
  kubectl: ChildProcessByStdio<null, Readable, Readable>;
}

/**
 * kubectl port-forward to svc/fresh on a local port kubectl picks, never the battery's 3000; resolves once kubectl
 * prints the port. A port-forward reaches one pod and ends with it, so each upgrade opens a new one.
 */
function openForward(): Promise<Forward> {
  const child = spawn('kubectl', ['--context', ATLAS_A, '--namespace', NAMESPACE, 'port-forward', `svc/${RELEASE}`, ':80'], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let printed = '';
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => {
      printed += chunk.toString();
      const port = /Forwarding from 127\.0\.0\.1:(\d+)/.exec(printed)?.[1];
      if (port !== undefined) resolve({ url: `http://localhost:${port}`, kubectl: child });
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errors += chunk.toString();
    });
    child.on('exit', (code) => reject(new Error(`kubectl port-forward ended with ${code}: ${errors}`)));
  });
}

let forward: Forward | undefined;

/** Ends the port-forward, if one runs, and waits for kubectl to exit. */
async function closeForward(): Promise<void> {
  const open = forward;
  forward = undefined;
  if (open === undefined || open.kubectl.exitCode !== null || open.kubectl.signalCode !== null) return;
  const exited = new Promise((resolve) => open.kubectl.once('exit', resolve));
  open.kubectl.kill();
  await exited;
}

async function reopenForward(): Promise<void> {
  await closeForward();
  forward = await openForward();
}

const through = (path: string) => {
  if (forward === undefined) throw new Error('no port-forward to fresh is open');
  return `${forward.url}${path}`;
};

/** POST /api/session as admin through the port-forward, read as its status and the session cookie it sets. */
async function signIn(password: string): Promise<{ status: number; cookie: string }> {
  const answer = await fetch(through('/api/session'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password }) });
  await answer.arrayBuffer();
  const cookie = answer.headers.getSetCookie().find((line) => line.startsWith('netatlas-session='))?.split(';')[0] ?? '';
  return { status: answer.status, cookie };
}

/** A request through the port-forward, read as its status and its text; redirects are not followed. */
async function request(path: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  const answer = await fetch(through(path), { ...init, redirect: 'manual' });
  return { status: answer.status, text: await answer.text() };
}

/** Removes fresh, its namespace and the pod in default: what this file makes, also when an earlier run stopped before its afterAll. */
function removeFresh(): void {
  // Before the namespace: helm keeps the release there, and the release names fresh's cluster-wide role and binding.
  helm('uninstall', RELEASE, '--ignore-not-found');
  kubectl(ATLAS_A, 'delete', 'namespace', NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
  kubectl(ATLAS_A, '--namespace', 'default', 'delete', 'pod', CALLER, '--ignore-not-found', '--wait=true', '--timeout=120s');
}

let folder = '';
let made = '';
let cookie = '';

fetchKubescapeChartFirst();

beforeAll(async () => {
  removeFresh();
  folder = mkdtempSync(join(tmpdir(), 'netatlas-fresh-'));
  const install = helm('install', RELEASE, 'charts/netatlas', '--create-namespace', ...VIEWER, '--set', 'networkPolicy.enabled=false', '--wait', '--timeout', '300s');
  if (install.status !== 0) throw new Error(`helm install fresh failed: ${install.stderr}`);
  // fortio's server keeps the pod running, so each row execs a fortio curl in it.
  kubectl(ATLAS_A, '--namespace', 'default', 'run', CALLER, `--image=${fortioImage()}`, '--restart=Never', '--', 'server');
  kubectl(ATLAS_A, '--namespace', 'default', 'wait', '--for=condition=Ready', `pod/${CALLER}`, '--timeout=120s');
  forward = await openForward();
}, 600_000);

afterAll(async () => {
  await closeForward();
  removeFresh();
  if (folder !== '') rmSync(folder, { recursive: true, force: true });
}, 300_000);

describe('a fresh install in atlas-a, with no password given', () => {
  it("makes a password that the notes' command reads, and signs in with it", async () => {
    // netatlas patches the password in as it starts, which the pod's readiness does not wait for.
    made = await vi.waitFor(
      () => {
        const read = readMadePassword();
        if (read === '') throw new Error(`${RELEASE}-login holds no password yet`);
        return read;
      },
      { timeout: 60_000, interval: 500 },
    );
    passwords.push(made);
    const signedIn = await signIn(made);
    cookie = signedIn.cookie;

    expect([made.length, signedIn.status]).toStrictEqual([24, 204]);
  });

  // fresh reads only its own cluster, so its overview is the first screen.
  it('shows a first screen that asks to add a cluster', async () => {
    const overview = await request('/', { headers: { cookie } });

    expect([overview.status, ADD_FIRST.test(overview.text)]).toStrictEqual([200, true]);
  });

  // The rights the API server gives fresh's account: patch on its two Secrets by name and no other Secret right, and in
  // mode viewer no write on NetworkPolicies in any namespace.
  const rights: [string[], string][] = [
    [['patch', `secrets/${RELEASE}-clusters`, '--namespace', NAMESPACE], 'yes'],
    [['patch', `secrets/${RELEASE}-login`, '--namespace', NAMESPACE], 'yes'],
    [['get', 'secrets', '--namespace', NAMESPACE], 'no'],
    [['list', 'secrets', '--namespace', NAMESPACE], 'no'],
    [['create', 'secrets', '--namespace', NAMESPACE], 'no'],
    [['patch', 'secrets/other', '--namespace', NAMESPACE], 'no'],
    [['update', 'networkpolicies', '--all-namespaces'], 'no'],
    [['create', 'networkpolicies', '--all-namespaces'], 'no'],
  ];
  for (const [args, expected] of rights) {
    it(`answers ${expected} to kubectl auth can-i ${args.join(' ')} for its account`, () => {
      expect(canI(ATLAS_A, ...args, '--as', ACCOUNT)).toBe(expected);
    });
  }

  // The known hit of the NetworkPolicy rows: with the policy off, a pod of another namespace reaches the sign-in page.
  // Polled, because kube-proxy programs a new Service's address after the pod is ready.
  it('answers a pod in another namespace while the NetworkPolicy is off', async () => {
    await expect.poll(() => fromDefault(SIGN_IN_FROM_DEFAULT), { timeout: 60_000, interval: 1_000 }).toStrictEqual([200, '']);
  });

  it("keeps the made password across helm upgrade, which turns the chart's NetworkPolicy on and starts a new pod", async () => {
    const before = podName();
    const upgraded = upgrade(...UPGRADE);
    // First, so a refused upgrade shows helm's own error rather than the port-forward's to a pod it left half rolled.
    expect([upgraded.status, redacted(upgraded.stderr)]).toStrictEqual([0, '']);
    await reopenForward();
    // The new pod patches a password in, if it makes one, before its server answers: start() sends the patch before
    // Next.js serves, and helm waited for the pod's readiness probe.
    const again = readMadePassword();
    const signedIn = await signIn(made);
    cookie = signedIn.cookie;

    expect([podName() !== before, again === made, signedIn.status]).toStrictEqual([true, true, 204]);
  });

  // Polled, because the cluster's NetworkPolicy enforcer (kindnet's kube-network-policies in atlas-a) acts on a new
  // policy after the API server holds it; each try that gets no answer takes the 5 s of fortio's timeout.
  it('answers no pod in another namespace once the NetworkPolicy is on', async () => {
    await expect.poll(() => fromDefault(SIGN_IN_FROM_DEFAULT), { timeout: 60_000, interval: 1_000 }).toStrictEqual([-1, 'i/o timeout']);
  });

  it('still answers through a port-forward with the NetworkPolicy on', async () => {
    expect((await request('/sign-in')).status).toBe(200);
  });

  it("refuses Apply with netatlas's account in mode viewer", async () => {
    const applied = await request('/api/clusters/local/namespaces/default/networkpolicies/fresh-test', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ as: 'netatlas', resourceVersion: '1', spec: { podSelector: {} } }),
    });

    expect([applied.status, JSON.parse(applied.text)]).toStrictEqual([403, { message: 'This netatlas is installed in mode viewer: Apply takes your own token.' }]);
  });

  // A password set later in values goes into a Secret of its own: the made one is in a field netatlas wrote, which Helm,
  // applying server side, may not write.
  it('moves from the made password to one set in values with helm upgrade', async () => {
    const given = randomBytes(18).toString('base64url');
    passwords.push(given);
    const file = join(folder, 'password');
    writeFileSync(file, given, { mode: 0o600 });
    const upgraded = upgrade(...UPGRADE, '--set-file', `login.password=${file}`);
    expect([upgraded.status, redacted(upgraded.stderr)]).toStrictEqual([0, '']);
    await reopenForward();
    const secrets = freshSecrets();
    const withGiven = await signIn(given);
    const withMade = await signIn(made);

    expect([secrets, withGiven.status, withMade.status]).toStrictEqual([`secret/${RELEASE}-clusters\nsecret/${RELEASE}-login-values\n`, 204, 401]);
  });

  // The rows before it removed fresh-login already, so the row names each Secret the release holds now, and that they
  // were there before helm uninstall.
  it('removes its Secrets with helm uninstall', async () => {
    const before = freshSecrets();
    const uninstalled = helm('uninstall', RELEASE);

    expect([before, uninstalled.status, redacted(uninstalled.stderr)]).toStrictEqual([`secret/${RELEASE}-clusters\nsecret/${RELEASE}-login-values\n`, 0, '']);
    await expect.poll(freshSecrets, { timeout: 60_000, interval: 500 }).toBe('');
  });
});
