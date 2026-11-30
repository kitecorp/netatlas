# Clusters

The chart's `clusters` value lists every cluster netatlas reads and how it logs in to each. netatlas checks the list when it starts and refuses one that breaks a rule below, naming the cluster and the rule.

## Fields

Each entry of `clusters` has these fields:

- `name`: how netatlas shows the cluster, and the cluster's part of each address in the app. It is 1 to 63 lowercase letters, digits or dashes, and each name appears once.
- `server`: the cluster's API server, starting with `https://`. Every cluster but an `inCluster` one needs it.
- `caData`: the API server's CA, as base64 PEM. A `token` cluster may leave it out and use the `ca.crt` of its Secret instead; an `eks` cluster needs it.
- `login.type`: how netatlas logs in:
  - `inCluster`: the cluster netatlas runs in, read with its own ServiceAccount. At most one cluster uses it, and it takes no `server` and no CA.
  - `token`: a ServiceAccount token kept in a Secret beside netatlas. `login.secretName` names the Secret, which holds `token` and `ca.crt`.
  - `eks`: the pod's AWS role signs the token `aws eks get-token` makes. `login.clusterName` is the EKS cluster's name and `login.region` its AWS region ([EKS](eks.md)).
- `istio.rootNamespace` and `istio.trustDomain`: only when the cluster's Istio uses other values than `istio-system` and `cluster.local`. netatlas reads Istio's mesh config from the ConfigMap `istio` in the namespace istiod runs in, which it takes to be the root namespace. It must be a namespace name, a DNS label: netatlas refuses another value at start with `registry: cluster "<name>" istio rootNamespace "<value>" is not a namespace name`.
- `clusterDomain`: the DNS domain the cluster's service hosts end in, only when it is not `cluster.local`. netatlas uses it to tell calls to the cluster's own services (`<service>.<namespace>.svc.<domain>`) from calls that leave the cluster. It must be a DNS name.
- `prometheus`: the Prometheus that holds the cluster's Istio metrics, which the Traffic page needs for the calls it measures, on the Traffic map and in its Outbound part. A cluster without it shows no traffic. Its fields (`url`, `auth`, `caData` and `clusterLabel`) are in [Connect netatlas to Prometheus](traffic.md#connect-netatlas-to-prometheus).

## One entry for each login

```yaml
clusters:
  - name: here
    login:
      type: inCluster
  - name: lab
    server: https://203.0.113.10:6443
    login:
      type: token
      secretName: netatlas-lab
  - name: prod-eu-1
    server: https://ABCDEF0123456789.gr7.eu-west-1.eks.amazonaws.com
    caData: LS0tLS1CRUdJTi...
    login:
      type: eks
      clusterName: prod-eu-1
      region: eu-west-1
    istio:
      trustDomain: prod.example
```

## A cluster read with a token

