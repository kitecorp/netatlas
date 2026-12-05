import { expect, it } from 'vitest';
import { addedConfig } from './added';
import type { ClusterConfig } from './registry';
import { RECORD } from './setup.fixture';
import { alertsGrantHint, type GrantHint, grantHint, type LoginType, tokenHint } from './views';

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

const tokenCluster = (name: string): ClusterConfig => ({ name, server: 'https://10.0.0.1:6443', ca: { data: 'Q0E=' }, login: { type: 'token', tokenFile: '/t' }, istio: ISTIO });
const eksCluster = (name: string): ClusterConfig => ({ name, server: 'https://x.eks.amazonaws.com', ca: { data: 'Q0E=' }, login: { type: 'eks', clusterName: 'prod-eu', region: 'eu-central-1' }, istio: ISTIO });
const inCluster = (name: string): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: ISTIO });

it.each<[string, ClusterConfig, string]>([
  ['an EKS cluster names its cluster and region', eksCluster('prod-eu-1'), 'On EKS: aws eks get-token --cluster-name prod-eu --region eu-central-1 --query status.token --output text'],
  ['a token cluster', tokenCluster('dev'), 'kubectl create token <account> --duration 15m'],
  ['the cluster netatlas runs in', inCluster('here'), 'kubectl create token <account> --duration 15m'],
  ['a cluster added on the page', addedConfig('atlas-b-added', RECORD), 'kubectl create token <account> --duration 15m'],
])('tokenHint: %s', (_name, c, expected) => {
  expect(tokenHint(c)).toBe(expected);
});

// The EKS hint's command installs or upgrades the chart in access mode, which a token login's cluster may not have been
// set up with, so only an EKS login gets it; the in-cluster hint upgrades the chart netatlas runs from, so only the
// cluster netatlas runs in gets it. Any login may read a cluster whose access the chart in access mode gives, so each
// gets the token hint, and a token login gets only that one.
it.each<[string, ClusterConfig, LoginType[]]>([
  ['a token login', tokenCluster('atlas-b'), ['token']],
  ['EKS', eksCluster('atlas-b'), ['eks', 'token']],
  ['in the cluster', inCluster('atlas-b'), ['inCluster', 'token']],
])("grant hint order %#: %s, this cluster's way first", (_n, c, order) => expect(grantHint(c, 'writer').map((h) => h.login)).toStrictEqual(order));

// The findings page keys each hint by its command, so no two hints may carry the same command. A token login gets
// one hint, which shares its command with none, so only the logins with two hints have a row.
it.each<[string, ClusterConfig, number]>([
  ['EKS', eksCluster('atlas-b'), 2],
  ['in the cluster', inCluster('atlas-b'), 2],
])('grant hints for %s: as many different commands as hints', (_n, c, count) => {
  const hints = grantHint(c, 'writer');
  expect([hints.length, new Set(hints.map((h) => h.command)).size]).toStrictEqual([count, count]);
});

// The registry says only how netatlas logs in, not how its access was granted, so each way is worded as a
// condition. The chart is this release's: a newer netatlas reading this hint would be told to install an older
// chart. The chart is upgraded with --reset-then-reuse-values, which keeps the values a person set and takes the
// new chart's own for the rest, so a value the new chart adds is never left unset. Each command names the cluster
// it acts on, as the kubectl one does, so it is not run against whichever cluster the person's kubeconfig has
// current. A netatlas in mode writer applies NetworkPolicies with its access, so its EKS hint installs the writer role
// too. The upgrade of an access release ends the token an earlier release made, so the hint of a token login, which
// may read with a copy of it, says so and names the two ways on; the token hint shown second to another login keeps
// its words, since that login does not read with that token.
const EKS_TEXT =
  "If netatlas reads atlas-b through an EKS access entry, install or upgrade netatlas's chart in access mode there: it binds its ClusterRole to the group netatlas.dev:netatlas, which the access entry maps netatlas's IAM role to. If the Terraform example of 0.3.1 or earlier set this cluster up, follow the EKS page of the docs first.";
