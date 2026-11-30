# netatlas

netatlas shows the NetworkPolicies and Istio AuthorizationPolicies of every Kubernetes cluster you run from one place, and compares them with the traffic Istio records and the calls Kubescape's node agent saw. It edits a NetworkPolicy as a draft in your browser, which ends in Copy YAML for git or in Apply with your own token, and creates the NetworkPolicy Kubescape suggests for a workload with your own token.

## What it needs and what it may do

- The chart has two modes. In ui mode, the default, netatlas runs as one pod in the cluster you install it in. In reader mode the chart installs only the read access, in a cluster netatlas reads, binds it to its ServiceAccount and to the group `netatlas.dev:netatlas`, and runs no netatlas ([Reader mode](https://netatlas.dev/docs/reader-mode.html#what-to-know-before-you-install-it)). In either mode it can install Kubescape ([Kubescape](https://netatlas.dev/docs/kubescape.html)).
- netatlas watches namespaces, pods, ReplicaSets, Jobs, DaemonSets, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config: no other ConfigMap is read. Where Kubescape is installed, it lists and reads Kubescape's results, the connections it saw and the NetworkPolicies it suggests, six kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them. It never reads Secrets.
- For a cluster read with `login.type: inCluster`, the chart's ClusterRole grants get, list and watch on what it watches, list on Kubescape's two kinds of summaries, get and list on its images' lists of vulnerabilities and its container profiles, get on its full configuration scans and its generated network policies, and nothing else. It cannot read Secrets and cannot change anything. Reader mode grants the same rules. A release upgraded from before 0.4.0 gets the rules it lacks for Kubescape's kinds with `helm upgrade`; a cluster read with a token or with the pod's AWS role needs its own access upgraded or applied again ([Grant the access again](https://netatlas.dev/docs/findings.html#grant-the-access-again)).
- Apply and Create policy write with your own token, so Kubernetes decides whether you may change or create the policy. The token is sent in that one request and is not stored, logged or shown again.
- The Traffic page, and Outbound, its part under the map, need Istio in the cluster for the calls they measure, and a Prometheus that scrapes Istio's proxies: the sidecars, and in ambient mode ztunnel. netatlas does not install Prometheus, and reading traffic changes nothing in a cluster.
- netatlas has no login of its own: anyone who reaches it sees every cluster's policies, the traffic measured between their workloads and the outside hosts they call, the connections Kubescape saw between them and the NetworkPolicy it suggests for each, and the vulnerabilities and failed controls Kubescape found in each workload, with a list of the open workloads that have a critical or high vulnerability. They can also send a token of their own through netatlas to every cluster it reads, where the token's own rights decide what it may do. Protect an ingress to it, and serve it over TLS ([The ingress](https://netatlas.dev/docs/install.html#the-ingress)).

## Install

Install it in a cluster and let it read that cluster with its own ServiceAccount. Write `values.yaml`:

```yaml
clusters:
  - name: my-cluster
    login:
      type: inCluster
```

Then install the chart and open netatlas on http://localhost:3000:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --namespace netatlas --create-namespace -f values.yaml
kubectl -n netatlas port-forward svc/netatlas 3000:80
```

Each other cluster netatlas reads takes this chart in reader mode, which installs only the read access there ([Reader mode](https://netatlas.dev/docs/reader-mode.html)). To read other clusters with a token or with the pod's AWS role on EKS, see [Clusters](https://netatlas.dev/docs/clusters.html) and [EKS](https://netatlas.dev/docs/eks.html).

## Traffic and Outbound

To show traffic and what leaves the cluster, name the cluster's Prometheus too. A Prometheus inside the cluster, with no login, needs only its address:

```yaml
clusters:
  - name: my-cluster
    login:
      type: inCluster
    prometheus:
      url: http://prometheus.istio-system:9090
```

A Prometheus with a login, a private CA or the metrics of several clusters: [Traffic](https://netatlas.dev/docs/traffic.html#connect-netatlas-to-prometheus).

## Findings

To show what Kubescape found in each workload, the calls its node agent saw and the NetworkPolicy it suggests for each, turn Kubescape on in this chart with `--set kubescape-operator.enabled=true` ([Kubescape](https://netatlas.dev/docs/kubescape.html)). A cluster that keeps a Kubescape of its own installs it with Kubescape's own chart ([Install Kubescape](https://netatlas.dev/docs/findings.html#install-kubescape)). netatlas reads its results and starts no scan.

## Values

| Value | What it is for | Default |
|---|---|---|
| `mode` | `ui` runs netatlas. `reader` installs only the read access, in a cluster netatlas reads. | `ui` |
| `token.create` | Reader mode only: whether the chart creates the token Secret `netatlas-reader-token`. | `true` |
| `image` | The image netatlas runs (`repository`, `tag`, `pullPolicy`). | `ghcr.io/kitecorp/netatlas`, with an empty tag, which means the chart's appVersion, and `IfNotPresent` |
| `serviceAccount` | Annotations on the ServiceAccount, such as the AWS role on EKS. | none |
| `podAnnotations` | Annotations on the pod. | none |
| `clusters` | The clusters netatlas reads, and how it logs in to each. In ui mode the install fails until it lists one; reader mode takes none. | empty |
| `ingress` | An Ingress for netatlas (`enabled`, `className`, `annotations`, `host`, `tls.secretName`). | off |
| `resources` | The pod's resources. | requests 100m CPU and 256Mi memory, limit 512Mi memory |
| `kubescape-operator` | Kubescape's chart: `enabled`, and the values netatlas's chart sets for it ([Kubescape](https://netatlas.dev/docs/kubescape.html#the-values-netatlass-chart-sets)). | off |

Every field is described under [Values](https://netatlas.dev/docs/install.html#values).

## Documentation and source

- [Documentation](https://netatlas.dev/):
  - [Install](https://netatlas.dev/docs/install.html)
  - [Reader mode](https://netatlas.dev/docs/reader-mode.html)
  - [Clusters](https://netatlas.dev/docs/clusters.html)
  - [EKS](https://netatlas.dev/docs/eks.html)
  - [Policy map](https://netatlas.dev/docs/policy-map.html)
  - [Open workloads](https://netatlas.dev/docs/open-workloads.html)
  - [Istio AuthorizationPolicies](https://netatlas.dev/docs/istio-authorization-policies.html)
  - [Egress the mesh needs](https://netatlas.dev/docs/mesh-egress.html)
  - [Editing and Apply](https://netatlas.dev/docs/editing.html)
  - [Traffic](https://netatlas.dev/docs/traffic.html)
  - [Outbound](https://netatlas.dev/docs/outbound.html)
  - [Findings](https://netatlas.dev/docs/findings.html)
  - [Kubescape](https://netatlas.dev/docs/kubescape.html)
  - [Connections](https://netatlas.dev/docs/connections.html)
  - [Suggested policies](https://netatlas.dev/docs/suggested-policies.html)
  - [What netatlas does not do yet](https://netatlas.dev/docs/todo.html)
- Source: https://github.com/kitecorp/netatlas
- Issues: https://github.com/kitecorp/netatlas/issues

Licence: Apache-2.0 ([LICENSE](https://github.com/kitecorp/netatlas/blob/master/LICENSE)).

## Made by

netatlas is made by the team behind [Transferify](https://transferify.eu) ([transferify.ro](https://transferify.ro) in Romania).
