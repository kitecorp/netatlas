import type { SignedIn } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { frameOf } from '@/server/views';
import { Frame, type FrameProps } from './Frame';
import type { View } from './Nav';

export interface ChooseClusterProps {
  readonly signedIn: SignedIn;
  readonly view: View;
  readonly title: string;
  /** What the page asks for, such as `Choose a cluster to see its map.` */
  readonly ask: string;
  readonly search?: FrameProps['search'];
  readonly renderedAt: string;
}

/** A link to the view of each cluster, in the registry's order, for a page that asks for one. */
export function ClusterLinks({ view, names }: { view: View; names: readonly string[] }) {
  return (
    <ul className="plain-list">
      {names.map((name) => (
        <li key={name}>
          <a className="mono" href={`/${view}/${encodeURIComponent(name)}`}>
            {name}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The page of a view that shows one cluster at a time, with All clusters chosen: it asks for one, linking each. */
export function ChooseCluster({ signedIn, view, title, ask, search, renderedAt }: ChooseClusterProps) {
  const { names } = frameOf(getStore(signedIn));
  return (
    <Frame signedIn={signedIn} view={view} title={title} {...(search ? { search } : {})} renderedAt={renderedAt}>
      <main className="page">
        <p>{ask}</p>
        <ClusterLinks view={view} names={names} />
      </main>
    </Frame>
  );
}
