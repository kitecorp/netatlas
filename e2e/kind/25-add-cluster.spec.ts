import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { signIn, signInFile } from '../sign-in';
import { ATLAS_A, ATLAS_B, ATLAS_B_SETUP_LINES, atlasBRecordTimes, forgetAddedClusters, restartNetatlas, SETUP_LABEL } from './global-setup';
import { canI, createToken, helm, kubectl } from './kube';
import {
  adminKubeconfig,
  atlasBServer,
  expectNetatlasMayUpdatePolicies,
  NETATLAS_IN_ATLAS_B,
  OWN_TOKEN_STEPS,
  pasteAndSetUp,
  RBAC_MS,
  setupLines,
  shows,
  stepLines,
  tokenKubeconfig,
} from './paste';

// The pastes carry a credential atlas-b accepts: kind's admin certificate and key, and ServiceAccounts' tokens. None may
// reach the report CI uploads, so nothing of this journey is recorded (a trace keeps each action's values; a screenshot
// or video could catch the box), the pastes go in through fillSecret, and every wait while one may sit in the box polls
// a plain value, never a locator, whose failure would carry an aria snapshot of the page and the box with it. The page
// snapshot Playwright adds to a failure is off for this run (playwright.kind.config.ts). No paste is written to disk:
// each is built in memory from kind's own kubeconfig and kubectl create token.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const ADDED = 'atlas-b-added';
const NONE = 'atlas-b-none';
const OWN = 'atlas-b-own';
const NONE_ACCOUNT = 'netatlas-e2e-none';

// What each wait may take at most: a setup ends within its own 60 s, the restart within the rollout's timeout, the probe
// within 120 s, a cluster's first read after a start within the 90 s playwright.kind.config.ts allows it, and RBAC
// within RBAC_MS of a binding put back, here and in the clean-up after the test. The test's own limit is their sum, for
// three setups and two clusters read after the restart, and a minute for the pages and commands.
const SETUP_MS = 60_000;
const RESTART_S = 120;
const HEALTH_MS = 120_000;
const FIRST_READ_MS = 90_000;
test.describe.configure({ timeout: 3 * SETUP_MS + RESTART_S * 1000 + HEALTH_MS + 2 * FIRST_READ_MS + 2 * RBAC_MS + 60_000 });
/** How long helm waits for an upgrade of atlas-b's access release (its --timeout), and so how long one may take. */
const UPGRADE_MINUTES = 5;
const UPGRADE_MS = UPGRADE_MINUTES * 60_000;

// Global setup adds atlas-b from kind's admin kubeconfig. atlas-b holds the access release scripts/e2e/kubescape.sh
// installs with access.writer=true, so that setup uses its Namespace, ServiceAccount, renew Role and binding, reader role
// and binding, the Role and binding in Kubescape's namespace that let netatlas read the node agent's log, and writer role
// and binding as they are (they carry the chart's label, and its rules are this release's: no note), finds no token
// Secret, and makes nothing. Beside a release the setup makes nothing, so it does not ask whether Kubescape's namespace is
// there. Measured on atlas-b with kubectl -v=6: a SelfSubjectReview and a
// SelfSubjectAccessReview answer 201, and a create of the Namespace that exists 409. Not measured: the reads 200 and
// 404, the TokenRequest 201 and the patch 200, Kubernetes's answers to those verbs.
const GLOBAL_SETUP_STEPS = [
  'get Namespace kube-system: 200',
  'create SelfSubjectReview for the pasted login: 201',
  'use Namespace netatlas-access: 409',
  'use ServiceAccount netatlas in netatlas-access: 200',
  'use Role netatlas-renew in netatlas-access: 200',
  'use RoleBinding netatlas-renew in netatlas-access: 200',
  'use ClusterRole netatlas-reader: 200',
  'use ClusterRoleBinding netatlas-reader: 200',
  'use Role netatlas-logs in kubescape: 200',
  'use RoleBinding netatlas-logs in kubescape: 200',
  'use ClusterRole netatlas-writer: 200',
  'use ClusterRoleBinding netatlas-writer: 200',
  'get Secret netatlas-token in netatlas-access: 404',
  'create token of ServiceAccount netatlas in netatlas-access: 201',
  'create SelfSubjectReview: 201',
  'create SelfSubjectAccessReview list pods: 201',
  'create SelfSubjectAccessReview get secrets: 201',
  'create SelfSubjectAccessReview list secrets: 201',
  'create SelfSubjectAccessReview watch secrets: 201',
  'create SelfSubjectAccessReview create serviceaccounts/token netatlas in netatlas-access: 201',
  'create SelfSubjectAccessReview create serviceaccounts/token: 201',
  'create SelfSubjectAccessReview update networkpolicies: 201',
  'patch Secret netatlas-clusters in netatlas: 200',
];

