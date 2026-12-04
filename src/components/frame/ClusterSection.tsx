import type { ReactNode } from 'react';

/**
 * One cluster's part of a page that lists every cluster, named by its heading, so that each part is a region of the
 * page. The header's title is the page's only heading of level 1, so a cluster's heading is of level 2.
 */
export function ClusterSection({ cluster, children }: { cluster: string; children: ReactNode }) {
  return (
    <section className="section" aria-labelledby={`cluster-${cluster}`}>
      <h2 className="cluster-title" id={`cluster-${cluster}`}>
        {cluster}
      </h2>
      {children}
    </section>
  );
}
