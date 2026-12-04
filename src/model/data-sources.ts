/** One line of where the data comes from: its words, and whether any of its sources answers. */
export interface SourceLine {
  readonly label: string;
  readonly live: boolean;
}

/**
 * The lines of the header's Data sources list. The Kubernetes API comes first, since every page reads it. Prometheus
 * has a line only where a cluster names one, so no one is shown a source they never set up. Kubescape always has its
 * line, even at 0, since the Findings pages read it on every cluster.
 */
export function dataSourceLines(reachable: number, clusters: number, traffic: SourceLine | undefined, findings: SourceLine): readonly SourceLine[] {
  return [{ label: `Kubernetes API, ${reachable} of ${clusters}`, live: reachable > 0 }, ...(traffic ? [traffic] : []), findings];
}
