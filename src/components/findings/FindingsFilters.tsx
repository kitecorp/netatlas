'use client';

import Form from 'next/form';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { Check, Choice, sendOnChoice } from '@/components/frame/FilterChecks';
import type { FindingsFilter } from '@/model/findings';

const SEVERITY_CHOICES = [
  { value: '', label: 'any' },
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
  { value: 'critical', label: 'critical' },
] as const;

/** `both` is the default, sent as an empty value as `any` is. */
const SIDE_CHOICES: readonly { readonly side: FindingsFilter['side']; readonly value: string; readonly label: string }[] = [
  { side: 'both', value: '', label: 'both sides' },
  { side: 'vulnerabilities', value: 'vulnerabilities', label: 'vulnerabilities' },
  { side: 'controls', value: 'controls', label: 'failed controls' },
];

export interface FindingsFiltersProps {
  /** The page the form is sent to: the cluster's findings. */
  readonly action: string;
  readonly filter: FindingsFilter;
  /** Every namespace of the cluster, which the Namespaces dropdown offers. */
  readonly namespaces: readonly string[];
}

/**
 * The findings page's filters, sent as a GET form to the page's own URL in `findingsFilter`'s parameters, so
 * a link keeps them and the page works without scripts (Enter in the search, or the Filter button, sends the
 * form). With scripts, a choice sends it at once. The Other resources tab keeps only the filters `otherRows` reads.
 */
export function FindingsFilters({ action, filter, namespaces }: FindingsFiltersProps) {
  const other = filter.tab === 'other';
  const chosen = filter.namespaces ?? [];
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      {other ? <input type="hidden" name="tab" value="other" /> : null}
      <ChoicePicker summary={chosen.length ? `Namespaces: ${chosen.join(', ')}` : 'Namespaces'} legend="Namespaces" legendHidden>
        {namespaces.map((n) => (
          <label key={n} className="picker-check">
            <Check type="checkbox" name="ns" value={n} checked={chosen.includes(n)} />
            <span className="mono">{n}</span>
          </label>
        ))}
      </ChoicePicker>
      <ChoicePicker summary={`Lowest severity: ${filter.severity ?? 'any'}`} legend="Lowest severity" legendHidden>
        {SEVERITY_CHOICES.map((c) => (
          <Choice key={c.value} name="severity" value={c.value} label={c.label} chosen={(filter.severity ?? '') === c.value} />
        ))}
      </ChoicePicker>
      {other ? null : (
        <>
          <ChoicePicker summary={`In: ${SIDE_CHOICES.find((c) => c.side === filter.side)?.label ?? ''}`} legend="In" legendHidden>
            {SIDE_CHOICES.map((c) => (
              <Choice key={c.side} name="side" value={c.value} label={c.label} chosen={c.side === filter.side} />
            ))}
          </ChoicePicker>
          <label className="toggle check-toggle">
            <Check type="checkbox" name="open" value="1" checked={filter.open} />
            Open only
          </label>
          <label className="toggle check-toggle">
            <Check type="checkbox" name="scanned" value="1" checked={filter.scanned} />
            Scanned only
          </label>
          <label className="toggle check-toggle">
            <Check type="checkbox" name="loaded" value="1" checked={filter.loaded} />
            Only in loaded packages
          </label>
        </>
      )}
      <label className="search">
        Search <input type="search" name="q" defaultValue={filter.query} {...(other ? {} : { placeholder: 'workload name' })} />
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