netatlas reads a `token` cluster with the ServiceAccount `netatlas-reader`, which netatlas's chart installs in reader mode in the namespace `netatlas-access` ([Reader mode](reader-mode.md)). Its ClusterRole is the one the chart gives netatlas: it only gets, lists and watches, and never reads Secrets ([The role](traffic.md#the-role) lists what it grants, Kubescape's results, the connections it saw and the NetworkPolicies it suggests among it). Its Secret `netatlas-reader-token` holds a token that does not expire and the cluster's CA, which Kubernetes fills in. A cluster you set up before 0.4.0 lacks the rules for the connections Kubescape saw and the NetworkPolicies it suggests until it gets its access again: install reader mode there ([Moving from the reader access file](reader-mode.md#moving-from-the-reader-access-file)), or apply this release's file. One set up before 0.3.0 also lacks the rules for Kubescape's results, and says `netatlas may not read Kubescape's results here` on its Findings page until then ([Grant the access again](findings.md#grant-the-access-again)).

1. Install netatlas's chart in reader mode in the cluster to read, and wait until Kubernetes has filled in the token. The chart binds the role to the ServiceAccount and to the group `netatlas.dev:netatlas` ([What to know before you install it](reader-mode.md#what-to-know-before-you-install-it)):

   ```sh
   helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader
   until [ -n "$(kubectl --context <cluster-to-read> -n netatlas-access get secret netatlas-reader-token -o go-template='{{if .data}}{{if .data.token}}filled{{end}}{{end}}')" ]; do
     sleep 1
   done
   ```

   Where you do not use Helm, apply [deploy/reader-access.yaml](../deploy/reader-access.yaml) as this release's tag holds it, then wait as above. It creates the namespace, the ServiceAccount, the role and the token Secret, and binds the role to the ServiceAccount only:

   ```sh
   kubectl --context <cluster-to-read> apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.4.0/deploy/reader-access.yaml
   ```

2. Copy the token and the CA into a Secret beside netatlas, in the cluster where netatlas runs. The values go from one cluster to the other through a pipe, still in base64, and are never printed:

   ```sh
   kubectl --context <netatlas-cluster> create namespace netatlas --dry-run=client -o yaml | kubectl --context <netatlas-cluster> apply -f -
   kubectl --context <cluster-to-read> -n netatlas-access get secret netatlas-reader-token -o go-template='apiVersion: v1
   kind: Secret
   type: Opaque
   metadata:
     name: netatlas-<name>
     namespace: netatlas
   data:
     token: {{index .data "token"}}
     ca.crt: {{index .data "ca.crt"}}
   ' | kubectl --context <netatlas-cluster> apply -f -
   ```

3. Name that Secret in the cluster's entry, as `login.secretName: netatlas-<name>`, with the cluster's `server`, and install or upgrade the chart.

The token must be made of visible ASCII characters only: no space, no control character and no other character inside it. netatlas does not send a token that holds one, and raises the error `the token file holds a character an Authorization header cannot carry`, which names neither the token nor the file. The cluster's page then gives the reason `netatlas's token file holds a character an Authorization header cannot carry`, and the log says `netatlas: cluster <name>: the token file holds a character an Authorization header cannot carry`, once, until a check of the cluster passes. A token file that goes bad while netatlas is reading the cluster gives two log lines for the one cause ([What netatlas does not do yet](todo.md)).

## Keeping the reader token safe

A reader token reads its cluster from wherever that cluster's API server can be reached, for as long as the token exists. These are the risks that come with it, and what to do about each:

