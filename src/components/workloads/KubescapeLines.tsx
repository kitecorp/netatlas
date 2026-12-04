import { GrantHints } from '@/components/findings/FindingsState';
import { FindingsReadAt, ReadAt } from '@/components/map/KubescapeSection';
import type { ClusterSnapshot } from '@/model/types';
import { kubescapeReadAt } from '@/model/workloads-page';
import type { GrantHint } from '@/server/views';

/**
 * Above the Workloads table and the Summary tab's cards, what their cells rest on. While Kubescape does not answer, the
 * cells keep a read that may be hours old, so a line for each source says when it was read. Where a cell says netatlas
 * may not read Kubescape's results or records, the commands that grant the access again follow, as on the Findings page.
 */
export function KubescapeLines({ c, hints }: { c: ClusterSnapshot; hints: readonly GrantHint[] }) {
  const readAt = kubescapeReadAt(c);
  const forbidden = c.findings?.state === 'forbidden' || c.connections?.state === 'forbidden';
  return (
    <>
      {readAt.findings ? (
        <p className="muted findings-lead">
          <FindingsReadAt iso={readAt.findings} />
        </p>
      ) : null}
      {readAt.connections ? (
        <p className="muted findings-lead">
          <ReadAt iso={readAt.connections} />
        </p>
      ) : null}
      {forbidden ? <GrantHints hints={hints} /> : null}
    </>
  );
}
