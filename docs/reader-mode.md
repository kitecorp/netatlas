# Reader mode: the read access in each cluster

netatlas runs in one cluster and reads every cluster you list. In each cluster it reads from outside, install its Helm chart in reader mode. Reader mode installs only the read access netatlas reads that cluster with, and runs no netatlas. [Install](install.md) covers ui mode, which runs netatlas.

## What it installs

Reader mode installs these objects, with fixed names. The ServiceAccount and the Secret are in the namespace `netatlas-access`, and the ClusterRole and its binding belong to no namespace.

- The ServiceAccount `netatlas-reader`.
- The Secret `netatlas-reader-token`, which Kubernetes fills with a token of that ServiceAccount that does not expire, and the cluster's CA.
- The ClusterRole `netatlas-reader`, which grants get, list and watch on what netatlas watches, and only the verbs it uses on Kubescape's kinds. It cannot read Secrets and cannot change anything ([The role](traffic.md#the-role)).
- The ClusterRoleBinding `netatlas-reader`, which binds that role to the ServiceAccount and to the group `netatlas.dev:netatlas`.

With `--set token.create=false` it installs the same objects without the Secret.

The names are fixed, not the release's, because a later release binds them by name and the docs copy them. With `--set kubescape-operator.enabled=true` the release also installs Kubescape in that cluster ([Kubescape](kubescape.md)).

## What it refuses

The chart stops the install with one of these:

- `reader mode installs the ServiceAccount netatlas-reader in the namespace netatlas-access, which a later release binds by that name: install it there`
- `reader mode installs no netatlas, so it takes no clusters and no ingress: remove them, or set mode: ui`
- `token.create must be true or false`, for example for `--set-string token.create=false`, which would otherwise read as true.
- `mode must be ui or reader, not "<value>"`

## Install it

Install the chart in the cluster to read, in the namespace `netatlas-access`:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader
```

To install Kubescape in that cluster too, add `--set kubescape-operator.enabled=true`.

## Give netatlas the token

The install notes print the command that copies the token beside netatlas. [A cluster read with a token](clusters.md#a-cluster-read-with-a-token) gives it too, with the cluster's entry in netatlas's `clusters` value.

## A cluster read through IAM on EKS

On EKS, netatlas can read a cluster as its pod's IAM role instead of with the token. Install reader mode there with `--set token.create=false`, so no token is made, and give the role an access entry that maps it to the group `netatlas.dev:netatlas`. [EKS](eks.md#access-in-each-cluster) gives the command and the access entry.

## Upgrades

Upgrade with `--reset-then-reuse-values`, which keeps the values you set and takes the new release's defaults:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
```

A later release can bind new rules to the same ServiceAccount, so read its release notes first.

## Uninstall

```sh
helm uninstall netatlas --kube-context <cluster-to-read> --namespace netatlas-access
```

The empty namespace `netatlas-access` stays. The token Secret goes with the release, so the token netatlas holds stops working, and netatlas shows that cluster as unreachable: `the API server did not accept netatlas's login`.

## Moving from the reader access file

A cluster set up with [deploy/reader-access.yaml](../deploy/reader-access.yaml) holds objects with the same names, and Helm does not install over them. Delete them with this release's file, install reader mode as above, and copy the new token beside netatlas:

```sh
kubectl --context <cluster-to-read> delete -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.4.0/deploy/reader-access.yaml
```

The file holds the namespace `netatlas-access` too, so the delete removes it with everything in it. netatlas cannot read that cluster from the delete until the new token is copied.

## What to know before you install it

- Whoever a cluster's authenticator puts in the group `netatlas.dev:netatlas` reads what netatlas reads. On EKS that is whoever may create or update the cluster's access entries ([EKS](eks.md#access-in-each-cluster)). On any cluster, it is also whoever may create a group of that name in an identity provider the cluster trusts without a group prefix: through OIDC, structured authentication, a webhook or an authenticating proxy, and on EKS an associated OIDC identity provider. Otherwise, only someone with cluster-admin-level control of the cluster's authentication can put anyone in it.
- Whatever logs in with this role, with the token or through IAM, can read the secrets a pod spec or one of Kubescape's container profiles may hold, though it reads no Secret: [Keeping the reader token safe](clusters.md#keeping-the-reader-token-safe) says what to do, with the token's other risks.