1. The token never expires: it is a ServiceAccount token Secret, which Kubernetes calls a legacy, long-lived credential ([ServiceAccount token Secrets](https://kubernetes.io/docs/concepts/configuration/secret/#serviceaccount-token-secrets)), and `helm uninstall` deletes it. To replace it, delete the Secret and the ServiceAccount, upgrade the release, which makes both again with a new token, and wait for the token as in step 1:

   ```sh
   kubectl --context <cluster-to-read> -n netatlas-access delete secret/netatlas-reader-token serviceaccount/netatlas-reader
   helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values --wait
   ```

   A cluster set up with [deploy/reader-access.yaml](../deploy/reader-access.yaml) has no release to upgrade: delete both, then apply the file again as in step 1, which makes both again with a new token, and wait for the token.

   Then copy it again with step 2. The API server then refuses the old token within seconds: in netatlas's own measurement it still answered right after the upgrade, and was refused 20 seconds later. Deleting the Secret alone does not replace the token: Kubernetes puts the same token in the Secret it makes again. netatlas reads its copied token file again a minute after its last read, so it takes the new one without a restart once Kubernetes has updated the mounted file.

2. Whoever may get, list or watch Secrets, create pods, or create `serviceaccounts/token` in `netatlas-access` can get the same access: give those rights there to no one. Kubernetes explains why in [Listing secrets](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#listing-secrets), [Workload creation](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#workload-creation) and [Token request](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#token-request).

3. The token reads every Pod, ReplicaSet, DaemonSet and Job in every namespace, so a secret written as a literal value in a pod spec can be read with it: keep such values in Secrets. It also reads Kubescape's container profiles, which keep the commands a container ran with their arguments, so a secret passed as an argument can be read too: pass it in a file or a Secret.

4. netatlas's own namespace holds a copy of every read cluster's token (step 2's Secrets), so whoever may read Secrets there can read every cluster netatlas reads: give that right there only to those who run netatlas.

5. Kubescape's own accounts can read every Secret of the cluster Kubescape runs in, by Kubescape's default, which netatlas's chart keeps: in the cluster netatlas runs in that includes every copied token, and in a read cluster the reader token. `kubescape-operator.global.enableClusterWideSecretAccess=false` takes that away ([Kubescape and Secrets](kubescape.md#kubescape-and-secrets)).

6. An upgrade can widen what an existing token reads: a later release binds new rules to the same ServiceAccount, and the token stays the same (0.4.0 adds `containerprofiles` and `generatednetworkpolicies`). Read the release notes' access changes before `helm upgrade`.

7. The chart is not signed, so whoever can push to `oci://ghcr.io/kitecorp/charts` decides the access reader mode installs. `--version` names a tag, which keeps a later release out but not the same version pushed again, and `helm template` and `helm install` each download the chart, so the copy you read and the copy you install can differ. Download it once, into an empty folder, read the roles and bindings it renders, and install that copy:

   ```sh
   helm pull oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --untar
   helm template netatlas ./netatlas --namespace netatlas-access --set mode=reader
   helm install netatlas ./netatlas --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader
   ```

## A cluster netatlas cannot reach

Each cluster is read on its own, so one that stops answering stops nothing else. netatlas checks every cluster every 15 seconds. When a check fails, the overview's row for that cluster says `Unreachable since` the time it stopped answering and why, for example that the API server stopped answering, then `Showing data from` how long ago, with the workloads and policies it read last. The cluster's map, policy and Traffic pages, and its part of the policy list, show the same line above the last data. Every page counts that age from the same moment: the last time netatlas held the cluster's state. A cluster that answers while netatlas is reading it again, after an outage or after a list failed, shows `reading` with the age of its data instead of a fresh time. Apply is not offered for it, and Copy YAML still works. netatlas tries again after 5 seconds, then waits twice as long each time, up to 5 minutes, and the pages change by themselves once it answers.

## A kind netatlas may not read

When a cluster's API server refuses to let netatlas list a kind, netatlas says so instead of reading it as empty. The overview shows `cannot read` in the counts that need it, and a policy count says what it read and which kind it could not, for example `2 · cannot read AuthorizationPolicies`; the cards above it name the clusters they leave out. The map, the Traffic page, the policy list and a policy's page say, for example, `Cannot read NetworkPolicies: netatlas's role does not allow it.` The map and the Traffic page name the kinds their verdicts rest on: Namespaces, Pods, ReplicaSets, Jobs, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars. A workload is never called open, and never said to have no policy, while netatlas cannot read the policies that might select it. The Traffic map and Outbound state no verdict about what the policies allow, refuse or select that rests on NetworkPolicies, AuthorizationPolicies, Sidecars or ServiceEntries that netatlas may not read: they say `depends: netatlas's role may not read <kind>` instead ([What "depends" means](outbound.md#what-depends-means)). The traffic map then draws no dotted line for a pair the policies allow and nobody called, because the kind it may not read could refuse any pair, and Outbound says `No destination outside the cluster.` only when it could read every kind it rests on.

The promise covers those four kinds and no others. Without Pods, the traffic view reads every workload its metrics name as `not running now`. Without ReplicaSets or Jobs, netatlas names a pod by its ReplicaSet or Job, not by the Deployment or CronJob that made it, so the Policy map draws the workload under that name. Istio names a Deployment's pod by the Deployment, so without ReplicaSets the traffic view reads the calls of a Deployment's pods as to or from a workload not running now, and the line `Cannot read ReplicaSets: netatlas's role does not allow it.`, which the Policy map prints too, is what says why; what a person sees without Jobs for a CronJob's pods was not traced. A DaemonSet netatlas may not read gets no such line on the Policy map or the Traffic page, and what it changes there was not traced ([What netatlas does not do yet](todo.md)).

Kubescape's results, the connections it saw and the NetworkPolicies it suggests are read apart from those kinds, and only where Kubescape is installed. When netatlas may not read them, no verdict above changes, and for the results the Findings page says `netatlas may not read Kubescape's results here` ([When Kubescape cannot be read](findings.md#when-kubescape-cannot-be-read)).
