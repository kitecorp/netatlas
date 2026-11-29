'use client';

import Form from 'next/form';
import { useEffect, useRef, type ChangeEvent, type ReactNode } from 'react';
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

/** A dropdown that works without scripts: a disclosure holding the inputs it names. */
function Dropdown({ summary, legend, children }: { summary: ReactNode; legend: string; children: ReactNode }) {
  return (
    <details className="picker picker-plain">
      <summary>
        {summary}
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
      </summary>
      <fieldset className="picker-menu">
        <legend className="visually-hidden">{legend}</legend>
        {children}
      </fieldset>
    </details>
  );
}

/**
 * A radio or checkbox that starts as the URL chose, and follows a page drawn from another URL (a link, the back
 * button) without being made again: a new input would take the keyboard focus away from the one just used. It
 * stays uncontrolled, so the page works without scripts.
 */
function Check({ type, name, value, checked }: { type: 'radio' | 'checkbox'; name: string; value: string; checked: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.checked = checked;
  }, [checked]);
  return <input ref={ref} type={type} name={name} value={value} defaultChecked={checked} />;
}

/** One radio of a dropdown. */
function Choice({ name, value, label, chosen }: { name: string; value: string; label: string; chosen: boolean }) {
  return (
    <label className="picker-check">
      <Check type="radio" name={name} value={value} checked={chosen} />
      {label}
    </label>
  );
}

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
  // Typing in the search sends nothing until Enter; every other input is a choice.
  const onChange = (e: ChangeEvent<HTMLFormElement>) => {
    if (e.target instanceof HTMLInputElement && e.target.type !== 'search') e.currentTarget.requestSubmit();
  };
  const chosen = filter.namespaces ?? [];
  return (
    <Form action={action} className="findings-filters" onChange={onChange} scroll={false}>
      {other ? <input type="hidden" name="tab" value="other" /> : null}
      <Dropdown summary={chosen.length ? `Namespaces: ${chosen.join(', ')}` : 'Namespaces'} legend="Namespaces">
        {namespaces.map((n) => (
          <label key={n} className="picker-check">
            <Check type="checkbox" name="ns" value={n} checked={chosen.includes(n)} />
            <span className="mono">{n}</span>
          </label>
        ))}
      </Dropdown>
      <Dropdown summary={`Lowest severity: ${filter.severity ?? 'any'}`} legend="Lowest severity">
        {SEVERITY_CHOICES.map((c) => (
          <Choice key={c.value} name="severity" value={c.value} label={c.label} chosen={(filter.severity ?? '') === c.value} />
        ))}
      </Dropdown>
      {other ? null : (
        <>
          <Dropdown summary={`In: ${SIDE_CHOICES.find((c) => c.side === filter.side)?.label ?? ''}`} legend="In">
            {SIDE_CHOICES.map((c) => (
              <Choice key={c.side} name="side" value={c.value} label={c.label} chosen={c.side === filter.side} />
            ))}
          </Dropdown>
          <label className="toggle check-toggle">
            <Check type="checkbox" name="open" value="1" checked={filter.open} />
            Open only
          </label>
          <label className="toggle check-toggle">
            <Check type="checkbox" name="scanned" value="1" checked={filter.scanned} />
            Scanned only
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
