import { GrantHints } from '@/components/findings/FindingsState';
import { FindingsReadAt, ReadAt } from '@/components/map/KubescapeSection';
import type { ClusterSnapshot } from '@/model/types';
import { kubescapeReadAt } from '@/model/workloads-page';
import type { GrantHint } from '@/server/views';

export interface KubescapeLinesProps {
  readonly c: ClusterSnapshot;
  readonly hints: readonly GrantHint[];
  /**
   * Whether the page shows the calls Kubescape saw. The Exposure page shows only its findings, and its frame does not
   * render it again when the calls change, so a line on them there would be about nothing on the page and go stale.
   */
  readonly connections?: boolean;
}

/**
 * Above the Workloads table, the Summary tab's cards and the Exposure table, what their cells rest on. While Kubescape
 * does not answer, the cells keep a read that may be hours old, so a line for each source says when it was read. Where a
 * cell says netatlas may not read Kubescape's results or records, the commands that grant the access again follow, as on
 * the Findings page.
 */
export function KubescapeLines({ c, hints, connections = true }: KubescapeLinesProps) {
  const readAt = kubescapeReadAt(c);
  const forbidden = c.findings?.state === 'forbidden' || (connections && c.connections?.state === 'forbidden');
  return (
    <>
      {readAt.findings ? (
        <p className="muted findings-lead">
          <FindingsReadAt iso={readAt.findings} />
        </p>
      ) : null}
      {connections && readAt.connections ? (
        <p className="muted findings-lead">
          <ReadAt iso={readAt.connections} />
        </p>
      ) : null}
      {forbidden ? <GrantHints hints={hints} /> : null}
    </>
  );
}