// The same paste for atlas-b-added finds the same objects of atlas-b's access release, the writer role and binding among
// them, and uses each as global setup's setup did, so it shows the same lines.
const ADDED_STEPS = GLOBAL_SETUP_STEPS;

// A paste of kind's admin kubeconfig for atlas-b-added in writer, while atlas-b's access release has no writer role: the
// setup uses the seven objects the release made, makes no writer role beside them, and goes on past the update check,
// which the account fails, with the note the page lists in its place.
const WITHOUT_WRITER_LINES = [
  'get Namespace kube-system: 200',
  'create SelfSubjectReview for the pasted login: 201',
  'use Namespace netatlas-access: 409',
  'use ServiceAccount netatlas in netatlas-access: 200',
  'use Role netatlas-renew in netatlas-access: 200',
  'use RoleBinding netatlas-renew in netatlas-access: 200',
  'use ClusterRole netatlas-reader: 200',
  'use ClusterRoleBinding netatlas-reader: 200',
  'use Role netatlas-logs in kubescape: 200',
  'use RoleBinding netatlas-logs in kubescape: 200',
  'get Secret netatlas-token in netatlas-access: 404',
  'create token of ServiceAccount netatlas in netatlas-access: 201',
  'create SelfSubjectReview: 201',
  'create SelfSubjectAccessReview list pods: 201',
  'create SelfSubjectAccessReview get secrets: 201',
  'create SelfSubjectAccessReview list secrets: 201',
  'create SelfSubjectAccessReview watch secrets: 201',
  'create SelfSubjectAccessReview create serviceaccounts/token netatlas in netatlas-access: 201',
  'create SelfSubjectAccessReview create serviceaccounts/token: 201',
  'create SelfSubjectAccessReview update networkpolicies: 201',
  'upgrade the access release in atlas-b-added with --set access.writer=true, so that netatlas may apply NetworkPolicies there with its own account',
  'patch Secret netatlas-clusters in netatlas: 200',
];

const REFUSED = `setup failed: the pasted kubeconfig may not get Namespace kube-system in ${NONE}. Paste one with cluster-admin, or the rights docs/clusters.md lists.`;

/** atlas-b's writer role and binding, as kubectl names them: its access release makes them with access.writer=true. */
const WRITER_OBJECTS = ['clusterrole.rbac.authorization.k8s.io/netatlas-writer', 'clusterrolebinding.rbac.authorization.k8s.io/netatlas-writer'];

const FORGOT = `netatlas forgot ${ADDED}. What it made there stays until someone with admin there runs:`;
// netatlas's name for the cluster is not the person's kubectl context for it, so the commands hold a placeholder, and
// the sentence between FORGOT and them says what goes in its place.
const OWN_CONTEXT = `Use your own kubectl context for ${ADDED} in place of <cluster>.`;
const REMOVAL_COMMANDS = [
  'kubectl --context <cluster> -n netatlas-access delete serviceaccount,role,rolebinding,secret -l app.kubernetes.io/managed-by=netatlas-setup',
  'kubectl --context <cluster> -n kubescape delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup',
  'kubectl --context <cluster> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup',
  '# Last, and only when no Helm release is left there (helm --kube-context <cluster> -n netatlas-access list prints none):',
  'kubectl --context <cluster> delete namespace -l app.kubernetes.io/managed-by=netatlas-setup',
];

/** Opens the form, names the cluster, pastes `kubeconfig` and sets it up. */
async function paste(page: Page, name: string, kubeconfig: string): Promise<void> {
  await page.goto('/clusters/add');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await pasteAndSetUp(page, kubeconfig);
}

/** The objects in atlas-b that carry the setup's label, as kubectl names them, sorted. */
const madeBySetup = (): string[] =>
  kubectl(ATLAS_B, 'get', 'namespace,serviceaccount,role,rolebinding,secret,clusterrole,clusterrolebinding', '--all-namespaces', '--selector', SETUP_LABEL, '--output', 'name')
    .split('\n')
    .filter(Boolean)
    .sort();

/** The status of netatlas's probe, or 0 while nothing answers, as between two pods, when the port-forward has no pod to reach. */
const health = (page: Page): Promise<number> =>
  page.request.get('/api/health').then(
    (answer) => answer.status(),
    () => 0,
  );

/**
 * Asks netatlas to forget `cluster`, as Remove does: the answer's status, 204 once it did, or 0 when the DELETE got no
 * answer at all. A failed request is not thrown: Playwright's message would list the request's headers, the session's
 * cookie among them.
 */
