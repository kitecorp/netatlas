# Findings: Kubescape's results per workload

The Findings view shows what Kubescape found in each workload of a cluster: the vulnerabilities in its images and the controls its configuration fails. netatlas starts no scan. It reads the results Kubescape stores in the cluster, with the login it reads that cluster with.

![The Findings view of atlas-b: a row per workload, grouped by namespace with each namespace's totals, with its critical, high, medium and low vulnerabilities, a Loaded column with the critical and high ones in packages the containers loaded, its failed controls and the time of each scan, the open workloads marked, not scanned where Kubescape has no result, and the filters above the table](screenshots/findings.png)

## Install Kubescape

Kubescape is a separate project, which netatlas's chart can install for you in each cluster you want findings for: turn it on there first ([Kubescape](kubescape.md)). This section installs it with Kubescape's own chart instead, for a cluster that keeps a Kubescape of its own. A cluster without Kubescape shows `Kubescape is not installed in this cluster` on its Findings page, with a link to this section.

netatlas 0.15.0 was tested with Kubescape's Helm chart `kubescape-operator`, version 1.42.0, which serves the API version `v1beta1`. No other version was tested.

### The values

Write `kubescape-values.yaml`. The first and last values are always needed. Delete the others if they do not apply to you; `kubescape:` and `skipUpdateCheck: true` go together.

```yaml
capabilities:
  continuousScan: enable
  # Only where Kubescape's node agent does not run:
  nodeSbomGeneration: disable
  # Only to send nothing to version-check.ks-services.co:
  kubescapeOffline: enable
kubescape:
  skipUpdateCheck: true
continuousScanning:
  matchingRules:
    namespaces: []
```

| Value | What it does | When to set it |
|---|---|---|
| `capabilities.continuousScan: enable` | Kubescape stores a full scan of each workload, with the name of every failed control and the paths to fix. With it off, Kubescape stores only each failed control's ID and severity. It also scans a Deployment again when the Deployment changes. | Always. |
| `continuousScanning.matchingRules.namespaces: []` | An empty list means every namespace. The chart's default is the namespace `default` only. The chart's rule for continuous scanning matches Deployments. | Always. |
| `capabilities.nodeSbomGeneration: disable` | The chart's default is `enable`: Kubescape then waits for its node agent to list the packages in each image, and scans no image without it. With `disable`, Kubescape's image scanner pulls each image and lists its packages itself. | Only where Kubescape's node agent does not run. It does not start on Docker Desktop's kernel, so a kind cluster on Docker Desktop needs it. |
| `capabilities.kubescapeOffline: enable` and `kubescape.skipUpdateCheck: true` | Each stops one daily report or update check to `version-check.ks-services.co`: the first the operator's, the second the scanner's, which is a separate switch. | Only when you want nothing sent there. |

To send no result to a provider either, leave `server`, `account` and `accessKey` empty, which is the chart's default. Kubescape then connects to no provider, and its chart keeps the results in the cluster.

### Install it

Run this in each cluster:

```sh
helm upgrade --install kubescape kubescape-operator --repo https://kubescape.github.io/helm-charts/ --version 1.42.0 -n kubescape --create-namespace -f kubescape-values.yaml
```

Kubescape serves its results through an API that the cluster's API server forwards to Kubescape's storage. netatlas can read them once this says `True` under `AVAILABLE`:

```sh
kubectl get apiservice v1beta1.spdx.softwarecomposition.kubescape.io
```

Results then take a few minutes. Kubescape's image scanner is ready only after it has downloaded its vulnerability database, which took about 3 minutes in the install tested. [Why a side has no results](#why-a-side-has-no-results) says what to expect before then.

The chart installs more than netatlas reads. Two of its parts reach across the whole cluster, and netatlas reads neither:

- An admission webhook. Kubernetes sends it every pod that is created, changed or deleted, every `exec`, `attach` and `port-forward` into a pod, every change to a role or a role binding, and every new NetworkPolicy.
- The node agent, a DaemonSet with a pod on every node. The chart runs it while any value under `capabilities` that needs it is `enable`, and by default five are: `relevancy`, `runtimeObservability`, `networkPolicyService`, `nodeProfileService` and `seccompProfileService`. Without it, set `capabilities.nodeSbomGeneration: disable`, or Kubescape scans no image ([The values](#the-values)).

To install Kubescape without the webhook, add this to `kubescape-values.yaml`. The install this page was tested with kept the webhook.

```yaml
capabilities:
  admissionController: disable
```

Kubescape's own documentation describes the rest.

### The hosts it calls

The install tested, with the values above, is set up to call these hosts:

| Host | Called by | Why |
|---|---|---|
| `quay.io` | the cluster's nodes | They pull Kubescape's images. |
| `grype.anchore.io` | the `kubevuln` pod, Kubescape's image scanner | It downloads the vulnerability database of Grype, the scanner it uses, each time it starts. |
| `github.com` | the `kubescape` pod, Kubescape's configuration scanner | It downloads its policy library on every scan. GitHub serves the files from its own asset host. |
| the registry of each workload's images, for example `docker.io` | the `kubevuln` pod | It pulls each image to list its packages, as it does with `capabilities.nodeSbomGeneration: disable`. |
| `version-check.ks-services.co` | the `operator` and `kubescape` pods | A daily report and an update check, which the two values above switch off. |

## What the Findings view shows

Choose Findings in the views column, under Security. It shows one cluster at a time: choose the cluster in the dropdown under the name netatlas, at the top of the views column, which is the side menu. With All clusters chosen, the view says `Choose a cluster to see its findings.` What Kubescape's node agent detected while workloads ran is not here: it has [its own page](alerts.md), under Security after Findings.

Above the table, `Kubescape · newest scan` gives the time of the newest scan of anything in the cluster that netatlas joined to a workload. Times show as `HH:MM` in your browser's time zone. The list `Data sources`, which opens from the header of every page, has the line `Kubescape, 1 of 2`: the clusters netatlas could read Kubescape in, out of all.

### The Overview

The Overview has two columns for findings, `Vulnerabilities in workloads` and `Failed controls in workloads`. Each is headed `critical · high`, and a cell reads for example `3 · 11`: the critical and high counts of the cluster's totals ([How netatlas counts](#how-netatlas-counts)).

A cluster whose Kubescape cannot be read says why in one cell across both columns: `reading Kubescape`, `Kubescape is not installed`, `may not read Kubescape's results` or `Kubescape is not answering`. A column that no workload has a result in says `no results yet`, or `cannot read` when Kubescape holds a result for that column that netatlas could not read, or netatlas cannot read the cluster's Pods to join the results to ([Why a side has no results](#why-a-side-has-no-results)). netatlas never shows a zero for something it could not read.

The list of what needs attention starts with `Open and vulnerable`: `<cluster>: N open workloads with critical or high vulnerabilities`. It opens the cluster's Findings with only open workloads, the lowest severity high and the vulnerabilities side chosen. While Kubescape is not answering, the count is from the last findings read, and the item adds `Findings read at 14:01.`

Each tab has a title of its own in the browser's tab: `Findings · atlas-b · netatlas` for the Workloads tab and `Other resources · Findings · atlas-b · netatlas` for the Other resources tab. A filter does not change either title.

### The Workloads tab

The tab lists the cluster's workloads in groups by namespace, the most severe first: by critical, then high, medium and low, and never by their sum. A workload with no counts on either side comes last. Each group starts with its total, `N workloads, total`, and how many of them are open.

Each row has the workload's name, which opens its Findings tab (at `loaded=1` when `Only in loaded packages` is on, so the choice stays), its kind, an `open` mark and two sides, `Vulnerabilities` and `Failed controls`. Each side has the counts of critical, high, medium and low, and the time of its scan. A critical or high count above 0 stands out. A column `Loaded` follows the vulnerabilities, with the critical and high vulnerabilities in packages the containers loaded, or the reason Kubescape gave none ([Loaded packages](#loaded-packages)).

- Vulnerabilities are those in the images of the workload's own containers.
- Failed controls are the controls Kubescape checked on the workload's configuration and that failed.

A workload is open when no NetworkPolicy and no ALLOW AuthorizationPolicy restricts who may call it (none selects it for ingress, or the ones that do let every caller in) and no DENY AuthorizationPolicy refuses every request to it. [Open workloads](open-workloads.md) says what the `open` mark means, and what `open and vulnerable` adds.

Where a side has no counts, its cell says `not scanned`, or `cannot read` when the result was there but netatlas could not read it ([When Kubescape cannot be read](#when-kubescape-cannot-be-read)). A group says `none scanned` when none of its rows has counts on that side. Under the scan time of the vulnerabilities, a row adds `1 of 2 containers scanned` when only some of the workload's own containers have a result: its counts then add up those containers alone.

Kubescape leaves out some namespaces by default. The chart's value `excludeNamespaces` is `kubescape,kube-system,kube-public,kube-node-lease,kubeconfig,gmp-system,gmp-public`, so a workload in one of them says `not scanned`. [Why a side has no results](#why-a-side-has-no-results) lists the other causes.

The filters are in the URL, so a link keeps them, and they work without scripts. With scripts, each choice applies at once. Without them, a `Filter` button appears and sends the filters. Enter in Search sends them either way.

- Namespaces: the namespaces to show.
- Lowest severity: keeps the workloads with a count at that severity or above, on the sides chosen.
- In: both sides, vulnerabilities only, or failed controls only.
- Open only: keeps the open workloads.
- Scanned only: keeps the workloads with counts on the sides chosen.
- Only in loaded packages: counts only the vulnerabilities in packages the containers loaded ([Loaded packages](#loaded-packages)). It is off at the start.
- Search: a part of a workload's name, sent with Enter.

After a filter changes, and once the filters have not changed for a second, a screen reader hears how many workloads are left on the Workloads tab, or how many resources on the Other resources tab, for example `2 workloads match these filters.` or `3 resources match these filters.` The count reads `or more` where netatlas could not read some of Kubescape's results, or Kubescape is not answering. With no row left it hears the sentence the table shows, for example `No workload matches these filters.`, except while the count may be short: it then hears `0 or more workloads match these filters.` or `0 or more resources match these filters.`, since a result netatlas could not read may match. A sentence that gives a reason is heard as it is. It hears nothing when the page opens or refreshes by itself.

When the table has no row, it says why. `No workload matches these filters.` means the filters leave out every workload of the cluster. `No pod runs in this cluster, so it has no workload to list.` means the cluster has none. `Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed.` means netatlas may not read the cluster's Pods ([A kind netatlas may not read](clusters.md#a-kind-netatlas-may-not-read)).

### A workload's Findings tab

The name of a workload opens its page at the tab Findings. [Workloads](workloads.md#a-workloads-page) describes the head of the page, with the namespace, the kind and the `open` mark, and its tabs. The tab's address is the workload's address followed by `/findings`. The old address, `/findings/<cluster>/<namespace>/<kind>/<name>`, answers 308 and leads there. The tab starts with figures: its vulnerabilities, its loaded vulnerabilities ([Loaded packages](#loaded-packages)), its failed controls, and the number of Istio's containers it has, which appears only for a workload that has some. Where only some of its own containers have a result, the vulnerabilities figure names the others: `1 of 2 containers scanned, not worker`. A figure with no counts says `not scanned` or `cannot read`.

Under Containers, each of the workload's own containers shows its image, its counts of every grade, including a grade with 0, and the time of its scan, and under them its `Loaded` line ([Loaded packages](#loaded-packages)). A container with no counts says `not scanned`, or `cannot read` when Kubescape holds a result about it that netatlas could not read. Below it is the image's list of vulnerabilities: the CVE, its severity, the package and its version, and the version that fixes it. The list has the most severe first. Has a fix shows only those with a fix, and Show all brings the rest back. A fix that names no version reads `fixed, version not given`, and a vulnerability that Kubescape does not call fixed reads `not fixed`.

Under Failed controls, each control has its ID, which links to Kubescape's documentation page for that control, its name, its severity and its paths to fix: the path Kubescape gives to change, or else the path that failed. The critical and high controls show at once, and the rest are behind `Show the other N` with their severities. A control shows two paths, then `N more paths`, which opens the rest in place. A control with no stored path reads `no path to fix given`. Without a full scan, the table has only the ID and the severity, and the page says to turn continuous scanning on. A scan that failed no control says `No failed controls.` When the workload has no counts for its controls, the section says `not scanned` or `cannot read`.

When an image's list or a workload's full scan is larger than 8 MiB, a note says so, and the counts still show. A note also says when a list or a scan cannot be shown, with the reason after a colon. `netatlas could not get Kubescape's list for this image: <reason>.` means the request failed, for example because Kubescape's storage did not answer or the API server answered 500. `netatlas could not read Kubescape's list for this image: <reason>.` means the answer lacked something netatlas needs. A workload's scan has the same two notes, with `scan of this workload` in place of `list for this image`. An image's list that has been removed from Kubescape says `Details not available`. While Kubescape is not read, netatlas asks it for no list and no scan: the page shows the counts last read, if any, and the state of Kubescape.

### Istio's containers

The containers Istio adds to a pod (`istio-proxy`, `istio-init` and `istio-validation`) are listed apart on a workload's Findings tab. They are not in the workload's totals, in the cluster's totals or in any mark. Kubescape's cleanup deletes their results when its storage restarts and every 6 hours, until its next scan, so totals with them would fall and rise during the day. The sidecar image is also the mesh's to upgrade, and is the same in every workload.

### Other resources

The Other resources tab lists Kubescape's configuration results about things that are not workloads, for example Services, ConfigMaps, ServiceAccounts, NetworkPolicies, Namespaces and Nodes. Each row has the kind, the namespace, the name and the failed controls by severity, with the time of the scan.

A result is listed under the namespace of the thing it is about. A result about a ServiceAccount with its role and binding is listed under the ServiceAccount's namespace, and its row names the role and the binding. A thing with no namespace, a Namespace for example, shows `cluster-wide`, and it is listed only while no namespace is chosen. Only the Namespaces, Lowest severity and Search filters apply to this tab. A screen reader hears how many resources a filter leaves on this tab, as the Workloads tab says: `1 resource matches these filters.`

When the table has no row, it says why. `No resource matches these filters.` means the filters leave out every resource there is. `Kubescape has no configuration results about other resources yet.` means there is none to show. `Kubescape has no configuration results about other resources that netatlas can read.` means the same where Kubescape also holds a configuration result netatlas could not read, which may be about another resource.

### Loaded packages

Kubescape can tell which of a container's vulnerabilities are in packages the container loaded. It counts a package as loaded when the container ran or opened one of its files while Kubescape learned it. Kubescape compares the paths it recorded with the paths of each package's files, so a program run under another name of the same file is not counted. A package not used then may still be used later, so a vulnerability outside the loaded counts may still matter. Kubescape calls this relevancy, and its chart turns it on by default, which netatlas's chart does not change ([The values netatlas's chart sets](kubescape.md#the-values-netatlass-chart-sets)).

Under the Findings table, and under the figures of a workload's Findings tab, one sentence says what Loaded means: `Loaded: vulnerabilities in a package with a file at a path the container ran or opened while Kubescape learned it. A package not used then may still be used later.`

#### When Kubescape gives loaded counts

With Kubescape's default settings, it gives loaded counts only for a container it watched from its start, and not for a container it started watching after the container was already running. netatlas does not start the scan that makes them and does not count them itself: it reads the counts from Kubescape's summary of the container. A summary that names no loaded list has no loaded counts, whatever else it holds, and netatlas never reads that as 0. A summary that names a loaded list and gives no loaded count for a grade has 0 loaded for that grade.

#### Counts so far

Kubescape asks for a scan while it still learns a container: its operator asks for one each time a record that still learns is added or changed, and its image scanner accepts such a record. The loaded counts of a container Kubescape still learns are therefore the counts of the packages loaded so far, and they can grow until it stops. netatlas marks them `so far` wherever it shows them, and only for a container Kubescape still learns. A workload's counts are `so far` when any container it adds up is.

That is what Kubescape's source says it does, and netatlas has not seen it on a running cluster. The mark appears only for a container netatlas knows Kubescape still learns, so it is right either way.

#### The Loaded column

The Findings table has a column `Loaded` after the vulnerabilities, headed `critical · high`. Its cells read:

| The cell says | What it means |
|---|---|
| `0 · 8` | The critical and high vulnerabilities in the loaded packages of the workload's containers. |
| `0 · 8 so far` | The same, and Kubescape still learns a container of the workload, so the counts can still grow ([Counts so far](#counts-so-far)). |
| `not known yet` | Kubescape still learns a container of the workload, so loaded counts may follow. |
| `not known` | Kubescape gave no loaded counts for a container of the workload. |
| `not scanned`, `cannot read` | As in the vulnerabilities column ([The Workloads tab](#the-workloads-tab)). |

A workload's loaded counts add up its own containers' only when Kubescape gave loaded counts for every container it scanned. If it gave none for one of them, the workload reads `not known`, because a sum of the others would read as the whole. A workload reads `not known yet` only when each container without counts is one Kubescape still learns. Istio's containers change none of this.

The reason for a state is said once, under the table, and only for a state a listed workload has:

- `not known yet: Kubescape is still learning a container of the workload.`
- `so far: Kubescape is still learning a container of the workload, so its loaded counts can still grow.`
- `not known: Kubescape gave no loaded counts for a container of the workload.`

`not known` does not say why Kubescape gave none. One cause is a container Kubescape started watching after it was already running. Others may apply, and netatlas cannot tell which.

A namespace's row holds a sum of loaded counts only when every workload its Vulnerabilities sum counts has loaded counts. Otherwise its cell is empty, because a sum of some of the workloads would read as the whole. A workload that is not scanned is in neither sum. The sum ends with `so far` when a workload it adds up is so far.

#### Only in loaded packages

The checkbox `Only in loaded packages` is off at the start, and is in the address as `loaded=1`. With it on, the Vulnerabilities cells and the group rows count the loaded vulnerabilities, and the header of the group gains the line `only in loaded packages`. The filters Scanned only and Lowest severity read them too, and so does the order: the namespaces and the workloads in each are ordered by the loaded counts their rows have, including a namespace whose own Loaded cell is empty. A workload whose loaded counts are not known counts as a workload with no counts on that side, as a workload not scanned does, so Scanned only leaves it out. The Other resources tab has no such checkbox.

#### On a workload's Findings tab

The tab has a `Loaded` figure after Vulnerabilities, with the total of the loaded vulnerabilities and the grades above 0 under it, for example `10` and `8 high, 2 medium`. When Kubescape gave none, the figure says `not known yet` or `not known`, with the reason of the workload under it: `Kubescape is still learning a container of this workload` or `Kubescape gave no loaded counts for a container of this workload`. With counts that are so far, the note ends `so far: Kubescape is still learning a container of this workload`, after the grades.

Each container has a line `Loaded` with its counts of every grade, for example `0 critical 8 high 2 medium 0 low 0 other`. A container without counts has `<word>: <reason>` there, said of this container: `not known yet: Kubescape is still learning this container` or `not known: Kubescape gave no loaded counts for this container`. A container whose counts are so far has the words in place of the grades: `0 · 8 so far: Kubescape is still learning this container`. Its grades are in the Loaded figure above.

Beside `Has a fix` and `Show all`, each image's list has a switch: `Only loaded` lists the vulnerabilities of the packages the container loaded, and `All packages` brings the rest back. The switch is for the whole page and is in the address as `loaded=1`, and each switch keeps the other. The line over the list then says `<n> of <m> in loaded packages, most severe first`. For a container without loaded counts, the page shows `netatlas has no list of loaded packages for this container.` in place of the list, after its `Loaded` line. A loaded list that Kubescape no longer holds says `Details not available. Kubescape's list of the packages this container loaded is no longer in the cluster. The counts above come from its summary.` When the full list is the one that is gone, the same title is followed by `Kubescape's full list for this image is no longer in the cluster. The counts above come from its summary.` The note names the list you asked for. Every note shown in place of a loaded list has the `All packages` switch beside it, so the way back to the full list is always on the page.

### How netatlas counts

- netatlas counts per workload. A result joins a workload by its namespace, kind and name. A vulnerability result also names a container, which must be one of the workload's containers now, so the old result of a renamed container is not counted. Where a container has two results, netatlas uses the newer.
- A workload's counts add up its own containers. One vulnerability in an image that three workloads run counts three times, once in each workload, and the cluster's total adds the three. Kubescape's own sums can differ, for example because they also count Istio's containers, and the results of workloads that are gone until its cleanup removes them.
- The columns are critical, high, medium and low. Kubescape's grades below low, negligible and unknown, are counted together as `other`, which a workload's Findings tab shows and the table does not.
- A workload with no pod is not a workload for netatlas, for example a Deployment scaled to zero. Kubescape's results about it are neither listed nor counted.

### When Kubescape cannot be read

netatlas asks Kubescape every 60 seconds. What each answer shows:

| What netatlas says | What it means |
|---|---|
| `Reading Kubescape's results.` | netatlas has not finished its first read of the cluster. |
| `Kubescape is not installed in this cluster` | The cluster has no Kubescape API. It links to [Install Kubescape](#install-kubescape). The results netatlas held are dropped. |
| `netatlas may not read Kubescape's results here` | The login netatlas reads the cluster with has no rule for Kubescape's results. The page shows the commands that fit the cluster's login, its own first ([Grant the access again](#grant-the-access-again)). The results netatlas held are dropped. |
| `Kubescape has not answered since 14:02: <reason>.` | The last read failed, for example `Kubescape's storage did not answer` while its storage restarts, `the API server answered 500`, or `the API server answered 404` when a later page of one of its lists is answered with 404. The page keeps the last results read, under `These are the findings read at 14:01.`, and the read goes on. |
| `netatlas could not read 1 of Kubescape's results, so it is not counted.` or `netatlas could not read 3 of Kubescape's results, so none of them is counted.` | A result was emptied or lacks a field netatlas needs. Kubescape answers its lists with emptied results unless the request asks for the full ones, which netatlas does. If a Kubescape answers emptied results anyway, netatlas shows no zero for them. Under `Which results, and why`, one line gives each result's namespace, name, side and reason: `<namespace>/<name> (vulnerabilities): <reason>` or `<namespace>/<name> (configuration): <reason>`, or `A result with no name (<side>): <reason>` when its metadata has no namespace or no name. For example, `shop/deployment-recommender-app (vulnerabilities): it has no kubescape.io/timestamp annotation in seconds`. The reason of an emptied result is `Kubescape's API answered it without its results`. A result about a workload makes that side of the workload's row say `cannot read`, and a result about one of its own containers does so on that container's card too. A result about one of Istio's containers marks only that container's card, and a result that names no workload, or names a thing that is not a workload, marks no row. The banner links to this section. |

## Why a side has no results

When no workload has a result on a side, the Findings page says `Kubescape has no vulnerability results yet.` or `Kubescape has no configuration results yet.` above the table, and the Overview says `no results yet`. A zero would read as `none found`, so netatlas shows none. A result that joins no workload, and a result netatlas could not read, count for nothing.

The causes below are those of a side Kubescape holds no result for.

No vulnerability results:

- Kubescape has not scanned an image yet. It starts scanning only after its image scanner has downloaded its vulnerability database, and then scans the image of each running pod, except as the next cause says. A new pod's image takes seconds to minutes.
- The workload was already running when Kubescape's node agent started, for example because it ran before Kubescape was installed. The node agent did not see its containers start, so it marks its record of them as partial, and with the chart's defaults Kubescape's image scanner does not scan from a partial record. The scanner's log, `kubectl -n kubescape logs deployment/kubevuln`, then says `container profile is partial (workload restart required)`, and the workload can stay without a vulnerability result. Restart the workload, for example with `kubectl -n <namespace> rollout restart deployment/<name>`: the node agent then sees its new containers start, and its record of them is not partial.
- Kubescape's node agent does not run, and the install keeps `capabilities.nodeSbomGeneration` at `enable`. Kubescape then waits for the node agent and scans no image. Set it to `disable` ([The values](#the-values)).
- The workloads are in a namespace Kubescape leaves out ([The Workloads tab](#the-workloads-tab)).
- A result that Kubescape does not mark `ready` is not counted.

No configuration results:

- No scan has run yet. With the chart's defaults and no provider, Kubescape starts no scan when it is installed. It runs two scheduled scans, each once a day, at a time the chart picks when you install. With continuous scanning on, it also scans the Deployments when its operator starts, and a Deployment again when it changes.
- The workloads are in a namespace Kubescape leaves out.

A side Kubescape holds a result for that netatlas could not read is a different case, because waiting for a scan would not change it. The page then says `Kubescape has vulnerability results that netatlas cannot read.` or `Kubescape has configuration results that netatlas cannot read.` instead, with a link to [When Kubescape cannot be read](#when-kubescape-cannot-be-read), and the Overview says `cannot read`. The Overview says `cannot read` too when netatlas cannot read the cluster's Pods, which it needs to join a result to a workload. The page then has no note for either side, and its table says `Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed.`

Full scans, which give the names of the failed controls and the paths to fix, exist only with continuous scanning on. Without them, a workload's Findings tab lists each failed control by its ID and severity, and says `Kubescape stores control names and paths to fix only with continuous scanning on: set capabilities.continuousScan: enable in its chart values.`

## Grant the access again

netatlas reads Kubescape with the login it reads the cluster with, and that login needs rules for each kind it reads. A login whose access an earlier release gave can lack a rule this release reads; netatlas then says `netatlas may not read the connections Kubescape saw here` where it would show the connections and the NetworkPolicies Kubescape suggests (the rules for `containerprofiles` and `generatednetworkpolicies`), or `netatlas may not read Kubescape's results here` on the Findings page. New rules take effect when you apply them. netatlas then reads Kubescape's results on its next read, within a minute, and the connections within 5 minutes.

Apply them the way you set the access up. Each way needs its own command, and each command names the cluster it acts on, so it does not act on whichever cluster your kubeconfig has current. The page shows the ways that fit the cluster's login, its own first: a cluster read with a token shows the way of a token, a cluster read through an EKS access entry shows the EKS way and then that one, and the cluster netatlas runs in shows its own way and then that one.

- A cluster read with a token (`login.type: token`): if you installed netatlas's chart in access mode in that cluster, upgrade that release:

  ```sh
  helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values
  ```

  The upgrade ends the token an earlier release made in the Secret `netatlas-token`. If netatlas reads the cluster with a copy of it, list the cluster with a token of your own making, or with `clusters[].login.type: added` and add it on the page ([A cluster read with a token](clusters.md#a-cluster-read-with-a-token)).

- A cluster read with an EKS access entry (`login.type: eks`): install or upgrade netatlas's chart in access mode in that cluster. It binds its ClusterRole to the group `netatlas.dev:netatlas`, which the access entry maps netatlas's IAM role to ([EKS](eks.md#access-in-each-cluster)). A cluster that the Terraform example of 0.3.1 or earlier set up follows [A cluster set up with an earlier example](eks.md#a-cluster-set-up-with-an-earlier-example) first.

  ```sh
  helm upgrade --install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set access.writer=true --reset-then-reuse-values
  ```

  The page leaves out `--set access.writer=true` for a netatlas in mode viewer, which applies nothing there. It shows this command, which installs the chart where it is missing, only for a cluster read through an EKS access entry, whose access comes from that chart: a cluster of another login may never have had it.

- A cluster added on the page: a banner on its pages asks for it. Set the cluster up again with a pasted kubeconfig ([Set it up again](clusters.md#set-it-up-again)).

- The cluster netatlas runs in (`login.type: inCluster`): upgrade its chart. Here `<cluster-to-read>` is that cluster.

  ```sh
  helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values
  ```

The rules are the same for all of them. They are the last four rules of [reader-rules.yaml](../charts/netatlas/files/reader-rules.yaml), and [The role](traffic.md#the-role) lists everything the role grants. The Role that lets netatlas read the node agent's log, in Kubescape's namespace, is a rule of its own file, and [The role](alerts.md#the-role) of the Alerts page says how it is granted.

## What netatlas reads from Kubescape

netatlas reads six kinds of the API group `spdx.softwarecomposition.kubescape.io`, version `v1beta1`, with only the verbs it uses: `list` on `vulnerabilitymanifestsummaries` and `workloadconfigurationscansummaries`, `get` and `list` on `vulnerabilitymanifests` and `containerprofiles`, and `get` on `workloadconfigurationscans` and `generatednetworkpolicies`. It never watches them, because a watch sends the same emptied results as a plain list and a generated policy cannot be watched at all, and the role it reads with grants nothing on Secrets. It writes nothing to Kubescape and starts no scan.

| What it reads | When | What for |
|---|---|---|
| The API's own description, `/apis/spdx.softwarecomposition.kubescape.io/v1beta1` | Every 60 seconds | To tell whether Kubescape is installed. Any signed-in login may read it. |
| `vulnerabilitymanifestsummaries` | Every 60 seconds | One small result per container: its image and its counts by severity. |
| `workloadconfigurationscansummaries` | Every 60 seconds | One small result per scanned resource: its failed controls. |
| `vulnerabilitymanifests`, one image's list | Only when a workload's Findings tab is opened | The image's list of vulnerabilities. With `Only loaded`, the list of the packages the container loaded, which Kubescape keeps as a second list of the image and names in its summary ([Loaded packages](#loaded-packages)). |
| `workloadconfigurationscans`, one workload's scan | Only when a workload's Findings tab is opened | The names of the failed controls and their paths to fix. |
| `containerprofiles` | Every 5 minutes | The connections Kubescape's node agent saw, per container. A plain list with `limit=500`, and `continue` for each next page, names them, and only a profile whose `uid` or `resourceVersion` is new is read whole with `get` ([Connections](connections.md)). |
| `containerprofiles`, one record whole | Only when a workload's Behaviour tab is opened | The programs, files, system calls, Linux capabilities and HTTP endpoints of one container ([Behaviour](behaviour.md)). |
| `generatednetworkpolicies`, one workload's suggestion | Only when its suggestion's page is opened | The NetworkPolicy Kubescape suggests for the workload ([Suggested policies](suggested-policies.md)). |

The two lists of summaries are read with `resourceVersion=fullSpec` and `limit=500`, and with `continue` for each next page, because only that request gives the counts. The profiles are listed without `resourceVersion=fullSpec`, so the list carries each profile's metadata alone. Each of the other three kinds is read when a page asks for it, and not otherwise. A workload's Behaviour tab also reads one container's record whole when it opens, and keeps the 16 it read last, each by the version the last list gave.

Every read has a limit of 8 MiB and 10 seconds. An image's list can be large: when it is larger than the limit, netatlas shows the counts alone. It keeps the 16 lists read last, cut down to what the page shows. Before it uses a kept list, it asks Kubescape for the image's version, which is small, so a list that Kubescape has rewritten is read again. Each image's list is read once at a time, however many pages ask for it.
