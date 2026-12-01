# Access mode: the read access in each cluster

netatlas runs in one cluster and reads every cluster you add on the page or list in its values. For a cluster you list, install its Helm chart in access mode there. Access mode installs only the read access netatlas reads that cluster with, and runs no netatlas. [Install](install.md) covers writer and viewer mode, which run netatlas.

A cluster you add on the page needs no access release: netatlas makes the same ServiceAccount, token Secret and ClusterRole itself, from a kubeconfig you paste once ([Add a cluster on the page](clusters.md#add-a-cluster-on-the-page)). Use access mode for a cluster whose access you install yourself instead of pasting a kubeconfig, and for an EKS cluster netatlas reads through IAM.

## What it installs

Access mode installs these objects, with fixed names. The ServiceAccount and the Secret are in the namespace `netatlas-access`, and the ClusterRole and its binding belong to no namespace.

- The ServiceAccount `netatlas`.
- The Secret `netatlas-token`, which Kubernetes fills with a token of that ServiceAccount that does not expire, and the cluster's CA.
- The ClusterRole `netatlas-reader`, which grants get, list and watch on what netatlas watches, and only the verbs it uses on Kubescape's kinds. It cannot read Secrets and cannot change anything ([The role](traffic.md#the-role)).
- The ClusterRoleBinding `netatlas-reader`, which binds that role to the ServiceAccount and to the group `netatlas.dev:netatlas`.

With `--set token.create=false` it installs the same objects without the Secret.

The names are fixed, not the release's, because a later release binds them by name and the docs copy them. The setup from the page uses the same names: it uses an access release's objects as they are, and says `upgrade the access release in <cluster>` when they lack a rule this release needs. With `--set kubescape-operator.enabled=true` the release also installs Kubescape in that cluster ([Kubescape](kubescape.md)).

## What it refuses

The chart stops the install with one of these:

- `access mode installs the ServiceAccount netatlas in the namespace netatlas-access: install it there`
- `access mode installs no netatlas, so it takes no clusters, no ingress and no login: remove them, or set mode: writer`
- `token.create must be true or false`, for example for `--set-string token.create=false`, which would otherwise read as true.
- `mode must be writer, viewer or access, not "<value>"`

## Install it

Install the chart in the cluster to read, in the namespace `netatlas-access`:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access
```

To install Kubescape in that cluster too, add `--set kubescape-operator.enabled=true`.

## Give netatlas the token

The install notes print the command that copies the token beside netatlas. [A cluster read with a token](clusters.md#a-cluster-read-with-a-token) gives it too, with the cluster's entry in netatlas's `clusters` value.

## A cluster read through IAM on EKS

On EKS, netatlas can read a cluster as its pod's IAM role instead of with the token. Install access mode there with `--set token.create=false`, so no token is made, and give the role an access entry that maps it to the group `netatlas.dev:netatlas`. [EKS](eks.md#access-in-each-cluster) gives the command and the access entry.

## Upgrades

A 0.4.0 release, installed with the mode `reader`, cannot be upgraded: its mode name is refused. Keep its values, uninstall it, and install it again with them and `--set mode=access` ([Upgrading](install.md#upgrading) gives the commands), then copy its new token beside netatlas, unless the release has `token.create=false`, which makes none.

Between two 0.5.0 releases, upgrade with `--reset-then-reuse-values`, which keeps the values you set and takes the new release's defaults:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.5.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
```

A later release can bind new rules to the same ServiceAccount, so read its release notes first.

## Uninstall

```sh
helm uninstall netatlas --kube-context <cluster-to-read> --namespace netatlas-access
```

The empty namespace `netatlas-access` stays. The token Secret goes with the release, so the token netatlas holds stops working, and netatlas shows that cluster as unreachable: `the API server did not accept netatlas's login`.

## What to know before you install it

- Whoever a cluster's authenticator puts in the group `netatlas.dev:netatlas` reads what netatlas reads. On EKS that is whoever may create or update the cluster's access entries ([EKS](eks.md#access-in-each-cluster)). On any cluster, it is also whoever may create a group of that name in an identity provider the cluster trusts without a group prefix: through OIDC, structured authentication, a webhook or an authenticating proxy, and on EKS an associated OIDC identity provider. Otherwise, only someone with cluster-admin-level control of the cluster's authentication can put anyone in it.
- Whatever logs in with this role, with the token or through IAM, can read the secrets a pod spec or one of Kubescape's container profiles may hold, though it reads no Secret: [Keeping the reader token safe](clusters.md#keeping-the-reader-token-safe) says what to do, with the token's other risks.
