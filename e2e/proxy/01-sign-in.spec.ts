import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type APIResponse, type Frame, type Page, type Response } from '@playwright/test';
import { allowPodsIn } from '../kind/editor';
import { ATLAS_A } from '../kind/global-setup';
import { kubectl } from '../kind/kube';
import { fillSecret } from '../kind/secret';
import { readTestPassword } from '../sign-in';

// The release proxied in atlas-a's netatlas-proxied (scripts/e2e/proxy.sh) runs with login.type proxy: the chart's
// oauth2-proxy stands in front of netatlas and signs people in from an htpasswd file of two names, e2e-writer, the one
// name in login.proxy.writers, and e2e-reader. Their passwords are made at run time by scripts/e2e/test-password.mjs,
// read here from the files proxy.sh leaves, and typed into the proxy's own form through fillSecret, so no step title
// holds one. Nothing of these tests is recorded: a trace keeps each action's values, and a screenshot or video could
// catch the field. Each test starts with no cookie and signs in at the proxy itself.
test.use({ storageState: { cookies: [], origins: [] }, trace: 'off', screenshot: 'off', video: 'off' });

const RELEASE = 'proxied';
const NAMESPACE = 'netatlas-proxied';
// Playwright loads this file as CommonJS, so __dirname is this folder.
const ROOT = join(__dirname, '../..');
const WRITER_PASSWORD = join(ROOT, 'e2e/.generated/proxy-writer-password');
const READER_PASSWORD = join(ROOT, 'e2e/.generated/proxy-reader-password');

const OVERVIEW_HEADING = { name: 'Overview', level: 1, exact: true } as const;
/** cart-allow in atlas-a's shop, the policy the editor journeys open, in the release's one cluster, which it calls local. */
const POLICY_PAGE = '/policies/local/shop/networkpolicies/cart-allow';
const POLICY_ROUTE = '/api/clusters/local/namespaces/shop/networkpolicies/cart-allow';
/** What a changing route answers a person not in login.proxy.writers (Apply and create share one text). */
const NOT_A_WRITER_APPLY = 'netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.';
const NOT_A_WRITER_ADD = 'netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.';
const NOT_A_WRITER_REMOVE = 'netatlas removes a cluster only for the people in login.proxy.writers.';

/**
 * How long the first test waits for the browser to open the overview's stream again. With login.type proxy netatlas
 * ends a stream at its first ping after it is 30 s old, the one at 50 s (PING_MS and stillSignedIn), so the next stream
 * passes the proxy's check again, and the browser opens it 3 s later (RETRY_MS, src/server/events.ts): about 53 s after
 * the first opened. The bound only stops a run that would wait forever.
 */
const CUT_WAIT_MS = 75_000;

/** The pod in atlas-a's default that calls proxied's pod and Service as any pod of the cluster could. */
const CALLER = 'proxy-caller';
const SERVICE_HOST = `${RELEASE}.${NAMESPACE}.svc`;
/**
 * A request through the Service that carries a name of its own and no cookie, written out whole, so the answer's status
 * line and body both come back: busybox wget prints neither for an answer other than 2xx. HTTP/1.0, so the proxy closes
 * the connection after its answer and nc ends.
 */
const NO_COOKIE_REQUEST = `printf 'GET /api/clusters HTTP/1.0\\r\\nHost: ${SERVICE_HOST}\\r\\nX-Forwarded-User: e2e-writer\\r\\n\\r\\n' | nc -w 5 ${SERVICE_HOST} 80`;

const pathOf = (url: string) => new URL(url).pathname;
const views = (page: Page) => page.getByRole('navigation', { name: 'Views' });
/** The line above Sign out that names who the proxy said is signed in, read whole, so a wrong name shows in the failure. */
const signedInLine = (page: Page) => views(page).getByText(/^Signed in as /);
/** The Username field of oauth2-proxy's own sign-in page, whose form posts to /oauth2/sign_in; netatlas's pages have none. */
const proxyUsername = (page: Page) => page.getByRole('textbox', { name: 'Username', exact: true });
const isEventStream = (answer: Response) => pathOf(answer.url()) === '/api/events';