const EKS_LINK = { text: 'How to upgrade a cluster an earlier example set up', href: 'https://netatlas.dev/docs/eks.html#a-cluster-set-up-with-an-earlier-example' };
const TOKEN_COMMAND = 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values';
it.each<[string, ClusterConfig, 'writer' | 'viewer', LoginType, GrantHint[]]>([
  [
    'a token login',
    tokenCluster('atlas-b'),
    'writer',
    'token',
    [
      {
        login: 'token',
        text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it. The upgrade ends the token an earlier release made in netatlas-token: if netatlas reads atlas-b with a copy of it, list atlas-b with a token of your own making, or with clusters[].login.type: added and add it on the page.",
        command: TOKEN_COMMAND,
      },
    ],
  ],
  [
    'an EKS login in mode writer',
    eksCluster('atlas-b'),
    'writer',
    'eks',
    [
      {
        login: 'eks',
        text: EKS_TEXT,
        command:
          'helm upgrade --install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true --reset-then-reuse-values',
        link: EKS_LINK,
      },
    ],
  ],
  [
    'an EKS login in mode viewer',
    eksCluster('atlas-b'),
    'viewer',
    'eks',
    [
      {
        login: 'eks',
        text: EKS_TEXT,
        command: 'helm upgrade --install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --reset-then-reuse-values',
        link: EKS_LINK,
      },
    ],
  ],
  [
    'an EKS login, its token hint',
    eksCluster('atlas-b'),
    'writer',
    'token',
    [{ login: 'token', text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it:", command: TOKEN_COMMAND }],
  ],
  [
    'the cluster netatlas runs in',
    inCluster('atlas-b'),
    'writer',
    'inCluster',
    [
      {
        login: 'inCluster',
        text: 'If netatlas runs in atlas-b, upgrade its chart to give its role the new read rules:',
        command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values',
      },
    ],
  ],
  [
    'the cluster netatlas runs in, its token hint',
    inCluster('atlas-b'),
    'writer',
    'token',
    [{ login: 'token', text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it:", command: TOKEN_COMMAND }],
  ],
])('grant hints for %s: each way as a condition, with the chart of the release that runs', (_name, c, mode, login, expected) =>
  expect(grantHint(c, mode).filter((h) => h.login === login)).toStrictEqual(expected));

// netatlas set its own access up in a cluster added on the page, so no command of the chart gives that access again:
// setting the cluster up again from the page does.
it('grant hints for a cluster added on the page: none', () => expect(grantHint(addedConfig('atlas-b-added', RECORD), 'writer')).toStrictEqual([]));

// A cluster added on the page beside an access release gets its log Role from that release, and setting it up again
// makes nothing there; so where the role refuses the node agent's log, the Alerts page names the release's upgrade too.
// Only the Alerts page: the other pages' hints for such a cluster stay none.
it.each<[string, ClusterConfig, GrantHint[]]>([
  [
    'a cluster added on the page: the access release upgrade',
    addedConfig('atlas-b', RECORD),
    [{ login: 'token', text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it:", command: TOKEN_COMMAND }],
  ],
  [
    'a token login: the hints it has on every page',
    tokenCluster('atlas-b'),
    [
      {
        login: 'token',
        text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it. The upgrade ends the token an earlier release made in netatlas-token: if netatlas reads atlas-b with a copy of it, list atlas-b with a token of your own making, or with clusters[].login.type: added and add it on the page.",
        command: TOKEN_COMMAND,
      },
    ],
  ],
  [
    'the cluster netatlas runs in: the hints it has on every page',
    inCluster('atlas-b'),
    [
      {
        login: 'inCluster',
        text: 'If netatlas runs in atlas-b, upgrade its chart to give its role the new read rules:',
        command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values',
      },
      { login: 'token', text: "If you installed netatlas's chart in access mode in atlas-b, upgrade it:", command: TOKEN_COMMAND },
    ],
  ],
])("the Alerts page's hints for a refused log, for %s", (_name, c, expected) => expect(alertsGrantHint(c, 'writer')).toStrictEqual(expected));