const removal = (page: Page, cluster: string): Promise<number> =>
  page.request.delete(`/api/clusters/${cluster}`).then(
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

/** The clusters this journey set up that netatlas may read now, so that a run stopped before their removal makes it forget them. */
const reading = new Set<string>();

/**
 * Upgrades atlas-b's access release from this repository's chart, keeping the values it has and setting access.writer
 * to `writer`, and waits up to UPGRADE_MINUTES for its objects.
 */
const upgradeAtlasBRelease = (writer: 'true' | 'false') =>
  helm(ATLAS_B, 'upgrade', 'netatlas', 'charts/netatlas', '--namespace', 'netatlas-access', '--reset-then-reuse-values', '--set', `access.writer=${writer}`, '--wait', '--timeout', `${UPGRADE_MINUTES}m`);

/** Which of atlas-b's writer role and binding are there, as kubectl names them. */
const writerObjectsThere = (): string[] =>
  kubectl(ATLAS_B, 'get', 'clusterrole/netatlas-writer', 'clusterrolebinding/netatlas-writer', '--ignore-not-found', '--output', 'name')
    .split('\n')
    .filter(Boolean);

/**
 * Upgrades atlas-b's access release with access.writer=true again when its writer role or binding is missing, as the test
 * of the upgrade leaves it when it stops between its two upgrades, then waits until netatlas's account may write there
 * again: global setup's record of atlas-b and the journeys after this one apply with that account.
 */
async function giveAtlasBTheWriterRoleBack(): Promise<void> {
  if (JSON.stringify(writerObjectsThere()) === JSON.stringify(WRITER_OBJECTS)) return;
  // The upgrade and RBAC's answer to it get their own limits, beyond what the test had.
  test.info().setTimeout(test.info().timeout + UPGRADE_MS + RBAC_MS);
  const upgraded = upgradeAtlasBRelease('true');
  if (upgraded.status !== 0) throw new Error(`the upgrade of atlas-b's access release with access.writer=true exited ${upgraded.status}: ${upgraded.stderr}`);
  await expectNetatlasMayUpdatePolicies('yes');
}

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

// Pass or fail, the battery ends as it began. When the journey fails while netatlas may still read a cluster it set up,
// this asks netatlas to forget it, as Remove does, so that the journeys after this one and the next run's overview find
// atlas-a and atlas-b only; then the records, anything a setup labelled in atlas-b and netatlas-e2e-none go
// (forgetAddedClusters, which global-setup.ts runs for a killed run), and atlas-b's access release gets its writer role
// back if a test took it away. When a DELETE does not answer 204, the running server may still read that cluster, so
// netatlas is restarted once its record is gone, as global-setup.ts restarts it, and signed in to again for the journeys
// after this one, since a restart ends every session. Each step runs even when the one before it fails.
test.afterEach(async ({ page }) => {
  const asked = [...reading];
  reading.clear();
  const removals: number[] = [];
  for (const cluster of asked) removals.push(await removal(page, cluster));
  try {
    forgetAddedClusters();
  } finally {
    try {
      await giveAtlasBTheWriterRoleBack();
    } finally {
      if (removals.some((status) => status !== 204)) await restartAndSignIn(page);
    }
  }
});

test('a cluster added by pasting its kubeconfig is set up, read again after a restart, and removed with the commands it leaves', async ({ page }) => {
  const server = atlasBServer();
  // Journey 98 counts the renewal of atlas-b's token from the time global setup's setup wrote, so this journey never
  // sets atlas-b itself up; the last step checks that atlas-b's record still has that time.
  const atlasBAtStart = atlasBRecordTimes();
  if (atlasBAtStart === undefined) throw new Error("atlas-a's netatlas-clusters holds no record of atlas-b with its three times: global setup adds atlas-b");

  await test.step("global setup's setup of atlas-b used every object of the access release, the writer role and binding among them, and made nothing", () => {
    expect(JSON.parse(readFileSync(ATLAS_B_SETUP_LINES, 'utf8'))).toStrictEqual(GLOBAL_SETUP_STEPS);
  });

  await test.step("pasting kind's kubeconfig of atlas-b sets it up as atlas-b-added, showing each step", async () => {
    await paste(page, ADDED, adminKubeconfig(server));
    reading.add(ADDED);
    await expect.poll(() => shows(page, 'set up'), { timeout: SETUP_MS }).toBe(true);
    expect(await stepLines(page)).toStrictEqual(ADDED_STEPS);
  });

  await test.step("netatlas's account in atlas-b may read pods and write NetworkPolicies, never read Secrets or delete a policy", () => {
    const asNetatlas = ['--as', NETATLAS_IN_ATLAS_B];
    expect([
      canI(ATLAS_B, 'list', 'pods', ...asNetatlas),
      canI(ATLAS_B, 'get', 'secrets', ...asNetatlas),
      canI(ATLAS_B, 'update', 'networkpolicies', ...asNetatlas),
      canI(ATLAS_B, 'delete', 'networkpolicies', ...asNetatlas),
    ]).toStrictEqual(['yes', 'no', 'yes', 'no']);
  });

  await test.step('after a restart netatlas reads atlas-b-added and atlas-b again, each from its record', async () => {
    kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'restart', 'deployment/netatlas');
    kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'status', 'deployment/netatlas', `--timeout=${RESTART_S}s`);
    await expect.poll(() => health(page), { timeout: HEALTH_MS }).toBe(200);
    // A restart ends every session: the journeys after this one start with the session saved here.
    await signIn(page, signInFile('passwordFile'));
    await expect(page.getByRole('heading', { name: 'Overview', level: 1, exact: true })).toBeVisible();
    await page.context().storageState({ path: signInFile('sessionFile') });
    await expect(page.getByRole('row', { name: /^atlas-b-added / }).getByRole('cell', { name: '1.37', exact: true })).toBeVisible({ timeout: FIRST_READ_MS });
    await expect(page.getByRole('row', { name: /^atlas-b / }).getByRole('cell', { name: '1.37', exact: true })).toBeVisible({ timeout: FIRST_READ_MS });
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
    await paste(page, NONE, tokenKubeconfig(server, NONE_ACCOUNT, createToken(ATLAS_B, 'default', NONE_ACCOUNT, '10m')));
    await expect.poll(() => shows(page, REFUSED), { timeout: SETUP_MS }).toBe(true);
    expect({ before, after: madeBySetup() }).toStrictEqual({ before: [], after: [] });
  });

  // An access release made netatlas's account in atlas-b, with the Role that lets it make tokens of itself: a token of that
  // account, pasted for atlas-b-own, is all a person needs to give, and the setup makes no object with it.
  await test.step("a token of netatlas's own account sets up atlas-b-own, makes nothing in atlas-b, and netatlas forgets it again", async () => {
    const before = madeBySetup();
    await paste(page, OWN, tokenKubeconfig(server, 'netatlas', createToken(ATLAS_B, 'netatlas-access', 'netatlas', '10m')));
    reading.add(OWN);
    await expect.poll(() => shows(page, 'set up'), { timeout: SETUP_MS }).toBe(true);
    expect({ steps: await stepLines(page), before, after: madeBySetup() }).toStrictEqual({ steps: OWN_TOKEN_STEPS, before: [], after: [] });
    // So that the overview after this journey lists atlas-a and atlas-b only.
    expect(await removal(page, OWN)).toBe(204);
    reading.delete(OWN);
  });

  await test.step('Remove forgets atlas-b-added and shows the commands that remove what netatlas made there', async () => {
    await page.goto('/');
    const row = page.getByRole('row', { name: /^atlas-b-added / });
    // Each row's Remove names its cluster to a screen reader, as the button shows Remove under the cluster's name.
    await row.getByRole('button', { name: `Remove ${ADDED}`, exact: true }).click();
    // Remove asks first, in the page, naming the cluster; the dialog's own Remove removes it.
    const ask = page.getByRole('dialog', { name: `Remove ${ADDED}?`, exact: true });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => removalShown(page)).toStrictEqual([FORGOT, OWN_CONTEXT, ...REMOVAL_COMMANDS]);
    reading.delete(ADDED);
    await expect(row).toHaveCount(0);
    expect(madeBySetup()).toStrictEqual([]);
  });

  // The page shows the commands for every cluster added on it; where an access release owns netatlas's objects, as in
  // atlas-b, no object carries the setup's label, so they delete nothing there.
  await test.step('the commands delete nothing in atlas-b, and its access release stays whole and holds no token Secret', async () => {
    // The last command is for a cluster where no Helm release is left, as the line before it says; atlas-b keeps the
    // access release that netatlas reads it with, so a person stops after the first three, as this journey does.
    const before = madeBySetup();
    for (const command of REMOVAL_COMMANDS.slice(0, 3)) runAsAdmin(command);
    const release = kubectl(
      ATLAS_B,
      '--namespace',
      'netatlas-access',
      'get',
      'serviceaccount/netatlas',
      'role/netatlas-renew',
      'rolebinding/netatlas-renew',
      'clusterrole/netatlas-reader',
      'clusterrolebinding/netatlas-reader',
      'clusterrole/netatlas-writer',
      'clusterrolebinding/netatlas-writer',
      '--output',
      'name',
    );
    // The release's Role and binding in Kubescape's namespace carry the chart's label, so the command for that namespace
    // leaves them.
    const logs = kubectl(ATLAS_B, '--namespace', 'kubescape', 'get', 'role/netatlas-logs', 'rolebinding/netatlas-logs', '--output', 'name');
    const tokenSecret = kubectl(ATLAS_B, '--namespace', 'netatlas-access', 'get', 'secret', 'netatlas-token', '--ignore-not-found', '--output', 'name');
    expect({ before, after: madeBySetup(), release: release.split('\n').filter(Boolean), logs: logs.split('\n').filter(Boolean), tokenSecret }).toStrictEqual({
      before: [],
      after: [],
      release: [
        'serviceaccount/netatlas',
        'role.rbac.authorization.k8s.io/netatlas-renew',
        'rolebinding.rbac.authorization.k8s.io/netatlas-renew',
        'clusterrole.rbac.authorization.k8s.io/netatlas-reader',
        'clusterrolebinding.rbac.authorization.k8s.io/netatlas-reader',
        'clusterrole.rbac.authorization.k8s.io/netatlas-writer',
        'clusterrolebinding.rbac.authorization.k8s.io/netatlas-writer',
      ],
      logs: ['role.rbac.authorization.k8s.io/netatlas-logs', 'rolebinding.rbac.authorization.k8s.io/netatlas-logs'],
      tokenSecret: '',
    });
  });

  // One ServiceAccount serves every name netatlas gives atlas-b, and journey 98 counts the renewal of atlas-b's token from
  // the record global setup wrote: no setup of this journey may write it again.
  await test.step("atlas-b's record is still the one global setup wrote", () => {
    expect(atlasBRecordTimes()?.at).toBe(atlasBAtStart.at);
  });
});