/** Opens netatlas's address, where the proxy shows its sign-in page, and signs in there as `user`. */
async function signInAtProxy(page: Page, user: string, passwordFile: string): Promise<void> {
  // Read first, so a run whose proxy.sh made no password fails here, naming the file, before any page is opened.
  const password = readTestPassword(passwordFile);
  await page.goto('/');
  await expect(proxyUsername(page)).toBeVisible();
  await proxyUsername(page).fill(user);
  await fillSecret(page.getByLabel('Password', { exact: true }), password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** An answer as [status, body], the body read as JSON when it is JSON, so an answer of another kind shows as it came. */
async function answerOf(answer: APIResponse): Promise<[number, unknown]> {
  const text = await answer.text();
  try {
    return [answer.status(), JSON.parse(text)];
  } catch {
    return [answer.status(), text];
  }
}

/** netatlas's apply lines in the pod's log, each read back from the JSON logLine writes after `apply `. */
const applyLines = (): unknown[] =>
  kubectl(ATLAS_A, '--namespace', NAMESPACE, 'logs', `deployment/${RELEASE}`, '--container', 'netatlas')
    .split('\n')
    .filter((line) => line.startsWith('apply '))
    .map((line): unknown => JSON.parse(line.slice('apply '.length)));

/**
 * PUT of cart-allow with netatlas's account, through the proxy with this page's cookie, holding the policy as atlas-a
 * has it now: written, it changes no traffic and leaves the policy as the other journeys find it. Returns the answer and
 * a read of the apply lines logged since.
 */
async function applyAsNetatlas(page: Page): Promise<{ answer: APIResponse; loggedSince: () => unknown[] }> {
  const before = applyLines().length;
  const policy = JSON.parse(kubectl(ATLAS_A, '--namespace', 'shop', 'get', 'networkpolicy', 'cart-allow', '--output', 'json')) as {
    metadata: { resourceVersion: string };
    spec: unknown;
  };
  const answer = await page.request.put(POLICY_ROUTE, { data: { as: 'netatlas', resourceVersion: policy.metadata.resourceVersion, spec: policy.spec } });
  return { answer, loggedSince: () => applyLines().slice(before) };
}

/** cart-allow's editor with one rule added and opened to Apply, where the panel offers the accounts a write may use. */
async function openApplyPanel(page: Page): Promise<void> {
  await page.goto(POLICY_PAGE);
  await allowPodsIn(page, 'app=recommender', '8080');
  await page.getByRole('button', { name: 'Review and save' }).click();
  await page.getByRole('button', { name: 'Apply to cluster' }).click();
}

test("e2e-writer signs in once at the proxy, keeps the overview across its stream's cut, applies with netatlas's account and signs out", async ({ page }) => {
  // Every path the page went to, from the first one on.
  const navigated: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigated.push(pathOf(frame.url()));
  });
  const firstStream = page.waitForResponse(isEventStream);

  await test.step("the proxy's sign-in page leads straight to the overview, never to netatlas's own sign-in", async () => {
    await signInAtProxy(page, 'e2e-writer', WRITER_PASSWORD);
    await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();
    expect(navigated.filter((path) => path === '/sign-in')).toStrictEqual([]);
  });

  await test.step('the views column names e2e-writer, and the overview offers Add cluster', async () => {
    await expect(signedInLine(page)).toHaveText('Signed in as e2e-writer');
    await expect(page.getByRole('link', { name: 'Add cluster', exact: true })).toBeVisible();
  });

  await test.step("the overview stays open across its stream's cut: live again after the browser's reconnect, and never left", async () => {
    const first = await firstStream;
    expect(first.status()).toBe(200);
    // Next.js's router.refresh, which a change after the reconnect causes, writes the same address into the history,
    // and Chromium reports that as a navigation of the page (framenavigated with path /, measured with Playwright
    // 1.65.0's Chromium). So the row collects the navigations to any other path, and each new document the page loaded.
    const elsewhere: string[] = [];
    const loaded: string[] = [];
    const onNavigated = (frame: Frame) => {
      const path = pathOf(frame.url());
      if (frame === page.mainFrame() && path !== '/') elsewhere.push(path);
    };
    const onLoad = (loadedPage: Page) => loaded.push(pathOf(loadedPage.url()));
    page.on('framenavigated', onNavigated);
    page.on('load', onLoad);

    const reopened = await page.waitForResponse((answer) => isEventStream(answer) && answer.request() !== first.request(), { timeout: CUT_WAIT_MS });
    expect(reopened.status()).toBe(200);
    await expect.poll(() => page.getByRole('status').innerText(), { timeout: 10_000 }).not.toMatch(/^Not live/);

    page.off('framenavigated', onNavigated);
    page.off('load', onLoad);
    expect({ elsewhere, loaded }).toStrictEqual({ elsewhere: [], loaded: [] });
  });

  await test.step('a name the browser sends itself in X-Forwarded-User is not the one netatlas reads', async () => {
    const clusters = await page.request.get('/api/clusters', { headers: { 'X-Forwarded-User': 'e2e-intruder' } });
    expect(clusters.status()).toBe(200);
    await page.setExtraHTTPHeaders({ 'X-Forwarded-User': 'e2e-intruder' });
    await page.goto('/');
    await expect(signedInLine(page)).toHaveText('Signed in as e2e-writer');
    await page.setExtraHTTPHeaders({});
  });

  await test.step("Apply offers netatlas's account, and a write with it is made and logged under e2e-writer", async () => {
    await openApplyPanel(page);
    await expect(page.getByRole('button', { name: "Apply with netatlas's account", exact: true })).toBeVisible();

    const applied = await applyAsNetatlas(page);
    expect(applied.answer.status(), await applied.answer.text()).toBe(200);
    await expect
      .poll(applied.loggedSince, { timeout: 15_000 })
      .toStrictEqual([{ cluster: 'local', namespace: 'shop', name: 'cart-allow', status: 200, action: 'replace', as: 'netatlas', user: 'e2e-writer' }]);
  });

  await test.step("Sign out leads to the proxy's sign-in page, and the overview opened again stays behind it", async () => {
    await views(page).getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(proxyUsername(page)).toBeVisible();

    await page.goto('/');
    await expect(proxyUsername(page)).toBeVisible();
    await expect(page.getByRole('heading', OVERVIEW_HEADING)).toHaveCount(0);
  });
});

