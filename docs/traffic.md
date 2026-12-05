# Traffic: the policies against the calls Istio measured

netatlas draws the calls between your workloads from the metrics Istio's proxies write to Prometheus. It compares each call with the policies it read, so you see what runs without a policy, what a policy allows that nobody uses, and what is being refused. This page connects netatlas to Prometheus, says how to read the Traffic view and what each figure and mark means, and lists what Istio's metrics cannot tell netatlas.

![The Traffic view of the example cluster atlas-b: its workloads in namespace boxes, laid out top to bottom, each call with its requests or bytes a second, a dashed line where no policy covers a call and a dotted one where a policy allows a call nobody made](screenshots/traffic.png)

<a id="the-map"></a><a id="the-outbound-view"></a><a id="egress-the-mesh-needs"></a>The policies have their own pages: the [Policy map](policy-map.md), [Open workloads](open-workloads.md) and [Istio AuthorizationPolicies](istio-authorization-policies.md). [Outbound](outbound.md), a page of its own, covers the calls that leave a cluster, and [Egress the mesh needs](mesh-egress.md) the egress rules that cut a workload off from istiod or DNS.

## What you need

- Istio in the cluster, and a Prometheus that scrapes Istio's proxies: the sidecars, and in ambient mode ztunnel. netatlas leaves out what waypoints report, so it needs nothing from them. netatlas does not install Prometheus, and reading traffic changes nothing in a cluster. Istio's own documentation describes a sample Prometheus for this and calls it "intended for demonstration only, and is not tuned for performance or security".
- A `prometheus` entry in each cluster whose traffic you want to see. A cluster without one says `No traffic source for <cluster>: its registry entry names no Prometheus.` wherever traffic would show. Its policies and workloads are not affected.
- A read role that includes ServiceEntries, Sidecars and Istio's mesh config ([The role](#the-role)). In a cluster with ambient mode it should include Services, EndpointSlices, Gateways and GatewayClasses too, which with ServiceEntries tell what sends calls to a workload and whether a waypoint takes them; without them an edge says `depends: ...` ([The notes on edges](#the-internet-node-and-the-notes-on-edges)).

## Connect netatlas to Prometheus

