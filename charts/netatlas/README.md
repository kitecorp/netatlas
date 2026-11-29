# netatlas

netatlas shows the NetworkPolicies and Istio AuthorizationPolicies of every Kubernetes cluster you run from one place, and compares them with the traffic Istio records. It edits a NetworkPolicy as a draft in your browser, which ends in Copy YAML for git or in Apply with your own token.

## What it needs and what it may do

- netatlas runs as one pod, installed with its Helm chart in any cluster.
- netatlas watches namespaces, pods, ReplicaSets, Jobs, DaemonSets, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config: no other ConfigMap is read. Where Kubescape is installed, it lists and reads Kubescape's results, four kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them. It never reads Secrets.
- For a cluster read with `login.type: inCluster`, the chart's ClusterRole grants get, list and watch on what it watches, list on Kubescape's two kinds of summaries, get and list on its images' lists of vulnerabilities and get on its full configuration scans, and nothing else. It cannot read Secrets and cannot change anything. A release upgraded from before 0.3.0 gets the rules for Kubescape's results with `helm upgrade`; a cluster read with a token or with the pod's AWS role needs its own access applied again ([Grant the access again](https://kitecorp.github.io/netatlas/docs/findings.html#grant-the-access-again)).
- Apply writes the draft with your own token, so Kubernetes decides whether you may change the policy. The token is sent in that one request and is not stored, logged or shown again.
- The Traffic and Outbound views need Istio in the cluster, and a Prometheus that scrapes Istio's proxies: the sidecars, and in ambient mode ztunnel. netatlas does not install Prometheus, and reading traffic changes nothing in a cluster.
- netatlas has no login of its own: anyone who reaches it sees every cluster's policies, the traffic measured between their workloads and the outside hosts they call, and the vulnerabilities and failed controls Kubescape found in each workload, with a list of the open workloads that have a critical or high vulnerability. Protect an ingress to it, and serve it over TLS ([The ingress](https://kitecorp.github.io/netatlas/docs/install.html#the-ingress)).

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
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.3.0 --namespace netatlas --create-namespace -f values.yaml
kubectl -n netatlas port-forward svc/netatlas 3000:80
```

To read other clusters with a token or with the pod's AWS role on EKS, see [Clusters](https://kitecorp.github.io/netatlas/docs/clusters.html) and [EKS](https://kitecorp.github.io/netatlas/docs/eks.html).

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

A Prometheus with a login, a private CA or the metrics of several clusters: [Traffic](https://kitecorp.github.io/netatlas/docs/traffic.html#connect-netatlas-to-prometheus).

## Findings

To show what Kubescape found in each workload, install Kubescape in the cluster: [Install Kubescape](https://kitecorp.github.io/netatlas/docs/findings.html#install-kubescape). netatlas reads its results and starts no scan.

## Values

| Value | What it is for | Default |
|---|---|---|
| `image` | The image netatlas runs (`repository`, `tag`, `pullPolicy`). | `ghcr.io/kitecorp/netatlas`, with an empty tag, which means the chart's appVersion, and `IfNotPresent` |
| `serviceAccount` | Annotations on the ServiceAccount, such as the AWS role on EKS. | none |
| `podAnnotations` | Annotations on the pod. | none |
| `clusters` | The clusters netatlas reads, and how it logs in to each. The install fails until it lists one. | empty |
| `ingress` | An Ingress for netatlas (`enabled`, `className`, `annotations`, `host`, `tls.secretName`). | off |
| `resources` | The pod's resources. | requests 100m CPU and 256Mi memory, limit 512Mi memory |

Every field is described under [Values](https://kitecorp.github.io/netatlas/docs/install.html#values).

## Documentation and source

- [Documentation](https://kitecorp.github.io/netatlas/):
  - [Install](https://kitecorp.github.io/netatlas/docs/install.html)
  - [Clusters](https://kitecorp.github.io/netatlas/docs/clusters.html)
  - [EKS](https://kitecorp.github.io/netatlas/docs/eks.html)
  - [Policy map](https://kitecorp.github.io/netatlas/docs/policy-map.html)
  - [Open workloads](https://kitecorp.github.io/netatlas/docs/open-workloads.html)
  - [Istio AuthorizationPolicies](https://kitecorp.github.io/netatlas/docs/istio-authorization-policies.html)
  - [Egress the mesh needs](https://kitecorp.github.io/netatlas/docs/mesh-egress.html)
  - [Editing and Apply](https://kitecorp.github.io/netatlas/docs/editing.html)
  - [Traffic](https://kitecorp.github.io/netatlas/docs/traffic.html)
  - [Outbound](https://kitecorp.github.io/netatlas/docs/outbound.html)
  - [Findings](https://kitecorp.github.io/netatlas/docs/findings.html)
  - [What netatlas does not do yet](https://kitecorp.github.io/netatlas/docs/todo.html)
- Source: https://github.com/kitecorp/netatlas
- Issues: https://github.com/kitecorp/netatlas/issues

Licence: Apache-2.0 ([LICENSE](https://github.com/kitecorp/netatlas/blob/master/LICENSE)).
