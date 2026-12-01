# Open workloads: what no policy restricts

An open workload is one that no policy restricts: any caller that its DENY and CUSTOM policies do not refuse may reach it. No NetworkPolicy restricts who may call it, no Istio [ALLOW AuthorizationPolicy](istio-authorization-policies.md) does, and no DENY AuthorizationPolicy refuses every request to it. netatlas finds the open workloads of every cluster, marks them on the [Policy map](policy-map.md), and starts the Overview's list of what needs attention with the open ones that have critical or high vulnerabilities.

## What makes a workload open

A workload is open when neither layer restricts who may call it. The NetworkPolicy layer restricts nothing when no NetworkPolicy selects the workload for ingress, or when the ones that select it let any caller in on every port: their rules with no peers together cover every port, which the Policy map marks `any caller on every port`. The Istio layer restricts nothing when no ALLOW AuthorizationPolicy selects the workload, or when one that selects it has a rule that matches every request, an empty rule (`rules: [{}]`): ALLOW policies add up, so that rule lets every request in whatever the others say. Istio then lets in every request that the workload's DENY and CUSTOM policies do not refuse, so a workload that such policies select and no ALLOW policy does is open too. The one exception is a DENY policy that refuses every request: a workload in the mesh is not open when an enforced DENY AuthorizationPolicy with a rule naming no source, no operation and no condition (`rules: [{}]`) selects every one of its pods, because Istio matches an empty rule to every request and reads DENY policies before ALLOW ones, so no ALLOW policy reopens it. A DENY rule that names any of them may refuse only some callers, and leaves the workload open. A CUSTOM policy never closes a workload, because it hands each request to a service whose answer netatlas cannot know, and Istio sends none to ztunnel. A workload whose only NetworkPolicy restricts egress is open.

- An AuthorizationPolicy in dry-run mode (`istio.io/dry-run: "true"`) counts for nothing, because Istio does not enforce it ([Istio AuthorizationPolicies](istio-authorization-policies.md)).
- An ALLOW AuthorizationPolicy counts only for a workload in the mesh. A workload with no Istio proxy cannot enforce one, so it stays open even when an ALLOW policy selects it, and its panel on the Policy map says `Istio not enforced`.
- netatlas counts the policies that select a workload, not what enforces them. The Overview's enforcer column says which network plugin netatlas found, and `none found: policies may not be enforced` when it found none.

## Where netatlas shows them

- **Overview**: a column counts each cluster's open workloads, and the list of what needs attention starts with the open and vulnerable ones ([The Overview](findings.md#the-overview)).
- **Policy map**: an open workload's box is drawn as open and marked, the workload panel says why it is open, and the count is above the map ([Open workloads on the map](policy-map.md#open-workloads-on-the-map)).
- **Traffic**: the box under the workload's name says `2 pods · open`, or `1 pod · not in the mesh · open` for a workload with no proxy ([The Traffic view](traffic.md#the-traffic-view)).
- **Findings**: each row has an `open` mark, and the filter Open only keeps the open workloads ([The Workloads tab](findings.md#the-workloads-tab)).

## Open and vulnerable

A workload is open and vulnerable when it is open and has a critical or high vulnerability in its own containers. The Policy map and the Traffic view mark it `open and vulnerable`, its panel on the Policy map shows its findings, and the Overview counts it. When Kubescape stops answering, the marks and the count stay, from the last findings read, and each says when they were read: the panel's state line on the map reads `Kubescape is not answering; findings read at 14:01`, the Overview's item adds `Findings read at 14:01.`, and both maps' legends follow the line for the mark with `Kubescape is not answering; the marks are from the findings read at 14:01.`

While no workload can carry the mark, each legend replaces the line for it with the reason:

- `No workload is marked open and vulnerable yet: netatlas is reading Kubescape.`
- `No workload is marked open and vulnerable: Kubescape is not installed in this cluster.`
- `No workload is marked open and vulnerable: netatlas may not read Kubescape's results here.`
- `No workload is marked open and vulnerable: Kubescape is not answering.`, when no findings were read before it stopped.

Open and vulnerable needs Kubescape's results in the cluster ([Install Kubescape](findings.md#install-kubescape)). Without them netatlas still marks the open workloads, but cannot mark any as vulnerable.

## Closing an open workload

A workload stops being open when either layer restricts who may call it: a NetworkPolicy selects it for ingress and the rules with no peers of the NetworkPolicies that select it do not together cover every port, or, for a workload in the mesh, an ALLOW AuthorizationPolicy selects it and none of those has an empty rule, or a DENY AuthorizationPolicy with an empty rule selects it. The NetworkPolicy and the ALLOW policy each block every caller that none of their rules names, so list the callers first; the DENY policy blocks every caller. The Traffic view shows which callers made calls in the last 5 minutes ([Traffic](traffic.md)).

Where Kubescape's node agent learned the workload, Kubescape suggests a NetworkPolicy for it, and the workload's panel says `Kubescape suggests a policy: review it`: review that policy and create it with netatlas's account or your own token ([Suggested policies](suggested-policies.md)). Otherwise write the new policy yourself and apply it with kubectl or from git ([What the editor does not do](editing.md#what-the-editor-does-not-do)). Kubernetes describes the fields in [Network policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/). netatlas watches NetworkPolicies and AuthorizationPolicies, so the mark goes once it sees the new policy.

## When netatlas cannot tell

- netatlas calls no workload open while it may not read the policies that could restrict it ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)).
- netatlas does not evaluate a policy attached by `targetRef` or `targetRefs`, so such a policy does not close a workload: a workload that only such a policy restricts shows as open. The panels of the workloads in the policy's own namespace name it as one netatlas does not evaluate, and so does every panel when the policy is in the mesh's root namespace and names a GatewayClass. A workload that uses a waypoint of another namespace is not told about that waypoint's policies ([What the map does not show yet](policy-map.md#what-the-map-does-not-show-yet)).
