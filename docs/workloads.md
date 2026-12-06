# Workloads: every workload of a cluster, and a page for each

Workloads lists every workload of one cluster in one table: its pods, the service account they run as, what its policies do to it, how many ways into the cluster from outside it lead to it, what Kubescape found in it, the calls Kubescape saw and what Kubescape's node agent detected. The name of a workload opens its own page, with the tabs Summary, Findings, Behaviour, Alerts, Ways in and Access. The list reads what the other pages read. It changes nothing in a cluster and starts no scan.

![The Workloads page of atlas-b: a row per workload grouped by namespace, with its kind, its pods, what its policies do to it, how many ways into the cluster from outside it lead to it, its critical and high vulnerabilities and failed controls, how many alerts it raised in the last 24 hours, and the calls Kubescape saw](screenshots/workloads.png)

## The Workloads list

Choose Workloads in the views column, next to Overview at the top. It shows one cluster at a time: choose the cluster in the dropdown under the name netatlas, at the top of the views column. With All clusters chosen, the page says `Choose a cluster to see its workloads.` The address of one cluster's list is `/workloads/<cluster>`, and `/workloads` is the address for All clusters.

The page is headed `Workloads`. Under it a line says `Every workload of <cluster>, with what restricts it, its ways in from outside, the calls Kubescape saw and what Kubescape found.` Then come the lines about what netatlas could not read, the filters and the table: Kubescape's lines first ([While Kubescape is not answering](#while-kubescape-is-not-answering)), then the lines about the kinds the Ways in cells rest on ([The Ways in cell](#the-ways-in-cell)). A cluster that netatlas cannot read shows why, as the other pages do.

### The columns

