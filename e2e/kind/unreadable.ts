import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createObject, kubectl } from './kube';

// A second vulnerability result for recommender's app container in atlas-b, with no scan time: netatlas cannot
// read it, so the container and the workload's vulnerabilities say cannot read and the Findings page lists it.
// It is recommender's own fixture, renamed and without its kubescape.io/timestamp annotation. A journey that writes
// it deletes it at its end, and global-setup.ts deletes one a stopped run left behind.
const ATLAS_B = 'kind-atlas-b';

export const UNREADABLE = { namespace: 'shop', name: 'deployment-recommender-app-unreadable' };

// Playwright loads this file as CommonJS, so __dirname is this folder.
const FIXTURE = join(__dirname, '../../src/model/fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json');

export function writeUnreadable(): string {
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const annotations = Object.fromEntries(Object.entries(fixture.metadata.annotations).filter(([key]) => key !== 'kubescape.io/timestamp'));
  // Without the fixture's uid and version, which storage gives a written object itself.
  return createObject(ATLAS_B, { ...fixture, metadata: { ...UNREADABLE, labels: fixture.metadata.labels, annotations } });
}

export const deleteUnreadable = (): string =>
  kubectl(ATLAS_B, '--namespace', UNREADABLE.namespace, 'delete', 'vulnerabilitymanifestsummaries', UNREADABLE.name, '--ignore-not-found');
