import { expect, test } from '@playwright/test';
import { DELETE_MESH_EGRESS_MS, deleteMeshEgressObjects, MAKE_MESH_EGRESS_MS, makeMeshEgressObjects, PROBE_EGRESS_TEXT, PROBE_EGRESS_WAIT, probeEgressLine } from './mesh-egress-objects';

// Runs in its own namespace of atlas-b (mesh-egress-objects.ts), which it deletes at the end, so the journeys after it
// count the clusters as the shop alone leaves them.

test.beforeAll(() => {
  test.setTimeout(MAKE_MESH_EGRESS_MS);
  makeMeshEgressObjects();
});

test.afterAll(() => {
  test.setTimeout(DELETE_MESH_EGRESS_MS);
  deleteMeshEgressObjects();
});

test('a namespace whose egress policy leaves out istiod appears under "Needs attention"', async ({ page }) => {
  await page.goto('/');
  await expect(probeEgressLine(page)).toHaveText(PROBE_EGRESS_TEXT, { timeout: PROBE_EGRESS_WAIT });
});
