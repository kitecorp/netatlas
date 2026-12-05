# Behaviour: what Kubescape saw each container do

The Behaviour tab of a workload's page lists the programs each of its containers ran, the files it opened, its system calls and the Linux capabilities it used, as Kubescape's node agent recorded them while it learned the container. It shows what a container did while it was recorded. It does not show what a container can do, or what it did after Kubescape stopped learning it. netatlas records nothing itself: it reads Kubescape's record of each container, which needs Kubescape's node agent in the cluster ([Kubescape](kubescape.md)).

## What the tab shows

Open a workload from [Workloads](workloads.md) and choose Behaviour in its bar of tabs. Its address is `/workloads/<cluster>/<namespace>/<kind>/<name>/behaviour`. The tab has the heading `Behaviour`, then `What Kubescape's node agent saw each container do while it learned it.`

Each container has a card, named by the container, in the order the workload's pods run them. Istio's `istio-proxy` has a card. Istio's `istio-init` and `istio-validation` have none ([Istio's sidecar](connections.md#istios-sidecar)). Only the records of the versions of the workload that run now count, so a record of an earlier version is left out ([Records of an earlier version](connections.md#records-of-an-earlier-version)). While a rollout runs two versions of a container, each version's record has a card, and the second is named `<container>, pod template <hash>`.

While netatlas cannot read Kubescape's records, and holds none from an earlier read, the tab says why in one sentence and shows no card. The sentences are the ones the Policy map's section Kubescape saw gives, for example `Kubescape is not installed in this cluster` ([When the map can draw nothing](connections.md#when-the-map-can-draw-nothing)).

### While Kubescape is not answering

When Kubescape stops answering after netatlas read its records, the tab shows a card for each container from that last read, and says when it was read: `Kubescape is not answering; connections read at <time>.` The time is in your own time zone. netatlas asks for no list while Kubescape is not answering, so each card says why it has none: `netatlas reads what <container> ran and opened again once Kubescape answers.` A container that was still learning reads `Still learning until about <time>.`, without the words about the lists below it, since there are none. The lists come back on their own once Kubescape answers.

### The sentence at the top of a card

A card starts with one sentence about the record, with any time in your own time zone:

| The card says | What it means |
|---|---|
| `Still learning until about <time>: below is what Kubescape saw so far.` | Kubescape still learns the container. The lists grow until it stops. |
| `Still learning until about <time>.` | The same, on a card that shows no lists, for example because Kubescape is not answering. |
| `Kubescape watched <container> from its start for <period>.` | The record is complete: Kubescape watched the container from its start and finished learning it. The sentence ends at `from its start` when the record names no learning period. |
| `Kubescape started watching after <container> was already running: what it did before then is not here.` | The record is complete, but it started late. |
| `Kubescape's record does not say whether it watched <container> from its start.` | The record is complete, but it carries no word on whether Kubescape watched the container from its start. netatlas does not guess. |
| `Kubescape did not record <container>: <status>.` | Kubescape's own status of the record, for example `failed`. |
| `Kubescape has no record of <container>.` | Kubescape has no record of it. |
| `netatlas cannot read Kubescape's record of <container>: <reason>.` | The record is there and netatlas could not read it, for example because it has no `spec`. |
| `Kubescape's record of <container> is too large to read.` | The record is larger than netatlas reads. |

A container can have one record netatlas read and another it could not read. The card then speaks of the record it read, and adds a second sentence about the other. It reads `Kubescape holds another record of <container>, which is too large to read.` when the other record is over the size limit, and `Kubescape holds another record of <container> that netatlas cannot read: <reason>.` for any other reason.

When netatlas cannot get a record in full, the card says so in place of the lists:

- `netatlas may not read Kubescape's record of <container>.` The login netatlas reads the cluster with has no rule for it ([Grant the access again](findings.md#grant-the-access-again)).
- `Kubescape's record of <container> was removed after netatlas listed it.`
- `netatlas could not get Kubescape's record of <container>: <reason>.` The request failed, for example because Kubescape's storage did not answer.

### The lists

A card holds up to four lists, and a fifth when the record has one:

| List | Each entry |
|---|---|
| `Programs it ran` | The program's path, with its arguments beside it, for example `/bin/nc` with `nc -w 2 172.18.0.3 8078`. |
| `Files it opened` | The file's path, with the flags it was opened with. |
| `System calls` | The name of a system call. The names are in one line, separated by commas. |
| `Linux capabilities it used` | The name of a capability. The names are in one line, separated by commas. |
| `HTTP endpoints` | An endpoint, with its methods and its direction, for example `GET · inbound`. The list is shown only when the record holds any. |

Each list's heading has its count: `3 programs`, `16 files`, `1 program`. Entries are in the order Kubescape wrote them. A path that holds a wildcard of Kubescape's is shown as written. A program that the record gives with no path is listed as `no path recorded`, with its arguments, and the rest of the record is read. A program entry that is not an object, or a file entry with no path, makes the whole record unreadable, and the card says so with the reason.

A card shows the first 50 entries of a list. The rest are behind `Show the other <n>`, which opens them in place. A page sends at most 500 entries of a list, so a record with thousands of files does not weigh down the page. A list that holds more ends with `and <n> more: search to find them.`, and the count in the heading stays the count of all, so nothing is said as fewer than it is.

### The search

Each card whose record was read has its own search, a field named `Search <container>` that shows `path, argument or name` while it is empty. A card with no lists has none. Press Enter, or use the button, which is named the same way. Where a rollout gives a container a second card, that card's field and button carry its heading, `Search <container>, pod template <hash>`. Both work without scripts. The search keeps the entries whose name or details hold the text, in any case: a program's path or arguments, a file's path or flags, a system call's or capability's name, an endpoint or its methods. It filters the cards of the container you searched in, which are two while a rollout runs two versions of it, and no other container's card. A heading line says how many matched, for example `2 of 3 programs`. The search reads every entry of the record, so it finds the ones a list does not send. The search is in the address (`?in=<container>&q=<text>`), so a link keeps it.

In the example cluster atlas-b, a search for `nc` in the card of `outside-tcp` keeps `/bin/nc`, and `/bin/sh` too, because the arguments of `/bin/sh` run `nc`.

### The last line

The tab ends with `Kubescape records only while it learns a container: <period> from its start. What a container did after that is not here.` The period is the longest learning period among the records shown, as Kubescape wrote it, for example `5m`. When no record gives one, the line leaves it out. With netatlas's chart Kubescape learns a container for 24 hours ([Why a call may be missing](connections.md#why-a-call-may-be-missing)).

## An empty list does not mean none

netatlas never says a container did nothing because a list is empty. An empty list says:

`Kubescape's record holds no system calls. netatlas cannot tell whether the container made none or this install does not record them.`

The same sentence is used for programs (`ran none`), files (`opened none`) and Linux capabilities (`used none`). It has two reasons, and netatlas cannot tell which applies:

- The container did none of it while Kubescape recorded it.
- Kubescape did not record that kind of thing in this install, or did not see the start of the container. A record that started late may not hold the programs the container started with.

## What Kubescape records

Kubescape's node agent fills the lists from its own tracers, and some are switched on only by settings of Kubescape's chart:

- System calls are recorded only when Kubescape's runtime detection (`capabilities.runtimeDetection`) or its seccomp profile service (`capabilities.seccompProfileService`) is on.
- Linux capabilities are recorded only when its runtime detection is on.

netatlas's chart turns Kubescape's runtime detection on, and turns the seccomp profile service off ([The values netatlas's chart sets](kubescape.md#the-values-netatlass-chart-sets)). This page has not checked what a record holds with netatlas's chart now, so a record's lists of system calls and Linux capabilities may still be empty.

## How netatlas reads a record

netatlas lists Kubescape's records every 5 minutes for the connections, and keeps from each only what the connections need, not these lists ([Connections](connections.md)). It reads a record whole when you open the Behaviour tab, and not before. It asks for nothing while it cannot read Kubescape's records.

It keeps the 16 records it read last in each cluster, the oldest dropped first, each by the record's identity and version, so opening the tab again reads nothing unless Kubescape rewrote the record or deleted it and wrote it again. Together the kept records of one cluster hold at most 40,000 entries (programs, files, system calls, capabilities and endpoints counted together). A record that alone holds more is shown and not kept, so the next visit reads it again. A record that was too large to read is kept too. Every read has a limit of 8 MiB and 10 seconds, and a record over the size limit is not read ([What netatlas reads from Kubescape](findings.md#what-netatlas-reads-from-kubescape)). Any other answer is not kept, so the next visit asks again.
