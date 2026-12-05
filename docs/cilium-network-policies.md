# Cilium policies: what Cilium lets through

In a cluster that runs Cilium, netatlas reads its two policy kinds, CiliumNetworkPolicy and CiliumClusterwideNetworkPolicy, and judges them together with your NetworkPolicies the way Cilium does. The [Policy map](policy-map.md) draws a line for each call they allow, and the other pages count them as they count the other kinds. Where a rule netatlas does not evaluate could change a verdict, netatlas says it cannot tell instead of guessing. netatlas shows these policies and never changes one.

A cluster that does not serve Cilium's kinds shows nothing of this: no Cilium line, no Cilium checkbox and no Cilium word on any page.

## What netatlas reads

- **The two kinds**, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies, of the API group `cilium.io` at version `v2`. A cluster that serves `cilium.io` without `v2` is read as a cluster without Cilium, and one that serves `v2` without one of the two kinds is read with the other. Of each object netatlas keeps its rules, `spec` and `specs`, and of its `status` only the condition `Valid`.
- **Cilium's settings**, from the ConfigMap `cilium-config` in the namespace of the DaemonSet named `cilium`, which runs Cilium's agent. netatlas keeps only the settings that change what Cilium lets through: `enable-policy`, `policy-audit-mode`, `enable-k8s-networkpolicy`, `enable-non-default-deny-policies`, `enable-l7-proxy`, `enable-node-selector-labels`, `policy-cidr-match-mode`, `enable-host-firewall`, `allow-localhost`, `cluster-name`, `labels` and `label-prefix-file`. No other key of it is kept.
- **The agent's arguments and the names of its environment variables.** The agent's own flags, and its variables whose names start with `CILIUM_`, win over the ConfigMap. netatlas keeps the names of those variables, never their values. Where a flag or a variable sets one of the settings above, netatlas reads the settings as unknown.
- **Whether a pod uses its node's network** (`hostNetwork`), for every pod.

The Overview names Cilium as the enforcer where a DaemonSet named `cilium` runs, also beside Calico's `calico-node`.

Cilium's agent may run under another name. So where the Cilium kinds hold a policy and netatlas finds no DaemonSet named `cilium`, it cannot tell whether Cilium enforces those policies:

- Each Cilium policy's row says `Cannot tell whether enforced: netatlas found no Cilium agent it knows in this cluster.`
- The line above the map says `netatlas found no Cilium agent it knows in this cluster, so it cannot tell what Cilium lets through.`
- Every verdict those policies could change says it cannot tell, with the reason `netatlas found no Cilium agent it knows, so it cannot tell whether Cilium's policies are enforced`. A workload they select is neither open nor said to be selected by nothing.
- The Overview's enforcer cell names the enforcer it found, for example `Calico`, or says `none found: policies may not be enforced`, and the Overview lists `Enforcement unknown`, for example `cilium has 3 Cilium policies, but netatlas found no Cilium agent it knows, so it cannot tell whether they are enforced.`

Where the Cilium kinds hold no policy, a cluster without that DaemonSet reads as running no Cilium agent.

### The rules the role needs

The chart's read role grants get, list and watch on `ciliumnetworkpolicies` and `ciliumclusterwidenetworkpolicies` (`cilium.io`), and on the one ConfigMap named `cilium-config`, beside the ConfigMap `istio`, with `resourceNames: [istio, cilium-config]` ([The role](traffic.md#the-role)). The access release and a setup from the page grant the same rules.

A login whose access an earlier release gave lacks these rules. netatlas then says so and calls no workload open or green:

