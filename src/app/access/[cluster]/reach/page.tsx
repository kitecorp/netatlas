import type { Metadata } from 'next';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { ReachDrawing } from '@/components/access/ReachDrawing';
import { ReachForm } from '@/components/access/ReachForm';
import type { AccessResult } from '@/model/access-evaluate';
import { accessTabHref } from '@/model/access-page';
import { nothingBinds, reachDrawnText, reachMissing, reachOf, reachOptions, reachStart, type ReachView, stepsOf } from '@/model/access-reach';
import { firstValue } from '@/model/span';
import type { ClusterResources } from '@/model/types';
import { placeReach, reachBoxes } from '@/server/reach-layout';
import { requireSession } from '@/server/signed-in';
import { accessTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return accessTitle('reach', (await params).cluster);
}

/** The drawing's id: a choice sent without scripts opens the page there. */
const REACH_DRAWING = 'reach-drawing';

/**
 * With nothing chosen: the roles no binding names and the accounts pods run as that no binding names. Each is text, not a
 * link to Reach: Reach holds what bindings grant, and nothing binds these.
 */
function NothingBinds({ r, result, cluster }: { r: ClusterResources; result: AccessResult; cluster: string }) {
  const { items, empty, cut, unread } = nothingBinds(r, result, cluster);
  return (
    <section className="section" aria-labelledby="access-nothing-binds">
      <h2 id="access-nothing-binds" className="section-title">
        The subjects and roles nothing binds
      </h2>
      {items.length > 0 ? (
        <ul className="panel-lines">
          {items.map((item) => (
            <li key={`${item.kind} ${item.name}`}>
              <span className="access-name">
                <span className="tree-kind">{item.kind}</span> <span className="mono">{item.name}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {cut === null ? null : <p className="muted">{cut}</p>}
      {empty === null ? null : <p className="empty">{empty}</p>}
      {unread === null ? null : <p className="muted">{unread}</p>}
      <p className="muted">Roles Kubernetes or a cloud provider made are left out.</p>
    </section>
  );
}

/** The drawing, its boxes placed on the server, so a page with no script shows it whole. */
async function Drawing({ view, steps }: { view: ReachView; steps: 1 | 2 | 3 }) {
  const placed = await placeReach(view);
  const name = `What ${view.start} reaches`;
  // A new start or new steps is a new drawing, made afresh rather than moved from the last one's boxes.
  return <ReachDrawing key={`${name} ${steps}`} id={REACH_DRAWING} name={name} boxes={reachBoxes(view, placed)} width={placed.width} height={placed.height} steps={steps} />;
}

/**
 * Access's Reach: what a namespace, a subject or a role the URL names reaches in one to three steps. The page reads the
 * store only; each change of the cluster's resources renders it again.
 */
export default async function AccessReachPage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const address = await searchParams;
  const from = firstValue(address.from) ?? '';
  const steps = stepsOf(firstValue(address.steps));
  const at = accessAt(signedIn, cluster);
  if (at.kind !== 'read') return <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="reach" renderedAt={new Date().toISOString()} />;
  const { options, cut } = reachOptions(at.result);
  // An address that names no start the parser reads (empty, or no kind and name) is nothing chosen.
  const start = reachStart(from);
  const view = start === null ? null : reachOf(at.result, start, steps);
  return (
    <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="reach" renderedAt={new Date().toISOString()}>
      <ReachForm action={accessTabHref(cluster, 'reach')} answer={REACH_DRAWING} options={options} from={from} steps={steps} />
      {cut === null ? null : <p className="muted">{cut}</p>}
      {/* On the page whatever is chosen, so a screen reader announces the count of each new drawing. */}
      <p role="status" className="muted access-status">
        {reachDrawnText(view)}
      </p>
      {start === null ? (
        <NothingBinds r={at.r} result={at.result} cluster={cluster} />
      ) : view === null ? (
        // The start in the words the choices use: it may be a role that exists and that nothing binds.
        <p className="empty">{reachMissing(start, cluster)}</p>
      ) : (
        <Drawing view={view} steps={steps} />
      )}
    </AccessPage>
  );
}
