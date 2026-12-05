# Connections: the calls Kubescape saw

netatlas shows the calls Kubescape's node agent recorded for each workload while it learned each container, beside what the NetworkPolicies, Cilium's policies and Istio policies allow now. It compares the calls port by port with the NetworkPolicies, and with Cilium's policies in a cluster that runs Cilium, not with Istio's rules: a call that an Istio rule narrows by port, method, path or host shows as `not evaluated`, unless a policy refuses it. You see them as a kind of line of their own on the [Policy map](policy-map.md), `Kubescape saw` in its `Lines` dropdown, in a section of the workload panel, and in a column of the Outbound page ([In Outbound](#in-outbound)). They need Kubescape's node agent in the cluster: [Kubescape](kubescape.md) says how to turn it on with netatlas's chart and what the node agent needs from each node.

## The line on the Policy map

In the `Lines` dropdown above the map, the checkbox `Kubescape saw` draws the calls Kubescape saw ([What the map shows](policy-map.md#what-the-map-shows)). It is off by default, so the map opens with the policies' lines and the lines of `Ways in`, and none of the calls Kubescape saw. Your choice is kept in the URL as the other kinds are: with every kind of policy shown, ticking it adds `observed` to `show`, for example `show=networkpolicy,istio,observed,ways-in`, or `show=networkpolicy,cilium,istio,observed,ways-in` in a cluster that serves Cilium's kinds, and a link keeps it. The Traffic map draws no line Kubescape saw.

Each call is one dotted line with an arrow from the caller to the callee, one per caller, callee, protocol and port, whichever end's record holds the call. A line is drawn only between boxes the map shows: a namespace you hide hides its lines, a workload's replicas calling each other draw no line, and the record of a workload that runs no pod draws none. A call to an address outside the cluster goes to the Internet node, which the map then draws: one line per caller and port, for every address that caller called on that port.

### What its label says

The label gives the ports, for example `TCP 8080`. Two more words can follow:

- `now refused`, for a call the policies now refuse: `TCP 8078, now refused`.
- `one of N`, when Kubescape wrote the other end by its pods' labels and several running workloads have those labels. netatlas draws a line to or from each of them and labels each one, for example `TCP 8080, one of 2`.

The spoken label, which a screen reader reads, names both ends as `<namespace> / <name>`, then says `Kubescape saw it` and the ports. For any mark but allowed it adds the mark's words, `covered by no policy`, `now refused` or `not evaluated`, and for a line labelled `one of N` it adds `one of N workloads with these labels`. For example: `From traffic / client to shop / recommender, Kubescape saw it, TCP 8080, covered by no policy`. A line to the Internet names the addresses it stands for, as the panel does: `From traffic / client to outside-http.example (172.18.0.3), Kubescape saw it, TCP 8080, covered by no policy`.

### Its four looks

The colour of a line gives its mark. While `Kubescape saw` is ticked, the legend under the map says what each look means, in these words:

| Look | Legend line |
|---|---|
| Dotted green | `Kubescape saw it, and a policy allows it` |
| Dotted, in the pink of an open workload's box | `Kubescape saw it, no policy covers it` |
| Dotted red, labelled `now refused` | `Kubescape saw it, though the policies now refuse it` |
| Dotted grey | `Kubescape saw it, and netatlas cannot evaluate a policy that may decide it` |

A call gets the first mark that holds: refused, when the NetworkPolicies, Cilium's policies or Istio's policies refuse it; then not evaluated, when a policy netatlas cannot evaluate may decide it; then allowed, when a policy covers it; otherwise no policy covers it. netatlas compares the calls port by port with the NetworkPolicies, and with Cilium's policies in a cluster that runs Cilium, and with no other kind. A call whose port no rule lets through for certain, and a Cilium rule netatlas does not evaluate may let through, is not evaluated, and so is a call into a restricted pod from a workload on its node's network, which Cilium lets through only on the callee's node ([What netatlas does not evaluate](cilium-network-policies.md#what-netatlas-does-not-evaluate)). It does not compare the ports, methods, paths or hosts an Istio rule names, so a call that such a rule narrows is not evaluated. Neither is a call on a protocol other than TCP, UDP or SCTP, which a NetworkPolicy cannot name, or a call into a workload that a waypoint takes calls for when the call's ways in give different answers, through the waypoint and straight to the pods: Kubescape does not say which address the call used. Where they give the same answer, netatlas marks the call by it ([Istio AuthorizationPolicies](istio-authorization-policies.md#what-netatlas-says-about-calls-through-a-waypoint)). netatlas counts a kind of policy it may not read as one it cannot evaluate: while it may not read NetworkPolicies, or either Cilium kind in a cluster that serves them, the network judges no call, so a call is not evaluated unless Istio's policies refuse it. Istio does not enforce an AuthorizationPolicy in dry-run mode (`istio.io/dry-run: "true"`), so netatlas does not count it for any of these marks ([Istio AuthorizationPolicies](istio-authorization-policies.md)). A line to the Internet stands for several addresses, so it takes the first of these marks that any of them has: refused, not evaluated, covered by no policy, allowed.

## Why a call may be missing

The legend's last line, `Kubescape records calls only while it learns each container`, links to this page. Kubescape records a call when its connection opens, and only while it learns the container. So a call made after Kubescape stopped learning is not on the map or in the panel, and neither is a call over a connection that opened before Kubescape started watching and stayed open. A call made less often than once in the learning period can be missing too. A missing line never proves that a workload makes no such call.

With netatlas's chart the learning period is 24 hours (`kubescape-operator.nodeAgent.config.maxLearningPeriod: 24h`), and a pod's label `kubescape.io/max-sniffing-time` can set another. The panel's last line gives the period of the workload's record:

`Kubescape records a call when a connection opens, and only while it learns a container: <period> from the container's start. A call missing here may still happen: made less often, made after that, or over a connection that was already open when Kubescape started watching.`

## When the map can draw nothing

While `Kubescape saw` is ticked and there is nothing to draw, the legend says why in place of its four lines:

| When | The legend says |
|---|---|
| Kubescape is not installed in the cluster | `Kubescape is not installed in this cluster`, with the link `How to install Kubescape for netatlas` to [Kubescape](kubescape.md) |
| netatlas has not read the connections yet | `netatlas has not read the connections Kubescape saw yet.` |
| netatlas's role may not read them | `netatlas may not read the connections Kubescape saw here.` |
| Kubescape does not serve them | `This Kubescape does not serve the connections it saw. netatlas <version> was tested with Kubescape's chart <chart version>.` |
| Kubescape is not answering, and netatlas holds no earlier records | `Kubescape is not answering.` |
| The node agent does not run | `Kubescape's node agent does not run in this cluster, so nothing records connections.`, with the link `Why the node agent may not run` to [What the node agent needs from each node](kubescape.md#what-the-node-agent-needs-from-each-node) |
| Nothing is recorded yet | `Kubescape has recorded no connection yet. It starts a container's record a few minutes after it sees the container, and records the containers that were running when it started too.` |
| Nothing is recorded, and the node agent runs on some nodes only | `Kubescape's node agent runs on <ready> of <desired> nodes: containers on the others are not recorded.`, then the two sentences of the row above, with the link `Why the node agent may not run` |
| Nothing is recorded, and netatlas's role may not read DaemonSets | `Kubescape has recorded no connection in this cluster. netatlas cannot tell whether Kubescape's node agent runs: its role may not read DaemonSets.` |

When there are records to draw, the legend can add a line above its four:

- `Kubescape's node agent does not run in this cluster now: these records are from when it ran.`
- `Kubescape's node agent runs on <ready> of <desired> nodes: containers on the others are not recorded.`
- `netatlas cannot tell whether Kubescape's node agent runs: its role may not read DaemonSets.`
- While Kubescape is not answering, the lines are from netatlas's last read, and the legend says `Kubescape is not answering; connections read at <time>.`, with the time in your own time zone.

## The panel's section Kubescape saw

Choose a workload and its panel has a section `Kubescape saw`, its last group, whatever the dropdown says. The section starts open while the map draws the lines Kubescape saw, and folded while it does not; once you fold or open it, the browser remembers your choice. In a cluster with no Kubescape, the section says `Kubescape is not installed in this cluster`, with the link `How to install Kubescape for netatlas`. Each sentence of the table above takes the section's place in the same way. When the sentence is about what netatlas's role may not read, the section also gives the commands that grant the access again for the cluster's login, as [Grant the access again](findings.md#grant-the-access-again) says. When there are records, the section starts with the lines the legend adds above its four, if any. What each container did while Kubescape recorded it, its programs, files, system calls and Linux capabilities, is on the Behaviour tab of the workload's page ([Behaviour](behaviour.md)).

### The state of the record

Then comes the state of the workload's record, with any time in your own time zone:

- `Still learning until about <time>: the calls below are what Kubescape saw so far.`
- `Kubescape started watching after these containers were already running: a connection opened before then and kept open is not here.`
- `Kubescape watched these containers from their start for <period>.`
- `Kubescape has no record of this workload. It records a container a few minutes after it sees it start, and skips the workloads it is told to ignore.`
- For a container Kubescape did not record, one sentence per container in place of the state: `Kubescape has no record of <container>.`, or `Kubescape did not record <container>: <status>.` with Kubescape's status of the record, for example `failed`, or `netatlas cannot read Kubescape's record of <container>: <reason>.`

An init container with no record adds `Kubescape has no record of the init container <name>: it finished before Kubescape started watching, or ran too briefly.` The record then counts as started late at best: Kubescape records the containers running when its node agent starts, so an init container that finished before then never gets a record.

### Called it and It called

`Called it` lists the workloads Kubescape saw call this one, then the addresses outside the cluster that called it. `It called` lists the workloads of its own namespace it called, then those of other namespaces, then the addresses outside the cluster, by address, and Kubernetes DNS last. A list with nothing in it says `None seen while Kubescape learned.`

Each line names the peer, then gives its notes in parentheses and the ports. A workload is named `<namespace> / <name>`. An address outside the cluster is named by the first name Kubescape recorded for it, with the address in parentheses, or by the address alone. A name is shown without the final dot Kubescape records at the end of a full DNS name, here and wherever netatlas shows it. The notes are the mark's words for any mark but allowed, `one of N workloads with these labels`, `hidden on the map` for a peer in a namespace the map hides, and, for an address with no name on its own port, `Kubescape saw the name <name> for this address on <protocol> <port>`. For example, `It called` of the workload `traffic / client` in the example cluster atlas-b:

| Peer and notes | Ports |
|---|---|
| `traffic / server` | `TCP 8080` |
| `shop / recommender (covered by no policy)` | `TCP 8080` |
| `172.18.0.3 (covered by no policy; Kubescape saw the name outside-http.example for this address on TCP 8080)` | `TCP 8078` |
| `outside-http.example (172.18.0.3) (covered by no policy)` | `TCP 8080` |
| `Kubernetes DNS (covered by no policy; hidden on the map)` | `UDP 53` |

Where Kubescape wrote a peer by its pods' labels and several running workloads have them, or none does, a line under the lists says so: `<N> running workloads have these labels, <names>`, or `pods labelled <labels> in <namespace>: no running workload has these labels`.

For a workload Kubescape watched from the start, `Allowed by a policy, not seen while Kubescape learned` lists the calls its own policies allow that its record does not hold: the callers its ingress policies or ALLOW AuthorizationPolicies let in, and the workloads its egress policies let it reach. Such a call may still be made ([Why a call may be missing](#why-a-call-may-be-missing)). For any other workload the section says `netatlas lists the allowed calls Kubescape did not see only for a workload it watched from the start.`

### Istio's sidecar

In a mesh, Istio's sidecar `istio-proxy` makes the workload's calls out, so the workloads and addresses its record holds are listed under `It called`. The rest of Istio's traffic is listed apart, under `Istio's containers`: the sidecar's calls in, its calls to the workload's own pods, to istiod for its configuration on TCP 15012 and to loopback addresses, and what `istio-init` and `istio-validation` recorded. Each of Istio's containers there shows the state of its record: `complete`, `started late`, `still learning`, `not recorded`, `cannot read`, or Kubescape's own status.

In a mesh Kubescape records a call out of the cluster by its address, without its name, and it may miss a call on a connection the sidecar kept open from before the node agent started.

When the workload's pods run the sidecar and Kubescape has no record of it, the section says `Kubescape has no record of the sidecar istio-proxy. In a mesh the sidecar makes the workload's calls, so calls may be missing here.` The record then counts as started late at best, and `Istio's containers` lists `istio-proxy` as `not recorded`.

### Records of an earlier version

Only the records of the versions of the workload that run now count: during a rollout both versions run and both count. A record of an earlier version lists no call, and the section says how many it left out, for example `1 record from an earlier version of this workload is left out.`

### The suggested NetworkPolicy

For a record that ended, from the start or late, or that is still learning, the section has the link `Suggested NetworkPolicy`, the NetworkPolicy Kubescape suggests for the workload, with its state: `ready to review` once the record ended, or `after Kubescape stops learning, about <time>` while it still learns. On an open workload whose suggestion is ready to review, the top of the panel also says `Kubescape suggests a policy: review it`, under why the workload is open, as a link to the same suggestion.

The section ends with the learning period, in the line quoted in [Why a call may be missing](#why-a-call-may-be-missing).

## In Outbound

The [Outbound](outbound.md) page has a column `Kubescape saw` after Do call. Each line in it names a workload Kubescape saw call the destination, with the ports it called it on, and `still learning` beside a workload Kubescape is still learning. The column sets what Kubescape saw beside what the policies allow (May call) and what Istio measured (Do call).

A destination Kubescape saw joins the row of a host the table already has, a ServiceEntry host or a host seen in calls, when one of the names Kubescape recorded for it is that host. The addresses Kubescape saw there, and its other names, are listed under the host. For example, in atlas-b the row `outside-http.example` lists `172.18.0.3` under it, and its Kubescape saw cell reads `traffic / client` with `TCP 8080`.

Every other destination Kubescape saw is a row of its own, after the address ranges and before `Any other address or domain`:

- It is named by the first name Kubescape recorded for it, with its other names and its address under it, or by its address alone. Under an address with no name of its own on that port, a note gives the name Kubescape saw for it on another port, for example `Kubescape saw the name outside-http.example for this address on TCP 8080`.
- Ports are the ports it was called on.
- May call starts with the workloads Kubescape saw call it, judged as the map judges a line to an address: by the egress rules for that address and port, and by the caller's Istio layer, which knows no host there.
- Do call says why Istio counted none of these calls: `Istio has no record of calls to this address. Istio names no destination for TCP or TLS to a host it does not know (the Unregistered rows may be these calls), and measures neither DNS over UDP nor callers outside the mesh.`

Above the table, Outbound says what the column rests on, in the words of [When the map can draw nothing](#when-the-map-can-draw-nothing): in place of the records, for example `Kubescape is not installed in this cluster`, with the commands that grant the access again where netatlas's role may not read them; with records, the line about the node agent the legend adds, and, while Kubescape is not answering, `Kubescape is not answering; connections read at <time>.`

Outbound's search also keeps a row when what you type is part of a name or an address Kubescape saw there, or of a workload under Kubescape saw. A name typed as Kubescape records it, with its final dot, keeps the row too, for example `outside-http.example.` pasted from a record. The name Kubescape saw for an address on another port belongs to that port's row, so a search for it does not keep the address's own row.

On the Policy map, the Internet node's panel counts the rows only Kubescape saw, for example `2 destinations only Kubescape saw`, as a link to Outbound.
