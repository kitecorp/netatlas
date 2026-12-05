import { expect, test } from '@playwright/test';
import { lineCheckbox, linesSummary, openLines } from './map';

// atlas-b's records are the container profiles scripts/e2e/kubescape.sh writes from src/model/fixtures/kubescape/: run
// 3's four records of client, written with the template of the pod client runs in atlas-b, run 1's record of client, of
// an earlier version, and late's two, of a workload atlas-b does not run. They name the outside address the trial's
// client called, 172.18.0.3, not atlas-b's own. atlas-b's pods are meshed and no record is of their sidecar, and
// Kubescape's node agent does not run in atlas-b, so the records are kept from when it ran. netatlas reads them when it
// starts and every 5 minutes after, so the first assertion on what they show waits up to 90 s.

/** Both kinds of policy and what Kubescape saw, as the toolbar's Lines dropdown writes them; the ways in from outside are off. */
const SHOWN = '?show=networkpolicy,istio,observed';

test("atlas-b's Policy map draws the calls Kubescape saw, and its legend says what each look means", async ({ page }) => {
  await page.goto(`/map/atlas-b${SHOWN}`);
  await expect(linesSummary(page)).toHaveText('Lines: 3 of 4');
  await openLines(page);
  await expect(lineCheckbox(page, 'Kubescape saw')).toBeChecked();
  const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
  await expect(map.getByLabel('From traffic / client to shop / recommender, Kubescape saw it, TCP 8080, covered by no policy', { exact: true })).toBeVisible({ timeout: 90_000 });
  // client's calls to server, to recommender and to the outside address on two ports. late runs no pod in atlas-b, so
  // its records draw no line.
  await expect(map.getByLabel(/^From .+, Kubescape saw it(,|$)/)).toHaveCount(4);
  await expect(map.getByLabel(/\btraffic \/ late\b/)).toHaveCount(0);
  for (const meaning of [
    'Kubescape saw it, and a policy allows it',
    'Kubescape saw it, no policy covers it',
    'Kubescape saw it, though the policies now refuse it',
    'Kubescape saw it, and netatlas cannot evaluate a policy that may decide it',
  ]) {
    await expect(page.getByText(meaning, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'Kubescape records calls only while it learns each container', exact: true })).toHaveAttribute(
    'href',
    'https://netatlas.dev/docs/connections.html',
  );
});

test("traffic / client's panel lists what Kubescape saw it call, with its sidecar apart", async ({ page }) => {
  await page.goto(`/map/atlas-b${SHOWN}`);
  await page.getByRole('link', { name: /^client\b/ }).click();
  const saw = page.getByRole('region', { name: 'Kubescape saw', exact: true });
  await expect(saw.getByText("Kubescape's node agent does not run in this cluster now: these records are from when it ran.", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(saw.getByText('Kubescape started watching after these containers were already running: a connection opened before then and kept open is not here.', { exact: true })).toBeVisible();
  await expect(saw.getByText("Kubescape has no record of the sidecar istio-proxy. In a mesh the sidecar makes the workload's calls, so calls may be missing here.", { exact: true })).toBeVisible();
  const calledIt = saw.getByRole('region', { name: 'Called it', exact: true });
  await expect(calledIt.getByText('None seen while Kubescape learned.', { exact: true })).toBeVisible();
  await expect(calledIt.getByRole('listitem')).toHaveCount(0);
  // Each line is its peer, then what it says about the call, then the ports: its own namespace first, then the other
  // namespaces, then the outside address on each port, and Kubernetes DNS last.
  await expect(saw.getByRole('region', { name: 'It called', exact: true }).getByRole('listitem')).toHaveText([
    'traffic / serverTCP 8080',
    'shop / recommender (covered by no policy)TCP 8080',
    '172.18.0.3 (covered by no policy; Kubescape saw the name outside-http.example for this address on TCP 8080)TCP 8078',
    'outside-http.example (172.18.0.3) (covered by no policy)TCP 8080',
    'Kubernetes DNS (covered by no policy; hidden on the map)UDP 53',
  ]);
  await expect(saw.getByText('1 record from an earlier version of this workload is left out.', { exact: true })).toBeVisible();
  // The sidecar is listed apart from the workload's own calls, with the state of its record.
  await expect(saw.getByRole('region', { name: "Istio's containers", exact: true })).toHaveText(/^\s*Istio's containers\s*istio-proxy\s*not recorded\s*$/);
});

// atlas-a has no Kubescape, so the legend says why the map draws nothing Kubescape saw instead of what its lines mean.
test("atlas-a's legend says why the map draws nothing Kubescape saw", async ({ page }) => {
  await page.goto(`/map/atlas-a${SHOWN}`);
  await expect(linesSummary(page)).toHaveText('Lines: 3 of 4');
  await openLines(page);
  await expect(lineCheckbox(page, 'Kubescape saw')).toBeChecked();
  await expect(page.getByText('Kubescape is not installed in this cluster', { exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/^Kubescape saw it, /)).toHaveCount(0);
});
