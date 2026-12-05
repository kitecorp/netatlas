'use client';

import Form from 'next/form';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { Check, sendOnChoice } from '@/components/frame/FilterChecks';
import { NamespaceChoices } from '@/components/frame/NamespaceChoices';
import type { ExposureFilter } from '@/model/exposure-page';
import { WAY_IN_KINDS } from '@/model/exposure-types';

export interface ExposureFiltersProps {
  /** The page the form is sent to: the cluster's Exposure page. */
  readonly action: string;
  readonly filter: ExposureFilter;
  /** The namespaces of the ways in, which the Namespaces dropdown offers. */
  readonly namespaces: readonly string[];
  /**
   * The Kind of way in dropdown's summary (`kindsSummary`), made on the server: importing it here would bring the whole
   * page model, and the Workloads model under it, into the browser's bundle.
   */
  readonly kindsLabel: string;
}

/**
 * The Exposure page's filters, sent as a GET form to the page's own URL in `exposureFilter`'s parameters, as the
 * Workloads page's are, so a link keeps them and the page works without scripts (Enter in the search, or the Filter
 * button, sends the form). With scripts, a choice sends it at once, which needs this file on the client.
 */
export function ExposureFilters({ action, filter, namespaces, kindsLabel }: ExposureFiltersProps) {
  const kinds = filter.kinds ?? [];
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      <NamespaceChoices chosen={filter.namespaces} namespaces={namespaces} />
      <ChoicePicker summary={kindsLabel} legend="Kind of way in" legendHidden>
        {WAY_IN_KINDS.map((k) => (
          <label key={k.kind} className="picker-check">
            <Check type="checkbox" name="kind" value={k.kind} checked={kinds.includes(k.kind)} />
            {k.label}
          </label>
        ))}
      </ChoicePicker>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="open" value="1" checked={filter.open} />
        Open only
      </label>
      <label className="search">
        Search <input type="search" name="q" defaultValue={filter.query} />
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
