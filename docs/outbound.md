# Outbound: what leaves each cluster

Outbound is a page of its own, beside the Traffic page. It lists each destination outside a cluster, the workloads that may call it, the workloads that do, and the ones Kubescape saw call it. It sets what the policies allow beside what Istio measured, so you see which pods call hosts outside the cluster and which of them are allowed to. The calls come from Istio's metrics in Prometheus: [Traffic](traffic.md#connect-netatlas-to-prometheus) connects netatlas to it. Without a Prometheus, Outbound still lists what the policies allow. [Egress the mesh needs](mesh-egress.md) covers the egress policies that cut a workload off from istiod or DNS.

![The Outbound page of atlas-b: the ServiceEntry host outside-http.example with the workloads that may call it and the one that does, the TCP calls Istio cannot name, and the workloads that may call any other address or domain](screenshots/outbound.png)

<a id="the-outbound-view"></a><a id="outbound-on-the-traffic-page"></a>

## The Outbound page

Outbound shows what leaves a cluster for domains and IPs outside it. Choose Outbound in the views column, under Network. Its address is `/outbound/<cluster>` for one cluster and `/outbound` for every cluster. Its search (`q`) and its time are kept in the address, so a link keeps them. Choosing another cluster in the cluster dropdown, or All clusters, keeps the search too. An old link to Outbound's place on the Traffic page opens the Traffic page at its top, because Outbound has a page of its own. The Traffic page links to it from its list `On this page`, as `Outbound: what leaves <cluster>`, and on the Policy map the Internet node's panel links to it as `Open Outbound` ([The Internet node's short list](#the-internet-nodes-short-list)). The page is headed `Outbound`. It lists one cluster, or, with All clusters chosen, every cluster in name order under its own heading. At its top it says `What leaves <cluster>: what the policies allow out, and what Istio measured over the last 5 minutes.`, or `What leaves each cluster: ...` with All clusters chosen, naming the time chosen in the dropdown `Time` beside it ([Choosing the time](traffic.md#choosing-the-time)). For a cluster that names no Prometheus, and for All clusters when no cluster shown names one, there is no figure over any time: the page has no `Time` choice, its opening line reads `What leaves <cluster>: what the policies allow out.` and names no time, and it has no closing sentence about the time. Otherwise, at the end of the page it says `The time chosen changes only what Istio measured. What the policies allow and what Kubescape saw do not depend on it.` Under each cluster's note it says `Cannot read <Kind>: netatlas's role does not allow it.` for each of Namespaces, Pods, ReplicaSets, Jobs, NetworkPolicies, AuthorizationPolicies, ServiceEntries, Sidecars, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies that netatlas may not read, because a kind it may not read reads as none, and no verdict may rest on that.

The table sits in a scroll box named `Destinations of <cluster>`, which takes the keyboard focus so that the keyboard can scroll it, and each row is named by its destination. It has five columns, and the policies, the metrics and what Kubescape saw stay side by side:

- **Destination**: where calls go. [The rows](#the-rows) lists each kind.
- **Ports**: the ports of a ServiceEntry host, or the ports the rules open to an address range. The other rows leave it empty.
- **May call**: what the policies allow out. Two layers each give their own verdict for a workload, and netatlas never merges them: a NetworkPolicy decides by IP address, and Istio decides by host name. A host name and an address range are different kinds of rule, and netatlas cannot join them. Workloads that share both verdict lines are one group. Outbound prints the names of the group (`<namespace> / <name>`), the first twelve and then `and <n> more`, and under them the two lines once: `NetworkPolicy: <verdict>` and `Istio: <verdict>`.
- **Do call**: what workloads actually call, from the metrics, each with its figure per second over the time chosen: requests (`52 req/s`) or, for TCP and TLS, which carry no requests, bytes (`18 kB/s`). The busiest caller comes first, by its requests plus its closed connections. Outbound reads only the caller's report (`reporter="source"`), because only the caller's proxy saw where a call left the cluster. A caller netatlas does not see in the cluster is listed here by name with no verdict under May call, and a caller Istio cannot name is `Callers outside the mesh`.
- **Kubescape saw**: the workloads Kubescape's node agent saw call the destination, with the ports, and `still learning` beside a workload Kubescape is still learning ([In Outbound](connections.md#in-outbound)).

Under May call, the list of a ServiceEntry host starts with the workloads that call it, then the other workloads that a rule of either layer lets call it. Every other workload that neither layer blocks is counted, not named: `and <n> other workloads that may call it`. Naming them would repeat, on every host's row, the workloads that may call any host, which the row `Any other address or domain` names once.

Do call is empty when netatlas has no figures: the cluster names no Prometheus (the column heading then says `No traffic source for <cluster>: its registry entry names no Prometheus.`), or Prometheus has not answered yet, or has no figures for the time chosen ([A chosen time with no figures](traffic.md#a-chosen-time-with-no-figures)). Once there are figures, a destination nobody called says `none`. The rows of address blocks and the row `Any other address or domain` have no Do call. An address block's stays empty because Istio records no address, so a call to a block is never counted and `none` would say nobody called it. The row `Any other address or domain` states what workloads may do, and each call is on the row of where it went.

The search box at the top of Outbound (`workload or destination`), after the dropdown `Time`, keeps the rows whose destination contains what you type, or that list a matching workload under May call, Do call or Kubescape saw. It also keeps a row by a name or an address Kubescape saw there, a name typed with the final dot Kubescape records among them. It ignores case and the spaces around the text, and it keeps a row whole. On the row `Any other address or domain` it keeps only the workloads that match, unless the destination itself matches, and the row goes when none does. With no match the page says `No destination matches the search.`, and a cluster with nothing outside it says `No destination outside the cluster.` It says so only when netatlas could read every kind Outbound rests on: when a kind could not be read and no row is made, the page shows no sentence, and the `Cannot read` lines above it say why. Once the search has not changed for a second, a screen reader hears how many destinations it keeps, for example `1 destination matches the search.` The count reads `or more` where a row may be missing because netatlas has not read a source yet or could not read it. After you choose another time it hears the count again, and with no search set it says only how many there are, for example `5 destinations.` With several clusters shown and none having a destination outside it, it hears `No destination outside the clusters.`

## The rows

The rows come in this order: hosts, busiest first; then the rows of calls Istio cannot name or sent elsewhere, in the order of the table below; then the address ranges, by text; then the destinations only Kubescape saw, by destination; then the one row for the workloads that may call any address. A row is one of these:

| Destination | One row for | Ports | The note under the destination |
|---|---|---|---|
| A host as its ServiceEntry writes it, a wildcard host as `*.example.com` (a call's Host header matches it whatever its letter case) | each host | each port of its ServiceEntries, as `HTTP 8080` | none |
| A host seen in calls that no ServiceEntry names | each host | empty | none |
| `Blocked by REGISTRY_ONLY: <host>`, or `Blocked by REGISTRY_ONLY` when no host was named | each caller | empty | `Istio refused these calls: the host is not registered.` |
| `Unregistered TLS or TCP traffic` | each caller | empty | `Istio keeps no host, SNI or IP for these calls, so netatlas cannot name the destination.` |
| `Unattributed traffic` | each caller | empty | `ztunnel recorded no destination for these calls.` |
| `Through the egress gateway <namespace> / <name>` | each caller | empty | `Istio splits this link in two: the gateway's own calls are listed under their hosts.` |
| `Another cluster of the mesh (<cluster>)` | each cluster | empty | none |
| An address block an egress rule names, as `203.0.113.0/24` or `203.0.113.0/24 except 203.0.113.128/25` | each block | the ports the rules open to it, as `TCP 443`, `every TCP port` or `every port` | `Istio records no address, so calls to this range are not counted here.` |
| A destination only Kubescape saw, by the first name Kubescape recorded for it or by its address | each address and port Kubescape saw called that no host row takes | the port it was called on, as `TCP 8078` | its other names and its address, or, for an address with no name of its own there, `Kubescape saw the name <name> for this address on <port>` |
| `Any other address or domain` | the whole cluster | empty | `What these workloads call is listed in the rows above.` |

A destination only Kubescape saw has, under Do call, `Istio has no record of calls to this address. Istio names no destination for TCP or TLS to a host it does not know (the Unregistered rows may be these calls), and measures neither DNS over UDP nor callers outside the mesh.` A destination Kubescape saw by a name of a host row joins that row instead ([In Outbound](connections.md#in-outbound)).

An address block's May call lists the workloads whose rules name it, with the NetworkPolicy line `allowed by <policy> (<block>) on <ports>`, for example `on TCP 443` or `on every port`, and their Istio layer. The ports are the ones that workload's own rules open to the block; the Ports cell of the row is the union of every workload's. A workload that a Cilium deny of `world`, or of the same block, refuses is not listed; a deny of only a part of the block leaves it listed. While netatlas cannot read Cilium's settings, or finds no Cilium agent it knows, a NetworkPolicy's rule puts no workload on the row; a Cilium policy's rule still does. Calls to a block are not counted, because Istio records no address, so its Do call is empty. While netatlas may not read NetworkPolicies, or either Cilium kind in a cluster that serves them, the rows of address blocks are not made, and neither is the row `Any other address or domain`: without the policies netatlas knows no block, and no workload that may call any address. The row `Any other address or domain` lists, as one May call, every workload whose NetworkPolicies leave every address open and whose Istio layer is `any domain` or `not in the mesh`. A workload a policy may restrict, where netatlas cannot tell whether the policy selects it, is left off.

## The NetworkPolicy layer

NetworkPolicy cannot name a domain. In a cluster that runs Cilium, this layer judges Cilium's policies with the NetworkPolicies, as Cilium does: their allows add up, and a Cilium deny refuses an address before any allow lets it through ([Cilium policies](cilium-network-policies.md#traffic-kubescapes-calls-and-outbound)). While netatlas may not read NetworkPolicies, or either Cilium kind in a cluster that serves them, every NetworkPolicy line reads `depends: netatlas's role may not read <kinds>`, naming each of the three it may not read, for example `depends: netatlas's role may not read NetworkPolicies` or `depends: netatlas's role may not read CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies`. Otherwise, for a workload it says:

- `any address: no NetworkPolicy restricts its egress` when nothing restricts its egress side, or `any address: no NetworkPolicy or Cilium policy restricts its egress` in a cluster that serves Cilium's kinds.
- Otherwise the address ranges (`ipBlock`, minus `except`) and ports its egress rules allow.

For a ServiceEntry host, netatlas judges the address and port the sidecar connects to, because that is what a NetworkPolicy sees leave the pod:

| ServiceEntry `resolution` | The address netatlas judges |
|---|---|
| `NONE` (the default) | The entry's `addresses`: the sidecar passes the call through to the address the app dialled. |
| `STATIC` | The addresses of the entry's endpoints. |
| `DNS` and the other resolutions | None: what a name resolves to is not known, so the NetworkPolicy line cannot name an address. The table of verdicts below says what the policies then give. |

Istio serves every port of an entry, so netatlas judges every port. The port is the endpoint's own port for the entry port's name, else the entry port's `targetPort`, else its `number`. netatlas judges the ports one by one and compares their outcomes, the first column of the table below. Where every port gives the same text, that is the verdict. Where every port has the same outcome and it is not `depends`, the verdict is that outcome, with each port's text once, in the entry's order, joined as `<a> and <b>`, or `<a>, <b> and <c>` for three, for example `allowed by <policy> (198.51.100.0/24) and allowed by <other policy> (198.51.100.0/24)`, or `blocked by <policy>: no egress rule admits TCP 80 to an address outside the cluster and blocked by <policy>: no egress rule admits TCP 443 to an address outside the cluster`. Where the outcomes differ, it is `depends on the port it calls`, because each call goes to one of them. A port whose `protocol` is `UDP` (in any case) is judged as UDP, so a policy that opens only TCP on it blocks the call; every other protocol, HTTP, TLS and the rest, is judged as TCP. A caller without a sidecar is judged as for a name whose address is unknown, on each of the entry's own port `number`s, because nothing redirects its call to the `targetPort` or an endpoint's port.

When two ServiceEntries name one host, netatlas judges the one the caller's namespace sees: an entry is seen when its `exportTo` admits the namespace (the rule is in [The Istio layer](#the-istio-layer)), and the entry in the caller's own namespace comes first, as in Istio. A namespace that sees none of them is judged as a caller without a sidecar.

The verdict reads:

| Verdict | Text |
|---|---|
| allowed | `allowed by <policy> (<range>)`; on a row of an address block, `allowed by <policy> (<range>) on <ports>` |
| any | `any address on <ports> (<policies>)`, for a rule with no peers |
| blocked | `blocked by <policies>: no egress rule admits <addresses>`, or `... admits <protocol> <port> to an address outside the cluster`, or `blocked: its egress admits no address outside the cluster (<policies>)`, or `blocked: Cilium's mode is always, and no policy allows its egress` where only Cilium's mode restricts the egress |
| depends | `depends on the address the name resolves to (<policies>)`, `depends on which address it calls: no egress rule of <policies> admits <addresses>`, `depends on which address of <range> it calls (<policies>)`, `depends on the port it calls (<policies>)`, `depends: <reason>` for a Cilium rule netatlas cannot tell holds for the address, or `depends: netatlas's role may not read <kinds>` |

## The Istio layer

Istio's layer is for workloads with a sidecar. netatlas finds the Sidecar that governs a workload, and then its outbound mode, in this order, and the first one found decides:

1. The Sidecar in the pod's namespace whose `workloadSelector` matches the pod (the oldest first).
2. That namespace's Sidecar without a selector.
3. The Sidecar without a selector in Istio's root namespace.
4. The mesh config: the key `mesh` of the ConfigMap `istio` in the namespace istiod runs in, which netatlas takes to be Istio's root namespace (`istio-system` unless the cluster's `istio.rootNamespace` says otherwise). A ConfigMap with no data reads as Istio's defaults. Istio takes a key of the mesh config under its JSON name or its proto name (`outboundTrafficPolicy` or `outbound_traffic_policy`), and the JSON name wins when both are there; netatlas reads both.
5. Istio's default, `ALLOW_ANY`.

Istio uses one Sidecar and the next one down never fills in what it leaves out. A Sidecar that has no `outboundTrafficPolicy` leaves the mode to the mesh config (step 4, then step 5), and its own `egress` hosts still apply. A Sidecar that sets `outboundTrafficPolicy` without a `mode` means `REGISTRY_ONLY`, because it replaces the mesh's policy instead of adding to it.

| Outbound mode | The verdict |
|---|---|
| `ALLOW_ANY`, `ALLOW_ANY_DYNAMIC_DNS` | `any domain (<mode>, <source>)`, where the source is `Sidecar <namespace>/<name>`, `the mesh config` or `Istio's default`. |
| `REGISTRY_ONLY` | `only the hosts listed (REGISTRY_ONLY, <source>)`. A host is `listed: REGISTRY_ONLY admits it (ServiceEntry <namespace>/<name>)` or `blocked: REGISTRY_ONLY, and no ServiceEntry visible to <namespace> lists it`. |

Under `REGISTRY_ONLY` the listed hosts are the hosts of the ServiceEntries visible to the workload's namespace, narrowed by the Sidecar's `egress[].hosts`. A ServiceEntry is visible by its `exportTo`; an empty `exportTo` takes the mesh's `defaultServiceExportTo`, and everywhere when that is not set. A ServiceEntry admits its hosts whatever its `location`, `MESH_EXTERNAL` or `MESH_INTERNAL`: the location changes how Istio treats the backends, not what `REGISTRY_ONLY` admits.

Three workloads get an answer that is not a mode:

| Workload | The verdict |
|---|---|
| A pod without a proxy | `not in the mesh` |
| An ambient workload | `any domain: ztunnel passes unknown traffic through`. ztunnel has no outbound policy, so an ambient workload has no `REGISTRY_ONLY` and is never "blocked" by the mesh's mode. |
| A gateway or a waypoint | `depends: a gateway or waypoint forwards only what its routes name, and netatlas does not read them`. Neither a Sidecar nor the mesh's mode governs them. |

## What "depends" means

"Depends" means netatlas cannot evaluate the rule, so it says why instead of giving a verdict it cannot prove. Each reason, and what to do:

| Layer | The reason | What it means and what to do |
|---|---|---|
| NetworkPolicy | `depends on the address the name resolves to (<policies>)` | netatlas knows no address for the destination, and the policies allow address ranges, so which address the call goes to decides whether it passes. This is the case for a ServiceEntry with `DNS` resolution (or `STATIC` with no endpoints, or `NONE` with no addresses), for a caller without a sidecar, and for every row that names no ServiceEntry: a host seen only in calls, and the rows `Unregistered TLS or TCP traffic`, `Blocked by REGISTRY_ONLY`, `Unattributed traffic`, `Through the egress gateway <namespace> / <name>`, `Another cluster of the mesh (<cluster>)` and `Any other address or domain`. |
| NetworkPolicy | `depends on which address it calls: no egress rule of <policies> admits <addresses>` | The policies admit some of the entry's addresses and refuse others. Calls to the admitted ones pass: a `STATIC` entry spreads its calls over its endpoints, and a `NONE` entry passes the address the app dialled. |
| NetworkPolicy | `depends on which address of <range> it calls (<policies>)` | The entry's address is a range, and the egress rules admit only a part of it: calls to the admitted addresses of the range pass and to the others do not. |
| NetworkPolicy | `depends on the port it calls (<policies>)` | netatlas does not know which port a call uses, and the policies admit the destination on some ports only. For a ServiceEntry the cause is endpoints that use different ports, or ports of the entry whose outcomes differ, for example one blocked and one allowed. On a row that names no ServiceEntry no port is known, so it appears for a workload whose only egress rules have no peers and name ports, for example a policy that allows every address on TCP 443 only. |
| NetworkPolicy | `depends: its CiliumNetworkPolicy <name> allows the addresses of <names>, which netatlas does not resolve` | A `toFQDNs` rule allows the addresses Cilium saw its names resolve to, and netatlas resolves no name, so it cannot tell whether the address is one of them. A cluster-wide policy is named as `its CiliumClusterwideNetworkPolicy <name>`. |
| NetworkPolicy | `depends: its CiliumNetworkPolicy <name> names a CiliumCIDRGroup, which netatlas does not read`, `... names AWS security groups, which netatlas does not read`, `... names the API server, whose addresses netatlas does not know` `... names the entity cluster, which holds the API server, whose addresses netatlas does not know` (or `cluster-mesh`), or `... names the entity host, which holds its own node, whose addresses netatlas does not know` (or `remote-node`, `which holds the other nodes`) | The rule names addresses that netatlas does not know. |
| NetworkPolicy | `depends: netatlas cannot read Cilium's settings` | Cilium's settings could let every call through or refuse every one, whatever the rules say, so every address reads so. [Settings netatlas cannot read](cilium-network-policies.md#settings-netatlas-cannot-read) says when that happens. |
| NetworkPolicy | `depends: netatlas's role may not read NetworkPolicies`, or a list such as `... NetworkPolicies, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies` | The role lacks the rule for those kinds, and a kind netatlas may not read reads as none. Any of them could allow or refuse any address, so every workload's line says it. Apply the rules of [The role](traffic.md#the-role). |
| Istio | `depends: a gateway or waypoint forwards only what its routes name, and netatlas does not read them` | The routes of the gateway or waypoint decide, and netatlas does not read them. |
| Istio | `depends: netatlas's role may not read Sidecars` | The role lacks the rule for Sidecars, which could set either mode or limit the hosts. Said for every workload with a sidecar. Apply the rules of [The role](traffic.md#the-role). |
| Istio | `depends: netatlas's role may not read ServiceEntries` | The role lacks the rule for ServiceEntries. Said under `REGISTRY_ONLY`, where the ServiceEntries decide which hosts a workload may call. Apply the rules of [The role](traffic.md#the-role). |
| Istio | `depends: the ConfigMap istio is missing` | The namespace netatlas takes to be the root namespace (`istio-system` unless the cluster's entry says otherwise) has no ConfigMap `istio`. If istiod runs in another namespace and that is also Istio's root namespace, set `istio.rootNamespace` in the cluster's entry to it. Where istiod's namespace and Istio's root namespace differ, netatlas cannot read the mesh config yet ([What netatlas does not do yet](todo.md)). |
| Istio | `depends: netatlas's role may not read the ConfigMap istio` | The role lacks the rule for that ConfigMap. Apply the rules of [The role](traffic.md#the-role). |
| Istio | `depends: the mesh config is not valid` | The `mesh` key of the ConfigMap is not valid YAML or not a mapping, or its `outboundTrafficPolicy` or its `serviceEntryVisibility` is not one netatlas can read (`serviceEntryVisibility` must be a mapping of settings). |
| Istio | `depends: the cluster serves no networking.istio.io API` | Istio's CustomResourceDefinitions are not installed, so there are no ServiceEntries or Sidecars to read. |
| Istio | `depends: the pod runs Istio revision <revision>, whose mesh config netatlas does not read` | A pod of another revision reads the ConfigMap `istio-<revision>`, which netatlas does not read. |
| Istio | `depends: the mesh config sets outboundTrafficPolicy without a mode` | Istio's source leaves open whether it reads this as `REGISTRY_ONLY` or keeps `ALLOW_ANY`. netatlas has not tested which, so it does not guess. Set a `mode`. |
| Istio | `depends: the mesh config sets the outbound mode <mode>, which netatlas does not know` and `depends: the Sidecar <namespace>/<name> sets the outbound mode <mode>, which netatlas does not know` | A mode netatlas has no rule for. |
| Istio | `depends: istiod also reads the ConfigMap <name>, which netatlas does not read` | A pod labelled `app: istiod` in Istio's root namespace has the environment variable `SHARED_MESH_CONFIG` set to a ConfigMap name, in one of its containers. A pod labelled so in another namespace is not istiod, and netatlas ignores its variable. istiod loads that ConfigMap from the namespace it runs in as a second mesh config, and the ConfigMap `istio` takes precedence; so what `istio` leaves out may be set there. netatlas reads only a literal value of the variable, not one given by `valueFrom`. |
| Istio | `depends: the mesh sets serviceEntryVisibility for sidecars, which netatlas does not evaluate` | The mesh config's `serviceEntryVisibility` sets `applyToSidecars` to anything but `false`, and either a `defaultVisibility` other than `PUBLIC` (an unset or `VISIBILITY_UNSPECIFIED` default counts as `PUBLIC`) or at least one policy. istiod then narrows which ServiceEntries a sidecar sees: `NAMESPACE` keeps an entry to its own namespace, `NONE` hides it, and a policy picks entries by the labels of their namespace. Without `applyToSidecars` only ztunnel and waypoints apply the setting, and netatlas does not say anything about it. Istio reads `yes`, `y` and `on` as true, like `true`, but netatlas's YAML reader keeps them as words, so netatlas treats every value of `applyToSidecars` except `false` and none as set: `depends`, also for `no` and `off`, which Istio reads as false. |
| Istio | `depends: the Sidecar <namespace>/<name> lists egress hosts netatlas does not evaluate (<host>)` | An egress host other than the plain `namespace/host` forms, for example one with `~`. |
| Istio | `depends: the Sidecar <namespace>/<name> limits an egress listener to one port` | An egress listener of the Sidecar names a port. |

## What workloads do call

netatlas reads the host from `destination_service`. It reads `destination_service_name` only to recognise `PassthroughCluster` and `BlackHoleCluster`, and, together with `destination_service`, to tell an unattributed call (both `unknown`) from an unregistered one, because that label means different things in sidecars, ztunnel and waypoints. A call goes to one of these:

- **A ServiceEntry host.** A wildcard entry reports the wildcard text itself, for example `*.example.com`. Istio labels a call to such a host with a workload name of its own making, in the entry's namespace: `<entry name>-<index>` for each inline endpoint, or the entry's own name for the one endpoint of a DNS entry without endpoints. No pod has that name, so netatlas reads a call that names a workload it does not see, and a service that is not a service of this cluster, as a call to that host. A call's host matches an entry's host whatever its letter case, and the row shows the host as the entry writes it. The edge goes to the Internet node, and the caller is listed on the host's row in Outbound. A call that names a workload it does not see and a service of this cluster is a workload `not running now`.
- **A host name seen in plain HTTP to an unregistered host.** The name is the Host header, without its port. A call to a host of a `MESH_INTERNAL` ServiceEntry is listed the same way, as a seen host, because that entry stands for a service inside the mesh and has no row of its own.
- **Unregistered TLS or TCP traffic**, one row for each caller. Istio keeps no host, SNI or IP in any label for it, so netatlas cannot name the destination.
- **Blocked by REGISTRY_ONLY**, for calls Istio sent to `BlackHoleCluster`.
- **Unattributed traffic**, in ambient mode, when every destination label is `unknown`.
- **Through the egress gateway**, for a call to an egress gateway.
- **Another cluster of the mesh** (`<destination_cluster>`), for a caller's report whose `destination_cluster` differs from its `source_cluster` (both known), even when this cluster has a workload of the same namespace and name, and even when the host it was called by is not a service of this cluster. Such a call is part of the caller's edge to the Internet node and is never marked "not running now". The opposite direction is read from the callee's report: a call into this cluster from a caller whose `source_cluster` differs from the `destination_cluster` is drawn from the Internet node to the workload it reached, with the note `the callers are in another cluster of the mesh, so netatlas does not compare the call with this cluster's policies`.

Calls to the cluster's own services, hosts ending in `.svc.<cluster domain>`, are not outbound. The cluster domain is the cluster's `clusterDomain` value, `cluster.local` by default.

## The Internet node's short list

Choose the Internet node on the Policy map and its panel, `Outside the cluster`, shows the short form of Outbound:

- `Most called, last 5 minutes`: the ten destinations with the most calls, each once with the figures of all its callers added, as Outbound reads them. A destination with the same text on several rows, such as `Unregistered TLS or TCP traffic` (a row for each caller), is one entry. The entries are in order of requests plus closed connections per second, highest first, and then of bytes. A destination that only moves bytes is listed too, with its bytes, so a long TCP or TLS connection is not left out. The list says `None.` when nothing was called, and is absent while the cluster has no figures.
- `<n> destinations named by the policies`: the ServiceEntry hosts and the address ranges the policies name.
- `<n> destinations only Kubescape saw`, while there is one, as a link to Outbound ([In Outbound](connections.md#in-outbound)).
- The link `Open Outbound`, which opens the cluster's Outbound page.

The panel starts with the same line about the traffic source as the other pages: that there is none, that it is being read, or that it is unavailable.
