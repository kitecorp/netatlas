# What netatlas does not do yet

netatlas 0.5.0 has a sign-in page and adds clusters from the page. It shows the network policies of your clusters, edits NetworkPolicies and applies them with its own account or your own token, shows the traffic Istio records and what leaves each cluster, shows what Kubescape found in their workloads and the connections its node agent saw, and creates the NetworkPolicy Kubescape suggests. This page lists what it does not do yet.

## Signing in and adding clusters

- Accounts for each person, and a log that names a person. Everyone signs in with the one username and password of the install, so the log names a session by a short hash and no person.
- Signing in through an identity proxy in front of netatlas. The chart answers to a proxy's host name when you put it in `allowedHosts`, and a proxy in a pod of its own also needs the chart's NetworkPolicy off, or one of yours that admits it ([Who can reach netatlas](install.md#who-can-reach-netatlas)), but netatlas reads no identity from the proxy, so the one username and password stays the way in.
- Setting up an EKS cluster by itself through an IAM role, with no paste ([kitecorp/netatlas#48](https://github.com/kitecorp/netatlas/issues/48)). On EKS you paste a kubeconfig and a token from `aws eks get-token`, or install the chart in access mode there and give the role an access entry ([EKS](eks.md)).
- A kubeconfig that runs a program, on its own. netatlas cannot run a program, so it takes the program's token in the token box ([What to paste](clusters.md#what-to-paste)).
- Installing Kubescape in a cluster added on the page. Install it there with Kubescape's own chart ([Install Kubescape](findings.md#install-kubescape)).
- Removing what netatlas made in the other clusters when you run `helm uninstall`. The install notes and [Remove a cluster](clusters.md#remove-a-cluster) give the commands that remove it.

## Connections and suggested policies

- An agent of netatlas's own. Kubescape's node agent records the connections each container makes, and netatlas reads them ([Connections](connections.md)), so netatlas adds no agent.
- What a workload does after Kubescape stops learning it. Kubescape records nothing then, so netatlas cannot show it, and says so.
- NetworkPolicy rules by DNS name. A NetworkPolicy has no DNS peer, so a suggestion's rules name addresses, and netatlas shows the names Kubescape saw beside them.
- A watch on Kubescape's container profiles. A watch of profiles carries emptied bodies, so netatlas lists them every 5 minutes instead. A watch would be the change only if the list's measured cost proved too high.
- Istio's measured lines on the Policy map, and Kubescape's lines on the Traffic map. A third and a fourth line between the same two boxes would make the Policy map unreadable, and the Traffic map exists only where a cluster names a Prometheus, while Kubescape's records exist without Istio. Outbound sets the two side by side for the calls that leave a cluster.
- Overview items for connections, such as a call Kubescape saw that the policies now refuse. What such an item means in a real cluster, a policy changed after Kubescape learned the workload or refused attempts Kubescape recorded too, was not measured.
- Names from Kubescape's `KnownServer` objects. None existed when netatlas was tested, so nothing could be shown or tested.
- Kubescape's records of a workload in Istio's ambient mode. What Kubescape records for such a pod was not measured.
- Signing the chart. It is not signed: the release workflow has no signing step ([Keeping the reader token safe](clusters.md#keeping-the-reader-token-safe)).

## Findings

- Compliance framework scores. Kubescape stores none in the cluster: they appear only in its scanner's log, so netatlas has none to show.
- Relevancy: which vulnerabilities are in code a container loaded. Kubescape produces it with its node agent, and what it changes in the counts netatlas shows was not checked.
- Runtime alerts. Kubescape's runtime detection is off by default, and it stores no alert in the cluster.
- Starting a scan from netatlas. Starting a scan is a write to Kubescape, and netatlas's account holds no right to write there.

## Reading more sources

- Amazon Managed Prometheus, which signs requests with SigV4.
- Reading Prometheus through the API server's service proxy, which needs no Prometheus credentials.
- Telemetry-added labels that would name unregistered TLS and TCP destinations ([What Istio cannot tell](traffic.md#what-istio-cannot-tell)).

## Reading clusters

- When a `token` cluster's token file goes bad while netatlas is reading the cluster, one cause gives two log lines: the reader's `netatlas: cluster <name>: Kubernetes API stopped: the token file holds a character an Authorization header cannot carry`, then the probe's `netatlas: cluster <name>: the token file holds a character an Authorization header cannot carry`. The probe's line is logged once until a check passes, and no test pins the retries.
- A token file that holds a space or a tab gets the reason `netatlas's token file holds a character an Authorization header cannot carry`, though an Authorization header carries both: Node's `http.validateHeaderValue` and `Headers` accept `Bearer abc def` and the same with a tab, and refuse a line break. netatlas rejects them because its check is stricter than a header's, visible ASCII only (a bearer token holds nothing else), so a file that holds the whole value `Bearer <token>` is told to look for a character the header would carry, when the cause is the space after `Bearer`. The log line and the error have the same words.
- With Pods refused, the Traffic view draws every workload its metrics name as `<namespace> · not running now`, under the line `Cannot read Pods`. The pods were not read, not found missing, so the words are wrong in that state.
- DaemonSets that netatlas may not read get no `Cannot read` line on the Policy map or the Traffic page, Outbound included, and what they change there was not traced. The Overview shows `cannot read` for the enforcer and the Istio mode without them.

## The map

- Moving the map with the keyboard. Zoom In, Zoom Out and Fit View are buttons, and moving is by drag only. After a zoom, a keyboard user cannot reach the part of the map that is out of view, though every workload link on the Policy map still works and opens its panel.
- The maps on a phone. The map is fitted to a box about 325 px wide, an up or down drag scrolls the page, so a zoomed map moves up and down only by a drag that starts sideways, and the Outbound table is at least 1100 px wide inside its scroll box. At 375 px the journeys check that the page does not scroll sideways and that the map is scaled down to fit its box; the rest was read from the code, not seen on a phone.
- The journeys' check of the scale of a map at 1440 by 900. The Traffic journey checks that the map fits its box at 60% or more, and Zoom In on both maps then waits for a scale above the one that was read. The read comes once the namespace checks pass, and those pass whether or not the browser has scaled the map, so it can come before the scaling: a read of 1.0 passes the 60% check, and Zoom In then waits for a scale above 1.0. The 375 px checks read no scale: they need every namespace box inside the map box, which holds only once the map is scaled down. Read from the code, not run.
- A workload whose pods differ: netatlas reads each layer across all the workload's pods, so a workload can read as open when one pod is open on the network and another in Istio.

## Traffic

- Attributing traffic through waypoints. A call through a waypoint is drawn to the waypoint and not attributed per destination.
- Recognising gateways by anything but their labels. The Internet edge and the egress note recognise gateways by label (`istio=ingressgateway`, `istio=egressgateway` and the Gateway API labels). A gateway installed under other labels is drawn as an ordinary meshed workload, because a proxy role of `router` cannot tell an ingress gateway from an egress one.
- A way out to the Internet that a policy allows and no workload used in the last 24 hours is not listed under "Allowed, not used". The Traffic view draws no idle edge to or from the Internet, because the 24-hour history names workloads only.
- A call to a service no workload answered, or from or to a workload not running now, moves the Traffic map's boxes when it comes or goes on a poll. The map is laid out with the calls of the 24-hour query, which groups by the two workloads only: it does not name such a service, and cannot tell a workload not running now from one of another cluster of the mesh.
- A search on the Traffic map. The Policy map has a search box in the header, and the Traffic page has one only at the top of Outbound, which searches Outbound's table alone.
- A text form of every edge of the Traffic view. The edges are images with a spoken label that cannot take focus, and on the Traffic view the boxes hold no link, so inside the map only the three buttons take focus. The Policy map names a text form beside it, the Traffic view has none, and What stands out lists only the edges that need a look.
- The 24-hour pairs carry no cluster label, so a call to or from the workload of the same name in another cluster of the mesh still counts as a recent call of the local pair. The pair then reads `no traffic, 5 min` and is not listed under Allowed, not used. A caller in another cluster is told apart in the 5-minute figures only.
- A workload whose pods differ (an ALLOW policy selects some of them, none selects the others) can read `no ALLOW policy selects <callee>` on its panel, the Policy map and the Traffic view, which is true of some of its pods only.
- A pair whose every connection closed with `CERT_REVOKED` reads `refused by the network` for up to five minutes, with the reason `No call got an answer: the connection failed, or no upstream was healthy.` ztunnel sets that flag when a certificate is revoked while the tunnel is up, and resets the streams in flight, so the connections may have carried data. The mark is kept, because the connections are cut below the application.
- A TCP pair whose callee resets its connections after answering can read `refused by the network`. A pair with no requests gets that mark when every closed connection of the window carries one of the failure flags (`UF`, `CONNECT`, `NETWORK_POLICY`, `TLS_FAILURE`, `H2_HANDSHAKE_FAILURE`, `IDENTITY_ERROR`, `CERT_REVOKED`), and the rule does not look at the response bytes, which the rule for `refused by Istio` on a closed connection does. ztunnel writes `CONNECT` for any error its mapping does not name, so a copy that ends in an error after the callee answered can carry it, and the page then gives the reason `No call got an answer: the connection failed, or no upstream was healthy.` Read from the source, not measured.
- SCTP counts as measured, so a pair the policies allow on SCTP only is listed under Allowed, not used after 24 hours. A search of Istio's iptables code for SCTP finds nothing, so Istio's proxies are not expected to carry it; this was read, not run.
- A call Istio refuses that sends nothing back reads `refused by Istio` also when the call was a one-way connection. The rule, and what was measured for it, are in the comment above it in `src/model/traffic.ts`.
- A TCP call refused between two sidecars that Istio names, as a call to a Service with a TCP port gives, goes over mutual TLS, and a refusal there was not measured. The rule for `refused by Istio` comes from plain TCP to a pod address, where Istio named neither end (the comment in `src/model/traffic.ts` has the numbers).
- A gateway that is called from another cluster of the mesh gets two lines from the Internet node: one for the callers in the other cluster, and one for what the gateway forwarded. netatlas does not merge them.

## Outbound

- Evaluating Sidecar `~` hosts, a mesh `serviceEntryVisibility` that sets `applyToSidecars` to anything but `false`, and other Istio revisions. Each reads "depends" today ([What "depends" means](outbound.md#what-depends-means)).
- A mesh config that istiod gets through `SHARED_MESH_CONFIG` given by `valueFrom` (a ConfigMap or Secret reference) is not read: only a literal value is. netatlas then reads the mesh config as if no second one existed, and does not say `depends`.
- netatlas reads the ConfigMap `istio` from the root namespace, and istiod reads it from the namespace it runs in. Where the two differ, every workload with a sidecar reads `depends: the ConfigMap istio is missing`, and no setting of netatlas can help.
- Any pod labelled `app: istiod`, in any namespace, can turn every sidecar's Istio line to "depends", and its `SHARED_MESH_CONFIG` text is shown in that line. The verdict only moves to "depends", never to a false "allowed".
- On an ambient callee, a CUSTOM AuthorizationPolicy is named as one that may refuse a call, and counts as a policy, though Istio gives ztunnel no CUSTOM policy (`pilot/pkg/serviceregistry/ambient/authorization.go`: "ztunnel does not support the %s action"). On a callee whose only policy is such a CUSTOM policy, a call is marked `allowed` and not `uncovered`.
- Host headers that differ only in letter case still make separate rows of seen hosts. Only the match to a ServiceEntry host ignores case.
- With REGISTRY_ONLY, a destination with no host name, and a host on the TCP port of a visible ServiceEntry that has resolution NONE and no addresses, can read "blocked" though Istio passes them.
- For a ServiceEntry port declared as UDP, the Istio line reads "listed", though Istio's sidecar does not handle UDP at all. Only the NetworkPolicy line decides such a call.

## Other kinds and enforcers

- Creating a policy from scratch, and deleting a policy. netatlas creates only the NetworkPolicy Kubescape suggests. Editing Istio policies.
- The Calico, Cilium and AdminNetworkPolicy kinds.
- kindnet as an enforcer. The example kind clusters run kindnet (`kindest/kindnetd:v20260820`), which blocks what NetworkPolicies do not admit, but netatlas recognises only Calico, Cilium and the AWS VPC CNI, so its Overview says `none found: policies may not be enforced` for them.
- Services.
- Evaluating an AuthorizationPolicy attached by `targetRef` or `targetRefs`. netatlas evaluates the policies that select pods by label; one attached by `targetRef` or `targetRefs`, to a waypoint or a Gateway, is listed, not evaluated, because that needs the reader role to read Gateways and Services. It is named on the panels of its namespace's workloads, and on every panel when it is in the mesh's root namespace and names a GatewayClass. Until then a workload such a policy restricts can read as open, and a workload that uses a waypoint of another namespace (`istio.io/use-waypoint-namespace`) is not told about that waypoint's policies.

## The test setup

- The EKS smoke run outside CI.
- The Overview's cluster table changes its line breaks when a cluster's age passes 10 s. It happens with the long text `none found: policies may not be enforced` at widths near 1440. On such a cluster the age passes 10 s in each 15 s check, so the table changes its line breaks every cycle. It is older than 0.2.0 and cosmetic; a fix needs a look in a browser.
- The kind battery's example shop has NetworkPolicies that keep Prometheus from scraping the cart, frontend and api sidecars, so their own figures are missing there.
- The kind battery waits on a 5-minute rate window, so a local rerun right after a restart can pass on old samples. CI starts fresh clusters.

## Egress the mesh needs

- A workload that reaches istiod only through an `ipBlock` rule on TCP 15012 gets the istiod line, because netatlas does not count an address rule as reaching istiod. Whether a rule admits a pod's address depends on the enforcer, and this was not checked against an enforcer's source.

## The release

- A failed run of the `github-release` job, or of the `artifacthub-metadata` job that pushes the Artifact Hub metadata, is repeated with Re-run failed jobs: a full re-run stops at the check that the version is not published yet.
