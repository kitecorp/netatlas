import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { Rule } from '@/server/sources/reader-kinds.fixture';

/** The repository's root, where the chart tests run helm. */
export const root = fileURLToPath(new URL('../../', import.meta.url));

export interface Manifest {
  kind: string;
  metadata: { name: string; namespace?: string; annotations?: Record<string, string>; labels?: Record<string, string> };
  type?: string;
  data?: Record<string, string>;
  rules?: Rule[];
  roleRef?: { apiGroup: string; kind: string; name: string };
  subjects?: { kind: string; apiGroup?: string; name: string; namespace?: string }[];
  spec?: Record<string, never>;
}

/**
 * Runs helm in the repository root; `args` follow `helm <command> <release> charts/netatlas`, the release `t` unless named.
 * Without --namespace, helm takes the namespace of the machine's current kubectl context, so the rows set the one a
 * cluster starts with, as on a runner with no kubeconfig; a --namespace in `args` still wins.
 */
export function helm(command: 'template' | 'install', args: string[], release = 't') {
  const run = spawnSync('helm', [command, release, 'charts/netatlas', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, HELM_NAMESPACE: 'default' } });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** The status of `helm install --dry-run=client` and the lines of the notes it prints, without the blank ones. */
export function notes(args: string[], release = 't'): [number | null, string[]] {
  const run = helm('install', [...args, '--dry-run=client'], release);
  return [run.status, run.stdout.slice(run.stdout.indexOf('NOTES:') + 'NOTES:'.length).trim().split('\n').filter((l) => l !== '')];
}

/**
 * Each object of a multi-document YAML text such as helm prints, with the chart file its `# Source:` line names, a
 * comment that parsing the whole text as documents drops: `netatlas/templates/...` for the chart's own objects,
 * `netatlas/charts/kubescape-operator/...` for Kubescape's, and '' where there is none.
 */
export const objects = (yaml: string) =>
  yaml
    .split(/^---$/m)
    .map((text) => ({ source: text.match(/^# Source: (.*)$/m)?.[1] ?? '', doc: parse(text) as Manifest | null }))
    .filter((part): part is { source: string; doc: Manifest } => part.doc !== null);
