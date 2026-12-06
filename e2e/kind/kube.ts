import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** kind's contexts of the battery's two clusters: atlas-a runs netatlas, atlas-b is the cluster it reads from outside. */
export const ATLAS_A = 'kind-atlas-a';
export const ATLAS_B = 'kind-atlas-b';

/**
 * Runs kubectl against one kind cluster's context (`kind-atlas-a`) and returns what it prints.
 * Its output is returned, never logged, so a command that reads a token does not print it.
 */
export function kubectl(context: string, ...args: string[]): string {
  return execFileSync('kubectl', ['--context', context, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Applies one object, written as a plain object in the journey, through kubectl's standard input. */
export function applyObject(context: string, object: object): string {
  return execFileSync('kubectl', ['--context', context, 'apply', '-f', '-'], { encoding: 'utf8', input: JSON.stringify(object), stdio: ['pipe', 'pipe', 'pipe'] });
}

/** One object as a cluster holds it, ready to be applied again, with the field manager that owns it. */
export interface OwnedObject {
  readonly kind: string;
  readonly name: string;
  readonly object: Readonly<Record<string, unknown>>;
  readonly manager: string;
}

/**
 * The metadata the API server writes for an object it stores: an apply that names the old object's resourceVersion is
 * refused, and its uid, creationTimestamp and managedFields belong to the object that is gone.
 */
const STORED_FIELDS: readonly string[] = ['uid', 'resourceVersion', 'creationTimestamp', 'managedFields'];

/** The managers in a read object's managedFields, in their order, each with how it wrote: Apply or Update. */
function managedFieldsOf(read: Readonly<Record<string, unknown>>): { readonly manager: string; readonly operation: string }[] {
  const metadata = read.metadata;
  const fields = typeof metadata === 'object' && metadata !== null ? (metadata as { managedFields?: unknown }).managedFields : undefined;
  if (!Array.isArray(fields)) return [];
  return fields.map((entry: unknown) => {
    const { manager, operation } = (typeof entry === 'object' && entry !== null ? entry : {}) as { manager?: unknown; operation?: unknown };
    return { manager: typeof manager === 'string' ? manager : '', operation: typeof operation === 'string' ? operation : '' };
  });
}

/** One object, named as kubectl names it (`rolebinding/netatlas-logs`), read as JSON with its managed fields. */
function readWithManagedFields(context: string, namespace: string | null, target: string): Record<string, unknown> {
  const scope = namespace === null ? [] : ['--namespace', namespace];
  const read: unknown = JSON.parse(kubectl(context, ...scope, 'get', target, '--show-managed-fields', '--output', 'json'));
  if (typeof read !== 'object' || read === null || typeof (read as { kind?: unknown }).kind !== 'string') throw new Error(`kubectl gave ${target} as no object`);
  return read as Record<string, unknown>;
}

/**
 * Reads one object to put it back later as it was, owner included: the field manager that applied it (a Helm release's
 * `helm`), else the first that wrote it, and the object without the metadata the API server writes.
 */
export function readOwned(context: string, namespace: string | null, target: string): OwnedObject {
  const read = readWithManagedFields(context, namespace, target);
  const managers = managedFieldsOf(read);
  const manager = (managers.find((m) => m.operation === 'Apply') ?? managers[0])?.manager;
  if (manager === undefined || manager === '') throw new Error(`${target} names no field manager`);
  const metadata = Object.fromEntries(Object.entries(read.metadata as Record<string, unknown>).filter(([key]) => !STORED_FIELDS.includes(key)));
  return { kind: read.kind as string, name: String(metadata.name), object: { ...read, metadata }, manager };
}

/** The names of the field managers of one object, in their order: who owns its fields now. */
export function fieldManagers(context: string, namespace: string | null, target: string): string[] {
  return managedFieldsOf(readWithManagedFields(context, namespace, target)).map((m) => m.manager);
}

/**
 * Puts back an object readOwned read, owned by the field manager that owned it. A Helm release applies its objects on the
 * server side and does not force conflicts: one put back by a plain apply or a create is owned by kubectl's manager
 * instead, and the release's next upgrade that changes a label of it is refused as a conflict.
 */
export function applyOwned(context: string, owned: OwnedObject): string {
  const args = ['--context', context, 'apply', '--server-side', `--field-manager=${owned.manager}`, '--force-conflicts', '-f', '-'];
  return execFileSync('kubectl', args, { encoding: 'utf8', input: JSON.stringify(owned.object), stdio: ['pipe', 'pipe', 'pipe'] });
}

/**
 * Creates one object, written as a plain object in the journey, as scripts/e2e/kubescape.sh writes Kubescape's
 * records: create, because storage gives a written object its own uid; --validate=false, because storage's
 * published schema refuses its own records.
 */
export function createObject(context: string, object: object): string {
  return execFileSync('kubectl', ['--context', context, 'create', '--validate=false', '-f', '-'], { encoding: 'utf8', input: JSON.stringify(object), stdio: ['pipe', 'pipe', 'pipe'] });
}

/** A short-lived token for a ServiceAccount, as a person would paste it into Apply. It is never printed. */
export function createToken(context: string, namespace: string, account: string, duration = '15m'): string {
  return kubectl(context, '--namespace', namespace, 'create', 'token', account, '--duration', duration).trim();
}

/** What `kubectl auth can-i <args>` prints, `yes` or `no`: it exits 1 for no, which is an answer, not a failure. */
export function canI(context: string, ...args: string[]): string {
  return spawnSync('kubectl', ['--context', context, 'auth', 'can-i', ...args], { encoding: 'utf8' }).stdout.trim();
}

/**
 * Runs helm against one kind cluster's context from the repository's root, so `charts/netatlas` names this repository's
 * chart, and returns its exit status with what it printed. A refusal is an answer the caller compares, not a throw.
 * Nothing is printed here, and no caller asks helm for a release's values.
 */
export function helm(context: string, ...args: string[]): { status: number; stdout: string; stderr: string } {
  // Read when called: Playwright loads this file as CommonJS, where __dirname is this folder, and the Vitest projects
  // that import kubectl from it never call helm.
  const run = spawnSync('helm', ['--kube-context', context, ...args], { cwd: join(__dirname, '../..'), encoding: 'utf8' });
  if (run.error !== undefined) throw run.error;
  if (run.status === null) throw new Error(`helm ${args[0] ?? ''} was stopped by ${run.signal ?? 'a signal'}`);
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}
