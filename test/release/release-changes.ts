/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'Exposure is a page of its own under Network: each way into a cluster from outside it, with its address, ports, hosts and paths, who may connect and the workloads behind it',
  "Ingresses, Gateway API routes and Istio's Gateways with their VirtualServices are followed to the workloads they lead to, and a route netatlas cannot follow says why",
  "Workloads has a Ways in column that shows the count and where each workload is first reached, with how many more, and the filter Exposed only, and a workload's page has a Ways in tab with one line for each host and path that leads to it and what it goes through",
  "A workload's panel on the Policy map starts with its ways in from outside, and the map draws a line from the Internet to each workload a way in reaches, labelled with its first host and path, or its first address, and how many more; Ways in in the Lines dropdown turns them off",
  "On a phone the menu is a bar with netatlas's mark, the cluster's name and a Menu button, which lists every page by name",
  "The reader role also reads Ingresses, IngressClasses, the five Gateway API route kinds, and Istio's Gateways and VirtualServices: upgrading the chart grants them, and a cluster added on the page must be set up again",
];
