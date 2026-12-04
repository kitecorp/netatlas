/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'Workloads is a page of its own, next to Overview in the menu: every workload of a cluster with its pods, policies, findings and the calls Kubescape saw, with filters',
  "A workload's page has the tabs Summary, Findings and Behaviour, and its findings moved to the Findings tab; the old address leads there",
  'Behaviour lists the programs, files, system calls and Linux capabilities Kubescape saw each container use while it learned it',
  "Findings has a Loaded column and the filter Only in loaded packages, and an image's list can show only its loaded packages",
];
