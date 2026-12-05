'use client';

import Form from 'next/form';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { Choice, sendOnChoice, withAny } from '@/components/frame/FilterChecks';
import { NamespaceChoices } from '@/components/frame/NamespaceChoices';
import type { AccessFilter } from '@/model/access-page';

const GRADES = ['danger', 'warning', 'info'];
const SUBJECT_KINDS = ['ServiceAccount', 'User', 'Group'];

export interface AccessFiltersProps {
  /** The page the form is sent to: the tab shown, of the cluster shown. */
  readonly action: string;
  /** The namespaces the Namespaces dropdown offers, as the tab's model gives them. */
  readonly namespaces: readonly string[];
  readonly chosen: AccessFilter['namespaces'];
  /** The Findings tab's other filters; the Tree has the Namespaces filter alone. */
  readonly findings?: Pick<AccessFilter, 'grade' | 'kind' | 'query'>;
}

/**
 * Access's filters, sent as a GET form to the tab's own URL in `accessFilter`'s parameters, as the Alerts page's are, so
 * a link keeps them and the tab works without scripts (Enter in the search, or the Filter button, sends the form). With
 * scripts, a choice sends it at once, which needs this file on the client.
 */
export function AccessFilters({ action, namespaces, chosen, findings }: AccessFiltersProps) {
  return (
    <Form action={action} className="findings-filters" onChange={sendOnChoice} scroll={false}>
      {findings ? (
        <ChoicePicker summary={`Grade: ${findings.grade ?? 'any'}`} legend="Grade" legendHidden>
          {withAny(GRADES).map((c) => (
            <Choice key={c.value} name="grade" value={c.value} label={c.label} chosen={(findings.grade ?? '') === c.value} />
          ))}
        </ChoicePicker>
      ) : null}
      <NamespaceChoices chosen={chosen} namespaces={namespaces} />
      {findings ? (
        <>
          <ChoicePicker summary={`Subject kind: ${findings.kind ?? 'any'}`} legend="Subject kind" legendHidden>
            {withAny(SUBJECT_KINDS).map((c) => (
              <Choice key={c.value} name="kind" value={c.value} label={c.label} chosen={(findings.kind ?? '') === c.value} />
            ))}
          </ChoicePicker>
          <label className="search">
            Search <input type="search" name="q" defaultValue={findings.query} placeholder="subject, role or rule" />
          </label>
        </>
      ) : null}
      {/* Without scripts a choice sends nothing, and Enter sends the form only from the search, so a button sends it. */}
      <noscript>
        <button type="submit" className="button">
          Filter
        </button>
      </noscript>
    </Form>
  );
}
