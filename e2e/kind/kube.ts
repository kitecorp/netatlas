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
