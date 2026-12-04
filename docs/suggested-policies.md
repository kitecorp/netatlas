# Suggested policies: the NetworkPolicy Kubescape suggests

Kubescape builds a NetworkPolicy for each workload from the connections its node agent saw while it learned the workload ([Connections](connections.md)). netatlas shows that policy with what it would change, opens it in the editor as the draft of a new policy, and creates it in the cluster with netatlas's own account or with your own token, so that Kubernetes decides whether you may when you use your own. It is the only policy netatlas creates, and netatlas deletes none. Suggestions need Kubescape with its node agent in the cluster: [Kubescape](kubescape.md) says how to turn it on with netatlas's chart.

## Where you find one

- **The workload panel.** On the [Policy map](policy-map.md), a workload's section `Kubescape saw` has the link `Suggested NetworkPolicy`, with its state: `ready to review` once Kubescape's record ended, or `after Kubescape stops learning, about <time>` while it still learns ([The suggested NetworkPolicy](connections.md#the-suggested-networkpolicy)).
- **An open workload.** When its suggestion is ready to review, the top of its panel also says `Kubescape suggests a policy: review it`, under why it is open, as a link to the suggestion ([Open workloads](open-workloads.md)).
- **The Policies view.** Under each cluster's policies, `Suggested by Kubescape` lists every workload Kubescape has a record of, open workloads first, with the record's state, how many NetworkPolicies select it now (`selected by no NetworkPolicy`, `selected by 2 NetworkPolicies`) and its `open` mark. A workload's name opens its suggestion. The search in the header keeps a row when what you type is part of the workload's namespace or name, or of the suggestion's name.

A suggestion's address is `/policies/<cluster>/<namespace>/suggested/<kind>/<name>`, for example `/policies/atlas-b/traffic/suggested/deployment/client`.

## The page

The page is headed `Suggested NetworkPolicy for <namespace> / <name>`, and its link `Suggested by Kubescape` goes back to the Policies view. Under the heading it says what Kubescape built the policy from, for example:

`Kubescape built this from the connections it saw while it learned this workload: 24h from each container's start. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.`

When Kubescape started watching after the containers started, the sentence says `from when it started watching each container` instead.

Then come the warnings that apply, each in a banner:

- `Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n <namespace> rollout restart <kind>/<name>) and review this again once Kubescape has learned it.` The command is given for a Deployment, a DaemonSet or a StatefulSet.
- `Kubescape has no record of the init container <container>, so this policy holds none of its calls and would refuse them the next time a pod starts. Add what it needs, or restart the workload (...) and review this again once Kubescape has learned it.`
- `Kubescape built some rules from an earlier version of this workload, which its storage deletes within 6 hours. Remove them before you create the policy unless the running version still needs them.`
- For a workload that is not a Deployment or a bare Pod: `netatlas cannot tell an earlier version's records apart for a <kind>: the rules may include calls of an earlier version.`

Above the editor, the page names the NetworkPolicies that select the workload now, each a link to its editor, as `NetworkPolicies that select <namespace> / <name> now: none` when there is none, and says what a new one adds to them:

`NetworkPolicies add up. This policy adds what it allows to theirs, and makes Kubernetes refuse everything else only on a side that no policy restricted before: ingress, egress or both.`

Where Cilium policies select the workload too, the page adds:

`Cilium policies select this workload too. Their allows add up with this policy's, and a Cilium deny rule refuses a call whatever this policy allows.`

When the policy would keep the workload from istiod or the cluster's DNS, the page warns there too, in the words of [Egress the mesh needs](mesh-egress.md).

## The rules and the names Kubescape saw

The editor shows Kubescape's rules as it shows any NetworkPolicy's ([The draft](editing.md#the-draft)). A NetworkPolicy allows addresses, not names, so where Kubescape saw a name for an address its rule names, the row says so, for example `Kubescape saw the name outside-http.example for this address`. Under the box of the rules to addresses outside the cluster, the page adds:

`A NetworkPolicy allows addresses, not names. If one of these names moves to another address, its rule no longer lets the calls out.`

A rule that only an earlier version of the workload explains says `only an earlier version of this workload made these calls`, or `only an earlier version of this workload received these calls`.

## What would change

Under the editor, `What would change` lists what creating the draft would change, worked out again on every edit:

- `Callers it would refuse`. Where no policy restricted who may call the workload before, it reads for example `Every other workload in the cluster may call it now (6). With this policy: only shop / frontend.`
- `Destinations it could no longer reach`.
- `Calls Kubescape saw that it would refuse`.
- `Calls Istio measured in the last 24 hours that it would refuse`, only where netatlas holds a recent answer from Prometheus to judge by.
- `What the mesh needs and would lose`: istiod and the cluster's DNS ([Egress the mesh needs](mesh-egress.md)).

In a cluster that runs Cilium, netatlas works this out with the cluster's Cilium policies and Cilium's settings too, with and without the draft. A Cilium deny still refuses a caller the draft allows, and a side that a Cilium rule already restricts is not newly restricted by the draft. A caller or a destination that a rule netatlas does not evaluate decides goes to one more list, `netatlas cannot tell what changes for these, because a rule it does not evaluate decides them:` ([Cilium policies](cilium-network-policies.md#what-a-suggested-policy-would-change)).

Each list shows ten entries and then `and <n> more`, or says `None.` When the Overview found no NetworkPolicy enforcer, the section starts with `netatlas found no NetworkPolicy enforcer in this cluster: this policy may do nothing.` Where Cilium enforces no policy, in policy enforcement mode never or in audit mode, it starts with `Not enforced: Cilium's policy enforcement mode is never.` or `Not enforced: Cilium is in audit mode.` Where netatlas may not read the NetworkPolicies, or a Cilium kind in a cluster that serves Cilium's kinds, the line that says so stands in place of the lists, for example `Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it.`

## When it is not offered

netatlas offers a suggestion for review once Kubescape's record of the workload has ended, from the containers' start or late. Otherwise the page gives the reason in place of the editor, and shows the policy's YAML under it when Kubescape gave one:

- `Kubescape is still learning this workload, until about <time>. A policy made now would refuse every call it has not seen yet.`
- For containers Kubescape did not record, the sentences of [The state of the record](connections.md#the-state-of-the-record).
- `Kubescape has no record of this workload. It records a container a few minutes after it sees it start, and skips the workloads it is told to ignore.`
- `Kubescape did not return a suggestion for this workload.`
- `netatlas may not read the policies Kubescape suggests here.` The read access needs `generatednetworkpolicies` ([Grant the access again](findings.md#grant-the-access-again)).
- `Kubescape is not answering.`
- `netatlas cannot read Kubescape's suggestion: <reason>.`

When netatlas cannot read the cluster's records at all, the page says why in the words of [When the map can draw nothing](connections.md#when-the-map-can-draw-nothing), with the commands that grant the access again where its role may not read them.

## Create it

The editor works in create mode:

- **Name.** The field holds the name Kubescape gives the policy, `<kind>-<name>` with the kind in lower case, for example `deployment-client`. A name Kubernetes would refuse gets `Use lower case letters, digits, '-' and '.', starting and ending with a letter or digit, at most 253 characters.` A name netatlas already sees a NetworkPolicy of in that namespace gets `A NetworkPolicy named <name> exists in <namespace>: choose another name, or open it.`
- **Review and create.** The YAML pane says `New policy, not created`. The review is headed `Create NetworkPolicy <name> in <namespace>`, and shows the mesh's warnings first, then what the create does and where a token of your own goes, then the policy as lines it adds:

  `This creates a new policy. It changes no policy that exists. If a policy named <name> is created in <namespace> before you apply, Kubernetes refuses this one and nothing changes.`

  `netatlas sends it to the cluster <cluster> in one request and keeps no copy of it. A token of your own is used for that request only and is not kept.`

  `Your token goes to <server>.` ([Apply](editing.md#apply) gives the line's other forms.)
- **Create policy** opens the panel that sends the policy. In mode `writer`, **Create with netatlas's account** sends it with netatlas's own account, and **Create with my own token** with the token you paste; in mode `viewer` only the token is offered. The editor then says `Created <name> in <namespace>.`, as a link to the new policy's editor.
- **Copy YAML** copies the draft instead and says `Copied. Paste it into a file in git.`

Create policy is offered as Apply is: only on a page the browser counts as secure, HTTPS or `localhost` and `127.0.0.1` through port-forward, only while netatlas can reach the cluster, and only for a name Kubernetes takes ([Apply](editing.md#apply)).

### What Create refuses

The create writes nothing, keeps your draft and says why when:

- netatlas's account may not create there: one of the sentences of [Where netatlas's account does not write](editing.md#where-netatlass-account-does-not-write).
- The token may not create the policy: `Your token may not create NetworkPolicies in <namespace>. It needs the verb create on networkpolicies there.`
- The name is taken: `A NetworkPolicy named <name> already exists in <namespace>. Nothing was changed. Choose another name, or open that policy.` netatlas never turns a create into a replace.
- The namespace is gone: `There is no namespace named <namespace> in <cluster>. Nothing was created.`
- Kubernetes does not accept the token: `Kubernetes did not accept this token. Check that it is for <cluster> and has not expired.`
- Kubernetes refuses the policy for another reason: `Kubernetes refused the change:` followed by Kubernetes' own message.
- netatlas cannot reach the cluster: `netatlas cannot reach this cluster now, so it cannot apply. Copy YAML still works.`

When the cluster does not answer within 10 seconds, the editor says `The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version.`

## The token

A token may create the policy when its Role allows `create` on `networkpolicies` in the workload's namespace. [e2e/manifests/create-access.yaml](../e2e/manifests/create-access.yaml) has an example, `policy-creator`:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: policy-creator
  namespace: traffic
rules:
  - apiGroups: [networking.k8s.io]
    resources: [networkpolicies]
    verbs: [create]
```

[Get a token](editing.md#get-a-token) says how to get one for it.

## What to know before you create one

- **Your token travels to netatlas in a request body.** netatlas offers Create policy only over HTTPS or `localhost`, but its server does not check. Use a short-lived token, such as one from `kubectl create token <account> --duration 15m`.
- **netatlas cannot narrow your token.** For that one request, netatlas's server holds every right the token's subject has. Give the token a subject whose Role holds only `create` on `networkpolicies`, as `policy-creator` does, or `get` and `update` too where it also applies changes.
- **A suggestion is created as Kubescape wrote it.** It may refuse calls Kubescape did not see while it learned the workload, 24 hours by default with netatlas's chart. Its DNS rule opens UDP 53 only, though DNS answers too large for UDP use TCP 53. It may have no rule for istiod, which a sidecar needs. netatlas warns of each, but never turns Create policy off: read What would change, and edit the draft before you create it.
- **Nothing in the cluster marks the policy as made through netatlas.** Who created it is recorded only in the API server's audit log, under the token's identity. netatlas's own log line for the create names the cluster, the namespace, the policy and Kubernetes' answer, and no person. Where you need to know who created a policy, keep the API server's audit log.
- **A create that times out may have been made.** Trying it again then answers that the name is taken. Reload the Policies view, and look for the policy before you try again.
