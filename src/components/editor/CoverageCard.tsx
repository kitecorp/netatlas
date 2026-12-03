import type { Coverage } from '@/model/policies';
import { morePodsWords, podsShown, policyHref } from '@/model/policies';
import { NotCoveredFold } from './NotCoveredFold';

/** The middle of the editor: the policy, what its selector says, the pods it covers now, and who else covers them. */
export function CoverageCard({
  cluster,
  kind,
  namespace,
  name,
  coverage,
  labelledBy,
}: {
  cluster: string;
  kind: string;
  namespace: string;
  name: string;
  coverage: Coverage;
  /** The id of the middle head, which names the card for assistive technology. */
  labelledBy: string;
}) {
  const others = coverage.alsoCoveredBy;
  const pods = podsShown(coverage.pods);
  return (
    <div className="coverage" role="group" aria-labelledby={labelledBy}>
      <div className="coverage-head">
        <div className="coverage-kind">
          {kind} · namespace {namespace}
        </div>
        <b className="coverage-name">{name}</b>
      </div>
      <div className="coverage-part">
        <div className="muted">{coverage.chips.length ? `Covers every pod in ${namespace} that has` : `Covers every pod in ${namespace}`}</div>
        {coverage.chips.length ? (
          <div className="chips">
            {coverage.chips.map((c) => (
              <span key={c} className="chip mono">
                {c}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="coverage-part coverage-divided">
        <b>{coverage.matchLine}</b>
        {pods.shown.length ? <span className="coverage-pods mono">{pods.shown.join('\n')}</span> : null}
        {pods.more ? (
          <details className="coverage-fold coverage-more-pods">
            <summary>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
                <path d="M2.5 4.5 L6 8 L9.5 4.5" />
              </svg>
              {morePodsWords(pods.more)}
            </summary>
            <span className="coverage-pods mono">{coverage.pods.slice(pods.shown.length).join('\n')}</span>
          </details>
        ) : null}
        {coverage.workloadsLine ? <span className="coverage-note">{coverage.workloadsLine}</span> : null}
      </div>
      <NotCoveredFold names={coverage.notCovered} />
      {others.length ? (
        <div className="coverage-note coverage-divided">
          Also covered by{' '}
          {others.map((r, i) => (
            <span key={`${r.kind}/${r.name}`}>
              {i > 0 ? ', ' : null}
              <a href={policyHref(cluster, r)}>{r.name}</a>
              {r.kind === 'AuthorizationPolicy' ? ' (Istio, shown, not edited here)' : null}
            </span>
          ))}
          .
        </div>
      ) : null}
    </div>
  );
}
