import { FocusHeading } from '@/components/frame/FocusHeading';
import { Destination } from '@/components/outbound/Destination';
import { TrafficNote } from '@/components/traffic/TrafficNote';
import { count } from '@/model/format';
import { onlyKubescapeText, type ShortList } from '@/model/outbound';
import { outboundHref } from '@/model/traffic-page';
import type { TrafficNote as Note } from '@/model/traffic-status';

export interface InternetPanelProps {
  readonly cluster: string;
  readonly list: ShortList;
  readonly note: Note;
  /** Whether the cluster's traffic source has given figures; without them there is no list to show. */
  readonly measured: boolean;
  readonly renderedAt: string;
}

/**
 * The panel of the map's Internet node, in the drawer: the short form of Outbound, with the destinations called most,
 * how many destinations the policies name and how many only Kubescape saw, and the way to the whole list, Outbound on
 * the Traffic page, which lists those too. The drawer it sits in is named by its heading already, so it names no landmark
 * of its own: a screen reader would meet the same name twice.
 */
export function InternetPanel({ cluster, list, note, measured, renderedAt }: InternetPanelProps) {
  const outbound = outboundHref(cluster);
  const onlyKubescape = onlyKubescapeText(list);
  return (
    <div className="drawer-fill">
      <div className="drawer-head">
        <FocusHeading className="panel-title" id="panel-title">
          Outside the cluster
        </FocusHeading>
      </div>
      <div className="drawer-body">
        <TrafficNote note={note} renderedAt={renderedAt} />
        {measured ? (
          <section className="panel-section" aria-labelledby="internet-top">
            <h3 className="section-title" id="internet-top">
              Most called, last 5 minutes
            </h3>
            {list.top.length ? (
              <ol className="panel-lines internet-list">
                {list.top.map((t) => (
                  // The short list has one entry per destination text.
                  <li key={t.destination}>
                    <Destination kind={t.kind} text={t.destination} /> <span className="mono">{t.text}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">None.</p>
            )}
          </section>
        ) : null}
        <div className="internet-counts">
          <p className="panel-summary">{count(list.named, 'destination', 'destinations')} named by the policies</p>
          {onlyKubescape ? (
            <a className="internet-count-link" href={outbound}>
              {onlyKubescape}
            </a>
          ) : null}
        </div>
        <a className="button button-link internet-link" href={outbound}>
          Open Outbound on the Traffic page
        </a>
      </div>
    </div>
  );
}