// One owner per cluster: where an access release made netatlas's account, a writer setup from a pasted kubeconfig makes
// nothing beside it, so the release's upgrade never meets an object of another owner, which Helm refuses to take over.
// The test takes the writer role out of atlas-b's release, sets atlas-b-added up in writer beside it as a person would,
// then upgrades the release with access.writer=true, as the setup's note asks, and nothing more. The after-each hook
// forgets atlas-b-added and, should the test stop between the two upgrades, upgrades the release with the writer role
// again.
test('a writer setup beside an access release without the writer role makes nothing there, and the upgrade with access.writer=true then needs no step by hand', async ({ page }) => {
  // One setup, two upgrades, RBAC's answer to each, and a minute for the pages and commands.
  test.setTimeout(SETUP_MS + 2 * UPGRADE_MS + 2 * RBAC_MS + 60_000);
  const server = atlasBServer();

  await test.step("atlas-b's access release is upgraded without the writer role, and netatlas-writer is gone", async () => {
    const upgraded = upgradeAtlasBRelease('false');
    expect({ status: upgraded.status, writer: kubectl(ATLAS_B, 'get', 'clusterrole', 'netatlas-writer', '--ignore-not-found', '--output', 'name') }, upgraded.stderr).toStrictEqual({
      status: 0,
      writer: '',
    });
    // RBAC answers from its watch, so the setup's own check right after the upgrade could still find the binding.
    await expectNetatlasMayUpdatePolicies('no');
  });

  await test.step("pasting kind's kubeconfig of atlas-b in writer sets it up as atlas-b-added, makes nothing there and notes the upgrade", async () => {
    await paste(page, ADDED, adminKubeconfig(server));
    reading.add(ADDED);
    await expect.poll(() => shows(page, 'set up'), { timeout: SETUP_MS }).toBe(true);
    expect({ lines: await setupLines(page), madeBySetup: madeBySetup() }).toStrictEqual({ lines: WITHOUT_WRITER_LINES, madeBySetup: [] });
  });

  await test.step('the upgrade with access.writer=true succeeds with no error', () => {
    const upgraded = upgradeAtlasBRelease('true');
    expect({ status: upgraded.status, error: upgraded.stderr.includes('Error') }, upgraded.stderr).toStrictEqual({ status: 0, error: false });
  });

  await test.step("netatlas's account in atlas-b may update NetworkPolicies, with no second setup", async () => {
    await expectNetatlasMayUpdatePolicies('yes');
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
  await expect(page.getByLabel("Token (used instead of the kubeconfig's own login)", { exact: true })).toHaveAttribute('type', 'password');
});
