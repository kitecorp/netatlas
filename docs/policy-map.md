# Policy map: which workload may call which

The Policy map is a viewer for your NetworkPolicies and Istio AuthorizationPolicies: it shows them as a picture, not as YAML. It draws one cluster's workloads in boxes by namespace, with a line from a caller to each workload that a NetworkPolicy or an [Istio AuthorizationPolicy](istio-authorization-policies.md) lets it call. You see which pods may talk to which, and which workloads nothing protects, the [open workloads](open-workloads.md). It reads policies, not traffic: [Traffic](traffic.md) draws the same workloads with the calls Istio measured.

![The Policy map of atlas-b: its workloads in namespace boxes, the Internet as one node, and a line for each call a NetworkPolicy or an Istio AuthorizationPolicy allows, with the open workloads marked and the one with high vulnerabilities marked open and vulnerable](screenshots/map.png)

## What the map shows

Choose Policy map in the views column, under Network, and choose a cluster in the dropdown under the name netatlas. With All clusters chosen, the page says `Choose a cluster to see its map.` The map has:

- A box for each namespace, and in it a box for each workload. Under a workload's name the box says how many pods it has and how many policies select it, for example `2 pods · 1 policy`, or `2 pods · no policy`, or `2 pods · cannot read its policies` when netatlas may not read a kind of policy that could select it.
- A line from a caller to each workload it may call, drawn from the caller's box down to the callee's. A NetworkPolicy line is labelled with the ports it allows, for example `TCP 8080`. An Istio line is labelled with the requests the AuthorizationPolicy allows, for example `GET /cart`, or `any request`.
- The Internet as one node, when a line reaches it or the cluster has a traffic source. Choose it to see a short list of what leaves the cluster, with `<n> destinations only Kubescape saw` when Kubescape saw calls to a destination no other row names ([The Internet node's short list](outbound.md#the-internet-nodes-short-list)).

Above the map are the counts of workloads, policies and open workloads, the namespaces it shows (`Namespaces: 3 of 5`, a list of checkboxes) and a button for each kind of line, `NetworkPolicy`, `Istio` and `Kubescape saw`, that shows or hides it. The first two are on until you turn them off; `Kubescape saw`, the calls Kubescape's node agent saw ([Connections](connections.md)), is off until you turn it on. Until you choose, the map leaves out the namespaces whose names start with `kube-`, and Istio's root namespace. Each choice is in the URL, so a link keeps it. The search box in the header, `workload or policy`, highlights each workload whose name, or whose policies' names, contain what you type.

Choose a workload and a panel opens beside the map. It names the workload's namespace, kind and number of pods, says why it is open when it is, and shows the workload's findings from Kubescape with a link to all of them. It lists the policies that select the workload, each a link to the policy's page, which for a NetworkPolicy is its [editor](editing.md), what may call it, what it may call, and [`Egress the mesh needs`](mesh-egress.md) when its egress keeps it from istiod or kube-dns. A sentence at the end says what the NetworkPolicies do to it. Its section `Kubescape saw` lists the calls Kubescape saw, with the link `Suggested NetworkPolicy` to the policy Kubescape suggests for it, and an open workload whose suggestion is ready says `Kubescape suggests a policy: review it` under why it is open ([Suggested policies](suggested-policies.md)).

## NetworkPolicy lines and Istio lines

The legend under the map tells the two kinds of line apart. The Policy map and the workload panel draw each layer's own lines: a NetworkPolicy's and an Istio policy's, never merged. A call passes only when both layers let it through, so an Istio line can be drawn for a pair a NetworkPolicy refuses, and a NetworkPolicy line for a pair Istio refuses. The legend line `an Istio AuthorizationPolicy allows it` has the same limit. The Traffic view's Allowed, not used lists a pair only when neither layer refuses it.

A rule that names no peer allows anything on its ports, so the map draws no line to everything. It marks the workload instead: `any caller on <ports>` for ingress and `may call anything on <ports>` for egress. A side that no NetworkPolicy restricts gets `any caller` or `may call anything`, with no ports. Where an enforced Istio policy also decides which requests get in, the ingress mark says `any caller on the network`: the Istio lines beside it admit fewer callers. A workload that no policy selects gets none of these marks.

## Open workloads on the map

An open workload's box is drawn as open, and the legend says what that means: `open: no NetworkPolicy or ALLOW AuthorizationPolicy restricts who may call it`. Its mark names the DENY and CUSTOM policies that still refuse some callers, for example `any caller recommender-deny does not refuse`, or `any caller on every port that recommender-deny does not refuse` where a NetworkPolicy's rules with no peers let any caller in. A DENY policy with an empty rule (`rules: [{}]`) refuses every request, so a workload it selects is not drawn as open ([What makes a workload open](open-workloads.md#what-makes-a-workload-open)). An open workload with a critical or high vulnerability in its own containers is also marked `open and vulnerable`. The count of open workloads is above the map, and the workload panel says why a workload is open.

## Moving around the map

The Policy map and the Traffic view draw a cluster the same way:

- The map is laid out top to bottom: a caller sits above what it calls.
- It is scaled to fit the width of its box when it is first drawn, and never above its full size. The box is as tall as the scaled map, so the whole cluster is drawn, and a tall one makes the page longer: scroll the page to see the rest. The box itself does not scroll.
- The buttons Zoom In, Zoom Out and Fit View are at the bottom of the map. Drag the map to move it. A pinch, or Ctrl and scroll, zooms it, and plain scrolling still scrolls the page.
- Until you zoom or drag, the map stays fitted when its box changes size, for example when a side panel opens or you resize the window. Fit View fits it again.
- A screen reader finds the map named `Policy map of <cluster>` or `Traffic map of <cluster>`. The spoken label of an edge names a workload by its name, or as `<namespace> / <name>` when another workload of the cluster has the same name, as What stands out does.
- You move the map by dragging it. Moving it with the keyboard, and a layout for a phone, are not done yet ([What netatlas does not do yet](todo.md#the-map)).

## What the map does not show yet

- Moving the map with the keyboard, and the map on a phone: [The map](todo.md#the-map).
- The Calico, Cilium and AdminNetworkPolicy kinds, and Services: [Other kinds and enforcers](todo.md#other-kinds-and-enforcers).
- An AuthorizationPolicy attached by `targetRef` or `targetRefs`. The page lists it as `<namespace> / <name>: Not evaluated: attached by targetRef or targetRefs, not by a selector.`, draws no line for it, and names it on the panel of each workload in its namespace, or on every panel when it is in the mesh's root namespace and names a GatewayClass ([Other kinds and enforcers](todo.md#other-kinds-and-enforcers)).
- A verdict for a kind netatlas may not read. The page says `Cannot read <kind>: netatlas's role does not allow it.` and does not call a workload open ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)).
