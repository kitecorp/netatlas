# netatlas

netatlas shows the NetworkPolicies and Istio AuthorizationPolicies of every Kubernetes cluster you run from one place, and compares them with the traffic Istio records and the calls Kubescape's node agent saw. It edits a NetworkPolicy as a draft in your browser, which ends in Copy YAML for git or in Apply, with netatlas's own account or with your own token, and creates the NetworkPolicy Kubescape suggests for a workload the same way.

## Quick start

Three steps get netatlas running:

1. **Install it** in the cluster netatlas should run in.

   ```sh
   helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --create-namespace
   ```

2. **Open it** at http://localhost:3000 through a port-forward.

   ```sh
   kubectl -n netatlas port-forward svc/netatlas 3000:80
   ```

3. **Sign in** as `admin`. In a second terminal, this command prints the password. It prints nothing until netatlas has started once:

   ```sh
   kubectl -n netatlas get secret netatlas-login -o jsonpath='{.data.password}' | base64 -d
   ```

Add your other clusters with Add cluster on the Overview: paste a kubeconfig for each. netatlas uses it once to make its own account there. It keeps only that account's token ([Add a cluster on the page](https://netatlas.dev/docs/clusters.html#add-a-cluster-on-the-page)).

## Pick a mode

| Mode | What netatlas's own account may do | Where you install it |
|---|---|---|
| `writer`, the default | Read its own cluster and each cluster added on the page, and apply NetworkPolicies there | The one cluster netatlas runs in |
| `viewer` | Read its own cluster and each cluster added on the page, and change no NetworkPolicy | The one cluster netatlas runs in |
| `access` | Read this cluster for a netatlas in another cluster, and change nothing | Each other cluster that netatlas reads through its values |

Access mode does not run netatlas. You add it in each other cluster that netatlas reads through its values.

### writer

The default: step 1 installed it. Whoever signs in may apply a NetworkPolicy with netatlas's own account, or with their own token ([Editing and Apply](https://netatlas.dev/docs/editing.html#apply)).

### viewer

netatlas shows the same pages, and its account changes no NetworkPolicy: Apply takes your own token.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --create-namespace --set mode=viewer
```

### access

Pick it for a cluster that must show traffic. Only a cluster listed in the values can name a Prometheus.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access
```

Then:

1. Run the two commands that `helm install` printed in its notes, once Kubernetes has filled in the token. They copy the token beside netatlas, into the Secret `netatlas-<name>` ([A cluster read with a token](https://netatlas.dev/docs/clusters.html#a-cluster-read-with-a-token)).
2. Add the cluster to `values.yaml`, with the same `<name>` and its API server address. This list replaces the default one, so it names the cluster netatlas runs in again:

   ```yaml
   clusters:
     - name: local
       login:
         type: inCluster
     - name: <name>
       server: https://<api-server-of-cluster-to-read>
       login:
         type: token
         secretName: netatlas-<name>
   ```

3. Upgrade netatlas with that file:

   ```sh
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --kube-context <netatlas-cluster> --namespace netatlas --reset-then-reuse-values -f values.yaml
   ```

Or skip this mode and paste the cluster's kubeconfig on the page.

## Add to your install

Each command below is a complete install. To combine them, put their flags on one command. The Traffic values and the Ingress belong to the install that runs netatlas.

Is netatlas already installed? Use `helm upgrade` with the same flags and `--reset-then-reuse-values`, which keeps the values you set. To turn Kubescape on, apply its CRDs first ([Turn Kubescape on](https://netatlas.dev/docs/kubescape.html#turn-kubescape-on)), then run:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --reset-then-reuse-values --set kubescape-operator.enabled=true
```

### Kubescape's findings

Adds Kubescape, so netatlas shows each workload's findings, the calls Kubescape's node agent saw and the NetworkPolicy Kubescape suggests. The node agent runs as root on every Linux node. It needs fanotify permission events from the node's kernel ([What the node agent needs](https://netatlas.dev/docs/kubescape.html#what-the-node-agent-needs-from-each-node)). Findings take a few minutes. Suggestions come later: Kubescape learns each container for up to 24 hours.

Kubescape's accounts can then read every Secret of the cluster, netatlas's password and tokens among them. Add `--set kubescape-operator.global.enableClusterWideSecretAccess=false` to take that away. [Kubescape and Secrets](https://netatlas.dev/docs/kubescape.html#kubescape-and-secrets) says what you lose.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --create-namespace --set kubescape-operator.enabled=true
```

A cluster that already runs a Kubescape installed with Kubescape's own chart keeps it, and leaves this flag off ([Install Kubescape](https://netatlas.dev/docs/findings.html#install-kubescape)).

### Traffic from a Prometheus

Shows the calls Istio measured, on the Traffic page and in its Outbound part. It needs Istio and a Prometheus that scrapes Istio's proxies.

Save this as `values.yaml`, with your cluster's name and Prometheus address:

```yaml
clusters:
  - name: my-cluster
    login:
      type: inCluster
    prometheus:
      url: http://prometheus.istio-system:9090
```

The chart's default list holds only the cluster netatlas runs in. Your list replaces it, so it names that cluster again. Install with that file:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --create-namespace -f values.yaml
```

A cluster added on the page takes no Prometheus, so it shows no traffic. For a Prometheus with a login or a private CA, or one for several clusters, see [Connect netatlas to Prometheus](https://netatlas.dev/docs/traffic.html#connect-netatlas-to-prometheus).

### An Ingress with TLS

Adds an Ingress, so you open netatlas at a host name instead of a port-forward. The chart then makes no NetworkPolicy to keep other pods off the sign-in page. It needs an ingress controller and a Secret whose keys `tls.crt` and `tls.key` hold the host's certificate and key ([The ingress](https://netatlas.dev/docs/install.html#the-ingress)).

Replace `nginx`, `netatlas.example.com` and `netatlas-tls` with your ingress class, host and Secret:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.1 --namespace netatlas --create-namespace --set ingress.enabled=true --set ingress.className=nginx --set ingress.host=netatlas.example.com --set ingress.tls.secretName=netatlas-tls
```

## Upgrading from 0.4.0

A 0.4.0 release cannot be upgraded to 0.5.0 or later. [Upgrading](https://netatlas.dev/docs/install.html#upgrading) gives the steps, among them the new names of the modes.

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

## Security report

Artifact Hub's security report for this chart covers netatlas's own image, the one a default install runs. Kubescape's images, which the chart installs only with `kubescape-operator.enabled=true`, are listed and not scanned here. [Kubescape's own listing](https://artifacthub.io/packages/helm/kubescape/kubescape-operator/1.42.0?modal=security-report) reports on them.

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
