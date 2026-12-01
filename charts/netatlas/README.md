# netatlas

netatlas shows the NetworkPolicies and Istio AuthorizationPolicies of every Kubernetes cluster you run from one place, and compares them with the traffic Istio records and the calls Kubescape's node agent saw. It edits a NetworkPolicy as a draft in your browser, which ends in Copy YAML for git or in Apply, with netatlas's own account or with your own token, and creates the NetworkPolicy Kubescape suggests for a workload the same way.

## What it needs and what it may do

- The chart has three modes. In writer mode, the default, netatlas runs as one pod in the cluster you install it in, behind a sign-in page, and applies NetworkPolicies with its own account for whoever is signed in. Viewer mode runs the same pod with an account that changes no NetworkPolicy. In access mode the chart installs only the read access, in a cluster netatlas reads, binds it to its ServiceAccount and to the group `netatlas.dev:netatlas`, and runs no netatlas ([Access mode](https://netatlas.dev/docs/access-mode.html#what-to-know-before-you-install-it)). In every mode it can install Kubescape ([Kubescape](https://netatlas.dev/docs/kubescape.html)).
- netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward. What they see: the policies of every cluster, the traffic measured between their workloads and the outside hosts they call, the connections Kubescape saw between them and the NetworkPolicy it suggests for each, and the vulnerabilities and failed controls Kubescape found in each workload.
- The username is `admin`. With no password set, netatlas makes one the first time it starts and keeps it in the Secret `<release>-login`, and the install notes print the command that reads it. A password of your own goes in `login.password`, or in a Secret you make and name in `login.existingSecret`; it needs 15 characters or more ([Install](https://netatlas.dev/docs/install.html#signing-in)).
- With the ingress off, the chart's NetworkPolicy keeps other pods in the cluster off netatlas, except a pod that runs in its node's own network, so `kubectl port-forward` is the way in. A cluster with no NetworkPolicy enforcer ignores it. netatlas answers only to the host names the chart knows: its Service's names (`<release>`, `<release>.<namespace>.svc` and `<release>.<namespace>.svc.cluster.local`), `ingress.host` while the ingress is on, `localhost`, IP addresses, and the names in `allowedHosts`, each a bare host name. A proxy in a pod of its own, rather than this chart's ingress, also needs `networkPolicy.enabled: false`, or a NetworkPolicy of yours that admits it.
- netatlas never reads the Secrets of the clusters it shows. The only objects of yours it changes are NetworkPolicies: by default it applies them with its own account for whoever is signed in, or you apply them with your own token. With mode viewer its account changes no NetworkPolicy. In netatlas's own namespace its account may also patch two Secrets by name, `<release>-clusters` and, while netatlas makes the password, `<release>-login`, and a patch answers with the Secret, so it reads those two. It reads no other Secret of its own cluster.
- netatlas watches namespaces, pods, ReplicaSets, Jobs, DaemonSets, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config: no other ConfigMap is read. Where Kubescape is installed, it lists and reads Kubescape's results, the connections it saw and the NetworkPolicies it suggests, six kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them.
- For a cluster read with `login.type: inCluster`, which the default `clusters` list holds, the chart's ClusterRole grants get, list and watch on what it watches, list on Kubescape's two kinds of summaries, get and list on its images' lists of vulnerabilities and its container profiles, get on its full configuration scans and its generated network policies, and nothing else. In writer mode a second ClusterRole adds create and update on NetworkPolicies, and no delete. Neither role reads Secrets. Access mode grants the reader role. A later release can add rules: a cluster read with a token or with the pod's AWS role needs its own access upgraded or applied again ([Grant the access again](https://netatlas.dev/docs/findings.html#grant-the-access-again)).
- Apply and Create policy write with netatlas's own account, in every namespace but those of `apply.refusedNamespaces` and netatlas's own, or with your own token, so Kubernetes decides whether you may change or create the policy. The token is sent in that one request and is not stored, logged or shown again.
- Clusters are added on the page: you paste a kubeconfig for a cluster once, netatlas makes its own account there, reads that account's token once, keeps only it in `<release>-clusters`, and forgets the paste ([Clusters](https://netatlas.dev/docs/clusters.html#add-a-cluster-on-the-page)).
- The Traffic page, and Outbound, its part under the map, need Istio in the cluster for the calls they measure, and a Prometheus that scrapes Istio's proxies: the sidecars, and in ambient mode ztunnel. netatlas does not install Prometheus, and reading traffic changes nothing in a cluster.

## Install

Install it in a cluster. netatlas reads that cluster with its own ServiceAccount from the start:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.0 --namespace netatlas --create-namespace
kubectl -n netatlas port-forward svc/netatlas 3000:80
```

Open http://localhost:3000 and sign in as `admin`. The password netatlas made is in the Secret `netatlas-login`:

```sh
kubectl -n netatlas get secret netatlas-login -o jsonpath='{.data.password}' | base64 -d
```

Then add each other cluster on the page: paste a kubeconfig for it once ([Clusters](https://netatlas.dev/docs/clusters.html#add-a-cluster-on-the-page)). A cluster added on the page takes no Prometheus, so it shows no traffic. To name a cluster's Prometheus, keep the cluster in your values instead: install the chart in access mode there ([Access mode](https://netatlas.dev/docs/access-mode.html)), or read an EKS cluster with the pod's AWS role ([EKS](https://netatlas.dev/docs/eks.html)).

A 0.4.0 release cannot be upgraded to 0.5.0: keep its values with `helm get values`, uninstall it, then install with them ([Install](https://netatlas.dev/docs/install.html#upgrading)).

## Traffic and Outbound

To show traffic and what leaves the cluster, name the cluster's Prometheus too. A Prometheus inside the cluster, with no login, needs only its address. This list replaces the default one, so it names the cluster netatlas runs in again:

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
| `mode` | `writer` and `viewer` run netatlas, and in `writer` its own account applies NetworkPolicies. `access` installs only the read access, in a cluster netatlas reads. | `writer` |
| `login` | The sign-in page: `username`, and `password` or `existingSecret` (15 characters or more). | `admin`, and a password netatlas makes at its first start |
| `networkPolicy.enabled` | A NetworkPolicy that keeps other pods off netatlas, except a pod that runs in its node's own network, so a port-forward is the way in. Not made while the ingress is on. | `true` |
| `allowedHosts` | Host names netatlas also answers to, for a proxy in front of it, each without a scheme or a port. | none |
| `apply.refusedNamespaces` | Namespaces where netatlas never applies with its own account. Its own namespace is added. | `kube-system`, `kube-public`, `kube-node-lease`, `netatlas-access` |
| `token.create` | Access mode only: whether the chart creates the token Secret `netatlas-token`. | `true` |
| `image` | The image netatlas runs (`repository`, `tag`, `pullPolicy`). | `ghcr.io/kitecorp/netatlas`, with an empty tag, which means the chart's appVersion, and `IfNotPresent` |
| `serviceAccount` | Annotations on the ServiceAccount, such as the AWS role on EKS. | none |
| `podAnnotations` | Annotations on the pod. | none |
| `clusters` | The clusters netatlas reads besides those added on the page, and how it logs in to each. Access mode takes none. | one, `local`: the cluster netatlas runs in |
| `ingress` | An Ingress for netatlas (`enabled`, `className`, `annotations`, `host`, `tls.secretName`). | off |
| `resources` | The pod's resources. | requests 100m CPU and 256Mi memory, limit 512Mi memory |
| `kubescape-operator` | Kubescape's chart: `enabled`, and the values netatlas's chart sets for it ([Kubescape](https://netatlas.dev/docs/kubescape.html#the-values-netatlass-chart-sets)). | off |

Every field is described under [Values](https://netatlas.dev/docs/install.html#values).

## Documentation and source

- [Documentation](https://netatlas.dev/):
  - [Install](https://netatlas.dev/docs/install.html)
  - [Access mode](https://netatlas.dev/docs/access-mode.html)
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
