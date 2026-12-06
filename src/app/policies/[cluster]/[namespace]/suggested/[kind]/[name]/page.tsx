import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Editor } from '@/components/editor/Editor';
import { GrantHints } from '@/components/findings/FindingsState';
import { NoteText, Timed } from '@/components/map/KubescapeSection';
import { PolicyFrame } from '@/components/policies/PolicyFrame';
import { SuggestedYaml } from '@/components/suggestion/SuggestedYaml';
import { connectionsNote, shownRecords } from '@/model/connections-note';
import { resourcesForEditor } from '@/model/editor-resources';
import { notReadYet, workloadText } from '@/model/format';
import { clusterGraph, type ClusterGraph, type WorkloadNode } from '@/model/graph';
import { offersNetatlasAccount } from '@/model/netatlas-account';
import { observedModel, workloadProfiles } from '@/model/observed';
import { suggestionTitle } from '@/model/page-title';
import { coverage } from '@/model/policies';
import { sourceSentence, suggestionKey, suggestionName, suggestionOf, type GeneratedRead } from '@/model/suggestion';
import { tokenDestination } from '@/model/token-destination';
import { measuredPairs } from '@/model/traffic';
import type { ClusterResources, ClusterSnapshot } from '@/model/types';
import { detailsOf } from '@/server/findings-details';
import { serverSettings } from '@/server/settings';
import { requireSession, type SignedIn } from '@/server/signed-in';
import { getStore, type ClusterEntry } from '@/server/store';
import { grantHint, RELEASE_VERSIONS, snapshotOf, tokenHint } from '@/server/views';

export const dynamic = 'force-dynamic';

type Route = { cluster: string; namespace: string; kind: string; name: string };

