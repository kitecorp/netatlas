# Kubescape with netatlas's chart

netatlas's chart can install Kubescape in the same release. Kubescape then scans each workload's images and configuration, and the [Findings](findings.md) view reads its results. Its node agent records the connections each container makes, which netatlas shows ([Connections](connections.md)), and Kubescape builds a NetworkPolicy for each workload from them ([Suggested policies](suggested-policies.md)). With its runtime detection on, which netatlas's chart sets, the node agent also raises alerts, which netatlas reads from its log ([Alerts](alerts.md)). The alerts show a process's arguments to everyone who signs in, so decide who signs in before you turn Kubescape on ([Who can reach netatlas](install.md#who-can-reach-netatlas)). Kubescape is off by default, and the value `kubescape-operator.enabled` turns it on, in every mode of the chart: with netatlas in writer or viewer mode, or with the read access in access mode.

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

Kubescape's accounts `kubescape` and `operator`, in the namespace `kubescape`, may get, list and watch every Secret of the cluster Kubescape runs in, and so may anyone who can run a pod as one of them. Kubescape reads image pull Secrets that way, to scan private images. In the cluster netatlas runs in, that includes netatlas's password, the Secrets of the clusters you list with `login.type: token`, and `<release>-clusters`, with netatlas's token for each cluster added on the page. A token in `<release>-clusters` expires at most a day after netatlas made it, but whoever holds a working one can make new ones. In a cluster netatlas reads, netatlas keeps no Secret ([Keeping netatlas's tokens safe](clusters.md#keeping-netatlass-tokens-safe)).

netatlas's chart keeps Kubescape's default, `true`, and writes it out in its values as `kubescape-operator.global.enableClusterWideSecretAccess: true`, because a measurement chose it by the rule of [How the default is chosen](#how-the-default-is-chosen). Neither value is offered here as the better one: `true` lets the two accounts read every Secret, and `false` takes that read away and costs some of Kubescape's results. The rest of this section says what each gives and takes, so that you can choose.

### What the measurement found

The measurement ran Kubescape's chart 1.42.0, the version netatlas's chart installs, in kind clusters with two workloads that run the same packages: `private/app`, whose image Kubescape can pull only with the workload's pull Secret `regcred`, and `public/app`, whose image needs none. The run [46860699399](https://github.com/kitecorp/netatlas/actions/runs/46860699399) wrote this result, committed as `e2e/kubescape-secrets/measured.json`:

```json
{
  "kubescape": "1.42.0",
  "run": "https://github.com/kitecorp/netatlas/actions/runs/46860699399",
  "outcome": "differs",
  "differs": [
    "l2 secret=false: private/deployment-app failed=C-0004,C-0009,C-0013,C-0016,C-0017,C-0018,C-0030,C-0034,C-0050,C-0055,C-0056,C-0076,C-0077,C-0190,C-0210,C-0211,C-0234,C-0236,C-0237,C-0260,C-0261,C-0268,C-0269,C-0270,C-0271 not-evaluated= incomplete=C-0212,C-0255",
    "l2 secret=true: private/deployment-app failed=C-0004,C-0009,C-0013,C-0016,C-0017,C-0018,C-0030,C-0034,C-0050,C-0055,C-0056,C-0076,C-0077,C-0190,C-0210,C-0211,C-0234,C-0236,C-0237,C-0260,C-0261,C-0268,C-0269,C-0270,C-0271 not-evaluated= incomplete=",
    "l2 secret=true: private/secret-regcred failed= not-evaluated= incomplete="
  ],
  "sbomDisablePrivateManifest": "lost"
}
```

With the value `false`, and node SBOM generation on, as netatlas's chart installs Kubescape:

- Kubescape made no configuration scan of the pull Secret `regcred`: L2's line `private/secret-regcred` is missing.
- The configuration scans of both workloads' Deployments passed two controls with incomplete coverage, `C-0212` (The default namespace should not be used) and `C-0255` (Workload with secret access): L2's `private/deployment-app` and `public/deployment-app` end in `incomplete=C-0212,C-0255`. Each failed the same 25 controls as with `true`, and left no control unevaluated.
- The accounts `kubescape` and `operator` could not list Secrets (L5).
- Nothing else in the lists changed: each workload kept its vulnerability result with the same count of each severity (L1), its profile with the status completed (L3), and its suggested NetworkPolicy (L4).

With node SBOM generation off as well, `private/app` got no vulnerability result, where it got one with `true`, and `public/app` kept its own: `sbomDisablePrivateManifest` is `lost`. A cluster needs node SBOM generation off where the node agent cannot run ([The values](findings.md#the-values)).

By the rule, the outcome is `differs` whenever the value changes any line of `private/app` in a run that counts, and taking the access away changes its configuration scans: Kubescape cannot scan its pull Secret, and two controls pass only with incomplete coverage. So this measurement cannot answer `same` while the value changes a configuration scan, and by the rule the default stays as Kubescape ships it, `true`.

### What `false` takes away, and what it leaves

With `false`, the ClusterRoles `kubescape` and `operator` lose their rule on Secrets, so neither account reads a Secret outside the namespace `kubescape` through the cluster's API, netatlas's password and `<release>-clusters` among them. A token read before you turn it off works until it expires, and its holder can make new ones ([End every token of a cluster](clusters.md#end-every-token-of-a-cluster)). The chart, rendered with Kubescape on, keeps these with either value:

- Kubescape's Role `operator` in the namespace `kubescape`, which may create, get, update, watch, list, patch and delete the Secrets of that namespace. netatlas keeps none there.
- netatlas's own Role, in its namespace, which may patch its two Secrets, `<release>-clusters` and `<release>-login`, and so read them.
- The ClusterRole `node-agent`, bound to the node agent's account, which grants `get` on `nodes/proxy`: by [Kubernetes' own docs](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-authn-authz/#get-nodes-proxy-warning), that lets the account run commands in any container on a node. The node agent also runs as root in its node's process namespace, with the node's filesystem mounted ([What the node agent needs from each node](#what-the-node-agent-needs-from-each-node)), and netatlas's pod holds its two Secrets as files. So whoever runs as the node agent can still reach netatlas's container and those files, whatever the value.

### Turning the access off

Add `--set kubescape-operator.global.enableClusterWideSecretAccess=false` to the command that installs Kubescape ([Turn Kubescape on](#turn-kubescape-on)), or to an upgrade of the release with `--reset-then-reuse-values`. A Kubescape installed with its own chart has the same default, and takes the value as `global.enableClusterWideSecretAccess=false`.

## How the default is chosen

Whether netatlas's chart takes that access away by default is measured, not assumed, and decided by the rule below. Its checks V1 to V4 and its outcome were written before the first measurement. V5 was added before the first measurement that counted, once it was found that a workload Kubescape missed could read as an outcome. V3 was narrowed to L1, L3 and L4 after a measurement that read each configuration scan in full showed that the value changes the public workload's scan too. That narrowing settled the outcome: the value changes the configuration scan of `private/app` too, and by the rule any change there is `differs`. The workflow `.github/workflows/kubescape-secrets.yml` measures it in CI, when run by hand or when a push to a branch other than `master` changes one of its files. It makes four runs, each in a kind cluster of its own: the value `kubescape-operator.global.enableClusterWideSecretAccess` at `true` and at `false`, each with node SBOM generation (`capabilities.nodeSbomGeneration`) on and off. Each run installs netatlas's chart in access mode with Kubescape on and every scan at netatlas's chart defaults. Once Kubescape is ready to scan, with its node agent running and its image scanner's vulnerability database loaded, the run starts two workloads that run the same packages: `private/app`, whose image is the private probe of [The probe image](#the-probe-image), which Kubescape can pull only with the workload's pull Secret, and `public/app`, whose image is public. They start after Kubescape, as a workload you deploy into a cluster that runs Kubescape does, because a workload that was already running when Kubescape's node agent started can get no vulnerability result until it restarts ([Why a side has no results](findings.md#why-a-side-has-no-results)). Once both workloads have every record, or 25 minutes after both started, the run writes five lists:

- L1: each workload's vulnerability manifests, with their count of each severity, read in full as [Findings](findings.md) reads them, so a count that differs between two runs shows in their lines.
- L2: the configuration scan of each object Kubescape scanned in the two workloads' namespaces, such as each workload's Deployment, with the controls the scan failed, the ones it did not evaluate and the ones it passed with incomplete coverage. Kubescape gives those last two results when it could collect none, or not all, of the resources a control reads, which taking away the access can cause, so the line names them as well as the failed ones. Each scan is read whole with `get`, as a workload's page in [Findings](findings.md) reads it, because a plain list of the scans carries each scan's metadata alone, without its controls.
- L3: the node agent's profile of each workload's container, with its status.
- L4: the NetworkPolicy Kubescape suggests for each workload.
- L5: whether the accounts `kubescape`, `operator` and `node-agent` may list every Secret of the cluster.

`scripts/e2e/kubescape-secrets-outcome.mjs` applies the rule to the four runs' lists:

1. Validity. Every check must hold, or the run is void: nothing from it is committed, its cause is fixed, and the workflow runs again. If no run is valid after two such fixes, the default stays Kubescape's own, `true`.
   - V1: the probe refused a read without a login in all four runs.
   - V2: L5 shows that the value took effect. With `true`, the accounts `kubescape` and `operator` may list every Secret; with `false`, neither may; `node-agent` may not in any run.
   - V3, the control: for each setting of node SBOM generation, every line of `public/app` in L1, L3 and L4 is the same with `true` and with `false`. Otherwise something other than the value differed between the runs, such as Kubescape's vulnerability database. L2 is not compared, because the value itself changes every workload's configuration scan: with `false`, a control that reads Secrets passes only with incomplete coverage.
   - V4: the run with `true` and node SBOM generation on measured something: `private/app` has a line in each of L1 to L4.
   - V5: every run saw both workloads: in each of the four runs, `public/app` has a line in each of L1 to L4, and `private/app` has a line in L3 and in L4. A line missing there cannot come from the value: L3 and L4 come from what the node agent records, the node agent may list no Secret in any run, and the image of `public/app` needs no pull Secret. It is missing because Kubescape missed the workload in that run, as a node agent can miss a container that starts after it.
2. Outcome, from the two runs with node SBOM generation on, as netatlas's chart installs Kubescape:
   - `same`: every line of `private/app` in L1 to L4 with `false` equals its line with `true`. The default becomes `false`.
   - `differs`: with `false`, a line of `private/app` is different, or its line in L1 or L2 is missing; a line missing in L3 or L4 makes the run void (V5). The default stays `true`, `docs/kubescape.md` names each line lost, and the release notes say what `false` costs.
3. The two runs with node SBOM generation off decide nothing. Whether `private/app` still has a line in L1 there with `false`, `kept` or `lost`, is recorded, and `docs/kubescape.md` says what turning node SBOM generation off costs with the value off. When `private/app` has no line in L1 there even with `true`, the record is `not-measured`: something other than the value kept Kubescape from the probe, and `docs/kubescape.md` says nothing of what the value costs there.

## The probe image

The measurement needs an image that Kubescape can pull only with a pull Secret, so each run makes one and serves it from a registry of its own. The image is fortio's, the one `scripts/e2e/images.sh` pins, with one label added, `netatlas.probe=private`. Its packages are fortio's, as those of `public/app` are, and its digest is its own, so Kubescape scans it apart from the public image.

The registry runs in a container on the runner, from the `registry` image `scripts/e2e/images.sh` pins. It answers only the user `probe` with a password the run makes when it starts. The password reaches each program through a file or its standard input: it is on no command line and in no file of the repository, the job's log masks it, and it ends with the job. The run pushes the probe through the registry's port on the runner's loopback, `127.0.0.1:5001`. Once the run's cluster exists, the registry joins kind's network, and the cluster pulls the probe by the registry's address there, as `<address>:5000/netatlas-probe:private`. The pull Secret `regcred` of `private/app` holds the user and the password for that address.

The registry speaks plain http, with no certificate. The cluster's node is told to use plain http for that one address. Kubescape's scanner uses plain http by itself for a registry at a private address, in 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16, as the library it pulls with does, and it has no setting for that which reaches a pod's pull Secret. kind's network takes its address from docker's address pools, which are private unless the runner's docker is set otherwise. When the address is not private, the run stops before it installs anything, with: `The probe's registry is at <address> on kind's network, which is not a private address, so Kubescape's scanner would not use plain http for it: see docs/kubescape.md, "The probe image".`

The registry must refuse a read without a login: a probe that answers without one needs no Secret, and a run with it measures nothing. Each run, right after the push and before its cluster is made, reads the probe without a login, and goes on only when the registry refuses the read for want of one. Otherwise it stops with: `The probe's registry answers without a login, so this run cannot measure what Secret access gives: see docs/kubescape.md, "The probe image".` A read that fails for another reason, a registry that does not answer for example, stops the run with docker's own words.

At the end of each run, the job prints how many requests the registry answered, by client and by answer. Each client is named as the registry saw it, by the first word of its user agent: for example `containerd/<version>` for the node's container runtime, which pulls `private/app`'s image. The word is what the client calls itself, a program or the library it pulls with, so the job names no program beyond it. With node SBOM generation on, Kubescape lists the image's packages on the node, from the running container, so its scanner may send the registry no request at all.

## The values netatlas's chart sets

Kubescape's values sit under `kubescape-operator` in netatlas's values, with the names Kubescape's chart gives them. netatlas's chart sets these, and leaves every other value at Kubescape's default:

| Value | netatlas's value | Why |
|---|---|---|
| `enabled` | `false` | Kubescape is installed only when you turn it on. |
| `ksNamespace` | `kubescape` | Kubescape's default. Kubescape's objects get a namespace of their own, which netatlas's chart creates, so the chart names it. The namespace does not keep Kubescape's accounts from netatlas's tokens ([Kubescape and Secrets](#kubescape-and-secrets)). |
| `global.enableClusterWideSecretAccess` | `true` | Kubescape's default, written out because a measurement chose it: Kubescape's accounts `kubescape` and `operator` may get, list and watch every Secret of the cluster ([Kubescape and Secrets](#kubescape-and-secrets)). |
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
| `capabilities.runtimeDetection` | `enable` | The node agent evaluates its rules and writes an alert to its log for each rule that fires, which the [Alerts](alerts.md) page reads. Kubescape's own default is `disable`. Alerts show a process's arguments to everyone who signs in. To turn it off, set it to `disable` ([Turn runtime detection on](alerts.md#turn-runtime-detection-on)). |
| `alertCRD.installDefault` | `true` | Kubescape installs its default rules and its default rule binding, `all-rules-all-pods`, which leaves out the namespaces in Kubescape's `excludeNamespaces` ([Rules in force](alerts.md#rules-in-force)). Without a binding the node agent raises no alert. Kubescape's own default is `false`. |
| `capabilities.httpDetection` | `disable` | It runs only with runtime detection. It stays off in netatlas's chart also where runtime detection is on, because netatlas does not read what it would add. |

## What the node agent needs from each node

The node agent is the DaemonSet `node-agent` in the namespace `kubescape`, with a pod on every Linux node. Kubescape's chart gives the pod no tolerations of its own, so a node whose taint keeps pods off, a control-plane node for example, runs no node agent.

The pod runs as root, in the node's process namespace. It is not privileged by default, but it adds these Linux capabilities: `SYS_ADMIN`, `SYS_PTRACE`, `NET_ADMIN`, `SYSLOG`, `SYS_RESOURCE`, `IPC_LOCK` and `NET_RAW`. Its SELinux type is `spc_t`, and AppArmor does not confine it.

It mounts these folders of the node:

- Readable, not writable: the node's root filesystem at `/host`, and `/var`, `/lib/modules`, `/sys/fs/cgroup` and `/boot`.
- Writable: `/run`, for the container runtime's socket; `/sys/kernel/debug` and `/sys/fs/bpf`, to load eBPF programs; and `/var/lib/kubelet`.

So the node agent sees every process, file and connection on its node. Whoever may change the DaemonSet or its ConfigMap, both named `node-agent`, or exec into its pods, can act as root on every node.

Its kernel needs fanotify permission events (`CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y`). netatlas's own tests measure this: the node agent starts and records on Amazon Linux 2023 for arm64, with its kernel 6.12, which has them, and it does not start on Docker Desktop.

## What it costs

The node agent runs on every node. It requests 100m CPU and 180Mi of memory, and is limited to 500m and 1400Mi. Kubescape's storage runs once per cluster: it requests 100m and 400Mi, is limited to 1500m and 1500Mi, and keeps a volume of 5Gi.

Runtime detection, which netatlas's chart turns on, adds the node agent's evaluation of its rules. netatlas has not measured what that costs, so this page gives no figure, and it is on by default all the same.

Measured once, in a trial on one node with small example containers: the node agent used 113 to 151 MiB and 10 to 22m CPU on average while it learned, and storage used 41 to 50 MiB. The node agent's image is 94.5 MB, and storage's 161 MB.

## Turn Kubescape on

In the cluster netatlas runs in, add `--set kubescape-operator.enabled=true` to the command of [Install](install.md). One install then gives netatlas and Kubescape:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --namespace netatlas --create-namespace --set kubescape-operator.enabled=true
```

Kubescape's accounts can then read every Secret of that cluster, the tokens netatlas holds among them, unless you also set `kubescape-operator.global.enableClusterWideSecretAccess=false`. [Kubescape and Secrets](#kubescape-and-secrets) says what that takes away and what it costs.

In a cluster netatlas reads, add it to the command of [Access mode](access-mode.md):

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --kube-context <cluster-to-read> --namespace netatlas-access --create-namespace --set mode=access --set kubescape-operator.enabled=true
```

Helm installs a chart's CRDs only on its first install, so to turn Kubescape on in a release that exists, apply Kubescape's CRDs first, then upgrade the release in its namespace:

```sh
kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.14.0/deploy/kubescape-crds.yaml
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.enabled=true
```

### When the chart refuses

With Kubescape on, the chart checks that Kubescape's CRDs are in the cluster, and fails when one is missing. In a cluster that holds none of them, the message is:

`Kubescape's CRDs are missing (clustersecurityexceptions.kubescape.io, operatorcommands.kubescape.io, rules.kubescape.io, runtimerulealertbindings.kubescape.io, securityexceptions.kubescape.io, servicesscanresults.kubescape.io). Helm installs a chart's CRDs only on its first install: apply them first with kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.14.0/deploy/kubescape-crds.yaml`

You meet it when an upgrade turns Kubescape on before the CRDs are applied: apply them, then upgrade again. You also meet it when you preview a first install with `helm install --dry-run=server`, because a dry run installs no CRD: apply the CRDs first, or preview with `--dry-run=client`, which reads nothing from the cluster and skips the check.

## A Kubescape you installed yourself

A cluster can keep a Kubescape installed with Kubescape's own chart, as [Install Kubescape](findings.md#install-kubescape) describes. Keep Kubescape off in netatlas's chart there, and keep that Kubescape's `capabilities.runtimeObservability` and `capabilities.networkPolicyService` at `enable`, which are its defaults, so it records connections and suggests policies.

Turning Kubescape on in netatlas's chart beside that release fails with Helm's `exists and cannot be imported into the current release` and changes nothing, because the objects Kubescape's chart would create are already there.

To move to the Kubescape of netatlas's chart, remove the one you installed and its namespace, then run the two commands of [Turn Kubescape on](#turn-kubescape-on) for a release that exists:

```sh
helm uninstall kubescape -n kubescape
kubectl delete namespace kubescape
```

Deleting the namespace removes Kubescape's results and records with it. Kubescape then scans again and learns again: its records begin anew, and the containers that were already running get records that started late and can get no vulnerability result until they restart ([Why a side has no results](findings.md#why-a-side-has-no-results)).

## Turning it off or uninstalling

Turn Kubescape off with an upgrade:

```sh
helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --namespace <its namespace> --reset-then-reuse-values --set kubescape-operator.enabled=false
```

That, or `helm uninstall` of the release, deletes Kubescape's objects and the namespace `kubescape`, with everything Kubescape kept there: its results and its records. Kubescape's six CRDs stay, because Helm never deletes a CRD it installed as one, and so does any resource made of them, such as a security exception. The eleven CRDs rendered as ordinary objects go with the release.
