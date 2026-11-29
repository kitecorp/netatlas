import { kubescapeSourcesLabel } from '@/model/findings-status';
import { trafficSourcesLabel } from '@/model/traffic-status';
import packageJson from '../../package.json';
import type { ClusterSnapshot } from '@/model/types';
import type { ClusterConfig } from './registry';
import type { Store } from './store';

/** Every cluster in the registry's order, as the views read it. */
export function snapshots(store: Store): ClusterSnapshot[] {
  return [...store.clusters.values()].map(({ config, ...rest }) => ({ name: config.name, ...rest }));
}

/** One cluster as the views read it, or undefined for a name the registry does not list. */
export function snapshotOf(store: Store, cluster: string): ClusterSnapshot | undefined {
  const entry = store.clusters.get(cluster);
  if (!entry) return undefined;
  const { config, ...rest } = entry;
  return { name: config.name, ...rest };
}

/** What the frame shows on every page. */
export interface FrameData {
  /** The clusters by name, in the registry's order. */
  readonly names: string[];
  /** How many of them answer now. */
  readonly reachable: number;
  /** How many of the Prometheus sources answer now (`Prometheus, 1 of 2`), and whether any does; null when no cluster names one. */
  readonly trafficSources: { readonly label: string; readonly live: boolean } | null;
  /** How many clusters Kubescape was read from (`Kubescape, 1 of 2`), and whether any was: every cluster has a findings source. */
  readonly findingsSources: { readonly label: string; readonly live: boolean };
}

export function frameOf(store: Store | undefined): FrameData {
  const entries = [...(store?.clusters.values() ?? [])];
  const views = store ? snapshots(store) : [];
  const label = trafficSourcesLabel(views);
  return {
    names: entries.map((e) => e.config.name),
    reachable: entries.filter((e) => e.status.state === 'reachable').length,
    trafficSources: label === null ? null : { label, live: entries.some((e) => e.traffic?.status.state === 'reachable') },
    findingsSources: { label: kubescapeSourcesLabel(views), live: entries.some((e) => e.findings.state === 'read') },
  };
}

/** How a person gets a token for Apply on this cluster: on EKS the command names the cluster netatlas reads. */
export function tokenHint(c: ClusterConfig): string {
  return c.login.type === 'eks'
    ? `On EKS: aws eks get-token --cluster-name ${c.login.clusterName} --region ${c.login.region} --query status.token --output text`
    : 'kubectl create token <account> --duration 15m';
}

export type LoginType = ClusterConfig['login']['type'];

export interface GrantHint {
  readonly login: LoginType;
  readonly text: string;
  readonly command: string;
}

/**
 * How to give netatlas the read rules for Kubescape's results again, for each way it can log in to `c`: the
 * three rules of reader-rules.yaml that grant each of Kubescape's kinds only the verbs netatlas uses on it.
 * The registry says only how netatlas logs in, not how its access was granted, so each way is worded as a
 * condition, this cluster's way first and the other two after it. The file, the chart and the tag the
 * Terraform example is checked out at are those of the release running, whose version the release check holds
 * package.json to: a checkout's copy of the file may hold other rules, and a fixed version would one day be an
 * older one. The tag is fetched by the repository's address, because the checkout's origin may be a fork made
 * before the tag, and terraform init runs before the apply, because a later tag may need other providers.
 */
export function grantHint(c: ClusterConfig): readonly GrantHint[] {
  const hints: Readonly<Record<LoginType, GrantHint>> = {
    token: {
      login: 'token',
      text: `If netatlas reads ${c.name} with a token, apply the reader access of this release again:`,
      command: `kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v${packageJson.version}/deploy/reader-access.yaml`,
    },
    eks: {
      login: 'eks',
      text: `If netatlas reads ${c.name} through an EKS access entry, apply the Terraform example of this release again, in examples/terraform/eks-access of that cluster's checkout, where Terraform keeps its state:`,
      command: `git fetch https://github.com/kitecorp/netatlas.git tag v${packageJson.version} && git checkout v${packageJson.version} && terraform init && terraform apply`,
    },
    inCluster: {
      login: 'inCluster',
      text: `If netatlas runs in ${c.name}, upgrade its chart to give its role the new read rules:`,
      command: `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${packageJson.version} --namespace netatlas --reuse-values`,
    },
  };
  const order: readonly LoginType[] = ['token', 'eks', 'inCluster'];
  return [c.login.type, ...order.filter((l) => l !== c.login.type)].map((l) => hints[l]);
}
