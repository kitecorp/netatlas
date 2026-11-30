# Kubescape with netatlas's chart

netatlas's chart can install Kubescape in the same release. Kubescape then scans each workload's images and configuration, and the [Findings](findings.md) view reads its results. Its node agent records the connections each container makes, which netatlas shows ([Connections](connections.md)), and Kubescape builds a NetworkPolicy for each workload from them ([Suggested policies](suggested-policies.md)). Kubescape is off by default, and the value `kubescape-operator.enabled` turns it on, in either mode of the chart: with netatlas in ui mode, or with the read access in reader mode.

A cluster that keeps a Kubescape installed with Kubescape's own chart keeps it: [A Kubescape you installed yourself](#a-kubescape-you-installed-yourself).

## What it installs

With Kubescape on, the release also holds:

- The Namespace `kubescape`, which netatlas's chart creates, because Kubescape's chart writes its objects there and creates no Namespace.
- Kubescape's objects in that namespace, among them its operator, its two scanners and the CronJobs that start their scans, its storage, which keeps its results and records on a volume, its node agent, a DaemonSet with a pod on every node, and four NetworkPolicies of its own.
- The RoleBinding `storage-auth-reader` in `kube-system`, which Kubescape's storage needs there to serve its API.
- Kubescape's cluster-wide objects: its roles and their bindings, and the API through which the cluster's API server forwards Kubescape's results to its storage.
- Kubescape's six CRDs: `clustersecurityexceptions.kubescape.io`, `operatorcommands.kubescape.io`, `rules.kubescape.io`, `runtimerulealertbindings.kubescape.io`, `securityexceptions.kubescape.io` and `servicesscanresults.kubescape.io`. Helm installs them only on a release's first install ([Turn Kubescape on](#turn-kubescape-on)).
- Eleven more CRDs, which Kubescape's chart renders as ordinary objects: `seccompprofiles.kubescape.io`, and ten for what the node agent reads of each node, in the group `hostdata.kubescape.cloud`.

Kubescape's objects are the release's: an upgrade changes them and an uninstall deletes them, the six CRDs aside ([Turning it off or uninstalling](#turning-it-off-or-uninstalling)).

## Kubescape and Secrets

Kubescape's accounts `kubescape` and `operator`, in the namespace `kubescape`, may get, list and watch every Secret of the cluster Kubescape runs in, and so may anyone who can run a pod as one of them. Kubescape reads image pull Secrets that way, to scan private images. In the cluster netatlas runs in, that includes the token netatlas holds for each cluster it reads; in a cluster netatlas reads, it includes the reader token in `netatlas-access` ([Keeping the reader token safe](clusters.md#keeping-the-reader-token-safe)).

netatlas's chart keeps Kubescape's default. To take that access away, set `kubescape-operator.global.enableClusterWideSecretAccess=false`. Kubescape's own install notes say what you lose: with `capabilities.nodeSbomGeneration` at its default, `enable`, the node agent still lists the packages of private images, but where it is `disable`, which a cluster needs where the node agent cannot run ([The values](findings.md#the-values)), Kubescape scans images from public registries only. What else the value changes in Kubescape's results was not measured. A Kubescape installed with its own chart has the same default, and takes the value as `global.enableClusterWideSecretAccess=false`.

## The values netatlas's chart sets

Kubescape's values sit under `kubescape-operator` in netatlas's values, with the names Kubescape's chart gives them. netatlas's chart sets these, and leaves every other value at Kubescape's default:

| Value | netatlas's value | Why |
|---|---|---|
| `enabled` | `false` | Kubescape is installed only when you turn it on. |
| `ksNamespace` | `kubescape` | Kubescape's default. Kubescape's objects get a namespace of their own, which netatlas's chart creates, so the chart names it. The namespace does not keep Kubescape's accounts from netatlas's tokens ([Kubescape and Secrets](#kubescape-and-secrets)). |
| `capabilities.runtimeObservability` | `enable` | The node agent records each container's connections. Kubescape's default, set so the chart says what netatlas depends on. |
| `capabilities.networkPolicyService` | `enable` | Kubescape's storage builds the NetworkPolicy it suggests for each workload. Kubescape's default, set for the same reason. |
| `nodeAgent.config.maxLearningPeriod` | `24h` | How long Kubescape learns a container before it ends its record. Kubescape's default, set so the chart and the docs name one value. A day covers daily jobs; a shorter period misses calls made less often, and a longer one delays every suggestion. A pod's label `kubescape.io/max-sniffing-time` can set another. |
| `capabilities.continuousScan` | `enable` | Kubescape stores a full scan of each workload, with the name of every failed control and the paths to fix ([The values](findings.md#the-values)). |
| `continuousScanning.matchingRules.namespaces` | `[]` | Every namespace is scanned, where Kubescape's own default is the namespace `default` only. |
| `capabilities.kubescapeOffline` | `enable` | The operator sends no daily report to `version-check.ks-services.co`. |
| `kubescape.skipUpdateCheck` | `true` | The scanner checks for no update at `version-check.ks-services.co`. |
| `capabilities.admissionController` | `disable` | No admission webhook: Kubernetes would send it every pod change, every `exec` and every role change, and netatlas reads nothing from it. |
| `capabilities.seccompProfileService` | `disable` | Kubescape writes no seccomp profiles, which netatlas does not read, so the node agent does less. |
| `capabilities.nodeProfileService` and `capabilities.networkEventsStreaming` | `disable` | Both feed Kubescape's hosted service. Without a server, Kubescape's chart turns them off anyway and prints a warning for each; off here, nothing warns. |
| `capabilities.httpDetection` | `disable` | It runs only with runtime detection, which is off. |

## What the node agent needs from each node

The node agent is the DaemonSet `node-agent` in the namespace `kubescape`, with a pod on every Linux node. Kubescape's chart gives the pod no tolerations of its own, so a node whose taint keeps pods off, a control-plane node for example, runs no node agent.

The pod runs as root, in the node's process namespace. It is not privileged by default, but it adds these Linux capabilities: `SYS_ADMIN`, `SYS_PTRACE`, `NET_ADMIN`, `SYSLOG`, `SYS_RESOURCE`, `IPC_LOCK` and `NET_RAW`. Its SELinux type is `spc_t`, and AppArmor does not confine it.

It mounts these folders of the node:

- Read only: the node's root filesystem at `/host`, and `/var`, `/lib/modules`, `/sys/fs/cgroup` and `/boot`.
- Writable: `/run`, for the container runtime's socket; `/sys/kernel/debug` and `/sys/fs/bpf`, to load eBPF programs; and `/var/lib/kubelet`.

So the node agent sees every process, file and connection on its node. Whoever may change the DaemonSet or its ConfigMap, both named `node-agent`, or exec into its pods, can act as root on every node.

Its kernel needs fanotify permission events (`CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y`). netatlas's own tests measure this: the node agent starts and records on Amazon Linux 2023 for arm64, with its kernel 6.12, which has them, and it does not start on Docker Desktop.

## What it costs

The node agent runs on every node. It requests 100m CPU and 180Mi of memory, and is limited to 500m and 1400Mi. Kubescape's storage runs once per cluster: it requests 100m and 400Mi, is limited to 1500m and 1500Mi, and keeps a volume of 5Gi.

Measured once, in a trial on one node with small example containers: the node agent used 113 to 151 MiB and 10 to 22m CPU on average while it learned, and storage used 41 to 50 MiB. The node agent's image is 94.5 MB, and storage's 161 MB.

## Turn Kubescape on

In the cluster netatlas runs in, add `--set kubescape-operator.enabled=true` to the command of [Install](install.md). One install then gives netatlas and Kubescape:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --namespace netatlas --create-namespace -f values.yaml --set kubescape-operator.enabled=true
```

Kubescape's accounts can then read every Secret of that cluster, the tokens netatlas holds among them, unless you also set `kubescape-operator.global.enableClusterWideSecretAccess=false` ([Kubescape and Secrets](#kubescape-and-secrets)).

In a cluster netatlas reads, add it to the command of [Reader mode](reader-mode.md):

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=reader --set kubescape-operator.enabled=true
```

Helm installs a chart's CRDs only on its first install, so to turn Kubescape on in a release that exists, apply Kubescape's CRDs first, then upgrade the release in its namespace:

```sh
kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.4.0/deploy/kubescape-crds.yaml
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.enabled=true
```

### When the chart refuses

An upgrade of a release from before 0.4.0 that keeps its old values fails with:

`This release's values lack netatlas 0.4.0's defaults (mode, kubescape-operator.enabled). That happens when a chart is upgraded with --reuse-values. Run the upgrade again with --reset-then-reuse-values in its place.`

Without the check, such an upgrade would render none of netatlas's objects, and would install Kubescape unasked. Run the same upgrade with `--reset-then-reuse-values`, as the commands above do.

With Kubescape on, the chart checks that Kubescape's CRDs are in the cluster, and fails when one is missing. In a cluster that holds none of them, the message is:

`Kubescape's CRDs are missing (clustersecurityexceptions.kubescape.io, operatorcommands.kubescape.io, rules.kubescape.io, runtimerulealertbindings.kubescape.io, securityexceptions.kubescape.io, servicesscanresults.kubescape.io). Helm installs a chart's CRDs only on its first install: apply them first with kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.4.0/deploy/kubescape-crds.yaml`

You meet it when an upgrade turns Kubescape on before the CRDs are applied: apply them, then upgrade again. You also meet it when you preview a first install with `helm install --dry-run=server`, because a dry run installs no CRD: apply the CRDs first, or preview with `--dry-run=client`, which reads nothing from the cluster and skips the check.

## A Kubescape you installed yourself

A cluster can keep a Kubescape installed with Kubescape's own chart, as [Install Kubescape](findings.md#install-kubescape) describes. Keep Kubescape off in netatlas's chart there, and keep that Kubescape's `capabilities.runtimeObservability` and `capabilities.networkPolicyService` at `enable`, which are its defaults, so it records connections and suggests policies.

Turning Kubescape on in netatlas's chart beside that release fails with Helm's `exists and cannot be imported into the current release` and changes nothing, because the objects Kubescape's chart would create are already there.

To move to the Kubescape of netatlas's chart, remove the one you installed and its namespace, then run the two commands of [Turn Kubescape on](#turn-kubescape-on) for a release that exists:

```sh
helm uninstall kubescape -n kubescape
kubectl delete namespace kubescape
```

Deleting the namespace removes Kubescape's results and records with it. Kubescape then scans again and learns again: its records begin anew, and the containers that were already running get records that started late.

## Turning it off or uninstalling

Turn Kubescape off with an upgrade:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.4.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.enabled=false
```

That, or `helm uninstall` of the release, deletes Kubescape's objects and the namespace `kubescape`, with everything Kubescape kept there: its results and its records. Kubescape's six CRDs stay, because Helm never deletes a CRD it installed as one, and so does any resource made of them, such as a security exception. The eleven CRDs rendered as ordinary objects go with the release.
