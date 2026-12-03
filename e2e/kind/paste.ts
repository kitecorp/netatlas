import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { ATLAS_B, canI, createObject, kubectl } from './kube';
import { fillSecret } from './secret';

// The kubeconfigs a journey pastes to add atlas-b, what the page shows of the setup that follows, and atlas-b's writer
// role and binding, which the journeys that take them away put back. Each kubeconfig carries a credential atlas-b
// accepts, so each is built in memory from kind's own kubeconfig of atlas-b and never written to disk, and a journey that
// pastes one records nothing and puts it in the box with fillSecret (secret.ts).

/** atlas-b's API server at its address on the kind network, which atlas-a's pods reach, read as scripts/e2e/install.sh reads it. */
export function atlasBServer(): string {
  const address = execFileSync('docker', ['inspect', '-f', '{{(index .NetworkSettings.Networks "kind").IPAddress}}', 'atlas-b-control-plane'], { encoding: 'utf8' }).trim();
  return `https://${address}:6443`;
}

/** kind's own kubeconfig of atlas-b, whose server is its port on this machine, which no pod reaches. */
export const kindKubeconfig = (): string => execFileSync('kind', ['get', 'kubeconfig', '--name', 'atlas-b'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** kind's admin kubeconfig of atlas-b with its server set to `server`. */
export function adminKubeconfig(server: string): string {
  const lines = kindKubeconfig().split('\n');
  const servers = lines.filter((line) => /^\s+server: /.test(line)).length;
  if (servers !== 1) throw new Error(`kind's kubeconfig of atlas-b has ${servers} server lines, not 1`);
  return lines.map((line) => line.replace(/^(\s+server: ).*$/, `$1${server}`)).join('\n');
}

/** A kubeconfig of atlas-b at `server`, with atlas-b's CA, whose user, named `account`, holds only `token`. */
export function tokenKubeconfig(server: string, account: string, token: string): string {
  const ca = /^\s+certificate-authority-data: (\S+)$/m.exec(kindKubeconfig())?.[1];
  if (ca === undefined) throw new Error("kind's kubeconfig of atlas-b holds no certificate-authority-data");
  return [
    'apiVersion: v1',
    'kind: Config',
    `current-context: ${account}`,
    'contexts:',
    `- name: ${account}`,
    '  context:',
    '    cluster: atlas-b',
    `    user: ${account}`,
    'clusters:',
    '- name: atlas-b',
    '  cluster:',
    `    server: ${server}`,
    `    certificate-authority-data: ${ca}`,
    'users:',
    `- name: ${account}`,
    '  user:',
    `    token: ${token}`,
    '',
  ].join('\n');
}

/**
 * A setup step's line as the page shows it: `<step>: <status>`. netatlas builds it from fixed words, the cluster's name
 * and an HTTP status, never from an answer's body, so it holds no credential.
 */
export const STEP_LINE = /^(get|use|create|update|delete|patch) .+: \d{3}$/;

/**
 * The step lines of a setup with a token of netatlas's own account in a cluster whose access an access release installed:
 * the paste may make no object and read no Secret, so the setup only asks for netatlas's own token, checks it and keeps
 * the record. The lines name no cluster, so they are the same for every name.
 */
export const OWN_TOKEN_STEPS = [
  'get Namespace kube-system: 200',
  'create SelfSubjectReview for the pasted login: 201',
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

/**
 * On the form to add a cluster, with its name already in place: pastes `kubeconfig` and sets the cluster up. The button is
 * checked first, while the page holds nothing secret: the form runs in the browser, which sends a paste only where it
 * sends a password, as on http://localhost.
 */
export async function pasteAndSetUp(page: Page, kubeconfig: string): Promise<void> {
  const setUp = page.getByRole('button', { name: 'Set up', exact: true });
  await expect(setUp).toBeEnabled();
  await fillSecret(page.getByLabel('Kubeconfig', { exact: true }), kubeconfig);
  await setUp.click();
}

/** Whether `text` is on the page, as a boolean, so a failing wait prints no part of a paste. */
export const shows = async (page: Page, text: string): Promise<boolean> => (await page.getByText(text, { exact: true }).filter({ visible: true }).count()) > 0;

/** The setup's step lines the page shows, in order. */
export async function stepLines(page: Page): Promise<string[]> {
  return (await page.getByRole('listitem').allTextContents()).map((text) => text.trim()).filter((text) => STEP_LINE.test(text));
}

/**
 * Every line the page lists for the setup, in order: its steps and its notes, each note in its place between the steps.
 * The result is not among them: the page shows it below the list.
 */
export async function setupLines(page: Page): Promise<string[]> {
  return (await page.getByRole('list', { name: 'Setup steps', exact: true }).getByRole('listitem').allTextContents()).map((text) => text.trim());
}

/** The user netatlas reads atlas-b with: the ServiceAccount of the access release scripts/e2e/kubescape.sh installs there. */
export const NETATLAS_IN_ATLAS_B = 'system:serviceaccount:netatlas-access:netatlas';

/**
 * How long RBAC may take to answer a change of a binding: the authorizer reads bindings from its watch, so a can-i asked
 * right after a create or a delete may still answer as before. A watch delivers within a second; the rest is margin.
 */
export const RBAC_MS = 30_000;

/** A Kubernetes object as `kubectl get -o json` prints it. */
export interface KubeObject {
  readonly kind: string;
  readonly metadata: { readonly name: string } & Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

const isKubeObject = (v: unknown): v is KubeObject =>
  typeof v === 'object' && v !== null && typeof (v as KubeObject).kind === 'string' && typeof (v as KubeObject).metadata?.name === 'string';

/**
 * atlas-b's ClusterRole and ClusterRoleBinding netatlas-writer as JSON, role first. atlas-b's access release makes them
 * (scripts/e2e/kubescape.sh installs it with access.writer=true), and they let netatlas's account write NetworkPolicies
 * in atlas-b. They are RBAC objects, which hold no Secret and nothing secret, and they keep Helm's label and annotations,
 * so one made again from them is still the release's.
 */
export function readWriterObjects(): KubeObject[] {
  const list: unknown = JSON.parse(kubectl(ATLAS_B, 'get', 'clusterrole/netatlas-writer', 'clusterrolebinding/netatlas-writer', '--output', 'json'));
  const items: unknown = typeof list === 'object' && list !== null ? (list as { items?: unknown }).items : undefined;
  if (!Array.isArray(items) || items.length !== 2 || !items.every(isKubeObject)) throw new Error("atlas-b's netatlas-writer role and binding could not be read as two objects");
  return items;
}

/** What kubectl answers when asked whether netatlas's account may update NetworkPolicies anywhere in atlas-b: yes or no. */
const netatlasMayUpdatePolicies = (): string => canI(ATLAS_B, 'update', 'networkpolicies', '--as', NETATLAS_IN_ATLAS_B);

/** Waits until kubectl answers `answer` when asked whether netatlas's account may update NetworkPolicies in atlas-b. */
export async function expectNetatlasMayUpdatePolicies(answer: 'yes' | 'no'): Promise<void> {
  await expect.poll(netatlasMayUpdatePolicies, { message: "kubectl auth can-i update networkpolicies as netatlas's account in atlas-b", timeout: RBAC_MS }).toBe(answer);
}

/**
 * The metadata the API server writes for an object it stores: a create that names the old object's resourceVersion is
 * refused, and its uid, creationTimestamp and managedFields belong to the object that is gone.
 */
const STORED_FIELDS = ['uid', 'resourceVersion', 'creationTimestamp', 'managedFields'];

/**
 * Creates again each of `objects` that atlas-b no longer has, as readWriterObjects read them, then waits until netatlas's
 * account may update NetworkPolicies again.
 */
export async function restoreWriterObjects(objects: readonly KubeObject[]): Promise<void> {
  for (const object of objects) {
    const absent = kubectl(ATLAS_B, 'get', `${object.kind.toLowerCase()}/${object.metadata.name}`, '--ignore-not-found', '--output', 'name') === '';
    const metadata = Object.fromEntries(Object.entries(object.metadata).filter(([key]) => !STORED_FIELDS.includes(key)));
    if (absent) createObject(ATLAS_B, { ...object, metadata });
  }
  await expectNetatlasMayUpdatePolicies('yes');
}
