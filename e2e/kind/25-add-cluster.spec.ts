import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { signIn, signInFile } from '../sign-in';
import { ATLAS_A, ATLAS_B, forgetAddedClusters, restartNetatlas, SETUP_LABEL } from './global-setup';
import { canI, createToken, kubectl } from './kube';
import { fillSecret } from './secret';

// Both pastes carry a credential atlas-b accepts: kind's admin certificate and key, and a ServiceAccount's token. Neither
// may reach the report CI uploads, so nothing of this journey is recorded (a trace keeps each action's values; a
// screenshot or video could catch the box), the pastes go in through fillSecret, and every wait while one may sit in the
// box polls a plain value, never a locator, whose failure would carry an aria snapshot of the page and the box with it.
// The page snapshot Playwright adds to a failure is off for this run (playwright.kind.config.ts). Neither paste is
// written to disk: both are built in memory from kind's own kubeconfig and kubectl create token.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const ADDED = 'atlas-b-added';
const NONE = 'atlas-b-none';
const NONE_ACCOUNT = 'netatlas-e2e-none';

// What each wait may take at most: a setup ends within 60 s (design section 8), the restart within the rollout's
// timeout, the probe within the 120 s the brief gives it, and a cluster's first read after a start within the 90 s
// playwright.kind.config.ts allows it. The test's own limit is their sum and a minute for the pages and commands.
const SETUP_MS = 60_000;
const RESTART_S = 120;
const HEALTH_MS = 120_000;
const FIRST_READ_MS = 90_000;
test.describe.configure({ timeout: 2 * SETUP_MS + RESTART_S * 1000 + HEALTH_MS + FIRST_READ_MS + 60_000 });

// atlas-b holds the access release scripts/e2e/kubescape.sh installs, so the setup uses its Namespace, ServiceAccount,
// token Secret and reader role and binding as they are (they carry the chart's label, and its rules are this release's:
// no note), and creates only the writer role and its binding. Measured on atlas-b with kubectl -v=6: the two reviews
// answer 201 and a create of the Namespace that exists 409. Not measured: the reads 200, the creates 201 and the patch
// 200, Kubernetes's answers to those verbs.
const ADDED_STEPS = [
  'get Namespace kube-system: 200',
  'use Namespace netatlas-access: 409',
  'use ServiceAccount netatlas in netatlas-access: 200',
  'use Secret netatlas-token in netatlas-access: 200',
  'use ClusterRole netatlas-reader: 200',
  'use ClusterRoleBinding netatlas-reader: 200',
  'create ClusterRole netatlas-writer: 201',
  'create ClusterRoleBinding netatlas-writer: 201',
  'get Secret netatlas-token in netatlas-access: 200',
  'create SelfSubjectReview: 201',
  'create SelfSubjectAccessReview list pods: 201',
  'create SelfSubjectAccessReview get secrets: 201',
  'create SelfSubjectAccessReview list secrets: 201',
  'create SelfSubjectAccessReview watch secrets: 201',
  'create SelfSubjectAccessReview update networkpolicies: 201',
  'patch Secret netatlas-clusters in netatlas: 200',
];

/** A setup step's line as the page shows it: `<step>: <status>`. */
const STEP_LINE = /^(get|use|create|update|delete|patch) .+: \d{3}$/;

const REFUSED = `setup failed: the pasted kubeconfig may not get Namespace kube-system in ${NONE}. Paste one with cluster-admin, or the rights docs/clusters.md lists.`;

/** What the setup made in atlas-b, which removing atlas-b-added leaves there, as kubectl names them. */
const WRITER_OBJECTS = ['clusterrole.rbac.authorization.k8s.io/netatlas-writer', 'clusterrolebinding.rbac.authorization.k8s.io/netatlas-writer'];

const FORGOT = `netatlas forgot ${ADDED}. What it made there stays until someone with admin there runs:`;
// netatlas's name for the cluster is not the person's kubectl context for it, so the commands hold a placeholder, and
// the sentence between FORGOT and them says what goes in its place.
const OWN_CONTEXT = `Use your own kubectl context for ${ADDED} in place of <cluster>.`;
const REMOVAL_COMMANDS = [
  'kubectl --context <cluster> -n netatlas-access delete serviceaccount,secret -l app.kubernetes.io/managed-by=netatlas-setup',
  'kubectl --context <cluster> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup',
  '# Last, and only when no Helm release is left there (helm --kube-context <cluster> -n netatlas-access list prints none):',
  'kubectl --context <cluster> delete namespace -l app.kubernetes.io/managed-by=netatlas-setup',
];

