import { GrantHints } from '@/components/findings/FindingsState';
import { ACCESS_RULES_LINE } from '@/model/access-page';
import type { refusedOffer } from '@/model/alerts-page';
import type { GrantHint } from '@/server/views';

export interface AccessStateProps {
  /** One line for each of the four kinds netatlas's role refuses. */
  readonly lines: readonly string[];
  readonly hints: readonly GrantHint[];
  readonly offer: ReturnType<typeof refusedOffer>;
}

/**
 * What Access shows while netatlas's role refuses one of the four kinds, in place of every tab: a rule could pass only
 * because the kind refused holds what matches it, so nothing is listed. Each kind refused is a banner, then how a role
 * gets the four kinds: a cluster added on the page is offered its setup first, then the chart's commands.
 */
export function AccessState({ lines, hints, offer }: AccessStateProps) {
  return (
    <>
      {lines.map((line) => (
        <p key={line} className="banner banner-warn">
          {line}
        </p>
      ))}
      <div className="grant-hint">
        <p>{ACCESS_RULES_LINE}</p>
        {offer ? (
          <>
            <p>{offer.sentence}</p>
            {offer.link ? (
              // The overview's Set it up again button, named with its cluster as there.
              <div className="actions">
                <a className="button button-link" href={offer.link.href} aria-label={offer.link.label}>
                  {offer.link.text}
                </a>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      <GrantHints hints={hints} />
    </>
  );
}
