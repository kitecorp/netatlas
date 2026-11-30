import type { ReactNode } from 'react';

/**
 * One cluster's part of a page that lists every cluster, named by its heading, so that each part is a region of the
 * page. Its heading is of level 2 on a page of its own, and of level 3 inside a part of the page, such as Outbound
 * under the Traffic map.
 */
export function ClusterSection({ cluster, level = 2, children }: { cluster: string; level?: 2 | 3; children: ReactNode }) {
  const Heading = `h${level}` as const;
  return (
    <section className="section" aria-labelledby={`cluster-${cluster}`}>
      <Heading className="cluster-title" id={`cluster-${cluster}`}>
        {cluster}
      </Heading>
      {children}
    </section>
  );
}
