import { GrantHints } from '@/components/findings/FindingsState';
import type { refusedOffer } from '@/model/alerts-page';
import type { GrantHint } from '@/server/views';

export interface RefusedGrantProps {
  /** How to grant the log through the chart, this cluster's way first; for a cluster added on the page, the access release's upgrade. */
  readonly hints: readonly GrantHint[];
  /** For a cluster added on the page, the way to grant the log there: setting it up again. */
  readonly offer: ReturnType<typeof refusedOffer>;
}

/**
 * The commands that grant the node agent's log again: in the refused state's box while the cluster keeps no alert, and
 * under the notes while it keeps some, where the refused state is a note. One block for both, so they never differ.
 */
export function RefusedGrant({ hints, offer }: RefusedGrantProps) {
  return (
    <>
      {/* A cluster added on the page is offered its setup first, then the access release's upgrade, which grants the
          log where such a release was installed before it. */}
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
    </>
  );
}
