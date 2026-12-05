// The further objects the rows of Services, Gateway API routes and a cluster's whole list of ways in share, beside the
// builders of exposure.ts and exposure-routes.ts: a Service that is an alias of a host, and a route of many hostnames
// and matches. Production modules give this file types only, so it loads before the rules it feeds exist.
import type { RouteBackendRef, RouteInfo, RouteRule, ServiceInfo } from '../types';
import { backendRef, httpRoute, pathMatch, routeRule, serviceOf, servicePort } from './exposure';

/** The cluster domain the rows of an alias read, Kubernetes' default. */
export const CLUSTER_DOMAIN = 'cluster.local';

/** A Service of type ExternalName on port 80 that is an alias of `host`, kept as the reader keeps its `spec.externalName`. */
export const aliasOf = (namespace: string, name: string, host: string): ServiceInfo =>
  serviceOf(namespace, name, {}, { type: 'ExternalName', headless: true, externalName: true, externalNameHost: host, ports: [servicePort(80)] });

/** `count` hostnames `h0.example.com`, `h1.example.com` and on, in that order. */
export const hostnamesOf = (count: number): string[] => Array.from({ length: count }, (_, i) => `h${i}.example.com`);

/**
 * `rules` rules of `matches` matches each, every match a prefix `/r<rule>/m<match>`, the rules sending to the backends
 * of `backends` in turn: rule 0 to the first, rule 1 to the second and on.
 */
export const manyRules = (rules: number, matches: number, backends: readonly RouteBackendRef[]): RouteRule[] =>
  Array.from({ length: rules }, (_, k) =>
    routeRule(
      [backends[k % backends.length] as RouteBackendRef],
      Array.from({ length: matches }, (_, j) => pathMatch('PathPrefix', `/r${k}/m${j}`)),
    ),
  );

/** The lines a route of `manyRules` followed one by one shows for these hosts: each host, then each rule, then each match. */
export const manyLines = (hosts: readonly string[], rules: number, matches: number): string[] =>
  hosts.flatMap((host) => Array.from({ length: rules }, (_, k) => Array.from({ length: matches }, (_, j) => `${host}/r${k}/m${j}`)).flat());

/** The HTTPRoute `shop/<name>` for these hostnames with these rules, and `over` over that. */
export const routeWithRules = (name: string, hostnames: readonly string[], rules: readonly RouteRule[], over: Partial<RouteInfo> = {}): RouteInfo =>
  httpRoute('shop', name, { hostnames, rules, ...over });

/** The Service `shop/<name>` on port 80 as a route's backend. */
export const shopBackend = (name: string): RouteBackendRef => backendRef('shop', name, 80);
