// Kubescape's results for SHOP, as the findings tests read them, and the variants a test builds from a
// parsed fixture. The fixture files stay as Kubescape wrote them; a variant is a copy with one field changed.
import { findingsData } from '../kubescape';
import noRef from './kubescape/vulnerabilitymanifestsummaries.no-manifest-ref.get.json';
import pgInit from './kubescape/vulnerabilitymanifestsummaries.payments-postgres-istio-init.get.json';
import pgProxy from './kubescape/vulnerabilitymanifestsummaries.payments-postgres-istio-proxy.get.json';
import pgApp from './kubescape/vulnerabilitymanifestsummaries.payments-postgres-no-findings.get.json';
import recApp from './kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json';
import recInit from './kubescape/vulnerabilitymanifestsummaries.shop-recommender-init-container.get.json';
import recProxy from './kubescape/vulnerabilitymanifestsummaries.shop-recommender-istio-proxy.get.json';
import wcssPg from './kubescape/workloadconfigurationscansummaries.payments-postgres.get.json';
import wcssRbac from './kubescape/workloadconfigurationscansummaries.rbac-record.get.json';
import wcssCart from './kubescape/workloadconfigurationscansummaries.shop-cart.get.json';
import wcssRec from './kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';

/**
 * recommender and postgres scanned on both sides (postgres's image with no vulnerability), cart on the
 * configuration side only, frontend on neither; Istio's two containers of both scanned workloads; a result
 * Kubescape could not scan, of a workload SHOP does not hold; and an RBAC record.
 */
export const DATA = findingsData([recApp, recInit, recProxy, pgApp, pgInit, pgProxy, noRef], [wcssRec, wcssPg, wcssCart, wcssRbac]);

type Labelled = { readonly metadata: { readonly labels: Readonly<Record<string, string>> } };

/** The parsed fixture with one label set to `value`. */
export const withLabel = <T extends Labelled>(item: T, label: string, value: string): T => ({
  ...item,
  metadata: { ...item.metadata, labels: { ...item.metadata.labels, [label]: value } },
});

/** The parsed fixture without one label. */
export function withoutLabel(item: Labelled, label: string): unknown {
  const labels = Object.fromEntries(Object.entries(item.metadata.labels).filter(([k]) => k !== label));
  return { ...item, metadata: { ...item.metadata, labels } };
}

/** The parsed fixture under another record name, so two records can share a name across the two sides. */
export function renamed<T extends { readonly metadata: object }>(item: T, name: string): T {
  return { ...item, metadata: { ...item.metadata, name } };
}

/** The parsed fixture stored in another namespace, its labels unchanged. */
export const recordIn = <T extends { readonly metadata: object }>(item: T, namespace: string): T => ({ ...item, metadata: { ...item.metadata, namespace } });

/** The parsed fixture about another workload of the same kind, stored in that workload's namespace as Kubescape stores it. */
export const about = <T extends Labelled>(item: T, namespace: string, name: string): T =>
  recordIn(withLabel(withLabel(item, 'kubescape.io/workload-namespace', namespace), 'kubescape.io/workload-name', name), namespace);

/** The parsed vulnerability summary with the given severities counted as `counts` says, the others as written. */
export const withCounts = <T extends { readonly spec: { readonly severities: Readonly<Record<string, { readonly all: number }>> } }>(item: T, counts: Readonly<Record<string, number>>): T => ({
  ...item,
  spec: { ...item.spec, severities: { ...item.spec.severities, ...Object.fromEntries(Object.entries(counts).map(([severity, all]) => [severity, { all }])) } },
});

type Summarised = { readonly spec: { readonly severities: Readonly<Record<string, object>>; readonly vulnerabilitiesRef: object } };

/**
 * The parsed vulnerability summary as Kubescape writes one with relevancy: each grade given counted under `relevant`
 * as `relevant` says (any value, so a row can give one that is not a number), and the loaded list named `ref`.
 */
export const withLoaded = <T extends Summarised>(item: T, relevant: Readonly<Record<string, unknown>>, ref: { readonly namespace: string; readonly name: string }): T => ({
  ...item,
  spec: {
    ...item.spec,
    severities: { ...item.spec.severities, ...Object.fromEntries(Object.entries(relevant).map(([grade, n]) => [grade, { ...item.spec.severities[grade], relevant: n }])) },
    vulnerabilitiesRef: { ...item.spec.vulnerabilitiesRef, relevant: { ...ref, kind: 'vulnerabilitymanifests' } },
  },
});

type Manifest = Labelled & {
  readonly spec: { readonly metadata: object; readonly payload: { readonly matches: readonly { readonly vulnerability: { readonly id: string } }[] } };
};

/**
 * The parsed vulnerability manifest as Kubescape writes an image's list of loaded packages: the matches whose id is
 * listed, with relevancy, under the filtered context.
 */
export const filtered = <T extends Manifest>(manifest: T, ids: readonly string[]): T =>
  withLabel(
    {
      ...manifest,
      spec: {
        ...manifest.spec,
        metadata: { ...manifest.spec.metadata, withRelevancy: true },
        payload: { ...manifest.spec.payload, matches: manifest.spec.payload.matches.filter((m) => ids.includes(m.vulnerability.id)) },
      },
    },
    'kubescape.io/context',
    'filtered',
  );

type Annotated = { readonly metadata: { readonly annotations: Readonly<Record<string, string>> } };

/** The parsed fixture with one annotation set to `value`. */
export const withAnnotation = <T extends Annotated>(item: T, annotation: string, value: string): T => ({
  ...item,
  metadata: { ...item.metadata, annotations: { ...item.metadata.annotations, [annotation]: value } },
});

/** The parsed fixture without one annotation. */
export function withoutAnnotation(item: Annotated, annotation: string): unknown {
  const annotations = Object.fromEntries(Object.entries(item.metadata.annotations).filter(([k]) => k !== annotation));
  return { ...item, metadata: { ...item.metadata, annotations } };
}

/** The parsed vulnerability summary with another `kubescape.io/status`. */
export const withStatus = <T extends Annotated>(item: T, status: string): T => withAnnotation(item, 'kubescape.io/status', status);
