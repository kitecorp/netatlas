import { expect, it } from 'vitest';
import packageJson from '../../package.json';
import type { ClusterConfig } from './registry';
import { grantHint, tokenHint } from './views';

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

it.each<[string, ClusterConfig, ('token' | 'eks' | 'inCluster')[]]>([
  ['a token login', tokenCluster('atlas-b'), ['token', 'eks', 'inCluster']],
  ['EKS', eksCluster('atlas-b'), ['eks', 'token', 'inCluster']],
  ['in the cluster', inCluster('atlas-b'), ['inCluster', 'token', 'eks']],
])("grant hint order %#: %s, this cluster's way first", (_n, c, order) => expect(grantHint(c).map((h) => h.login)).toStrictEqual(order));

// The registry says only how netatlas logs in, not how its access was granted, so each way is worded as a
// condition. The file, the example's tag and the chart are this release's: a checkout's copy may hold other
// rules, and a newer netatlas reading this hint would be told to install an older chart.
it('grant hints: each way as a condition, with the file and the chart of the release that runs', () =>
  expect(grantHint(tokenCluster('atlas-b')).map(({ text, command }) => [text, command])).toStrictEqual([
    [
      'If netatlas reads atlas-b with a token, apply the reader access of this release again:',
      `kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v${packageJson.version}/deploy/reader-access.yaml`,
    ],
    [
      "If netatlas reads atlas-b through an EKS access entry, apply the Terraform example of this release again, in examples/terraform/eks-access of that cluster's checkout, where Terraform keeps its state:",
      'git fetch https://github.com/kitecorp/netatlas.git tag v0.3.1 && git checkout v0.3.1 && terraform init && terraform apply',
    ],
    ['If netatlas runs in atlas-b, upgrade its chart to give its role the new read rules:', `helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version ${packageJson.version} --namespace netatlas --reuse-values`],
  ]));
