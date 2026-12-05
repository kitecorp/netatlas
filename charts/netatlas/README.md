# netatlas

netatlas shows the NetworkPolicies and Istio AuthorizationPolicies of every Kubernetes cluster you run from one place, and compares them with the traffic Istio records and the calls Kubescape's node agent saw. It edits a NetworkPolicy as a draft in your browser, which ends in Copy YAML for git or in Apply, with netatlas's own account or with your own token, and creates the NetworkPolicy Kubescape suggests for a workload the same way.

## Quick start

Three steps get netatlas running:

1. **Install it** in the cluster netatlas should run in.

   ```sh
   helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --create-namespace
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
| `writer`, the default | Read its own cluster and each cluster added on the page, and apply NetworkPolicies there (in an added cluster with an access release, once that release has `access.writer=true`) | The one cluster netatlas runs in |
| `viewer` | Read its own cluster and each cluster added on the page, and change no NetworkPolicy | The one cluster netatlas runs in |
| `access` | Let a netatlas in another cluster read this one, and with `access.writer` apply NetworkPolicies here | Each cluster you add on the page without an admin kubeconfig |

Access mode does not run netatlas. You install it in each cluster you add without pasting an admin kubeconfig.

### writer

The default: step 1 installed it. Whoever signs in may apply a NetworkPolicy with netatlas's own account, or with their own token ([Editing and Apply](https://netatlas.dev/docs/editing.html#apply)).

### viewer

netatlas shows the same pages, and its account changes no NetworkPolicy: Apply takes your own token.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --create-namespace --set mode=viewer
```

### access

Pick it to add a cluster on the page without pasting an admin kubeconfig into netatlas.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true
```

`access.writer=true` lets netatlas apply NetworkPolicies there. Leave it out for mode viewer.

Then:

1. To show its traffic, name the cluster in `values.yaml` with its Prometheus address. This list replaces the default one, so it names the cluster netatlas runs in again:

   ```yaml
   clusters:
     - name: local
       login:
         type: inCluster
     - name: <name>
       login:
         type: added
       prometheus:
         url: http://<prometheus-address-of-cluster-to-read>
   ```

2. Upgrade netatlas with that file:

   ```sh
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --kube-context <netatlas-cluster> --namespace netatlas --reset-then-reuse-values -f values.yaml
   ```

3. On the Overview, press Add it under `<name>`. Paste the cluster's kubeconfig, and in the token box the token this command prints:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration 10m
   ```