type SuggestionAt =
  | { readonly kind: 'not-read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot }
  | { readonly kind: 'read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot; readonly r: ClusterResources; readonly g: ClusterGraph; readonly node: WorkloadNode };

/**
 * The cluster and the workload the address names, looked up once for the title and the page: a cluster the registry
 * does not list, or a workload a cluster read does not run, is a 404 before any text of the address reaches a title. A
 * cluster not read yet cannot tell, so its page says so and its title leaves the workload out.
 */
function suggestionAt(signedIn: SignedIn, route: Route): SuggestionAt {
  const store = getStore(signedIn);
  const entry = store?.clusters.get(route.cluster);
  const c = store ? snapshotOf(store, route.cluster) : undefined;
  if (!entry || !c) notFound();
  const r = c.resources;
  if (!r) return { kind: 'not-read', entry, c };
  const g = clusterGraph(r);
  // The address writes the kind in lower case, as Kubescape names the suggestion.
  const node = g.namespaces.flatMap((n) => n.workloads).find((w) => w.namespace === route.namespace && w.kind.toLowerCase() === route.kind.toLowerCase() && w.name === route.name);
  if (!node) notFound();
  return { kind: 'read', entry, c, r, g, node };
}

export async function generateMetadata({ params }: { params: Promise<Route> }): Promise<Metadata> {
  const route = await params;
  const at = suggestionAt(await requireSession(), route);
  return { title: suggestionTitle(at.kind, route.cluster, route.namespace, route.name) };
}

/** The page shows no map, so no namespace is hidden from the record it reads. */
const NONE_HIDDEN: ReadonlySet<string> = new Set();

/** The way back to the Policies view, whose `Suggested by Kubescape` lists this suggestion, and the page's title. */
function Head({ cluster, namespace, name }: { cluster: string; namespace: string; name: string }) {
  return (
    <div className="workload-head">
      <a className="back-link" href={`/policies/${encodeURIComponent(cluster)}`}>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
          <path d="M7.5 2.5 L4 6 L7.5 9.5" />
        </svg>
        Suggested by Kubescape
      </a>
      {/* The header's Policies is the page's one h1; the suggestion heads this part of it. */}
      <h2 className="workload-title">Suggested NetworkPolicy for {workloadText(namespace, name)}</h2>
    </div>
  );
}

/**
 * The NetworkPolicy Kubescape suggests for one workload. The page asks Kubescape's storage for it when it renders, which
 * builds it from every profile of the workload, an earlier version's too, so the reader keeps it while they stay as they
 * are (suggestionKey). Offered, it opens the editor in create mode under the sentence that says what it was built from
 * and the banners of the record's state; not offered, its reason stands in that place, over the policy's YAML when
 * Kubescape gave one. Each change of the records Kubescape saw renders it again.
 */
export default async function SuggestionPage({ params }: { params: Promise<Route> }) {
  const signedIn = await requireSession();
  const route = await params;
  const { cluster, namespace } = route;
  const at = suggestionAt(signedIn, route);
  const { entry, c } = at;
  const renderedAt = new Date().toISOString();
  if (at.kind === 'not-read') {
    return (
      <PolicyFrame signedIn={signedIn} c={c} connections renderedAt={renderedAt}>
        <p className="empty">{notReadYet(cluster)}</p>
      </PolicyFrame>
    );
  }
  const { r, g, node } = at;
  const head = <Head cluster={cluster} namespace={namespace} name={node.name} />;
  const note = connectionsNote(c, RELEASE_VERSIONS);
  const records = shownRecords(c, note);
  if (note.kind === 'none' || !records) {
    return (
      <PolicyFrame signedIn={signedIn} c={c} connections renderedAt={renderedAt}>
        {head}
        {note.kind === 'none' ? (
          <>
            <p className="banner banner-warn">
              <NoteText note={note} />
            </p>
            {note.grant ? <GrantHints hints={grantHint(entry.config, serverSettings().mode)} /> : null}
          </>
        ) : null}
      </PolicyFrame>
    );
  }
  const observed = observedModel(r, g, records, NONE_HIDDEN).workloads.get(node.id);
  // The model holds a record, or the lack of one, for every workload of the graph.
  if (!observed) notFound();
  const profiles = workloadProfiles(r, g, records, node.id);
  const workload = { namespace, kind: node.kind, name: node.name };
  // A GET of a Kubescape that does not answer would wait out its time limit, so none is made while the records shown are the last ones read.
  const reader = detailsOf(signedIn, cluster);
  const read: GeneratedRead =
    reader && c.connections?.state === 'read' ? await reader.generatedPolicy(namespace, suggestionName(node.kind, node.name), suggestionKey(profiles)) : { kind: 'failed' };
  const suggestion = suggestionOf(read, observed, workload, profiles.current);
  if (suggestion.offer.kind === 'not-offered') {
    return (
      <PolicyFrame signedIn={signedIn} c={c} connections renderedAt={renderedAt}>
        {head}
        <p className="banner banner-warn">
          <Timed text={suggestion.offer.reason} until={observed.state.kind === 'still-learning' ? observed.state.until : null} />
        </p>
        {/* Without a suggestion read, the policy holds no rule of Kubescape's, so there is no YAML to show. */}
        {read.kind === 'read' ? <SuggestedYaml policy={suggestion.policy} /> : null}
      </PolicyFrame>
    );
  }
  const source = sourceSentence(observed);
  return (
    <PolicyFrame signedIn={signedIn} c={c} connections renderedAt={renderedAt}>
      {head}
      {source ? <p className="muted workload-open">{source}</p> : null}
      {suggestion.offer.banners.map((b) => (
        <p key={b} className="banner banner-warn">
          {b}
        </p>
      ))}
      <Editor
        cluster={cluster}
        policy={suggestion.policy}
        coverage={coverage(suggestion.policy, r)}
        tokenHint={tokenHint(entry.config)}
        // The store's entry, which the create's write reads its cluster from (applyDepsFor), so the line names the server the token is sent to.
        tokenGoesTo={tokenDestination(entry.config)}
        reachable={c.status.state === 'reachable'}
        offersNetatlas={offersNetatlasAccount(serverSettings().mode, signedIn.writes)}
        create={{
          workload: { id: node.id, namespace, name: node.name },
          resources: resourcesForEditor(r),
          observed,
          measured: c.traffic ? measuredPairs(r, c.traffic) : null,
          suggestion: { names: suggestion.names, earlierOnly: suggestion.earlierOnly },
          existing: r.networkPolicies.filter((p) => p.metadata.namespace === namespace).map((p) => p.metadata.name),
        }}
      />
    </PolicyFrame>
  );
}