test("e2e-reader, not in login.proxy.writers, is offered no change with netatlas's account and is refused each one", async ({ page }) => {
  await test.step('signed in at the proxy, the views column names e2e-reader', async () => {
    await signInAtProxy(page, 'e2e-reader', READER_PASSWORD);
    await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();
    await expect(signedInLine(page)).toHaveText('Signed in as e2e-reader');
  });

  // The overview is rendered by now, its name line included, so a link it showed would be there.
  await test.step('the overview shows no Add cluster', async () => {
    await expect(page.getByRole('link', { name: 'Add cluster', exact: true })).toHaveCount(0);
  });

  await test.step("the add page shows the route's refusal in place of the form", async () => {
    await page.goto('/clusters/add');
    await expect(page.getByText(NOT_A_WRITER_ADD, { exact: true })).toBeVisible();
    await expect(page.getByLabel('Kubeconfig', { exact: true })).toHaveCount(0);
  });

  await test.step("Apply offers only the person's own token", async () => {
    await openApplyPanel(page);
    await expect(page.getByRole('button', { name: 'Apply with my own token', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: "Apply with netatlas's account", exact: true })).toHaveCount(0);
  });

  await test.step("a write with netatlas's account is refused, and the refusal is logged under e2e-reader", async () => {
    const applied = await applyAsNetatlas(page);
    expect(await answerOf(applied.answer)).toStrictEqual([403, { message: NOT_A_WRITER_APPLY }]);
    await expect
      .poll(applied.loggedSince, { timeout: 15_000 })
      .toStrictEqual([{ cluster: 'local', namespace: 'shop', name: 'cart-allow', status: 403, action: 'replace', as: 'netatlas', user: 'e2e-reader' }]);
  });

  // e2e-never exists nowhere, so each refusal can only come before the body or the cluster is read.
  await test.step('adding and removing a cluster are refused', async () => {
    const added = await page.request.post('/api/clusters', { data: { name: 'e2e-never', kubeconfig: '' } });
    const removed = await page.request.delete('/api/clusters/e2e-never');
    expect([await answerOf(added), await answerOf(removed)]).toStrictEqual([
      [403, { message: NOT_A_WRITER_ADD }],
      [403, { message: NOT_A_WRITER_REMOVE }],
    ]);
  });

  // In proxy mode netatlas's own sign-in page has no form: a request reaches it only when it came without a name netatlas
  // can read. The page reads no session, so opened through the proxy by someone signed in there it shows the same text,
  // and its link leads to login.proxy.address, http://localhost:3001 as proxy.sh sets it.
  await test.step("netatlas's own /sign-in, opened through the proxy, has no form: it says why a request reaches it and links to the proxy's address", async () => {
    const answer = await page.goto('/sign-in');
    expect([answer?.status(), pathOf(page.url())]).toStrictEqual([200, '/sign-in']);
    await expect(page.getByRole('heading', { name: 'Sign in to netatlas', level: 1, exact: true })).toBeVisible();
    await expect(
      page.getByText('This netatlas takes who you are from the identity proxy in front of it, and this request reached it without a name it can read.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open netatlas through the proxy', exact: true })).toHaveAttribute('href', 'http://localhost:3001/');
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  });
});

