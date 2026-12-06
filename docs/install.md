# Install

netatlas's Helm chart has three modes. In writer mode, the default, it runs netatlas as one pod in the cluster you install it in, behind a sign-in page, and netatlas's own account may apply NetworkPolicies. Viewer mode runs the same pod with an account that changes no NetworkPolicy. In access mode the chart installs, in a cluster netatlas reads, the read access, and the writer role when you turn it on, and runs no netatlas ([Access mode](access-mode.md)). This page lists what the chart creates, its values, how you sign in and how to reach netatlas once it runs.

netatlas runs in your own cluster, needs no account with us and sends nothing to us. Outside your clusters it calls only the Prometheus you name and, for an EKS login through IAM roles for service accounts, AWS STS.

## Chart and image

- Chart: `oci://ghcr.io/kitecorp/charts/netatlas`, version `0.15.0`. It carries Kubescape's chart as a dependency, off by default ([Kubescape](kubescape.md)).
- Image: `ghcr.io/kitecorp/netatlas:0.15.0`, for linux/amd64 and linux/arm64.

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace
```

That command needs no values file. netatlas reads the cluster it runs in from the start, and you add each other cluster on the page ([Add a cluster on the page](clusters.md#add-a-cluster-on-the-page)). A cluster you keep in your values instead is described in [Clusters](clusters.md), and a cluster that takes the chart in access mode in [Access mode](access-mode.md).

The chart is also listed on [Artifact Hub](https://artifacthub.io/packages/helm/netatlas/netatlas).

## Signing in

With `login.type: password`, the default, you sign in as the user `login.username` names, `admin` unless you changed it. The install has one password, so every person who signs in sees every cluster and can apply NetworkPolicies as far as the mode allows ([Editing and Apply](editing.md#apply)). Reach netatlas through `kubectl port-forward` ([Reaching netatlas](#reaching-netatlas)) or over https.

With `login.type: proxy`, people sign in with your identity provider instead: oauth2-proxy runs beside netatlas in its pod, netatlas shows and logs the name of each person and takes no password, and `login.proxy.writers` can name the only people who may change things with netatlas's own account ([Identity proxy](identity-proxy.md)). The rest of this section is about the password sign-in.

When netatlas made the password, this command from the install notes reads it, here for the release `netatlas` in the namespace `netatlas`:

```sh
kubectl -n netatlas get secret netatlas-login -o jsonpath='{.data.password}' | base64 -d
```

`helm get notes netatlas --namespace netatlas` prints the notes again. They never hold the password, only that command.

- **The password.** With `login.password` and `login.existingSecret` both empty, the default, netatlas makes a random password the first time it starts and keeps it in the Secret `<release>-login`. No `helm upgrade` changes it, and a restart keeps it. It needs 15 characters or more, and the chart refuses a shorter `login.password` with `login.password must have at least 15 characters`.
- **A password of your own.** Prefer `login.existingSecret`: the name of a Secret you make in netatlas's namespace, with the key `password`. netatlas reads the password as the Secret's text without a byte order mark at its start and one final line end (`\n` or `\r\n`), and nothing else taken off, so a password saved to a file by a Windows editor, or with a final line end, works as typed, and a space at either end is part of the password. The chart counts `login.password` the same way. `login.password` also works, but Helm keeps it in the Secret `<release>-login-values` and in the release record, a Secret in that namespace that whoever can read Secrets there can read. Setting either on an install that made its own password removes `<release>-login` and the password in it.

  ```sh
  kubectl -n netatlas create secret generic netatlas-password --from-literal=password='<a password of 15 or more characters>'
  helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --reset-then-reuse-values --set login.existingSecret=netatlas-password
  ```

- **Rotating the password.** Change `login.password`, or the Secret `login.existingSecret` names. For a password netatlas made, remove it from its Secret and restart netatlas, which then makes a new one that the command above reads:

  ```sh
  kubectl -n netatlas patch secret netatlas-login --type json -p '[{"op":"remove","path":"/data/password"}]'
  kubectl -n netatlas rollout restart deployment/netatlas
  ```

  A changed password ends every session once netatlas reads it, within a few minutes.
- **Sessions.** A session lasts 12 hours from signing in, with no idle end: using netatlas does not extend it. netatlas keeps at most 100 sessions in its memory and drops the oldest. A restart ends every session, and so does an upgrade that starts a new pod, such as one to a new version.
- **Cookies and ports.** The session is the cookie `netatlas-session`. Browsers do not keep cookies apart by port, so through port-forward your browser sends it to every page on `localhost`, and two installs forwarded at once, on different ports, overwrite each other's cookie: you sign in again when you switch from one to the other.
- **Where signing in works.** The sign-in page sends the password only over https, or on `localhost`, `127.0.0.1` and `[::1]`, and says `Signing in needs https, or http://localhost through kubectl port-forward.` otherwise. If your browser drops the cookie, the page says `Your browser did not keep netatlas's sign-in cookie. Open netatlas on http://localhost, or over https.`
- **Wrong passwords** are slowed down. netatlas checks one password at a time for the whole install and holds the next check for one second after a wrong one, so at most one guess a second is checked. When more than 20 are waiting it answers `Too many sign-in attempts. Try again in a minute.` The log shows a line a minute while sign-ins fail, `sign-in {"wrong":<count>,"refused":<count>}`.
- **The log names no person**, because everyone signs in as the same user. It names each session by the first 8 characters of its hash. With `login.type: proxy` it names the person instead.