/** atlas-b's API server at its address on the kind network, which atlas-a's pods reach, read as scripts/e2e/install.sh reads it. */
function atlasBServer(): string {
  const address = execFileSync('docker', ['inspect', '-f', '{{(index .NetworkSettings.Networks "kind").IPAddress}}', 'atlas-b-control-plane'], { encoding: 'utf8' }).trim();
  return `https://${address}:6443`;
}

/** kind's own kubeconfig of atlas-b, whose server is its port on this machine, which no pod reaches. */
const kindKubeconfig = (): string => execFileSync('kind', ['get', 'kubeconfig', '--name', 'atlas-b'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** kind's admin kubeconfig of atlas-b with its server set to `server`. */
function adminKubeconfig(server: string): string {
  const lines = kindKubeconfig().split('\n');
  const servers = lines.filter((line) => /^\s+server: /.test(line)).length;
  if (servers !== 1) throw new Error(`kind's kubeconfig of atlas-b has ${servers} server lines, not 1`);
  return lines.map((line) => line.replace(/^(\s+server: ).*$/, `$1${server}`)).join('\n');
}

/** A kubeconfig of atlas-b at `server`, with atlas-b's CA, whose user holds only `token`. */
function tokenKubeconfig(server: string, token: string): string {
  const ca = /^\s+certificate-authority-data: (\S+)$/m.exec(kindKubeconfig())?.[1];
  if (ca === undefined) throw new Error("kind's kubeconfig of atlas-b holds no certificate-authority-data");
  return [
    'apiVersion: v1',
    'kind: Config',
    `current-context: ${NONE_ACCOUNT}`,
    'contexts:',
    `- name: ${NONE_ACCOUNT}`,
    '  context:',
    '    cluster: atlas-b',
    `    user: ${NONE_ACCOUNT}`,
    'clusters:',
    '- name: atlas-b',
    '  cluster:',
    `    server: ${server}`,
    `    certificate-authority-data: ${ca}`,
    'users:',
    `- name: ${NONE_ACCOUNT}`,
    '  user:',
    `    token: ${token}`,
    '',
  ].join('\n');
}

/** Opens the form, names the cluster, pastes `kubeconfig` and sets it up. */
async function paste(page: Page, name: string, kubeconfig: string): Promise<void> {
  await page.goto('/clusters/add');
  const setUp = page.getByRole('button', { name: 'Set up', exact: true });
  // Checked before the paste, while the page holds nothing secret: the form runs in the browser, which sends a paste
  // only where it sends a password, as on http://localhost.
  await expect(setUp).toBeEnabled();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await fillSecret(page.getByLabel('Kubeconfig', { exact: true }), kubeconfig);
  await setUp.click();
}

/** Whether `text` is on the page, as a boolean, so a failing wait prints no part of a paste. */
const shows = async (page: Page, text: string): Promise<boolean> => (await page.getByText(text, { exact: true }).filter({ visible: true }).count()) > 0;

/** The setup's step lines the page shows, in order. */
async function stepLines(page: Page): Promise<string[]> {
  return (await page.getByRole('listitem').allTextContents()).map((text) => text.trim()).filter((text) => STEP_LINE.test(text));
}

/** The objects in atlas-b that carry the setup's label, as kubectl names them, sorted. */
const madeBySetup = (): string[] =>
  kubectl(ATLAS_B, 'get', 'namespace,serviceaccount,secret,clusterrole,clusterrolebinding', '--all-namespaces', '--selector', SETUP_LABEL, '--output', 'name')
    .split('\n')
    .filter(Boolean)
    .sort();

/** The status of netatlas's probe, or 0 while nothing answers, as between two pods, when the port-forward has no pod to reach. */
const health = (page: Page): Promise<number> =>
  page.request.get('/api/health').then(
    (answer) => answer.status(),
    () => 0,
  );

/** The sentence a removal shows and the lines after it, as the page lays them out; none before the sentence shows. */
async function removalShown(page: Page): Promise<string[]> {
  const lines = (await page.locator('body').innerText())
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const at = lines.indexOf(FORGOT);
  return at === -1 ? [] : lines.slice(at, at + 2 + REMOVAL_COMMANDS.length);
}

/**
 * Runs one of the removal commands as someone with admin in atlas-b: the command as the page shows it, with kind's
 * context of atlas-b in place of <cluster>, as the page's sentence says.
 */
function runAsAdmin(command: string): void {
  const [program, flag, context, ...args] = command.split(' ');
  if (program !== 'kubectl' || flag !== '--context' || context !== '<cluster>') throw new Error(`not a kubectl command with the placeholder <cluster>: ${command}`);
  execFileSync('kubectl', ['--context', ATLAS_B, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Whether netatlas may read atlas-b-added now, so that a run stopped before Remove makes it forget the cluster. */
let readsAdded = false;

// Pass or fail, the battery ends as it began. When the journey fails between the setup and Remove, this asks netatlas to
// forget atlas-b-added, as Remove does, so that journey 99 and the next run's overview find two clusters; then the
// records, what the setup made in atlas-b and netatlas-e2e-none go (forgetAddedClusters, which global-setup.ts runs for
// a killed run). When that DELETE does not answer 204, the running server may still read atlas-b-added, so netatlas is
// restarted once its record is gone, as global-setup.ts restarts it, and signed in to again for the journeys after
// this one, since a restart ends every session.
/** Restarts netatlas, waits for its probe, and signs in again, saving the session the journeys after this one start with. */
async function restartAndSignIn(page: Page): Promise<void> {
  const healthUrl = test.info().config.webServer?.url;
  if (healthUrl === undefined) throw new Error('this Playwright config starts no web server whose probe the restart could wait for');
  // The restart and the sign-in after it get their own limits, beyond what the journey had.
  test.info().setTimeout(test.info().timeout + RESTART_S * 1000 + HEALTH_MS + 60_000);
  await restartNetatlas(healthUrl);
  await signIn(page, signInFile('passwordFile'));
  await expect(page.getByRole('heading', { name: 'Overview', level: 1, exact: true })).toBeVisible();
  await page.context().storageState({ path: signInFile('sessionFile') });
}

test.afterEach(async ({ page }) => {
  const asked = readsAdded;
  readsAdded = false;
  // 0 when the DELETE got no answer at all.
  const removal = asked
    ? await page.request.delete(`/api/clusters/${ADDED}`).then(
        (answer) => answer.status(),
        () => 0,
      )
    : 204;
  // The restart runs even when forgetting fails part way, so the server never keeps reading a cluster it was asked to
  // forget.
  try {
    forgetAddedClusters();
  } finally {
    if (removal !== 204) await restartAndSignIn(page);
  }
});

test('a cluster added by pasting its kubeconfig is set up, read again after a restart, and removed with the commands it leaves', async ({ page }) => {
  const server = atlasBServer();

  await test.step("pasting kind's kubeconfig of atlas-b sets it up as atlas-b-added, showing each step", async () => {
    await paste(page, ADDED, adminKubeconfig(server));
    readsAdded = true;
    await expect.poll(() => shows(page, 'set up'), { timeout: SETUP_MS }).toBe(true);
    expect(await stepLines(page)).toStrictEqual(ADDED_STEPS);
  });

  await test.step("netatlas's account in atlas-b may read pods and write NetworkPolicies, never read Secrets or delete a policy", () => {
    const asNetatlas = ['--as', 'system:serviceaccount:netatlas-access:netatlas'];
    expect([
      canI(ATLAS_B, 'list', 'pods', ...asNetatlas),
      canI(ATLAS_B, 'get', 'secrets', ...asNetatlas),
      canI(ATLAS_B, 'update', 'networkpolicies', ...asNetatlas),
      canI(ATLAS_B, 'delete', 'networkpolicies', ...asNetatlas),
    ]).toStrictEqual(['yes', 'no', 'yes', 'no']);
  });

  await test.step('after a restart netatlas reads atlas-b-added again from its record', async () => {
    kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'restart', 'deployment/netatlas');
    kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'status', 'deployment/netatlas', `--timeout=${RESTART_S}s`);
    await expect.poll(() => health(page), { timeout: HEALTH_MS }).toBe(200);
    // A restart ends every session: the journeys after this one start with the session saved here.
    await signIn(page, signInFile('passwordFile'));
    await expect(page.getByRole('heading', { name: 'Overview', level: 1, exact: true })).toBeVisible();
    await page.context().storageState({ path: signInFile('sessionFile') });
    await expect(page.getByRole('row', { name: /^atlas-b-added / }).getByRole('cell', { name: '1.37', exact: true })).toBeVisible({ timeout: FIRST_READ_MS });
  });

  // On a phone's width the overview lists atlas-b-added, with its Remove, and the page is no wider than the window, so
  // nothing of it is reached only by scrolling sideways.
  await test.step('at 390 px wide, the overview is no wider than its window while atlas-b-added is listed', async () => {
    const before = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    // The row's name is its cells' text, and a narrow table may show fewer cells after the cluster's name.
    await expect(page.getByRole('row', { name: /^atlas-b-added( |$)/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])).toStrictEqual([390, 390]);
    if (before !== null) await page.setViewportSize(before);
  });

  await test.step('a paste whose account may do nothing in atlas-b stops at the first read and changes nothing there', async () => {
    kubectl(ATLAS_B, '--namespace', 'default', 'create', 'serviceaccount', NONE_ACCOUNT);
    const before = madeBySetup();
    await paste(page, NONE, tokenKubeconfig(server, createToken(ATLAS_B, 'default', NONE_ACCOUNT, '10m')));
    await expect.poll(() => shows(page, REFUSED), { timeout: SETUP_MS }).toBe(true);
    expect({ before, after: madeBySetup() }).toStrictEqual({ before: WRITER_OBJECTS, after: WRITER_OBJECTS });
  });

  await test.step('Remove forgets atlas-b-added and shows the commands that remove what netatlas made there', async () => {
    await page.goto('/');
    const row = page.getByRole('row', { name: /^atlas-b-added / });
    // Each row's Remove names its cluster to a screen reader, as the button shows Remove beside the cluster's name.
    await row.getByRole('button', { name: `Remove ${ADDED}`, exact: true }).click();
    // Remove asks first, in the page, naming the cluster; the dialog's own Remove removes it.
    const ask = page.getByRole('dialog', { name: `Remove ${ADDED}?`, exact: true });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => removalShown(page)).toStrictEqual([FORGOT, OWN_CONTEXT, ...REMOVAL_COMMANDS]);
    readsAdded = false;
    await expect(row).toHaveCount(0);
    expect(madeBySetup()).toStrictEqual(WRITER_OBJECTS);
  });

  await test.step('the commands remove what netatlas made in atlas-b and leave the access release', async () => {
    // The last command is for a cluster where no Helm release is left, as the line before it says; atlas-b keeps the
    // access release that its entry in values reads with, so a person stops after the first two, as this journey does.
    for (const command of REMOVAL_COMMANDS.slice(0, 2)) runAsAdmin(command);
    expect(madeBySetup()).toStrictEqual([]);
    expect(
      kubectl(ATLAS_B, '--namespace', 'netatlas-access', 'get', 'serviceaccount/netatlas', 'secret/netatlas-token', 'clusterrole/netatlas-reader', 'clusterrolebinding/netatlas-reader', '--output', 'name')
        .split('\n')
        .filter(Boolean),
    ).toStrictEqual(['serviceaccount/netatlas', 'secret/netatlas-token', 'clusterrole.rbac.authorization.k8s.io/netatlas-reader', 'clusterrolebinding.rbac.authorization.k8s.io/netatlas-reader']);
  });
});

// The overview always has one way to the form: while netatlas reads more than its own cluster, as on this battery
// (atlas-a and atlas-b are listed), the first screen's ask is not shown and the Clusters section carries the link. The
// form's token box is a password field, as the editor's token field is.
test('the overview leads to the form to add a cluster, whose token box is a password field', async ({ page }) => {
  await page.goto('/');
  const addCluster = page.getByRole('link', { name: 'Add cluster', exact: true });
  await expect(addCluster).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Clusters' }).getByRole('link', { name: 'Add cluster', exact: true })).toHaveCount(1);
  await addCluster.click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/clusters/add');
  await expect(page.getByLabel('Token (only when the kubeconfig runs a program to sign in)', { exact: true })).toHaveAttribute('type', 'password');
});
