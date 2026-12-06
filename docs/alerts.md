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

- It lists the node agent pods, 100 a page, and Kubescape's rules and rule bindings, the kinds `rules.kubescape.io` and `runtimerulealertbindings.kubescape.io`. Where the API server drops its place in the list of pods partway through, netatlas lists again from the first page, once. A list that repeats a page, takes more than 50 pages, comes to more than 128 MiB of pages, or holds more than 5,000 node agents is a list netatlas could not read, and so is a page of it that the API server answers with 404 ([Every state](#every-state)). A 404 on the first page shows no node agent for that poll, as it always has, and keeps every place and every node's notes, so the poll after reads on from them and keeps no alert twice.
- It reads at most four logs at once in all, the logs of every cluster together.
- It reads the last 24 hours of a pod's log the first time, and after that from one second before the last line it read. The kubelet returns those lines again, and netatlas tells them apart by their place in the log, so it keeps none of them twice, also when two lines were written out of time order. When a read from that earlier second reaches the 4 MiB it reads at once and holds no whole new line, it met the bytes of the second before the last line again, so the next read asks from the second of the last line itself.
- A read takes at most 4 MiB of one log. Lines after the last whole one wait for the next read.
- When a read that asked from the second of the last line it read, or the first read of a log, reaches 4 MiB and holds no whole new line, because a line is longer than that or one second of the log filled the read, netatlas skips the rest of that second and reads on from the next second. A read whose cut line is dated in a later second than the last line read skips nothing, since nothing lies between the two: the next read asks from that later second. A skip says only what netatlas knows, that one second of the log filled a whole read, which may have held up to one line less than 4 MiB: `netatlas may have skipped part of the log of <node> once: one second of it filled the 4 MiB netatlas reads at once.` With more than one skip it says `<n> times` for `once`. Lines of that second written after what netatlas read are not read, and every count of the cluster reads `or more` while that second is within the 24 hours a count covers.
- After netatlas starts, and after a node agent pod is replaced, the first read takes the last 24 hours of that pod's log, and also, once, the log of the container before the running one when that container ended within those 24 hours, from 24 hours back and up to 4 MiB: where that container wrote more than 4 MiB in the 24 hours, netatlas has its oldest 4 MiB, and the page says it may have missed lines. A node agent whose container is waiting has no running container to read: netatlas keeps the start of the container it read last, so a container that starts and ends before the next poll is read at that poll. The kubelet answers an ordinary read of a waiting container from the one that ended, so what a first read left of an ended container that wrote more than 4 MiB is read at the next polls. No note says it restarted again while the pod's answer names the same ended container the listing named. Where it names another ended container, one ran and ended between the listing and the read and the log netatlas read is that newer one's, and the page says `netatlas may have missed lines of <node> written before its container restarted: it restarted again while netatlas read the lines before the restart.` When a read reaches 4 MiB and skips nothing, the rest waits for the next reads, and the page says `netatlas may not have read all of the log of <node>: the last read of that log reached the 4 MiB netatlas reads at once.` The counts read `or more` until a read of that log stays under 4 MiB. netatlas drops the old pod's place, and keeps the alerts it already has.
- What may make a count short belongs to the node, not to its pod: the lines it could not read, the seconds it skipped, the parts it may have missed and the lines it left out for their date. A pod that replaces another on the same node takes them on, and so does its note. A note stays only while its own time is within the 24 hours before the last read, for a node with a pod and for a node whose pod is gone alike, and it leaves at the first poll after. The count of skips starts again when its note leaves. When no pod is listed on a node any more, netatlas keeps what is left of them while some time is within those 24 hours, and shows the same notes with the node's name, each kind after the node agents' notes of that kind. The counts read `or more` for as long as a time is within the 24 hours. It keeps at most 5,000 such nodes, and drops those whose newest time is oldest first. A listing that fails changes none of this.
- When a node agent's container restarts inside its pod, netatlas reads the log of the container before the restart once, from the last line it read, and then asks the pod again which container runs now. It sees a restart when the start time of the running container differs from the one it saw at its last read. The kubelet keeps the log of one container before the running one, so when the container netatlas read last is not the one that ended last, it restarted more than once between two reads and netatlas may have missed a part, and the page says so at that poll. netatlas sees a restart only at a poll whose listing names a running container, and sees none while a pod waits between restarts: a pod seen running whose container ends, and a second container that runs and ends before the next poll, has lost the end of the first one's log, and the page says so only at the poll that sees a running container again, which a crash loop may never show ([What netatlas cannot know](#what-netatlas-cannot-know)). Where the pod does not name the container that ran before, netatlas reads no log from before the restart and says so. Where the second question is not answered with a pod, or names another running container than the first listing did, the page says that too.
- A restart can happen between the listing and the read, so that the read takes lines of the new container and does not find the last line netatlas read, or has no line to find because its place stood at the start of a second, after a skipped second or at a cut line's second. netatlas keeps the place it read from before that read for one poll, and from the start of a second only where that read took lines: a read that took nothing and moved on by a skip keeps no earlier place, so the log before the restart is asked from the second after the skip. When the next poll sees the restart, it asks for the log before the restart from that place, so the lines of the container that ended are read at that poll.
- When a node's clock goes back, netatlas reads the newest 1,000 lines of the log until the clock passes the newest time it read, so the lines written after the step are read once. It sees the step when a read brings no new line and the newest line is dated more than a second before the second of the last line it read, so a step back that falls below the second netatlas asks from and is shorter than the wait to the next poll is not seen ([What netatlas cannot know](#what-netatlas-cannot-know)). When the newest lines do not reach back to the line it read last, netatlas may have missed some, and says so. It asks for 1,000 lines and the kubelet may return fewer, so the note gives no number. The part it may have missed is dated at the later of the newest time netatlas read and its clock when the answer came, and never later than 5 minutes after that clock, so the `or more` it causes ends at most 24 hours and 5 minutes after that answer.
- netatlas leaves out an alert line dated more than 5 minutes after its own clock, read when the answer with that line arrived, and says how many it left out.

netatlas keeps the newest 2,000 alerts of each cluster, in memory only, and one poll keeps only the newest 2,000 of what it read, so a poll holds at most 2,000 alerts besides those of the reads in progress, which are at most 4 at once. Once it has dropped an older alert for that limit, the page says `netatlas keeps the newest 2,000 alerts of <cluster>, so older ones are not listed.` below the notes about what netatlas could not read, and it says so from then on, with `<cluster>` as the cluster's name and no prefix with All clusters. After netatlas restarts, it reads the last 24 hours of each log again. netatlas writes no alert's text to its own log, because a process's arguments may hold anything.

The node agent writes its own lines beside its alerts. A line is an alert only when it is a JSON object that holds `RuleID` and `RuntimeK8sDetails`. netatlas skips every other line and counts it nowhere. An alert line that lacks a field netatlas needs, or holds it as another type, is not shown as an alert: netatlas counts it for its node and field and says so above the table ([Every state](#every-state)).

## What a poll costs

These are the bounds a poll keeps, with no figure of time:

- For each node agent pod, a poll asks for at most 4 logs and 1 pod: the log before a restart (or before the running container, at the first read), the running container's log, the newest line, and the newest 1,000 lines; and the pod again after a read before a restart.
- The logs of every cluster together are read 4 at once.
- The list of node agents is at most 50 pages of 100 pods, walked twice when its place expires partway through, and one walk's pages may come to at most 128 MiB.
- A request has a time limit and a poll has none. A cluster whose API server answers slowly keeps its own poll going, and since the four logs at once are shared, it also delays the log reads of the other clusters.
- While the clock of a node is back and its newest 1,000 lines come to more than 4 MiB, which is lines of more than about 4,194 bytes on average, every read of those lines is cut before it reaches the line netatlas read last. The page then keeps saying it may not have read all of that log, and the counts keep reading `or more`, for as long as every read of those lines reaches the 4 MiB.

## Turn runtime detection on

Kubescape raises alerts only while its runtime detection is on, and Kubescape's own chart turns it off by default. netatlas's chart turns it on where it installs Kubescape: it sets the two values that matter, `capabilities.runtimeDetection: enable` and `alertCRD.installDefault: true` ([The values netatlas's chart sets](kubescape.md#the-values-netatlass-chart-sets)). A Kubescape installed by netatlas's chart raises alerts from the install, and everyone who signs in sees each alert's process arguments ([The columns](#the-columns)). A Kubescape you installed with Kubescape's own chart needs both values set:

| Value in Kubescape's chart | What it does |
|---|---|
| `capabilities.runtimeDetection: enable` | The node agent evaluates its rules and writes an alert to its log for each rule that fires. |
| `alertCRD.installDefault: true` | Kubescape installs its default rules, the `Rules` object `default-rules` in Kubescape's namespace, and its default rule binding, `all-rules-all-pods`. A binding says which rules apply to which pods, and the default one leaves some namespaces out ([Rules in force](#rules-in-force)). |

To keep runtime detection off with netatlas's chart, set both values to Kubescape's defaults under `kubescape-operator`, on the install or on an upgrade of the release:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.15.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.capabilities.runtimeDetection=disable --set kubescape-operator.alertCRD.installDefault=false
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

After a filter changes, and once the filters have not changed for a second, a screen reader hears how many alerts are left, for example `1 or more alerts match these filters.` The count reads `or more` only while something may hide an alert of the 24 hours the page counts: netatlas has not read the cluster yet, could not list its node agents, or could not read a node agent's log; a read of a log reached the 4 MiB and the rest waits; or, within those 24 hours, a line could not be read, a part of a log was skipped or may have been missed, a line dated ahead was left out, a node whose pod is gone holds such a part, or alerts were dropped for the limit of 2,000. A note that says a cluster has no Kubescape, no node agent or no rule binding leaves the count as it is. With no alert left it hears `No alert matches these filters.`, or `0 or more alerts match these filters.` while the count may be short, or `netatlas has read no node agent's log.` where no log was read. It does not hear the sentence with the time of the first read. It hears nothing when the page opens or refreshes by itself.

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
| `netatlas could not list the node agents in <cluster>: <reason>.` | The API server did not answer the list of the node agent pods. The reason can be `the API server repeated a page`, `the API server answered more than 50 pages`, `the API server's pages of node agents came to more than 128 MiB`, `the API server listed more than 5,000 node agents`, or the answer to a page, for example `the API server answered 404` for a page after the first. With no earlier read, this note is all the page shows. |
| `Kubescape is not installed in this cluster`, with the link `How to install Kubescape for netatlas` | The cluster has no node agent and does not serve Kubescape's rules kind, which Kubescape's chart installs. The link opens [Kubescape](kubescape.md). |
| `Kubescape's node agent does not run in this cluster, so nothing detects threats here.` | The cluster has no node agent pod, and Kubescape's rules kind is served or could not be told. |
| `netatlas may not read the node agent's log here.` | The role refuses the log of every node agent. [The refused log](#the-refused-log) says what follows. |
| `Kubescape has no rule binding in this cluster, so its node agent raises no alert. Runtime detection needs its chart values capabilities.runtimeDetection: enable and alertCRD.installDefault: true.` | netatlas listed the rules and found no rule binding. |
| `netatlas could not read the log of <f> of <m> node agents: <reason>.` | Some logs were not read. The reason is `its pod is <phase>`, `netatlas's role may not read its log`, or the API server's own, for example `the API server answered 500`. One note for each reason. |
| `netatlas could not read <n> alert lines of <node>: <field>.` | A line of that node agent's log is an alert that lacks the field, or holds it as another type, which can mean that the node agent's format changed. The field is named by its path, for example `RuntimeK8sDetails.namespace`. The note says `1 alert line` for one. |
| `netatlas may have skipped part of the log of <node> once: one second of it filled the 4 MiB netatlas reads at once.`, or `<n> times` for `once` | A read reached the 4 MiB netatlas reads at once and held no whole new line, so netatlas skipped the rest of that second ([Where the alerts come from](#where-the-alerts-come-from)). One note for each node with a skip. |
| `netatlas may have missed lines of <node> written before its container restarted: netatlas reads the log of only the container that ended last.` | The container netatlas read last is not the one that ended last, or, at the first read of a pod, the container that ended started within the last 24 hours and the pod restarted more than once or does not say how often. netatlas reads the log of one container before the running one, so the lines of an earlier one are out of its reach. |
| `netatlas may have missed lines of <node> written before its container restarted: it restarted again while netatlas read the lines before the restart.` | The pod's running container changed while netatlas read the log of the one before, or none where the listing named one, or, where the listing named none, another ended container than the listing did, so the log it read may be another container's than the one netatlas listed. |
| `netatlas may have missed lines of <node> written before its container restarted: when netatlas asked which container runs now, <reason>.` | After the read before a restart, the question of which container runs now was not answered with a pod. The reason is the API server's own, for example `the API server answered 500`. |
| `netatlas may have missed lines of <node> written before its container restarted: <reason>.` | netatlas could not read the log of the container before the restart. The reason is the API server's own, for example `the API server answered 400`, or `the pod does not name the container that ran before` where the pod's status names no container that ended before the running one, so netatlas asks for no log from before the restart. |
| `netatlas may have missed lines of <node> written before its container restarted: the read of the container before the restart reached the 4 MiB netatlas reads at once.` | The log of the container before the restart reached the 4 MiB netatlas reads at once, after a restart or at the first read of a pod. |
| `netatlas may have missed lines of <node>: after its clock went back, the newest lines netatlas read did not reach back to the line it read last.` | After the node's clock went back, the newest lines did not reach back to the last line netatlas read. |
| `netatlas left out 1 alert line of <node> dated more than 5 minutes ahead of its own clock.`, or `<n> alert lines` for more | netatlas read these lines and left them out by its own rule. |
| `netatlas may not have read all of the log of <node>: the last read of that log reached the 4 MiB netatlas reads at once.` | The rest of the log is read at the next polls, and may not be, while every read reaches the 4 MiB ([What a poll costs](#what-a-poll-costs)). |
| `No alert in the node agents' logs read since <time>. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.` | netatlas read at least one log in the clusters shown, and no alert is kept. The time is the oldest of the first reads of those clusters, in your own time zone, with its day when it is not today. On a workload's Alerts tab for a cluster whose alerts were cut at the limit, the time is that of the oldest alert kept, which the list still covers. |
| `netatlas has read no node agent's log.` | The table's one row, when no node agent's log was read in any cluster shown. The notes above it say why. |
| `No alert of this workload in the node agents' logs read since <time>. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.` | The same for a workload's Alerts tab, which names the workload where the page's sentence names the logs. |
| `netatlas's role may not list Kubescape's rules and rule bindings.` and `netatlas could not list Kubescape's rules and rule bindings: <reason>.`, at the end of the line about the read, or with All clusters a note that starts with the cluster's name | The two lists of rules were refused or failed. The alerts and the table are not affected, and there are no rows under `Rules in force`. |

The notes about the logs come kind by kind, in the order of the rows from `netatlas could not read <n> alert lines` to `netatlas may not have read all of the log`, each kind for every node agent in turn and then for every node whose pod is gone. A node whose pod is gone has no note of the last kind.

A note that appears after the page was first drawn is spoken once to a screen reader, on the Alerts page and on a workload's Alerts tab: when a refresh adds several notes, they are spoken together, and a note that was on the page and comes back is not spoken again. A note is known by what it is about (its kind, its cluster and its node, and for lines that could not be read, the field), so a note whose count changes is not spoken again, and the words that were spoken leave the region once their note is no longer on the page. The notes the page opens with are not spoken.

### The refused log

With the log refused, the page shows the commands of the chart that grant the access again ([Grant the access again](findings.md#grant-the-access-again)), for a cluster netatlas reads with a login the chart set up. With alerts kept, the same commands are under the notes. The upgrade makes the Role only where the chart can see Kubescape's namespace when it renders ([The role](#the-role)). Where it cannot, because the Kubescape there was installed apart and the chart is rendered with no cluster, set `alerts.logRole` to `always`.

A cluster added on the page gets the Role in one of two ways, and the page names both:

- Where netatlas set the cluster up itself, from a pasted kubeconfig, the access comes from setting it up, so the page says `Set it up again: paste a kubeconfig for <cluster>.` For a person who may write, `Set it up again` is a link that opens the form with the cluster's name filled in ([Set it up again](clusters.md#set-it-up-again)). A cluster set up before Kubescape was installed shows this state until it is set up again.
- Where the cluster sits beside an access release, with a token of netatlas's account, the release owns the Role and a setup makes nothing there. Upgrade the access release, and upgrade it again once Kubescape is installed there. After the sentence above the page shows the release's hint, `If you installed netatlas's chart in access mode in <cluster>, upgrade it:`, with its command.

## What netatlas cannot know

netatlas states what it read. It does not state as certain what it did not:

- Whether runtime detection is on. The node agent's ConfigMap, where that is set, is not read. A page with no alert says what was read and since when, and the Workloads cell never shows `0` for a count netatlas did not compute.
- Alerts in lines the kubelet rotated out of the log before netatlas read them. The kubelet does not return a rotated file, and netatlas does not notice that one rotated, so those lines are missed without a note.
- Lines written out of time order into a second that netatlas skipped. They are missed without a note.
- A step back of a node's clock that falls below the second netatlas asks from and is shorter than the wait to the next poll. netatlas sees a step back when a read brings nothing new and the newest line is dated more than a second before the second of the last line it read, so such a step is not seen, and the lines dated between where the clock fell and that second are missed with no note.
- A restart that the pod's status shows only two polls late. The end of the old container's log is lost with no note.
- The newest part of an ended container that wrote more than 4 MiB in the 24 hours, while another container runs. A first read takes its oldest 4 MiB and the rest is not read. For a pod whose container waits, the ordinary read is answered from the ended container, so the rest is read at the next polls.
- A pod seen running whose container ends, and a second container that runs and ends before the next poll. While the pod waits, netatlas sees no restart, so the end of the first container's log is lost and no note says so until a poll sees a running container again, which a crash loop may never show.
- A pod first seen waiting whose containers netatlas read one after another. At the poll that sees a running container, the page can say `netatlas reads the log of only the container that ended last` though netatlas read each of them, and the counts read `or more` for 24 hours.
- The dates of the notes for a line netatlas could not read and for a skipped second come from the node's clock. On a node whose clock is more than 24 hours behind, such a note never shows. On a node whose clock ran far ahead, every count reads `or more` for as long as it was ahead: the 5-minute bound holds only for the part after a clock went back.
- What a node agent pod wrote before it was replaced and netatlas had not read. netatlas reads the pods that exist, so the page says nothing of it.
- What a container did before its learning ended. Kubescape raises no alert for it then.
- What Kubescape's severity number means. No source netatlas read defines its scale, so the page shows Kubescape's number as it is, and the filter keeps the alerts at or above it.
- Whether alerts are missing from the count in the Workloads cell. The cell counts the alerts netatlas keeps, which are the newest 2,000 of the cluster. It says `or more` while a log was not read or a read of it reached the 4 MiB, and while the node agents could not be listed. It also says it when a line of a log could not be read, or netatlas may have missed a part of it, or left out a line dated ahead, within the 24 hours counted, whether the log is of a node agent or of a node whose pod is gone, and where the cluster's alerts were cut at the limit and the 24 hours it counts start at the oldest alert kept or before it.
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
