# Access mode: the read access in each cluster

netatlas runs in one cluster and reads every cluster you add on the page or list in its values. In a cluster netatlas reads, access mode installs the access netatlas reads it with, and with `access.writer` the right to apply NetworkPolicies there. It runs no netatlas. [Install](install.md) covers writer and viewer mode, which run netatlas.

Use it to add a cluster on the page without pasting an admin kubeconfig into netatlas: you install the access with your own rights, then paste on the page the cluster's kubeconfig and a 10-minute token of netatlas's account ([Add it on the page with a token of netatlas's account](#add-it-on-the-page-with-a-token-of-netatlass-account)). A cluster you add with an admin kubeconfig needs no access release, because netatlas then makes the same ServiceAccount and roles itself ([Add a cluster on the page](clusters.md#add-a-cluster-on-the-page)). Access mode is also how netatlas reads an EKS cluster through IAM.

## What it installs

Access mode installs these objects, with fixed names. The ServiceAccount, the Role and its binding are in the namespace `netatlas-access`, and the ClusterRoles and their bindings belong to no namespace.

- The ServiceAccount `netatlas`.
- The Role and RoleBinding `netatlas-renew`, which let that ServiceAccount create tokens of itself and of no other account. netatlas renews its token in this cluster with them. The binding names the ServiceAccount only.
- The ClusterRole `netatlas-reader`, which grants get, list and watch on what netatlas watches, and only the verbs it uses on Kubescape's kinds. It cannot read Secrets and cannot change anything ([The role](traffic.md#the-role)).
- The ClusterRoleBinding `netatlas-reader`, which binds that role to the ServiceAccount and to the group `netatlas.dev:netatlas`.
- With `--set access.writer=true`, the ClusterRole and ClusterRoleBinding `netatlas-writer`: create and update on NetworkPolicies, in every namespace, and no delete, bound to the same two subjects. A netatlas in mode writer then applies NetworkPolicies in this cluster with its own account, as it does in each cluster added on the page.

It makes no token Secret. netatlas's token in this cluster expires at most a day after netatlas made it, and netatlas makes a new one at least every hour. A copy that nobody uses stops working within a day. Whoever holds a working token can make new ones before it expires, and keeps that access until you delete netatlas's ServiceAccount here ([End every token of a cluster](clusters.md#end-every-token-of-a-cluster)).

The names are fixed, not the release's, because a later release binds them by name and the docs copy them. The setup from the page uses the same names: it uses an access release's objects as they are, and says `upgrade the access release in <cluster>` when they lack a rule this release needs. With `--set kubescape-operator.enabled=true` the release also installs Kubescape in that cluster ([Kubescape](kubescape.md)).

## What it refuses

The chart stops the install with one of these:

- `access mode installs the ServiceAccount netatlas in the namespace netatlas-access: install it there`
- `access mode installs no netatlas, so it takes no clusters, no ingress and no login: remove them, or set mode: writer`
- `access.writer must be true or false`, for example for `--set-string access.writer=false`, which would otherwise read as true.
- `mode must be writer, viewer or access, not "<value>"`

netatlas's page stops a setup with a token of netatlas's account when the release lacks what netatlas needs:

- `setup failed: netatlas's account in <cluster> may not make its own token: upgrade the access release in <cluster>.`, for a release older than 0.6.0, which has no Role `netatlas-renew`.
- In mode writer, `setup failed: netatlas's account in <cluster> may not update networkpolicies (checked cluster-wide): upgrade the access release in <cluster> with --set access.writer=true.`
- In mode viewer, `setup failed: netatlas's account in <cluster> may still change NetworkPolicies through another binding.`, for a release with `access.writer=true`.

## Install it

Install the chart in the cluster to read, in the namespace `netatlas-access`:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.6.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true
```

`--set access.writer=true` is for a netatlas in mode writer, the default. Leave it out for a netatlas in mode viewer. To install Kubescape in that cluster too, add `--set kubescape-operator.enabled=true`.

## Add it on the page with a token of netatlas's account

The install notes print these steps too.

1. On netatlas's page, press Add cluster on the Overview, or Add it under the name of a cluster your values list with `clusters[].login.type: added` ([Its Prometheus and Istio settings](clusters.md#its-prometheus-and-istio-settings)).
2. Paste the cluster's kubeconfig ([What to paste](clusters.md#what-to-paste)). In the token box, paste a token of netatlas's account, which this command prints. It lasts 10 minutes, long enough to paste it:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration 10m
   ```

3. Press Set up. With a token in the box, netatlas reads only the server and the CA from the kubeconfig. It makes no object and reads no Secret, because the release made the objects: it makes a token of its own with the pasted one, checks what that token may do, and keeps only its own. The page shows:

   ```
   get Namespace kube-system: 200
   create SelfSubjectReview for the pasted login: 201
   create token of ServiceAccount netatlas in netatlas-access: 201
   create SelfSubjectReview: 201
   create SelfSubjectAccessReview list pods: 201
   create SelfSubjectAccessReview get secrets: 201
   create SelfSubjectAccessReview list secrets: 201
   create SelfSubjectAccessReview watch secrets: 201
   create SelfSubjectAccessReview create serviceaccounts/token netatlas in netatlas-access: 201
   create SelfSubjectAccessReview create serviceaccounts/token: 201
   create SelfSubjectAccessReview update networkpolicies: 201
   patch Secret netatlas-clusters in netatlas: 200
   set up
   ```

netatlas then renews its token as in every cluster added on the page ([Add a cluster on the page](clusters.md#add-a-cluster-on-the-page)). To show the cluster's traffic, list it in netatlas's values with `clusters[].login.type: added` and its Prometheus, before or after you add it.

## A cluster read through IAM on EKS

On EKS, netatlas can read a cluster as its pod's IAM role, with no token. Install access mode there as above, and give the role an access entry that maps it to the group `netatlas.dev:netatlas`; the Role `netatlas-renew` then goes unused. [EKS](eks.md#access-in-each-cluster) gives the command and the access entry.

## Upgrades

A 0.4.0 release, installed with the mode `reader`, cannot be upgraded: its mode name is refused. Keep its values, uninstall it, and install it again with them and `--set mode=access` ([Upgrading](install.md#upgrading) gives the commands). It then makes no token to copy: add the cluster on the page with a token of netatlas's account, or read it with a token of your own making ([A cluster read with a token](clusters.md#a-cluster-read-with-a-token)).

From 0.5.0 on, upgrade with `--reset-then-reuse-values`, which keeps the values you set and takes the new release's defaults:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.6.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
```

Add `--set access.writer=true` to it where a netatlas in mode writer should apply NetworkPolicies in that cluster and no setup from a pasted kubeconfig made the writer role there: a cluster you add on the page with a token of netatlas's account, or one netatlas reads with the pod's AWS role. A setup from a pasted kubeconfig in mode writer makes the ClusterRole and ClusterRoleBinding `netatlas-writer` itself when the release has none, so netatlas may already apply there: leave the flag out. The commands under [When Helm refuses the upgrade](#when-helm-refuses-the-upgrade) show whether a setup made them.

An upgrade from 0.5 adds the Role and RoleBinding `netatlas-renew`, and deletes the Secret `netatlas-token` the release made. That ends the token in it, and every copy of it: a cluster netatlas reads with such a copy, listed with `clusters[].login.type: token`, then needs a token of your own making, or `clusters[].login.type: added` and adding it on the page.

A later release can bind new rules to the same ServiceAccount, so read its release notes first.

### When Helm refuses the upgrade

A setup from a pasted kubeconfig uses the objects an access release made, and makes the ones the release lacks, labelled `app.kubernetes.io/managed-by=netatlas-setup`: in mode writer the ClusterRole and ClusterRoleBinding `netatlas-writer` when the release has no `access.writer`, and the Role and RoleBinding `netatlas-renew` when the release is older than 0.6.0. An upgrade that would add an object of the same name to the release stops at it, because Helm refuses to take over an object that carries no mark of the release. Helm's message starts:

```
Error: UPGRADE FAILED: unable to continue with update: ClusterRole "netatlas-writer" in namespace "" exists and cannot be imported into the current release: invalid ownership metadata; label validation error: key "app.kubernetes.io/managed-by" must equal "Helm": current value is "netatlas-setup"
```

Helm checks this before it changes anything, so the release stays as it was. To upgrade it:

1. List what a setup made in the cluster. The ServiceAccount `netatlas` is the release's, so it is not among them:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access get role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup
   kubectl --context <cluster-to-read> get clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup
   ```

2. Delete them:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup
   kubectl --context <cluster-to-read> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup
   ```

3. Run the upgrade again, with `--set access.writer=true` where you deleted `netatlas-writer` and a netatlas in mode writer applies NetworkPolicies in that cluster.

Until the upgrade is done, netatlas's account there lacks what you deleted. Without `netatlas-writer`, netatlas cannot apply NetworkPolicies there with its own account. Without `netatlas-renew`, it cannot renew its token: a renewal in that time fails, and the cluster's pages show `netatlas could not renew its token in <cluster>: <reason>.` netatlas tries again after 1, 2, 4 and 8 minutes, then every 15 minutes, and the banner goes once a renewal succeeds after the upgrade. The token itself keeps working, because the ServiceAccount stays. Though the banner asks for it, the cluster needs no Set it up again: netatlas's record of it names the rules this release grants, which the upgrade does not change, so no note of the setup follows. Only if the token expires before a renewal succeeds does the cluster need adding again, with Add cluster and the same name ([Set it up again](clusters.md#set-it-up-again)).

## Uninstall

```sh
helm uninstall netatlas --kube-context <cluster-to-read> --namespace netatlas-access
```

The empty namespace `netatlas-access` stays. The ServiceAccount goes with the release, so every token of it stops working at once, netatlas's own included, and netatlas shows that cluster as unreachable: `the API server did not accept netatlas's login`. Uninstalling and installing again is how to end every token of netatlas's account in this cluster ([End every token of a cluster](clusters.md#end-every-token-of-a-cluster)).

## What to know before you install it

- Whoever a cluster's authenticator puts in the group `netatlas.dev:netatlas` reads what netatlas reads, and with `access.writer` changes NetworkPolicies as netatlas may. On EKS that is whoever may create or update the cluster's access entries ([EKS](eks.md#access-in-each-cluster)). On any cluster, it is also whoever may create a group of that name in an identity provider the cluster trusts without a group prefix: through OIDC, structured authentication, a webhook or an authenticating proxy, and on EKS an associated OIDC identity provider. Otherwise, only someone with cluster-admin-level control of the cluster's authentication can put anyone in it.
- Whatever logs in with this role, with a token of netatlas's account or through IAM, can read the secrets a pod spec or one of Kubescape's container profiles may hold, though it reads no Secret: [Keeping netatlas's tokens safe](clusters.md#keeping-netatlass-tokens-safe) says what to do, with the tokens' other risks.
- With `access.writer`, a token of netatlas's account can create and update NetworkPolicies in every namespace of the cluster, `kube-system` included. netatlas's own Apply never writes in the namespaces of `apply.refusedNamespaces`, but that is netatlas's check, not a limit of the role.
