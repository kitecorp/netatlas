import { expect, it } from 'vitest';
import type { ClusterConfig } from './registry';
import { type GrantHint, grantHint, type LoginType, tokenHint } from './views';

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

const tokenCluster = (name: string): ClusterConfig => ({ name, server: 'https://10.0.0.1:6443', ca: { data: 'Q0E=' }, login: { type: 'token', tokenFile: '/t' }, istio: ISTIO });
const eksCluster = (name: string): ClusterConfig => ({ name, server: 'https://x.eks.amazonaws.com', ca: { data: 'Q0E=' }, login: { type: 'eks', clusterName: 'prod-eu', region: 'eu-central-1' }, istio: ISTIO });
const inCluster = (name: string): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: ISTIO });

it.each<[string, ClusterConfig, string]>([
  ['an EKS cluster names its cluster and region', eksCluster('prod-eu-1'), 'On EKS: aws eks get-token --cluster-name prod-eu --region eu-central-1 --query status.token --output text'],
  ['a token cluster', tokenCluster('dev'), 'kubectl create token <account> --duration 15m'],
  ['the cluster netatlas runs in', inCluster('here'), 'kubectl create token <account> --duration 15m'],
])('tokenHint: %s', (_name, c, expected) => {
  expect(tokenHint(c)).toBe(expected);
});

// A token login's access came from the chart in reader mode or from the file, and the registry does not say
// which, so it gets both hints, the chart first. The EKS hint's command makes no reader token
// (token.create=false), which would take away the one a token login reads with, so only an EKS login gets it;
// the in-cluster hint upgrades the chart netatlas runs from, so only the cluster netatlas runs in gets it.
it.each<[string, ClusterConfig, LoginType[]]>([
  ['a token login', tokenCluster('atlas-b'), ['token', 'token']],
  ['EKS', eksCluster('atlas-b'), ['eks', 'token', 'token']],
  ['in the cluster', inCluster('atlas-b'), ['inCluster', 'token', 'token']],
])("grant hint order %#: %s, this cluster's way first", (_n, c, order) => expect(grantHint(c).map((h) => h.login)).toStrictEqual(order));

// The findings page keys each hint by its command, because a token login's two hints share their login, so
// no two hints may carry the same command.
it.each<[string, ClusterConfig, number]>([
  ['a token login', tokenCluster('atlas-b'), 2],
  ['EKS', eksCluster('atlas-b'), 3],
  ['in the cluster', inCluster('atlas-b'), 3],
])('grant hints for %s: as many different commands as hints', (_n, c, count) => {
  const hints = grantHint(c);
  expect([hints.length, new Set(hints.map((h) => h.command)).size]).toStrictEqual([count, count]);
});

// The registry says only how netatlas logs in, not how its access was granted, so each way is worded as a
// condition. The file and the chart are this release's: a checkout's copy may hold other rules, and a newer
// netatlas reading this hint would be told to install an older chart. The chart is upgraded with
// --reset-then-reuse-values, which keeps the values a person set and takes the new chart's own for the rest,
// so a value the new chart adds is never left unset. Each command names the cluster it acts on, as the kubectl
// one does, so it is not run against whichever cluster the person's kubeconfig has current. Each login's hints
// are read from a cluster of that login.
it.each<[LoginType, ClusterConfig, GrantHint[]]>([
  [
    'token',
    tokenCluster('atlas-b'),
    [
      {
        login: 'token',
        text: "If you installed netatlas's chart in reader mode in atlas-b, upgrade it:",
        command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values',
      },
      {
        login: 'token',
        text: 'Otherwise apply the reader access of this release again:',
        command: 'kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.4.0/deploy/reader-access.yaml',
      },
    ],
  ],
  [
    'eks',
    eksCluster('atlas-b'),
    [
      {
        login: 'eks',
        text: "If netatlas reads atlas-b through an EKS access entry, install or upgrade netatlas's chart in reader mode there: it binds its ClusterRole to the group netatlas.dev:netatlas, which the access entry maps netatlas's IAM role to. If the Terraform example of 0.3.1 or earlier set this cluster up, follow the EKS page of the docs first.",
        command:
          'helm upgrade --install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader --set token.create=false --reset-then-reuse-values',
        link: { text: 'How to upgrade a cluster an earlier example set up', href: 'https://netatlas.dev/docs/eks.html#a-cluster-set-up-with-an-earlier-example' },
      },
    ],
  ],
  [
    'inCluster',
    inCluster('atlas-b'),
    [
      {
        login: 'inCluster',
        text: 'If netatlas runs in atlas-b, upgrade its chart to give its role the new read rules:',
        command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values',
      },
    ],
  ],
])('grant hints for the %s login: each way as a condition, with the file and the chart of the release that runs', (login, c, expected) =>
  expect(grantHint(c).filter((h) => h.login === login)).toStrictEqual(expected));
