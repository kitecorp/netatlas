import { ACCESS_TABS, type AccessTab } from './access-page';
import { workloadText } from './format';
import { viewName, type View } from './menu';

/**
 * A page's title: what its address names, from the narrowest part to the widest, then netatlas. It never holds a
 * filter or a search, so a filter or a live refresh leaves it as it was, and Next's route announcer, which speaks a
 * changed title, stays quiet then. The parts are text: the page escapes them when it renders the title.
 */
export const pageTitle = (parts: readonly string[]): string => [...parts, 'netatlas'].join(' · ');

/** A policy's page: the kind as Kubernetes names it, the namespace unless the kind has none, the name, the cluster. */
export const policyTitle = (
  kind: 'NetworkPolicy' | 'AuthorizationPolicy' | 'CiliumNetworkPolicy' | 'CiliumClusterwideNetworkPolicy',
  cluster: string,
  namespace: string | null,
  name: string,
): string => pageTitle([`${kind} ${namespace === null ? name : workloadText(namespace, name)}`, cluster]);

/** How far the address was looked up: a cluster not read yet cannot tell whether it runs the workload the address names. */
export type Lookup = 'read' | 'not-read';

/**
 * A workload's tab (`tab` its label, null for the Summary), the workload, then its cluster. While the cluster is not read
 * the address may name no workload, so none of its text goes in the title.
 */
export const workloadPageTitle = (lookup: Lookup, tab: string | null, cluster: string, namespace: string, name: string): string =>
  pageTitle([...(tab === null ? [] : [tab]), ...(lookup === 'read' ? [workloadText(namespace, name)] : []), cluster]);

/** The page of the NetworkPolicy Kubescape suggests for a workload, named as its heading names it once the workload is found. */
export const suggestionTitle = (lookup: Lookup, cluster: string, namespace: string, name: string): string =>
  pageTitle([lookup === 'read' ? `Suggested NetworkPolicy for ${workloadText(namespace, name)}` : 'Suggested NetworkPolicy', cluster]);

/** A view of every cluster, or of one: the view's name, then the cluster. */
export const viewTitle = (view: View, cluster?: string): string => pageTitle([viewName(view), ...(cluster === undefined ? [] : [cluster])]);

/**
 * One of Access's tabs: the tab's label, Access, then the cluster. The Overview tab is the page of the cluster itself,
 * so it carries the Access view's title.
 */
export const accessTabTitle = (tab: AccessTab, cluster: string): string =>
  tab === 'overview' ? viewTitle('access', cluster) : pageTitle([ACCESS_TABS.find((t) => t.tab === tab)?.label ?? tab, viewName('access'), cluster]);

/** Findings' two tabs are two addresses, so each has its own title, in the form the Access tabs use. */
export const findingsTitle = (tab: 'workloads' | 'other', cluster: string): string => pageTitle([...(tab === 'other' ? ['Other resources'] : []), viewName('findings'), cluster]);
