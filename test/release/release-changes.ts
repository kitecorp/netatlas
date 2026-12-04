/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'The Traffic map starts at a size where every name can be read, draws alike workloads of a namespace in rows with one line to each peer, and shows only the calls of a workload you choose',
  'Traffic and Outbound have a Time choice, from the last 5 minutes to the last 7 days, kept in the address',
  'Outbound is a page of its own, under Network in the menu',
  'The data sources moved from the menu to a list in the header',
  'A double click on a map no longer selects its text',
];
