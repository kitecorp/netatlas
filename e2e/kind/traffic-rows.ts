import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { applyObject, ATLAS_B, kubectl } from './kube';

/** The namespace of the fixture: six alike callers of server, the kind of namespace the Traffic map draws in rows. */
export const ROWS_NAMESPACE = 'rows';

/** The callers, in the order of their names. */
export const CALLERS = ['caller-1', 'caller-2', 'caller-3', 'caller-4', 'caller-5', 'caller-6'];

// Playwright loads this file as CommonJS, so __dirname is this folder.
const TEMPLATE = join(__dirname, '../manifests/traffic-rows.template.yaml');

/** The image traffic/client runs: fortio, which up.sh chose, so the callers start without a pull. */
const fortioImage = () => kubectl(ATLAS_B, '--namespace', 'traffic', 'get', 'deployment', 'client', '--output', 'jsonpath={.spec.template.spec.containers[0].image}').trim();

/**
 * Applies the namespace and the six callers to atlas-b, then waits until every caller is available. It applies, so a
 * run stopped before its cleanup leaves nothing that makes a second call fail.
 */
export function ensureTrafficRows(): void {
  const template = readFileSync(TEMPLATE, 'utf8').replaceAll('FORTIO_IMAGE', fortioImage());
  const [namespace] = parseAllDocuments(template).map((d) => d.toJS() as object);
  if (namespace === undefined) throw new Error(`${TEMPLATE} holds no namespace`);
  const callers = CALLERS.map((name) => parseAllDocuments(template.replaceAll('CALLER', name))[1]?.toJS() as object);
  applyObject(ATLAS_B, namespace);
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'List', items: callers });
  kubectl(ATLAS_B, 'wait', '--for=condition=Available', 'deployment', '--all', '-n', ROWS_NAMESPACE, '--timeout=180s');
}

/**
 * Deletes the namespace and waits until it is gone. The callers' calls stay in Prometheus's figures for the last 5
 * minutes, so atlas-b's Traffic map still draws them, as workloads not running now, until their last 5 minutes have
 * passed: only then does a later journey see atlas-b as before.
 */
export function removeTrafficRows(): void {
  kubectl(ATLAS_B, 'delete', 'namespace', ROWS_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
}
