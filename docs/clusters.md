# Clusters

netatlas reads the cluster it runs in from the start. You add each other cluster on the page, or list it in the chart's `clusters` value, which says how netatlas logs in to it. netatlas checks the list when it starts and refuses one that breaks a rule below, naming the cluster and the rule.

## Add a cluster on the page

In writer and viewer mode you add a cluster from the page: Add cluster on the overview, which opens `/clusters/add`. While netatlas reads only the cluster it runs in, the overview opens with `Add a cluster: paste a kubeconfig for it. netatlas uses it once and keeps only its own access.` and the same button. netatlas uses the kubeconfig you paste for that one request, to make its own account in the cluster and a token of that account. It keeps only that token, in the Secret `<release>-clusters`, and forgets the paste. The cluster shows up without a restart. With `login.type: proxy` and `login.proxy.writers` set, only the people in that list may add a cluster, set one up again or remove one, and the overview shows the others none of those controls ([Identity proxy](identity-proxy.md#who-may-change-things-with-netatlass-account)).

netatlas's token in a cluster added on the page lasts at most a day, and netatlas renews it at least every hour, with the token itself, so it never needs the paste again. `addedClusters.tokenMinutes` sets how long the token lasts ([Values](install.md#values)). A netatlas stopped for longer than that finds the token expired, and the cluster then needs to be set up again ([Set it up again](#set-it-up-again)).

netatlas reads the Istio of a cluster added on the page with the defaults: the root namespace `istio-system`, the trust domain `cluster.local` and the cluster domain `cluster.local`. It shows no traffic, because the Traffic page needs a Prometheus ([Connect netatlas to Prometheus](traffic.md#connect-netatlas-to-prometheus)), unless your values list the cluster under the same name with `login.type: added` and its Prometheus ([Its Prometheus and Istio settings](#its-prometheus-and-istio-settings)).

### What to paste

Print the cluster's kubeconfig with its credential written in it:

```sh
kubectl config view --minify --flatten --context <context>
```

Paste it into the form with a name for the cluster: a DNS label, lower case letters, digits and `-`, at most 63 characters, that no other cluster uses. The page sends it only over https, or on http://localhost through kubectl port-forward, and otherwise says `netatlas takes a kubeconfig only over https, or on http://localhost through kubectl port-forward.`

The kubeconfig of an EKS or a GKE cluster runs a program to sign in, which netatlas cannot run. Fill the token box too, with a token from the same identity: on EKS, which prints one good for 15 minutes, and on GKE:

```sh
aws eks get-token --cluster-name <name> --region <region> --query status.token --output text
gcloud auth print-access-token
```

On another cluster whose kubeconfig runs a program, a token of a ServiceAccount that holds the rights below works the same way: `kubectl create token <account> --namespace <namespace> --duration 15m`. With a token in the box, netatlas ignores the program and reads only the server and the CA from the kubeconfig. For a cluster whose access an access release installed, the box takes a token of netatlas's own account, and netatlas then makes no object there ([Access mode](access-mode.md#add-it-on-the-page-with-a-token-of-netatlass-account)).

netatlas reads these fields of the current context and no others: its cluster's `server` and `certificate-authority-data`, and its user's `token`, or `client-certificate-data` with `client-key-data`. The server must be an `https://` address with no user, password, query or fragment. netatlas refuses, and names the field and never its value, a kubeconfig that names a file (`token-file`, `certificate-authority`, `client-certificate`, `client-key`), has no `certificate-authority-data`, or sets a field it would drop (`insecure-skip-tls-verify`, `proxy-url`, `tls-server-name`, `username`, `password`, `as`, `as-groups`, `as-uid`, `as-user-extra`). It never connects to a loopback or a metadata address, and checks the address again at every connection, so a name that later resolves to one is refused too. Any other https address its pod can reach is allowed, an internal service included: a person who may add clusters can make netatlas connect to one, and learns only the HTTP status each step answered, or the reason it got none.

### The rights the pasted kubeconfig needs

Cluster-admin is the easy choice. At the least, the identity behind the kubeconfig needs:

- every rule of the roles netatlas makes, because Kubernetes lets you create a role, and bind it, only when you hold what it grants, or hold `escalate` and `bind`: the reader's rules cluster-wide, which [The role](traffic.md#the-role) lists, get, list and watch on EndpointSlices among them; the writer's in writer mode, create and update on NetworkPolicies; the renew Role's, `create` on `serviceaccounts/token` for the ServiceAccount `netatlas` in `netatlas-access`, which also makes netatlas's first token; and the log Role's, `get` on `pods/log` in Kubescape's namespace.
- `get` on the Namespace `kube-system`, which netatlas reads first, and on Kubescape's namespace, which it looks for before it makes the log Role, and `create` on `selfsubjectreviews`, with which netatlas asks who the pasted login is.
- `create` on namespaces, serviceaccounts, roles, rolebindings, clusterroles and clusterrolebindings. Kubernetes cannot limit `create` by name, so this is cluster-wide.
- `get` and `update` on the ServiceAccount `netatlas`, the Role and RoleBinding `netatlas-renew`, the Role and RoleBinding `netatlas-logs`, and the clusterroles and clusterrolebindings `netatlas-reader` and `netatlas-writer`.
- `get` on the Secret `netatlas-token` in `netatlas-access`, and `delete` on it when an earlier setup made it ([What netatlas makes in the cluster](#what-netatlas-makes-in-the-cluster)).
- `delete` on the clusterrole and the clusterrolebinding `netatlas-writer` in viewer mode. Beside an access release, `delete` on them and on the Role and RoleBinding `netatlas-renew` where an earlier setup made them.

A kubeconfig that lacks one answers `setup failed: the pasted kubeconfig may not <verb> <kind> <name> in <cluster>. Paste one with cluster-admin, or the rights docs/clusters.md lists.`

### What netatlas makes in the cluster

Each object carries the label `app.kubernetes.io/managed-by=netatlas-setup` and the annotation `netatlas.dev/set-up-by: <release>.<namespace>`, which names the netatlas that made it:

- The Namespace `netatlas-access`, only when it is missing. A Namespace that exists is used as it is and is never labelled.
- The ServiceAccount `netatlas`, and no token Secret: netatlas asks the cluster for tokens of that ServiceAccount that expire.
- The Role and RoleBinding `netatlas-renew` in `netatlas-access`: `create` on `serviceaccounts/token` for the ServiceAccount `netatlas` alone, so that account can make new tokens of itself and of no other account. netatlas renews its token with them.
- The ClusterRole and ClusterRoleBinding `netatlas-reader`: get, list and watch on what netatlas shows, on the EndpointSlices that name the pods each Service sends calls to, and on Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, list on Kubescape's rules and rule bindings, and never Secrets. The four RBAC kinds are for [Access](access.md#the-role).
- The Role and RoleBinding `netatlas-logs` in Kubescape's namespace (`kubescape-operator.ksNamespace`, `kubescape` unless you set another): `get` on `pods/log` there and nowhere else, so that netatlas reads the log of Kubescape's node agent ([Alerts](alerts.md#the-role)). netatlas makes them only when that namespace exists. Where it does not, the page says `<cluster> has no namespace <namespace>, so netatlas may not read the logs of Kubescape's node agent there. Once Kubescape runs in <namespace>, set <cluster> up again.`
- In writer mode, the ClusterRole and ClusterRoleBinding `netatlas-writer`: create and update on NetworkPolicies, in every namespace, and no delete. In viewer mode netatlas deletes them when they carry its label, as an earlier writer setup left them.

Every binding names the ServiceAccount only. netatlas reads the cluster with a token of that ServiceAccount. An access release of the chart binds the reader and writer roles to the group `netatlas.dev:netatlas` too, which a setup from the page does not.

In a cluster where an access release made the ServiceAccount `netatlas`, the release owns netatlas's objects, and a setup from a pasted kubeconfig makes none of them. It uses what the release made. It deletes what an earlier setup made there, each binding before its role, with a line such as `delete ClusterRoleBinding netatlas-writer: 200`, so that the release's upgrade never meets an object it does not own: Helm refuses to take one over. In writer mode, where netatlas's account may not update NetworkPolicies, as without `access.writer`, the setup says `upgrade the access release in <cluster> with --set access.writer=true, so that netatlas may apply NetworkPolicies there with its own account` beside the steps, and sets the cluster up.

netatlas changes no object it did not make. It updates one that carries its label, or deletes it beside an access release. It uses as it is one that an access release of the chart made, and says `upgrade the access release in <cluster>` beside the steps when that one lacks a rule this release needs. For a ServiceAccount `netatlas` that carries both its label and the label `helm.sh/chart` of an access release, it stops before it changes or deletes anything: `setup failed: ServiceAccount netatlas in <cluster> carries both a setup's label app.kubernetes.io/managed-by=netatlas-setup and an access release's label helm.sh/chart, so netatlas cannot tell which of them made it. Remove the label of the one that did not make it.` For any other object of the same name it stops: `setup failed: <kind> <name> in <cluster> was not made by netatlas. Delete it, or list this cluster in values with a login you made.`

A Secret `netatlas-token` that an earlier release made in `netatlas-access` holds a token of netatlas's account with no expiry. The setup reads only its metadata, so that token never reaches netatlas. One that an earlier setup made, with netatlas's label, it deletes, which ends that token, and the page shows `delete Secret netatlas-token in netatlas-access: 200`. One that an access release made stays until you upgrade that release, and the setup says `upgrade the access release in <cluster>`. For any other Secret of that name the setup stops with the sentence above, because it could hold such a token too.

### What the page shows

The page shows each step as it happens, as `<action> <kind> <name>: <HTTP status>`, then `set up`, or `setup failed: <reason>`. A setup that creates everything shows:

```
get Namespace kube-system: 200
create SelfSubjectReview for the pasted login: 201
create Namespace netatlas-access: 201
create ServiceAccount netatlas in netatlas-access: 201
create Role netatlas-renew in netatlas-access: 201
create RoleBinding netatlas-renew in netatlas-access: 201
create ClusterRole netatlas-reader: 201
create ClusterRoleBinding netatlas-reader: 201
create ClusterRole netatlas-writer: 201
create ClusterRoleBinding netatlas-writer: 201
get Secret netatlas-token in netatlas-access: 404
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

A step shows `use` in place of `create` for an object netatlas uses as it is, and `update` for one it updates. After the objects, netatlas asks the cluster for a token of its account, for `addedClusters.tokenMinutes`. It then asks the cluster as its new account who it is, which must be `system:serviceaccount:netatlas-access:netatlas`, and what it may do, cluster-wide: list pods; not get, list or watch Secrets; make tokens of itself in `netatlas-access`, and of no other account; and update NetworkPolicies in writer mode and not in viewer mode. A setup takes at most 60 seconds. The first answer that is wrong stops it:

- `setup failed: the API server's answer in <cluster> held no token.`
- `setup failed: <cluster> gave netatlas a token with no expiry time, or one that has already expired.`
- `setup failed: netatlas's token in <cluster> belongs to another account.`
- `setup failed: netatlas's account in <cluster> may not list pods (checked cluster-wide).`
- `setup failed: netatlas's account in <cluster> may read Secrets through another binding (checked cluster-wide); netatlas will not use it.`
- `setup failed: netatlas's account in <cluster> may not make its own token (checked in netatlas-access).` Beside an access release older than 0.6.0: `setup failed: netatlas's account in <cluster> may not make its own token: upgrade the access release in <cluster>.`
- `setup failed: netatlas's account in <cluster> may make tokens of other accounts through another binding (checked cluster-wide); netatlas will not use it.`
- In writer mode, `setup failed: netatlas's account in <cluster> may not update networkpolicies (checked cluster-wide).` Beside an access release the setup goes on instead, with the note [What netatlas makes in the cluster](#what-netatlas-makes-in-the-cluster) gives.
- In viewer mode, `setup failed: netatlas's account in <cluster> may still change NetworkPolicies through another binding.`

A cluster may give a token for less time than netatlas asked. The setup goes on with that time, and says so in a line among the steps: `<cluster> gave netatlas a token for <time>, not <time>: a netatlas stopped for longer than that needs <cluster> set up again.`

Other results the page shows before or instead of a setup:

- `setup failed: the kubeconfig runs a program (<command>) for its credential, which netatlas cannot run. Paste a token from it in the token box, or a kubeconfig with a token or a client certificate.` The `<command>` is the base name of the program, never its arguments.
- `setup failed: the kubeconfig signs in through an auth provider (<name>), which netatlas does not use. Paste a token from it in the token box, or a kubeconfig with a token or a client certificate.` The `<name>` is the provider's name, `oidc` for example.
- `setup failed: <server> is a loopback or metadata address, which netatlas never connects to.`
- `setup failed: netatlas cannot reach <server> from its pod: <reason>.`
- `setup failed: this is netatlas's own cluster, which netatlas reads as <name>.`
- `<cluster> is being set up.`, when that name is already in a setup, and also when you remove it while that setup runs, and `netatlas sets up two clusters at a time. Try again when one is done.`
- `netatlas is starting. Try again in a moment.` While netatlas starts, before it has read its cluster list, a setup answers 503 with `{"status":"starting","message":"netatlas is starting. Try again in a moment."}` and sends nothing to the cluster.
- `netatlas already reads a cluster named <name> from its values. Only a values entry with clusters[].login.type: added can be added on the page.`

Once a cluster is set up, its row on the overview says `Connecting` until netatlas has read it, and then shows its counts. A cluster whose record names a server netatlas refuses to connect to shows `Unreachable since` and the reason from the start, not `Connecting`. A cluster that stops answering shows `Unreachable since` and the reason, as any cluster does ([A cluster netatlas cannot reach](#a-cluster-netatlas-cannot-reach)).

### Set it up again

A cluster's row has Set it up again when a banner on its pages asks for it, which opens the same form with the name filled in. Set it up again with a pasted kubeconfig for the same server, or, where an access release installed netatlas's access, its kubeconfig with a token of netatlas's account ([Access mode](access-mode.md#add-it-on-the-page-with-a-token-of-netatlass-account)). A setup from a pasted kubeconfig updates the objects that carry netatlas's label, or deletes them beside an access release, and every setup makes a new token. With `login.proxy.writers` set, only the people in it are offered it. These banners ask for it:

- `netatlas's access in <cluster> was set up by netatlas <version>, and this release needs other rules. Set it up again: paste a kubeconfig for <cluster>.` netatlas goes on reading the cluster with the access it has.
- In viewer mode, `netatlas's account in <name> may still change NetworkPolicies, from an earlier writer setup. Use your own kubectl context for <name> in place of <cluster>. Set it up again with a pasted kubeconfig, or run: kubectl --context <cluster> delete clusterrolebinding,clusterrole netatlas-writer` Here `<name>` stands for the cluster's name in netatlas, and the page prints `<cluster>` as it is, for you to replace with your own kubectl context.
- `netatlas's token in <cluster> expired while netatlas was stopped. Set it up again: paste a kubeconfig for <cluster>.` netatlas was stopped for longer than its token lasts, so it sends nothing to the cluster, and the row says `Unreachable since` with `netatlas's token in <cluster> expired at <YYYY-MM-DD HH:MM> UTC, while netatlas was stopped`.
- `Set it up again: paste a kubeconfig for <cluster>. Until then netatlas does not read <cluster>.` An earlier release kept the cluster with a token that has no expiry, which this release does not use, and the row says `Unreachable since` with `netatlas <version> set up <cluster> with a token that has no expiry, which this release does not use`.

Two more banners come from a renewal that fails while netatlas runs. netatlas tries again after 1, 2, 4 and 8 minutes, then every 15 minutes, until the token expires:

- `netatlas could not renew its token in <cluster>: <reason>. The token stops working at <YYYY-MM-DD HH:MM> UTC. Set it up again: paste a kubeconfig for <cluster>.` It goes once a renewal succeeds. A renewal that gets no answer at all shows no banner, because the row already says the cluster does not answer.
- `netatlas's token in <cluster> expired at <YYYY-MM-DD HH:MM> UTC: netatlas could not renew it (<reason>). Set it up again: paste a kubeconfig for <cluster>.`

Their row has Set it up again too, for as long as the banner shows.

A paste for another server than the one the cluster was set up for is refused: `<cluster> is set up for <host>. Remove it first to set it up with another server.`

netatlas leaves out a record of `<release>-clusters` that it cannot read, such as one written by hand, and logs `cluster {"event":"record-unreadable","cluster":"<name>"}`, which names the key and holds nothing of its text. The cluster then shows only when your values list it with `login.type: added`, as not added yet.

### Remove a cluster

Remove, on the row of a cluster added on the page, asks first, because it stops netatlas reading the cluster for everyone who is signed in. With `login.proxy.writers` set, only the people in it are offered Remove. netatlas then forgets the cluster. What it made there stays until someone with admin there runs the commands the page prints, and the same commands are in the notes of the install. The page prints `<cluster>` after `--context`, with the sentence `Use your own kubectl context for <name> in place of <cluster>.` above them, because netatlas's name for a cluster is not necessarily the name of your kubectl context for it. A cluster listed in your values is removed from the values.

netatlas's token there stops working within a day, but whoever holds a working copy can make new ones before it expires, until the account is gone, so run those commands.

Before `helm uninstall`, list the clusters added on the page. `helm uninstall` removes `<release>-login` and `<release>-clusters` with the release, but leaves what netatlas made in each of those clusters, where netatlas's account stays until the commands below remove it:

```sh
kubectl -n netatlas get secret netatlas-clusters -o go-template='{{range $k, $v := .data}}{{$k}}{{"\n"}}{{end}}'
```

Then, for each cluster, someone with admin there runs:

```sh
kubectl --context <cluster> -n netatlas-access delete serviceaccount,role,rolebinding,secret -l app.kubernetes.io/managed-by=netatlas-setup
kubectl --context <cluster> -n kubescape delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup
kubectl --context <cluster> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup
# Last, and only when no Helm release is left there (helm --kube-context <cluster> -n netatlas-access list prints none):
kubectl --context <cluster> delete namespace -l app.kubernetes.io/managed-by=netatlas-setup
```

The second names Kubescape's namespace, `kubescape` unless `kubescape-operator.ksNamespace` is another. They remove only what carries the label, so an access release there, a Namespace that existed before, and its records stay. The first also deletes a token Secret `netatlas-token` that an earlier release's setup made. Two netatlas installs that added one cluster share its objects, and these commands remove the access of both. So does one netatlas that added one cluster under two names: removing one name and running these commands ends the other name's access too.

A cluster you added on the page and later listed in your values under the same name with a login other than `added` keeps its record in `<release>-clusters`, with its token. netatlas ignores the record and reads the cluster as the values say. It writes `cluster {"event":"record-ignored","cluster":"<name>"}` once at start, and the page cannot remove the cluster, because the values list it. To drop the record, delete its key from the Secret. If the values read the cluster with another login than netatlas's account there, also run the commands above in that cluster: the record's token is no longer renewed, but a working copy of it can make new ones until they remove the account:

```sh
kubectl -n netatlas patch secret netatlas-clusters --type json -p '[{"op":"remove","path":"/data/<name>"}]'
```

### End every token of a cluster

Set it up again makes a new token, and does not end the ones made before. To end every token of netatlas's account in one cluster, a copy that someone renewed included, delete the account: the API server accepts a token only while a ServiceAccount of its name and UID exists, and one made again has a new UID. A setup from a pasted kubeconfig labels the ServiceAccount `app.kubernetes.io/managed-by=netatlas-setup`, and an access release labels it `app.kubernetes.io/managed-by=Helm`.

When a setup from a pasted kubeconfig made it:

```sh
kubectl --context <cluster> -n netatlas-access delete serviceaccount netatlas
```

Every token of the account stops working at once, netatlas's own too, and the cluster's pages say `the API server did not accept netatlas's login`. Then press Add cluster, and give the cluster's name and a kubeconfig with cluster-admin for the same server, or the rights [The rights the pasted kubeconfig needs](#the-rights-the-pasted-kubeconfig-needs) lists: the setup makes the ServiceAccount again, and a new token. To stop reading the cluster instead, press Remove and run the commands it shows.

When an access release made it:

```sh
helm uninstall netatlas --kube-context <cluster-to-read> --namespace netatlas-access
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true
kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration 10m
```

The uninstall deletes the ServiceAccount with the release, so every token of it stops working at once, and the install makes it again. Helm refuses to install over an object that a setup from a pasted kubeconfig made beside the release before 0.6.1, with `exists and cannot be imported into the current release`. Where one is left, set the cluster up again with a pasted kubeconfig before the uninstall, which deletes it ([What an earlier setup left](access-mode.md#what-an-earlier-setup-left)). Keep `--set access.writer=true` where a netatlas in mode writer should apply NetworkPolicies in that cluster with its own account; leave it out where none should. Give the install the release's other values: [Upgrading](install.md#upgrading) shows how to keep them, and that an uninstall removes Kubescape with the release. Then press Add cluster on netatlas's page, and give the cluster's name, its kubeconfig, and in the token box the token the last command printed.

### Its Prometheus and Istio settings

To give a cluster added on the page a Prometheus, other Istio settings or a cluster domain, list it in the `clusters` value under the same name with `login.type: added`:

```yaml
clusters:
  - name: local
    login:
      type: inCluster
  - name: lab
    login:
      type: added
    prometheus:
      url: http://prometheus.lab.example.com:9090
    istio:
      rootNamespace: istio-system
```

The entry takes `name`, `login.type`, and `istio`, `prometheus` and `clusterDomain` as any entry does ([Fields](#fields)). It takes no `server`, CA or token: adding the cluster on the page gives netatlas those, and netatlas renews the token. The chart refuses an entry that has them, with `cluster "<name>" has clusters[].login.type added, so it takes no server, caData, secretName or token: adding it on the page gives netatlas those`, and so does netatlas at start, with `registry: cluster "<name>" has clusters[].login.type added, so it takes no server, CA or token: they come from adding it on the page`.

Until you add it, its row says `Unreachable since` with `<cluster> has not been added on the page yet`, and has Add it, which opens the form with the name filled in. Its pages say `Add <cluster> on the page: paste a kubeconfig for it. Its values give its Prometheus and Istio settings; the paste gives netatlas its access there.` Add it with a kubeconfig as above, or with a token of netatlas's account where an access release installed its access. netatlas then reads it with the values' settings, without a restart. A cluster you added on the page before you listed it joins its entry when netatlas starts again, as `helm upgrade` makes it do.

Remove on its row stops netatlas reading it and forgets its token, as for any cluster added on the page, and the row goes back to waiting to be added. Remove the entry from your values to stop listing it.

## Fields

A cluster you list in your values instead of adding it on the page is one entry of `clusters`. Each entry has these fields:

- `name`: how netatlas shows the cluster, and the cluster's part of each address in the app. It is 1 to 63 lowercase letters, digits or dashes, and each name appears once.
- `server`: the cluster's API server, starting with `https://`. Every cluster but an `inCluster` or an `added` one needs it.
- `caData`: the API server's CA, as base64 PEM. A `token` cluster may leave it out and use the `ca.crt` of its Secret instead; an `eks` cluster needs it.
- `login.type`: how netatlas logs in:
  - `inCluster`: the cluster netatlas runs in, read with its own ServiceAccount. At most one cluster uses it, and it takes no `server` and no CA.
  - `token`: a ServiceAccount token kept in a Secret beside netatlas. `login.secretName` names the Secret, which holds `token` and `ca.crt`.
  - `eks`: the pod's AWS role signs the token `aws eks get-token` makes. `login.clusterName` is the EKS cluster's name and `login.region` its AWS region ([EKS](eks.md)).
  - `added`: a cluster added on the page under this name. Adding it there gives its server, CA and token, so the entry takes none of them, and netatlas reads it once it is added ([Its Prometheus and Istio settings](#its-prometheus-and-istio-settings)).
- `istio.rootNamespace` and `istio.trustDomain`: only when the cluster's Istio uses other values than `istio-system` and `cluster.local`. netatlas reads Istio's mesh config from the ConfigMap `istio` in the namespace istiod runs in, which it takes to be the root namespace. It must be a namespace name, a DNS label: netatlas refuses another value at start with `registry: cluster "<name>" istio rootNamespace "<value>" is not a namespace name`.
- `clusterDomain`: the DNS domain the cluster's service hosts end in, only when it is not `cluster.local`. netatlas uses it to tell calls to the cluster's own services (`<service>.<namespace>.svc.<domain>`) from calls that leave the cluster. It must be a DNS name.
- `prometheus`: the Prometheus that holds the cluster's Istio metrics, which the Traffic and Outbound pages need for the calls they measure. A cluster without it shows no traffic. Its fields (`url`, `auth`, `caData` and `clusterLabel`) are in [Connect netatlas to Prometheus](traffic.md#connect-netatlas-to-prometheus).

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
  - name: staging
    login:
      type: added
    prometheus:
      url: http://prometheus.staging.example.com:9090
```

## A cluster read with a token

netatlas reads a `token` cluster with a token you make and keep in a Secret beside netatlas, and renews nothing. When the token expires, the cluster's pages say `the API server did not accept netatlas's login` until the Secret holds a new one. netatlas reads the token file again a minute after its last read, so it takes a new token without a restart once Kubernetes has updated the mounted file. To have netatlas make and renew the token itself, and still give the cluster a Prometheus, add the cluster on the page and list it with `login.type: added` instead ([Its Prometheus and Istio settings](#its-prometheus-and-istio-settings)).

The token is one of the ServiceAccount `netatlas`, which netatlas's chart installs in access mode in the namespace `netatlas-access` ([Access mode](access-mode.md)). Its ClusterRole is the one the chart gives netatlas in access mode: get, list and watch on what netatlas shows, Roles and bindings included, and never Secrets ([The role](traffic.md#the-role) lists what it grants, Kubescape's results, the connections it saw and the NetworkPolicies it suggests among it).

1. Install netatlas's chart in access mode in the cluster to read. The chart binds the role to the ServiceAccount and to the group `netatlas.dev:netatlas` ([What to know before you install it](access-mode.md#what-to-know-before-you-install-it)):

   ```sh
   helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access
   ```

2. Make a token of that ServiceAccount and keep it in a Secret beside netatlas, in the cluster where netatlas runs, under the key `token`. `--duration` says how long it lasts, and the cluster may give it less. The token goes through a file, which the last command deletes, and is never printed:

   ```sh
   kubectl --context <netatlas-cluster> create namespace netatlas --dry-run=client -o yaml | kubectl --context <netatlas-cluster> apply -f -
   kubectl --context <cluster-to-read> -n netatlas-access create token netatlas --duration <time> > ./token.txt
   kubectl --context <netatlas-cluster> --namespace netatlas create secret generic netatlas-<name> --from-file=token=./token.txt
   rm ./token.txt
   ```

3. Name that Secret in the cluster's entry, as `login.secretName: netatlas-<name>`, with the cluster's `server`, and its CA as `caData`: the `certificate-authority-data` of its kubeconfig. Then install or upgrade the chart.

A Secret of type `kubernetes.io/service-account-token` holds a token with no expiry. netatlas's chart no longer makes one, and a token that expires is the safer choice.

The token must be made of visible ASCII characters only: no space, no control character and no other character inside it. netatlas does not send a token that holds one, and raises the error `the token file holds a character an Authorization header cannot carry`, which names neither the token nor the file. The cluster's page then gives the reason `netatlas's token file holds a character an Authorization header cannot carry`, and the log says `netatlas: cluster <name>: the token file holds a character an Authorization header cannot carry`, once, until a check of the cluster passes. A token file that goes bad while netatlas is reading the cluster gives two log lines for the one cause ([What netatlas does not do yet](todo.md)).

## Keeping netatlas's tokens safe

A token of netatlas's account reads its cluster from wherever that cluster's API server can be reached, until it expires. These are the risks that come with it, and what to do about each:

1. netatlas's token in each cluster added on the page expires at most a day after netatlas made it, and netatlas makes a new one at least every hour. A copy that nobody uses stops working within a day. Whoever holds a working token can make new ones before it expires, and keeps that access until you delete netatlas's ServiceAccount in that cluster ([End every token of a cluster](#end-every-token-of-a-cluster)). A token you make for a `token` cluster lasts as long as you made it for.

2. Whoever may get, list or watch Secrets, create pods, or create `serviceaccounts/token` in `netatlas-access` can get the same access: give those rights there to no one. Kubernetes explains why in [Listing secrets](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#listing-secrets), [Workload creation](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#workload-creation) and [Token request](https://kubernetes.io/docs/concepts/security/rbac-good-practices/#token-request).

3. A token of netatlas's account reads every Pod, ReplicaSet, DaemonSet and Job in every namespace, so a secret written as a literal value in a pod spec can be read with it: keep such values in Secrets. It also reads Kubescape's container profiles, which keep the commands a container ran with their arguments, so a secret passed as an argument can be read too: pass it in a file or a Secret. And it reads the log of every pod in Kubescape's namespace, which holds each command line the node agent flagged in an alert, so the same holds there.

4. netatlas's own namespace holds the working token of each cluster added on the page, in `<release>-clusters`, and the Secrets of the `token` clusters, so whoever may read Secrets there can read every cluster netatlas reads, and keep that access by renewing those tokens: give that right there only to those who run netatlas. A copy of `<release>-clusters` in a backup stops working within a day, unless someone renewed its tokens.

5. With Kubescape on, Kubescape's accounts `kubescape` and `operator` can read every Secret of the cluster Kubescape runs in, by Kubescape's default, which netatlas's chart keeps. In the cluster netatlas runs in, that includes `<release>-clusters`, the Secrets of the `token` clusters and netatlas's password; in a cluster netatlas reads, netatlas keeps no Secret for them to read. A value of Kubescape's chart takes that read away, at a cost to Kubescape's results that a measurement found; [Kubescape and Secrets](kubescape.md#kubescape-and-secrets) gives the value, the cost, and the access Kubescape's node agent keeps either way.

6. An upgrade can widen what an existing token reads: a later release binds new rules to the same ServiceAccount, and every token of it reads with them (0.4.0 adds `containerprofiles` and `generatednetworkpolicies`). Read the release notes' access changes before `helm upgrade`.

7. The chart is not signed, so whoever can push to `oci://ghcr.io/kitecorp/charts` decides the access that access mode installs. `--version` names a tag, which keeps a later release out but not the same version pushed again, and `helm template` and `helm install` each download the chart, so the copy you read and the copy you install can differ. Download it once, into an empty folder, read the roles and bindings it renders, and install that copy:

   ```sh
   helm pull oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --untar
   helm template netatlas ./netatlas --namespace netatlas-access --set mode=access
   helm install netatlas ./netatlas --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access
   ```

## A cluster netatlas cannot reach

Each cluster is read on its own, so one that stops answering stops nothing else. netatlas checks every cluster every 15 seconds. When a check fails, the overview's row for that cluster says `Unreachable since` the time it stopped answering and why, for example that the API server stopped answering, then `Showing data from` how long ago, with the workloads and policies it read last. The cluster's map, policy, Traffic and Outbound pages, and its part of the policy list, show the same line above the last data. Every page counts that age from the same moment: the last time netatlas held the cluster's state. A cluster that answers while netatlas is reading it again, after an outage or after a list failed, shows `reading` with the age of its data instead of a fresh time. Apply is not offered for it, and Copy YAML still works. netatlas tries again after 5 seconds, then waits twice as long each time, up to 5 minutes, and the pages change by themselves once it answers.

## A kind netatlas may not read

When a cluster's API server refuses to let netatlas list a kind, netatlas says so instead of reading it as empty. The overview shows `cannot read` in the counts that need it, and a policy count says what it read and which kind it could not, for example `2 · cannot read AuthorizationPolicies`; the cards above it name the clusters they leave out. The map, the Traffic page, the Outbound page, the policy list and a policy's page say, for example, `Cannot read NetworkPolicies: netatlas's role does not allow it.` The map and the Traffic page name the kinds their verdicts rest on: Namespaces, Pods, ReplicaSets, Jobs, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars. They name Services, Gateways, GatewayClasses and EndpointSlices too, in that order, but only in a cluster with a pod in ambient mode or a policy attached by `targetRef` or `targetRefs`, because only there can a waypoint decide a call. Outbound rests on none of the four and does not name them. A workload is never called open, and never said to have no policy, while netatlas cannot read the policies that might select it. The Traffic map and Outbound state no verdict about what the policies allow, refuse or select that rests on NetworkPolicies, AuthorizationPolicies, Sidecars or ServiceEntries that netatlas may not read: they say `depends: netatlas's role may not read <kind>` instead ([What "depends" means](outbound.md#what-depends-means)). The traffic map then draws no dotted line for a pair the policies allow and nobody called, because the kind it may not read could refuse any pair, and Outbound says `No destination outside the cluster.` only when it could read every kind it rests on.

The promise covers those four kinds and no others. Without Services, Gateways or GatewayClasses, netatlas cannot tell which waypoint takes the calls to a workload, and it says so instead of leaving the waypoint out: the workload's panel says `netatlas cannot tell whether a waypoint decides calls to it: netatlas's role may not read Services.` (or `... Gateways`, `... GatewayClasses`), an edge between two workloads in ambient mode says `depends: netatlas's role may not read Gateways`, and a policy attached by `targetRef` says `Not evaluated: netatlas's role may not read Gateways.` A cluster that serves the Gateway API without version `v1` gets the same, with the reason `the cluster serves the Gateway API without version v1, which netatlas reads`. A cluster that serves no Gateway API has no waypoint, so nothing says that netatlas cannot tell, and a policy attached by `targetRef` reads `Enforced nowhere: this cluster has no Gateway API, so it has no waypoint or Gateway to apply it.` Without EndpointSlices, netatlas cannot tell which Services send calls to a pod, because a Service's EndpointSlice may name a pod of any namespace, or give a pod's address without naming the pod. So in a cluster with a pod in ambient mode or a policy attached by `targetRef` or `targetRefs`, no pair into a workload from a pod in ambient mode is refused for certain, and an edge between two workloads in ambient mode says `depends: netatlas's role may not read EndpointSlices`, whether or not the cluster serves the Gateway API. Where it does, the panel of each workload says `netatlas cannot tell whether a waypoint decides calls to it: netatlas's role may not read EndpointSlices.` Without ServiceEntries, any entry may select a pod and send calls to it straight or through a waypoint, and any entry's addresses may cover a pod's address: in a cluster with a pod in ambient mode or a policy attached by `targetRef` or `targetRefs`, no pair into a workload from a caller in the mesh is refused for certain, and an edge between two workloads in ambient mode says `depends: netatlas's role may not read ServiceEntries`, whether or not the cluster serves the Gateway API. Where it does, the panel of each workload says `netatlas cannot tell whether a waypoint decides calls to it: netatlas's role may not read ServiceEntries.` The reader role of an access release, or of a cluster added on the page, that an earlier release made lacks EndpointSlices until that access release is upgraded or that cluster is set up again. Whether a workload is open does not depend on these four kinds, nor on ServiceEntries, because a waypoint never stops a call made straight to a pod ([Ambient mode and waypoints](istio-authorization-policies.md#when-netatlas-cannot-tell)). Without Pods, the traffic view reads every workload its metrics name as `not running now`. Without ReplicaSets or Jobs, netatlas names a pod by its ReplicaSet or Job, not by the Deployment or CronJob that made it, so the Policy map draws the workload under that name. Istio names a Deployment's pod by the Deployment, so without ReplicaSets the traffic view reads the calls of a Deployment's pods as to or from a workload not running now, and the line `Cannot read ReplicaSets: netatlas's role does not allow it.`, which the Policy map prints too, is what says why; what a person sees without Jobs for a CronJob's pods was not traced. A DaemonSet netatlas may not read gets no such line on the Policy map, the Traffic page or the Outbound page, and what it changes there was not traced ([What netatlas does not do yet](todo.md)).

In a cluster that serves Cilium's kinds, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies are policy kinds too. Where netatlas may not read one, the Overview's policy count and its `Cannot read` item, the policy list, a Cilium policy's page, the workload panel and the lines above the Policy map, the Traffic map and Outbound say `Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.`, or the same for CiliumClusterwideNetworkPolicies, and no workload is called open, said to have no policy, or drawn green. The Traffic map and Outbound then read it as they read NetworkPolicies they may not read, and their `depends: netatlas's role may not read <kinds>` names each policy kind it may not read that the line rests on. Cilium's settings, in the ConfigMap `cilium-config`, are read apart. Without them the Overview's enforcer cell says `Cilium, cannot read its settings`, and every verdict a setting could change says netatlas cannot tell ([What netatlas reads](cilium-network-policies.md#what-netatlas-reads)).

The ways into a cluster from outside it rest on other kinds, and netatlas says the same of them. The [Exposure](exposure.md) page and the Ways in column of [Workloads](workloads.md) read Pods, Services, EndpointSlices, Ingresses, IngressClasses, Gateways, GatewayClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes, UDPRoutes, Istio's Gateways and VirtualServices, and ServiceEntries and Namespaces where a way needs them. Where netatlas may not read one, the Exposure page, and the Workloads list above its table, say `Cannot read Ingresses: netatlas's role does not allow it.`, with the kind's name in place of Ingresses, and the Exposure page lists no way of that kind. A route that rests on a Gateway netatlas may not read says `cannot tell: netatlas's role may not read Gateways`, and a count in the Ways in column reads `cannot tell` or `2 or more` where an exact number could be too low, and never `0`. A kind the cluster serves only at a version other than `v1` gets the line `Cannot read HTTPRoutes: the cluster serves them without version v1, which netatlas reads.`, with the kind's name in place of HTTPRoutes. A cluster that serves no Gateway API has no routes, and the page says so: `This cluster serves no Gateway API, so it has no routes.` These kinds change only those two places. The reader role of an access release, or of a cluster added on the page, that an earlier release made lacks Ingresses, IngressClasses, the Gateway API's route kinds, and Istio's Gateways and VirtualServices until that access release is upgraded or that cluster is set up again ([Upgrading](install.md#upgrading) says how).

Kubescape's results, the connections it saw and the NetworkPolicies it suggests are read apart from those kinds, and only where Kubescape is installed. When netatlas may not read them, no verdict above changes, and for the results the Findings page says `netatlas may not read Kubescape's results here` ([When Kubescape cannot be read](findings.md#when-kubescape-cannot-be-read)).
