/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'The Policy map and Traffic have a Full screen button, and Escape leaves full screen',
  "The menu, the legend and the groups of a workload's panel fold away, and the browser remembers each choice in a cookie",
  "A workload's panel opens as a drawer over the map, so the map keeps its width and stays usable beside it",
  'The Policy map packs namespaces with no line between them in rows, and starts large enough to read every name',
  'A Grid view lists the workloads by namespace as tiles, and a cluster whose map has no line starts in it',
  'A workload that NetworkPolicies restrict both ways, with no rule that leaves it open and no critical or high vulnerability known, has a green box that says restricted both ways',
  'The policy editor fits a laptop or a phone window, and what a policy does not cover is a count that unfolds into a list with a filter',
  'The header shows a green dot while every cluster answers, and words only when one does not',
];
