# Exposure: the ways into a cluster from outside it

Exposure lists every way into one cluster from outside it that netatlas can read in the cluster's objects: a load balancer, a node port, an external IP, an Ingress, a Gateway API route, an Istio Gateway with its VirtualServices, a host port and host networking. For each way it shows the address, the ports, the hosts and paths, who may connect, and the workloads behind it. It reads what the other pages read. It changes nothing in a cluster and starts no scan.

![The Exposure page of atlas-b: the line saying this cluster serves no Gateway API so it has no routes, the filters, and a table of ways in grouped by kind, from load balancer to host network, each with its address, ports, hosts and paths, who may connect and the workloads behind it, and a note on the Istio route's row that netatlas cannot tell which requests reach a Service because it does not evaluate regular expressions](screenshots/exposure.png)

netatlas does not know whether an address can be reached from the Internet. That depends on the network around the cluster, such as firewalls, security groups, private subnets and VPNs, and netatlas sees none of it. So the page says what an address is, as written, and what the cluster's objects say they open. It never says that something is open to the Internet.

## The page

Choose Exposure in the views column, under Network, after Outbound. The page is at `/exposure/<cluster>`. With All clusters chosen, `/exposure` says `Choose a cluster to see its ways in.` A cluster that netatlas cannot read shows why, as the other pages do.

The page is headed `Exposure`. Under it a line says `The ways into <cluster> from outside it, and the workloads behind each. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.` Then come the notes on the kinds netatlas could not read ([A kind netatlas may not read](#a-kind-netatlas-may-not-read)), the lines about Kubescape's findings ([Kubescape's lines](#kubescapes-lines)), the filters and the table, which is named `Ways in of <cluster>`.

The ways are in groups by kind, in this order: Load balancer, Node port, External IP, Ingress, Gateway route, Istio route, Host port and Host network. A group's row names the kind and how many ways it lists. A kind with no way has no group. Inside a group the ways are in order of namespace, then by the way's name.

### The columns

| Column | What it shows |
|---|---|
| Way in | The object that opens the way, for example `Service shop / web`, `Ingress shop / storefront`, `HTTPRoute edge / invoices on Gateway edge / public` or `VirtualService shop / storefront on Gateway istio-ingress / public`. For a pod it is `Pod <namespace> / <name>`, or, where more than one pod of a workload opens the way, `3 pods of DaemonSet <namespace> / <name>`. |
| Address | Where the way is reached. [The address words](#the-address-words) lists what the cell says. |
| Ports | The ports the way takes, each as `<protocol> <port>`, for example `TCP 443`. `cannot tell` where netatlas cannot tell them. |
| Hosts and paths | The hosts and paths the way routes, one on each line. A way with none says nothing here. |
| Who may connect | Who the object itself lets in. [Who may connect](#who-may-connect) says what that covers. |
| Behind it | The workloads the way leads to, each a link to that workload's Ways in tab, and the notes on where the way leads. A workload netatlas is not sure the way leads to has `, maybe` after its name. |
| Marks | The mark of the workload in the same row: `open` where no policy restricts who may call it ([Open workloads](open-workloads.md)), then its critical and high vulnerabilities, written `<critical> · <high>` as on [Workloads](workloads.md#the-vulnerabilities-and-failed-controls-cells). |

The Exposure page lists every port of the way; a workload's Ways in tab lists each line's own. Where a server of an Istio Gateway is on a port that no load balancer, node port, external IP, host port or host network carries to the pods behind it, its routes are no way in: the way's row keeps their hosts, leaves them and the workloads only they reach out of the lines and out of the workloads behind it, and says in its notes which port nothing leads to. A workload that another line of the same way reaches keeps that line. netatlas does this for the servers of Istio's Gateways alone: for a Gateway API listener or an Ingress it cannot tell which port is carried, so their lines show as a way in.

A way with several workloads behind it has a row for each workload. The way's own cells (Way in, Address, Ports, Hosts and paths and Who may connect) span those rows, and each row holds one workload in Behind it and its mark in Marks, so a mark stays level with its workload however the names wrap. Where the way has notes, they are in a last row of their own under its workloads. A way with one workload, or none, is one row.

### Kubescape's lines

The Marks cells are the Workloads list's own, so the page gives the lines that list gives about Kubescape's findings, under the notes on the kinds netatlas could not read and above the filters. While Kubescape is not answering, a line says `Kubescape is not answering; findings read at <time>.`, and where netatlas may not read Kubescape's results, the commands that grant the access again follow ([While Kubescape is not answering](workloads.md#while-kubescape-is-not-answering)). The page shows no calls Kubescape saw, so it gives no line about them.

### The address words

netatlas resolves no name and reads no route table. It describes an address by the range it falls in, so the words say what kind of address it is and never whether the Internet reaches it.

| The cell says | What it means |
|---|---|
| `<address>, public address` | The address is in none of the ranges below. |
| `<address>, private address` | The address is in 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 or fc00::/7. |
| `<address>, local address` | The address is in 127.0.0.0/8, 0.0.0.0/8, 169.254.0.0/16, ::1, :: or fe80::/10: it never leaves its host or its link. |
| `<name>, a name netatlas does not resolve` | The address is a host name, which is how some load balancers are given. |
| `no address yet` | The object has no address in its status. The load balancer or the controller may not have made one yet. |
| `every node's address, port <n>` | A node port. netatlas reads no Node, so it lists no node address. |
| `the address of each node that runs one of its pods, port <n>` | A node port of a Service whose external traffic policy is Local: a node answers on the node port only where one of the Service's pods runs on it. The words are the same for a host port that more than one pod of a workload declares. |
| `its node's address, port <n>` | A host port of a single pod, reached at the address of the node it runs on. A host network way of a single pod says `its node's address` with no port, and for several pods `the address of each node that runs one of its pods`. |
| `not in use` | The way opens nothing: [When a way opens nothing](#when-a-way-opens-nothing) says why it is listed. |
| `no way in` | A VirtualService's Gateway has no load balancer, node port, external IP, host port or host network that leads to its pods, and no Ingress or Gateway route leads to them either. |
| `cannot tell` | netatlas cannot tell the address, with the reason in the notes. The way may open, so it makes the counts on Workloads uncertain. |

An address of an Istio route reads `<address>, through <the way that reaches the gateway pods>`, for example `203.0.113.7, public address, through Service istio-ingress / istio-ingressgateway`, because a VirtualService has no address of its own: its Gateway's pods are reached by a load balancer, node port, external IP, host port or host network, which the page lists as ways of their own.

### Who may connect

The column names only what the object itself limits:

- A load balancer says `any address`, or the Service's `loadBalancerSourceRanges` followed by `, if the load balancer supports source ranges`. Kubernetes leaves source ranges to the cloud provider's load balancer, and not every one applies them.
- An Istio route says what the way that reaches its gateway pods says, so a route through a load balancer with source ranges lists them. Where netatlas cannot follow the route, the cell says `cannot tell`.
- Every other way says `any address`, because nothing netatlas reads limits who reaches it.

A workload's own policies may admit fewer callers. This column does not read NetworkPolicies, Cilium policies or AuthorizationPolicies. The Marks column says whether the workload behind the way is open, and the [Policy map](policy-map.md) draws what each policy allows.

### When a way opens nothing

A way that opens nothing is listed, with the address `not in use` or `no way in`, no port, no workload, the hosts and paths netatlas read where it read any, and the notes that say why. Its Who may connect cell is empty, because `any address` beside a way that opens nothing would say more than netatlas knows. It is not counted on Workloads. Listing it shows that the object exists and why it does nothing, instead of leaving a reader to wonder why it is missing. A way that netatlas cannot follow is not this: it may open, so it makes the counts on Workloads `cannot tell` or `<n> or more`, and a cell netatlas cannot tell reads `cannot tell`, never empty. The hosts and paths netatlas did read stay.

### The filters

The page has four filters. They are sent in the address (`ns`, `kind`, `open` and `q`), and they behave as the filters of the Workloads list do ([The order, the groups and the filters](workloads.md#the-order-the-groups-and-the-filters)).

- Namespaces: the namespaces of the ways, by the namespace of the object that opens each way.
- Kind of way in: the kinds above. The address takes them as `kind=load-balancer`, `kind=node-port`, `kind=external-ip`, `kind=ingress`, `kind=gateway-route`, `kind=istio-route`, `kind=host-port` and `kind=host-network`.
- Open only: keeps the ways with an open workload behind them, whether or not netatlas is sure the way leads there.
- Search: a part of the way's name, its address, its hosts and paths or the name of a workload behind it, in any case.

After a filter changes, and once the filters have not changed for a second, a screen reader hears how many ways in are left, for example `1 way in matches these filters.` The count reads `or more`, for example `3 or more ways in match these filters.`, while a kind netatlas could not read may hold more ways. With no way left, it hears `0 or more ways in match these filters.` while a kind could not be read, and otherwise the sentence the table shows. It hears nothing when the page opens or refreshes by itself.

When the table has no row, it says why. `No way in matches these filters.` means the filters leave out every way. When the cluster has none, the table says `Nothing in <cluster> is opened to outside by a load balancer, a node port, an external IP, an Ingress, a Gateway route, an Istio route, a host port or host networking.` only when netatlas read every kind a way rests on. Otherwise it says `netatlas found no way into <cluster> in what it could read.`, because a kind netatlas could not read may hold a way ([A kind netatlas may not read](#a-kind-netatlas-may-not-read)).

## The kinds of way in

### Load balancer

A Service of type LoadBalancer. netatlas reads its status for the addresses its load balancer was given, its ports, and its `loadBalancerSourceRanges`. The address cell lists each address with its words, or says `no address yet`. The ports are the Service's ports.

### Node port

A Service with a node port. netatlas reads the node ports allocated to its ports, whatever its type. The address cell says `every node's address, port <n>`, or, where the Service's external traffic policy is Local, `the address of each node that runs one of its pods, port <n>`. The ports are the node ports. Where two ports of the Service share a node port, a TCP port and a UDP port for example, the address cell names that node port once and the ports cell lists both.

### External IP

A Service with `externalIPs`. The address cell lists each external IP with its words, and the ports are the Service's ports.

### Ingress

An Ingress of `networking.k8s.io/v1`. The address cell lists the addresses in its status, or says `no address yet`. The ports are `HTTP 80`, and `HTTPS 443` when the Ingress names TLS. [Through an Ingress](#through-an-ingress) says how its hosts and paths are followed.

### Gateway route

An HTTPRoute, GRPCRoute, TLSRoute, TCPRoute or UDPRoute of the Gateway API, one way for each Gateway it names as a parent. The address cell lists the addresses in the Gateway's status, or says `no address yet`. The ports are those of the Gateway's listeners that take the route, as `<protocol> <port>`. [Through a Gateway API route](#through-a-gateway-api-route) says how it is followed.

A route whose parent is a Service, or Istio's ServiceEntry, steers calls made inside the mesh, so it is no way in and is not listed. A route on a waypoint Gateway is not listed either, for the same reason.

### Istio route

A VirtualService bound to an Istio Gateway, one way for each Gateway it names, or an Istio Gateway server that passes TLS through to the host the client names. netatlas reads the Gateway's servers and selector, the gateway pods the selector picks, and the VirtualService's hosts, routes and `exportTo`. [Through an Istio Gateway](#through-an-istio-gateway) says how it is followed. The `mesh` gateway, which names the sidecars, is no way in.

A Gateway of the Gateway API that a VirtualService names is not followed: its way reads `cannot tell`, with the reason.

### Host port

A pod that declares a `hostPort`. One way for each workload whose pods declare one. The address cell says `<address>, <its words>, port <n>` where the pod binds the port to an address other than 0.0.0.0 or ::, for example `203.0.113.5, public address, port 80`. Otherwise it says `its node's address, port <n>`, or `the address of each node that runs one of its pods, port <n>` where more than one pod of the workload declares a host port. Behind it is the workload itself.

### Host network

A pod that runs on its node's own network. One way for each workload with such a pod. The address cell says `its node's address`, or `the address of each node that runs one of its pods` where more than one pod of the workload runs there, and the ports are the pod's declared ports followed by `and any other port it listens on`, or `any port it listens on` where it declares none, because a pod on its node's network listens on its node's addresses on any port it opens. The declared ports of such a pod are host ports by Kubernetes' defaulting, so they are this way's ports and never a Host port way of their own. Behind it is the workload itself.

## How hosts and paths are followed

### Through a Service

An Ingress, a route and a VirtualService all end at a Service, as does a load balancer, a node port and an external IP. netatlas finds the workloads behind a Service from the pods of its namespace that its selector selects, from the pods its EndpointSlices name, in any namespace, and from the pods that hold an address its EndpointSlices give without naming a pod. A workload reached only through an address that pods of more than one workload hold, as pods on the host network do, is not sure. A pod stands for the workload that owns it. A pod that has finished (a Job's, mostly) is not a pod netatlas keeps. It never says that a request gets an answer. These notes say what it knows instead:

| The note says | What it means |
|---|---|
| `no running pod` | No pod netatlas keeps matches the Service, so no workload is behind it. |
| `none of its pods is ready` | The Service has pods, and its EndpointSlices mark every one of them not ready, so requests may fail. netatlas still lists the workload, and says only this. It says nothing of the kind where a pod is reached through an address its EndpointSlices give without naming it, because such an endpoint keeps no readiness netatlas reads. |
| `no workload: Service <namespace> / <name> does not exist` | The way names a Service the cluster does not have. |
| `no workload: Service <namespace> / <name> is an alias of Service <namespace> / <name>, which does not exist` | A Service of type ExternalName names another Service of the cluster, and the cluster has none of that name. |
| `cannot tell: Service <namespace> / <name> is an alias of <host> (type ExternalName), which netatlas does not resolve` | A Service of type ExternalName names a host that is no Service of the cluster, or another alias. The way may lead to any workload. |
| `cannot tell: netatlas's role may not read Services` | The cluster's Services were refused, so the Service may exist. The same sentence with Pods says that kind was refused, and with EndpointSlices too, for a Service that has no selector. |

A Service of type ExternalName whose host is `<name>.<namespace>.svc`, or `<name>.<namespace>.svc.<cluster domain>` (the cluster domain is `cluster.local` unless the cluster's entry sets `clusterDomain`, [Fields](clusters.md#fields)), leads to the workloads of that Service of the cluster, one step. The host is read in any letter case, and a final dot is allowed. A host under another cluster domain is an outside host. netatlas follows no further: an alias of an alias reads like an alias of an outside host, and netatlas resolves no outside host.

Where a way names several Services, the notes of each Service start with its name, for example `Service shop / cart: no running pod`.

### Through an Ingress

netatlas follows `networking.k8s.io/v1` as it defines it: each rule's host and each of its paths to the backend Service, and the default backend for every request no rule takes.

The Hosts and paths cell has one line for each:

- `shop.example.com/cart`, or `any host, /cart` for a rule with no host. A path of type Exact ends with ` (exact)`. A path of type ImplementationSpecific ends with ` (as its controller reads it)`, because Kubernetes leaves its matching to the controller.
- `shop.example.com, any path` for a rule that names a host and no path. The note `cannot tell: its rule for shop.example.com names no path, so its controller decides where requests go` follows, and the way may lead to any workload.
- `any other host or path`, or `any host or path` where there is no rule, for the default backend.

A backend that is no Service (a `resource` backend) says `cannot tell: a backend is <resource>, which is no Service`. Several paths to one Service lead to the same workloads, so each Service is followed once. The notes of a Service are in front of its name, for example `Service shop / cart: no running pod`.

Two notes name the Ingress's class. netatlas says them only when it can read IngressClasses:

- `Its class <class> is no IngressClass of this cluster, so maybe no controller serves it.`
- `It names no class and no IngressClass is the default, so which controller serves it, if any, is up to the controllers.`

These are notes, not a verdict: a controller may serve the Ingress all the same, so the way is never closed for them. netatlas reads the class an Ingress names in `spec.ingressClassName` or the older annotation `kubernetes.io/ingress.class`, and an IngressClass's `ingressclass.kubernetes.io/is-default-class` annotation. It reads no other annotation of an Ingress, so what a controller does with them (a rewrite, a redirect, a check on the caller) is not applied.

### Through a Gateway API route

netatlas follows the Gateway API's `v1` as it defines it. A route is attached to a parent Gateway only where the route's status entry for that parent says Accepted is True. The Gateway's controller writes that status. Where no controller has written it, netatlas does not call the route attached.

The listeners that take a route are those whose `sectionName` and port the route's parent reference names, that take its kind, that admit its namespace (`Same`, `All` or a `Selector` on the namespace's labels), and whose hostname meets the route's hostnames. A listener that names no kinds takes the kinds of its protocol, which the Gateway API says but gives no table for. netatlas uses this one to pick the ports and hosts it shows: HTTP and HTTPS take HTTPRoutes and GRPCRoutes, TLS takes TLSRoutes and TCPRoutes, TCP takes TCPRoutes and UDP takes UDPRoutes. Whether a route is attached never depends on this table, only on the Gateway's status. A listener whose `kinds` is an empty list takes no route of the Gateway API. The hosts shown are the route's hostnames that the listener covers, or the listener's hostname when the route names none. A listener `*.example.com` with a route that names `test.example.com` and `test.example.net` shows only `test.example.com`. A listener `*.example.com` with a route that names `example.com` has no host in common, so it takes none.

The Hosts and paths cell has one line for each host and match:

- An HTTPRoute: `shop.example.com/cart`, `any host, /cart` for a route with no host, ` (exact)` for an exact path, and `, only some requests (method, headers, query parameters)` after a match that holds more than a path, naming what the match holds. A rule with no match takes every request, so it reads `shop.example.com/`. A path that is a regular expression reads `shop.example.com, paths matching a regular expression`.
- A GRPCRoute: `shop.example.com gRPC shop.Cart/Get`, with only the service or only the method where the match names one, and `shop.example.com any gRPC method` for a rule with no method. A service or method that is a regular expression reads `shop.example.com, paths matching a regular expression`.
- A TLSRoute: `shop.example.com (TLS)`.
- A TCPRoute and a UDPRoute match nothing by host or path, so their way has no line here.

A route sends requests to the Services its rules name, each followed as [Through a Service](#through-a-service) says. A rule's `RequestMirror` filter sends a copy of each request to its backend, so the workloads of a mirror are behind the way too, with the note `<Kind> <namespace> / <name>: gets a copy of the requests: the route mirrors them there.` A mirror has no weight. A rule that answers with a redirect still copies its requests to its mirrors. A route that sets `useDefaultGateways` to `All` has a way of its own for the default Gateways, which netatlas does not work out, beside the way of each parent it names.

Where two accepted routes of one kind match the same request on one listener, the Gateway API gives the older route the request, and then the first by namespace and name. Two routes match the same request where the whole match is the same: the host, the path (of an HTTPRoute), the gRPC service and method, the method, the headers and the query parameters. netatlas keeps no header value, query value or regular expression, only a digest that tells whether two are equal, so the page names what a match holds (`headers`) and never the value. The other route's line reads `never used for <host and path>: <Kind> <namespace> / <name> takes it first.` and nothing is behind it for that match. A match that an earlier rule of the same route already takes reads `never used for <host and path>: an earlier rule takes it first.`

### Through an Istio Gateway

netatlas follows Istio 1.32's Gateway and VirtualService. A Gateway configures the gateway pods its selector picks. A pod it picks is a gateway pod for certain only where netatlas sees a proxy in it that runs as a router. A picked pod in which netatlas sees no proxy still gives its ways, with their workloads not sure and the note `cannot tell whether <workload> is a gateway of Istio: Gateway <namespace> / <name> picks its pods by label, and netatlas finds no gateway proxy in them.` A way that reaches a picked pod with a router proxy stays sure. A picked pod whose proxy is a sidecar is no gateway pod.

A VirtualService bound to it takes requests on a Gateway's server when one of the server's hosts and one of the VirtualService's hosts match, either covering the other, in a namespace the server admits (`./host` is the Gateway's own namespace, `<namespace>/host` that namespace, and `*/host` or a bare host every namespace). The host shown is the host as the Gateway serves it: where the two match, the narrower of them, so a server for `*.example.com` with a VirtualService for `shop.example.com` shows `shop.example.com`.

The VirtualService must also be exported to the namespace of the gateway pods, by its own `exportTo` or, where it has none, by the mesh config's `defaultVirtualServiceExportTo`. netatlas decides by that default only where it knows the mesh config of the gateway pods in question. It does not know it where it could not read the ConfigMap `istio`, where a gateway pod runs another Istio revision, or where istiod also reads a second mesh config (`SHARED_MESH_CONFIG`). There a VirtualService, or a delegate, with no `exportTo` is listed with its workloads not sure and the reason, and a Service with no `exportTo` annotation says the same. istiod is the pod labelled `app: istiod` in Istio's root namespace (`istio-system` unless the cluster's `istio.rootNamespace` says otherwise, [Clusters](clusters.md#fields)). A pod labelled so elsewhere is not istiod, and neither its `PILOT_SCOPE_GATEWAY_TO_NAMESPACE` nor its `SHARED_MESH_CONFIG` is used.

Its routes come in three lists, taken by the server's protocol and TLS mode: `http` for HTTP, HTTP2, HTTP_PROXY, GRPC and GRPC-WEB, whatever their letter case, and for HTTPS that ends TLS, `tls` for a server of protocol TLS or HTTPS in the mode PASSTHROUGH, and `tcp` for the rest. A server in the mode `AUTO_PASSTHROUGH` takes no VirtualService.

### The port a Gateway's server listens on

A server's port is not always the port its gateway pods listen on. Where a Gateway picks its pods by label, Istio 1.32 gives a server port that equals the `port` of a Service in front of those pods the target port of that Service port, and the first match wins. A Service labelled `experimental.istio.io/disable-gateway-port-translation` is left out of this. With no such Service port, the pods listen on the server's port. netatlas follows the same, pod by pod: what a pod listens on comes from the Services in front of that pod alone, so a Service in front of one pod never changes the port another is taken to listen on. In front of a pod are only the Services of the pod's own namespace that select it by label. An ExternalName Service, a Service of another namespace and a Service with no selector count for nothing. It reaches the pods through each Service port whose target port is the port they listen on (a named target port by the pods' container port of that name, a port with no target port by the port itself), and through a host port or the host network that carries it.

The Ports cell shows the server's protocol and the port the outside way opens, so a server on port 80 behind a Service port 80 with target port 8080 reads `HTTP 80`. Where two Services in front of the pods give one server port different target ports, which comes first is not known. For an Istio Gateway, netatlas follows each, the workloads are not sure, and the note reads `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: Services <namespace> / <name> and <namespace> / <name> name it with different target ports.` Where one Service gives its pods different numbers, because its target port is a name that its pods give different numbers, the note reads `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: Service <namespace> / <name> names it with a target port that its pods give different numbers.` Where the pods do not all listen on one port in another way, for example one pod is in front of a Service that names the port and another pod is not, the workloads are not sure either, and the note reads `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: the Services in front of its pods do not give all of them the same port.` A way whose server port nothing carries and whose pods do not agree reads `cannot tell` in its address, ports and where it is reached from, where it read `no way in` before.

The Hosts and paths cell has one line for each host and match:

- An `http` route: `shop.example.com/cart`, with ` (exact)` for an exact path, `shop.example.com, paths matching a regular expression` for a regular expression, and `, only some requests (<what is matched>)` after a match on more than a path. What is matched names the conditions, from `headers`, `method`, `authority`, `query parameters`, `scheme`, `without headers` and `letter case`, and never their values.
- A `tls` route: `shop.example.com (TLS)`.
- A `tcp` route: none.

Istio uses the first rule of a VirtualService that matches. A match an earlier rule takes reads `never used for <host and path>: an earlier rule of this VirtualService takes it first.` Two matches are the same where they ask the same of every request, the values of a header, the method, the authority, a query parameter and the scheme, and a regular expression included. netatlas keeps none of those values, only a digest that tells whether two are equal, so a rule that differs from an earlier one only in a value is not `never used`, and the page never shows the value. A delegate's rules are taken into its root's one level deep.

A VirtualService's destination is followed as [Through a Service](#through-a-service) says where its host is a Service's name: in full, `<name>.<namespace>.svc.<cluster domain>` (for example `cart.shop.svc.cluster.local`), or a name with no dot, which is in the namespace of the VirtualService that holds the rule, so in a delegate's own namespace for a delegate's rule. Where a route has more than one destination, a weight of 0 sends no request, and the way says so. A host that is no Service is looked up among the cluster's ServiceEntries, which netatlas does not follow to a workload.

A route's `mirror` and the destination of each entry of its `mirrors` get a copy of each request, so the workloads they lead to are behind the way too, with the note `<Service>: gets a copy of the requests: the route mirrors them there.` A mirror has no weight.

Two VirtualServices on one Gateway that meet in a host the Gateway serves, with the same match or with one that takes every request, leave Istio's order undefined. Each row's note names its own host and path, and the other VirtualService by namespace and name.

### What reaches the gateway pods from outside

Istio's gateway pods are reached by a load balancer, node port, external IP, host port or host network, which the page lists as ways of their own. Where none of those carries a server's port but an Ingress or a Gateway API route leads to the gateway pods, the gateway is behind a second proxy, and netatlas does not follow a request through a second proxy. The Istio way is then open, its Address, Ports and Who may connect read `cannot tell`, its workloads are not sure, and the note reads `cannot tell whether requests reach Gateway <namespace> / <name> from outside: <the Ingress or route> leads to its pods, and netatlas does not follow a request through a second proxy.` With more than one, the note names them joined and says `lead`. Where a way netatlas follows reaches the gateway pods, the Istio way stays sure whatever else leads to them.

A server in the mode `AUTO_PASSTHROUGH` passes TLS through to the host the client names. It is a way of its own, named `Gateway <namespace> / <name>, port <n>`, with no VirtualService.

The ports of an Istio route are those the outside way opens to the gateway pods, each as the server's protocol and that port, and Who may connect is that of the same way. A route netatlas cannot follow, such as one whose gateway pods or Services it may not read, keeps the host and path lines it read, as the Gateway serves them where it read the Gateway and as the VirtualService writes them where it did not, and says `cannot tell` in Ports and Who may connect.

### A route too large to follow one by one

A route can combine its hosts and its matches into more pairs than a page should work through on every read of the cluster. netatlas follows a route one pair at a time up to 1000 pairs. For an HTTPRoute or a GRPCRoute a pair is a host of a listener that takes the route with a match of one of its rules, where a rule with no match counts one. For a VirtualService it is one of its hosts with a match of one of its `http`, `tls` or `tcp` rules, and a rule that delegates counts its own matches times its delegate's.

A Gateway API route with more pairs is shown whole. Its Hosts and paths cell lists its hosts as served, with no paths (`any host` for a route and listener that name none). The workloads of all its backends and of its mirrors are behind it, none sure (a backend with weight 0, and the backends of a rule that answers with a redirect, send nothing and are left out), and its notes hold one line: `cannot tell which of its rules are used: it combines <n> hosts and matches, more than netatlas follows one by one (1000).` Another route that shares a host with it on the same listener gets, for that host, `cannot tell whether <Kind> <namespace> / <name> takes <host> first: it has more hosts and matches than netatlas follows one by one.` Where every host and match a rule of that route takes is shared so, the workloads of the rule are not sure.

A VirtualService with more pairs is followed in a coarser way, up to a second bound. netatlas follows each of its rules on each server of the Gateway that takes its kind of route (`http`, `tls` or `tcp`), with no path. It counts each match once for every server that serves at least one of the VirtualService's hosts, takes that kind of route, and does not redirect to HTTPS. A server on a port nothing carries counts too, because netatlas has not weighed the ports when it counts. It follows the VirtualService this way up to 1000 of them. A workload is then behind a host only where a rule that leads to it fits a server that serves the host. A rule fits a server where one of its matches names no port or that server's port and names no Gateway or this one, and a rule with no match fits every server. The Hosts and paths cell lists the hosts as served, with no paths. The workloads of a `tcp` rule are behind no host: their line with no host is at the address and ports of the server the rule is on. No workload is sure, because netatlas did not work out which rule takes a request, and the notes hold `cannot tell which of its rules are used: it combines <n> hosts and matches, more than netatlas follows one by one (1000).` Another VirtualService that shares a host with it on the same Gateway gets `cannot tell whether VirtualService <namespace> / <name> takes <host> first: it has more hosts and matches than netatlas follows one by one.`

With more than 1000 matches and servers, netatlas shows the VirtualService whole, as it shows a Gateway API route: every workload of all its destinations and mirrors is behind every host it serves, none sure, and a second note follows the first: `cannot tell which of its hosts lead to which workload: it combines <m> matches and servers, more than netatlas follows workload by workload (1000).` In both ways a server on a port nothing carries gives no line, and a host that only such servers serve leads to no workload ([The port a Gateway's server listens on](#the-port-a-gateways-server-listens-on)). A destination whose host is no Service still needs the cluster's ServiceEntries, so in both ways the notes keep what a refusal of them says (`cannot tell: <host> is no Service, and netatlas's role may not read ServiceEntries`, one note for each such host), and the page keeps its line `Cannot read ServiceEntries: netatlas's role does not allow it.` with its commands. The other notes on a destination are left out.

## When netatlas cannot tell

A sentence that starts `cannot tell` says that netatlas does not know, and why. It never stands for none. A way with such a sentence still lists the workloads netatlas can name, and marks a workload it is not sure of with `, maybe`. The sentences are in the Behind it cell, under the workloads, and in the Through cell of each of the way's rows on a workload's Ways in tab.

### Ingress

| The note says | Why |
|---|---|
| `cannot tell: its rule for <host> names no path, so its controller decides where requests go` | Kubernetes leaves the choice to the controller. |
| `cannot tell: a backend is <resource>, which is no Service` | A resource backend can be any object. |

### Gateway API routes

| The note says | Why |
|---|---|
| `Gateway <namespace> / <name> does not exist.` | The route names a Gateway the cluster does not have, so the way is `not in use`. |
| `Gateway <namespace> / <name> did not accept it: <reason>.` | The Gateway's status says Accepted is False, with that reason, for example `NotAllowedByListeners`. The way is `not in use`. |
| `cannot tell whether Gateway <namespace> / <name> accepted it: no controller has written its status.` | The status has no entry for the route, or an entry that says neither True nor False. The workloads behind it are `, maybe`. |
| `cannot tell: netatlas's role may not read Gateways` | The Gateways were refused. The same sentence with GatewayClasses says that kind was refused. With the Gateway API served without version v1 the sentence reads `cannot tell: the cluster serves the Gateway API without version v1, which netatlas reads`. |
| `cannot tell which listener of Gateway <namespace> / <name> takes it.` | No listener of the Gateway admits the route by its section, port, kind, namespace and host, so the ports read `cannot tell`. |
| `cannot tell: it asks for the default Gateways, which netatlas does not work out` | A route that sets `useDefaultGateways` to `All` asks for the default Gateways, whatever parents it also names. |
| `cannot tell: it attaches to <Kind> <namespace> / <name>, which netatlas does not read` | The parent is no Gateway, Service or ServiceEntry, for example a ListenerSet. |
| `never used for <host and path>: <Kind> <namespace> / <name> takes it first.` | An older route takes the same match. |
| `never used for <host and path>: an earlier rule takes it first.` | An earlier rule of the same route takes the same match. |
| `no workload for <host and path>: it answers with a redirect.` | The rule redirects, so it sends no request to a Service. |
| `<Kind> <namespace> / <name> gets no request: its weight is 0.` | A backend with weight 0 receives none. |
| `cannot tell which requests reach <Kind> <namespace> / <name>: netatlas does not evaluate regular expressions.` | Only regular expressions match the rule. |
| `cannot tell: a backend is <Kind> <namespace> / <name>, which is no Service` | A backend that is no Service. |
| `<Kind> <namespace> / <name>: not reached: Gateway <namespace> / <name> reports that no ReferenceGrant in <namespace> admits it.` | The Gateway's status says a reference in another namespace is refused, and this backend or mirror is the route's one reference into another namespace, backends of every kind and mirrors counted. |
| `cannot tell which backends in other namespaces Gateway <namespace> / <name> refused: netatlas does not read ReferenceGrants.` | The Gateway refused a reference, and the route has more than one reference into another namespace. Each Service in another namespace is behind the way, not sure. |
| `<Kind> <namespace> / <name>: allowed only where a ReferenceGrant in <namespace> admits it, which netatlas does not read` | A backend in another namespace, with no status that settles it. |
| `<Kind> <namespace> / <name>: gets a copy of the requests: the route mirrors them there.` | A rule's `RequestMirror` filter names the backend. Its workloads are behind the way. |
| `cannot tell which of its rules are used: it combines <n> hosts and matches, more than netatlas follows one by one (1000).` | [A route too large to follow one by one](#a-route-too-large-to-follow-one-by-one). |
| `cannot tell whether <Kind> <namespace> / <name> takes <host> first: it has more hosts and matches than netatlas follows one by one.` | An accepted route of that size shares the host on the same listener. |

### Istio

| The note says | Why |
|---|---|
| `Gateway <namespace> / <name> does not exist.` | The VirtualService names a Gateway no Istio Gateway has, and no Gateway of the Gateway API has, so the way is `not in use`. Where netatlas could not read the Gateways of the Gateway API, which could have that name, the way reads `cannot tell: <the reason>` instead, with the reason the Gateway API's notes give: `netatlas's role may not read Gateways`, or that the cluster serves the Gateway API without version v1. |
| `Gateway <namespace> / <name> selects no gateway pod.` | No Istio gateway pod matches the Gateway's selector. `not in use`. |
| `Gateway <namespace> / <name> does not use it: it is not exported to <namespaces>.` | The VirtualService's `exportTo` leaves out every namespace of the gateway pods. `not in use`. The same note stands where it has none of its own and the mesh config's `defaultVirtualServiceExportTo`, known for those gateway pods, leaves them out. |
| `Gateway <namespace> / <name> takes none of its hosts.` | None of the Gateway's server hosts meets one of the VirtualService's hosts. `not in use`. |
| `None of its routes matches a port of Gateway <namespace> / <name>.` | The routes name other ports or Gateways. `not in use`. |
| `No load balancer, node port, external IP, host port or host network leads to the pods of Gateway <namespace> / <name>.` | The way is `no way in`, and no Ingress or Gateway route leads to the pods either. |
| `No load balancer, node port, external IP, host port or host network leads to port <port> of Gateway <namespace> / <name>, so its routes on that port are no way in.` | A server of the Gateway is on a port nothing outside the cluster carries to its pods. Its routes are no way in ([The port a Gateway's server listens on](#the-port-a-gateways-server-listens-on)). |
| `cannot tell whether requests reach Gateway <namespace> / <name> from outside: <objects> leads to its pods, and netatlas does not follow a request through a second proxy.` | An Ingress or a Gateway route leads to the gateway pods, and nothing netatlas follows carries the server's port. [What reaches the gateway pods from outside](#what-reaches-the-gateway-pods-from-outside) says what the cells read. |
| `cannot tell whether <workload> is a gateway of Istio: Gateway <namespace> / <name> picks its pods by label, and netatlas finds no gateway proxy in them.` | A pod the selector picks has no proxy netatlas sees. Its ways are listed, with their workloads not sure. |
| `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: Services <namespace> / <name> and <namespace> / <name> name it with different target ports.` | [The port a Gateway's server listens on](#the-port-a-gateways-server-listens-on). |
| `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: Service <namespace> / <name> names it with a target port that its pods give different numbers.` | One Service names the port with a target port that is a name, and its pods give that name different numbers. [The port a Gateway's server listens on](#the-port-a-gateways-server-listens-on). |
| `cannot tell which port Gateway <namespace> / <name> listens on for its server port <n>: the Services in front of its pods do not give all of them the same port.` | The pods do not all listen on one port for the server port, and nothing carries it. The way reads `cannot tell`, not `no way in`. [The port a Gateway's server listens on](#the-port-a-gateways-server-listens-on). |
| `cannot tell: <namespace> / <name> is a Gateway of the Gateway API, and netatlas does not follow a VirtualService bound to one.` | Istio's support for that binding is not settled. |
| `cannot tell: netatlas's role may not read Pods` | The Pods were refused, so the gateway pods are unknown. The same sentence with Services or Gateways says that kind was refused, and with EndpointSlices where a Service with no selector opens a way from outside, whose pods only EndpointSlices name, and nothing netatlas follows reaches the gateway pods. The address says `cannot tell`. |
| `cannot tell which gateway pods take it: istiod's PILOT_SCOPE_GATEWAY_TO_NAMESPACE is set in a way netatlas does not read.` | The setting that scopes a Gateway to its namespace is neither true nor false in the istiod pod, or two istiod pods disagree, and a pod the selector picks is in another namespace than the Gateway. |
| `cannot tell whether Gateway <namespace> / <name> uses it: <reason>.` | The VirtualService has no `exportTo` of its own, and the mesh config that holds the default is not known for its gateway pods. The reason is `the ConfigMap istio is missing`, `netatlas's role may not read the ConfigMap istio`, `the mesh config is not valid`, `its gateway pods run Istio revision <revision>, whose mesh config netatlas does not read` or `istiod also reads the ConfigMap <name>, which netatlas does not read`. A VirtualService with its own `exportTo` does not depend on it. |
| `cannot tell: its server on port <n> binds to <address>, which limits who reaches it.` | A server that binds to an address. |
| `no workload on port <n>: Gateway <namespace> / <name> redirects every request there to HTTPS.` | The server redirects. |
| `no workload for <host and path>: it answers with a redirect.` and `no workload for <host and path>: it answers the request itself.` | The route redirects or answers with a direct response. |
| `cannot tell where requests go: its delegate VirtualService <namespace> / <name> does not exist.` | A delegate that is not there. |
| `cannot tell: its delegate <namespace> / <name> is not exported to <namespace>.` | A delegate the root cannot see. |
| `cannot tell whether its delegate <namespace> / <name> is exported to <namespace>: <reason>.` | The delegate has no `exportTo` of its own, and the mesh config is not known, for one of the reasons above. The delegate's workloads are not sure. |
| `cannot tell: its delegate delegates again, which Istio does not support.` | A delegate that delegates. |
| `cannot tell which requests reach <Service>: netatlas does not evaluate regular expressions.`, `... a match on the caller.` and `... does not check that a delegate's matches are within the root's.` | netatlas does not evaluate these matches. |
| `Service <namespace> / <name> gets no request: its weight is 0.` | A destination with weight 0. |
| `<Service>: cannot tell which of its pods: the route names subset <subset>, which a DestinationRule defines and netatlas does not read.` | A subset limits the pods. |
| `<Service>: cannot tell whether the gateway sends to it: its annotation networking.istio.io/exportTo does not name <namespaces>.` | The Service is not exported to the gateway pods' namespaces. |
| `<Service>: cannot tell whether the gateway sends to it: the mesh config's defaultServiceExportTo does not name <namespaces>.` | The Service has no such annotation, and the mesh config's default, known for the gateway pods, leaves their namespaces out. |
| `<Service>: cannot tell whether the gateway sends to it: <reason>.` | The Service has no such annotation, and the mesh config is not known for the gateway pods, for one of the reasons above. |
| `<Service>: gets a copy of the requests: the route mirrors them there.` | The route's `mirror` or one of its `mirrors` names the Service. Its workloads are behind the way. |
| `cannot tell which of its rules are used: it combines <n> hosts and matches, more than netatlas follows one by one (1000).` | [A route too large to follow one by one](#a-route-too-large-to-follow-one-by-one). |
| `cannot tell whether VirtualService <namespace> / <name> takes <host> first: it has more hosts and matches than netatlas follows one by one.` | A VirtualService of that size shares the host on the same Gateway. |
| `cannot tell which of its hosts lead to which workload: it combines <m> matches and servers, more than netatlas follows workload by workload (1000).` | [A route too large to follow one by one](#a-route-too-large-to-follow-one-by-one): the VirtualService is shown whole, every workload behind every host it serves. |
| `cannot tell: <host> is a host of ServiceEntry <namespace> / <name>, which netatlas does not follow to a workload` | The destination is a ServiceEntry host. |
| `cannot tell: <host> is no Service, and netatlas's role may not read ServiceEntries` | The ServiceEntries were refused, so the host may be one. |
| `no workload for <host>: it is no Service or ServiceEntry host, and Istio drops what it sends there.` | A destination nothing in the cluster serves. |
| `cannot tell: VirtualServices <namespace> / <name> and <namespace> / <name> both route <host and path> on Gateway <namespace> / <name>, and Istio does not define which comes first.` | Two VirtualServices on one Gateway meet in a host it serves, with the same match or one that takes every request. Both ways are `, maybe`. |
| `cannot tell: it passes TLS through to the host the client names, which netatlas does not follow.` | A passthrough server. |

## A workload's lines

A way says which hosts and paths it serves and which workloads it leads to, and netatlas also works out which host and path leads to which workload. A workload's lines are the result: one line for each way and each host and path that leads to it. A route with two hosts that both lead to `web` gives `web` two lines. A way that leads to a workload through no host and path of its own, such as a load balancer in front of its pods, gives it one line with no host. A VirtualService that sends requests to a workload by a host and path and also by a tcp route gives that workload two lines: the host's and one with no host.

- A line is sure where netatlas knows that its host and path lead to the workload. It is unsure where a note on its way says that netatlas cannot tell, for example that no controller has written the route's status, or that only a regular expression matches a rule, which netatlas does not evaluate. An unsure line reads `, maybe` on the workload's tab.
- A way that opens nothing gives no line.
- A host and path that leads to no workload gives its line to nobody. That is a path that is never used, a redirect, an answer the route gives itself, and a route netatlas cannot follow at all. The line stays on this page, with its notes.
- The lines of a workload start with the lines that have a host and path, in the order of their text, sure and unsure mixed. The lines with no host follow, in this page's order of ways.
- A line with a host reads as that host and path, for example `shop.example.com/cart`. A line with no host reads as its way's first address line that is there, for example `10.0.0.7, private address`; where no address line is there yet, as the first address line; and where the way has none, as the way's object. The tab says `by its address only` for it.

The tab, the Workloads list and the map's panel list these same lines. The map draws the same lines, except those of a way whose address is not there yet, so it can show fewer than the list counts ([The Internet's lines](#the-internets-lines)).

## The counts on Workloads

The Ways in column of [Workloads](workloads.md#the-ways-in-cell) counts the sure lines of each workload, so a workload that two hosts of one route lead to reads `2`. That section gives the words of the cell and the line under the count. This page decides what is counted. A way that opens nothing is listed here and never counted. A workload reads a number only when every line of it is sure, netatlas read every kind a way rests on, and no open way may lead to a workload netatlas cannot name. Otherwise the cell reads `<n> or more`, or `cannot tell` where no line is sure.

## A kind netatlas may not read

When the cluster's API server refuses to let netatlas list a kind, or serves it only at a version other than `v1`, netatlas says so above the filters, one line for each kind, and never reads it as none:

- `Cannot read <kind>: netatlas's role does not allow it.`, for example `Cannot read Ingresses: netatlas's role does not allow it.`
- `Cannot read <kind>: the cluster serves them without version v1, which netatlas reads.`
- `This cluster serves no Gateway API, so it has no routes.`

The [Workloads](workloads.md) list gives the first two above its table, because its Ways in cells rest on the same kinds. The third is on this page only: it says a cluster has no routes, not that netatlas could not read something.

The kinds are Pods, Services, EndpointSlices, Ingresses, IngressClasses, Gateways, GatewayClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes, UDPRoutes, Istio's Gateways and VirtualServices, in that order, then ServiceEntries and Namespaces. ServiceEntries are named only where an Istio route needed them for a host that is no Service, and Namespaces only where a listener admits routes by the labels of their namespace, because elsewhere a refusal hides no way in. A kind of a group the cluster does not serve holds no object, so it is not a kind netatlas could not read and has no line: a cluster with no Istio has no Istio route, and the page says nothing about it.

The ways of a kind netatlas could not read are not listed, and every count on Workloads reads `cannot tell` or `<n> or more` instead of an exact number, so a way netatlas could not see never reads as no way. Where the role refused a kind, the line `netatlas 0.11.0 reads Ingresses, IngressClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes, UDPRoutes, Istio's Gateways and VirtualServices. A role set up by an earlier release does not grant them:` follows, with the commands that grant the rules again ([Grant the access again](findings.md#grant-the-access-again)). A cluster added on the page has no commands: a banner on its pages asks you to set it up again ([Set it up again](clusters.md#set-it-up-again)).

[A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read) says the same for the other pages.

## A workload's Ways in tab

Each workload's page has a Ways in tab with a row for each of its lines ([A workload's lines](#a-workloads-lines)), and the cells of this page's table for the way each line belongs to ([Ways in](workloads.md#ways-in) describes it). A line is on the tab of each workload netatlas names behind its way, sure or not. What a way may also lead to and netatlas cannot name is on no workload's tab. It is only here, with its note.

## On the Policy map

The Policy map shows the same lines in two places: a group of the workload's panel and one line from the Internet's box to the workload. [Ways in from outside](policy-map.md#ways-in-from-outside) says how the map treats them.

### In a workload's panel

Choose a workload on the map and the first group of its panel is `Ways in`, above `May call it`. It starts open, like the other groups, and the browser remembers whether you folded it.

- The heading shows the same count as the Workloads list, in the same words: `Ways in 2`, `Ways in 2 or more`, `Ways in 0` for a workload nothing opens, and `Ways in cannot tell` where its only line is unsure or where netatlas is not sure that nothing leads to it. It is no count of the rows below it.
- Under the heading come the notes on the kinds netatlas could not read, as on the tab ([A kind netatlas may not read](#a-kind-netatlas-may-not-read)).
- Then comes a row for each line. On the left is its host and path, or its address for a line with no host, and under it what it goes through: `through <the object that opens the way>, at <the first address line that is there>`, for example `through Ingress shop / storefront, at lb-7f3a.example.net, a name netatlas does not resolve`. Where every address line of the way is not there yet, the note reads `through <the object>; no address yet`. On the right is a short line and the way's ports, for example `HTTP 80, HTTPS 443`. A line with no host shows `through <the object>` alone, because its address is already its words. An unsure line has a thin grey line and `cannot tell` in place of the ports. A screen reader hears the short line as `Way in`, or `Way in, cannot tell`. The way's notes, which say why netatlas cannot tell, are on the workload's Ways in tab.
- With no line, the group says what the tab says: `Nothing opens <name> to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.` where netatlas read everything, and otherwise `netatlas found no way in to <name> in what it could read.`
- With a line, the group ends with the link `All ways in of <name>`, which opens the workload's Ways in tab.

### The Internet's lines

While `Ways in` is on in the `Lines` dropdown, the map draws one line from the Internet's box to each workload that a way in reaches, however many lines lead to the workload.

- **Which workloads.** Every workload that a way in reaches, except through a way whose every address line says `no address yet`. That way draws no line, whatever hosts and paths it has, because it has no address yet. The panel of the workload behind it lists it. A way with one address that is there and one that is not still draws its line. A way that names no workload draws none.
- **A solid line.** It is drawn where at least one of the lines the map draws for the workload is sure, in the text colour, with no second line beside it.
- **A thin grey line.** It is drawn where netatlas cannot tell whether a way in reaches the workload, so every line the map draws for it is unsure. A sure line through a way whose address is not there yet is not drawn, so it does not make the line solid. It is the thin grey line the map uses for any line it cannot tell.
- **The label.** It names where the workload is reached first among the lines the map draws, and how many other sure lines among them reach it: `10.0.0.7, private address and 1 more`, or `203.0.113.10, public address` where no other drawn line is sure. The Workloads list counts every sure line of the workload, so for the same workload it can read `203.0.113.10, public address and 1 more`: it also counts the line of a way whose address is not there yet, which the map does not draw. The grey line is labelled with its first unsure line and `: cannot tell`, for example `shop.example.com, paths matching a regular expression: cannot tell`.
- **The tooltip.** It lists the lines the map draws, the sure ones first and then `cannot tell: ` and the unsure ones, separated by semicolons because an address line holds a comma. For example `exposure / public-gw from outside: 10.0.0.7, private address; every node's address, port 30480`. A screen reader hears `From Internet to public-gw, ways in from outside: ` and the same list.
- **The Internet's box.** It is drawn while one of these lines reaches it, as it is for a line a policy draws. Choosing it opens the same short list of what leaves the cluster.

A line from the Internet does not say that the Internet reaches the address. That depends on the network around the cluster, which netatlas does not see.

While `Ways in` is on, the legend under the map has three more entries:

| The legend says | What it means |
|---|---|
| `a way in from outside the cluster leads to it, labelled with where it is first reached (its host and path, or its address) and how many more. Whether the Internet reaches that address depends on the network around the cluster, which netatlas does not see` | The solid line. |
| `a way in from outside may lead to it, and netatlas cannot tell; its Ways in tab says why. The line is thin and grey` | The thin grey line. |
| `A way in whose address is not there yet draws no line; the panel of the workload behind it lists it.` | No line is drawn, so this entry has no sample. |

## What netatlas does not do

- It does not say whether an address can be reached from the Internet.
- It draws no line from the Internet to a workload for a way that names no workload, or for a way whose every address says `no address yet`. The Exposure page lists such a way with its note.
- It does not read Nodes, so it lists no node address for a node port, a host port or host networking.
- It does not resolve a host name, and it reads no route table.
- It does not read ReferenceGrants. Where a route's backend is in another namespace, it follows the Gateway's own status when that settles it, and otherwise says in a note that a ReferenceGrant may be needed, with the workload marked `, maybe`.
- It does not read DestinationRules, so a route to a subset reads `cannot tell` which of the Service's pods.
- It does not read ListenerSets, so a route attached through one reads `cannot tell`.
- It does not read an Ingress controller's annotations, apart from the class.
- It does not follow a ServiceEntry host to a workload.
- It follows a Service of type ExternalName only to another Service of the cluster, one step. It resolves no host outside the cluster.
- It does not follow a request through a second proxy, such as an Istio gateway behind an Ingress.
- It does not see a load balancer that is set up outside Kubernetes and sends to pod addresses. Such a load balancer is no object of the cluster, so a port it carries can read as carried by nothing, and a server of an Istio Gateway on that port reads `no way in`.
- It does not check whether anything outside the cluster carries the port of a Gateway API listener or of an Ingress to the pods that serve it, so such a line can be listed though nothing leads to it.
- It reads no WorkloadEntry. A WorkloadEntry at the address of an Istio gateway pod makes Istio read the Services that select the entry in place of the pod's own, so a server can be reachable while the page says `no way in`.
- It does not work out a named target port pod by pod within one group of pods, the pods of a workload that the same Services select. It reads the name from the pods that have it, and takes every pod of the group to listen on that port. A pod that lacks the name listens on the port as written, so during a rollout that renames a port a reachable pod can read `no way in`.
- It does not read the mesh config of another Istio revision (`istio-<revision>`), or the second ConfigMap that istiod's `SHARED_MESH_CONFIG` names, so what depends on them reads `cannot tell`.
- It does not evaluate regular expressions, or a match on the caller. It keeps no value a request must match, such as a header's value or a regular expression, only a digest that tells whether two are equal.
- It does not read Kubescape's service scan results (`servicesscanresults.kubescape.io`), so the page says nothing from them about a port.

[What netatlas does not do yet](todo.md) lists these with the rest.
