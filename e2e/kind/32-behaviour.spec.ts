import { expect, test, type Page } from '@playwright/test';

// atlas-b's records are the container profiles scripts/e2e/kubescape.sh writes from src/model/fixtures/kubescape/: run
// 3's four records of client, one per container, each learning for 5m and each started after its container was already
// running, as journey 17 reads them. Istio's sidecar has no record. netatlas reads the records when it starts and every
// 5 minutes after, so the first assertion on what they show waits up to 90 s.

/** How long a page waits for netatlas's first read of Kubescape's records, as journey 17 waits. */
const RECORDS_WAIT = 90_000;

const CLIENT_BEHAVIOUR = '/workloads/atlas-b/traffic/Deployment/client/behaviour';

/** One container's card, a part of the page named by its heading; a card whose record was not read has no search. */
const card = (page: Page, container: string) => page.getByRole('region', { name: container, exact: true });

test("traffic / client's Behaviour lists what Kubescape saw each container do", async ({ page }) => {
  await page.goto(CLIENT_BEHAVIOUR);
  await expect(page.getByRole('heading', { level: 2, name: 'Behaviour', exact: true })).toBeVisible();
  await expect(page.getByText("What Kubescape's node agent saw each container do while it learned it.", { exact: true })).toBeVisible();
  // One card per container, in the order of client's pod (e2e/manifests/traffic.template.yaml), Istio's sidecar last
  // because the injection makes it an init container, which a pod lists after its containers; istio-init is left out.
  await expect(page.getByRole('main').getByRole('heading', { level: 3 })).toHaveText(['to-server', 'recommender', 'outside-http', 'outside-tcp', 'istio-proxy'], {
    timeout: RECORDS_WAIT,
  });

  const tcp = card(page, 'outside-tcp');
  await expect(tcp.getByText('Kubescape started watching after outside-tcp was already running: what it did before then is not here.', { exact: true })).toBeVisible();
  await expect(tcp.getByRole('heading', { level: 4 })).toHaveText([/^Programs it ran/, /^Files it opened/, /^System calls/, /^Linux capabilities it used/]);
  await expect(tcp.getByText('3 programs', { exact: true })).toBeVisible();
  // The program and its arguments as the record writes them.
  await expect(tcp.getByText('/bin/nc', { exact: true })).toBeVisible();
  await expect(tcp.getByText('nc -w 2 172.18.0.3 8078', { exact: true })).toBeVisible();
  await expect(tcp.getByText('16 files', { exact: true })).toBeVisible();
  // The record holds no system call and no capability: netatlas's chart does not turn on what records them, so an
  // empty list says it cannot tell, never that the container made none.
  await expect(
    tcp.getByText("Kubescape's record holds no system calls. netatlas cannot tell whether the container made none or this install does not record them.", { exact: true }),
  ).toBeVisible();
  await expect(
    tcp.getByText("Kubescape's record holds no Linux capabilities. netatlas cannot tell whether the container used none or this install does not record them.", { exact: true }),
  ).toBeVisible();
  // No record of client holds an HTTP endpoint, so no card has that list.
  await expect(page.getByRole('heading', { name: /^HTTP endpoints/ })).toHaveCount(0);
  await expect(card(page, 'istio-proxy').getByText('Kubescape has no record of istio-proxy.', { exact: true })).toBeVisible();
  // Every record of client learned for 5m.
  await expect(page.getByText('Kubescape records only while it learns a container: 5m from its start. What a container did after that is not here.', { exact: true })).toBeVisible();
});

test("a card's search keeps the programs whose path or arguments match, and leaves the other cards as they were", async ({ page }) => {
  await page.goto(CLIENT_BEHAVIOUR);
  const search = page.getByLabel('Search outside-tcp', { exact: true });
  await search.fill('nc', { timeout: RECORDS_WAIT });
  // Each card's button is named by its card, so the button of outside-tcp is one on the page.
  await page.getByRole('button', { name: 'Search outside-tcp', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/traffic\/Deployment\/client\/behaviour\?in=outside-tcp&q=nc$/);

  // /bin/nc by its path, /bin/sh by its arguments, which run nc; /bin/sleep matches neither.
  const tcp = card(page, 'outside-tcp');
  await expect(tcp.getByText('2 of 3 programs', { exact: true })).toBeVisible();
  await expect(tcp.getByText('/bin/nc', { exact: true })).toBeVisible();
  await expect(tcp.getByText('/bin/sh', { exact: true })).toBeVisible();
  await expect(tcp.getByText('/bin/sleep', { exact: true })).toHaveCount(0);
  // to-server's one program, unfiltered.
  await expect(card(page, 'to-server').getByText('1 program', { exact: true })).toBeVisible();
});

test("atlas-a's workload says why there is no Behaviour to show", async ({ page }) => {
  await page.goto('/workloads/atlas-a/shop/Deployment/recommender/behaviour');
  // The Behaviour tab itself, not another tab with the same words: its heading and lead, then, in place of the cards,
  // the sentence the map's section of Kubescape saw gives for atlas-a.
  const behaviour = page.getByRole('region', { name: 'Behaviour', exact: true });
  await expect(behaviour.getByRole('heading', { level: 2, name: 'Behaviour', exact: true })).toBeVisible({ timeout: RECORDS_WAIT });
  await expect(behaviour.getByText("What Kubescape's node agent saw each container do while it learned it.", { exact: true })).toBeVisible();
  await expect(behaviour.getByText('Kubescape is not installed in this cluster', { exact: true })).toBeVisible({ timeout: RECORDS_WAIT });
  await expect(behaviour.getByRole('heading', { level: 3 })).toHaveCount(0);
});
