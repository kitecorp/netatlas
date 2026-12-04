import { expect, test, type Locator } from '@playwright/test';
import { rowCells } from './tables';

// atlas-b runs no scan, so its loaded counts are the examples scripts/e2e/kubescape.sh writes after the recorded
// fixtures: recommender's summary with 8 high and 2 medium of its 9 high and 3 medium in loaded packages, and the
// filtered list of those ten. postgres's summary names no loaded list. The first Kubescape read runs when netatlas
// starts and the next 60 s later, so the first assertion on each page waits up to 90 s.

/** How long a page waits for netatlas's first read of Kubescape after an install, as the findings journeys wait. */
const KUBESCAPE_WAIT = 90_000;

/** What Loaded means, under the Findings table and the figures of a workload. */
const LOADED_LEGEND = 'Loaded: vulnerabilities in a package with a file at a path the container ran or opened while Kubescape learned it. A package not used then may still be used later.';

/** The reason under the Findings table for a workload whose loaded counts Kubescape did not give. */
const NOT_KNOWN_NOTE = 'not known: Kubescape gave no loaded counts for a container of the workload.';

/** The same reason said of the workload on its own page. */
const NOT_KNOWN_WORKLOAD = 'Kubescape gave no loaded counts for a container of this workload';

/** What a scanned container without loaded counts shows in place of a list of loaded packages. */
const NO_LOADED_LIST = 'netatlas has no list of loaded packages for this container.';

const RECOMMENDER_FINDINGS ='/workloads/atlas-b/shop/Deployment/recommender/findings';

/** A figure or card of a workload's page, found by its note: the part that holds its label, its value and the note. */
const figureOf = (note: Locator) => note.locator('xpath=..');

test('Only in loaded packages keeps the workloads with loaded counts, and counts their loaded vulnerabilities', async ({ page }) => {
  await page.goto('/findings/atlas-b?side=vulnerabilities&scanned=1');
  // The names that head the workloads' rows: a namespace's group row has a header too, which links nowhere.
  const workloads = page.getByRole('rowheader').filter({ has: page.getByRole('link') });
  await expect(workloads).toHaveText(['recommender', 'postgres'], { timeout: KUBESCAPE_WAIT });
  await expect(page.getByText(NOT_KNOWN_NOTE, { exact: true })).toBeVisible();

  const loaded = page.getByRole('checkbox', { name: 'Only in loaded packages' });
  await expect(loaded).not.toBeChecked();
  await loaded.check();
  await expect(page).toHaveURL(/[?&]loaded=1(&|$)/);
  // postgres has no loaded counts, so it counts as a side without counts and goes, as a workload not scanned does.
  await expect(workloads).toHaveText(['recommender']);
  // The Vulnerabilities group counts the loaded side: critical, high, medium and low.
  await expect.poll(async () => (await rowCells(page, 'recommender').allInnerTexts()).slice(3, 7)).toStrictEqual(['0', '8', '2', '0']);
  await expect(page.getByText('only in loaded packages', { exact: true })).toBeVisible();
  await expect(page.getByText(LOADED_LEGEND, { exact: true })).toBeVisible();
  // No listed row has an unknown state, so no reason is given.
  await expect(page.getByText(NOT_KNOWN_NOTE, { exact: true })).toHaveCount(0);

  // A workload's link keeps Only in loaded packages: recommender's Findings tab opens on its list of loaded packages.
  await workloads.getByRole('link', { name: 'recommender', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings\?loaded=1$/);
  await expect(page.getByText('10 of 10 in loaded packages, most severe first', { exact: true })).toBeVisible();
});

test("recommender's Findings tab shows its loaded vulnerabilities and can list only its loaded packages", async ({ page }) => {
  await page.goto(RECOMMENDER_FINDINGS);
  // The Loaded figure reads as the Vulnerabilities figure does: the total, then the grades above 0.
  const figureNote = page.getByText('8 high, 2 medium', { exact: true });
  await expect(figureNote).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await expect(figureOf(figureNote)).toHaveText(/^\s*Loaded\s*10\s*8 high, 2 medium\s*$/);
  await expect(page.getByText(LOADED_LEGEND, { exact: true })).toBeVisible();
  // app's Loaded line, every grade named, beside its line of all its vulnerabilities.
  const containers = page.getByRole('region', { name: 'Containers', exact: true });
  await expect(containers.getByText('Loaded', { exact: true })).toBeVisible();
  await expect(containers.getByText('0 critical 8 high 2 medium 0 low 0 other', { exact: true })).toBeVisible();
  await expect(page.getByText('12 of 12, most severe first', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Only loaded', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings\?loaded=1$/);
  await expect(page.getByText('10 of 10 in loaded packages, most severe first', { exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: /^CVE-/ })).toHaveCount(10);
  // golang.org/x/net is in no loaded package of the example, so its high CVE is not listed.
  await expect(page.getByRole('row', { name: /^CVE-2026-78661\b/ })).toHaveCount(0);
  // Istio's two containers are scanned but have no loaded counts, so each says it has no such list, beside its own
  // way back to all packages.
  const istio = page.getByRole('region', { name: "Istio's containers", exact: true });
  await expect(istio.getByText(NO_LOADED_LIST, { exact: true })).toHaveCount(2);
  await expect(istio.getByRole('link', { name: 'All packages', exact: true })).toHaveCount(2);

  await containers.getByRole('link', { name: 'All packages', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings$/);
  await expect(page.getByText('12 of 12, most severe first', { exact: true })).toBeVisible();
});

test("postgres's Summary and Findings tabs say its loaded counts are not known, and why", async ({ page }) => {
  await page.goto('/workloads/atlas-b/payments/Deployment/postgres');
  const cardNote = page.getByText(NOT_KNOWN_WORKLOAD, { exact: true });
  await expect(cardNote).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await expect(figureOf(cardNote)).toHaveText(new RegExp(`^\\s*Loaded\\s*not known\\s*${NOT_KNOWN_WORKLOAD}\\s*$`));

  await page.goto('/workloads/atlas-b/payments/Deployment/postgres/findings');
  const figureNote = page.getByText(NOT_KNOWN_WORKLOAD, { exact: true });
  await expect(figureNote).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await expect(figureOf(figureNote)).toHaveText(new RegExp(`^\\s*Loaded\\s*not known\\s*${NOT_KNOWN_WORKLOAD}\\s*$`));
  // Said of its own container in the container's terms.
  await expect(
    page.getByRole('region', { name: 'Containers', exact: true }).getByText('not known: Kubescape gave no loaded counts for this container', { exact: true }),
  ).toBeVisible();
});

test("postgres's Findings tab, asked for its loaded packages, says it has no such list and leads back to all of them", async ({ page }) => {
  await page.goto('/workloads/atlas-b/payments/Deployment/postgres/findings?loaded=1');
  const containers = page.getByRole('region', { name: 'Containers', exact: true });
  const none = containers.getByText(NO_LOADED_LIST, { exact: true });
  await expect(none).toBeVisible({ timeout: KUBESCAPE_WAIT });
  // The sentence stands beside the way back, in the bar where a list's switches stand; the Loaded line still says why.
  await expect(none.locator('xpath=..')).toHaveText(/^\s*All packages\s*netatlas has no list of loaded packages for this container\.\s*$/);
  await expect(containers.getByText('not known: Kubescape gave no loaded counts for this container', { exact: true })).toBeVisible();

  await containers.getByRole('link', { name: 'All packages', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/payments\/Deployment\/postgres\/findings$/);
  await expect(containers.getByText('No vulnerabilities found in this image.', { exact: true })).toBeVisible();
  await expect(none).toHaveCount(0);
});
