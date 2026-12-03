'use client';

import { useId, useState } from 'react';
import { FILTER_FROM, matchingNames, notCoveredSummary } from '@/model/policies';

/**
 * The workloads of the policy's namespace that it covers none of, as a count that unfolds into a list. A namespace may
 * hold dozens, which a sentence of names made too long to read; past twelve names a filter finds one.
 */
export function NotCoveredFold({ names }: { names: readonly string[] }) {
  const [filter, setFilter] = useState('');
  const fieldId = useId();
  const summary = notCoveredSummary(names.length);
  if (summary === undefined) return null;
  const filterable = names.length > FILTER_FROM;
  const shown = filterable ? matchingNames(names, filter) : names;
  return (
    <details className="coverage-fold coverage-divided">
      <summary>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
        {summary}
      </summary>
      {filterable ? (
        <>
          <label className="visually-hidden" htmlFor={fieldId}>
            Filter the workloads not covered
          </label>
          <input id={fieldId} type="search" className="coverage-filter" placeholder="Filter" autoComplete="off" spellCheck={false} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </>
      ) : null}
      {shown.length ? (
        // A list that scrolls takes the focus, so a keyboard can scroll it too. The role is said again because Safari
        // drops it from a list drawn without bullets.
        <ul role="list" className="coverage-list" aria-label="Workloads not covered" tabIndex={shown.length > FILTER_FROM ? 0 : undefined}>
          {shown.map((name, i) => (
            // Two kinds of workload may share a name, so the place keeps each key apart.
            <li key={`${i}:${name}`}>{name}</li>
          ))}
        </ul>
      ) : (
        <p className="coverage-empty">No workload matches.</p>
      )}
    </details>
  );
}
