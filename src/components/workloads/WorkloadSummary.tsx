import { Figures } from '@/components/frame/Figures';
import { LOADED_LEGEND } from '@/model/loaded';
import type { SummaryCard } from '@/model/workloads-page';

/** The Summary tab: the workload's row of the Workloads list as cards, then what Loaded means. */
export function WorkloadSummary({ cards }: { cards: readonly SummaryCard[] }) {
  return (
    <>
      <Figures figures={cards.map((c) => ({ label: c.label, value: c.value, notes: c.note === null ? [] : [{ text: c.note }] }))} />
      <p className="muted findings-lead">{LOADED_LEGEND}</p>
    </>
  );
}
