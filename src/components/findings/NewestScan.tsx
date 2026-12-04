import { LocalTime } from '@/components/frame/LocalTime';
import { StateDot } from '@/components/frame/StateDot';

/**
 * The findings pages' header line: when Kubescape last scanned anything joined to a workload of the cluster. Its
 * dot is filled while Kubescape is read and a ring while the page shows the findings of an earlier read, as the
 * header's Data sources list marks a source that does not answer.
 */
export function NewestScan({ at, live }: { at: string; live: boolean }) {
  return (
    <div className="dot-line findings-scan">
      <StateDot live={live} size={10} />
      <span>
        Kubescape · newest scan <LocalTime iso={at} />
      </span>
    </div>
  );
}
