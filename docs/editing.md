# Editing and Apply

The editor changes one NetworkPolicy as a draft in your browser, then shows the change as a line difference before anything is saved. The draft ends in Copy YAML, for the policy's file in git, or in Apply, which writes it to the cluster with netatlas's own account or with your own token. The editor also opens the NetworkPolicy Kubescape suggests for a workload, as a new policy that Create policy creates the same two ways ([Suggested policies](suggested-policies.md)).

## Open the editor

A NetworkPolicy's page is its editor. You reach it from:

- **Policies**, under Network in the views column. It lists the policies of each cluster with their namespace, their kind and how many workloads each covers, and a policy's name opens its page. With All clusters chosen it lists every cluster, one table each. Under each cluster's policies, `Suggested by Kubescape` lists the workloads Kubescape suggests a NetworkPolicy for, and a workload's name opens its suggestion ([Suggested policies](suggested-policies.md)).
- **The Policy map.** Choose a workload, and a policy in the list `Selected by <n> policies` in its panel opens its page.
- **The editor.** `Also covered by` links the other policies that cover the same pods, and the policy picker in the header opens any policy of the cluster.

The name of an Istio AuthorizationPolicy opens its YAML, which you cannot edit ([What netatlas does not edit](istio-authorization-policies.md#what-netatlas-does-not-edit)). So does the name of a CiliumNetworkPolicy or a CiliumClusterwideNetworkPolicy, whose page also lists what netatlas does not evaluate in it ([Cilium policies](cilium-network-policies.md#the-policy-list-and-a-policys-page)).

## The draft

Every edit changes the draft in your browser tab; nothing reaches netatlas or the cluster until you press Copy YAML, Apply with netatlas's account or Apply with my own token. The editor shows the policy as two sides around the pods it covers: who may call in on the left, what they may call on the right. When the editor's box is narrower than 860 pixels, as it is on a phone, or in a small window with the menu open, the sides stack, in the order a call takes: who may call in, the policy's card, then what they may call. The card lists the first five pods the policy covers, and `and <n> more pods` unfolds the rest. What the policy does not cover is a count, for example `Not covered: 3 workloads`, that unfolds into the list of the workloads in the policy's namespace that it covers none of. The count starts folded, and is not shown when the policy covers every workload. A list of more than 12 names has a `Filter` field, which keeps the names that hold what you type, and says `No workload matches.` when none does.

- **Locks.** Each side has a lock. Restricted means only the side's rules may pass; open means anything may. Opening a side keeps its rules on screen, and they apply again once you restrict it.
- **Add rule.** Each side has three boxes: outside the cluster, the policy's own namespace, and across the cluster. A box's Add rule offers what fits there: any address or an address range, every pod or pods with labels, pods in chosen namespaces, and on the out side Kubernetes DNS. A form asks for the labels, the address range and the ports, and says how to write a field that does not parse.
- **Kept as written.** A part the editor cannot draw, such as `matchExpressions`, `except`, a named port or `endPort`, is one row "Kept as written" with its YAML. It goes into the draft unchanged; it can be removed, not edited. Fields netatlas does not know are kept as well.
- **Removing.** Each row can be removed. Removing the last peer of a rule removes the whole rule, because a rule left with no peers would let every caller in.
- **Review and save** shows the draft as a line difference from what the cluster has, with the number of lines changed.
- **Copy YAML** copies the draft's YAML, without the fields the cluster keeps for itself, to paste over the policy's file in git. Use it for a cluster that Argo CD or Flux runs from git, where a change made in the cluster would be put back. When the browser blocks the copy, for example on a page without HTTPS, the editor shows the YAML on its own, selected, to copy by hand.
- **A change in the cluster.** The editor follows the cluster's version while your draft has no changes. When the policy changes in the cluster after you changed the draft, the editor says `This policy changed in the cluster since you started. Your draft is based on the older version.` and offers `Start again from the cluster's version`. Until then the review shows the line difference from the cluster's newer version, so it shows what a copy of your draft would undo there. Discard changes also starts again from the cluster's version.

## Apply

Apply writes the draft to the cluster, and asks how when you press `Apply to cluster`:

- **Apply with netatlas's account** needs no token. The write uses the rights this install gave netatlas: in mode writer, the default, create and update on NetworkPolicies in every namespace, in the cluster netatlas runs in and in each cluster added on the page, and no delete. In an added cluster with an access release, that release gives them, with `access.writer=true` ([Upgrades](access-mode.md#upgrades)). Whoever is signed in may press it. With `login.type: proxy` and `login.proxy.writers` set, only the people in that list may, and the editor offers the others only their own token ([Identity proxy](identity-proxy.md#who-may-change-things-with-netatlass-account)).
- **Apply with my own token** asks for a token for the policy's cluster and writes the draft with it, so Kubernetes decides whether you may change the policy. The token is sent in that one request and is not stored, logged or shown again.

In mode viewer the panel offers only the token. Create policy, for the NetworkPolicy Kubescape suggests, works the same way and asks `Create with netatlas's account` or `Create with my own token`.

Where the panel asks for a token, a line under the field says where it goes: `Your token goes to <server>.` for a cluster in your values, with the address of its API server, and `Your token goes to <server>. <cluster> was added on the page.` for a cluster added on the page. For the cluster netatlas runs in it says `Your token goes to the API server of the cluster netatlas runs in.` Read it before you paste a token: anyone who signs in can remove a cluster added on the page and add another server under its name. Create policy's review shows the same line after what the create does.

Both are offered only on a page the browser counts as secure: HTTPS, or `localhost` and `127.0.0.1` through port-forward. Elsewhere the editor says `Apply needs netatlas to be opened over HTTPS or through kubectl port-forward, so the token is not sent in plain text. Copy YAML still works.`

### Where netatlas's account does not write

netatlas refuses to write with its own account, and says to apply with your own token, in these cases:

- **A refused namespace.** The namespaces of `apply.refusedNamespaces`, `kube-system`, `kube-public`, `kube-node-lease` and `netatlas-access` by default, and any namespace named like the one netatlas is installed in, in every cluster: `netatlas does not apply with its own account in <namespace> (apply.refusedNamespaces). Apply with your own token.` The check is netatlas's own. In Kubernetes the account may write NetworkPolicies in every namespace.
- **Mode viewer.** `This netatlas is installed in mode viewer: Apply takes your own token.`
- **A person not in `login.proxy.writers`**, with `login.type: proxy`: `netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.`
- **A cluster where netatlas's account may not change NetworkPolicies**, for example one listed in your values with a token that holds the reader role only: `netatlas's account may not change NetworkPolicies in <cluster>: it was given read access only. Apply with your own token.`
- **A cluster that does not accept netatlas's own login:** `<cluster> did not accept netatlas's own login. Apply with your own token.`

A write with your own token is never refused for these reasons, since Kubernetes decides what the token may do.

The log records each Apply with the account and the session: `apply {"cluster":...,"namespace":...,"name":...,"status":...,"action":...,"as":...,"session":...}`. The session is the first 8 characters of the sign-in's hash. With the password sign-in netatlas cannot tell the people who signed in apart, because they share one username and password, so the log names no person. With `login.type: proxy` the line names the person in place of the session, `"user":...`, as oauth2-proxy sent the name.

### Get a token

To get a token:

- On EKS: `aws eks get-token --cluster-name <cluster> --region <region> --query status.token --output text`. The editor fills in the cluster's name and region.
- Elsewhere: `kubectl create token <account> --duration 15m`, for a ServiceAccount that may change the policy.

A token may apply when its Role allows get and update on `networkpolicies` in the policy's namespace. [e2e/manifests/apply-access.yaml](../e2e/manifests/apply-access.yaml) has an example, `policy-writer`:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: policy-writer
  namespace: shop
rules:
  - apiGroups: [networking.k8s.io]
    resources: [networkpolicies]
    verbs: [get, update]
```

A token may create a policy when its Role allows `create` on `networkpolicies` in the namespace ([The token](suggested-policies.md#the-token)).

### Your token

- **It travels to netatlas in a request body.** The editor offers Apply and Create policy only over HTTPS or `localhost`, but netatlas's server does not check. Use a short-lived token, such as one from `kubectl create token <account> --duration 15m`.
- **netatlas cannot narrow it.** For that one request, netatlas's server holds every right the token's subject has. Give the token a subject whose Role holds only the verbs the write needs on `networkpolicies`: get and update to apply a change, as `policy-writer` does, and create to create one, as `policy-creator` does.

## What Apply refuses

Apply writes nothing, keeps your draft and says why when:

- The policy changed in the cluster after you opened it: `The policy changed in the cluster after you opened it, so nothing was written. Copy your YAML, then reload to start from the cluster's version.` netatlas never overwrites a newer version.
- netatlas's account may not write there: one of the sentences of [Where netatlas's account does not write](#where-netatlass-account-does-not-write).
- Kubernetes does not accept the token: `Kubernetes did not accept this token. Check that it is for <cluster> and has not expired.`
- Kubernetes refuses the change, for example because the token may not update the policy: `Kubernetes refused the change:` followed by Kubernetes' own message.
- netatlas cannot reach the cluster: `netatlas cannot reach this cluster now, so it cannot apply. Copy YAML still works.` Apply is not offered until the cluster answers again.

Apply gives up after 10 seconds when the cluster does not answer. The change may or may not have reached the cluster by then, so the editor keeps your draft and says `The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version.`

When no answer comes back at all, for example because a port-forward broke during the request, the editor says `netatlas did not answer, so it cannot tell whether the change was applied. Reload to see the cluster's version.`

## What the editor does not do

When both sides are open, the policy blocks nothing. The editor then says `Both sides are open, so this policy blocks nothing. netatlas does not delete policies: remove it with kubectl or from git.` and offers neither Copy YAML nor Apply.

netatlas does not edit [Istio AuthorizationPolicies](istio-authorization-policies.md#what-netatlas-does-not-edit) or [Cilium policies](cilium-network-policies.md#the-policy-list-and-a-policys-page). It creates only a NetworkPolicy Kubescape suggested ([Suggested policies](suggested-policies.md)), and deletes no policy.
