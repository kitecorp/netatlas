<h1><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo/netatlas-lockup-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/logo/netatlas-lockup-light.svg">
  <img alt="netatlas" src="docs/logo/netatlas-lockup-light.svg">
</picture></h1>

[![CI on master](https://github.com/kitecorp/netatlas/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/kitecorp/netatlas/actions/workflows/ci.yml?query=branch%3Amaster)
[![Latest release](https://img.shields.io/github/v/tag/kitecorp/netatlas?sort=semver&label=release)](https://github.com/kitecorp/netatlas/releases)
[![Licence: Apache-2.0](https://img.shields.io/github/license/kitecorp/netatlas)](LICENSE)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/netatlas)](https://artifacthub.io/packages/search?repo=netatlas)

netatlas is an open-source, self-hosted security UI for the Kubernetes clusters you run, installed in one of them with Helm. It maps NetworkPolicies, Cilium's policies and Istio AuthorizationPolicies, checks them against the traffic Istio records, shows what calls outside each cluster, and lists Kubescape's vulnerabilities and failed controls for each workload. It also shows the calls Kubescape's node agent saw, and the NetworkPolicy Kubescape suggests for each workload from them. Its Overview lists first the workloads that no policy restricts and that have critical or high vulnerabilities.

It is for platform and security engineers who run Kubernetes, one cluster or several, and want to see which workloads may call which, and which workloads no policy restricts. The Policy map works with NetworkPolicies alone. Traffic needs Istio and a Prometheus that scrapes it, Findings need Kubescape, and the calls Kubescape saw and its suggested policies need Kubescape's node agent.

netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward. Or sign in with your identity provider through oauth2-proxy, which the chart runs beside netatlas.

netatlas never reads the Secrets of the clusters it shows. The only objects of yours it changes are NetworkPolicies: by default it applies them with its own account for whoever is signed in, or you apply them with your own token. With mode viewer its account changes no NetworkPolicy. You edit a NetworkPolicy as a draft in your browser, or review the one Kubescape suggests, then copy the YAML for git, or apply or create it.

[![The demo video, which plays on the netatlas site: the Overview, the Policy map and the editor, Traffic, Outbound, Workloads with one workload's Behaviour, and Findings on the two example clusters, here at the Policy map of atlas-b with the panel of recommender, an open workload with high vulnerabilities](docs/demo/netatlas-demo.webp)](https://netatlas.dev/docs/demo/netatlas-demo.mp4)

[Watch the demo](https://netatlas.dev/docs/demo/netatlas-demo.mp4), under a minute and a half with no sound: the Overview, the Policy map, a policy drafted in the editor, Traffic, Outbound, Workloads with one workload's Behaviour, and Findings. The [netatlas site](https://netatlas.dev/) plays it on its home page and has the documentation.

## Quick start

Three steps get netatlas running:

1. **Install it** in the cluster netatlas should run in.

   ```sh
   helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace
   ```

2. **Open it** at http://localhost:3000 through a port-forward.

   ```sh
   kubectl -n netatlas port-forward svc/netatlas 3000:80
   ```

3. **Sign in** as `admin`. In a second terminal, this command prints the password. It prints nothing until netatlas has started once:

   ```sh
   kubectl -n netatlas get secret netatlas-login -o jsonpath='{.data.password}' | base64 -d
   ```

Add your other clusters with Add cluster on the Overview: paste a kubeconfig for each. netatlas uses it once to make its own account there. It keeps only that account's token ([Add a cluster on the page](docs/clusters.md#add-a-cluster-on-the-page)).

## Pick a mode

| Mode | What netatlas's own account may do | Where you install it |
|---|---|---|
| `writer`, the default | Read its own cluster and each cluster added on the page, and apply NetworkPolicies there (in an added cluster with an access release, once that release has `access.writer=true`) | The one cluster netatlas runs in |
| `viewer` | Read its own cluster and each cluster added on the page, and change no NetworkPolicy | The one cluster netatlas runs in |
| `access` | Let a netatlas in another cluster read this one, and with `access.writer` apply NetworkPolicies here | Each cluster you add on the page without an admin kubeconfig |

Access mode does not run netatlas. You install it in each cluster you add without pasting an admin kubeconfig.

### writer

The default: step 1 installed it. Whoever signs in may apply a NetworkPolicy with netatlas's own account, or with their own token ([Editing and Apply](docs/editing.md#apply)).

### viewer

netatlas shows the same pages, and its account changes no NetworkPolicy: Apply takes your own token.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace --set mode=viewer
```

### access

Pick it to add a cluster on the page without pasting an admin kubeconfig into netatlas.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true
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
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <netatlas-cluster> --namespace netatlas --reset-then-reuse-values -f values.yaml
   ```

3. On the Overview, press Add it under `<name>`. Paste the cluster's kubeconfig, and in the token box the token this command prints:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration 10m
   ```

netatlas swaps it for its own token, which lasts at most a day and which it renews at least every hour ([Access mode](docs/access-mode.md)).

Without traffic, skip steps 1 and 2 and press Add cluster on the Overview instead. Or skip this mode and paste a kubeconfig with cluster-admin on the page.

## Add to your install

Each command below is a complete install. To combine them, put their flags on one command. The Traffic values and the Ingress belong to the install that runs netatlas.

Is netatlas already installed? Use `helm upgrade` with the same flags and `--reset-then-reuse-values`, which keeps the values you set. To turn Kubescape on, apply its CRDs first ([Turn Kubescape on](docs/kubescape.md#turn-kubescape-on)), then run:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --reset-then-reuse-values --set kubescape-operator.enabled=true
```

### Kubescape's findings

Adds Kubescape, so netatlas shows each workload's findings, the calls Kubescape's node agent saw and the NetworkPolicy Kubescape suggests. The node agent runs as root on every Linux node. It needs fanotify permission events from the node's kernel ([What the node agent needs](docs/kubescape.md#what-the-node-agent-needs-from-each-node)). Findings take a few minutes. Suggestions come later: Kubescape learns each container for up to 24 hours.

Kubescape's accounts can then read every Secret of the cluster, netatlas's password and tokens among them. Add `--set kubescape-operator.global.enableClusterWideSecretAccess=false` to take that away. [Kubescape and Secrets](docs/kubescape.md#kubescape-and-secrets) says what you lose.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace --set kubescape-operator.enabled=true
```

A cluster that already runs a Kubescape installed with Kubescape's own chart keeps it, and leaves this flag off ([Install Kubescape](docs/findings.md#install-kubescape)).

This flag also turns on Kubescape's runtime detection, so its node agent raises runtime alerts from the install, and everyone who signs in sees each alert's process arguments, so decide who signs in first. [Turn runtime detection on](docs/alerts.md#turn-runtime-detection-on) says how to turn it off, and [Alerts](docs/alerts.md) what netatlas shows.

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
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace -f values.yaml
```

To show the traffic of a cluster added on the page, list it with clusters[].login.type: added and its Prometheus. For a Prometheus with a login or a private CA, or one for several clusters, see [Connect netatlas to Prometheus](docs/traffic.md#connect-netatlas-to-prometheus).

### An Ingress with TLS

Adds an Ingress, so you open netatlas at a host name instead of a port-forward. The chart then makes no NetworkPolicy to keep other pods off the sign-in page. It needs an ingress controller and a Secret whose keys `tls.crt` and `tls.key` hold the host's certificate and key ([The ingress](docs/install.md#the-ingress)).

Replace `nginx`, `netatlas.example.com` and `netatlas-tls` with your ingress class, host and Secret:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace --set ingress.enabled=true --set ingress.className=nginx --set ingress.host=netatlas.example.com --set ingress.tls.secretName=netatlas-tls
```

If netatlas helps you, a star on GitHub helps other engineers find it.

## Upgrading from 0.12

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as [Add to your install](#add-to-your-install) says. netatlas now reads Roles and bindings for the Access page, so two steps follow:

1. Set up each cluster added on the page again ([Set it up again](docs/clusters.md#set-it-up-again)). Until then Access shows that cluster as refused.
2. Upgrade each access release ([Upgrades](docs/access-mode.md#upgrades) gives the command).

The same upgrade turns runtime detection on where this chart installs Kubescape, so everyone who signs in sees each alert's process arguments. [Upgrading](docs/install.md#upgrading) gives the rights a pasted kubeconfig now needs and how to keep runtime detection off.

## Upgrading from 0.7

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as [Add to your install](#add-to-your-install) says. In a cluster that runs Cilium, netatlas now reads CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies and Cilium's settings. Until its role there allows that, the Overview, the policy list and the lines above the Policy map, the Traffic map and Outbound name each Cilium kind netatlas may not read, and the Overview and the Policy map say when it cannot read Cilium's settings. While it may not read a Cilium kind, the Traffic map, Outbound and Kubescape's calls judge no call by the network, and no workload is called open or `restricted both ways`. So, in this order:

1. Set up each cluster added on the page again ([Set it up again](docs/clusters.md#set-it-up-again)), where the setup grants the new rules. In a cluster with an access release, a setup from a pasted kubeconfig makes nothing: upgrade that release in step 2.
2. Upgrade each access release ([Upgrades](docs/access-mode.md#upgrades) says more). The upgrade grants the new rules there:

   ```sh
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
   ```

A cluster that does not run Cilium needs neither step. A cluster that netatlas reads with a role of your own making needs the rules added to that role by hand ([The rules the role needs](docs/cilium-network-policies.md#the-rules-the-role-needs)).

## Upgrading from 0.6.0

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as [Add to your install](#add-to-your-install) says. Then, in this order:

1. Set up each cluster added on the page again ([Set it up again](docs/clusters.md#set-it-up-again)). netatlas now reads EndpointSlices, and in a cluster with no access release the setup grants that. In a cluster with an access release, a setup from a pasted kubeconfig makes nothing, and deletes what an earlier setup made beside the release ([What an earlier setup left](docs/access-mode.md#what-an-earlier-setup-left)). Beside an access release older than 0.6.0, it then stops with `may not make its own token: upgrade the access release in <cluster>.` A setup with a token of netatlas's account changes nothing there.
2. Upgrade each access release ([Upgrades](docs/access-mode.md#upgrades) gives the command). The upgrade lets netatlas read EndpointSlices there. Add `--set access.writer=true` where a netatlas in mode writer should apply NetworkPolicies there with its own account. Then set up again each cluster whose setup stopped in step 1. A cluster that netatlas reads with a role of your own making needs get, list and watch on EndpointSlices (discovery.k8s.io) added to that role by hand.

## Upgrading from 0.5

Upgrade netatlas with the flags you installed it with and `--reset-then-reuse-values`, as [Add to your install](#add-to-your-install) says. Then, in this order:

1. Set up each cluster added on the page again: netatlas no longer reads the tokens 0.5 kept, which had no expiry. Until then netatlas sends nothing to the cluster, and its row says `Unreachable since` with the reason, and has Set it up again. A setup from a pasted kubeconfig deletes the Secret `netatlas-token` that 0.5's setup made there, which ends the old token ([Set it up again](docs/clusters.md#set-it-up-again)). In a cluster with an access release, it makes nothing and deletes the ClusterRole and ClusterRoleBinding `netatlas-writer` where 0.5's setup made them. It then stops with `may not make its own token: upgrade the access release in <cluster>.`, because no 0.5 access release has the Role `netatlas-renew`.
2. Upgrade each access release ([Upgrades](docs/access-mode.md#upgrades) gives the command). `--set access.writer=true` lets netatlas's account create and update NetworkPolicies in every namespace of that cluster, which no 0.5 access release granted: add it where a netatlas in mode writer should apply NetworkPolicies there with its own account. The upgrade adds the Role and RoleBinding `netatlas-renew`, with which netatlas renews its token there. Where the release made the Secret `netatlas-token`, as 0.5 did unless `token.create` was false, the upgrade deletes it, which ends the token in it. Then set up again each cluster whose setup stopped in step 1. A cluster that netatlas reads with a role of your own making needs get, list and watch on EndpointSlices (discovery.k8s.io) added to that role by hand.
3. A cluster listed with `clusters[].login.type: token` that netatlas reads with a copy of an access release's `netatlas-token` stops working when that release is upgraded, because the upgrade ends the token an earlier release made. List it with a token of your own making, or with `clusters[].login.type: added` and press Add it on the Overview ([A cluster read with a token](docs/clusters.md#a-cluster-read-with-a-token)). The hint netatlas gives to upgrade the access release of such a cluster says the same.
4. `token.create` does nothing now, because no release makes a token Secret. `--reset-then-reuse-values` keeps a value you set for it, which is harmless: leave it out of your values files from now on.
5. Sign-in through oauth2-proxy is off unless you turn it on with `login.type: proxy`, so the sign-in page stays as it was: nothing to do ([Identity proxy](docs/identity-proxy.md)).

## What you see

![The Policy map of atlas-b: its workloads in namespace boxes, the Internet as one node, a line for each call a NetworkPolicy or an Istio AuthorizationPolicy allows, and one line from the Internet to each workload a way in from outside reaches, with the workloads that policies restrict both ways in green, the open workloads marked and the one with high vulnerabilities marked open and vulnerable](docs/screenshots/map.png)

Policy map: which workload may call which, by NetworkPolicy, Cilium policy and Istio.

![The Policy map of atlas-b with the calls Kubescape saw drawn beside the lines the policies allow, among them a call from traffic / client to shop / recommender that no policy covers](docs/screenshots/connections.png)

Connections: the calls Kubescape saw, beside what the policies allow.

![The suggested NetworkPolicy for traffic / client in atlas-b: what Kubescape built it from, the warning that Kubescape started watching after the containers were already running, and the policy in the editor, ready to review and create](docs/screenshots/suggestion.png)

Suggested NetworkPolicy: Kubescape's policy for one workload, what it would change, and creating it with netatlas's account or your own token.

![The Traffic view of the example cluster atlas-b: its workloads in namespace boxes, laid out top to bottom, each call with its requests or bytes a second, a dashed line where no policy covers a call and a dotted one where a policy allows a call nobody made](docs/screenshots/traffic.png)

Traffic: the calls Istio measured over the time you choose, from 5 minutes to 7 days, each marked against the policies.

![The Overview of the two example clusters, atlas-a and atlas-b: the totals, a row per cluster with its Kubernetes version, workloads, policies, open workloads, enforcer, Istio mode and the critical and high vulnerabilities and failed controls Kubescape found, and the list of what needs attention](docs/screenshots/overview.png)

Overview: every cluster in one table, and what needs attention in each.

![The Workloads page of atlas-b: a row per workload grouped by namespace, with its kind, its pods, what its policies do to it, how many ways into the cluster from outside it lead to it, its critical and high vulnerabilities and failed controls, how many alerts it raised in the last 24 hours, and the calls Kubescape saw](docs/screenshots/workloads.png)

Workloads: every workload of a cluster with its pods, policies, ways in, findings, alerts of the last 24 hours and the calls Kubescape saw.

![The Outbound page of atlas-b: the ServiceEntry host outside-http.example with the workloads that may call it and the one that does, the TCP calls Istio cannot name, and the workloads that may call any other address or domain](docs/screenshots/outbound.png)

Outbound: each destination outside the cluster, who may call it and who does.

![The Exposure page of atlas-b: the line saying this cluster serves no Gateway API so it has no routes, the filters, and a table of ways in grouped by kind, from load balancer to host network, each with its address, ports, hosts and paths, who may connect and the workloads behind it, and a note on the Istio route's row that netatlas cannot tell which requests reach a Service because it does not evaluate regular expressions](docs/screenshots/exposure.png)

Exposure: each way into a cluster from outside it, with its address, ports, hosts and paths, who may connect and the workloads behind it.

![The Findings view of atlas-b: a row per workload, grouped by namespace with each namespace's totals, with its critical, high, medium and low vulnerabilities, a Loaded column with the critical and high ones in packages the containers loaded, its failed controls and the time of each scan, the open workloads marked, not scanned where Kubescape has no result, and the filters above the table](docs/screenshots/findings.png)

Findings: each workload's vulnerabilities and failed controls from Kubescape, the most severe first in each namespace.

![The Alerts page of atlas-b: the line saying what was read from how many node agents and the rules in force, the filters, and a table of alerts, newest first, each with its time, workload, container, rule, severity, what happened and node](docs/screenshots/alerts.png)

Alerts: what Kubescape's node agent detected, newest first.

![The Access page of atlas-b on its Findings tab: the filters, then a block for each rule that matched, with its grade, title and advice, the subjects, roles and namespaces it names, and the workloads that run as each service account](docs/screenshots/access.png)

Access: who may do what, checked against Krane's risk rules.

0.5.0 adds a sign-in page: one username and password per install, with a password netatlas makes the first time it starts unless you set one. In mode writer, the default, whoever is signed in applies NetworkPolicies with netatlas's own account, never in `kube-system` or the other namespaces of `apply.refusedNamespaces`, or with their own token. The chart's modes are now `writer`, `viewer` and `access`, an upgrade replaces its one pod instead of rolling it, and a NetworkPolicy keeps other pods off netatlas while the ingress is off. A 0.4.0 release cannot be upgraded to 0.5.0 or later. [Upgrading](docs/install.md#upgrading) gives the steps, among them the new names of the modes.

0.3.0 adds the Findings view, and what Kubescape found shows in the Overview and on both maps. It also changes what open means: a workload is open when no NetworkPolicy selects it for ingress and no ALLOW AuthorizationPolicy selects it, where the Overview of earlier versions counted the workloads that no policy selects. Kubescape is a separate project, which netatlas's chart can install in each cluster ([Kubescape](docs/kubescape.md)); a cluster that keeps a Kubescape of its own installs it with Kubescape's own chart ([Findings](docs/findings.md#install-kubescape)).

0.3.1 also counts a workload as open when a policy selects it but lets every caller in: NetworkPolicies whose rules let any caller in on every port no longer count as restricting it, and neither does an ALLOW AuthorizationPolicy with an empty rule.

The views column lists the views in this order: Overview and Workloads; under Network, Policy map, Policies, Traffic, Outbound and Exposure; under Security, Findings, Alerts and Access. On a window narrower than 784 px the column is a bar with netatlas's mark, the cluster's name and a `Menu` button, which opens a list of every page by name ([the menu on a narrow window](docs/policy-map.md#moving-around-the-map)). A view's link keeps the cluster you chose, except the Overview's, which shows every cluster, and the links of Traffic and Outbound keep the time you chose too. The list `Data sources`, in the header of every page, counts the clusters each source answers for: `Kubernetes API, 2 of 2`, `Prometheus, 1 of 2` while a cluster names a Prometheus, and `Kubescape, 1 of 2`. While a source answers for no cluster, the summary shows a small empty ring. Above `Sign out`, `Theme` switches netatlas between `Dark`, which it opens in, and `White`; on a narrow window it is in the list `Menu` opens. With the menu folded, one button shows the theme in use and switches to the other. The browser remembers the choice for up to a year, for every page and the sign-in page, also where the page runs no script, and each browser keeps its own. Every page has a title of its own in the browser's tab: its name, its cluster, then `netatlas`, for example `Alerts · atlas-b · netatlas`. The two tabs of Findings have their own, `Findings · atlas-b · netatlas` and `Other resources · Findings · atlas-b · netatlas`. While netatlas has not read a cluster yet, the title of a workload's page or of a suggested NetworkPolicy leaves out the workload, because the address may name a workload the cluster does not run. A filter or a search does not change a title. The pictures on this page show `Dark`.

- **Overview**: a row per cluster with its Kubernetes version, workloads, policies, open workloads (a workload is open when no NetworkPolicy, no Cilium policy and no ALLOW AuthorizationPolicy restricts who may call it and no DENY AuthorizationPolicy refuses every request to it, so Istio lets in every request its DENY and CUSTOM policies do not refuse: [Open workloads](docs/open-workloads.md)), the enforcer it found, its Istio mode, the critical and high vulnerabilities and failed controls Kubescape found in its workloads, and a list of what needs attention. The list names the open workloads that have a critical or high vulnerability. It also warns when an egress NetworkPolicy keeps a workload from istiod, so new pods do not become ready, or from the cluster's DNS, so names do not resolve ([Egress the mesh needs](docs/mesh-egress.md)). After a search in the header, a screen reader hears how many clusters it keeps.
- **Workloads**: every workload of one cluster in one table, in groups by namespace: its kind, its pods, the service account they run as, what its policies do to it, how many ways into the cluster from outside it lead to it, where it is first reached and how many more, its critical and high vulnerabilities and failed controls from Kubescape, the alerts Kubescape's node agent raised about it in the last 24 hours, and the calls Kubescape's node agent saw. Filters keep the open workloads, the exposed ones, the ones with a critical or high count, the ones with alerts, a namespace or a name. A workload's page has the tabs Summary, Findings, Behaviour, Alerts, Ways in and Access: Findings is what Kubescape found in it, Behaviour lists the programs, files, system calls and Linux capabilities Kubescape saw each container use while it learned it, Alerts lists what the node agent detected about it, Ways in lists one line for each host and path that leads to the workload, with what it goes through, and Access names the service accounts its pods run as and what Krane's risk rules say about them. An empty list in Behaviour says netatlas cannot tell whether the container did nothing, and a count in Ways in that may be too low says so and never reads 0 ([Workloads](docs/workloads.md), [Behaviour](docs/behaviour.md), [Exposure](docs/exposure.md), [Access](docs/access.md)).
- **Policy map**: one cluster's workloads by namespace, the Internet as one node, and a line for each call a NetworkPolicy, a Cilium policy or an Istio AuthorizationPolicy allows ([Cilium policies](docs/cilium-network-policies.md)). An open workload is marked open, and its mark names the DENY and CUSTOM policies that still refuse some callers, for example `any caller recommender-deny does not refuse`; the workload panel says why it is open and shows its findings. A DENY policy with an empty rule refuses every request, so a workload it selects is not open. A workload that only a policy at its waypoint restricts is open except through its waypoint: a call straight to its pods skips the waypoint, so its mark says `any caller not through its waypoint`, and its panel names the waypoint and gives Istio's remedy ([Open workloads](docs/open-workloads.md)). An open workload with a critical or high vulnerability in its own containers is also marked `open and vulnerable`. The map and the workload panel draw each layer's own lines, so an Istio line can be drawn for a pair a NetworkPolicy refuses, and the Traffic view's Allowed, not used lists a pair only when neither layer refuses it. The Internet node opens a short list of what leaves the cluster. The map is laid out top to bottom, with a caller above what it calls, and starts at a size where every name can be read, so a tall map makes the page longer. A bar under the map has Zoom In, Zoom Out, Fit View and Minimap buttons, you drag the map to move it, and Full screen fills the window with it ([the map](docs/policy-map.md#moving-around-the-map)). Its View switch shows the workloads as the drawn Map or as a Grid of tiles by namespace, and a workload that NetworkPolicies or Cilium policies restrict both ways, with no rule that leaves it open and no critical or high vulnerability known, has a green box that says `restricted both ways` ([what the green says](docs/policy-map.md#restricted-workloads-on-the-map)). A line from the Internet's box to each workload that a way in from outside reaches is labelled with its first host and path, or its first address, and how many more, and a thin grey line says that netatlas cannot tell whether a way reaches the workload ([Ways in from outside](docs/policy-map.md#ways-in-from-outside)). A workload's panel starts with its ways in. The `Lines` dropdown shows or hides each kind of line, `Ways in` among them, and the calls Kubescape saw are off until you turn them on ([Connections](docs/connections.md)).
- **Policies**: every policy, grouped by cluster, and the editor for one NetworkPolicy, with a line difference before anything is saved. Istio policies are shown, not edited. Under each cluster, `Suggested by Kubescape` lists the NetworkPolicy Kubescape suggests for each workload it learned, with what it would change, to create with netatlas's account or your own token ([Suggested policies](docs/suggested-policies.md)). After a search in the header, a screen reader hears how many policies it keeps, and how many of Kubescape's suggestions. The count of suggestions reads `or more` while a cluster shown has not been read yet, netatlas may not read Kubescape's records there, or Kubescape is not answering and netatlas holds none from before.
- **Traffic**: one cluster's calls, read from Istio's metrics in Prometheus: requests, errors and bytes per second over the time you choose, from the last 5 minutes to the last 7 days. Each call is marked against the policies: allowed, covered by no policy, refused by Istio, refused by the network, or answered though the policies deny it, and a call that leaves the cluster goes to the Internet node. A dotted line is a call a policy allows that was not seen, and a grey dotted one, labelled `not measured`, is a call behind a waypoint that could not be measured. The map starts at a size where every name can be read, alike workloads of a namespace stand in rows with one line to each peer, and a press on a workload shows only its calls. A drawer lists what stands out. Where netatlas may not read a kind of policy, it says so and leaves the calls that need it unmarked ([Traffic](docs/traffic.md)).
- **Outbound**: a page of its own, linked from the Traffic page, with a row for each destination outside the cluster, with the workloads that may call it, by NetworkPolicy (IP addresses) and by Istio (host names) side by side, and the workloads that do call it, from the same metrics. A fifth column, Kubescape saw, names the workloads Kubescape's node agent saw call it. A search box finds a destination or a workload ([Outbound](docs/outbound.md)).
- **Exposure**: each way into one cluster from outside it, by kind: a load balancer, a node port, an external IP, an Ingress, a Gateway API route, an Istio route, a host port or host networking. A row has its address, ports, hosts and paths, who may connect and the workloads behind it, with filters for the namespace, the kind of way, the open workloads and a search. Where netatlas can follow a host and path to the workloads it leads to, it shows one line for each, with what it goes through, on a workload's Ways in tab and in its panel on the Policy map, and the Workloads list shows where a workload is first reached and how many more. netatlas says `cannot tell` where it cannot follow a way, and never says that an address can be reached from the Internet ([Exposure](docs/exposure.md)).
- **Findings**: what Kubescape found in each workload of one cluster, read from the results Kubescape stores in the cluster: the vulnerabilities in the images of its own containers and the controls its configuration fails, counted by severity. A column Loaded and the checkbox Only in loaded packages count the vulnerabilities in packages a container ran or opened while Kubescape learned it, and say `not known` where Kubescape gave no loaded counts. A workload's Findings tab lists each image's vulnerabilities with the version that fixes them, which can be only the loaded ones, and each failed control with the paths to change. The containers Istio adds are listed apart, and Kubescape's results about things that are not workloads are under Other resources. A side that Kubescape has no result for says so, and never shows a zero ([Findings](docs/findings.md)).
- **Alerts**: what Kubescape's node agent detected in each cluster, newest first, read from the node agent's own log through the cluster's API server: the rule that fired, the workload and container, what happened and the process. The Workloads list counts each workload's alerts, and its page has an Alerts tab. Kubescape raises alerts only while its runtime detection is on, which netatlas's chart turns on ([Turn runtime detection on](docs/alerts.md#turn-runtime-detection-on)) and netatlas cannot see, so a page with no alert says what was read and since when, and never says that nothing happened ([Alerts](docs/alerts.md)).
- **Access**: who may do what in one cluster, read from its Roles, ClusterRoles, RoleBindings and ClusterRoleBindings and checked against Krane's risk rules, which netatlas evaluates in its own code. Its tabs are an overview, the findings of each rule that matched with the subjects, roles and namespaces it names, a tree of who holds which role, what a namespace, subject or role reaches, and every rule with its grade. The Workloads list has a column Runs as, and a workload's page has a card Runs as and a tab Access. Custom rules and an allow list come in Krane's own formats through two chart values. The page says what the Roles and bindings grant, never what a subject may do, because RBAC is not the only authorizer, and it lists a rule it did not evaluate as not evaluated and never as passed ([Access](docs/access.md)).

netatlas watches namespaces, pods, Services, ReplicaSets, Jobs, DaemonSets, EndpointSlices, Ingresses, IngressClasses, Gateways, GatewayClasses, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config. It also watches HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes and UDPRoutes, and Istio's Gateways and VirtualServices, each only where the cluster serves it at `v1`. Ingresses, IngressClasses, the routes, Istio's Gateways and VirtualServices, with Services, EndpointSlices and pods, tell it the ways into a cluster from outside it and the workloads behind each ([Exposure](docs/exposure.md)). Where the cluster serves Cilium's kinds, it also watches CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies and the ConfigMap cilium-config, which holds Cilium's settings, and keeps of it only the settings that change what Cilium lets through. No other ConfigMap is read. Services, EndpointSlices, ServiceEntries, Gateways and GatewayClasses tell it which Istio waypoint, if any, decides calls to a workload, and it reads the Gateways and GatewayClasses only where the cluster serves the Gateway API. Where Kubescape is installed, it lists and reads Kubescape's results, the connections it saw and the NetworkPolicies it suggests, six kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them ([what netatlas reads from Kubescape](docs/findings.md#what-netatlas-reads-from-kubescape)). It also lists Kubescape's rules and rule bindings, and reads the log of Kubescape's node agent in Kubescape's namespace, for the alerts ([Alerts](docs/alerts.md#the-role)). It watches Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, which hold no secret and name users and groups, for the Access page ([Access](docs/access.md#the-role)). It keeps no token of yours: Apply and Create policy use netatlas's own account, which is the default in mode writer, or the token you paste, which is used for that one request and not kept. Traffic comes from the Prometheus you name for a cluster. netatlas runs in your own cluster, needs no account with us and sends nothing to us.

## How it works

netatlas runs once, in one cluster, and reaches every cluster you add on the page or list in your values through its Kubernetes API and the Prometheus you name for it. For a cluster read with the pod's AWS role (`login.type: eks`), it also asks AWS for that role's credentials. This picture shows what it reads there and the change it makes.

![netatlas, installed with the chart in writer mode behind a sign-in page, reads each cluster's Kubernetes API with the account it makes there from a kubeconfig you paste, or through the read access the chart installs in access mode, the Prometheus of a cluster listed in its values, and Kubescape's results, the connections its node agent saw, the alerts it raised and each cluster's Roles and bindings, and changes only the NetworkPolicy you apply or create, with its own account or your own token](docs/screenshots/how-it-works.svg)

## Documentation

- [Install](docs/install.md): the chart, its values, signing in, port-forward, health, the ingress and upgrading.
- [Identity proxy](docs/identity-proxy.md): signing in with your identity provider through oauth2-proxy, and naming who may apply NetworkPolicies.
- [Access mode](docs/access-mode.md): the chart in a cluster netatlas reads: the read access, and the writer role when you turn it on.
- [Clusters](docs/clusters.md): adding a cluster on the page, removing it, the `clusters` value, and reading a cluster with a token.
- [EKS](docs/eks.md): reading EKS clusters with the pod's AWS role.
- [Workloads](docs/workloads.md): every workload of a cluster with its pods, policies, ways in, findings and the calls Kubescape saw, and the page of one workload with its tabs.
- [Behaviour](docs/behaviour.md): the programs, files, system calls and Linux capabilities Kubescape saw each container use, and why an empty list does not mean none.
- [Exposure](docs/exposure.md): the ways into a cluster from outside it, load balancers, node ports, Ingresses, Gateway API and Istio routes, and the workloads behind each.
- [Policy map](docs/policy-map.md): which workload may call which, by NetworkPolicy, Cilium policy and Istio, and how to move around the map.
- [Open workloads](docs/open-workloads.md): what open means, where netatlas shows it, and how to close one.
- [Cilium policies](docs/cilium-network-policies.md): how netatlas reads CiliumNetworkPolicies and Cilium's settings beside NetworkPolicies, what it draws, and what it does not evaluate.
- [Istio AuthorizationPolicies](docs/istio-authorization-policies.md): how Istio decides, what netatlas draws for each policy, and the calls Istio refused.
- [Egress the mesh needs](docs/mesh-egress.md): egress policies that cut a workload off from istiod or DNS, and the rule that fixes each.
- [Editing and Apply](docs/editing.md): the editor, Copy YAML, and Apply with netatlas's account or your own token.
- [Traffic](docs/traffic.md): Prometheus access, what the figures and marks mean, and what Istio's metrics cannot tell.
- [Outbound](docs/outbound.md): the page of what leaves a cluster: each destination, the workloads that may call it and the ones that do.
- [Findings](docs/findings.md): Kubescape's results per workload, installing Kubescape for netatlas, and what each state means.
- [Alerts](docs/alerts.md): what Kubescape's node agent detected, read from its log.
- [Access](docs/access.md): who may do what in a cluster, its Roles and bindings checked against Krane's risk rules.
- [Kubescape](docs/kubescape.md): installing Kubescape with netatlas's chart, and what its node agent needs from each node.
- [Connections](docs/connections.md): the calls Kubescape saw, on the Policy map, in the panel and in Outbound, and what it cannot see.
- [Suggested policies](docs/suggested-policies.md): Kubescape's suggested NetworkPolicy per workload, what it would change, and creating it.
- [What netatlas does not do yet](docs/todo.md)

## Development

netatlas is a Next.js app in TypeScript. With Node 26.13.1 or later:

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm run lint
npm test
npm run build
npm run test:package
npm run e2e:standalone
```

`npm run e2e:standalone` runs the built server, so it comes after `npm run build`. Both browser runs need the Chromium that `npx playwright install chromium` downloads. `npm run test:package` renders the chart with helm and tests the release's version check, `scripts/release-versions.sh`, which reads the files with yq, so it needs both. It also tests `scripts/release-github.sh`, which creates the GitHub Release with curl and jq.

The kind battery starts two kind clusters with an example shop. The one with Istio also runs Istio's sample Prometheus and a load generator, which calls servers in that cluster and servers outside both clusters, in one docker container. The battery installs netatlas in the other cluster with its chart, waits until Prometheus has recorded the load generator's calls, and runs the browser journeys against both clusters. `kubescape.sh` installs netatlas's chart in the cluster with Istio as a person would in a cluster netatlas reads: in access mode with `access.writer=true`, with Kubescape's storage alone, so nothing scans. It writes fixed results into storage, which the findings journeys read. The journeys' global setup adds that cluster on netatlas's page with kind's admin kubeconfig, and uses the account and roles that release made, so `kubescape.sh` runs before the journeys. `npm run test:kind-chart` then tests the chart's checks that need a cluster against that release. The journeys sign in with a test password that `install.sh` makes once into a git-ignored file under `e2e/.generated/`. `npm run test:kind-login` runs after the journeys: it installs a second release in atlas-a, where netatlas runs, with no password given, as a person does, and tests the sign-in, the NetworkPolicy and an upgrade against it. `down.sh` deletes the clusters and the container. It needs docker, kind, helm, kubectl, yq and Playwright's Chromium:

```sh
bash scripts/e2e/up.sh
bash scripts/e2e/kubescape.sh
bash scripts/e2e/install.sh
npm run test:kind-chart
bash scripts/e2e/wait-traffic.sh
npm run e2e:kind
npm run test:kind-login
bash scripts/e2e/down.sh
```

A run stopped inside a journey leaves its change in the clusters: the namespaces journeys 07 and 08 make in atlas-b, journey 05's change to a policy in atlas-a, and the Prometheus that journey 09 stops. `npm run e2e:kind` puts these back before its first journey, so a rerun needs no `up.sh`. The exception is journey 99, which stops atlas-b: after it, `npm run e2e:kind` stops at once with `atlas-b does not answer: start it again with bash scripts/e2e/up.sh`. Starting atlas-b again starts Kubescape's storage again, whose cleanup deletes some of the written results, so after `up.sh` run `kubescape.sh` again; until then `npm run e2e:kind` stops with `Kubescape's fixtures are missing in atlas-b: run bash scripts/e2e/kubescape.sh`.

The battery's Kubescape runs without its node agent, which needs fanotify permission events from the node's kernel, and Docker Desktop's kernel has none. `bash scripts/e2e/node-agent.sh <empty folder>` starts a kind cluster of its own, `netatlas-agent`, with Kubescape's real node agent, and runs `npm run test:node-agent` against what the agent records: run those tests only through it, on a Linux machine whose kernel has the events and with jq and curl besides the battery's tools, as CI's node-agent job does. The script downloads Kubescape's vulnerability database, so the machine must reach the host that serves it.

The battery's Istio runs sidecars only. `bash scripts/e2e/ambient.sh` starts a kind cluster of its own, `netatlas-ambient`, with Istio in ambient mode, the Gateway API and one waypoint, and installs netatlas in it with its chart. `npm run e2e:ambient` runs its journey: it makes real calls through the waypoint and straight to a pod, waits until Istio answers each as the policies in place say, and checks what netatlas's Policy map says of the same calls against those answers. One call goes to `recommender-legacy` in the namespace `legacy`, a Service with no selector whose EndpointSlice the journey makes, naming a pod of the namespace `shop`. It needs docker, kind, helm, kubectl, curl and Playwright's Chromium. CI's ambient job runs both, and the kind battery needs none of it. The required check waits for the ambient job, and for CI's cilium job.

Kubescape's packaged chart is pinned by its sha256 in `charts/kubescape-operator.sha256`, and every place that runs `helm dependency update` checks the archive it fetched with `scripts/kubescape-chart-digest.sh` right after. A pull request that moves Kubescape's version in `charts/netatlas/Chart.yaml` fails that check until the new archive's sha256 is measured on two separate downloads and committed there as `sha256sum` prints it, before `scripts/kubescape-crds.sh` runs, as its header says; run these in two empty folders, with the version `Chart.yaml` names, 1.42.0 now:

```sh
helm pull kubescape-operator --repo https://kubescape.github.io/helm-charts/ --version 1.42.0
sha256sum kubescape-operator-1.42.0.tgz
```

The pictures in this README are committed under `docs/screenshots/`. `npm run screenshots` takes them again from the same clusters, for example for a release, and fails rather than take a page that has not finished loading. Run it after `wait-traffic.sh` and before `npm run e2e:kind`, whose last journey stops atlas-b.

The demo video, on the site's home page and linked at the top of this README, is recorded from the same clusters by `npm run demo`: a Playwright walk through the Overview, the Policy map and the editor, Traffic, Outbound, Workloads with one workload's Behaviour, Findings that applies nothing, and Access with a workload's Access tab, then `scripts/encode-demo.sh`, which makes the walk and a clip of each view into MP4 files under `docs/demo/`, with the poster of the whole walk, and their lengths in `site/data/demo.toml`. ffmpeg runs in docker, in the image `scripts/ffmpeg-image` pins by digest. The walk has none of the journeys' global setup, which adds atlas-b on netatlas's page, so without it atlas-b waits to be added: run it after `wait-traffic.sh` and a run that has that setup, such as `npm run screenshots`, and before `npm run e2e:kind`, and before each release is tagged, so the video shows the release. GitHub plays no video a README names, so this README shows the poster and links the video on the site.

The documentation site is the home page under `site/`, the pages under `docs/`, the pictures under `docs/screenshots/` and the demo under `docs/demo/`, built with Hugo in docker and then checked. Its docs index lists the pages of this README's Documentation list, in its order, each from its own item there, the line that starts with its link, with the text after that link. So the build fails on a page under `docs/` that has no item of its own, and on a page the list links more than once, in two items or inside another page's line; its footer reads the Made by section:

```sh
scripts/build-site.sh <empty folder>
scripts/check-site.sh <that folder>
```

The check reads Ubuntu's grep and awk, which differ from a Mac's and from those of CI's runners, so CI runs it with `scripts/check-site-linux.sh <that folder>`, in docker, in the Ubuntu image `scripts/ubuntu-image` pins by digest; run it the same way before a push. The site's browser tests open the built site in Chromium and WebKit, in Playwright's image, which `scripts/playwright-image` pins by digest and which must name the Playwright release `npm ci` installed:

```sh
scripts/e2e-site-linux.sh <that folder>
```

What the build refuses is tested apart from the built site: each test builds a changed copy of the repository with that copy's own `scripts/build-site.sh` and compares the error with the sentence that names the fault. It needs docker, and CI runs it in the `site` job:

```sh
npm run test:site-build
```

## Made by

netatlas is made by the team behind [Transferify](https://transferify.eu) ([transferify.ro](https://transferify.ro) in Romania).

## Licence

Apache-2.0. See [LICENSE](LICENSE).

Krane's risk rules in `third-party/krane/rules.yaml` are Krane's, under the Apache License 2.0: see [Access](docs/access.md#credit).