netatlas swaps it for its own token, which lasts at most a day and which it renews at least every hour ([Access mode](https://netatlas.dev/docs/access-mode.html)).

Without traffic, skip steps 1 and 2 and press Add cluster on the Overview instead. Or skip this mode and paste a kubeconfig with cluster-admin on the page.

## Add to your install

Each command below is a complete install. To combine them, put their flags on one command. The Traffic values and the Ingress belong to the install that runs netatlas.

Is netatlas already installed? Use `helm upgrade` with the same flags and `--reset-then-reuse-values`, which keeps the values you set. To turn Kubescape on, apply its CRDs first ([Turn Kubescape on](https://netatlas.dev/docs/kubescape.html#turn-kubescape-on)), then run:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --reset-then-reuse-values --set kubescape-operator.enabled=true
```

### Kubescape's findings

Adds Kubescape, so netatlas shows each workload's findings, the calls Kubescape's node agent saw and the NetworkPolicy Kubescape suggests. The node agent runs as root on every Linux node. It needs fanotify permission events from the node's kernel ([What the node agent needs](https://netatlas.dev/docs/kubescape.html#what-the-node-agent-needs-from-each-node)). Findings take a few minutes. Suggestions come later: Kubescape learns each container for up to 24 hours.

Kubescape's accounts can then read every Secret of the cluster, netatlas's password and tokens among them. Add `--set kubescape-operator.global.enableClusterWideSecretAccess=false` to take that away. [Kubescape and Secrets](https://netatlas.dev/docs/kubescape.html#kubescape-and-secrets) says what you lose.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --create-namespace --set kubescape-operator.enabled=true
```

A cluster that already runs a Kubescape installed with Kubescape's own chart keeps it, and leaves this flag off ([Install Kubescape](https://netatlas.dev/docs/findings.html#install-kubescape)).

This flag also turns on Kubescape's runtime detection, so its node agent raises runtime alerts from the install, and everyone who signs in sees each alert's process arguments, so decide who signs in first. [Turn runtime detection on](https://netatlas.dev/docs/alerts.html#turn-runtime-detection-on) says how to turn it off, and [Alerts](https://netatlas.dev/docs/alerts.html) what netatlas shows.

### Traffic from a Prometheus

Shows the calls Istio measured, on the Traffic and Outbound pages. It needs Istio and a Prometheus that scrapes Istio's proxies.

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
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --create-namespace -f values.yaml
```

To show the traffic of a cluster added on the page, list it with clusters[].login.type: added and its Prometheus. For a Prometheus with a login or a private CA, or one for several clusters, see [Connect netatlas to Prometheus](https://netatlas.dev/docs/traffic.html#connect-netatlas-to-prometheus).

### An Ingress with TLS

Adds an Ingress, so you open netatlas at a host name instead of a port-forward. The chart then makes no NetworkPolicy to keep other pods off the sign-in page. It needs an ingress controller and a Secret whose keys `tls.crt` and `tls.key` hold the host's certificate and key ([The ingress](https://netatlas.dev/docs/install.html#the-ingress)).

Replace `nginx`, `netatlas.example.com` and `netatlas-tls` with your ingress class, host and Secret:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace netatlas --create-namespace --set ingress.enabled=true --set ingress.className=nginx --set ingress.host=netatlas.example.com --set ingress.tls.secretName=netatlas-tls
```

## Upgrading from 0.12

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as Add to your install above says. netatlas now reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, for the Access page ([Access](https://netatlas.dev/docs/access.html)). Until its role in a cluster allows that, the page lists nothing there and says `Cannot read <kind>: netatlas's role does not allow it. Access lists nothing without all four.`, and a workload's Access tab says the same. So, in this order:

1. The upgrade grants the four kinds where netatlas runs.
2. Set up each cluster added on the page again ([Set it up again](https://netatlas.dev/docs/clusters.html#set-it-up-again)), where the setup grants them. In a cluster with an access release, a setup from a pasted kubeconfig makes nothing: upgrade that release in step 3.
3. Upgrade each access release ([Upgrades](https://netatlas.dev/docs/access-mode.html#upgrades) gives the command). The upgrade grants the four kinds there, also to a cluster read with a token of that release's account or as the pod's AWS role.

A cluster that netatlas reads with a role of your own making needs get, list and watch on `roles`, `clusterroles`, `rolebindings` and `clusterrolebindings` (API group `rbac.authorization.k8s.io`) added to that role by hand ([The role](https://netatlas.dev/docs/access.html#the-role)). Custom rules and an allow list are optional ([Custom rules and the allow list](https://netatlas.dev/docs/access.html#custom-rules-and-the-allow-list)).

An install that has Kubescape on through this chart also gets Kubescape's runtime detection turned on by the upgrade: the node agent's pods restart, and Kubescape installs its default rules and its default rule binding. Everyone who signs in then sees each alert's process arguments ([Turn runtime detection on](https://netatlas.dev/docs/alerts.html#turn-runtime-detection-on)). To keep it off, add `--set kubescape-operator.capabilities.runtimeDetection=disable --set kubescape-operator.alertCRD.installDefault=false` to the upgrade.

## Upgrading from 0.7

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as Add to your install above says. In a cluster that runs Cilium, netatlas now reads CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies and Cilium's settings. Until its role there allows that, the Overview, the policy list and the lines above the Policy map, the Traffic map and Outbound name each Cilium kind netatlas may not read, and the Overview and the Policy map say when it cannot read Cilium's settings. While it may not read a Cilium kind, the Traffic map, Outbound and Kubescape's calls judge no call by the network, and no workload is called open or `restricted both ways`. So, in this order:

1. Set up each cluster added on the page again ([Set it up again](https://netatlas.dev/docs/clusters.html#set-it-up-again)), where the setup grants the new rules. In a cluster with an access release, a setup from a pasted kubeconfig makes nothing: upgrade that release in step 2.
2. Upgrade each access release ([Upgrades](https://netatlas.dev/docs/access-mode.html#upgrades) says more). The upgrade grants the new rules there:

   ```sh
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
   ```

A cluster that does not run Cilium needs neither step. A cluster that netatlas reads with a role of your own making needs the rules added to that role by hand ([The rules the role needs](https://netatlas.dev/docs/cilium-network-policies.html#the-rules-the-role-needs)).

## Upgrading from 0.6.0

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as Add to your install above says. Then, in this order:

1. Set up each cluster added on the page again ([Set it up again](https://netatlas.dev/docs/clusters.html#set-it-up-again)). netatlas now reads EndpointSlices, and in a cluster with no access release the setup grants that. In a cluster with an access release, a setup from a pasted kubeconfig makes nothing, and deletes what an earlier setup made beside the release ([What an earlier setup left](https://netatlas.dev/docs/access-mode.html#what-an-earlier-setup-left)). Beside an access release older than 0.6.0, it then stops with `may not make its own token: upgrade the access release in <cluster>.` A setup with a token of netatlas's account changes nothing there.
2. Upgrade each access release ([Upgrades](https://netatlas.dev/docs/access-mode.html#upgrades) gives the command). The upgrade lets netatlas read EndpointSlices there. Add `--set access.writer=true` where a netatlas in mode writer should apply NetworkPolicies there with its own account. Then set up again each cluster whose setup stopped in step 1. A cluster that netatlas reads with a role of your own making needs get, list and watch on EndpointSlices (discovery.k8s.io) added to that role by hand.

## Upgrading from 0.5

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as Add to your install above says. Then, in this order:

1. Set up each cluster added on the page again: netatlas no longer reads the tokens 0.5 kept, which had no expiry. Until then netatlas sends nothing to the cluster, and its row says `Unreachable since` with the reason, and has Set it up again. A setup from a pasted kubeconfig deletes the Secret `netatlas-token` that 0.5's setup made there, which ends the old token ([Set it up again](https://netatlas.dev/docs/clusters.html#set-it-up-again)). In a cluster with an access release, it makes nothing and deletes the ClusterRole and ClusterRoleBinding `netatlas-writer` where 0.5's setup made them. It then stops with `may not make its own token: upgrade the access release in <cluster>.`, because no 0.5 access release has the Role `netatlas-renew`.
2. Upgrade each access release ([Upgrades](https://netatlas.dev/docs/access-mode.html#upgrades) gives the command). `--set access.writer=true` lets netatlas's account create and update NetworkPolicies in every namespace of that cluster, which no 0.5 access release granted: add it where a netatlas in mode writer should apply NetworkPolicies there with its own account. The upgrade adds the Role and RoleBinding `netatlas-renew`, with which netatlas renews its token there. Where the release made the Secret `netatlas-token`, as 0.5 did unless `token.create` was false, the upgrade deletes it, which ends the token in it. Then set up again each cluster whose setup stopped in step 1. A cluster that netatlas reads with a role of your own making needs get, list and watch on EndpointSlices (discovery.k8s.io) added to that role by hand.
3. A cluster listed with `clusters[].login.type: token` that netatlas reads with a copy of an access release's `netatlas-token` stops working when that release is upgraded, because the upgrade ends the token an earlier release made. List it with a token of your own making, or with `clusters[].login.type: added` and press Add it on the Overview ([A cluster read with a token](https://netatlas.dev/docs/clusters.html#a-cluster-read-with-a-token)). The hint netatlas gives to upgrade the access release of such a cluster says the same.
4. `token.create` does nothing now, because no release makes a token Secret. `--reset-then-reuse-values` keeps a value you set for it, which is harmless: leave it out of your values files from now on.
5. Sign-in through oauth2-proxy is off unless you turn it on with `login.type: proxy`, so the sign-in page stays as it was: nothing to do ([Identity proxy](https://netatlas.dev/docs/identity-proxy.html)).

## Upgrading from 0.4.0

A 0.4.0 release cannot be upgraded to 0.5.0 or later. [Upgrading](https://netatlas.dev/docs/install.html#upgrading) gives the steps, among them the new names of the modes.

## What it needs and what it may do

- The chart has three modes. In writer mode, the default, netatlas runs as one pod in the cluster you install it in, behind a sign-in page, and applies NetworkPolicies with its own account for whoever is signed in. Viewer mode runs the same pod with an account that changes no NetworkPolicy. In access mode the chart installs, in a cluster netatlas reads, the read access, and the writer role when you turn it on, binds them to its ServiceAccount and to the group `netatlas.dev:netatlas`, and runs no netatlas ([Access mode](https://netatlas.dev/docs/access-mode.html#what-to-know-before-you-install-it)). In every mode it can install Kubescape ([Kubescape](https://netatlas.dev/docs/kubescape.html)).
- netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward. Or sign in with your identity provider through oauth2-proxy, which the chart runs beside netatlas. What they see: the policies of every cluster, the traffic measured between their workloads and the outside hosts they call, the connections Kubescape saw between them and the NetworkPolicy it suggests for each, and the vulnerabilities and failed controls Kubescape found in each workload.
- The username is `admin`. With no password set, netatlas makes one the first time it starts and keeps it in the Secret `<release>-login`, and the install notes print the command that reads it. A password of your own goes in `login.password`, or in a Secret you make and name in `login.existingSecret`; it needs 15 characters or more ([Install](https://netatlas.dev/docs/install.html#signing-in)).
- With `login.type: proxy`, oauth2-proxy runs beside netatlas in its pod and signs people in with your identity provider, and netatlas shows and logs the name of each person ([Identity proxy](https://netatlas.dev/docs/identity-proxy.html)). `login.proxy.writers` names the only people who may change things with netatlas's own account, and empty means everyone who signs in may.
- With the ingress off, the chart's NetworkPolicy keeps other pods in the cluster off netatlas, except a pod that runs in its node's own network, so `kubectl port-forward` is the way in. A cluster with no NetworkPolicy enforcer ignores it. netatlas answers only to the host names the chart knows: its Service's names (`<release>`, `<release>.<namespace>.svc` and `<release>.<namespace>.svc.cluster.local`), `ingress.host` while the ingress is on, the host of `login.proxy.address` with `login.type: proxy`, `localhost`, IP addresses, and the names in `allowedHosts`, each a bare host name. A proxy in a pod of its own, rather than this chart's ingress, also needs `networkPolicy.enabled: false`, or a NetworkPolicy of yours that admits it.
- netatlas never reads the Secrets of the clusters it shows. The only objects of yours it changes are NetworkPolicies: by default it applies them with its own account for whoever is signed in, or you apply them with your own token. With mode viewer its account changes no NetworkPolicy. In netatlas's own namespace its account may also patch two Secrets by name, `<release>-clusters` and, while netatlas makes the password, `<release>-login`, and a patch answers with the Secret, so it reads those two. It reads no other Secret of its own cluster.
- netatlas watches namespaces, pods, Services, ReplicaSets, Jobs, DaemonSets, EndpointSlices, Ingresses, IngressClasses, Gateways, GatewayClasses, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config. It also watches HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes and UDPRoutes, and Istio's Gateways and VirtualServices, each only where the cluster serves it at `v1`. Ingresses, IngressClasses, the routes, Istio's Gateways and VirtualServices, with Services, EndpointSlices and pods, tell it the ways into a cluster from outside it and the workloads behind each ([Exposure](https://netatlas.dev/docs/exposure.html)). Where the cluster serves Cilium's kinds, it also watches CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies and the ConfigMap cilium-config, which holds Cilium's settings, and keeps of it only the settings that change what Cilium lets through. No other ConfigMap is read. It watches Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, which hold no secret and name users and groups: the Access page shows those names to whoever signs in, and netatlas never writes them to its own log. Services, EndpointSlices, ServiceEntries, Gateways and GatewayClasses tell it which Istio waypoint, if any, decides calls to a workload, and it reads the Gateways and GatewayClasses only where the cluster serves the Gateway API. Where Kubescape is installed, it lists and reads Kubescape's results, the connections it saw and the NetworkPolicies it suggests, six kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them. It also lists Kubescape's rules and rule bindings, and reads the log of Kubescape's node agent in Kubescape's namespace, for the alerts ([Alerts](https://netatlas.dev/docs/alerts.html#the-role)).
- For a cluster read with `login.type: inCluster`, which the default `clusters` list holds, the chart's ClusterRole grants get, list and watch on what it watches, list on Kubescape's two kinds of summaries, get and list on its images' lists of vulnerabilities and its container profiles, get on its full configuration scans and its generated network policies, list on Kubescape's rules and rule bindings, and nothing else. A Role in Kubescape's namespace, `<release>-logs` or in access mode `netatlas-logs`, adds `get` on `pods/log` there, which lets netatlas read the log of Kubescape's node agent: the chart makes it when it installs Kubescape or finds that namespace, or always with `alerts.logRole: always` ([The role](https://netatlas.dev/docs/alerts.html#the-role)). In writer mode a second ClusterRole adds create and update on NetworkPolicies, and no delete. Neither role reads Secrets. Access mode grants the reader role, and with `access.writer` the writer role. A later release can add rules: a cluster read with a token or with the pod's AWS role needs its own access upgraded or applied again ([Grant the access again](https://netatlas.dev/docs/findings.html#grant-the-access-again)).
- Apply and Create policy write with netatlas's own account, in every namespace but those of `apply.refusedNamespaces` and netatlas's own, or with your own token, so Kubernetes decides whether you may change or create the policy. The token is sent in that one request and is not stored, logged or shown again.
- Clusters are added on the page: you paste a kubeconfig for a cluster once, netatlas makes its own account there and a token of it, keeps only that token in `<release>-clusters`, and forgets the paste. The token lasts at most a day, and netatlas renews it at least every hour ([Clusters](https://netatlas.dev/docs/clusters.html#add-a-cluster-on-the-page)).
- The Traffic and Outbound pages need Istio in the cluster for the calls they measure, and a Prometheus that scrapes Istio's proxies: the sidecars, and in ambient mode ztunnel. netatlas does not install Prometheus, and reading traffic changes nothing in a cluster.

## Values

| Value | What it is for | Default |
|---|---|---|
| `mode` | `writer` and `viewer` run netatlas, and in `writer` its own account applies NetworkPolicies. `access` installs the read access in a cluster netatlas reads, and with `access.writer` the writer role. | `writer` |
| `login` | How people sign in. `type: password`, the sign-in page: `username`, and `password` or `existingSecret` (15 characters or more). `type: proxy`, oauth2-proxy beside netatlas with your identity provider: `proxy.address`, `proxy.existingSecret`, `proxy.args` and `proxy.writers`, the only people who may change things with netatlas's own account. | `password`, `admin`, and a password netatlas makes at its first start |
| `networkPolicy.enabled` | A NetworkPolicy that keeps other pods off netatlas, except a pod that runs in its node's own network, so a port-forward is the way in. Not made while the ingress is on. | `true` |
| `allowedHosts` | Host names netatlas also answers to, for a proxy in front of it, each without a scheme or a port. | none |
| `apply.refusedNamespaces` | Namespaces where netatlas never applies with its own account. Its own namespace is added. | `kube-system`, `kube-public`, `kube-node-lease`, `netatlas-access` |
| `access.writer` | Access mode only: also installs `netatlas-writer`, so a netatlas in mode writer may apply NetworkPolicies in this cluster. | `false` |
| `krane.customRules` | Krane's `custom-rules.yaml`, as text, most easily with `--set-file krane.customRules=custom-rules.yaml`: adds rules to the Access page, changes Krane's or turns one off. A rule written as a graph query is listed and not evaluated. a YAML map of at most 65536 bytes. | empty: Krane's rules as they are |
| `krane.allowList` | Krane's `whitelist.yaml`, as text, most easily with `--set-file krane.allowList=allow-list.yaml`: the role, subject and namespace names a rule leaves out, for every rule, for one rule, or for one cluster's rule. a YAML map of at most 65536 bytes. | empty: nothing hidden |
| `addedClusters.tokenMinutes` | How long netatlas's token in each cluster added on the page lasts: a whole number of minutes from 10 to 1440. netatlas renews it every hour, or at half its life. | `1440` |
| `image` | The image netatlas runs (`repository`, `tag`, `pullPolicy`). | `ghcr.io/kitecorp/netatlas`, with an empty tag, which means the chart's appVersion, and `IfNotPresent` |
| `serviceAccount` | Annotations on the ServiceAccount, such as the AWS role on EKS. | none |
| `podAnnotations` | Annotations on the pod. | none |
| `clusters` | The clusters netatlas reads, and how it logs in to each. Login type added names a cluster added on the page. Access mode takes none. | one, `local`: the cluster netatlas runs in |
| `ingress` | An Ingress for netatlas (`enabled`, `className`, `annotations`, `host`, `tls.secretName`). | off |
| `resources` | The pod's resources. | requests 100m CPU and 256Mi memory, limit 512Mi memory |
| `alerts.logRole` | Whether the chart makes the Role that lets netatlas read the log of Kubescape's node agent, in Kubescape's namespace. `auto` makes it when the chart installs Kubescape or when Helm finds that namespace at install or upgrade time. `always` makes it without asking the cluster, for a render with no cluster (`helm template`, a GitOps tool that renders on its own) of a Kubescape installed apart: the namespace must exist when the Role is applied. `kubescape-operator.ksNamespace` must be the name of a namespace, or the render fails. | `auto` |
| `kubescape-operator` | Kubescape's chart: `enabled`, and the values netatlas's chart sets for it ([Kubescape](https://netatlas.dev/docs/kubescape.html#the-values-netatlass-chart-sets)). | off |

Every field is described under [Values](https://netatlas.dev/docs/install.html#values).

## Security report

Artifact Hub's security report for this chart covers netatlas's own image, the one a default install runs. Kubescape's images, which the chart installs only with `kubescape-operator.enabled=true`, and oauth2-proxy's, which it runs only with `login.type: proxy`, are listed and not scanned here. [Kubescape's own listing](https://artifacthub.io/packages/helm/kubescape/kubescape-operator/1.42.0?modal=security-report) reports on Kubescape's.

## Documentation and source

- [Documentation](https://netatlas.dev/):
  - [Install](https://netatlas.dev/docs/install.html)
  - [Identity proxy](https://netatlas.dev/docs/identity-proxy.html)
  - [Access mode](https://netatlas.dev/docs/access-mode.html)
  - [Clusters](https://netatlas.dev/docs/clusters.html)
  - [EKS](https://netatlas.dev/docs/eks.html)
  - [Workloads](https://netatlas.dev/docs/workloads.html)
  - [Policy map](https://netatlas.dev/docs/policy-map.html)
  - [Open workloads](https://netatlas.dev/docs/open-workloads.html)
  - [Istio AuthorizationPolicies](https://netatlas.dev/docs/istio-authorization-policies.html)
  - [Egress the mesh needs](https://netatlas.dev/docs/mesh-egress.html)
  - [Editing and Apply](https://netatlas.dev/docs/editing.html)
  - [Traffic](https://netatlas.dev/docs/traffic.html)
  - [Outbound](https://netatlas.dev/docs/outbound.html)
  - [Exposure](https://netatlas.dev/docs/exposure.html)
  - [Findings](https://netatlas.dev/docs/findings.html)
  - [Alerts](https://netatlas.dev/docs/alerts.html)
  - [Kubescape](https://netatlas.dev/docs/kubescape.html)
  - [Connections](https://netatlas.dev/docs/connections.html)
  - [Suggested policies](https://netatlas.dev/docs/suggested-policies.html)
  - [What netatlas does not do yet](https://netatlas.dev/docs/todo.html)
- Source: https://github.com/kitecorp/netatlas
- Issues: https://github.com/kitecorp/netatlas/issues

Licence: Apache-2.0 ([LICENSE](https://github.com/kitecorp/netatlas/blob/master/LICENSE)).

## Made by

netatlas is made by the team behind [Transferify](https://transferify.eu) ([transferify.ro](https://transferify.ro) in Romania).