If netatlas has no password it may sign in with, it says `netatlas's password in <Secret> is missing or shorter than 15 characters. Set one of 15 or more.`, or `netatlas has no password yet: <reason>. Set login.password or login.existingSecret.`, and nobody signs in until it does.

## What the chart creates

In writer and viewer mode netatlas's own objects are named after the release, so `helm install netatlas` makes `netatlas`, `netatlas-reader` and, in writer mode, `netatlas-writer`. Access mode's objects keep fixed names, `netatlas`, `netatlas-renew`, `netatlas-reader` and `netatlas-writer`, which a later release binds by name.

In writer and viewer mode the chart creates:

- A ServiceAccount, which netatlas reads the cluster it runs in with, patches its two Secrets with, and which carries the AWS role on EKS. Its token is always mounted in netatlas's container, and never in oauth2-proxy's ([What the chart sets and refuses](identity-proxy.md#what-the-chart-sets-and-refuses)).
- A ClusterRole `<release>-reader` and its binding to that ServiceAccount, only when a cluster is read with `login.type: inCluster`, as the default list does: get, list and watch on namespaces, pods, Services, ReplicaSets, DaemonSets, Jobs, EndpointSlices, Ingresses, IngressClasses, Gateways, GatewayClasses, the Gateway API's HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes and UDPRoutes, Istio's Gateways and VirtualServices, NetworkPolicies, AuthorizationPolicies, ServiceEntries, Sidecars, CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies, Roles, ClusterRoles, RoleBindings, ClusterRoleBindings and the two ConfigMaps named `istio` and `cilium-config`, list on Kubescape's two kinds of summaries, get and list on its images' lists of vulnerabilities and its container profiles, get on its full configuration scans and its generated network policies, list on Kubescape's rules and rule bindings, and nothing else ([The role](traffic.md#the-role)).
- A Role `<release>-logs` and its binding to the same ServiceAccount, in Kubescape's namespace (`kubescape-operator.ksNamespace`) and only where the ClusterRole above is made and `alerts.logRole` says so: get on `pods/log` there, so that netatlas reads the log of Kubescape's node agent, and nothing else. It covers the log of every pod in that namespace, though netatlas asks for the node agent's container alone. With `alerts.logRole: auto` the chart makes it when it installs Kubescape, or when Helm finds that namespace in the cluster at the time of the install or the upgrade ([The role](alerts.md#the-role)).
- In writer mode, a ClusterRole `<release>-writer` and its binding to the same ServiceAccount, on the same condition: create and update on NetworkPolicies, and no delete.
- Neither role reads Secrets. In netatlas's own namespace a Role and its binding give the ServiceAccount one more right: `patch` on two Secrets, by name, `<release>-clusters` and, while netatlas makes the password, `<release>-login`. A patch answers with the Secret, so the right also reads those two.
- The Secret `<release>-clusters`, which netatlas fills with one key for each cluster you add on the page, holding netatlas's token there, which netatlas renews. The Secret `<release>-login` holds the password netatlas makes. With `login.password` the chart makes `<release>-login-values` instead, and with `login.existingSecret` or `login.type: proxy` it makes none.
- A ConfigMap holding the cluster list netatlas reads at start, its settings and the rules files. A change to it restarts the pod.
- A Deployment with one replica: the pod renews netatlas's token in each cluster added on the page and writes it to `<release>-clusters`, and a second pod would renew the same tokens and find its writes refused. Scaling it is not supported. The pod runs as a user that is not root, with a root filesystem it cannot write to and no added capabilities. netatlas's image holds no shell and no package manager, so `kubectl exec ... -- sh` and `kubectl cp` (which needs `tar` in the container) do not work; to look around in the pod, use `kubectl debug` with an image of your own. A cluster read with a token gets its Secret mounted in the pod, and so does a Prometheus with `bearer` or `basic` login ([Connect netatlas to Prometheus](traffic.md#connect-netatlas-to-prometheus)).
- With `login.type: proxy`, a second container in the pod, oauth2-proxy, which takes the Service's traffic and signs people in. netatlas then listens on the pod's own address, `127.0.0.1`, and has no port of its own ([What the chart sets and refuses](identity-proxy.md#what-the-chart-sets-and-refuses)).
- The Deployment replaces its pod on an upgrade instead of rolling it, so that two pods never start side by side: a password netatlas makes must be made once, by the first pod that finds none.
- A Service of type ClusterIP on port 80.
- A NetworkPolicy `<release>`, unless `networkPolicy.enabled` is false or the ingress is on ([Who can reach netatlas](#who-can-reach-netatlas)).
- An Ingress, only when `ingress.enabled` is true.

In access mode it creates, in the namespace `netatlas-access`, a ServiceAccount and a Role and its binding that let that ServiceAccount make new tokens of itself, and a ClusterRole and its binding to that ServiceAccount and to the group `netatlas.dev:netatlas`; with `access.writer`, also the writer ClusterRole and its binding to the same two. Where `alerts.logRole` says so, it also creates the Role and RoleBinding `netatlas-logs` in Kubescape's namespace, bound to the same two subjects as the ClusterRole. It makes no token Secret ([What to know before you install it](access-mode.md#what-to-know-before-you-install-it)).

In every mode, with `kubescape-operator.enabled=true`, it also creates the Namespace `kubescape` and installs Kubescape's chart there ([Kubescape](kubescape.md)).

For each cluster you add on the page with no access release, netatlas makes objects in that cluster ([Clusters](clusters.md#what-netatlas-makes-in-the-cluster)).

## Values

| Value | Default | What it does |
|---|---|---|
| `image.repository` | `ghcr.io/kitecorp/netatlas` | The image. |
| `image.tag` | empty | The image tag; empty means the chart's appVersion, `0.15.0`. |
| `image.pullPolicy` | `IfNotPresent` | When the node pulls the image, and with `login.type: proxy` oauth2-proxy's too. With `Never`, both images must already be on the node. |
| `serviceAccount.annotations` | none | Annotations on the ServiceAccount, such as `eks.amazonaws.com/role-arn` ([EKS](eks.md)). |
| `podAnnotations` | none | Annotations on the pod. |
| `mode` | `writer` | `writer` and `viewer` run netatlas, and in `writer` its own account may apply NetworkPolicies in this cluster and in each cluster you add on the page; in an added cluster with an access release, once that release has `access.writer`. `access` installs the read access in a cluster netatlas reads, and with `access.writer` the writer role ([Access mode](access-mode.md)). |
| `login.type` | `password` | How people sign in: `password`, netatlas's sign-in page with the values below, or `proxy`, oauth2-proxy beside netatlas with your identity provider ([Identity proxy](identity-proxy.md)). |
| `login.username` | `admin` | The username of the sign-in page. |
| `login.password` | empty | A password of your own, 15 characters or more. Empty means netatlas makes one. Not with `login.existingSecret`, nor with `login.type: proxy`. |
| `login.existingSecret` | empty | The name of a Secret you make in netatlas's namespace, with the key `password`, 15 characters or more. Not with `login.type: proxy`. |
| `login.proxy.address` | empty | `login.type: proxy` only: the https address people open netatlas on, with no path, or `http://localhost:<port>` for `kubectl port-forward`. Empty means `https://<ingress.host>` while the ingress is on. netatlas answers to its host. |
| `login.proxy.existingSecret` | empty | `login.type: proxy` only, and required there: a Secret you make in netatlas's namespace with the keys `client-id`, `client-secret` and `cookie-secret`, and any other secret a flag needs under the flag's name ([Before you install](identity-proxy.md#before-you-install)). |
| `login.proxy.args` | none | `login.type: proxy` only: oauth2-proxy's flags for your provider and for who may sign in, each one entry `--name=value`. |
| `login.proxy.writers` | none | `login.type: proxy` only: the people who may change things with netatlas's own account, each name exactly as the page shows it after `Signed in as`. Empty means everyone who signs in. |
| `login.proxy.image` | oauth2-proxy's image, pinned by tag and digest | The image of oauth2-proxy, which must carry its digest. |
| `login.proxy.resources` | requests 10m CPU and 32Mi memory, limit 128Mi memory | oauth2-proxy's resources. |
| `networkPolicy.enabled` | `true` | A NetworkPolicy that keeps other pods off netatlas, except a pod that runs in its node's own network, so that `kubectl port-forward` is the way in. Not made while the ingress is on. |
| `allowedHosts` | none | Host names netatlas also answers to, for a proxy in front of it, each a bare host name with no scheme, port or path ([Who can reach netatlas](#who-can-reach-netatlas)). |
| `apply.refusedNamespaces` | `kube-system`, `kube-public`, `kube-node-lease`, `netatlas-access` | Namespaces where netatlas never applies with its own account, in any cluster, each a namespace name. The namespace of the release is added to them ([Apply](editing.md#apply)). |
| `access.writer` | `false` | Access mode only: also installs the ClusterRole and ClusterRoleBinding `netatlas-writer`, so a netatlas in mode writer may apply NetworkPolicies in this cluster with its own account ([Access mode](access-mode.md#what-it-installs)). |
| `addedClusters.tokenMinutes` | `1440` | How long netatlas's token in each cluster added on the page lasts: a whole number of minutes from 10 to 1440. netatlas renews it every hour, or at half its life. |
| `clusters` | one cluster, `local`, read with `login.type: inCluster` | The clusters netatlas reads from its values ([Clusters](clusters.md)). Login type `added` names a cluster added on the page, to give it a Prometheus and Istio settings. A list you give replaces the default, so list `local` again to keep reading the cluster netatlas runs in. Access mode takes none. |
| `ingress.enabled` | `false` | Creates the Ingress. Not in access mode. |
| `ingress.className` | empty | The Ingress class. |
| `ingress.annotations` | none | Annotations on the Ingress. |
| `ingress.host` | empty | The host the Ingress answers, which netatlas answers to while the ingress is on. Required when `ingress.enabled` is true. |
| `ingress.tls.secretName` | empty | The Secret holding the certificate for that host. |
| `resources` | requests 100m CPU and 256Mi memory, limit 512Mi memory | The pod's resources. |
| `alerts.logRole` | `auto` | Whether the chart makes the Role that lets netatlas read the log of Kubescape's node agent in Kubescape's namespace. `auto` makes it when the chart installs Kubescape, or when that namespace is in the cluster at the time of the install or the upgrade. `always` makes it without asking the cluster, which a render with no cluster needs (`helm template`, or a GitOps tool that renders on its own), for a Kubescape installed apart; the namespace must exist when the Role is applied. Any other word fails the render ([The role](alerts.md#the-role)). `kubescape-operator.ksNamespace` must be the name of a namespace in every mode, or the render fails. |
| `krane.customRules` | empty | Krane's `custom-rules.yaml` as text, for example with `--set-file krane.customRules=custom-rules.yaml`: rules the Access page adds, changes or turns off. A YAML map of at most 65,536 bytes ([Custom rules](access.md#custom-rules)). |
| `krane.allowList` | empty | Krane's `whitelist.yaml` as text, for example with `--set-file krane.allowList=allow-list.yaml`: the role, subject and namespace names a rule leaves out. A YAML map of at most 65,536 bytes ([The allow list](access.md#the-allow-list)). |
| `kubescape-operator.enabled` | `false` | Installs Kubescape's chart in the same release, in every mode ([Kubescape](kubescape.md)). |
| the other `kubescape-operator` values | the values netatlas needs | Kubescape's own values, as its chart names them. [The values netatlas's chart sets](kubescape.md#the-values-netatlass-chart-sets) lists each and why. |

## Reaching netatlas

With port-forward, netatlas answers on http://localhost:3000:

```sh
kubectl -n netatlas port-forward svc/netatlas 3000:80
```

With `login.type: proxy` that port-forward reaches oauth2-proxy, and the sign-in comes back to http://localhost:3000 only when `login.proxy.address` is `http://localhost:3000`.

`/api/health` answers 200 and `{"status":"ok"}` once netatlas has read its cluster list, whether or not the clusters answer, so a cluster that is down never restarts the pod. It answers 503 while netatlas starts. It names no cluster: `GET /api/clusters`, signed in, gives each cluster's state. The pod's readiness and liveness probes read it, and it answers for every host name.

## Who can reach netatlas

With the ingress off, and `networkPolicy.enabled` true as it is by default, the chart makes a NetworkPolicy that selects netatlas's pod and has no ingress rule, so no other pod reaches netatlas, except one that runs in its node's own network. Kubernetes admits the pod's own node, so the probes pass, and `kubectl port-forward` still opens the sign-in page. A cluster with no NetworkPolicy enforcer ignores the policy. With the ingress on, the chart makes no policy, because the ingress controller must reach the pod.

netatlas answers only to the host names the chart knows: any IP address, `localhost`, the names of its Service (`<release>`, `<release>.<namespace>.svc` and `<release>.<namespace>.svc.cluster.local`), `ingress.host` while the ingress is on, the host of `login.proxy.address` with `login.type: proxy`, and the names in `allowedHosts`. It answers any other name, `<release>.<namespace>` included, with 421 and `netatlas does not answer to <host>.` Put the host name a proxy in front of netatlas sends in `allowedHosts`, as a bare host name: the chart refuses an entry with a scheme, a port or a path, with `allowedHosts must be host names, without a scheme or a port: <entry>`. A proxy in a pod of its own, rather than this chart's ingress, also needs `--set networkPolicy.enabled=false`, or a NetworkPolicy of yours that admits it, because the chart's policy keeps its pod off netatlas.

With `login.type: proxy`, all of this applies to oauth2-proxy, which holds the pod's one port. netatlas itself listens on `127.0.0.1` inside the pod. Only the pod's own containers reach it there, and so does a port-forward to the pod's port 3000, which passes oauth2-proxy and can send any name ([Identity proxy](identity-proxy.md#what-to-know-before-you-install-it)).

Everyone who signs in sees every cluster's policies, the traffic measured between their workloads and the outside hosts they call, the connections Kubescape saw between them and the NetworkPolicy it suggests for each, and the vulnerabilities and failed controls Kubescape found in each workload, with a list of the open workloads that have a critical or high vulnerability.

Apply and Create policy can also send a Kubernetes token of your own through netatlas to every cluster it reads, even one your own network cannot reach. The token's own rights decide what the cluster lets it do ([Apply](editing.md#apply)).

## The ingress

Signing in, Apply and Create policy send a password or a Kubernetes token from the browser to netatlas, so serve the ingress over TLS: set `ingress.tls.secretName`, or end TLS at a load balancer in front of it. The [editor](editing.md#apply) offers Apply and Create policy only on a page the browser counts as secure, which is HTTPS or `localhost` and `127.0.0.1` through port-forward; on a plain HTTP address it says why and Copy YAML still works. Without a TLS secret the install notes say so.

## What to know before you install it

- **One password opens everything.** With the password sign-in, everyone who signs in can add a cluster on the page and remove one, and sees every cluster. Whoever knows the password, or can read it from the cluster, can change network rules in every cluster netatlas may write in, and so could a flaw in netatlas, because the program that shows the page also holds netatlas's keys to the other clusters. So does whoever can read Secrets, create pods or exec into netatlas's pod in its namespace. What to do: sign people in with your identity provider (`login.type: proxy`), so each signs in as themselves and the log names them, and name in `login.proxy.writers` the only people who may change things with netatlas's own account ([Identity proxy](identity-proxy.md)); or set a password of your own in a Secret (`login.existingSecret`, 15 characters or more). Keep other pods off the page with the default NetworkPolicy or serve it only through an ingress with TLS, keep netatlas in a namespace of its own, and install with `--set mode=viewer` where netatlas's own account should change no NetworkPolicy. Where the editor asks for a token of your own, it says where the token goes, `Your token goes to <server>.`, with `<cluster> was added on the page.` for a cluster added on the page: paste a token only when that is the API server your token is for, because anyone who signs in can remove a cluster added on the page and add another server under its name. For the cluster netatlas runs in the line names no address: `Your token goes to the API server of the cluster netatlas runs in.`
- **With the identity proxy, `pods/portforward` signs in as anyone.** netatlas takes the name oauth2-proxy sends, and a port-forward to netatlas's pod can send one past oauth2-proxy: a writer's, to apply with netatlas's account. What to do: grant `pods/portforward` in netatlas's namespace only to those who run netatlas, as for `pods/exec` and reading Secrets there ([Identity proxy](identity-proxy.md#what-to-know-before-you-install-it)).
- **A copied key works for at most a day, unless its holder renews it.** netatlas keeps its token for each cluster added on the page in `<release>-clusters`. Whoever gets a copy of that Secret, or of a backup of it, reaches every cluster added on the page until those tokens expire, at most a day later, and can make new ones before then, which keeps that access until you delete netatlas's account in that cluster. What to do: keep backups of the Secret as safe as the Secret itself, end every token of a cluster whose copy may have leaked ([End every token of a cluster](clusters.md#end-every-token-of-a-cluster)), and remove from the page a cluster netatlas no longer needs to read.
- **Wrong passwords can keep others out.** A person who can reach the sign-in page can keep everyone else from signing in for as long as they keep sending wrong passwords. People already signed in are not affected. What to do: the default NetworkPolicy keeps other pods off the page, so a port-forward is the way in, and the log line `sign-in {"wrong":<count>,"refused":<count>}` shows it happening.

## Upgrading

A 0.4.0 release cannot be upgraded to 0.5.0 or later: uninstall it, then install the new release. Keep its values first. An install without them reads only the cluster it runs in, so every token cluster, EKS cluster and Prometheus you listed would be gone. `helm uninstall` removes only what the chart made, so the Secrets you copied beside netatlas for the clusters it reads with a token stay.

```sh
helm get values netatlas --namespace netatlas --output yaml > values.yaml
helm uninstall netatlas --namespace netatlas
```

With Kubescape on, the uninstall also removes Kubescape and its records: it scans and learns again after the install, and the containers already running get records that start late ([Kubescape](kubescape.md)) and can get no vulnerability result until they restart ([Why a side has no results](findings.md#why-a-side-has-no-results)). Install once `kubectl get namespace kubescape` answers that it is not found.

From 0.5.0 on, netatlas reads every value of that file as 0.4.0 did except `mode`, whose names changed: 0.4.0's `ui` is now `writer` or `viewer`, and its `reader` is now `access`. A file that sets the mode `ui` stops the install with `mode must be writer, viewer or access, not "ui"`. A file that sets no mode installs the new default, `writer`, where netatlas's own account may apply NetworkPolicies ([Apply](editing.md#apply)). To keep what 0.4.0 did, a netatlas whose own account changes no NetworkPolicy, put `mode: viewer` in the file (in place of the line that sets the mode `ui`, where it has one). Then install:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace netatlas --create-namespace -f values.yaml
```

If you reached 0.4.0 otherwise than through port-forward, read [Who can reach netatlas](#who-can-reach-netatlas) and [The ingress](#the-ingress) first: signing in needs https, and the chart's NetworkPolicy and host names are new. Remove an `image.tag` that names 0.4.0.

The new install has a sign-in page with a password of its own ([Signing in](#signing-in)), and its Deployment replaces its pod on an upgrade, where 0.4.0 rolled it.

An access release in another cluster, 0.4.0's mode `reader`, keeps its values the same way, and `--set mode=access` replaces the mode `reader` that the file sets:

```sh
helm get values netatlas --kube-context <cluster-to-read> --namespace netatlas-access --output yaml > access-values.yaml
helm uninstall netatlas --kube-context <cluster-to-read> --namespace netatlas-access
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace -f access-values.yaml --set mode=access
```

Its ServiceAccount is now named `netatlas`, and the release makes no token Secret, so there is no token to copy. Add that cluster on netatlas's page with a token of netatlas's account, and list it with `clusters[].login.type: added` where it names a Prometheus ([Add it on the page with a token of netatlas's account](access-mode.md#add-it-on-the-page-with-a-token-of-netatlass-account)), or read it with a token of your own making ([A cluster read with a token](clusters.md#a-cluster-read-with-a-token)). A cluster read through IAM on EKS needs neither. With Kubescape on in that release, the uninstall removes Kubescape there too, as above.

From 0.5.0 on, `helm upgrade` keeps the password netatlas made and the records of the clusters you added on the page, because the chart leaves what netatlas fills in those two Secrets as it is. An upgrade that starts a new pod ends every session.

An upgrade from 0.5 to 0.6.0 keeps those records, but 0.6.0 does not read them: they hold tokens with no expiry, which this release does not use. Each such cluster shows `Unreachable since` until you set it up again, and an access release in another cluster needs its own upgrade first. [Upgrading from 0.5](../charts/netatlas/README.md#upgrading-from-05) gives the five steps in order.

An upgrade to 0.11.0 adds rules to the reader role: get, list and watch on Ingresses and IngressClasses, on the Gateway API's HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes and UDPRoutes, and on Istio's Gateways and VirtualServices, which tell the ways into a cluster from outside it ([Exposure](exposure.md)). Until a login has them, the Exposure page and the Workloads list say `Cannot read <kind>: netatlas's role does not allow it.` for each kind it lacks, and no count in the Ways in column reads `0`. Where each role comes from decides how it gets them:

- A role the chart makes, `<release>-reader`, gets them with `helm upgrade` of netatlas's release, with the flags you installed it with and `--reset-then-reuse-values`.
- A cluster read through an access release gets them when that release is upgraded ([Upgrades](access-mode.md#upgrades)).
- A cluster added on the page shows a banner, `netatlas's access in <cluster> was set up by netatlas <version>, and this release needs other rules. Set it up again: paste a kubeconfig for <cluster>.`, and its row has Set it up again. It gets them when you set it up again ([Set it up again](clusters.md#set-it-up-again)). netatlas goes on reading the cluster with the access it has until then.
- A cluster that netatlas reads with a role of your own making needs get, list and watch on those kinds added to that role by hand.

An upgrade to 0.12.0 adds the Alerts page ([Alerts](alerts.md)). It reads Kubescape's rules and rule bindings and the log of Kubescape's node agent, so the reader role gains `list` on `rules` and `runtimerulealertbindings` (API group `kubescape.io`), and a Role in Kubescape's namespace gains `get` on `pods/log`. Until a login has them, the page says what netatlas may not read ([Every state](alerts.md#every-state)). Where each role comes from decides how it gets them:

- Where netatlas runs, `helm upgrade` of netatlas's release, with the flags you installed it with and `--reset-then-reuse-values`, grants the two lists, and makes the Role `<release>-logs` when Kubescape's namespace is in the cluster. With a Kubescape installed after that, upgrade again then.
- Each access release gets them when you upgrade it ([Upgrades](access-mode.md#upgrades)), which makes the Role `netatlas-logs` in Kubescape's namespace when that namespace is in the cluster. With a Kubescape installed after that, upgrade the access release again then.
- A cluster added on the page that netatlas set up itself, from a pasted kubeconfig, has a row that says Set it up again, and the setup makes the Role `netatlas-logs` ([Set it up again](clusters.md#set-it-up-again)). A cluster added on the page beside an access release gets the Role by upgrading that release, and again once Kubescape is installed there: setting it up again makes nothing in it. netatlas goes on reading the cluster with the access it has until then.
- A Kubescape in a namespace other than `kubescape`: set `kubescape-operator.ksNamespace` to it in netatlas's values, in the access release of each cluster that has such a Kubescape too. The value also names the one namespace where netatlas looks for the node agent in every cluster, so a cluster whose Kubescape runs elsewhere shows `Kubescape's node agent does not run in this cluster, so nothing detects threats here.` until it is set. The value must be the name of a namespace: any other value, the empty string among them, fails the render with `kubescape-operator.ksNamespace "<value>" is not a namespace name`.
- A Kubescape installed apart, with the chart rendered without a cluster, with `helm template` or with a GitOps tool that renders on its own: set `alerts.logRole: always`. The default, `auto`, asks the cluster whether Kubescape's namespace exists, and such a render finds none. Where Kubescape is not installed, or `kubescape-operator.enabled` is true, leave the default: `auto` is right there, and `always` makes a Role in a namespace that may not exist. Kubescape's namespace must exist when the Role is applied ([The role](alerts.md#the-role)).
- A role of your own making needs `list` on `rules` and `runtimerulealertbindings` in `kubescape.io` added by hand, and a Role with `get` on `pods/log` in Kubescape's namespace.

Three more things change with 0.12.0. A setup from a pasted kubeconfig now reads Kubescape's namespace, which needs `get` on it, and stops where the pasted login may not read it. Removing a cluster added on the page has one more command, which removes the Role `netatlas-logs` from Kubescape's namespace ([Remove a cluster](clusters.md#remove-a-cluster)). And `kubescape-operator.ksNamespace` now also names where netatlas looks for the node agent in every cluster, as above.

An upgrade to 0.13.0 adds the Access page ([Access](access.md)). It reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, so the reader role gains `get`, `list` and `watch` on `roles`, `clusterroles`, `rolebindings` and `clusterrolebindings` (API group `rbac.authorization.k8s.io`). Until a login has them, the page and a workload's Access tab list nothing there and say what netatlas may not read ([The role](access.md#the-role)). Where each role comes from decides how it gets them:

- Where netatlas runs, `helm upgrade` of netatlas's release, with the flags you installed it with and `--reset-then-reuse-values`, grants them.
- Each access release gets them when you upgrade it ([Upgrades](access-mode.md#upgrades)).
- A cluster added on the page that netatlas set up itself, from a pasted kubeconfig, has a row that says Set it up again, and the setup grants them ([Set it up again](clusters.md#set-it-up-again)). Beside an access release the setup grants nothing and says to upgrade that release.
- The pasted login must now hold `get`, `list` and `watch` on those four kinds itself, or hold `escalate` and `bind`, because Kubernetes lets a login grant only what it holds. An identity built from the rights 0.12.0 listed lacks them, and the setup stops with `setup failed: the pasted kubeconfig may not ...` ([The rights the pasted kubeconfig needs](clusters.md#the-rights-the-pasted-kubeconfig-needs)).
- A role of your own making needs `get`, `list` and `watch` on those four kinds, in `rbac.authorization.k8s.io`, added by hand.

Custom rules and an allow list are optional ([Custom rules and the allow list](access.md#custom-rules-and-the-allow-list)).

The same upgrade turns on runtime detection where netatlas's chart installs Kubescape. The node agent's pods restart, Kubescape's default rules and default rule binding are installed, and the Alerts page then lists what the node agent detects, with each process's arguments shown to everyone who signs in. To keep it off, set `kubescape-operator.capabilities.runtimeDetection` to `disable` and `kubescape-operator.alertCRD.installDefault` to `false`; [Turn runtime detection on](alerts.md#turn-runtime-detection-on) gives the command.

An upgrade to 0.14.0 needs no step. Each browser keeps its own theme, and a browser that has not chosen one opens netatlas in Dark, as before.

An upgrade to 0.15.0 needs no step. netatlas reads the node agents' logs again from their last 24 hours when it starts, as it reads them after any restart.
