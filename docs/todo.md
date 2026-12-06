# What netatlas does not do yet

netatlas 0.15.0 signs people in with a password or through your identity provider, adds clusters from the page, and renews the token it keeps for each, which lasts at most a day. It reads and shows the network policies of your clusters, Cilium's as well, judges calls through Istio waypoints, edits NetworkPolicies and applies them with its own account or your own token, shows the traffic Istio records and what leaves each cluster, shows what Kubescape found in their workloads, the connections its node agent saw and the alerts it raised, who may do what in each cluster, and creates the NetworkPolicy Kubescape suggests. This page lists what it does not do yet.

## Signing in and adding clusters

- Accounts that netatlas keeps for each person. With the password sign-in everyone signs in with the one username and password of the install, so the log names a session by a short hash and no person; with `login.type: proxy` your identity provider keeps the accounts ([Identity proxy](identity-proxy.md)).
- Writers by group: `login.proxy.writers` takes user names only.
- Setting up an EKS cluster by itself through an IAM role, with no paste ([kitecorp/netatlas#48](https://github.com/kitecorp/netatlas/issues/48)). On EKS you paste a kubeconfig and a token from `aws eks get-token`, or install the chart in access mode there and give the role an access entry ([EKS](eks.md)).
- A kubeconfig that runs a program, on its own. netatlas cannot run a program, so it takes the program's token in the token box ([What to paste](clusters.md#what-to-paste)).
- Installing Kubescape in a cluster added on the page. Install it there with Kubescape's own chart ([Install Kubescape](findings.md#install-kubescape)).
- Removing what netatlas made in the other clusters when you run `helm uninstall`. The install notes and [Remove a cluster](clusters.md#remove-a-cluster) give the commands that remove it.
- A warning for a cluster listed with `login.type: token` whose token has no expiry ([kitecorp/netatlas#80](https://github.com/kitecorp/netatlas/issues/80)). netatlas reads the token you list as it is, so a copy of a token from a Secret of type `kubernetes.io/service-account-token` gets no note ([A cluster read with a token](clusters.md#a-cluster-read-with-a-token)).
- Telling, after Remove, a cluster where the setup made nothing ([kitecorp/netatlas#99](https://github.com/kitecorp/netatlas/issues/99)). The page says `netatlas forgot <cluster>. What it made there stays until someone with admin there runs:` with the commands also for a cluster beside an access release, where the setup made nothing.
- Installing an access release, with no step by hand, in a cluster that a setup from the page set up first ([kitecorp/netatlas#100](https://github.com/kitecorp/netatlas/issues/100)). Every object there is the setup's, and Helm installs over none of them, so the commands of [Remove a cluster](clusters.md#remove-a-cluster) come first.
- Advice that fits a cluster with no access release, after a setup with a token of netatlas's account ([kitecorp/netatlas#101](https://github.com/kitecorp/netatlas/issues/101)). Where an earlier setup from the page made that account, the setup says to upgrade an access release that is not there.

## Connections and suggested policies

- An agent of netatlas's own. Kubescape's node agent records the connections each container makes, and netatlas reads them ([Connections](connections.md)), so netatlas adds no agent.
- What a workload does after Kubescape stops learning it. Kubescape records nothing then, so netatlas cannot show it, and says so.
- NetworkPolicy rules by DNS name. A NetworkPolicy has no DNS peer, so a suggestion's rules name addresses, and netatlas shows the names Kubescape saw beside them.
- A watch on Kubescape's container profiles. A watch of profiles carries emptied bodies, so netatlas lists them every 5 minutes instead. A watch would be the change only if the list's measured cost proved too high.
- Istio's measured lines on the Policy map, and Kubescape's lines on the Traffic map. A third and a fourth line between the same two boxes would make the Policy map unreadable, and the Traffic map exists only where a cluster names a Prometheus, while Kubescape's records exist without Istio. Outbound sets the two side by side for the calls that leave a cluster.
- Overview items for connections, such as a call Kubescape saw that the policies now refuse. What such an item means in a real cluster, a policy changed after Kubescape learned the workload or refused attempts Kubescape recorded too, was not measured.
- Names from Kubescape's `KnownServer` objects. None existed when netatlas was tested, so nothing could be shown or tested.
- Kubescape's records of a workload in Istio's ambient mode. What Kubescape records for such a pod was not measured.
- Signing the chart. It is not signed: the release workflow has no signing step ([Keeping netatlas's tokens safe](clusters.md#keeping-netatlass-tokens-safe)).

## Findings

- Compliance framework scores. Kubescape stores none in the cluster: they appear only in its scanner's log, so netatlas has none to show.
- Starting a scan from netatlas. Starting a scan is a write to Kubescape, and netatlas's account holds no right to write there.

## Alerts

- Acknowledging an alert, and making an exception. Both write to the cluster, and netatlas's account holds no right to write to Kubescape.
- Noticing that the kubelet rotated a log file. Lines it no longer returns are missed without a note ([What netatlas cannot know](alerts.md#what-netatlas-cannot-know)).
- Lines written out of time order into a second netatlas skipped. They are missed without a note.
- Seeing a short step back of a node's clock. One that falls below the second netatlas asks from and is shorter than the wait to the next poll is not seen, and the lines dated between are missed with no note ([What netatlas cannot know](alerts.md#what-netatlas-cannot-know)).
- Noticing a restart that the pod's status shows only two polls late. The end of the old container's log is lost with no note.
- Reading on in an ended container that wrote more than 4 MiB in the 24 hours while another container runs. A first read takes its oldest 4 MiB, and the newest part is not read; for a pod whose container waits, the next polls read the rest.
- Seeing a restart while a pod waits between restarts. A pod seen running whose container ends, and a second container that runs and ends before the next poll, has lost the end of the first one's log, and no note says so until a poll sees a running container again, which a crash loop may never show.
- A pod first seen waiting whose containers netatlas read one after another can show `netatlas reads the log of only the container that ended last` at the poll that sees a running container, though it read each of them, and the counts then read `or more` for 24 hours.
- Dating the notes for a line netatlas could not read and for a skipped second by netatlas's own clock. They take the node's, so on a node whose clock is more than 24 hours behind the note never shows, and on a node whose clock ran far ahead every count reads `or more` for as long as it was ahead.
- Alerts sent by Kubescape's other exporters. netatlas reads the node agent's own log, so an alert that goes only to another exporter is not on the page.
- A deadline for each poll. A request has a time limit and a poll has none, so a cluster whose API server answers slowly holds its own poll, and through the four log requests shared by every cluster it delays the alert reads of the others.
- A lighter poll for a cluster of many nodes. For each node agent a poll asks for at most 4 logs and 1 pod, 4 logs are read at once for every cluster together, and the list of node agents takes up to 50 pages, twice when its place expires ([What a poll costs](alerts.md#what-a-poll-costs)).
- An end to the waiting note while the clock of a node is back and every read of its newest 1,000 lines reaches 4 MiB. Each read is cut before the line netatlas read last, so the note and the `or more` of the counts stay.

## Workloads

- Loaded counts for a container Kubescape started watching after it was already running. With Kubescape's default settings it gives none for such a container, and its partial relevancy setting, which would change that, is not set by Kubescape's chart ([Loaded packages](findings.md#loaded-packages)). Such a workload reads `not known`.
- System calls and Linux capabilities in Behaviour with netatlas's chart. Kubescape records system calls only with its runtime detection or its seccomp profile service on, and capabilities only with its runtime detection on, and netatlas's chart now turns runtime detection on and the seccomp profile service off. What a record then holds has not been checked, so those two lists may still be empty ([What Kubescape records](behaviour.md#what-kubescape-records)).
- A reason for each unsure line of the Ways in tab. A way's notes say why netatlas cannot tell, and the tab repeats them under each line of the way, so they do not say which host and path a reason is about ([A workload's lines](exposure.md#a-workloads-lines)).

## Access

- Who is in a group. The identity provider keeps a group's members, and netatlas does not read it.
- What another authorizer allows or refuses: an admission webhook, or a cloud's own access system. The page reads Roles and bindings only.
- Reading ServiceAccounts, to say whether a pod mounts its account's token.
- Krane's check at the time of reading that is not a rule in its file: bindings with no subject.
- Reach saying which role grants which line in which namespace. Its drawing has no lines between boxes, because that pairing is not computed ([Reach](access.md#reach)).
- Rules about PodSecurityPolicy, and rules written as graph queries. They are listed as not evaluated ([What netatlas cannot know](access.md#what-netatlas-cannot-know)).

## Titles and screen readers

- A page of netatlas's own for an address no route matches. The head of such a 404 page holds two title elements, and the browser shows the first, Next's own, which for an address no route matches is `netatlas`. With scripts off, every 404 page is titled `netatlas`.
- A region and the words drawn on the page can be read twice in a row. Where a filter region says what the table says too, such as `No alert matches these filters.`, or where a new note is drawn, a screen reader in browse mode meets the same words in the region and then in the page.

## Themes

- Following the system's light or dark setting: netatlas opens in Dark until a person chooses White.

## Reading more sources

- Nodes, so that the Exposure page can list the address of each node for a node port, a host port and host networking ([Exposure](exposure.md#what-netatlas-does-not-do)). It says `every node's address` instead.
- ReferenceGrants, which say whether a route may name a Service in another namespace. netatlas follows the Gateway's own status where that settles it, and otherwise says that a ReferenceGrant may be needed.
- DestinationRules, which define the subsets an Istio route names. A route to a subset reads `cannot tell` which of the Service's pods.
- ListenerSets, which add listeners to a Gateway of the Gateway API. A route attached through one reads `cannot tell`.
- What an Ingress controller does with the annotations of an Ingress, such as a rewrite, a redirect or a check on the caller. netatlas reads only the annotations that name or default an Ingress's class.
- Kubescape's service scan results (`servicesscanresults.kubescape.io`). netatlas does not read them, so the Exposure page says nothing from them about a port.
- Resolving the host a Service of type ExternalName names outside the cluster, and following an alias of an alias. The Exposure page follows an alias of a Service of the cluster one step and says `cannot tell` for the rest ([Exposure](exposure.md#through-a-service)).
- Following a request through a second proxy, such as an Istio gateway behind an Ingress or a Gateway API route. The Exposure page says `cannot tell` there ([Exposure](exposure.md#what-reaches-the-gateway-pods-from-outside)).
- Telling whether anything outside the cluster carries the port of a Gateway API listener or of an Ingress to the pods that serve it. Their lines show as a way in, and one can be listed though nothing leads to it ([Exposure](exposure.md#what-netatlas-does-not-do)).
- Reading WorkloadEntry. A WorkloadEntry at the address of an Istio gateway pod makes Istio read the Services that select the entry in place of the pod's own, so a server can be reachable while the Exposure page says `no way in` ([Exposure](exposure.md#what-netatlas-does-not-do)).
- Working out a named target port pod by pod within one group of pods, the pods of a workload that the same Services select. netatlas reads the name from the pods that have it and takes the whole group to listen on that port, so during a rollout that renames a port a reachable pod can read `no way in` ([Exposure](exposure.md#what-netatlas-does-not-do)).
- Reading the mesh config of another Istio revision, or the second ConfigMap that istiod's `SHARED_MESH_CONFIG` names, for the Istio ways in. Where they decide, the Exposure page says `cannot tell`.
- Amazon Managed Prometheus, which signs requests with SigV4.
- Reading Prometheus through the API server's service proxy, which needs no Prometheus credentials.
- Telemetry-added labels that would name unregistered TLS and TCP destinations ([What Istio cannot tell](traffic.md#what-istio-cannot-tell)).

## Reading clusters

- When a `token` cluster's token file goes bad while netatlas is reading the cluster, one cause gives two log lines: the reader's `netatlas: cluster <name>: Kubernetes API stopped: the token file holds a character an Authorization header cannot carry`, then the probe's `netatlas: cluster <name>: the token file holds a character an Authorization header cannot carry`. The probe's line is logged once until a check passes, and no test pins the retries.
- A token file that holds a space or a tab gets the reason `netatlas's token file holds a character an Authorization header cannot carry`, though an Authorization header carries both: Node's `http.validateHeaderValue` and `Headers` accept `Bearer abc def` and the same with a tab, and refuse a line break. netatlas rejects them because its check is stricter than a header's, visible ASCII only (a bearer token holds nothing else), so a file that holds the whole value `Bearer <token>` is told to look for a character the header would carry, when the cause is the space after `Bearer`. The log line and the error have the same words.
- With Pods refused, the Traffic view draws every workload its metrics name as `<namespace> · not running now`, under the line `Cannot read Pods`. The pods were not read, not found missing, so the words are wrong in that state.
- DaemonSets that netatlas may not read get no `Cannot read` line on the Policy map, the Traffic page or the Outbound page, and what they change there was not traced. The Overview shows `cannot read` for the enforcer and the Istio mode without them.
- A faster Exposure read for a very large cluster. netatlas scans every Service and every pod once for each Gateway, and compares a server and a VirtualService that each name very many hosts host by host, so the work grows with the number of Gateways and with the hosts they name.

## The map

- Packing the namespaces of the Traffic map: the Policy map packs the namespaces that no line touches into rows. The Traffic map starts as readable as the Policy map and puts alike workloads in rows ([Rows of alike workloads](traffic.md#rows-of-alike-workloads)), but leaves each namespace where its lines place it.
- A policy's name on each line of the workload panel ([kitecorp/netatlas#109](https://github.com/kitecorp/netatlas/issues/109)). The panel lists who may call a workload and what it may call, but not which policy allows each line.
- A line from the Internet for a way that names no workload. Where netatlas cannot follow a route at all, the map draws no line and the Exposure page lists the way with its note ([The Internet's lines](exposure.md#the-internets-lines)).
- A link from the Internet node's panel to a cluster's Exposure page.
- The journeys' check of the scale of a map at 1440 by 900. The Traffic journey checks that the map fits its box at 60% or more, and Zoom In on both maps then waits for a scale above the one that was read. The read comes once the namespace checks pass, and those pass whether or not the browser has scaled the map, so it can come before the scaling: a read of 1.0 passes the 60% check, and Zoom In then waits for a scale above 1.0. Read from the code, not run.
- What still counts as a restriction for the green box ([Restricted workloads on the map](policy-map.md#restricted-workloads-on-the-map)):
  - Every address written as several blocks, for example two halves, or as an IPv4 range in IPv6 form.
  - A namespace selector that matches every namespace through its expressions.
- A cluster where no enforcer is found still shows green boxes, while its Overview warns that the policies may do nothing.
- In a cluster without Cilium, pods on the node's network are not told apart, and most network plugins do not apply policies to them. Where Cilium enforces, netatlas reads which pods use the node's network ([Pods on the node's network](cilium-network-policies.md#pods-on-the-nodes-network)).
- A link that opens a workload's panel cannot close it with scripts off.
- A workload whose pods differ: netatlas reads each layer across all the workload's pods, so a workload can read as open when one pod is open on the network and another in Istio.
- Istio's tunnel port 15008 in the NetworkPolicy check ([kitecorp/netatlas#79](https://github.com/kitecorp/netatlas/issues/79)). In ambient mode, Istio carries a call to a pod through port 15008, so a NetworkPolicy that restricts the pod's ingress must admit that port for a caller in ambient mode to get in, and so must one on a pod with a sidecar that such a caller calls ([Istio: Ambient and Kubernetes NetworkPolicy](https://istio.io/latest/docs/ambient/usage/networkpolicy/)). netatlas does not check that port, so a policy that admits a call's port and not 15008 reads as letting such a caller in, on the Policy map and on the Traffic page.

## Traffic

- Attributing traffic through waypoints. A call through a waypoint is drawn to the waypoint and not attributed per destination, and is not compared with the policies. Per-destination figures need the waypoint's own metrics, which netatlas does not read. A measured call that names the workload itself went straight to its pods, and netatlas judges it ([Calls through a waypoint](istio-authorization-policies.md#what-netatlas-says-about-calls-through-a-waypoint)).
- Recognising gateways by anything but their labels. The Internet edge and the egress note recognise gateways by label (`istio=ingressgateway`, `istio=egressgateway` and the Gateway API labels). A gateway installed under other labels is drawn as an ordinary meshed workload, because a proxy role of `router` cannot tell an ingress gateway from an egress one.
- A way out to the Internet that a policy allows and no workload used in the last 24 hours is not listed under "Allowed, not used". The Traffic view draws no idle edge to or from the Internet, because the 24-hour history names workloads only.
- A call to a service no workload answered, or from or to a workload not running now, moves the Traffic map's boxes when it comes or goes on a poll. The map is laid out with the calls of the 24-hour query, which groups by the two workloads only: it does not name such a service, and cannot tell a workload not running now from one of another cluster of the mesh.
- A time of your own, from one moment to another, on Traffic and Outbound. The dropdown `Time` offers six fixed times, from the last 5 minutes to the last 7 days ([Choosing the time](traffic.md#choosing-the-time)).
- A gap in Prometheus's history inside a chosen time. netatlas checks only that Prometheus holds Istio's series at the time's start, so a time with a gap shows an average over less time than it names ([A time you choose](traffic.md#a-time-you-choose)).
- A caller that lives for less than two scrapes of Prometheus may have no figure of its own, so a call it made can be missing from the figures. This is older than the choice of time, and it was not tried against a real Prometheus.
- With a workload chosen that sits in a row of alike workloads, its own lines can cross one another in two places when the rows hold five boxes. With rows of four boxes they do not cross.
- A search on the Traffic map. The Policy map has a search box in the header. The Traffic page has none, and the search box of the Outbound page searches its table alone.
- A text form of every edge of the Traffic view. The edges are images with a spoken label that cannot take focus. A box takes focus, and choosing it leaves only its workload's lines ([Choosing a workload](traffic.md#choosing-a-workload)), but those lines still cannot take focus. The Policy map names a text form beside it, the Traffic view has none, and What stands out lists only the edges that need a look.
- What stands out and the Outbound page narrowed to the workload chosen on the Traffic map. A choice draws fewer lines on the map only; both still list every call of the cluster.
- A Map and Grid switch on the Traffic page. The Policy map has one ([Map or Grid](policy-map.md#map-or-grid)); the Traffic page draws the map only.
- The 24-hour pairs carry no cluster label, so a call to or from the workload of the same name in another cluster of the mesh still counts as a recent call of the local pair. The pair then reads `no traffic, 5 min` and is not listed under Allowed, not used. A caller in another cluster is told apart in the 5-minute figures only.
- A workload whose pods differ (an ALLOW policy selects some of them, none selects the others) can read `no ALLOW policy selects <callee>` on its panel, the Policy map and the Traffic view, which is true of some of its pods only.
- A pair whose every connection closed with `CERT_REVOKED` reads `refused by the network` for up to five minutes, with the reason `No call got an answer: the connection failed, or no upstream was healthy.` ztunnel sets that flag when a certificate is revoked while the tunnel is up, and resets the streams in flight, so the connections may have carried data. The mark is kept, because the connections are cut below the application.
- A TCP pair whose callee resets its connections after answering can read `refused by the network`. A pair with no requests gets that mark when every closed connection of the window carries one of the failure flags (`UF`, `CONNECT`, `NETWORK_POLICY`, `TLS_FAILURE`, `H2_HANDSHAKE_FAILURE`, `IDENTITY_ERROR`, `CERT_REVOKED`), and the rule does not look at the response bytes, which the rule for `refused by Istio` on a closed connection does. ztunnel writes `CONNECT` for any error its mapping does not name, so a copy that ends in an error after the callee answered can carry it, and the page then gives the reason `No call got an answer: the connection failed, or no upstream was healthy.` Read from the source, not measured.
- SCTP counts as measured, so a pair the policies allow on SCTP only is listed under Allowed, not used after 24 hours. A search of Istio's iptables code for SCTP finds nothing, so Istio's proxies are not expected to carry it; this was read, not run.
- A call Istio refuses that sends nothing back reads `refused by Istio` also when the call was a one-way connection. The rule, and what was measured for it, are in the comment above it in `src/model/traffic.ts`.
- A TCP call refused between two sidecars that Istio names, as a call to a Service with a TCP port gives, goes over mutual TLS, and a refusal there was not measured. The rule for `refused by Istio` comes from plain TCP to a pod address, where Istio named neither end (the comment in `src/model/traffic.ts` has the numbers).
- A gateway that is called from another cluster of the mesh gets two lines from the Internet node: one for the callers in the other cluster, and one for what the gateway forwarded. netatlas does not merge them.
- The Prometheus of a cluster netatlas does not read: one an earlier release added, one whose token expired while netatlas was stopped, one whose server netatlas refuses to connect to, or a values entry with `login.type: added` not added yet. netatlas does not ask it, but its state stays `connecting`, so the line `Prometheus, <n> of <m>` in the header's list `Data sources` counts it as one that does not answer. The Traffic page shows the cluster's own note in place of its traffic.

## Outbound

- Evaluating Sidecar `~` hosts, a mesh `serviceEntryVisibility` that sets `applyToSidecars` to anything but `false`, and other Istio revisions. Each reads "depends" today ([What "depends" means](outbound.md#what-depends-means)).
- A mesh config that istiod gets through `SHARED_MESH_CONFIG` given by `valueFrom` (a ConfigMap or Secret reference) is not read: only a literal value is. netatlas then reads the mesh config as if no second one existed, and does not say `depends`.
- netatlas reads the ConfigMap `istio` from the root namespace, and istiod reads it from the namespace it runs in. Where the two differ, every workload with a sidecar reads `depends: the ConfigMap istio is missing`, and no setting of netatlas can help.
- On an ambient callee, a CUSTOM AuthorizationPolicy is named as one that may refuse a call, and counts as a policy, though Istio gives ztunnel no CUSTOM policy (`pilot/pkg/serviceregistry/ambient/authorization.go`: "ztunnel does not support the %s action"). On a callee whose only policy is such a CUSTOM policy, a call is marked `allowed` and not `uncovered`.
- Host headers that differ only in letter case still make separate rows of seen hosts. Only the match to a ServiceEntry host ignores case.
- With REGISTRY_ONLY, a destination with no host name, and a host on the TCP port of a visible ServiceEntry that has resolution NONE and no addresses, can read "blocked" though Istio passes them.
- For a ServiceEntry port declared as UDP, the Istio line reads "listed", though Istio's sidecar does not handle UDP at all. Only the NetworkPolicy line decides such a call.

## Other kinds and enforcers

- Creating a policy from scratch, and deleting a policy. netatlas creates only the NetworkPolicy Kubescape suggests. Editing Istio policies.
- The Calico and AdminNetworkPolicy kinds.
- kindnet as an enforcer. The example kind clusters run kindnet (`kindest/kindnetd:v20260820`), which blocks what NetworkPolicies do not admit, but netatlas recognises only Calico, Cilium and the AWS VPC CNI, so its Overview says `none found: policies may not be enforced` for them.
- Services as boxes or lines on the maps. netatlas reads Services only to find which waypoint takes the calls to a workload.
- Telling whether a call through a waypoint gets in where that rests on what netatlas does not read. netatlas judges such a call in Istio's two steps, the waypoint's policies with the caller's identity and then the callee's own with the waypoint's identity, which it takes from the service accounts of the waypoint's pods. A waypoint that runs no pod netatlas sees has an identity netatlas does not know; istiod's `ENABLE_INGRESS_WAYPOINT_ROUTING` decides whether an ingress gateway's calls pass a waypoint; and Istio 1.32's code applies no policy attached to a Service to a call addressed to a pod, which Istio's documentation does not promise, so netatlas judges such a call under both readings, refused where both refuse and allowed where both let in any request. Where the answer rests on one of these, the line says `depends on the request` ([What netatlas does not evaluate yet](istio-authorization-policies.md#what-netatlas-does-not-evaluate-yet)).
- Reading three settings of istiod that change who gets in through a waypoint or which pods a call reaches. Two are off by default: `PILOT_AUTO_ALLOW_WAYPOINT_POLICY`, which gives each workload an ALLOW policy for its waypoint's identity, and `ENABLE_LAYERED_WAYPOINT_AUTHORIZATION_POLICIES`, which applies the selector policies that select a waypoint's pods to the calls that reach it; netatlas judges every call as if both were off. `PILOT_ENABLE_SERVICEENTRY_SELECT_PODS` is on by default, and lets a ServiceEntry's `workloadSelector` select pods; netatlas reads it as on.
- Evaluating an AuthorizationPolicy attached to an ingress Gateway, which is a Gateway that is no waypoint, or to a ServiceEntry. The page lists such a policy as not evaluated, with the reason, and the panel of an ingress gateway names the policies attached to its Gateway. It may restrict who may call the gateway.
- Evaluating an AuthorizationPolicy attached to a GatewayClass other than `istio-waypoint`. Istio's code applies a GatewayClass target only for that class, but its status reports other classes of its controller as bound.
- Telling which waypoint takes the calls to a workload in these cases: a Service that sends a share of its calls to a second waypoint (`istio.io/use-waypoint-canary`), a waypoint with an inbound binding (`ambient.istio.io/waypoint-inbound-binding`), a Service with no cluster IP that uses a waypoint ([kitecorp/netatlas#98](https://github.com/kitecorp/netatlas/issues/98): a call to such a Service is addressed to a pod, and ztunnel's code sends it through the pod's own waypoint, or straight where the pod uses none, which the reason could say), a Service whose own waypoint does not take service traffic, a Gateway of a class Istio's waypoint controller does not run, a ServiceEntry on a waypoint of another namespace where the mesh config's `serviceEntryVisibility` has a policy, and a ServiceEntry with an AuthorizationPolicy attached to it. The panel says `netatlas cannot tell whether a waypoint decides calls to its Service <name>: <reason>.`, or `... to its ServiceEntry <name>: <reason>.`
- Judging a call that reaches a pod through an EndpointSlice endpoint that lists the pod's address without naming it ([kitecorp/netatlas#96](https://github.com/kitecorp/netatlas/issues/96)). The call arrives in plain text with no identity, and a PeerAuthentication, which netatlas does not read, may refuse plain text; netatlas says it cannot tell instead. A caller with a sidecar, or an ingress gateway, may also call a pod in plain text: through such an endpoint where no pod of the EndpointSlice's namespace has that address, through a ServiceEntry with `location: MESH_EXTERNAL` whose addresses and endpoints do not give the pod's address, toward which a sidecar adds no mutual TLS, or where a DestinationRule turns TLS off. netatlas judges those calls by the caller's identity ([kitecorp/netatlas#95](https://github.com/kitecorp/netatlas/issues/95); [What netatlas does not evaluate yet](istio-authorization-policies.md#what-netatlas-does-not-evaluate-yet)).
- Reading the mesh config of an istiod that runs with a revision, for the waypoints ([kitecorp/netatlas#102](https://github.com/kitecorp/netatlas/issues/102)). The waypoint model reads `serviceEntryVisibility` from the ConfigMap `istio`, and such an istiod reads `istio-<revision>`, so a ServiceEntry's waypoint of another namespace may be judged by a setting that istiod does not use.

## Cilium policies

- Evaluating these Cilium rules, each of which reads cannot tell ([What netatlas does not evaluate](cilium-network-policies.md#what-netatlas-does-not-evaluate)):
  - `toFQDNs` for one address, since netatlas resolves no name. The Internet line names the names, and only Outbound's verdict says `depends`.
  - CiliumCIDRGroups (`cidrGroupRef`, `cidrGroupSelector`) and AWS security groups (`fromGroups`, `toGroups`), outside the cluster.
  - The entities `kube-apiserver`, `cluster` and `cluster-mesh` toward an address outside the cluster, since netatlas does not know the API server's addresses, and `host` and `remote-node`, since it does not know the nodes' addresses.
  - A `reserved:` key beside other labels in a selector.
  - Policies with no condition `Valid` that use ICMP rules, rules on requests, DNS names or address ranges, whose checks netatlas does not repeat.
  - `toServices` that names no namespace, where Cilium's sources do not settle which namespace it reads.
  - Mutual authentication (`authentication`), which Cilium 1.21 removes.
  - A label filter of the cluster's own (`labels`, `label-prefix-file`), for a label Cilium may leave out.
  - Selector keys of a source netatlas does not know, such as `container:`, and fields Cilium's rules do not have.
  - `fromRequires` and `toRequires`, which Cilium 1.19 stopped reading.
  - A port name that pods with the same labels give different numbers.
- Host policies, the rules with a `nodeSelector`. They apply to nodes, and netatlas does not evaluate them. Where the host firewall may be on, a pod on its node's network reads cannot tell on both sides.
- Reading CiliumCIDRGroups, CiliumNodeConfigs, audit mode set for one pod, Cilium's `enable-icmp-rules`, peers in other clusters of a Cluster Mesh, and Hubble's records of calls.
- Cilium's agent under another name than the DaemonSet `cilium`. Where the Cilium kinds hold a policy and netatlas finds no agent it knows, every verdict those policies could change reads cannot tell.
- A label filter that leaves out a namespace label: Cilium's default one does so for a key that holds `beta.kubernetes.io`, and netatlas reads every namespace label as kept.
- An API server that runs as an ordinary pod, which netatlas reads as a pod the entity `kube-apiserver` does not name.
- Writing Cilium policies. The editor and Kubescape's suggestions write NetworkPolicies only, also in a cluster where Cilium enforces.
- ClusterNetworkPolicies under Cilium ([kitecorp/netatlas#106](https://github.com/kitecorp/netatlas/issues/106)). Cilium 1.20 enforces Kubernetes ClusterNetworkPolicies above NetworkPolicies when its Helm value `k8sClusterNetworkPolicy.enabled` is on, which it is not by default. netatlas reads no ClusterNetworkPolicy, so in such a cluster it judges a call as if none existed.
- Node addresses. netatlas does not read them, so Outbound judges a node's address as any address outside the cluster: a rule of the entity `world` admits it there, while Cilium sees that address as `remote-node` and does not. An `ipBlock` is judged the same way.
- The version Cilium may still enforce after an edit it refused. netatlas marks as cannot tell only the sides and pods the refused version names.
- Whether a node reaches a pod no rule selects under mode `always`. netatlas follows Cilium's documentation, that a node reaches every pod on it.
- Pods that Cilium does not manage, such as pods that started before Cilium. Nothing polices them, and the API does not say which they are, so netatlas judges them by their policies.
- Cilium's refusals that netatlas does not repeat: rules on requests in a host policy, DNS rules on ingress, ICMP while Cilium's ICMP support is off, a port the rule leaves out where Cilium needs one, rules on requests on port 0, and Cilium's checks of mutual authentication. netatlas learns of them only from the condition `Valid` that Cilium's operator writes.
- Calls with no port toward or from an address outside the cluster. The workload panel's group `Allowed with no port` lists the calls between workloads, and those a rule that names no peer allows, only.
- Settings written in other spellings than Cilium's chart writes, such as `True` or `1`, read as settings netatlas cannot read, since how Cilium reads them was not checked in its source.
- With the settings unread, Cilium's checks run with Cilium's defaults, so a policy that names nodes reads refused even where the cluster allows nodes to be named.
- While netatlas may not read EndpointSlices, a `toServices` rule that names a Service with a selector reads cannot tell, though the Service alone would decide it.
- A ConfigMap `cilium-config` kept in another namespace than the agent's, and two DaemonSets named `cilium` in two namespaces, each read as settings netatlas cannot read.

## The test setup

- The EKS smoke run outside CI.
- The Overview's cluster table changes its line breaks when a cluster's age passes 10 s. It happens with the long text `none found: policies may not be enforced` at widths near 1440. On such a cluster the age passes 10 s in each 15 s check, so the table changes its line breaks every cycle. It is older than 0.2.0 and cosmetic; a fix needs a look in a browser.
- The kind battery's example shop has NetworkPolicies that keep Prometheus from scraping the cart, frontend and api sidecars, so their own figures are missing there.
- The kind battery waits on a 5-minute rate window, so a local rerun right after a restart can pass on old samples. CI starts fresh clusters.

## Egress the mesh needs

- A workload that reaches istiod only through an `ipBlock` rule on TCP 15012 gets the istiod line, because netatlas does not count an address rule as reaching istiod. Whether a rule admits a pod's address depends on the enforcer, and this was not checked against an enforcer's source.

## The release

- A failed run of the `github-release` job, or of the `artifacthub-metadata` job that pushes the Artifact Hub metadata, is repeated with Re-run failed jobs: a full re-run stops at the check that the version is not published yet.
- When the version of Kubescape's chart moves, run the measurement workflow by hand on that branch (`gh workflow run kubescape-secrets.yml --ref <branch>`) and commit the `measured.json` it uploads as `e2e/kubescape-secrets/measured.json`, or the chart test fails ([Kubescape and Secrets](kubescape.md#kubescape-and-secrets)). The workflow does not start by itself on Dependabot's branches.
- On Dependabot's pull request that moves oauth2-proxy's image in `values.yaml`, copy the new tag and digest into the oauth2-proxy entry of `Chart.yaml`'s `artifacthub.io/images`, which the chart test holds to the render.
- Retake the screenshots with `npm run screenshots` when a page they show changes. The same command draws `docs/screenshots/how-it-works.svg` again from its source.