Add `prometheus` to the cluster's entry in the chart's `clusters` value. A cluster added on the page gets an entry for it under its name, with `login.type: added` ([Its Prometheus and Istio settings](clusters.md#its-prometheus-and-istio-settings)). Its fields:

| Field | What it does |
|---|---|
| `url` | Where Prometheus answers, starting `http://` or `https://`. Required. Do not put a user or password in it: netatlas refuses such a URL, and `auth.type: basic` is how to send them. A path stays: `https://example.com/prometheus` is asked at `/prometheus/api/v1/query`. |
| `auth.type` | `none` (the default) sends no credentials. `bearer` sends `Authorization: Bearer <token>`: Prometheus itself checks only basic authentication, so use `bearer` for a proxy or a hosted service in front of it. `basic` sends a user name and a password. |
| `auth.secretName` | Required for `bearer` and `basic`. A Secret in the namespace netatlas is installed in, with the keys below. |
| `caData` | The CA of an `https://` Prometheus, as base64 PEM. Leave it out when a public CA signed its certificate. |
| `clusterLabel` | `name` and `value`, for one Prometheus that holds the metrics of several clusters. netatlas adds `name="value"` to every query, so the cluster counts only the series that carry that label value. The label must be on the Istio series. |

The Secret holds one key for each credential:

| `auth.type` | Secret keys |
|---|---|
| `bearer` | `token` |
| `basic` | `username` and `password` |

Create the Secret in the namespace netatlas is installed in, before you install or upgrade the chart. This one holds a basic login:

```sh
kubectl --namespace netatlas create secret generic netatlas-prometheus-prod-eu-1 --from-file=username=./username.txt --from-file=password=./password.txt
```

Then name it in the cluster's entry. This entry reads a Prometheus behind HTTPS with a private CA, and it shares that Prometheus with other clusters:

```yaml
clusters:
  - name: prod-eu-1
    server: https://ABCDEF0123456789.gr7.eu-west-1.eks.amazonaws.com
    caData: LS0tLS1CRUdJTi...
    login:
      type: eks
      clusterName: prod-eu-1
      region: eu-west-1
    prometheus:
      url: https://prometheus.example.com
      auth:
        type: basic
        secretName: netatlas-prometheus-prod-eu-1
      caData: LS0tLS1CRUdJTi...
      clusterLabel:
        name: cluster
        value: prod-eu-1
```

A Prometheus inside the cluster, with no login, needs only its address:

```yaml
clusters:
  - name: my-cluster
    login:
      type: inCluster
    prometheus:
      url: http://prometheus.istio-system:9090
```

### How netatlas handles the credentials

- Prometheus credentials come only from files the chart mounts from your Secret, never from a Secret read through the Kubernetes API.
- netatlas trims each value, so a file saved with a trailing newline works. It reads the files again once the last read is a minute old, so a rotated Secret works without a restart, as soon as Kubernetes has updated the mounted files.
- A `bearer` token must be made of visible ASCII characters only: no space, no control character and no other character inside it. netatlas does not send a token that holds one, and the reason reads `the Prometheus credentials could not be read`. A `basic` login has no such limit.
- With `http://` and a `bearer` or `basic` login, the credential crosses the network unencrypted. netatlas does not refuse `http://`, because a Prometheus inside the cluster often has no TLS. Use `https://` when the credential would travel over a network you do not trust.
- netatlas never stores, logs or shows a token, a password or an Authorization header. A reason or an error names what failed: an HTTP status, a socket error, the size of an answer, which mounted file could not be read, or Prometheus's own error text. It never quotes a header. Prometheus's text is shown with each control character made a space and is cut at 200 characters, ending in `…`, because it goes into the log and onto every page.

### What the chart and netatlas refuse

The chart stops `helm install` with one of these:

- `cluster "<name>" sets prometheus, so it needs prometheus.url`
- `cluster "<name>" prometheus.url must not carry a user or password: use prometheus.auth basic with a Secret`
- `cluster "<name>" prometheus.auth.type "<type>" is not none, bearer or basic`
- `cluster "<name>" uses prometheus <type> auth, so it needs prometheus.auth.secretName`
- `cluster "<name>" is too long to name its Secret volume: at most 52 characters with a Prometheus Secret, 55 with a token Secret`

netatlas stops at start, naming the cluster, when:

- the URL does not start with `http://` or `https://`, or is not a URL it can read;
- the URL carries a user or a password (`use auth basic with a Secret`);
- `clusterLabel` lacks a `name` or a `value`, or its name is not a Prometheus label name;
- `clusterDomain` is not a DNS name.

## What netatlas asks Prometheus

netatlas sends five fixed queries to `<url>/api/v1/query`, and five more for a time you choose ([A time you choose](#a-time-you-choose)). Nothing a browser sends reaches a query: a time chosen on a page picks one of six fixed windows. They count Istio's standard metrics:

```text
requests:
sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[5m])) > 0

requestBytes:
sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[5m])) > 0

responseBytes:
sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[5m])) > 0

closed:
sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[5m])) > 0

recent:
sum by (reporter, source_workload, source_workload_namespace, destination_workload, destination_workload_namespace) (increase(istio_requests_total{reporter=~"source|destination"}[24h])) > 0 or sum by (reporter, source_workload, source_workload_namespace, destination_workload, destination_workload_namespace) (increase(istio_tcp_connections_opened_total{reporter=~"source|destination"}[24h])) > 0
```

- The first four give the figures of the Traffic view. The fifth, `recent`, lists the pairs of workloads that had any call in the last 24 hours.
- Each of the first four ends in `> 0`. A series whose rate over the window is 0 was seen earlier and is idle now, so it is not a call, and the query leaves it out. Only the `recent` pairs tell that a pair of workloads was seen lately.
- The matcher keeps the reports of the caller's proxy (`reporter="source"`) and of the callee's (`reporter="destination"`), and leaves out a waypoint's. A call is reported on both ends, so netatlas counts each call once: the caller's report, plus the callee's only where the caller has no proxy to report it. A caller has no proxy when `source_workload` is `unknown`, or when it names a pod netatlas sees that is not in the mesh (ztunnel names such a caller; a sidecar cannot). The callee's report is also kept when its `source_cluster` and `destination_cluster` are both known and differ: a caller in another cluster of the mesh reports into that cluster's own Prometheus, so this cluster's figures do not hold its report.
- netatlas reads labels by name. A label that is missing, for example one an operator removed with Istio's Telemetry API, reads as `unknown`. What that does depends on the label. With `source_workload` unknown, the caller counts as one netatlas cannot name. With the destination's workload, `destination_service` and `destination_service_name` all unknown, the call is unattributed traffic. A call to a ServiceEntry host that loses only `destination_service` reads as a call to a workload `not running now`, because its workload name is the entry's own making ([What workloads do call](outbound.md#what-workloads-do-call)).
- netatlas ignores the `namespace` and `pod` labels of the scrape: in Istio's sample Prometheus they hold the namespace and name of the pod that was scraped, which is the proxy that reported, not the workload.
- With a `clusterLabel`, each query's selector also carries it, for example `istio_requests_total{reporter=~"source|destination", cluster="prod-eu-1"}`.

### A time you choose

The five queries above give the last 5 minutes, the time every page starts with. For any other time ([Choosing the time](#choosing-the-time)), netatlas sends five more queries. The first four are `requests`, `requestBytes`, `responseBytes` and `closed` as above, with the time as the rate window in place of `[5m]`: `[15m]`, `[1h]`, `[6h]`, `[24h]` or `[7d]`. The fifth, `start`, asks whether Prometheus holds Istio's series from the time's start, here for the last hour:

```text
start:
count(istio_requests_total{reporter=~"source|destination"} offset 1h) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 1h)
```

- Each is an instant query, asked at the moment it is sent, so a figure is the average per second over the whole time.
- An empty answer to `start` means Prometheus holds none of these series at the time's start: it is younger than the time, keeps less, or holds no Istio series from then. netatlas then shows no figures for that time, because figures over less time would be shown as the time chosen. A gap in the middle of the time is not seen, so a time with a gap shows an average over less time than it names.
- The `recent` pairs are the poll's, whatever the time.
- With a `clusterLabel`, these queries carry it too.

### How often

- The four figure queries run every 30 seconds, together. The next poll starts 30 seconds after the last one ended, so a slow Prometheus never gets two polls at once.
- The `recent` query runs every 10 minutes. After a failure it runs again 2 minutes later, and every 2 minutes until one succeeds, so a heavy query that keeps timing out is not sent every 30 seconds. The pairs already shown stay meanwhile. When the last answer of `recent` is more than 30 minutes older than the figures, which means the query keeps failing while the figures go on, netatlas treats it as not answered: idle edges read `no traffic, 5 min`, or the same with the time shown, and nothing is listed under Allowed, not used.
- A query of the poll that gets no answer in 10 seconds fails with `Prometheus stopped answering`.
- A time other than the last 5 minutes is asked only while a page shows it, for each cluster the page shows. netatlas asks in the background, and the page does not wait: it renders at once and shows the figures when they come. One answer serves every page that shows the same cluster and time. netatlas asks again when a page shows the time and the last question is at least this old: 30 seconds for the last 15 minutes, 1 minute for the last hour, 5 minutes for the last 6 hours, 10 minutes for the last 24 hours, 30 minutes for the last 7 days. A long time changes slowly and costs Prometheus most, so a long time is asked again after 30 minutes at most, and its figures can be that far behind. While a time is asked again, the page goes on showing its last answer, with one exception: a kept answer more than twice the time's refresh old, counted from when its question was asked, is dropped when the time is asked again, so it is not shown, and the page reads `Reading <time> from Prometheus.` until the new answer comes ([A chosen time with no figures](#a-chosen-time-with-no-figures)). A page that shows a chosen time says how old its figures are (`Figures for <time> read <age> ago.`).
- A query for a chosen time waits 60 seconds for Prometheus and fails with `Prometheus stopped answering` when there is no answer by then. The last 5 minutes waits 10 seconds ([above](#how-often)). A rate over 7 days makes Prometheus read far more than a rate over 5 minutes.

### When Prometheus does not answer

The cluster stays reachable, and netatlas keeps asking. The pages that show traffic say `Traffic unavailable since <time>: <reason>.` and go on showing the last figures: `Showing figures from <age>.`, or `No figures yet.` when there are none. While netatlas has not read Prometheus once, they say `Reading traffic from Prometheus.` The list `Data sources`, which opens from the header of every page, counts the sources, for example `Prometheus, 1 of 2`: how many of the clusters that name a Prometheus answer now. It has that line only while a cluster names a Prometheus. While a source answers for no cluster (its line says `0 of <n>`), the summary shows a small empty ring beside `Data sources`, named `A source does not answer` for a screen reader, so the state is seen before the list is opened. Every open page changes that count when a source starts or stops answering, not only the pages that show traffic. The reason is one of these:

| Reason | What it means |
|---|---|
| `Prometheus refused the connection` | Nothing listens at the `url`. |
| `Prometheus stopped answering` | No answer in 10 seconds for the last 5 minutes, or in 60 seconds for a chosen time, or the host cannot be reached. |
| `the address of Prometheus could not be resolved` | The host name does not resolve. |
| `Prometheus's certificate was not accepted` | The certificate is self-signed, expired, signed by a CA netatlas does not trust, or does not name the host. For a private CA, set `caData`. |
| `Prometheus did not accept netatlas's credentials` | HTTP 401: check the Secret. |
| `netatlas's credentials may not query Prometheus` | HTTP 403: the login may not run queries. |
| `Prometheus answered HTTP <status> with a body that is not JSON` | Usually a proxy in front of Prometheus answering with a login page or a redirect. netatlas never reads such an answer as "no traffic". |
| `Prometheus refused the query: <type>: <message>` | Prometheus rejected one of the queries. The text is Prometheus's own, with control characters made spaces and cut at 200 characters. |
| `Prometheus answered with a body larger than 16 MiB` | netatlas does not read an answer larger than 16 MiB, because the pod's memory is limited, and the query fails. |
| `Prometheus answered with a body netatlas does not understand` | The answer is JSON that is not a Prometheus query result. |
| `the Prometheus credentials could not be read` | The Secret is not mounted, or lacks a key, or the `bearer` token holds a character an Authorization header cannot carry. |
| `Prometheus could not be reached` | Any other failure. |

The log names the cause too, without a token or a header. When a source stops, netatlas logs `netatlas: cluster <name>: <source> stopped: <message>`, where `<source>` is `Kubernetes API` or `Prometheus`. When a check finds a token file no header can carry, it logs `netatlas: cluster <name>: the token file holds a character an Authorization header cannot carry`, once until a check passes. When one of the pages listening for a change fails while netatlas tells them, it logs `netatlas: a listener of <cluster> failed: <message>`, and the other pages still hear the change.

### A chosen time with no figures

The line `Traffic unavailable since <time>: <reason>.` follows the poll of the last 5 minutes, whatever time a page shows. A time you choose has its own note above the map and above Outbound's table, where `<time>` is the time's words, such as `the last hour` and `<age>` is the age of the figures the page shows for that time:

| Note | When |
|---|---|
| `Reading <time> from Prometheus.` | netatlas has asked for the time and has no answer yet, or the kept answer is older than twice the time's refresh and was dropped when the time was asked again ([How often](#how-often)). The page shows no figures meanwhile, so it never shows the last 5 minutes as another time. |
| `Figures for <time> read <age> ago.` | The page shows figures for a time other than the last 5 minutes. It stands beside the notes, and its age is the age of the figures shown, also while a note says they are old. It is not a status, so a screen reader does not read it out again at every refresh, when its age changes. |
| `Prometheus holds no figures from the start of <time>, so netatlas shows none for that time. Choose a shorter time. netatlas asks again within <refresh>.` | The `start` query found none of Istio's series at the time's start ([A time you choose](#a-time-you-choose)). The page shows no figures. `<refresh>` is the time's refresh from [How often](#how-often). |
| `netatlas could not read <time> from Prometheus: <reason>.` | A query for the time failed. The reason is one of the table above. When an earlier answer for the time had figures, the page goes on showing them and the note adds `The figures shown are from its answer before.` The note ends with `netatlas asks again within <refresh>.` The note does not give the age: the line `Figures for <time> read <age> ago.` above gives it. |
| `Prometheus answered <time> with a warning, so these figures may be incomplete.` | Prometheus sent a warning beside its answer. netatlas knows no more than that: one cause is a querier over several stores of which one did not answer. The page shows the figures. netatlas does not show or log the warning's own text. |

A failure for a chosen time is logged as `netatlas: traffic for <cluster>: <time>: <reason>`.

## What the figures mean

- Every figure is a rate per second, averaged over the time shown: the last 5 minutes, read again every 30 seconds, unless you choose a longer time ([Choosing the time](#choosing-the-time)). A change shows up gradually: a service that stopped a minute ago is still in the average.
- An edge's label shows up to three figures, joined with ` · `: requests per second, the share of them answered with a 5xx code, and bytes per second with both directions added, for example `52 req/s · 2.1% errors · 18 kB/s`. A figure that is 0 is left out. A request edge shows requests and errors; a TCP edge shows bytes. TCP connections closed per second are in the label only when they are the only figure, as on a connection refused before it carried a byte: `0.2 conn/s`, or `< 0.1 conn/s` below the smallest step. In words they read `0.2 connections a second` or `1 connection a second`. Otherwise they decide the refused marks, and they count toward a destination's rate in Outbound.
- A figure below its smallest step reads `< 0.1 req/s`, `< 0.1 conn/s`, `< 0.1%` or `< 1 B/s`.
- "No calls recorded in the last 24 hours" is only as good as Prometheus's retention. A Prometheus that keeps less than a day has recorded less, so netatlas says "recorded", not "made". It says so only while the pairs of the 24-hour query are at most 30 minutes older than the figures ([How often](#how-often)).
- The marks compare workloads, not ports: Istio's metrics carry no destination port.

## Choosing the time

Traffic and Outbound each have the dropdown `Time`, where a cluster names a Prometheus, which shows the time chosen, for example `Time: last 5 minutes`. It offers six times: `Last 5 minutes`, `Last 15 minutes`, `Last hour`, `Last 6 hours`, `Last 24 hours` and `Last 7 days`.

- Every page starts with the last 5 minutes. Its figures are the poll's, read every 30 seconds ([How often](#how-often)).
- A longer time shows the average per second over that whole time, which netatlas asks of Prometheus when a page shows it ([A time you choose](#a-time-you-choose)). The page's words name the time: the line above the map or the table, an idle edge's label such as `no traffic, 1 h`, and the reasons in What stands out.
- A time that Prometheus does not hold from its start shows no figures, and the page says so ([A chosen time with no figures](#a-chosen-time-with-no-figures)). The map then draws no line of traffic, and What stands out is not offered.
- A cluster with no Prometheus has no `Time` choice, and the page's lead does not name a time. Outbound with All clusters chosen has the choice when any cluster it shows names a Prometheus.
- Choosing a time keeps the page: full screen, the drawer and the map's view stay, the page does not jump to its top, and the list closes and gives the focus back to its summary. With scripts off a choice is a plain link.
- The time is kept in the address as `time=15m`, `1h`, `6h`, `24h` or `7d`; the last 5 minutes adds nothing to the address. A reload or a copied link shows the same time. Any other value, or a different case such as `1H`, reads as the last 5 minutes, and a `time` given twice counts by its first value.
- Choosing a time keeps the rest of the address: the namespaces shown, Compare with policies, a chosen workload and Outbound's search.
- The time is carried between Traffic and Outbound: the views column's Traffic and Outbound links, the cluster dropdown, the list `On this page` and the cluster links of All clusters keep it. The other views show no time, and their links carry none.
- The boxes of the Traffic map keep their places when you choose another time up to the last 24 hours, because the map is laid out with the calls of the last 24 hours ([The Traffic view](#the-traffic-view)). The last 7 days can hold calls older than that, and they can move boxes. A time with no figures draws fewer boxes, so the start view fits the map at another scale.

## The Traffic view

The Traffic view draws one cluster's workloads by namespace, as the [Policy map](policy-map.md) does. It lays them out with the Policy map's lines, the calls of the last 5 minutes, those of the time shown and the calls of the last 24 hours, so each line goes around the boxes in its way, a call that comes or goes on a poll moves no box for 24 hours, and a workload can sit elsewhere than on the Policy map. The box of the callers outside the mesh keeps its place too, left empty while no call from them is measured. The 24-hour query names the two workloads of a call only, so a call to a service no workload answered, or from or to a workload not running now, can still move boxes when it comes or goes ([Traffic](todo.md#traffic)). Choose Traffic in the views column, under Network. With All clusters chosen it says `Choose a cluster to see its traffic.` and lists the clusters.

The list `On this page`, at the top of the Traffic page, has two links: `Traffic map of the calls between workloads`, which moves down to the map, and `Outbound: what leaves <cluster>`, which opens the cluster's Outbound page with the same time ([Outbound](outbound.md)). A screen reader hears the second link described as `(opens the Outbound page)`. The Outbound page lists what every namespace calls, so it does not keep the namespaces the map shows. With All clusters chosen, the second link says `Outbound: what leaves each cluster` and opens Outbound for every cluster.

Above the map are what it measures (`Requests measured by Istio over the last 5 minutes, read from Prometheus`, with the time shown), `Full screen`, the namespaces it shows (`Namespaces: 3 of 5`, a list of checkboxes), the time (`Time: last 5 minutes`, a list of six times, there only where the cluster names a Prometheus: [Choosing the time](#choosing-the-time)) and the Compare with policies button, which is on until you turn it off. Where the cluster names a Prometheus, a row of its own under them is kept for the line that says what the map shows while a workload is chosen, and for `Show all calls` ([Choosing a workload](#choosing-a-workload)), so choosing and clearing move nothing. The row has room for two lines of words. At the toolbar's right end is the button `What stands out`, which opens the list of the edges that need a look ([What stands out](#what-stands-out)). Under the map is a bar with `Zoom In`, `Zoom Out`, `Fit View` and `Minimap`. [Moving around the map](policy-map.md#moving-around-the-map) says how to move around it and what `Full screen` does. When no namespace box is drawn, the map says `No namespace is shown. Open Namespaces to show one.` above what is still drawn. That includes a pick of only namespaces that hold no workload, because a namespace with no workload is never drawn as a box.

Each workload's box says how many pods it has and where it stands: `2 pods · in the mesh`, `1 pod · not in the mesh`, `2 pods · open` for an open workload in the mesh (the box then leaves out `in the mesh`), or `1 pod · not in the mesh · open`. [Open workloads](open-workloads.md) says what open means. Each edge is a caller and what it called in the time shown, labelled with its figures (for example `52 req/s · 2.1% errors`). Besides the workloads, the map draws these nodes:

| Node | When it is drawn |
|---|---|
| `Internet` (`outside the cluster`) | Always, for a cluster with a traffic source. Every call that leaves the cluster is an edge to it, and every call from a caller in another cluster of the mesh is an edge from it. |
| `Callers outside the mesh` (`no proxy, so no workload name`) | A call whose caller has no proxy and no name. |
| A workload's name (`<namespace> · not running now`) | The metrics name a workload that netatlas does not see in the cluster. |
| A service's name (`no workload answered`) | A service of the cluster that no workload answered. |

### Rows of alike workloads

The Traffic map starts at a size where every name can be read ([Moving around the map](policy-map.md#moving-around-the-map)). On a large cluster, many workloads of one namespace often take calls from the same workloads and call the same ones, and side by side they would stand in one row across the whole map. netatlas draws them in rows instead:

- Workloads of one namespace are alike when they have the same callers and the same callees, counting the calls of the last 5 minutes and of the time shown, the calls of the last 24 hours, and the pairs the policies allow that had no call ([Allowed, but no traffic](#allowed-but-no-traffic)). Workloads with none of these lines are alike too. The Internet node and the other nodes outside the namespace boxes never join.
- Alike workloads are drawn in rows only when there are more of them than one row holds. A row holds as many boxes as fit the map's width at its starting size. netatlas takes that width from your browser, where the map was last drawn, and keeps it in the cookie `netatlas-layout` ([What the map shows](policy-map.md#what-the-map-shows)). Until your browser has drawn a map once, netatlas lays it out for a window 1440 pixels wide with the menu open. When a new width changes the number of boxes a row holds, netatlas lays the rows out again for it, once, right after the browser writes the width. Another width that holds the same number of boxes changes nothing.
- The rows stand inside a dashed outline in their namespace's box, in the order of the workloads' names.
- One line joins the outline and each peer for each mark, instead of a line for each workload. Calls join one line only when they share the mark (while the policies are compared), the policy words, the notes, and the side of the share of failed requests at which [What stands out](#what-stands-out) lists Errors. A workload with other policy words, a note of its own, or a share of failed requests on the other side of that limit gets a line of its own, or one with the workloads that share it.
- A line for one workload names it: its label reads `<name> · <figures>`, and a screen reader hears `From <name> of <namespace> to ...`. A line for two or more workloads says how many it stands for and adds up their figures: `6 callers · 52 req/s` on a line from the rows, `6 called · 52 req/s` on a line into them. A screen reader hears a line for two or three workloads with their names, and a line for more as `6 workloads of <namespace>`, and, where the line joins more than one call, the figures followed by `in all`. The label's tooltip lists up to ten names, then `and <n> more`.
- A box in the rows says so to a screen reader: its name ends `, one of <n> alike workloads of <namespace>, drawn as one line`. The legend has an entry for the outline, drawn only while the map draws a row of alike workloads: `alike workloads of a namespace: one line stands for all that make the call`.

### Choosing a workload

A press on a box of the Traffic map, or Enter on it, chooses that workload, and the map draws only its calls:

- Its lines stay, with their figures and marks. The boxes at their other ends stay as they are, every other box is dimmed, and no box moves.
- The line in the toolbar's row of its own says `Showing only the calls of <name>.`, where `<name>` is `<namespace> / <name>` for a workload, for example `shop / recommender`, and the node's name for the Internet node. It says `Istio reported no calls of <name> with the workloads shown in <time>.` only for a workload that is in the mesh, when the time shown has figures, no line of the workload carries any and no line of it reads `not measured`, because a line that is not measured is not a line with no calls. `<time>` is the time shown, for example `the last 5 minutes`. In every other case the line says `Showing only the calls of <name>.`: for a workload that is not in the mesh, one behind a waypoint, one whose lines read `not measured` or `seen in the last 24 hours`, the Internet node, the callers outside the mesh, and while the time has no figures. A workload in ambient mode in a cluster with no waypoint counts as in the mesh. For a workload of the cluster that is not in the mesh the line adds `<name> is not in the mesh, so Istio cannot name the calls it makes.` netatlas says only that Istio reported no calls: a workload with no proxy reports nothing, and its callee's proxy cannot name it.
- A screen reader hears the chosen box as current, and hears why a box at the other end is not dimmed: its name ends `, calls the chosen workload`, `, takes calls from the chosen workload` or `, calls the chosen workload and takes calls from it`.
- A workload in rows of alike workloads keeps its own lines, with its own figures, in place of the line of its rows. A peer of the rows keeps the line of the rows, and every workload in them stays as it is.
- A line to a workload in a namespace that is not shown is not drawn.
- The choice is kept in the address, so a reload, a copied link, a new poll or another time keeps it. Every change of the choice is one step of the browser's history: choosing a workload, and each way of clearing the choice. An address that names a box the map does not draw, such as one in a namespace that is not shown, draws every call, as with no choice.
- `Show all calls` clears the choice and gives the focus back to the box that was chosen. Escape, a press on the empty ground of the map (not a drag) and a second press on the chosen box clear it too, except that the second press of a double click does nothing, so a double click leaves the box chosen. When a choice ends, the live region says `Showing every call.` Escape first closes an open dropdown and What stands out, and it leaves full screen only once the choice is cleared.

The Internet node and the other nodes outside the namespace boxes can be chosen as a workload can. A choice draws fewer lines only: What stands out and the Outbound page still list every call of the cluster.

### The marks

With Compare with policies on, every edge carries a mark. netatlas gives a traffic edge the first of the first seven marks below that holds, in this order, with the exceptions the rows name, and draws it as the legend under the map says. The last line is for an edge with no traffic. The first column has the legend's lines, in the legend's words:

| Legend line | It holds when | What to do |
|---|---|---|
| `leaves the cluster, to the Internet node` | The destination is not a workload of the cluster: a host, an address Istio did not name, a call REGISTRY_ONLY blocked, or a call into another cluster of the mesh. | The edge goes to the Internet node, and a screen reader reads it as `leaves the cluster: see Outbound`. The [Outbound](outbound.md) page lists each destination. |
| `not compared with the policies, or not measured` | The caller is outside the mesh, in another cluster of the mesh, or not running now, or the destination is not running now, is a service no workload answered, or is a waypoint. netatlas cannot match these to policies. The edge from the Internet node to an ingress gateway ([The Internet node and the notes on edges](#the-internet-node-and-the-notes-on-edges)) is in this line too, and so is an idle edge that is `not measured` ([Allowed, but no traffic](#allowed-but-no-traffic)). So is a measured pair that would have read allowed, covered by no policy or answered though the policies deny it, while netatlas may not read a policy kind, NetworkPolicies, CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies or AuthorizationPolicies: the edge says `depends: netatlas's role may not read ...` and the page names the kind ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)). So is a measured pair that no port passes for certain while a rule netatlas does not evaluate, or a setting of Cilium it cannot read, may let a port through, and a call into a restricted pod from a caller on its node's network, which Cilium lets through only on the callee's node: the edge says `netatlas cannot tell whether the network lets it through: <reason>` ([Cilium policies](cilium-network-policies.md#what-netatlas-does-not-evaluate)). | Nothing: the edge is drawn without a verdict. For a kind netatlas may not read, apply the rules of [The role](#the-role). |
| `refused by Istio` | For requests: every answer was a 403, and Istio's own rule denies the call ([Calls Istio refused](istio-authorization-policies.md#calls-istio-refused)). For TCP in ambient mode: the callee's ztunnel closed every connection it reported with `DENY`, whether or not the pair also has requests. For TCP between sidecars: there are no requests, every connection closed with no byte sent back, and Istio's own rule denies the call. | Check the AuthorizationPolicies of the callee. |
| `refused by the network` | For requests: every one was a 503 with the response flag `UF`, `UH` or `URX` (the upstream connection failed, no upstream was healthy, or the retries ran out). For TCP: every closed connection carried `UF` (Envoy's connection failure) or one of ztunnel's flags for a connection that failed: `CONNECT`, `NETWORK_POLICY`, `TLS_FAILURE`, `H2_HANDSHAKE_FAILURE`, `IDENTITY_ERROR` or `CERT_REVOKED`. | Check that the callee runs and is healthy, and the NetworkPolicies between the two. |
| `answered though the policies now deny it` | The policies deny the call, and it was answered. | An enforcer may be missing, or a policy is newer than the figures. |
| `traffic seen, and a policy allows it` | A policy covers the call and does not deny it. This includes a call Istio lets in because no ALLOW policy selects the callee: nothing refuses it, and no policy is named as allowing it ([Workloads no ALLOW policy selects](istio-authorization-policies.md#workloads-no-allow-policy-selects) says how netatlas words it). | Nothing. |
| `traffic seen, no policy covers it` | No policy covers the call. | Add a policy if the call should be limited. |
| `allowed by a policy, no traffic seen` | The policies allow the pair and no call was seen. This is the idle edge ([Allowed, but no traffic](#allowed-but-no-traffic)). It includes a pair Istio lets in because no ALLOW policy selects the callee, and it is drawn only where neither the NetworkPolicies nor Istio's policies refuse the pair. | Nothing is broken: a policy allows a call that was not seen. |

In ambient mode ztunnel names a waypoint, not the workload behind it, as the destination of a call through the waypoint. So a measured call that names an ambient workload went straight to its pods, and netatlas judges it by the policies that apply straight to its pods: the selector policies, never a policy attached to a waypoint. A call to the waypoint itself reads `not compared with the policies, or not measured`: netatlas does not attribute it to the workload behind the waypoint yet, so it cannot tell which workload's policies the call met ([Calls through a waypoint](istio-authorization-policies.md#what-netatlas-says-about-calls-through-a-waypoint)).

The legend has eight lines for ten marks. An idle edge with no calls in the time shown and one with none in the last 24 hours share the line `allowed by a policy, no traffic seen` and the same dotted line, and an edge that is `not measured` is drawn in the grey of the line `not compared with the policies, or not measured`. With Compare with policies off, an edge has no mark: the legend has one line, `traffic seen`, and the idle edges are left out, because nothing was measured on them.

A policy covers a call when a NetworkPolicy, or a Cilium rule that asks for default deny, selects the caller for egress or the callee for ingress, when Cilium's mode `always` restricts every pod not on its node's network, or when an Istio AuthorizationPolicy that the callee's proxy enforces applies to the callee. The policies deny a call when they restrict either side and let no port between the two workloads through, a Cilium deny counted, or when Istio denies it.

[Istio AuthorizationPolicies](istio-authorization-policies.md) says how Istio decides, how netatlas words a call to a workload that no ALLOW policy selects ([Workloads no ALLOW policy selects](istio-authorization-policies.md#workloads-no-allow-policy-selects)), and how it reads a refusal ([Calls Istio refused](istio-authorization-policies.md#calls-istio-refused)).

### Allowed, but no traffic

netatlas also draws, dotted, each pair the policies allow that has no traffic edge, and labels it. It uses the `recent` query to say how long nothing was seen:

- `no traffic, 24 h` when the pair is not among the pairs of the last 24 hours. Its spoken label says `allowed by a policy, no calls recorded in the last 24 hours`, and What stands out lists it as "Allowed, not used".
- `no traffic, 5 min`, or the same with the time shown (`15 min`, `1 h`, `6 h`, `24 h` or `7 days`), when the pair had calls in the last 24 hours, before the `recent` query has answered once, or while its last answer is more than 30 minutes older than the figures ([How often](#how-often)). Its spoken label says `allowed by a policy, no calls in the last 5 minutes`, or names the time shown in the same way, and What stands out does not list it. On a time of 24 hours or 7 days, the next bullet comes first for a pair the 24-hour pairs name.
- `seen in the last 24 hours` on a time of 24 hours or 7 days, for a pair a policy allows that the 24-hour pairs name and the time's figures do not have yet. The two answers can be of different ages ([How often](#how-often)), so `no traffic` for the time shown would say that a pair which is calling now did not call. Its spoken label gives the words that say what lets the call in, as the bullets above do, then `calls seen in the last 24 hours, not yet in the figures for <time>` with the time shown, for example `allowed by a policy, calls seen in the last 24 hours, not yet in the figures for the last 7 days`. What stands out does not list it. On a shorter time, `no traffic` with the time stays, because both can be true there.
- `not measured` for an edge to an ambient destination in a cluster that runs waypoints. A call through a waypoint names the waypoint as its destination, so the calls may have gone through it, and netatlas claims neither calls nor their absence. Its spoken label says `allowed by a policy, traffic not measured`, and the edge carries the note `depends: traffic through waypoints is not attributed yet`.
- `not measured` for a pair the NetworkPolicies allow on UDP ports only (no TCP and no SCTP port), whatever Istio policy also admits it, because the NetworkPolicies let nothing else through: Istio's proxies do not carry UDP, so calls of that pair have no figure. A pair that only Istio's policies cover, with no NetworkPolicy on either side, is open on every port and stays measured. Its spoken label says the same as the one above, the edge carries the note `UDP only: Istio does not measure UDP`, and What stands out does not list it.

Where Istio lets the call in only because no ALLOW policy selects the callee, the spoken label of the Traffic map says that in place of `allowed by a policy`, on a seen call marked `traffic seen, and a policy allows it` too: `no ALLOW policy selects <callee>, so Istio lets in every request that <policies> do not refuse`, or, when a NetworkPolicy lets the call in as well, `allowed by a policy, and no ALLOW policy selects <callee>, so Istio lets in every request that <policies> do not refuse`. The text of the bullets above follows it after a comma, for example `..., so Istio lets in every request that deny-all does not refuse, no calls recorded in the last 24 hours`. A CUSTOM or DENY policy allows nothing, so it is named only as not refusing the call (the words are in [The marks](#the-marks)).

netatlas draws no idle edge in these cases:

- A pair whose caller is not in the mesh. netatlas attributes a call only to a caller with a proxy, so it cannot tell whether such a caller made one.
- A pair whose destination is kube-dns. Names resolve over UDP, which the Istio metrics netatlas reads do not count, so nothing says whether kube-dns was called.
- A pair to or from the Internet node. The 24-hour history names workloads only, so an allowed way out that nobody used is not drawn ([What netatlas does not do yet](todo.md)).
- A pair that either layer refuses: a NetworkPolicy that admits no port between the two workloads, or Istio's policies, even when the other layer would let it in. A call seen on such a pair and answered is marked `answered though the policies now deny it`, so an idle edge and a seen call never disagree.
- Any pair, while netatlas may not read NetworkPolicies, CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies or AuthorizationPolicies: the kind it may not read could refuse any pair, so netatlas cannot say that the policies allow it.

### What stands out

`What stands out` is a drawer over the right of the page, and it starts closed. The button `What stands out` at the toolbar's right end opens it, and Escape, `Close panel` or the button closes it. The map keeps its width while it is open. The drawer lists the edges that need a look, in groups. A group with no edge is left out, and when no group is left the drawer says `Nothing stands out.` Each entry says what happens and, under it, why it is listed. A workload is named by its name, or as `<namespace> / <name>` when another workload of the cluster has the same name. The drawer does not follow the map's filters: it lists calls whose ends are in namespaces the map hides (by default `kube-*` and Istio's root namespace), and it reads the same with Compare with policies off, when the map shows no mark. While netatlas may not read a policy kind, the groups Traffic no policy covers and Allowed, not used stay empty, because without the policies netatlas cannot say that no policy covers a call or that one allows a call nobody made; Errors still lists the failures it measured. The groups come in this order:

| Group | Lists | The entry reads | The reason it gives |
|---|---|---|---|
| Traffic no policy covers | Edges drawn as `traffic seen, no policy covers it`. | `<caller> calls <callee>, <figures>.` | `No policy restricts calls out of <caller> or into <callee>.` |
| Allowed, not used | Edges with `no traffic, 24 h`. | `<caller> may call <callee> on <port>.` for a NetworkPolicy edge, `<caller> may call <callee>: <what Istio allows>.` for an Istio edge | `Allowed by <policies>. No calls recorded in the last 24 hours.` |
| Errors | Edges that are allowed, uncovered or answered though denied, or left not compared because netatlas may not read a policy kind, with at least 1% of requests answered 5xx. | `<caller> calls <callee>: <share> of requests fail.` | `<n> requests a second over <time>.`, for example `over the last 5 minutes.` |
| Refused calls | Edges drawn as `refused by Istio` or `refused by the network`. | `<caller> calls <callee>: refused by Istio.` or `... refused by the network.` | `Every answer was a 403, and the Istio policies on <callee> do not allow <caller>.` or `ztunnel closed every connection with DENY.` or `Every connection closed with nothing sent back, and the Istio policies on <callee> do not allow <caller>.` or `No call got an answer: the connection failed, or no upstream was healthy.` |
| Answered though the policies deny it | Edges drawn as `answered though the policies now deny it`. | `<caller> calls <callee>, <figures>.` | `The policies deny this call, yet it was answered: an enforcer may be missing, or a policy is newer than the figures.` |

The reason of an Allowed, not used entry names what lets the call in: the NetworkPolicies and the Istio ALLOW policies that allow it. Where no ALLOW policy selects the callee it reads `No ALLOW policy selects <callee>, so Istio lets in every request that <policies> do not refuse. No calls recorded in the last 24 hours.`, or, when a NetworkPolicy lets the call in as well, `Allowed by <NetworkPolicies>, and no ALLOW policy selects <callee>, so Istio lets in every request that <policies> do not refuse. No calls recorded in the last 24 hours.` The group lists a pair only where neither the NetworkPolicies nor Istio's policies refuse it.

The figures in an entry are in words: `6 requests a second, 2.1 percent errors`. The first group is drawn in the colour the map uses for open workloads, and the last two in the warning colour. Notes of two kinds can follow the groups ([the notes](#the-internet-node-and-the-notes-on-edges)): one for each workload outside the mesh that traffic reaches, and one for the callers outside the mesh when that node is drawn.

### The Internet node and the notes on edges

Istio records nothing for the hop from a client outside the cluster into an ingress gateway. So each ingress gateway that has a proxy and forwarded something in the time shown gets an edge from the Internet node, carrying what the gateway forwarded: the sum of its own outgoing figures. A gateway that forwarded nothing gets no edge. Its note is `what the gateway forwarded: Istio records nothing for the hop into a gateway`. A gateway without a proxy gets no such edge, because nothing measured what it forwarded. netatlas takes a pod for an ingress gateway when it carries the label `istio=ingressgateway`, or a label with the key `gateway.networking.k8s.io/gateway-name`, unless it is a waypoint or its proxy runs as a sidecar. A pod is an egress gateway when it carries `istio=egressgateway`, unless its proxy runs as a sidecar. A pod whose proxy runs as a sidecar is never taken for a gateway or a waypoint, whatever labels it carries.

An edge's notes come after its figures and mark in the label a screen reader reads for it, for example `From Internet to ingressgateway, 6 requests a second, what the gateway forwarded: Istio records nothing for the hop into a gateway`. A workload in these labels is named as What stands out names it. A note on the page is a line under the groups of What stands out. A note is one of these:

| Note | Where it comes from |
|---|---|
| `through the egress gateway: Istio splits this link in two` | The call went to an egress gateway. |
| `through a waypoint: figures per destination need the waypoint's metrics, not read yet` | The destination is a waypoint. |
| `TCP only: no waypoint` | An ambient destination with no requests: ztunnel sees connections only. It shows only where the destination takes no waypoint. Where a waypoint takes calls to it, or where netatlas cannot tell whether one does, the note is left out. |
| `the callers are outside the mesh, so netatlas cannot tell which workloads they are` | The caller has no proxy and no name. |
| `the callers are in another cluster of the mesh, so netatlas does not compare the call with this cluster's policies` | The caller is in another cluster of the mesh: the edge is drawn from the Internet node. |
| `UDP only: Istio does not measure UDP` | An idle edge to a pair the NetworkPolicies allow on UDP only, whatever Istio policy the pair has. |
| `depends: netatlas's role may not read NetworkPolicies`, `... AuthorizationPolicies` or `... NetworkPolicies and AuthorizationPolicies` | A measured pair left not compared because netatlas may not read that kind. The note names every policy kind netatlas may not read, in the order NetworkPolicies, CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies, AuthorizationPolicies, for example `depends: netatlas's role may not read NetworkPolicies, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies`. |
| `depends: netatlas's role may not read Gateways`, `... GatewayClasses`, `... Services`, `... EndpointSlices` or `... ServiceEntries`, or `depends: the cluster serves the Gateway API without version v1, which netatlas reads` | An edge between two workloads in ambient mode, where netatlas cannot read what could place a waypoint between them, or what sends calls to the callee. It names the first that applies, in this order: the Gateway API's version, Gateways, GatewayClasses, Services, EndpointSlices, ServiceEntries. It is on measured and idle edges alike. A cluster that serves no Gateway API has no waypoint, so there only EndpointSlices and ServiceEntries give the note: an endpoint or an entry netatlas cannot read may still cover the callee's address and take a call there with no identity. An edge from a caller outside ambient mode never has it. The mark is unchanged. |
| `not running now` | The metrics name a workload netatlas does not see in the cluster. |
| `depends: traffic through waypoints is not attributed yet` | An idle edge to an ambient destination in a cluster with waypoints. |
| `<workload> is not in the mesh, so its traffic is measured from the callers' side only.` | A workload with no proxy that traffic reaches. |
| `Callers outside the mesh are drawn as one node: they have no proxy, so Istio cannot name them.` | The node `Callers outside the mesh` is drawn. |

## What Istio cannot tell

Kubescape's node agent, where it runs, records some of the calls below by their address ([Connections](connections.md)).

- **Unregistered TLS and TCP.** For TLS or TCP to a destination no ServiceEntry names, Istio records no host, SNI or IP in any metric label. Outbound shows one row for each caller, `Unregistered TLS or TCP traffic`, and cannot say where the calls went. A ServiceEntry for the destination names it: calls to a registered host carry the host. Istio's Telemetry API can add labels taken from Envoy's attributes, which may name such a destination. netatlas groups by the labels listed above only, so it does not read them yet ([What netatlas does not do yet](todo.md)).
- **Ambient without a waypoint.** ztunnel reports TCP only, so the edge has bytes and connections and no requests or error share, and, where the callee takes no waypoint, says `TCP only: no waypoint`. In ambient mode a call to a host that no label names is unattributed traffic, not unregistered. ztunnel names the destination of a call only when it knows a service or workload at the address the client connected to; otherwise it passes the connection through with no destination to name. For a ServiceEntry host, that address is one of the entry's `addresses`, or, for an entry that has none and whose `resolution` is not `NONE`, an address that istiod allocates and writes into the entry's status. ztunnel's DNS proxy answers with it when the pod's DNS goes through ztunnel. Istio turns DNS capture for ambient pods and istiod's address allocation on by default. A call to an entry with no `addresses` is unattributed when either is off, when the entry's `resolution` is `NONE`, or when the entry carries the label `networking.istio.io/enable-autoallocate-ip` set to `false`, because ztunnel then has no address to match.
- **Traffic behind a waypoint.** ztunnel names the waypoint as the destination, so the edge is drawn to the waypoint and carries its note. Figures per destination need the waypoint's own metrics, which netatlas does not read yet.
- **Egress gateways split the link.** With an egress gateway, "workload X calls host Y" is not in one series: X calls the gateway, and the gateway calls Y. netatlas shows both edges and says so. It does not join them.
- **DNS over UDP is not measured.** The Istio metrics netatlas reads do not count DNS over UDP: a sidecar does not proxy UDP, and the DNS proxy in ztunnel counts the requests it answers in its own metrics, which netatlas does not read. A call to kube-dns over UDP therefore never shows, and netatlas draws no idle edge to kube-dns, so it never calls one unused.
- **Callers outside the mesh.** A caller with no proxy is seen only by the callee's proxy. A sidecar cannot name it, so netatlas draws one node, `Callers outside the mesh`, with no workload name. In ambient mode ztunnel names such a caller, and netatlas draws it as its own workload. A workload outside the mesh is measured from its callers' side only, and the page says so.
- **Gateways are recognised by label.** An ingress edge is drawn for any pod with the label key `gateway.networking.k8s.io/gateway-name` (waypoints excepted), so a Gateway API egress gateway, which carries the same key, is drawn as if it were an ingress one. A gateway installed under other labels is drawn as an ordinary meshed workload, because a proxy role of `router` cannot tell an ingress gateway from an egress one. A pod whose proxy runs as a sidecar is never taken for a gateway or a waypoint, whatever labels it carries.

## The role

The chart's read role grants read access and nothing else:

- Get, list and watch on what netatlas watches: namespaces, pods and Services, DaemonSets and ReplicaSets (`apps`), Jobs (`batch`), EndpointSlices (`discovery.k8s.io`), Gateways, GatewayClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes and UDPRoutes (`gateway.networking.k8s.io`), Ingresses, IngressClasses and NetworkPolicies (`networking.k8s.io`), AuthorizationPolicies (`security.istio.io`), Gateways, ServiceEntries, Sidecars and VirtualServices (`networking.istio.io`), and CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies (`cilium.io`).
- Get, list and watch on two ConfigMaps and no other, with `resourceNames: [istio, cilium-config]`: `istio`, Istio's mesh config, and `cilium-config`, Cilium's settings, of which netatlas keeps only the ones that change what Cilium lets through ([What netatlas reads](cilium-network-policies.md#what-netatlas-reads)). RBAC lets a list or a watch read a ConfigMap named in `resourceNames` only when the request selects that name with `metadata.name`, and netatlas's does.
- On six of Kubescape's kinds, in the API group `spdx.softwarecomposition.kubescape.io`, only the verbs netatlas uses, and no watch: list on the two kinds of summaries, get and list on the images' lists of vulnerabilities and on the container profiles, which hold the connections Kubescape saw, and get on the full configuration scans and on the generated network policies, which are the NetworkPolicies it suggests ([What netatlas reads from Kubescape](findings.md#what-netatlas-reads-from-kubescape)).
- On two of Kubescape's kinds, in the API group `kubescape.io`, `list` alone: `rules` and `runtimerulealertbindings`, which hold the rules Kubescape knows and the rule bindings that apply them ([Alerts](alerts.md#the-role)).
- Get, list and watch on four kinds in the API group `rbac.authorization.k8s.io`: `roles`, `clusterroles`, `rolebindings` and `clusterrolebindings`, which netatlas checks against Krane's risk rules for the Access page. They hold no secret, and they name users and groups, which the page shows to whoever signs in ([Access](access.md#the-role)).
- Outside this role, `get` on `pods/log` in Kubescape's namespace, from a Role of its own and nowhere else, so that netatlas reads the log of Kubescape's node agent ([Alerts](alerts.md#the-role)).

This role grants nothing on Secrets ([What the chart creates](install.md#what-the-chart-creates) says what netatlas's own namespace grants it). Whatever logs in with this role can still read the secrets a pod spec, one of Kubescape's container profiles or a log in Kubescape's namespace may hold: [Keeping netatlas's tokens safe](clusters.md#keeping-netatlass-tokens-safe) says what to do.

0.2.0 added ServiceEntries, Sidecars and the ConfigMap to what the first release read, 0.3.0 added four of Kubescape's kinds, its results, and 0.4.0 two more, its container profiles and generated network policies. 0.6.0 added Services, Gateways and GatewayClasses, which tell which waypoint takes the calls to a workload, and 0.6.1 EndpointSlices, which name the pods each Service sends calls to, in any namespace. 0.11.0 added Ingresses and IngressClasses, the Gateway API's five route kinds, and Istio's Gateways and VirtualServices, which tell the ways into a cluster from outside it. 0.12.0 added Kubescape's rules and rule bindings, and, from a Role of its own in Kubescape's namespace, the log of its node agent. 0.13.0 added Roles, ClusterRoles, RoleBindings and ClusterRoleBindings.

The chart's access mode carries the same rules, and on EKS the [Terraform example](../examples/terraform/eks-access) maps netatlas's IAM role to the group the chart binds them to. A login whose access an earlier release gave can lack a rule this release reads: [Grant the access again](findings.md#grant-the-access-again) gives the command for each login.
