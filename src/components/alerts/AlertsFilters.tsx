'use client';

import Form from 'next/form';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { Check, Choice, sendOnChoice } from '@/components/frame/FilterChecks';
import { NamespaceChoices } from '@/components/frame/NamespaceChoices';
import type { AlertsFilter, AlertsView } from '@/model/alerts-page';

export interface AlertsFiltersProps {
  /** The page the form is sent to: the Alerts page of the cluster shown, or of every cluster. */
  readonly action: string;
  readonly filter: AlertsFilter;
  /** The namespaces, rule IDs and severities the dropdowns offer, from the alerts kept and the rules read. */
  readonly options: AlertsView['options'];
}

/** The choices of a dropdown, `any` first, sent as an empty value so the filter takes its default. */
const withAny = (values: readonly string[]): readonly { readonly value: string; readonly label: string }[] => [{ value: '', label: 'any' }, ...values.map((v) => ({ value: v, label: v }))];

/**
 * The Alerts page's filters, sent as a GET form to the page's own URL in `alertsFilter`'s parameters, as the Exposure
 * page's are, so a link keeps them and the page works without scripts (Enter in the search, or the Filter button, sends
 * the form). With scripts, a choice sends it at once, which needs this file on the client.
 */
export function AlertsFilters({ action, filter, options }: AlertsFiltersProps) {
  const rule = filter.rule ?? '';
  const severity = filter.severity === null ? '' : String(filter.severity);
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      <NamespaceChoices chosen={filter.namespaces} namespaces={options.namespaces} />
      <ChoicePicker summary={`Rule: ${filter.rule ?? 'any'}`} legend="Rule" legendHidden>
        {withAny(options.rules).map((c) => (
          <Choice key={c.value} name="rule" value={c.value} label={c.label} chosen={rule === c.value} />
        ))}
      </ChoicePicker>
      <ChoicePicker summary={`Lowest severity: ${filter.severity ?? 'any'}`} legend="Lowest severity" legendHidden>
        {withAny(options.severities.map(String)).map((c) => (
          <Choice key={c.value} name="severity" value={c.value} label={c.label} chosen={severity === c.value} />
        ))}
      </ChoicePicker>
      <label className="toggle check-toggle">
        <Check type="checkbox" name="open" value="1" checked={filter.open} />
        Open only
      </label>
      <label className="search">
        Search <input type="search" name="q" defaultValue={filter.query} placeholder="workload, rule or process" />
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
