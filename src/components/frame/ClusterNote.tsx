import { notReadYet } from '@/model/format';
import { freshness } from '@/model/freshness';
import type { ClusterSnapshot } from '@/model/types';
import { Age } from './Age';
import { LocalTime } from './LocalTime';

/**
 * What a person should do about netatlas's access to a cluster added on the page: the setup's note, then the renewal's,
 * each whether the cluster is live or not. Every signed-in person sees them: one who may not set the cluster up again
 * can tell one who may.
 */
function SetupNote({ c }: { c: ClusterSnapshot }) {
  return (
    <>
      {c.setupNote === undefined ? null : <p className="banner banner-open">{c.setupNote}</p>}
      {c.renewalNote === undefined ? null : <p className="banner banner-open">{c.renewalNote}</p>}
    </>
  );
}

/**
 * What a cluster's data is worth while it is not live: since when and why it does not answer, or that
 * its reader is starting again, and how old the data shown is. Nothing while the cluster is live, but
 * the note of its setup.
 */
export function ClusterNote({ c, renderedAt }: { c: ClusterSnapshot; renderedAt: string }) {
  const f = freshness(c);
  const age = f.kind === 'none' ? null : <Age at={f.at.toISOString()} renderedAt={renderedAt} style="long" />;
  if (c.status.state === 'unreachable') {
    return (
      <>
        <SetupNote c={c} />
        <p className="banner banner-open">
          Unreachable since <LocalTime iso={c.status.since.toISOString()} />: {c.status.reason}. {age ? <>Showing data from {age}.</> : 'No data yet.'}
        </p>
      </>
    );
  }
  if (f.kind !== 'reading' || !age) return <SetupNote c={c} />;
  return (
    <>
      <SetupNote c={c} />
      <p className="banner">
        netatlas is reading {c.name} again. Showing data from {age}.
      </p>
    </>
  );
}

/**
 * What a page of one cluster shows before netatlas has read it once: why it cannot reach it, or that it has not read it
 * yet, after the note of its setup, which says why netatlas never reads a record it may not connect to.
 */
export function ClusterNotRead({ c, renderedAt }: { c: ClusterSnapshot; renderedAt: string }) {
  if (c.status.state === 'unreachable') return <ClusterNote c={c} renderedAt={renderedAt} />;
  return (
    <>
      <SetupNote c={c} />
      <p className="empty">{notReadYet(c.name)}</p>
    </>
  );
}