/** BUSYBOX_IMAGE, read from scripts/e2e/images.sh, the one place it is written. */
const busyboxImage = () => execFileSync('bash', ['-c', 'source scripts/e2e/images.sh && printf %s "$BUSYBOX_IMAGE"'], { cwd: ROOT, encoding: 'utf8' });

/** `command` run in the caller pod with kubectl exec, which exits with the command's own status. */
const fromCaller = (...command: string[]) => spawnSync('kubectl', ['--context', ATLAS_A, '--namespace', 'default', 'exec', CALLER, '--', ...command], { encoding: 'utf8' });

/** Removes the caller pod, also one an earlier run left. Its shell leaves on SIGTERM, so the wait is short. */
const removeCaller = () => kubectl(ATLAS_A, '--namespace', 'default', 'delete', 'pod', CALLER, '--ignore-not-found', '--wait=true', '--timeout=60s');

// After the tests, failed or timed out ones included: a pod left in atlas-a's default would be one more workload in the
// kind journeys' counts. proxy.sh remove deletes netatlas-proxied only.
test.afterAll(() => {
  removeCaller();
});

// No credential is typed here: each request carries the writer's name itself, as anything in the cluster could.
test("a request that did not come through the proxy is not signed in: refused at the pod's address, failed through the API server's pod proxy, answered by the proxy through the Service", async () => {
  const [pod = '', ip = ''] = kubectl(
    ATLAS_A,
    '--namespace',
    NAMESPACE,
    'get',
    'pods',
    '--selector',
    `app.kubernetes.io/instance=${RELEASE}`,
    '--output',
    'jsonpath={.items[0].metadata.name} {.items[0].status.podIP}',
  ).split(' ');
  removeCaller();
  kubectl(ATLAS_A, '--namespace', 'default', 'run', CALLER, `--image=${busyboxImage()}`, '--restart=Never', '--', 'sh', '-c', 'trap "exit 0" TERM; while true; do sleep 1; done');
  kubectl(ATLAS_A, '--namespace', 'default', 'wait', '--for=condition=Ready', `pod/${CALLER}`, '--timeout=120s');

  // netatlas listens on 127.0.0.1 only, so nothing answers on the pod's address. The line is the pinned busybox's,
  // measured in a container against another whose server listened on 127.0.0.1 only.
  const direct = fromCaller('wget', '-q', '-O-', '--header', 'X-Forwarded-User: e2e-writer', `http://${ip}:3000/api/clusters`);
  expect([direct.status, direct.stderr.split('\n').filter((line) => line.startsWith('wget: '))]).toStrictEqual([
    1,
    [`wget: can't connect to remote host (${ip}): Connection refused`],
  ]);

  // The API server's pod proxy dials the pod's address too. Not measured on a cluster: the API server wraps the dial's
  // error in its own words, which hold the dial's reason.
  const throughApiServer = spawnSync('kubectl', ['--context', ATLAS_A, 'get', '--raw', `/api/v1/namespaces/${NAMESPACE}/pods/${pod}:3000/proxy/api/clusters`], {
    encoding: 'utf8',
  });
  expect([throughApiServer.status, throughApiServer.stderr]).toStrictEqual([1, expect.stringContaining('connection refused')]);

  // The proxy answers an API route without its cookie itself (--api-route): 401 and the body {}, never netatlas's
  // answer, as the pinned image answered it in a container. Polled, in case the Service's address does not lead to the
  // pod yet.
  await expect
    .poll(
      () => {
        const run = fromCaller('sh', '-c', NO_COOKIE_REQUEST);
        const [head = '', body = ''] = run.stdout.split('\r\n\r\n');
        return [run.status, head.split('\r\n')[0], body];
      },
      { timeout: 30_000 },
    )
    .toStrictEqual([0, 'HTTP/1.0 401 Unauthorized', '{}']);
});

