import { kubescapeSourcesLabel } from '@/model/findings-status';
import { EKS_EARLIER_EXAMPLE } from '@/model/help-links';
import { KUBESCAPE_CHART } from '@/model/kubescape';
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

/** netatlas's own version and the Kubescape chart it was tested with, which connectionsNote tells a Kubescape that does not serve the connections. */
export const RELEASE_VERSIONS = { netatlas: packageJson.version, kubescape: KUBESCAPE_CHART } as const;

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
  /** A page of the docs the text sends the person to, which the pages render as their other doc links. */
  readonly link?: { readonly text: string; readonly href: string };
}

/**
 * How to give netatlas the read rules for Kubescape's kinds again, for each way its access to `c` can have
 * been given: the three rules of reader-rules.yaml that grant each of Kubescape's kinds only the verbs netatlas
 * uses on it. The registry says only how netatlas logs in, not how its access was granted, so each way is
 * worded as a condition, this cluster's way first. A token login's access can come from the chart in reader
 * mode or from the file, so it gets both, the chart first, and the file's hint starts with "Otherwise" because
 * it follows the chart's; any login may read a cluster whose access was set up that way, so every login gets
 * them. An EKS login's access comes from the chart in reader mode, whose binding names the group the access entry
 * maps netatlas's IAM role to, so its hint installs or upgrades that chart with token.create=false, which removes
 * the reader token: it is shown for an EKS login only, never to a cluster read with that token. It points to the
 * EKS page first for a cluster the Terraform example of 0.3.1 or earlier set up, because that example made its own
 * ClusterRole netatlas-reader, which Helm refuses to install over, and Helm's refusal names no fix. The in-cluster
 * hint upgrades the chart netatlas runs from, so it is shown where netatlas runs in the cluster only. Each command
 * names the cluster it acts on, so it is not run against whichever cluster the kubeconfig has current. The file
 * and the chart are those of the release running, whose version the release check holds package.json to: a
 * checkout's copy of the file may hold other rules, and a fixed version would one day be an older one. The chart
 * is upgraded with --reset-then-reuse-values, because Helm's flag that only reuses the values keeps the previous
 * chart's defaults too, so a value the new chart adds would be missing and one it changes would keep its old
 * default.
 */
export function grantHint(c: ClusterConfig): readonly GrantHint[] {
  const version = packageJson.version;
  const hints: Readonly<Record<LoginType, readonly GrantHint[]>> = {
    token: [
      {
        login: 'token',
        text: `If you installed netatlas's chart in reader mode in ${c.name}, upgrade it:`,
        command: `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${version} --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values`,
      },
      {
        login: 'token',
        text: 'Otherwise apply the reader access of this release again:',
        command: `kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v${version}/deploy/reader-access.yaml`,
      },
    ],
    eks: [
      {
        login: 'eks',
        text: `If netatlas reads ${c.name} through an EKS access entry, install or upgrade netatlas's chart in reader mode there: it binds its ClusterRole to the group netatlas.dev:netatlas, which the access entry maps netatlas's IAM role to. If the Terraform example of 0.3.1 or earlier set this cluster up, follow the EKS page of the docs first.`,
        command: `helm upgrade --install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${version} --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader --set token.create=false --reset-then-reuse-values`,
        link: { text: 'How to upgrade a cluster an earlier example set up', href: EKS_EARLIER_EXAMPLE },
      },
    ],
    inCluster: [
      {
        login: 'inCluster',
        text: `If netatlas runs in ${c.name}, upgrade its chart to give its role the new read rules:`,
        command: `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${version} --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values`,
      },
    ],
  };
  return c.login.type === 'token' ? hints.token : [...hints[c.login.type], ...hints.token];
}
