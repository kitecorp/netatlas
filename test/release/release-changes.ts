/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'Alerts: the node agents are listed in pages, the log of a container before its restart is read once, a node clock still back at the next read is followed, the first read covers the last 24 hours, and a count stops saying or more once what was missed is older than those 24 hours',
  "Alerts: a line dated more than 5 minutes ahead of netatlas's clock is left out and counted",
  "Alerts: when netatlas is refused the node agents' logs while it still holds alerts, the commands that grant the read again are shown under the notes",
  'A screen reader hears how many rows a filter or a search leaves and each new Alerts note, and every page has a title of its own',
  "Exposure: a large VirtualService is followed workload by workload, and the port an Istio Gateway's pods listen on is worked out pod by pod from the Services of their own namespace that select them",
];
