# Alerts: what Kubescape's node agent detected

The Alerts page lists what Kubescape's node agent detected in each cluster, newest first: the rule that fired, the workload and container it fired in, what happened and which process did it. netatlas reads the alerts from the node agent's own log, through each cluster's API server. It starts no scan, changes nothing in a cluster and sets nothing up in Kubescape.

netatlas does not know whether runtime detection is on in a cluster. It does not read the node agent's settings, so a page with no alert says what netatlas read and since when, and never says that nothing happened. [What netatlas cannot know](#what-netatlas-cannot-know) lists the rest.

![The Alerts page of atlas-b: the line saying what was read from how many node agents and the rules in force, the filters, and a table of alerts, newest first, each with its time, workload, container, rule, severity, what happened and node](screenshots/alerts.png)

## What the page shows

Choose Alerts in the views column, under Security, after Findings. The address of one cluster's page is `/alerts/<cluster>`. With All clusters chosen, `/alerts` lists the alerts of every cluster in one table, with a Cluster column, in the same order.

The page is headed `Alerts`. Under it a line says `What Kubescape's node agent detected in <cluster>, newest first, read from its log.` With All clusters it says `in each cluster`. Then come the line about the read, the notes on what netatlas could not read, the filters, the table, and the rules in force ([Rules in force](#rules-in-force)).

The line about the read says `Read from <n> of <m> node agents, last at <time>.` and ends with the rules: ` Rules on: <k> of <r>, in <b> rule bindings.`, or `in 1 rule binding.` for one binding. The time is in your own time zone, and it shows its day when it is not today, in the form of the Time column below, because netatlas keeps its last read while it cannot list the node agents, which can last days. `<n>` is the node agents whose log netatlas read in its last poll and `<m>` the node agents it found. With All clusters the line adds up the clusters that were read, and its time is the oldest of their last reads. Where netatlas may not list, or could not list, Kubescape's rules and rule bindings, the line's end says so for one cluster ([Every state](#every-state)), and with All clusters a note of its own does.

### The columns

| Column | What it shows |
|---|---|
| Cluster | With All clusters only. |
| Time | When the node agent raised the alert, in your own time zone: `14:02` for an alert of today, `4 Dec 23:59` for an alert of another day, and `5 Dec 2025 09:05` for an alert of another year. Without scripts the time is in UTC and every row shows its day. |
| Workload | `<namespace> / <name>`, which opens the workload's Alerts tab ([Workloads](workloads.md#alerts)). Where the cluster holds no such workload, it says `pod <name>`, with no link. |
| Container | The name of the container the alert is about. |
| Rule | The rule's ID and name, for example `R0001 Unexpected process launched`. |
| Severity | `severity <n>`, Kubescape's own number. |
| What happened | The node agent's message, for example `Unexpected process launched: cp with PID 32303`, and under it the process: its path, then its arguments. |
| Node | The node of the node agent whose log held the alert. |

An alert's text is shown as text only: never as markup, and never as a link, whatever it holds. netatlas cuts each text of an alert at 300 characters and ends it with `…`, because a process's arguments can be as long as they like. It shows each direction-control character in a text, the marks that make a text read right to left or back, as the replacement character U+FFFD (`�`), so that a cell cannot read as another command than the one that ran.

The process's arguments are shown as the node agent wrote them, and a password given to a program as an argument is among them. Everyone who signs in sees them, with every cluster's alerts ([Who can reach netatlas](install.md#who-can-reach-netatlas)), so decide who signs in before you install Kubescape with netatlas's chart, which turns runtime detection on, and before you turn it on in a Kubescape of your own.

The page lists the workload the alert names when the cluster still holds it, so an alert of a pod that has been replaced still links to its workload. Otherwise it lists the workload of a pod the cluster holds under the alert's pod name, and otherwise `pod <name>`.

## Where the alerts come from

netatlas reads the log of the container `node-agent` in each node agent pod. The node agent pods are the pods of Kubescape's namespace that carry the labels `app.kubernetes.io/part-of=kubescape` and `app.kubernetes.io/component=node-agent`, belong to a DaemonSet and have a container named `node-agent`. Kubescape's namespace is the chart value `kubescape-operator.ksNamespace`, `kubescape` unless you set another, and it is the one place netatlas looks in every cluster it reads. In a cluster whose Kubescape runs in another namespace, the page says `Kubescape's node agent does not run in this cluster, so nothing detects threats here.`, which is not true there: set the value to that namespace, and set it in the access release of that cluster too. A pod whose phase is not Running is not read, and the page says `its pod is <phase>`.

netatlas polls about once a minute:

- It lists the node agent pods and Kubescape's rules and rule bindings, the kinds `rules.kubescape.io` and `runtimerulealertbindings.kubescape.io`.
- It reads at most four logs at once in all, the logs of every cluster together.
- It reads the last 1,000 lines of a pod's log the first time, and after that from the last line it read. The kubelet returns the line at the cursor's second again, and netatlas keeps none of them twice.
- A read takes at most 4 MiB of one log. Lines after the last whole one wait for the next read.
- When an answer reaches 4 MiB and holds no whole new line, because a line is longer than that or more than that was written within one second, netatlas skips the rest of that second and reads on from the next second. It says so in a note: `netatlas skipped part of the log of <node> once: more than the 4 MiB it reads at once was written within one second.` With more than one skip it says `<n> times` for `once`. Lines of that second written after what netatlas read are not read, and every count of the cluster reads `or more` after a skip.
- After netatlas starts, and after a node agent pod is replaced, the first read takes the last 1,000 lines of that pod's log, which can be a few seconds of a busy log. While the 24 hours a count covers start before the first line of such a read, the count may be too low and reads `or more`. When that read reached the start of the log, the count is exact again. netatlas drops the old pod's place and counts, and keeps the alerts it already has.

netatlas keeps the newest 2,000 alerts of each cluster, in memory only. Once it has dropped an older alert for that limit, the page says `netatlas keeps the newest 2,000 alerts of <cluster>, so older ones are not listed.` below the notes about what netatlas could not read, and it says so from then on, with `<cluster>` as the cluster's name and no prefix with All clusters. After netatlas restarts, it reads the last 1,000 lines of each log again, so an alert older than those lines is not on the page. netatlas writes no alert's text to its own log, because a process's arguments may hold anything.

The node agent writes its own lines beside its alerts. A line is an alert only when it is a JSON object that holds `RuleID` and `RuntimeK8sDetails`. netatlas skips every other line and counts it nowhere. An alert line that lacks a field netatlas needs, or holds it as another type, is not shown as an alert: netatlas counts it for its node and field and says so above the table ([Every state](#every-state)).

## Turn runtime detection on

Kubescape raises alerts only while its runtime detection is on, and Kubescape's own chart turns it off by default. netatlas's chart turns it on where it installs Kubescape: it sets the two values that matter, `capabilities.runtimeDetection: enable` and `alertCRD.installDefault: true` ([The values netatlas's chart sets](kubescape.md#the-values-netatlass-chart-sets)). A Kubescape installed by netatlas's chart raises alerts from the install, and everyone who signs in sees each alert's process arguments ([The columns](#the-columns)). A Kubescape you installed with Kubescape's own chart needs both values set:

| Value in Kubescape's chart | What it does |
|---|---|
| `capabilities.runtimeDetection: enable` | The node agent evaluates its rules and writes an alert to its log for each rule that fires. |
| `alertCRD.installDefault: true` | Kubescape installs its default rules, the `Rules` object `default-rules` in Kubescape's namespace, and its default rule binding, `all-rules-all-pods`. A binding says which rules apply to which pods, and the default one leaves some namespaces out ([Rules in force](#rules-in-force)). |

To keep runtime detection off with netatlas's chart, set both values to Kubescape's defaults under `kubescape-operator`, on the install or on an upgrade of the release:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.13.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.capabilities.runtimeDetection=disable --set kubescape-operator.alertCRD.installDefault=false
```

An upgrade of a release that has Kubescape on, without those two values, turns runtime detection on: the node agent's pods restart, and Kubescape installs its default rules and rule binding.

With a Kubescape you installed with Kubescape's own chart ([Install Kubescape](findings.md#install-kubescape)), put `runtimeDetection: enable` under the `capabilities:` that `kubescape-values.yaml` already has, add `alertCRD:` at the top level of the file, and run its `helm upgrade --install` again. A key written twice in one YAML file is an error, so do not add a second `capabilities:`. With the file of that page it reads:

```yaml
capabilities:
  continuousScan: enable
  runtimeDetection: enable
kubescape:
  skipUpdateCheck: true
continuousScanning:
  matchingRules:
    namespaces: []
alertCRD:
  installDefault: true
```

The other values of that file stay as you chose them.

netatlas's chart keeps `capabilities.httpDetection` at `disable` also with runtime detection on, and netatlas does not read what it would add, so leave it off. Alerts reach the node agent's log through its stdout exporter, which Kubescape's chart turns on by default (`nodeAgent.config.stdoutExporter: true`).

Then wait, also after a first install with netatlas's chart. By default the node agent learns each container for up to 24 hours (`nodeAgent.config.maxLearningPeriod`, which netatlas's chart sets to `24h`), and the rules that compare a container with what it did while it was learned raise nothing for that container before its learning ends. In Kubescape's chart a rule raises one alert for each container and is then quiet for that container for an hour (`nodeAgent.config.ruleCooldown.ruleCooldownAfterCount` is `1` and `ruleCooldownDuration` is `1h`). netatlas has not measured what runtime detection costs, so this page gives no figure ([What it costs](kubescape.md#what-it-costs)).

The page also needs the Role that lets netatlas read the node agent's log ([The role](#the-role)).

## The filters

The page has five filters. They are in the address (`ns`, `rule`, `severity`, `open` and `q`), so a link keeps them, and they work without scripts: with scripts each choice applies at once, and without them a `Filter` button sends them. Enter in the search sends them either way. The filters behave as those of [Workloads](workloads.md#the-order-the-groups-and-the-filters) do.

- Namespaces: the namespaces of the alerts the page keeps.
- Rule: `Rule: any`, or one rule by its ID. The list holds the rule IDs of the alerts the page keeps.
- Lowest severity: `Lowest severity: any`, or a number. It keeps the alerts of that severity or above. The list holds the severities of the alerts kept and of the rules netatlas read.
- Open only: keeps the alerts of a workload that is open ([Open workloads](open-workloads.md)). An alert shown as `pod <name>` is left out, because netatlas does not hold a workload it could call open.
- Search: a part of the workload, the rule or the process, in any case. The empty field shows `workload, rule or process`.

When the filters leave no alert, the table says `No alert matches these filters.`

## Rules in force

Under the table, `Rules in force` is a fold, open when the page loads and working without scripts, with the number of rules that are on beside its name. It lists the rules of Kubescape's `Rules` objects in every namespace, which the node agent loads, with a row for each rule, ordered by ID, and these columns:

| Column | What it shows |
|---|---|
| Cluster | With All clusters only. |
| ID | The rule's ID, for example `R0001`. |
| Name | The rule's name. |
| On or off | `on`, or `off` for a rule whose `enabled` is not true. The node agent keeps only the rules that are on. |
| Severity | `severity <n>`, or `no severity`. |
| MITRE tactic | The rule's `mitreTactic`, for example `TA0002`, or `none`. |
| MITRE technique | The rule's `mitreTechnique`, for example `T1059`, or `none`. |
| Bindings | The names of the rule bindings that bind the rule, or `none`. |

A rule binding names the rules it applies by ID, by exact name or by a tag. An entry that names an ID binds the rule with that ID, an entry that names a name binds the rule with exactly that name, in the same letters, and an entry that names tags binds each rule that has one of them. The node agent reads an entry by the first of these it holds: the ID, then the name, then the tags. A rule is bound when one entry of one binding names it, and a rule that is off raises no alert whatever binds it.

An entry that names a name no rule has binds nothing. In Kubescape's chart 1.42.0 the default binding names `Process executed from malicious source`, and none of the chart's default rules has that name, so that entry binds none of them.

A binding also says which namespaces it covers. Kubescape's default binding, `all-rules-all-pods`, covers every namespace except those in Kubescape's chart value `excludeNamespaces`, which by default are `kubescape`, `kube-system`, `kube-public`, `kube-node-lease`, `kubeconfig`, `gmp-system` and `gmp-public`. That binding raises no alert for a pod in one of them. netatlas does not read a binding's namespaces, so this page does not say which pods a binding covers.

A cluster whose rules netatlas may not list, or could not list, says so ([Every state](#every-state)), and has no rows here.

## Every state

A state that replaces the table shows only while netatlas keeps no alert of that cluster. It replaces the line about the read, the filters, the table and the rules in force, and the notes stay. With alerts kept, the table shows them, and the state's sentence is the first note above it, so a node agent that was removed since, or one that ignores bindings, never hides what netatlas read. With All clusters each note that does not name its cluster starts with `<cluster>: `.

| The page says | What it means |
|---|---|
| `netatlas has not read the node agents' logs in <cluster> yet.` | The first poll of the cluster has not ended. |
| `netatlas could not list the node agents in <cluster>: <reason>.` | The API server did not answer the list of the node agent pods. With no earlier read, this note is all the page shows. |
| `Kubescape is not installed in this cluster`, with the link `How to install Kubescape for netatlas` | The cluster has no node agent and does not serve Kubescape's rules kind, which Kubescape's chart installs. The link opens [Kubescape](kubescape.md). |
| `Kubescape's node agent does not run in this cluster, so nothing detects threats here.` | The cluster has no node agent pod, and Kubescape's rules kind is served or could not be told. |
| `netatlas may not read the node agent's log here.` | The role refuses the log of every node agent. [The refused log](#the-refused-log) says what follows. |
| `Kubescape has no rule binding in this cluster, so its node agent raises no alert. Runtime detection needs its chart values capabilities.runtimeDetection: enable and alertCRD.installDefault: true.` | netatlas listed the rules and found no rule binding. |
| `netatlas could not read the log of <f> of <m> node agents: <reason>.` | Some logs were not read. The reason is `its pod is <phase>`, `netatlas's role may not read its log`, or the API server's own, for example `the API server answered 500`. One note for each reason. |
| `netatlas could not read <n> alert lines of <node>: <field>.` | A line of that node agent's log is an alert that lacks the field, or holds it as another type, which can mean that the node agent's format changed. The field is named by its path, for example `RuntimeK8sDetails.namespace`. The note says `1 alert line` for one. |
| `netatlas skipped part of the log of <node> once: more than the 4 MiB it reads at once was written within one second.`, or `<n> times` for `once` | An answer reached the 4 MiB netatlas reads at once and held no whole new line, so netatlas skipped the rest of that second ([Where the alerts come from](#where-the-alerts-come-from)). One note for each node agent with a skip. |
| `No alert in the node agents' logs read since <time>. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.` | netatlas read at least one log in the clusters shown, and no alert is kept. The time is the oldest of the first reads of those clusters, in your own time zone, with its day when it is not today. On a workload's Alerts tab for a cluster whose alerts were cut at the limit, the time is that of the oldest alert kept, which the list still covers. |
| `netatlas has read no node agent's log.` | The table's one row, when no node agent's log was read in any cluster shown. The notes above it say why. |
| `No alert of this workload in the node agents' logs read since <time>. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.` | The same for a workload's Alerts tab, which names the workload where the page's sentence names the logs. |
| `netatlas's role may not list Kubescape's rules and rule bindings.` and `netatlas could not list Kubescape's rules and rule bindings: <reason>.`, at the end of the line about the read, or with All clusters a note that starts with the cluster's name | The two lists of rules were refused or failed. The alerts and the table are not affected, and there are no rows under `Rules in force`. |

### The refused log

With the log refused, the page shows the commands of the chart that grant the access again ([Grant the access again](findings.md#grant-the-access-again)), for a cluster netatlas reads with a login the chart set up. The upgrade makes the Role only where the chart can see Kubescape's namespace when it renders ([The role](#the-role)). Where it cannot, because the Kubescape there was installed apart and the chart is rendered with no cluster, set `alerts.logRole` to `always`.

A cluster added on the page gets the Role in one of two ways, and the page names both:

- Where netatlas set the cluster up itself, from a pasted kubeconfig, the access comes from setting it up, so the page says `Set it up again: paste a kubeconfig for <cluster>.` For a person who may write, `Set it up again` is a link that opens the form with the cluster's name filled in ([Set it up again](clusters.md#set-it-up-again)). A cluster set up before Kubescape was installed shows this state until it is set up again.
- Where the cluster sits beside an access release, with a token of netatlas's account, the release owns the Role and a setup makes nothing there. Upgrade the access release, and upgrade it again once Kubescape is installed there. After the sentence above the page shows the release's hint, `If you installed netatlas's chart in access mode in <cluster>, upgrade it:`, with its command.

## What netatlas cannot know

netatlas states what it read. It does not state as certain what it did not:

- Whether runtime detection is on. The node agent's ConfigMap, where that is set, is not read. A page with no alert says what was read and since when, and the Workloads cell never shows `0` for a count netatlas did not compute.
- Alerts in lines the kubelet rotated out of the log before netatlas read them. The kubelet does not return a rotated file.
- Lines a container wrote before it restarted, and the log of a node agent pod that was replaced before netatlas read its last lines. netatlas reads the log of the running container only, so the lines a node agent wrote just before its container restarted inside the same pod can be missed, and so can lines written after its node's clock stepped back, until the clock passes the time of the last line netatlas read.
- Every node agent of a very large cluster. netatlas lists the node agents in one request, and a cluster with several hundred nodes can have more node agents than one request holds. The page then says netatlas could not list them.
- What a container did before its learning ended. Kubescape raises no alert for it then.
- What Kubescape's severity number means. No source netatlas read defines its scale, so the page shows Kubescape's number as it is, and the filter keeps the alerts at or above it.
- Whether alerts are missing from the count in the Workloads cell. The cell counts the alerts netatlas keeps, which are the newest 2,000 of the cluster. It says `or more` when a log was not read, a line was not read, the node agents could not be listed, or the cluster's alerts were cut at the limit and the 24 hours it counts start at the oldest alert kept or before it.
- What a node agent does when it is set to ignore rule bindings (`ignoreRuleBindings`, which is off by default). netatlas knows only the default of that setting, so it does not say which alerts such a node agent raises. The page shows the alerts it read, beside the note that Kubescape has no rule binding.

## The role

netatlas reads alerts with two grants, both in the chart's roles and both in the roles the setup of a cluster added on the page makes:

- In the reader role, `list` on Kubescape's rules and rule bindings (`rules` and `runtimerulealertbindings` of the API group `kubescape.io`). With them netatlas says whether runtime detection is set up and names each rule an alert comes from.
- A Role in Kubescape's namespace that grants `get` on `pods/log` there and nowhere else. It is a Role and never a ClusterRole, because the log of every other application may hold anything. netatlas asks for the container `node-agent` alone, but the grant covers the log of every pod in that namespace, the operator's and the others: Kubernetes cannot name a node agent pod in a rule, because the DaemonSet gives each a random name. Whether any of Kubescape's components writes a secret to its log is not known to netatlas. [The role](traffic.md#the-role) lists all that netatlas's role grants.

[What the chart creates](install.md#what-the-chart-creates) names the objects. The Role has the same subjects as the reader role.

### `alerts.logRole`

A Role in a namespace that is not there fails the install, so the chart makes the Role only when it knows the namespace is there. `alerts.logRole` says how it knows:

| Value | What the chart does |
|---|---|
| `auto`, the default | It makes the Role when it installs Kubescape (`kubescape-operator.enabled`), which makes the namespace, or when Helm finds Kubescape's namespace in the cluster at the time of the install or the upgrade. |
| `always` | It makes the Role without asking the cluster. Use it for a render with no cluster (`helm template`, or a GitOps tool that renders on its own), where Helm finds no namespace and `auto` makes no Role. The namespace must exist when the Role is applied. |

Any other word fails the render with `alerts.logRole "<word>" is not auto or always`. No value turns the Role off.

`kubescape-operator.ksNamespace` must be the name of a namespace, in every mode. Any other value, the empty string among them, fails the render with `kubescape-operator.ksNamespace "<value>" is not a namespace name`, so that the Role can never be made for every namespace.

For a Kubescape installed apart, in a cluster you install or upgrade the chart in, `auto` finds its namespace and needs nothing more. Set `always` where the chart is rendered without the cluster, which is needed only for a Kubescape installed apart, because `auto` makes the Role with `kubescape-operator.enabled`. With `always` and no Kubescape namespace in the cluster, applying the Role fails:

```yaml
alerts:
  logRole: always
```

### A cluster added on the page

A setup from a pasted kubeconfig reads Kubescape's namespace, which needs `get` on it, and stops where the login may not. It makes the Role `netatlas-logs` and its binding in Kubescape's namespace, beside its other roles, when that namespace exists. A cluster that sits beside an access release gets the Role from that release, and a setup there makes nothing of it. The binding names netatlas's ServiceAccount only. Where the cluster has no such namespace, the setup makes neither and says `<cluster> has no namespace <namespace>, so netatlas may not read the logs of Kubescape's node agent there. Once Kubescape runs in <namespace>, set <cluster> up again.` [Remove a cluster](clusters.md#remove-a-cluster) gives the command that removes them.
