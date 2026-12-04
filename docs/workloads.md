# Workloads: every workload of a cluster, and a page for each

Workloads lists every workload of one cluster in one table: its pods, what its policies do to it, what Kubescape found in it and the calls Kubescape saw. The name of a workload opens its own page, with the tabs Summary, Findings and Behaviour. The list reads what the other pages read. It changes nothing in a cluster and starts no scan.

![The Workloads page of atlas-b: a row per workload grouped by namespace, with its kind, its pods, what its policies do to it, its critical and high vulnerabilities and failed controls, and the calls Kubescape saw](screenshots/workloads.png)

## The Workloads list

Choose Workloads in the views column, next to Overview at the top. It shows one cluster at a time: choose the cluster in the dropdown under the name netatlas, at the top of the views column. With All clusters chosen, the page says `Choose a cluster to see its workloads.` The address of one cluster's list is `/workloads/<cluster>`, and `/workloads` is the address for All clusters.

The page is headed `Workloads`. Under it a line says `Every workload of <cluster>, with what restricts it, the calls Kubescape saw and what Kubescape found.` Then come the filters and the table. A cluster that netatlas cannot read shows why, as the other pages do.

### The columns

| Column | What it shows |
|---|---|
| Workload | Its name, which opens its page. |
| Kind | Its kind, for example `Deployment`. |
| Pods | How many pods it has. |
| Policies | What the policies do to it. [The Policies cell](#the-policies-cell) lists the words. |
| Vulnerabilities | The critical and high vulnerabilities in the images of its own containers, headed `critical · high`. |
| Failed controls | The critical and high controls its configuration fails, headed `critical · high`. |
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

### The Vulnerabilities and Failed controls cells

A cell with counts reads `<critical> · <high>`, for example `0 · 9`. Where a side has no counts, the cell says `not scanned`, or `cannot read` when Kubescape holds a result that netatlas could not read ([Why a side has no results](findings.md#why-a-side-has-no-results)). The medium and low counts are on the [Findings](findings.md) page.

When netatlas cannot read Kubescape at all, each cell says why in the words the Overview uses: `reading Kubescape`, `Kubescape is not installed`, `may not read Kubescape's results` or `Kubescape is not answering` ([When Kubescape cannot be read](findings.md#when-kubescape-cannot-be-read)). While Kubescape is not answering, the cells show the counts read last, and the page says when they were read ([While Kubescape is not answering](#while-kubescape-is-not-answering)). A cell never shows 0 for something netatlas could not read. Where a cell says netatlas may not read Kubescape's results, the page gives the commands that grant the access again, as the Findings page does.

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
- Critical or high only: keeps a workload with a critical or high vulnerability or failed control. A workload with no counts is left out. When netatlas has not read Kubescape's findings at all, no workload has counts, so the table says `netatlas cannot tell which workloads have a critical or high finding: <state>.` with the state the cells would say: `reading Kubescape`, `Kubescape is not installed`, `may not read Kubescape's results` or `Kubescape is not answering`.
- Search: a part of a workload's name, in any case. The empty field shows `workload name`.

When the table has no row, it says why. `No workload matches these filters.` means the filters leave out every workload. `No pod runs in this cluster, so it has no workload to list.` means the cluster has none. `Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed.` means netatlas may not read the cluster's Pods ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)).

## A workload's page

The name of a workload opens its page, at `/workloads/<cluster>/<namespace>/<kind>/<name>`. The page starts with a link back, `All workloads in <cluster>`, then the namespace and the kind, the name, the `open` mark and, for an open workload, the reason it is open. Under it a bar of tabs, named `What <name> shows`, has three links: Summary, Findings and Behaviour. The tab you are on is marked as the current page, and each tab has an address of its own, so a link keeps it.

### Summary

The Summary tab has six cards, each with its figure:

| Card | What it shows |
|---|---|
| Pods | How many pods the workload has. |
| Policies | The first line of the Policies cell as the card's figure, and any other line under it. |
| Vulnerabilities | The counts of the Vulnerabilities cell, with `critical · high` under them. |
| Loaded | The vulnerabilities in packages the containers loaded, or why Kubescape gave none ([Loaded packages](findings.md#loaded-packages)). |
| Failed controls | The counts of the Failed controls cell, with `critical · high` under them. |
| Calls Kubescape saw | The Calls Kubescape saw cell. |

A card shows what its cell in the list shows, and where a card says netatlas may not read Kubescape's results or records, the tab gives the commands that grant the access again. Under the cards, one sentence says what Loaded means.

The Loaded card reads `<critical> · <high>` with counts, and when Kubescape still learns a container of the workload, `critical · high, so far: Kubescape is still learning a container of this workload` under it, because those counts can still grow. Without counts it says `not known yet` or `not known`, with the reason under it, or `not scanned` or `cannot read`. [Loaded packages](findings.md#loaded-packages) says what each means.

### Findings

The Findings tab is the workload's page as it was before Workloads had tabs: its figures, its containers with each image's vulnerabilities, its failed controls and its notes. [A workload's Findings tab](findings.md#a-workloads-findings-tab) describes it. Its address is the workload's address followed by `/findings`.

### Behaviour

The Behaviour tab lists what Kubescape saw each container of the workload do while it learned it: the programs it ran, the files it opened, its system calls and the Linux capabilities it used. [Behaviour](behaviour.md) describes it. Its address is the workload's address followed by `/behaviour`.

A workload that the cluster does not list answers 404 on every tab.

## The old address of a workload's findings

A workload's findings used to be at `/findings/<cluster>/<namespace>/<kind>/<name>`. That address answers 308 and leads to the Findings tab, at `/workloads/<cluster>/<namespace>/<kind>/<name>/findings`. It keeps the search of the address you opened: `?fixed=1` stays `?fixed=1`. A link or a bookmark to the old address keeps working.

## What is not here yet

The list has no column for who may call a workload, for the alerts Kubescape raises or for the account its pods run as, and no filter for exposed workloads or workloads with alerts. [What netatlas does not do yet](todo.md#workloads) lists what is left out and why.