/** Where Kubernetes mounts a pod's ServiceAccount token into each container that does not mount that path itself. */
const TOKEN_PATH = '/var/run/secrets/kubernetes.io/serviceaccount';

// The chart renders no token mount; the API server's ServiceAccount admission adds one, a volume it names
// kube-api-access- and five random characters, to each container that does not mount the token's path itself. So the
// pod as the API server admitted it shows that netatlas's container holds the token, which netatlas reads clusters with,
// and that the proxy's, the one container a person outside the pod reaches, holds only the chart's empty volume there.
// Each container's mounts at that path, or of such a volume, are given as name and path, the random part named so.
test("proxied's pod as admitted: netatlas's container has the ServiceAccount token's mount, and the proxy's only an empty volume at that path", () => {
  const pods = JSON.parse(kubectl(ATLAS_A, '--namespace', NAMESPACE, 'get', 'pods', '--selector', `app.kubernetes.io/instance=${RELEASE}`, '--output', 'json')) as {
    items: { spec: { containers: { name: string; volumeMounts?: { name: string; mountPath: string }[] }[] } }[];
  };
  const containers = pods.items[0]?.spec.containers ?? [];

  expect(
    Object.fromEntries(
      containers.map((c) => [
        c.name,
        (c.volumeMounts ?? [])
          .filter((m) => m.mountPath === TOKEN_PATH || m.name.startsWith('kube-api-access-'))
          .map((m) => `${m.name.replace(/^kube-api-access-[a-z0-9]{5}$/, 'kube-api-access-<random>')} at ${m.mountPath}`),
      ]),
    ),
  ).toStrictEqual({
    netatlas: [`kube-api-access-<random> at ${TOKEN_PATH}`],
    'oauth2-proxy': [`no-token at ${TOKEN_PATH}`],
  });
});

// Last, after both sign-ins and every request of the tests above: the proxy's resources (requests 10m and 32Mi, a 128Mi
// memory limit) were enough if neither container was restarted, since a kill for memory would count one.
test("neither container of proxied's pod restarted during the journey", () => {
  expect(
    kubectl(ATLAS_A, '--namespace', NAMESPACE, 'get', 'pods', '-l', `app.kubernetes.io/instance=${RELEASE}`, '-o', 'jsonpath={.items[0].status.containerStatuses[*].restartCount}'),
  ).toBe('0 0');
});
