/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  "Alerts is a page of its own under Security: what Kubescape's node agent detected in each workload, newest first, read from the node agent's log through each cluster's API server, with the rules in force and every log netatlas could not read named",
  "Workloads has an Alerts column with the alerts of the last 24 hours and the filter With alerts, and a workload's page has an Alerts tab",
  'A line of a way in shows the address and ports of the server it is on, not those of the whole way, and an Istio route on a port that nothing outside the cluster carries is no longer counted as a way in',
  "On a phone the Menu opens the list of pages also when the page's scripts fail to load",
  "The reader role also lists Kubescape's rules and rule bindings, and a Role in Kubescape's namespace lets netatlas read the node agent's log there: upgrading the chart grants them, and a cluster added on the page must be set up again",
  "The chart value alerts.logRole, set to always, makes the Role that reads the node agent's log in a render without a cluster, as a GitOps tool does",
];