| Column | What it shows |
|---|---|
| Workload | Its name, which opens its page. |
| Kind | Its kind, for example `Deployment`. |
| Pods | How many pods it has. |
| Runs as | The service accounts its pods run as, sorted and joined by commas, for example `recommender`. [A workload's Runs as and Access tab](access.md#a-workloads-runs-as-and-access-tab) says what it is read from. |
| Policies | What the policies do to it. [The Policies cell](#the-policies-cell) lists the words. |
| Ways in | How many ways into the cluster from outside it lead to it, one for each host and path, and where the first of them is. [The Ways in cell](#the-ways-in-cell) lists the words. |
| Vulnerabilities | The critical and high vulnerabilities in the images of its own containers, headed `critical · high`. |
| Failed controls | The critical and high controls its configuration fails, headed `critical · high`. |
| Alerts | How many alerts Kubescape's node agent raised about it in the 24 hours before netatlas's last read, under the words `last 24 h`. [The Alerts cell](#the-alerts-cell) lists the words. |
| Calls Kubescape saw | How many calls Kubescape's node agent saw it make or take, and the state of its record. |

A column of what netatlas does not read yet is not in the table. [What is not here yet](#what-is-not-here-yet) lists them.

### The Policies cell

| The cell says | What it means |
|---|---|
| `restricted both ways` | Policies allow only the calls the Policy map's panel lists, in and out ([Policy map](policy-map.md)). |
| `restricted both ways, vulnerable` | The same, and Kubescape found a critical or high vulnerability in its own containers. |
| `open` | No policy restricts who may call it ([Open workloads](open-workloads.md)). An open workload reads `open` on the first line, and its marks follow. |
| `open and vulnerable` | It is open and has a critical or high vulnerability in its own containers. It is the last line of the cell and takes the place of `open`, so such a workload never reads both. |
| The marks of the workload's box on the Policy map, for example `any caller`, `any caller on <ports>`, `may call anything` or `not all evaluated`, each on its own line | A rule leaves the workload open on a port or in a direction, or netatlas could not judge every policy that selects it. [Restricted workloads on the map](policy-map.md#restricted-workloads-on-the-map) says what each mark means. |
| `1 policy`, `2 policies` | The number of policies that select it, when the workload is not open and has no mark. |
| `cannot read its policies` | netatlas may not read a kind of policy that could select it. |

### The Ways in cell

The cell counts the lines that lead to the workload: one for each way and each host and path that leads to it, and one for a way that leads to it through no host and path of its own. The ways are a load balancer, a node port, an external IP, an Ingress, a Gateway API route, an Istio Gateway with its VirtualServices, a host port or host networking. [Exposure](exposure.md) lists each way and says how netatlas follows it, and [A workload's lines](exposure.md#a-workloads-lines) says what a line is. The cell is left-aligned, so the lines under its count start where the count does. Where netatlas could not read a kind a way rests on, the lines above the table say which, in the words [A kind netatlas may not read](exposure.md#a-kind-netatlas-may-not-read) lists, with the commands that grant the access again where the role refused it. The line that says a cluster serves no Gateway API is on the Exposure page only.

| The cell says | What it means |
|---|---|
| `0`, `1`, `2` | netatlas read every kind a way rests on, and that many lines lead to the workload for certain. A way that opens nothing is not counted. |
| `2 or more` | That many lines lead to it for certain, and more may: a line that is not sure of it, a way that may lead to a workload netatlas cannot name, or a kind netatlas could not read. |
| `cannot tell` | No line is sure to lead to it, and netatlas cannot rule out that one does. |

Under the count, the cell says where the workload is reached. The first line is the first host and path that surely leads to it through a way whose address is there, or, where none does, the first such address, or, where none does, the first line netatlas is sure of. It is followed by `and <n> more` for the other lines netatlas is sure of, for example `203.0.113.10, public address and 1 more` or `10.0.0.7, private address and 1 more`. A way whose address is not there yet is passed over for the first place and still counted in the `and <n> more`. A second line says `<n> cannot tell` for the n lines that may lead to the workload and that netatlas cannot tell. A `0`, and a `cannot tell` with no line behind it, have nothing under them.

The cell never says `0` for something netatlas could not read. The count says nothing about whether an address can be reached from the Internet, which netatlas does not know ([Exposure](exposure.md)). It does not read the workload's own policies either: [Policies](#the-policies-cell) says whether the workload is open.

### The Vulnerabilities and Failed controls cells

A cell with counts reads `<critical> · <high>`, for example `0 · 9`. Where a side has no counts, the cell says `not scanned`, or `cannot read` when Kubescape holds a result that netatlas could not read ([Why a side has no results](findings.md#why-a-side-has-no-results)). The medium and low counts are on the [Findings](findings.md) page.

When netatlas cannot read Kubescape at all, each cell says why in the words the Overview uses: `reading Kubescape`, `Kubescape is not installed`, `may not read Kubescape's results` or `Kubescape is not answering` ([When Kubescape cannot be read](findings.md#when-kubescape-cannot-be-read)). While Kubescape is not answering, the cells show the counts read last, and the page says when they were read ([While Kubescape is not answering](#while-kubescape-is-not-answering)). A cell never shows 0 for something netatlas could not read. Where a cell says netatlas may not read Kubescape's results, the page gives the commands that grant the access again, as the Findings page does.

### The Alerts cell

The cell counts the alerts of the workload that netatlas keeps and that are at or after the time of its last read less 24 hours. A count reads `or more` while a node agent's log was not read, or a read of it reached the 4 MiB netatlas reads at once, and when a line that could not be read, a part netatlas skipped or may have missed, or a line dated ahead that it left out is within the 24 hours the cell covers, in the log of a node agent or of a node whose node agent pod is gone. [Alerts](alerts.md) says where they come from and what netatlas cannot know. The cell never says `0` for something netatlas did not read.

| The cell says | What it means |
|---|---|
| `0`, `3` | netatlas read every node agent's log, and that many alerts of the last 24 hours are about the workload. |
| `3 or more` | That many are, and more may be: a node agent's log was not read, or a read of it reached the 4 MiB netatlas reads at once, netatlas could not list the node agents, or netatlas dropped alerts for its limit of 2,000 per cluster and the 24 hours reach back to the oldest alert it kept or before it ([Alerts](alerts.md#where-the-alerts-come-from)). Also, within the 24 hours: a line of a log could not be read, netatlas skipped or may have missed a part of a log, or it left out a line dated ahead, in the log of a node agent or of a node whose pod is gone ([What netatlas cannot know](alerts.md#what-netatlas-cannot-know)). |
| `reading the node agents` | netatlas has not finished its first read of the cluster's node agents. |
| `cannot list the node agents` | The API server did not answer the list of the node agent pods, and nothing was read before. |
| `Kubescape is not installed` | The cluster has no node agent and does not serve Kubescape's rules kind. |
| `no node agent runs` | The cluster has no node agent pod. |
| `may not read the node agent's log` | netatlas's role refuses the log of every node agent. [The refused log](alerts.md#the-refused-log) says what to do. |
| `no rule binding` | Kubescape has no rule binding in the cluster, and the workload has no alert in the last 24 hours. |

### The Calls Kubescape saw cell

The number counts one call for each peer, protocol and port, in each direction. A peer is another workload or an address outside the cluster. A call the workload made to a peer on a port and a call it took from that peer on the same port count twice. It is not a number of requests. The state of the record follows it, unless the record is complete:

| The cell says | What it means |
|---|---|
| `<n>` | Kubescape watched the workload's containers from their start and finished learning them. |
| `<n>, still learning` | Kubescape still learns a container: the number is what it saw so far. |
| `<n>, started late` | Kubescape started watching after a container was already running, so a call made before then is not counted. |
| `not recorded` | Kubescape has no record of one of the workload's own containers, or a record that ended otherwise than completed. |
| `cannot read` | Kubescape holds a record of one of the workload's own containers that netatlas could not read. |
| `no record` | Kubescape has no record of any container of the workload. |

[The state of the record](connections.md#the-state-of-the-record) says each state in full. When netatlas cannot read Kubescape's records, each cell says why instead:

| The cell says | When |
|---|---|
| `reading Kubescape` | netatlas has not finished its first read. |
| `Kubescape is not installed` | The cluster has no Kubescape. |
| `may not read Kubescape's records` | netatlas's role has no rule for them. The page gives the commands that grant the access again ([Grant the access again](findings.md#grant-the-access-again)). |
| `not served by this Kubescape` | This Kubescape does not serve the connections it saw. |
| `Kubescape is not answering` | The last read failed, and nothing with a record was read before. If a read before it held records, the cells show those instead ([While Kubescape is not answering](#while-kubescape-is-not-answering)). |

### While Kubescape is not answering

When Kubescape stops answering after netatlas read it, the cells keep the last read, which may be hours old. The page then says so above the table, one line for each source that is not answering and whose last read the page shows:

- `Kubescape is not answering; findings read at <time>.`
- `Kubescape is not answering; connections read at <time>.`

The time is in your own time zone. A container that finished learning since the connections were read still reads `still learning` until Kubescape answers again. The Summary tab of a workload gives the same lines above its cards.

### The order, the groups and the filters

The workloads are in groups by namespace. A group's row names the namespace and its count, `1 workload` or `3 workloads`. The most severe come first, in the groups and in each group: by the critical, then high, medium and low counts of both sides added together, as [Findings](findings.md#the-workloads-tab) orders them, and by name when two are alike. A workload with no counts comes last.

The filters are in the address, so a link keeps them, and they work without scripts. With scripts, each choice applies at once. Without them, a `Filter` button sends them. Enter in the search sends them either way.

- Namespaces: the namespaces to show.
- Open only: keeps the open workloads.
- Exposed only: keeps the workloads whose Ways in cell is not `0`, so a workload that reads `cannot tell` stays, because netatlas cannot rule out that a way leads to it.
- Critical or high only: keeps a workload with a critical or high vulnerability or failed control. A workload with no counts is left out. When netatlas has not read Kubescape's findings at all, no workload has counts, so the table says `netatlas cannot tell which workloads have a critical or high finding: <state>.` with the state the cells would say: `reading Kubescape`, `Kubescape is not installed`, `may not read Kubescape's results` or `Kubescape is not answering`.
- With alerts: keeps the workloads whose Alerts cell is a number of 1 or more, with or without `or more`. A workload whose cell holds words is left out, so where the cells hold words and no count, the table says `netatlas cannot tell which workloads have an alert: <state>.` with the state the cells say, for example `may not read the node agent's log`, and never `No workload matches these filters.` The address takes it as `alerts=1`.
- Search: a part of a workload's name, in any case. The empty field shows `workload name`.

After a filter changes, and once the filters have not changed for a second, a screen reader hears how many workloads are left, for example `2 workloads match these filters.` The count reads `or more` while Critical or high only is on and Kubescape's findings are not all read, which is when netatlas has no read of them, some of Kubescape's results could not be read, or Kubescape is not answering and the rows are the last read, and while With alerts is on and a workload it left out has an Alerts cell that is not a certain `0`, because that workload may have an alert the count lacks. With no workload left it hears the sentence the table shows, for example `No workload matches these filters.`, except while the count may be short: it then hears `0 or more workloads match these filters.`, since a workload netatlas left out may match. A sentence that gives a reason, such as `netatlas cannot tell which workloads have an alert: ...`, is heard as it is. It hears nothing when the page opens or refreshes by itself.

When the table has no row, it says why. `No workload matches these filters.` means the filters leave out every workload. `No pod runs in this cluster, so it has no workload to list.` means the cluster has none. `Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed.` means netatlas may not read the cluster's Pods ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)).

## A workload's page

The name of a workload opens its page, at `/workloads/<cluster>/<namespace>/<kind>/<name>`. The page starts with a link back, `All workloads in <cluster>`, then the namespace and the kind, the name, the `open` mark and, for an open workload, the reason it is open. Under it a bar of tabs, named `What <name> shows`, has six links: Summary, Findings, Behaviour, Alerts, Ways in and Access. The tab you are on is marked as the current page, and each tab has an address of its own, so a link keeps it.

### Summary

The Summary tab has nine cards, each with its figure:

| Card | What it shows |
|---|---|
| Pods | How many pods the workload has. |
| Runs as | The Runs as cell. |
| Policies | The first line of the Policies cell as the card's figure, and any other line under it. |
| Ways in | The count of the Ways in cell, without the lines under it. |
| Vulnerabilities | The counts of the Vulnerabilities cell, with `critical · high` under them. |
| Loaded | The vulnerabilities in packages the containers loaded, or why Kubescape gave none ([Loaded packages](findings.md#loaded-packages)). |
| Failed controls | The counts of the Failed controls cell, with `critical · high` under them. |
| Alerts | The count of the Alerts cell, with `last 24 h` under it. |
| Calls Kubescape saw | The Calls Kubescape saw cell. |

A card shows what its cell in the list shows, and where a card says netatlas may not read Kubescape's results or records, the tab gives the commands that grant the access again. Where the Alerts card says netatlas may not read the node agent's log, [The refused log](alerts.md#the-refused-log) says what to do. Under the cards, one sentence says what Loaded means.

The Loaded card reads `<critical> · <high>` with counts, and when Kubescape still learns a container of the workload, `critical · high, so far: Kubescape is still learning a container of this workload` under it, because those counts can still grow. Without counts it says `not known yet` or `not known`, with the reason under it, or `not scanned` or `cannot read`. [Loaded packages](findings.md#loaded-packages) says what each means.

### Findings

The Findings tab is the workload's page as it was before Workloads had tabs: its figures, its containers with each image's vulnerabilities, its failed controls and its notes. [A workload's Findings tab](findings.md#a-workloads-findings-tab) describes it. Its address is the workload's address followed by `/findings`.

### Behaviour

The Behaviour tab lists what Kubescape saw each container of the workload do while it learned it: the programs it ran, the files it opened, its system calls and the Linux capabilities it used. [Behaviour](behaviour.md) describes it. Its address is the workload's address followed by `/behaviour`.

### Alerts

The Alerts tab lists what Kubescape's node agent detected about this workload, newest first, in the table of the [Alerts](alerts.md#the-columns) page without its Cluster column. Above it a line says `What Kubescape's node agent detected in <namespace> / <name>, newest first, read from its log.` The tab has no line about the read, no filters and no list of rules in force: they are on the Alerts page. Where the workload has no alert but its cluster's logs were read, the tab says `No alert of this workload in the node agents' logs read since <time>. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.` Its address is the workload's address followed by `/alerts`. The Time column shows the day of an alert that is not of today, as the page does. The notes about what netatlas could not read, and the words that say why there is no alert, are the page's ([Every state](alerts.md#every-state)): a workload with no alert kept shows the state of its cluster, or the sentence that says what netatlas read and since when.

### Ways in

The Ways in tab lists each line that leads to the workload, one row for each host and path, with the cells of the way it goes through ([A workload's lines](exposure.md#a-workloads-lines) says what a line is). Its address is the workload's address followed by `/ways-in`. Above the table a line says `The ways into <name> from outside <cluster>. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.`

The table is named `Ways in to <name>`. Its columns are:

| Column | What it shows |
|---|---|
| Host and path | The line's host and path, for example `shop.example.com/cart`, with `, maybe` after it where netatlas is not sure the line leads to the workload. A line with no host and path of its own says `by its address only`, with `, maybe` where it is not sure. |
| Address | Where the way the line goes through is reached, as on the Exposure page. |
| Ports | The ports that way takes. |
| Through | The object that opens the way, for example `Ingress exposure / storefront`, and under it the notes about the way, which say why netatlas is not sure of a line. A way with several lines repeats its notes under each of them. |
| Who may connect | Who the object itself lets in. |

Each line shows the address and ports of the server, listener or TLS host it is on: an Istio route with an HTTP server on port 80 and a TCP route on 5432 gives its host line port 80 and its line with no host port 5432. The map's panel gives the same ones. A route on a server of an Istio Gateway whose port nothing outside carries is no way in, so it gives its workload no line, and the way's row on [Exposure](exposure.md) says which port nothing leads to. netatlas cannot tell this for a Gateway API listener or an Ingress, whose lines show as a way in. The rows are in the order of the lines: the host and paths first, in the order of their text, and then the lines reached by an address only. A line netatlas is not sure of is listed too, with `, maybe` and the note that says why. A line is on the tab of each workload netatlas names behind its way. What a way may also lead to and netatlas cannot name is on no workload's tab: it is on the Exposure page, with a note.

What netatlas could not read is above the table, since it may hide a way in, in the lines [A kind netatlas may not read](exposure.md#a-kind-netatlas-may-not-read) lists. With no way to list, the tab says why: `Nothing opens <name> to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.` where netatlas read everything and no open way may lead to a workload it cannot name. Otherwise the tab says `netatlas found no way in to <name> in what it could read.`: a kind was not read, or a way that is open somewhere in the cluster may lead to a workload netatlas cannot name, which the notes on the Exposure page say.

### Access

The Access tab names the service accounts the workload's pods run as and lists what Krane's risk rules say about them and the groups they belong to. [Access](access.md#a-workloads-runs-as-and-access-tab) describes it. Its address is the workload's address followed by `/access`.

A workload that the cluster does not list answers 404 on every tab.

## The old address of a workload's findings

A workload's findings used to be at `/findings/<cluster>/<namespace>/<kind>/<name>`. That address answers 308 and leads to the Findings tab, at `/workloads/<cluster>/<namespace>/<kind>/<name>/findings`. It keeps the search of the address you opened: `?fixed=1` stays `?fixed=1`. A link or a bookmark to the old address keeps working.

## What is not here yet

[What netatlas does not do yet](todo.md#workloads) lists what is left out and why.
