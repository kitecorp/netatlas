import type { ReactNode } from 'react';
import { DocLink, GrantHints } from '@/components/findings/FindingsState';
import { notReadText, STATE_WORDS, type AlertsState as State, type refusedOffer } from '@/model/alerts-page';
import { KUBESCAPE_PAGE } from '@/model/help-links';
import type { GrantHint } from '@/server/views';

export interface AlertsStateProps {
  readonly kind: Exclude<State['kind'], 'table'>;
  readonly cluster: string;
  /** How to grant the log through the chart, this cluster's way first; for a cluster added on the page, the access release's upgrade. */
  readonly hints: readonly GrantHint[];
  /** For a cluster added on the page, the way to grant the log there: setting it up again. */
  readonly offer: ReturnType<typeof refusedOffer>;
}

/** A state's title in its box, warned where netatlas or Kubescape needs a change to show alerts. */
function StateBox({ title, warn = false, children }: { title: string; warn?: boolean; children?: ReactNode }) {
  return (
    <section className={warn ? 'findings-state findings-state-warn' : 'findings-state'} aria-labelledby="alerts-state-title">
      <h2 id="alerts-state-title" className="findings-state-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * What the Alerts page, or a workload's Alerts tab, shows in place of the table while the cluster keeps no alert: why
 * netatlas has none to show. A cluster whose node agents could not be listed and was never read has no state of its
 * own: its banner says it.
 */
export function AlertsState({ kind, cluster, hints, offer }: AlertsStateProps) {
  switch (kind) {
    case 'agents-failed':
      return null;
    case 'not-read':
      return <StateBox title={notReadText(cluster)} />;
    case 'not-installed':
      return (
        <StateBox title={STATE_WORDS['not-installed']}>
          <DocLink href={KUBESCAPE_PAGE}>How to install Kubescape for netatlas</DocLink>
        </StateBox>
      );
    case 'no-agent':
      return <StateBox title={STATE_WORDS['no-agent']} />;
    case 'no-binding':
      return <StateBox title={STATE_WORDS['no-binding']} warn />;
    case 'refused':
      return (
        <StateBox title={STATE_WORDS.refused} warn>
          {/* A cluster added on the page is offered its setup first, then the access release's upgrade, which grants
              the log where such a release was installed before it. */}
          {offer ? (
            <div className="grant-hint">
              <p>{offer.sentence}</p>
              {offer.link ? (
                // The overview's Set it up again button, named with its cluster as there.
                <div className="actions">
                  <a className="button button-link" href={offer.link.href} aria-label={offer.link.label}>
                    {offer.link.text}
                  </a>
                </div>
              ) : null}
            </div>
          ) : null}
          <GrantHints hints={hints} />
        </StateBox>
      );
  }
}
