/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'netatlas reads EndpointSlices, so a Service with a cluster IP and no selector counts as a way in to the pods its EndpointSlices name, in any namespace',
  'A ServiceEntry with a workloadSelector and a resolution other than NONE counts as a way in to the pods it selects, through its waypoint or straight to them',
  'Where netatlas cannot tell which waypoint decides the calls into a workload, it no longer shows a call that may pass that waypoint as refused by an Istio policy for certain',
  'A setup from a pasted kubeconfig makes nothing in a cluster with an access release, so the upgrade with access.writer=true needs no step by hand',
  'Upgrading from 0.6.0: upgrade netatlas, set up each cluster added on the page again, then upgrade each access release',
];
