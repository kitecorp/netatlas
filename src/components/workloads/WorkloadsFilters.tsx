'use client';

import Form from 'next/form';
import { Check, sendOnChoice } from '@/components/frame/FilterChecks';
import { NamespaceChoices } from '@/components/frame/NamespaceChoices';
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
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      <NamespaceChoices chosen={filter.namespaces} namespaces={namespaces} />
      <label className="toggle check-toggle">
        <Check type="checkbox" name="open" value="1" checked={filter.open} />
        Open only
      </label>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="exposed" value="1" checked={filter.exposed} />
        Exposed only
      </label>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="severe" value="1" checked={filter.severe} />
        Critical or high only
      </label>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="alerts" value="1" checked={filter.alerts} />
        With alerts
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
