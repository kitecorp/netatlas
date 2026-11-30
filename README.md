# netatlas

[![CI on master](https://github.com/kitecorp/netatlas/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/kitecorp/netatlas/actions/workflows/ci.yml?query=branch%3Amaster)
[![Latest release](https://img.shields.io/github/v/tag/kitecorp/netatlas?sort=semver&label=release)](https://github.com/kitecorp/netatlas/releases)
[![Licence: Apache-2.0](https://img.shields.io/github/license/kitecorp/netatlas)](LICENSE)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/netatlas)](https://artifacthub.io/packages/search?repo=netatlas)

netatlas is an open-source, self-hosted security UI for the Kubernetes clusters you run, installed in one of them with Helm. It maps NetworkPolicies and Istio AuthorizationPolicies, checks them against the traffic Istio records, shows what calls outside each cluster, and lists Kubescape's vulnerabilities and failed controls for each workload. Its Overview lists first the workloads that no policy restricts and that have critical or high vulnerabilities.

It is for platform and security engineers who run Kubernetes, one cluster or several, and want to see which workloads may call which, and which workloads no policy restricts. The Policy map works with NetworkPolicies alone. Traffic needs Istio and a Prometheus that scrapes it, and Findings need Kubescape.

It reads a cluster with a read-only role and never reads Secrets. The one thing it writes is a NetworkPolicy: you edit it as a draft in your browser, then copy the YAML for git or apply it with your own token.

[![The demo video, which plays on the netatlas site: the Overview, the Policy map and the editor, Traffic, Outbound and Findings on the two example clusters, here at the Policy map of atlas-b with the panel of recommender, an open workload with high vulnerabilities](docs/demo/netatlas-demo.webp)](https://netatlas.dev/docs/demo/netatlas-demo.mp4)

[Watch the demo](https://netatlas.dev/docs/demo/netatlas-demo.mp4), about a minute with no sound: the Overview, the Policy map, a policy drafted in the editor, Traffic, Outbound and Findings. The [netatlas site](https://netatlas.dev/) plays it on its home page and has the documentation.

## Quick start

Install it in a cluster and let it read that cluster with its own ServiceAccount. Write `values.yaml`:

```yaml
clusters:
  - name: my-cluster
    login:
      type: inCluster
```

Then install the chart and open netatlas on http://localhost:3000:

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.3.1 --namespace netatlas --create-namespace -f values.yaml
kubectl -n netatlas port-forward svc/netatlas 3000:80
```

To show traffic and what leaves the cluster, name the cluster's Prometheus too: [Connect netatlas to Prometheus](docs/traffic.md#connect-netatlas-to-prometheus).

If netatlas helps you, a star on GitHub helps other engineers find it.

## What you see

![The Policy map of atlas-b: its workloads in namespace boxes, the Internet as one node, and a line for each call a NetworkPolicy or an Istio AuthorizationPolicy allows, with the open workloads marked and the one with high vulnerabilities marked open and vulnerable](docs/screenshots/map.png)

Policy map: which workload may call which, by NetworkPolicy and by Istio.

![The Traffic view of the example cluster atlas-b: its workloads in namespace boxes, laid out top to bottom, each call with its requests or bytes a second, a dashed line where no policy covers a call and a dotted one where a policy allows a call nobody made, and the list of what stands out beside the map](docs/screenshots/traffic.png)

Traffic: the calls Istio measured in the last 5 minutes, each marked against the policies.

![The Overview of the two example clusters, atlas-a and atlas-b: the totals, a row per cluster with its Kubernetes version, workloads, policies, open workloads, enforcer, Istio mode and the critical and high vulnerabilities and failed controls Kubescape found, and the list of what needs attention](docs/screenshots/overview.png)

Overview: every cluster in one table, and what needs attention in each.

![The Outbound view of atlas-b: the ServiceEntry host outside-http.example with the workloads that may call it and the one that does, the TCP calls Istio cannot name, and the workloads that may call any other address or domain](docs/screenshots/outbound.png)

Outbound: each destination outside the cluster, who may call it and who does.

![The Findings view of atlas-b: a row per workload, grouped by namespace with each namespace's totals, with its critical, high, medium and low vulnerabilities and failed controls and the time of each scan, the open workloads marked, not scanned where Kubescape has no result, and the filters above the table](docs/screenshots/findings.png)

Findings: each workload's vulnerabilities and failed controls from Kubescape, the most severe first in each namespace.

0.3.0 adds the Findings view, and what Kubescape found shows in the Overview and on both maps. It also changes what open means: a workload is open when no NetworkPolicy selects it for ingress and no ALLOW AuthorizationPolicy selects it, where the Overview of earlier versions counted the workloads that no policy selects. Kubescape is a separate project that you install in each cluster: [Findings](docs/findings.md) says how.

0.3.1 also counts a workload as open when a policy selects it but lets every caller in: NetworkPolicies whose rules let any caller in on every port no longer count as restricting it, and neither does an ALLOW AuthorizationPolicy with an empty rule.

- **Overview**: a row per cluster with its Kubernetes version, workloads, policies, open workloads (a workload is open when no NetworkPolicy and no ALLOW AuthorizationPolicy restricts who may call it, so Istio lets in every request its DENY and CUSTOM policies do not refuse: [Open workloads](docs/open-workloads.md)), the enforcer it found, its Istio mode, the critical and high vulnerabilities and failed controls Kubescape found in its workloads, and a list of what needs attention. The list names the open workloads that have a critical or high vulnerability. It also warns when an egress NetworkPolicy keeps a workload from istiod, so new pods do not become ready, or from the cluster's DNS, so names do not resolve ([Egress the mesh needs](docs/mesh-egress.md)).
- **Policy map**: one cluster's workloads by namespace, the Internet as one node, and a line for each call a NetworkPolicy or an Istio AuthorizationPolicy allows. An open workload is marked open, and its mark names the DENY and CUSTOM policies that still refuse some callers, for example `any caller recommender-deny does not refuse`; the workload panel says why it is open and shows its findings. An open workload with a critical or high vulnerability in its own containers is also marked `open and vulnerable`. The map and the workload panel draw each layer's own lines, so an Istio line can be drawn for a pair a NetworkPolicy refuses, and the Traffic view's Allowed, not used lists a pair only when neither layer refuses it. The Internet node opens a short list of what leaves the cluster. The map is laid out top to bottom, with a caller above what it calls, and is scaled to fit the width of its box when first drawn, so a tall map makes the page longer. It has Zoom In, Zoom Out and Fit View buttons, and you drag it to move it ([the map](docs/policy-map.md#moving-around-the-map)).
- **Policies**: every policy, grouped by cluster, and the editor for one NetworkPolicy, with a line difference before anything is saved. Istio policies are shown, not edited.
- **Traffic**: one cluster's calls, read from Istio's metrics in Prometheus: requests, errors and bytes per second over the last 5 minutes. Each call is marked against the policies: allowed, covered by no policy, refused by Istio, refused by the network, or answered though the policies deny it, and a call that leaves the cluster goes to the Internet node. A dotted line is a call a policy allows that was not seen, and a grey dotted one, labelled `not measured`, is a call behind a waypoint that could not be measured. A list shows what stands out. Where netatlas may not read a kind of policy, it says so and leaves the calls that need it unmarked ([Traffic](docs/traffic.md)).
- **Outbound**: a row for each destination outside the cluster, with the workloads that may call it, by NetworkPolicy (IP addresses) and by Istio (host names) side by side, and the workloads that do call it, from the same metrics. A search box finds a destination or a workload ([Outbound](docs/outbound.md)).
- **Findings**: what Kubescape found in each workload of one cluster, read from the results Kubescape stores in the cluster: the vulnerabilities in the images of its own containers and the controls its configuration fails, counted by severity. A workload's page lists each image's vulnerabilities with the version that fixes them, and each failed control with the paths to change. The containers Istio adds are listed apart, and Kubescape's results about things that are not workloads are under Other resources. A side that Kubescape has no result for says so, and never shows a zero ([Findings](docs/findings.md)).

netatlas watches namespaces, pods, ReplicaSets, Jobs, DaemonSets, NetworkPolicies, AuthorizationPolicies, ServiceEntries and Sidecars, and the ConfigMap istio, which is Istio's mesh config: no other ConfigMap is read. Where Kubescape is installed, it lists and reads Kubescape's results, four kinds of the API group `spdx.softwarecomposition.kubescape.io`, and never watches them ([what netatlas reads from Kubescape](docs/findings.md#what-netatlas-reads-from-kubescape)). It never reads Secrets, and it stores no token: Apply uses the token you paste for that one request. Traffic comes from the Prometheus you name for a cluster.

## How it works

netatlas runs once, in one cluster, and reaches every cluster you list only through its Kubernetes API and the Prometheus you name for it; this picture shows what it reads there and the one thing it writes.

![netatlas reads each cluster's Kubernetes API, Prometheus and Kubescape's results, and writes only the NetworkPolicy you apply with your own token](docs/screenshots/how-it-works.svg)

## Documentation

- [Install](docs/install.md): the chart, its values, port-forward, health and the ingress.
- [Clusters](docs/clusters.md): the `clusters` value, and reading a cluster with a token.
- [EKS](docs/eks.md): reading EKS clusters with the pod's AWS role.
- [Policy map](docs/policy-map.md): which workload may call which, by NetworkPolicy and by Istio, and how to move around the map.
- [Open workloads](docs/open-workloads.md): what open means, where netatlas shows it, and how to close one.
- [Istio AuthorizationPolicies](docs/istio-authorization-policies.md): how Istio decides, what netatlas draws for each policy, and the calls Istio refused.
- [Egress the mesh needs](docs/mesh-egress.md): egress policies that cut a workload off from istiod or DNS, and the rule that fixes each.
- [Editing and Apply](docs/editing.md): the editor, Copy YAML and Apply with your token.
- [Traffic](docs/traffic.md): Prometheus access, what the figures and marks mean, and what Istio's metrics cannot tell.
- [Outbound](docs/outbound.md): each destination outside a cluster, the workloads that may call it and the ones that do.
- [Findings](docs/findings.md): Kubescape's results per workload, installing Kubescape for netatlas, and what each state means.
- [What netatlas does not do yet](docs/todo.md)

## Development

netatlas is a Next.js app in TypeScript. With Node 26.13.1 or later:

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm run lint
npm test
npm run build
npm run test:package
npm run e2e:standalone
```

`npm run e2e:standalone` runs the built server, so it comes after `npm run build`. Both browser runs need the Chromium that `npx playwright install chromium` downloads. `npm run test:package` renders the chart with helm and tests the release's version check, `scripts/release-versions.sh`, which reads the files with yq, so it needs both. It also tests `scripts/release-github.sh`, which creates the GitHub Release with curl and jq.

The kind battery starts two kind clusters with an example shop. The one with Istio also runs Istio's sample Prometheus and a load generator, which calls servers in that cluster and servers outside both clusters, in one docker container. The battery installs netatlas in the other cluster with its chart, waits until Prometheus has recorded the load generator's calls, and runs the browser journeys against both clusters. `kubescape.sh` installs Kubescape's storage alone in the cluster with Istio, so nothing scans, and writes fixed results into it, which the findings journeys read. `down.sh` deletes the clusters and the container. It needs docker, kind, helm, kubectl and Playwright's Chromium:

```sh
bash scripts/e2e/up.sh
bash scripts/e2e/kubescape.sh
bash scripts/e2e/install.sh
bash scripts/e2e/wait-traffic.sh
npm run e2e:kind
bash scripts/e2e/down.sh
```

A run stopped inside a journey leaves its change in the clusters: the namespaces journeys 07 and 08 make in atlas-b, journey 05's change to a policy in atlas-a, and the Prometheus that journey 09 stops. `npm run e2e:kind` puts these back before its first journey, so a rerun needs no `up.sh`. The exception is journey 99, which stops atlas-b: after it, `npm run e2e:kind` stops at once with `atlas-b does not answer: start it again with bash scripts/e2e/up.sh`. Starting atlas-b again starts Kubescape's storage again, whose cleanup deletes some of the written results, so after `up.sh` run `kubescape.sh` again; until then `npm run e2e:kind` stops with `Kubescape's fixtures are missing in atlas-b: run bash scripts/e2e/kubescape.sh`.

The pictures in this README are committed under `docs/screenshots/`. `npm run screenshots` takes them again from the same clusters, for example for a release, and fails rather than take a page that has not finished loading. Run it after `wait-traffic.sh` and before `npm run e2e:kind`, whose last journey stops atlas-b.

The demo video, on the site's home page and linked at the top of this README, is recorded from the same clusters by `npm run demo`: a Playwright walk through the Overview, the Policy map and the editor, Traffic, Outbound and Findings that applies nothing, then `scripts/encode-demo.sh`, which makes the walk and a clip of each view into MP4 files under `docs/demo/`, with the poster of the whole walk, and their lengths in `site/data/demo.toml`. ffmpeg runs in docker, in the image `scripts/ffmpeg-image` pins by digest. Run it after `wait-traffic.sh` and before `npm run e2e:kind`, and before each release is tagged, so the video shows the release. GitHub plays no video a README names, so this README shows the poster and links the video on the site.

The documentation site is the home page under `site/`, the pages under `docs/`, the pictures under `docs/screenshots/` and the demo under `docs/demo/`, built with Hugo in docker and then checked. Its footer reads this README's Documentation list and Made by section:

```sh
scripts/build-site.sh <empty folder>
scripts/check-site.sh <that folder>
```

The check reads Ubuntu's grep and awk, which differ from a Mac's and from those of CI's runners, so CI runs it with `scripts/check-site-linux.sh <that folder>`, in docker, in the Ubuntu image `scripts/ubuntu-image` pins by digest; run it the same way before a push. The site's browser tests open the built site in Chromium and WebKit, in Playwright's image, which `scripts/playwright-image` pins by digest and which must name the Playwright release `npm ci` installed:

```sh
scripts/e2e-site-linux.sh <that folder>
```

## Made by

netatlas is made by the team behind [Transferify](https://transferify.eu) ([transferify.ro](https://transferify.ro) in Romania).

## Licence

Apache-2.0. See [LICENSE](LICENSE).
