import { expect, it } from 'vitest';
import { eventsAddress } from './events-address';

it.each<[string, Parameters<typeof eventsAddress>[0], string]>([
  ["every cluster's changes, of the clusters only", {}, '/api/events'],
  ["one cluster's changes with its traffic and findings, since the version the page was rendered from", { cluster: 'atlas-b', traffic: true, findings: true, since: 'f3c1-7' }, '/api/events?cluster=atlas-b&traffic=1&findings=1&since=f3c1-7'],
  ['a page that shows neither traffic nor findings', { cluster: 'atlas-a', traffic: false, findings: false, since: 'f3c1-7' }, '/api/events?cluster=atlas-a&since=f3c1-7'],
  ['a stream opened again, which asks for no version', { cluster: 'atlas-a', traffic: true }, '/api/events?cluster=atlas-a&traffic=1'],
  ["a page that shows a cluster's connections", { cluster: 'atlas-b', connections: true }, '/api/events?cluster=atlas-b&connections=1'],
  ['a page that shows traffic, findings and connections', { cluster: 'atlas-b', traffic: true, findings: true, connections: true }, '/api/events?cluster=atlas-b&traffic=1&findings=1&connections=1'],
  ["a page that shows a cluster's alerts", { cluster: 'atlas-b', alerts: true }, '/api/events?cluster=atlas-b&alerts=1'],
])('the change stream address %#: %s', (_name, live, expected) => expect(eventsAddress(live)).toBe(expected));
