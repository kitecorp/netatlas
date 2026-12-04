'use client';

import Form from 'next/form';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { Check, sendOnChoice } from '@/components/frame/FilterChecks';
import type { WorkloadsFilter } from '@/model/workloads-page';

export interface WorkloadsFiltersProps {
  /** The page the form is sent to: the cluster's workloads. */
  readonly action: string;
  readonly filter: WorkloadsFilter;
  /** The namespaces that run a workload, which the Namespaces dropdown offers. */
  readonly namespaces: readonly string[];
}

/**
 * The Workloads page's filters, sent as a GET form to the page's own URL in `workloadsFilter`'s parameters, as the
 * Findings page's are, so a link keeps them and the page works without scripts (Enter in the search, or the Filter
 * button, sends the form). With scripts, a choice sends it at once.
 */
export function WorkloadsFilters({ action, filter, namespaces }: WorkloadsFiltersProps) {
  const chosen = filter.namespaces ?? [];
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      <ChoicePicker summary={chosen.length ? `Namespaces: ${chosen.join(', ')}` : 'Namespaces'} legend="Namespaces" legendHidden>
        {namespaces.map((n) => (
          <label key={n} className="picker-check">
            <Check type="checkbox" name="ns" value={n} checked={chosen.includes(n)} />
            <span className="mono">{n}</span>
          </label>
        ))}
      </ChoicePicker>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="open" value="1" checked={filter.open} />
        Open only
      </label>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="severe" value="1" checked={filter.severe} />
        Critical or high only
      </label>
      <label className="search">
        Search <input type="search" name="q" defaultValue={filter.query} placeholder="workload name" />
      </label>
      {/* Without scripts a choice sends nothing, and Enter sends the form only from the search, so a button sends it. */}
      <noscript>
        <button type="submit" className="button">
          Filter
        </button>
      </noscript>
    </Form>
  );
}