- The Overview's `Cannot read` item, the policy list and the lines above the Policy map, the Traffic map and Outbound say `Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.`, or the same for CiliumClusterwideNetworkPolicies, one line for each kind. The Overview's policy count names the kind it could not read, and the workload panel says the same sentence where it says what the network's policies do.
- The Policy map keeps its NetworkPolicy and Cilium lines, each marked as one netatlas cannot tell, with the reason `netatlas's role may not read CiliumClusterwideNetworkPolicies`, naming each kind it may not read. A policy netatlas cannot read may refuse any of them.
- While netatlas may not read either Cilium kind, the network judges no call on the Traffic map, on Outbound or among Kubescape's calls, as while it may not read NetworkPolicies ([Traffic, Kubescape's calls and Outbound](#traffic-kubescapes-calls-and-outbound)).
- A suggested policy's page works nothing out, as for unread NetworkPolicies, and says `Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.` in place of the lists ([What would change](suggested-policies.md#what-would-change)).
- Without the ConfigMap, the Overview's enforcer cell says `Cilium, cannot read its settings`, and its `Cannot read` item and the line above the map say `netatlas cannot read Cilium's settings (ConfigMap cilium-config), so it cannot tell what Cilium lets through.`

To grant them, set the cluster up again ([Set it up again](clusters.md#set-it-up-again)), upgrade its access release ([Upgrades](access-mode.md#upgrades)), or add the rules above to a role of your own making.

### Settings netatlas cannot read

netatlas takes a setting only in the spellings Cilium's chart writes: `true` or `false` for a switch, `default`, `always` or `never` for `enable-policy`, `always`, `auto` or `policy` for `allow-localhost`, each in any letter case, and `nodes` or nothing for `policy-cidr-match-mode`. `auto` reads as `always`, as Cilium's agent reads it in Kubernetes. An absent key has Cilium's default. netatlas reads the settings as unknown when:

- its role may not read the ConfigMap, or may not read DaemonSets, so it cannot see the agent's flags;
- the agent's namespace holds no ConfigMap `cilium-config`;
- a value is in another spelling, or `cluster-name` is empty;
- a flag or a variable of the agent sets one of the settings.

Every verdict a setting could change then says it cannot tell, with the reason `netatlas cannot read Cilium's settings` ([The enforcement mode](#the-enforcement-mode)).

## How Cilium decides, and how netatlas follows it

netatlas follows Cilium 1.20's documentation and source ([Policy enforcement](https://docs.cilium.io/en/v1.20/security/policy/intro/), [Deny policies](https://docs.cilium.io/en/v1.20/security/policy/deny/)).

Which pods a policy applies to:

- A rule applies to the pods its `endpointSelector` selects. A CiliumNetworkPolicy selects pods of its own namespace only, whatever namespace its selector names. A CiliumClusterwideNetworkPolicy selects pods of every namespace.
- A pod on its node's network is never selected: Cilium sees it as its node.
- A rule with a `nodeSelector` is a host policy, for nodes. It never applies to a pod ([Host policies](#host-policies)).
- An object holds one rule in `spec`, a list in `specs`, or both. Every rule counts.

How the rules combine:

- **Allows add up** across every rule of every kind that selects the pod, NetworkPolicies included. A caller that a NetworkPolicy or a Cilium rule lets in gets in.
- **A deny wins.** A rule of `ingressDeny` or `egressDeny` refuses what it matches, whatever any allow of either kind says.
- **Default deny, one side at a time.** A pod that a rule selects with an allow list or a deny list on a side refuses everything on that side that no allow lets through. A rule with only `ingressDeny` therefore restricts ingress too. A rule that sets `enableDefaultDeny` to false for a side does not restrict that side: where no rule asks for default deny, everything passes on that side except what a deny refuses. With `enable-non-default-deny-policies` set to false, Cilium ignores `enableDefaultDeny`, and so does netatlas.
- **Both sides must agree.** A call gets through when the caller's egress and the callee's ingress both let it through.
- **Cilium takes an object whole or not at all.** When one rule fails Cilium's checks, the whole object does nothing. netatlas repeats Cilium's checks with the settings it read: two kinds of peer in one rule, nodes named while `enable-node-selector-labels` is off, an entity Cilium does not have, rules on HTTP requests or DNS names while `enable-l7-proxy` is off, `icmps` beside `toPorts` in one rule, a rule with no `ingress`, `ingressDeny`, `egress` or `egressDeny`, a rule with neither or both of `endpointSelector` and `nodeSelector`, and a `nodeSelector` in a CiliumNetworkPolicy. It also reads the condition `Valid` that Cilium's operator writes: a condition with status `False` refuses the object in the operator's words.
- **A refused policy.** A policy Cilium refused in its first version draws no line, and its row, its page and the line above the map say `Cilium refused this policy, so it does nothing: <Cilium's words>`. Cilium's agent keeps the rules of the last version it took, so a policy refused after an edit (its `metadata.generation` is above 1) may still be enforced as it was. Its row, its page and the line above the map say `Cilium refused this version of the policy, and may still enforce the version before: <Cilium's words>`, and each side its rules name, on the pods its selectors may select, says netatlas cannot tell, with the reason `Cilium refused this version of it, and may still enforce the version before`.
- **A policy Cilium has not judged yet.** netatlas does not repeat every check of Cilium's agent. A policy with no condition `Valid` that uses ICMP rules, rules on requests, DNS names or address ranges says netatlas cannot tell for the calls its rules decide, with the reason `Cilium has not said whether it takes it, and netatlas does not check its ICMP rules as Cilium does`, or `rules on requests`, `DNS names` or `address ranges`. Once Cilium marks it valid, netatlas evaluates it.

Where Cilium enforces, in a cluster that serves its kinds, netatlas reads NetworkPolicies as Cilium enforces them too. Their pod selectors see what Cilium's selectors see ([What a selector sees](#what-a-selector-sees)). A pod on its node's network is never selected by a NetworkPolicy, and a NetworkPolicy's pod or namespace selector never matches it as a peer. With `enable-k8s-networkpolicy` set to false, Cilium ignores NetworkPolicies: netatlas still names them where they select a workload, and judges every call as if they were not there. Each NetworkPolicy's row says `Not enforced: Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false).`, the line above the map says `Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false), so they do nothing.`, and the panel of a workload one selects says so too, for example `Anything may call it. It may call anything. Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false), so cart-allow does nothing.` The Overview lists `Policies not enforced`: `<cluster> runs Cilium with enable-k8s-networkpolicy false, so its <n> NetworkPolicies do nothing.` In a cluster that does not serve Cilium's kinds, NetworkPolicies are read as Kubernetes defines them.

### What a selector sees

A Cilium selector sees a pod's labels after Cilium's label filter, plus its namespace, the labels of its namespace, its service account and the cluster's name (`cluster-name`). netatlas applies Cilium's default filter, read from Cilium's source, which leaves out keys such as `pod-template-hash` and those that start with `kubernetes.io`, and keeps those that start with `app.kubernetes.io`. A key written with `k8s:`, `any:` or no prefix matches these labels. A selector whose only label is a `reserved:` key stands for that entity, as `fromEntities` and `toEntities` do: `reserved:world` alone lets a pod out to every address outside the cluster and to no pod, and `reserved:host` alone selects no pod off the node's network. A `reserved:` key beside other labels says netatlas cannot tell, with the reason `it names reserved:host beside other labels, which netatlas does not evaluate`.

Where `labels` or `label-prefix-file` sets a filter of the cluster's own, netatlas does not know which labels it leaves out. A selector on a label outside the ones Cilium always keeps then says it cannot tell, but only where the answer would differ with the label left out. A workload such a selector may select is neither open nor said to be selected by nothing, and its panel says `netatlas cannot tell what may call it or what it may call.`, then `netatlas cannot tell what <name> allows in: <reason>.` and the same for `out`. Each pair the rule names keeps its line, marked as one netatlas cannot tell.

### The enforcement mode

`enable-policy` and `policy-audit-mode` decide whether Cilium enforces anything. netatlas shows each case on the Overview's enforcer cell and in a line above the map:

| Settings | Overview's enforcer cell | Line above the map | What netatlas shows |
|---|---|---|---|
| `enable-policy: default`, audit off | `Cilium` | none | The policies as written. |
| `enable-policy: always` | `Cilium, every pod restricted`, or `Cilium, every pod restricted but those on the node's network` in a cluster with such a pod where the host firewall is read as off | `Cilium refuses every call that no policy allows, also for workloads no policy selects (policy enforcement mode always).`, or, where a pod runs on its node's network and the host firewall is off, `Cilium refuses every call that no policy allows, also for workloads no policy selects but those on the node's network (policy enforcement mode always).` | Every side of every pod is restricted, except pods on the node's network ([Pods on the node's network](#pods-on-the-nodes-network)). A workload no policy selects is not open, and its panel says the same sentence. A side no policy restricts says `Nothing may call it.` or `It may call nothing.` |
| `enable-policy: never` | `Cilium, enforcing nothing` | `Cilium enforces no policy in this cluster (policy enforcement mode never), so every call gets through, whatever the lines say.` | No NetworkPolicy or Cilium line, and no refusal. Every workload is open on the network side; Istio's policies still count. |
| `policy-audit-mode: "true"` | `Cilium, audit mode` | `Cilium is in audit mode: it logs the calls the policies would refuse and lets them through.` | The same as `never`. |
| Settings netatlas cannot read | `Cilium, cannot read its settings` | `netatlas cannot read Cilium's settings (ConfigMap cilium-config), so it cannot tell what Cilium lets through.` | Every side of every workload says it cannot tell. No workload is open or green, and each pair a rule names has a cannot-tell line. |

The lines for `never` and audit mode are in the warning colour. In both, the boxes and the panel still name the policies that select a workload, so you can find them, and the Overview lists `Policies not enforced`: `<cluster> runs Cilium with policy enforcement mode never, so its <n> policies do nothing.` or `<cluster> runs Cilium in audit mode, so its <n> policies refuse nothing.` The count takes in NetworkPolicies and Cilium policies. Each Cilium policy's row and page say `Not enforced: Cilium's policy enforcement mode is never.` or `Not enforced: Cilium is in audit mode.`

netatlas reads the mode of the whole cluster. It does not read a mode set for one node (CiliumNodeConfig) or audit mode set for one pod with `cilium-dbg`, which no object shows.

## What the map draws

- **A Cilium line** for each call a Cilium policy allows, drawn in violet with a dash and a dot. Its label gives the ports, as a NetworkPolicy line does, for example `TCP 8080`, and a screen reader hears, for example, `From frontend to cart, TCP 8080, allowed by a Cilium policy`. A workload is named with its namespace only where another workload of the cluster has the same name.
- **One line per kind.** A call gets one line for each kind among the policies that let it through, each with the same label: a call whose ingress a NetworkPolicy allows and whose egress a Cilium rule allows gets a NetworkPolicy line and a Cilium line. A call that a Cilium deny refuses gets no line of either kind.
- **Rules on requests.** A port with rules on HTTP requests, Kafka, DNS names or another protocol, or with server names, TLS or a listener, lets the connection through, and only some requests pass. Its line adds `depends on the request`, unless another rule opens the same port to every request. A DNS rule whose only pattern is `*` lets every query through and adds nothing.
- **The cannot-tell line.** Where a rule netatlas does not evaluate decides whether a call passes, the line keeps its kind's pattern, thinner and muted, and its label ends `· cannot tell`, for example `TCP 443 · cannot tell`. A screen reader hears the line's kind with it, for example `..., netatlas cannot tell whether a Cilium policy allows it: <reason>`, or `... whether a NetworkPolicy allows it: ...`. A pair can have a sure line for some ports and a cannot-tell line for others. Where only Cilium's settings leave a call unsure and no policy stands for it, the cannot-tell line is a Cilium line. A refused call has no line, so a cannot-tell line is never a refusal. netatlas also draws a cannot-tell line where it cannot tell whether a rule selects the workload, where a deny may refuse the call, and, while its role may not read a Cilium kind, for every network line ([The rules the role needs](#the-rules-the-role-needs)).
- **Lines to the Internet.** An address rule draws the Internet's line with its ports and its address block, as an `ipBlock` does. `toEntities: [world]` draws it with the peer `world`, and `toFQDNs` with the names the rule allows, for example `api.example.com`. A rule that names the entity `kube-apiserver`, `cluster` or `cluster-mesh` draws a cannot-tell line to the Internet with that entity as its peer, since the API server's address may be outside the cluster. Rules that name a CiliumCIDRGroup or AWS security groups draw no line to the Internet. A deny of `world`, or of the same address block, removes the line, and a deny netatlas cannot tell holds marks it as one netatlas cannot tell. A deny of only a part of the block keeps the line: the workload's panel names the deny among the policies that refuse some of its calls, and Outbound's verdict for an address in that part says `blocked`. While netatlas cannot read Cilium's settings, or finds no Cilium agent it knows, a NetworkPolicy's line to the Internet is marked as one netatlas cannot tell, with that reason; a Cilium policy's own line stays as it is.
- **Marks on a box.** `toEntities: [all]`, `fromEntities: [all]`, or a rule with ports and no peer lets anything through on its ports, so the box is marked `any caller on <ports>` or `may call anything on <ports>`, as for a NetworkPolicy. A box with a cannot-tell verdict on either side is marked `not all evaluated`, in amber. An open workload's mark names the Cilium deny policies that still refuse some callers, for example `any caller cart-deny does not refuse`. The box's count of policies counts Cilium policies.
- **The legend** adds, only in a cluster that serves Cilium's kinds, `a Cilium policy allows it`, `netatlas cannot tell whether it is allowed: a rule it does not evaluate decides it. The line keeps its kind's pattern, thin and grey` and `not all evaluated: a rule netatlas does not evaluate decides some of its calls, and its panel says which`. Its open line reads `open: no NetworkPolicy, Cilium policy or ALLOW AuthorizationPolicy restricts who may call it`.
- **Lines above the map**, before Istio's: the enforcement line of [The enforcement mode](#the-enforcement-mode), then `<namespace> / <name>: Cilium refused this policy, so it does nothing: <Cilium's words>`, or `<namespace> / <name>: Cilium refused this version of the policy, and may still enforce the version before: <Cilium's words>`, for each refused policy, then `<name>: Host policy: netatlas does not evaluate policies for nodes yet.` for each host policy. The lines of [What netatlas reads](#what-netatlas-reads) for a cluster where netatlas finds no Cilium agent it knows, and of [How Cilium decides, and how netatlas follows it](#how-cilium-decides-and-how-netatlas-follows-it) for NetworkPolicies Cilium does not enforce, are among them. A cluster-wide policy is named without a namespace and always shown; a namespaced one only while the map shows its namespace.

The `Lines` dropdown lists `Cilium` beside `NetworkPolicy`, `Istio`, `Kubescape saw` and `Ways in`, and Cilium lines are on until you turn them off ([What the map shows](policy-map.md#what-the-map-shows)).

## The workload panel

- `Selected by <n> policies` names each Cilium policy by its kind, `CiliumNetworkPolicy` or `CiliumClusterwideNetworkPolicy`, with a link to its page.
- `May call it` and `It may call` list the Cilium lines in the Cilium line's look, with their notes: `depends on the request`, and `netatlas cannot tell: <reason>` on a cannot-tell line, drawn thin and muted.
- `Allowed with no port`, the group after `It may call`, lists the calls with no port to draw that a Cilium rule lets through: ICMP types and IP protocols other than TCP, UDP and SCTP. It has one row for each workload on the other side and each protocol, `From <workload>: <protocol>` for a call in and `To <workload>: <protocol>` for a call out, for example `From shop / frontend: ICMP type 8`, and then the sentence `Not drawn on the map.` An ICMP type reads `ICMP type <n>`, or `ICMPv6 type <n>`, and another protocol reads as its name in capitals. A rule that names no peer gives the row `From Anything, in this cluster or outside it: <protocol>`.
  - A row is listed plainly only where Cilium lets the call through for certain: the caller's rules let it out, the callee's rules let it in, and no deny refuses it.
  - A call Cilium refuses for certain, for example where the caller's own egress allows no ICMP or a deny names the same type, has no row.
  - A call netatlas cannot tell, for example where a deny may refuse it, is listed muted and followed by `(netatlas cannot tell: <reason>)`.
  - The group is there only where such a rule allows a call.
- The sentence above the groups names the policies of both kinds that restrict each side. With none, it says `No NetworkPolicy or Cilium policy selects it, so the network lets everything reach it and it may call anything.` Where a deny refuses every caller on every port, it says, for example, `Nothing may call it, because client-closed refuses every call in. It may call anything.` Where a deny refuses only some calls on a side no policy restricts, that side reads `Anything else may call it.` or `It may call anything else.` Where netatlas cannot tell whether a rule selects the workload, or a side may be restricted for a reason no policy gives, such as Cilium's unread settings or an agent netatlas does not know, it starts `netatlas cannot tell what may call it or what it may call.`, or, for one side, `netatlas cannot tell what may call it.` or `netatlas cannot tell what it may call.` beside the other side's sentence. It never says then that the network lets everything through on that side. It then adds `<names> also refuses some calls, whatever the other policies allow.` for the Cilium deny policies on its sides, and one sentence for each rule netatlas cannot tell: `netatlas cannot tell what <name> allows in: <reason>.`, or `out`.
- An open workload's line says why, for example `Open: no NetworkPolicy or Cilium policy restricts who may call it, and no ALLOW AuthorizationPolicy selects it, so Cilium lets in every call that cart-deny does not refuse.` Where a Cilium rule lets any caller in, it names the policy by its kind: `its CiliumNetworkPolicy <name> lets any caller in on every port`.

## The policy list and a policy's page

The Policies view lists Cilium policies with the others. The kind cell says `CiliumNetworkPolicy` or `CiliumClusterwideNetworkPolicy`. A cluster-wide policy's namespace cell says `cluster-wide`, and such a policy comes first in its cluster. The search finds a Cilium policy by its name, its namespace, a workload it may select or a `key=value` label of its selector. A row's notes say, in this order:

- `Cilium refused this policy, so it does nothing: <Cilium's words>`, or, for a policy refused after an edit, `Cilium refused this version of the policy, and may still enforce the version before: <Cilium's words>`
- `Not enforced: Cilium's policy enforcement mode is never.` or `Not enforced: Cilium is in audit mode.`, or `Cannot tell whether enforced: netatlas found no Cilium agent it knows in this cluster.`
- `Host policy: netatlas does not evaluate policies for nodes yet.`
- `Not evaluated: <reason>`, once for each reason a rule of it gives ([What netatlas does not evaluate](#what-netatlas-does-not-evaluate)).

Each row links to the policy's page: `/policies/<cluster>/<namespace>/ciliumnetworkpolicies/<name>`, or `/policies/<cluster>/ciliumclusterwidenetworkpolicies/<name>` for a cluster-wide one. The page says the kind and where it applies, for example `CiliumNetworkPolicy · namespace shop` or `CiliumClusterwideNetworkPolicy · cluster-wide`, then the name and `Shown, not edited here.`, then the YAML. Under it, a list `Notes on this policy` holds the row's notes, when there are any. Only a NetworkPolicy has an [editor](editing.md): change a Cilium policy with kubectl or from git. Where a NetworkPolicy and a Cilium policy share a namespace and a name, the policy picker in the header adds the kind, for example `shop / client-out (NetworkPolicy)` and `shop / client-out (CiliumNetworkPolicy)`.

Where Cilium does not enforce NetworkPolicies, each NetworkPolicy's row says `Not enforced: Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false).`

## The Overview

- The enforcer cell names Cilium with its mode ([The enforcement mode](#the-enforcement-mode)).
- The Policies card's note says `NetworkPolicy, Cilium and Istio` where a cluster it can reach serves Cilium's kinds, and `NetworkPolicy and Istio` elsewhere.
- The Policies cell counts NetworkPolicies, Cilium policies of both kinds and AuthorizationPolicies. Where netatlas may not read a Cilium kind, it says what it read and the kind it could not, for example `2 · cannot read CiliumNetworkPolicies`.
- `Policies not enforced` names a cluster whose Cilium runs in mode `never` or in audit mode, or does not enforce NetworkPolicies.
- `Enforcement unknown` names a cluster whose Cilium kinds hold policies where netatlas found no Cilium agent it knows ([What netatlas reads](#what-netatlas-reads)).
- `Cannot read` names each Cilium kind netatlas may not read, and the settings it cannot read.
- The Overview's search finds a cluster by the names of its Cilium policies too.

## What a suggested policy would change

netatlas's editor and Kubescape's suggestions write NetworkPolicies only. On a suggested policy's page ([Suggested policies](suggested-policies.md#what-would-change)), what the draft would change is worked out with the cluster's NetworkPolicies, its Cilium policies and Cilium's settings, with and without the draft. So a Cilium deny still refuses a caller the draft allows, and a side a Cilium rule already restricts is not newly restricted by the draft. Where Cilium policies select the workload, the page adds `Cilium policies select this workload too. Their allows add up with this policy's, and a Cilium deny rule refuses a call whatever this policy allows.` A caller or destination that a rule netatlas does not evaluate decides is listed under `netatlas cannot tell what changes for these, because a rule it does not evaluate decides them:`. In mode `never` or audit mode, the section starts with the policy list's `Not enforced` sentence. While netatlas may not read a Cilium kind, nothing is worked out, as for unread NetworkPolicies, and the line `Cannot read <kind>: netatlas's role does not allow it.` stands in place of the lists.

## Traffic, Kubescape's calls and Outbound

- **Traffic.** A measured call that Cilium policies cover counts as covered. A covered call that no port passes, a Cilium deny counted, is denied. A call that no port passes for certain, and some port may pass, reads `not compared with the policies, or not measured`, with the note `netatlas cannot tell whether the network lets it through: <reason>`. A cannot-tell line never becomes an idle line or an entry of Allowed, not used ([Traffic](traffic.md#the-marks)). While netatlas may not read NetworkPolicies or either Cilium kind, Traffic compares no measured call with the policies: a call its figures do not show refused reads `not compared with the policies, or not measured`, with a note that names every policy kind netatlas may not read, for example `depends: netatlas's role may not read CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies`, and no idle line is drawn.
- **Kubescape's calls.** A call Kubescape saw is refused when Cilium's or the NetworkPolicies' rules refuse its port for certain, and not evaluated when no rule lets it through for certain and a rule netatlas does not evaluate may ([Connections](connections.md)). While netatlas may not read NetworkPolicies or either Cilium kind, the network judges no call: a call is not evaluated unless Istio's policies refuse it. A call to an address outside the cluster that a rule allowing the entity `cluster` may admit is not evaluated, as for the API server.
- **Outbound.** The NetworkPolicy column judges Cilium's address rules too ([Outbound](outbound.md#the-networkpolicy-layer)). A Cilium deny to an address refuses before any allow. A rule netatlas cannot tell holds for an address reads `depends: <reason>`, for example `depends: its CiliumNetworkPolicy client-out allows the addresses of api.example.com, which netatlas does not resolve`. Where nothing restricts the egress, the line says `any address: no NetworkPolicy or Cilium policy restricts its egress`, and where only Cilium's mode `always` restricts it, `blocked: Cilium's mode is always, and no policy allows its egress`. A rule that allows the entity `host` or `remote-node` toward an address reads, for example, `depends: its CiliumNetworkPolicy client-out names the entity remote-node, which holds the other nodes, whose addresses netatlas does not know`, or `... the entity host, which holds its own node, ...`. A rule that allows the entity `cluster` or `cluster-mesh` toward an address reads, for example, `depends: its CiliumNetworkPolicy client-out names the entity cluster, which holds the API server, whose addresses netatlas does not know`. The row of an address block lists no workload that a deny of `world` or of the same block refuses, and keeps one whose block a deny refuses a part of. While netatlas cannot read Cilium's settings, or finds no Cilium agent it knows, the row lists no workload for a NetworkPolicy's address rule; a Cilium policy's own allow stays listed. Where netatlas cannot read Cilium's settings, every address reads `depends: netatlas cannot read Cilium's settings`. While netatlas may not read NetworkPolicies or either Cilium kind, every line of this column reads `depends: netatlas's role may not read <kinds>`, naming each of them it may not read, and Outbound makes no row for an address block and no row `Any other address or domain`.

## Pods on the node's network

Cilium sees a pod with `hostNetwork: true` as its node. netatlas reads that field, and in a cluster where Cilium is the enforcer:

- No NetworkPolicy or Cilium policy selects such a pod: Cilium applies them to pods, and sees this one as its node.
- As a peer, an endpoint selector and a NetworkPolicy's pod or namespace selector never match it. `fromEntities` or `toEntities` with `all`, `cluster` or `cluster-mesh`, or with both `host` and `remote-node`, always match it, and so does a rule with ports and no peer.
- A rule that names `host`, `remote-node` or `kube-apiserver`, but not both `host` and `remote-node`, a rule of `fromNodes` or `toNodes`, and an address rule or a NetworkPolicy's `ipBlock` while `policy-cidr-match-mode` is `nodes` or netatlas cannot read the settings, may match it: netatlas does not know which node the pod runs on. Such a pair says it cannot tell, with the reason `<workload> uses the node's network, and netatlas does not know which node it runs on`.
- A host policy may restrict such a pod where `enable-host-firewall` is on ([Host policies](#host-policies)).
- In mode `always`, Cilium does not restrict such a pod while the host firewall is off, so its workload is open, as where no policy selects it. With the host firewall on, both its sides say netatlas cannot tell, with the reason `<workload> uses the node's network, which Cilium's host firewall restricts in policy enforcement mode always, and netatlas does not evaluate host policies`.

Cilium lets each node reach the pods that run on it, unless a policy denies the node or `allow-localhost` is set to `policy`. A pod on the node's network calls as its node, and netatlas does not know which node a pod runs on. So for such a caller into a pod whose ingress a policy restricts, Traffic and Kubescape's calls say netatlas cannot tell, with the reason `<workload> uses the node's network, and netatlas does not know which node it runs on`, and the caller's own panel says `Cilium lets it reach the pods that run on its own node, unless a policy denies the node.` The panel says that sentence only where nothing netatlas cannot tell sits on the caller's own calls out, so not where the host firewall may restrict it. The Policy map draws no line for that call unless a rule names the caller, and the restricted workload's box does not change because of it. With `allow-localhost` set to `policy`, only the policies decide, and the panel does not say the sentence.

The restricted pod's side of the same fact: where netatlas reads Cilium's settings with `allow-localhost` at its default, and a policy restricts a workload's calls in, its panel adds `Cilium still lets its own node call it, unless a policy denies the node.` after what may call it. It does not say so with `allow-localhost` set to `policy`, nor for a workload that only Cilium's mode `always` restricts. The map draws no line for the node.

In a cluster without Cilium, netatlas does not tell pods on the node's network apart ([What netatlas does not do yet](todo.md#the-map)).

## Host policies

A CiliumClusterwideNetworkPolicy with a `nodeSelector` applies to nodes. netatlas does not evaluate it. Its row and the line above the map say `Host policy: netatlas does not evaluate policies for nodes yet.` Where `enable-host-firewall` is on, or where netatlas cannot read the settings, both sides of a pod on the node's network say they cannot tell, with the reason `a host policy applies to its node, and netatlas does not evaluate host policies`. A host policy never changes a pair of other pods.

## What netatlas does not evaluate

For each of these, netatlas says it cannot tell, with the reason in the second column, everywhere a verdict is shown: on the line, in the panel, as `not all evaluated` on the box, as `Not evaluated: <reason>` on the policy's row and page, and as `depends` on Outbound. A rule it does evaluate keeps its verdict, so a policy that mixes both says cannot tell only for the calls the other rule decides.

| Rule | The reason netatlas gives | What is still exact |
|---|---|---|
| `toFQDNs`, for one address | `it allows the addresses of <names>, which netatlas does not resolve` | No pod is ever one of the names, and the Internet line names them. Only Outbound's verdict for an address says `depends`. |
| `fromCIDRSet` or `toCIDRSet` with `cidrGroupRef` or `cidrGroupSelector` | `it names a CiliumCIDRGroup, which netatlas does not read` | No pod is in such a group. Calls outside the cluster cannot be told. |
| `fromGroups` or `toGroups` | `it names AWS security groups, which netatlas does not read` | No pod is in such a group. |
| The entity `kube-apiserver`, outside the cluster | `it names the API server, whose addresses netatlas does not know` | No pod but one on the node's network is the API server. |
| The entity `host` or `remote-node`, toward an address outside the cluster | `it names the entity host, which holds its own node, whose addresses netatlas does not know`, or `... the entity remote-node, which holds the other nodes, ...` | Pods off the node's network. |
| The entity `cluster` or `cluster-mesh`, toward an address outside the cluster | `it names the entity cluster, which holds the API server, whose addresses netatlas does not know`, or `cluster-mesh` | Every pod of the cluster is in it. |
| `toServices` without a namespace | `it names a Service without its namespace, and netatlas cannot tell which namespace Cilium reads` | Nothing. |
| `toServices`, while netatlas may not read Services or EndpointSlices | `netatlas cannot read Services, so it cannot tell which pods <namespace>/<name> stands for`, or `... which pods the rule's Services stand for` | Nothing, and no line to the Internet is drawn for the Service's addresses. |
| A peer on the node's network | `<workload> uses the node's network, and netatlas does not know which node it runs on` | See [Pods on the node's network](#pods-on-the-nodes-network). |
| A host policy, for a pod on the node's network | `a host policy applies to its node, and netatlas does not evaluate host policies` | Pods not on the node's network. |
| `authentication` with a mode other than `disabled` | `it requires mutual authentication, which netatlas does not evaluate` | The peers the rule does not name. |
| A selector on a label a filter of the cluster's own may leave out | `Cilium's settings change which labels its selectors see, and netatlas does not read that list` | Labels Cilium always keeps, and a label the pod does not have. |
| A selector key with a source netatlas does not know, such as `container:` | `it uses container:, which netatlas does not know` | Nothing for that rule. |
| A `reserved:` key beside other labels in a selector | `it names reserved:host beside other labels, which netatlas does not evaluate` | Nothing for that rule. |
| A field Cilium's rules do not have, anywhere inside a rule | `it uses <field>, which netatlas does not know` | Nothing for that rule. |
| `fromRequires` or `toRequires` with items | `it uses fromRequires, which Cilium 1.19 and later no longer read`, or `toRequires` | Pods the object's selectors do not select. |
| A port name whose number differs between pods with the same labels | `pods with the same labels give the port <name> different numbers` | The other ports. |
| A setting of Cilium netatlas cannot read | `netatlas cannot read Cilium's settings` | Nothing a setting could change. |
| A Cilium policy where netatlas found no Cilium agent it knows | `netatlas found no Cilium agent it knows, so it cannot tell whether Cilium's policies are enforced` | A call every case lets through. |
| A policy Cilium refused after an edit | `Cilium refused this version of it, and may still enforce the version before` | Pods its selectors do not select. |
| A policy with no condition `Valid` that uses ICMP rules, rules on requests, DNS names or address ranges | `Cilium has not said whether it takes it, and netatlas does not check its <fields> as Cilium does` | Pods its selectors do not select. |
| A pod on the node's network in mode `always`, with the host firewall on | `<workload> uses the node's network, which Cilium's host firewall restricts in policy enforcement mode always, and netatlas does not evaluate host policies` | Pods not on the node's network. |

Some rules have no port to draw: ICMP types (`icmps`) and IP protocols other than TCP, UDP and SCTP. netatlas draws no line for them, and they still restrict the side they are on. The workload panel lists the ones Cilium lets through between two workloads, or may, in its group `Allowed with no port` ([The workload panel](#the-workload-panel)). It does not list one toward or from an address outside the cluster.

## What netatlas does not read

- CiliumCIDRGroups, CiliumNodeConfigs and Cilium's other kinds. The role grants only the two policy kinds.
- Audit mode set for one pod, and a mode set for one node.
- Host policies, which apply to nodes ([Host policies](#host-policies)).
- Peers in other clusters of a Cluster Mesh. `cluster-mesh` matches every pod of this cluster, and netatlas draws nothing for the others.
- Hubble's records of the calls Cilium saw or refused.

[What netatlas does not do yet](todo.md#cilium-policies) lists these with the limits below.

## Known limits

- netatlas repeats only the checks of Cilium listed in [How Cilium decides, and how netatlas follows it](#how-cilium-decides-and-how-netatlas-follows-it). Cilium refuses other rules too, such as rules on requests in a host policy, DNS rules on ingress, ICMP while Cilium's ICMP support is off, a port Cilium needs and the rule leaves out, rules on requests on port 0, and Cilium's own checks of mutual authentication. netatlas follows those refusals only through the condition `Valid` that Cilium's operator writes. Until the operator has written it, a policy with ICMP rules, rules on requests, DNS names or address ranges says netatlas cannot tell, and any other policy is judged as written.
- Where netatlas cannot read the settings, it runs Cilium's checks with Cilium's defaults, so a policy that names nodes is shown refused even where `enable-node-selector-labels` is on.
- A Service with a selector, named in `toServices`, reads cannot tell while netatlas may not read EndpointSlices, though the Service alone could decide it.
- Where netatlas cannot read the settings, or finds no Cilium agent it knows, a NetworkPolicy's address rule draws a line to the Internet marked as one netatlas cannot tell and gives Outbound's row of the block no workload. A Cilium policy's own address rule keeps its line and its row, as Cilium's settings change neither.
- netatlas does not read node addresses. A rule of `world` admits a node's address on Outbound, while Cilium sees that address as `remote-node` and does not, and an `ipBlock` is judged the same way.
- After an edit Cilium refused, netatlas marks as cannot tell only the sides and the pods the refused version names. The version Cilium may still enforce could hold other rules, such as a deny, rules on the other side or another selector, which netatlas does not know.
- Under mode `always`, netatlas follows Cilium's documentation that a node reaches every pod that runs on it, and does not show apart the case of a pod no rule selects, which Cilium's source may treat otherwise.
- Pods that Cilium does not manage, such as pods that started before Cilium, are policed by nothing. The API does not show which pods those are, so netatlas judges them as the policies say.
- A cluster that keeps the agent's ConfigMap in another namespace than the agent's reads as missing it, and two DaemonSets named `cilium` in two namespaces, each with its ConfigMap, read as settings netatlas cannot read.
- netatlas reads Cilium's default label filter as keeping every label of a pod's namespace. Cilium's default filter leaves out a namespace label whose key holds `beta.kubernetes.io`, and a filter of the cluster's own may leave out any namespace label, so a selector on such a label may be judged as if Cilium saw it.
- The entity `kube-apiserver` matches no pod but one on the node's network. An API server that runs as an ordinary pod is judged as a pod the entity does not name.
- netatlas does not read every setting that changes what Cilium lets through. It does not read `enable-icmp-rules`, without which Cilium refuses ICMP rules: a policy with ICMP rules that Cilium has marked valid is judged as written. Nor does it read the setting that turns ClusterNetworkPolicies on ([kitecorp/netatlas#106](https://github.com/kitecorp/netatlas/issues/106)): where it is on, a policy of the admin tier may decide a call the map shows as certain.
- netatlas reads Cilium 1.20. A later release of Cilium may change a rule; mutual authentication goes in Cilium 1.21.
