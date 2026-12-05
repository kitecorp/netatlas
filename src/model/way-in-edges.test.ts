import { describe, expect, it } from 'vitest';
import { linesTo, waysIn } from './exposure';
import type { WayInLine } from './exposure-types';
import { behindOf, wayIn, wayInLine } from './fixtures/exposure';
import { storefrontBesideUncarriedTcp, storefrontOnTwoTcpServers } from './fixtures/exposure-istio-cases';
import {
  PUBLIC_GW_BALANCER,
  PUBLIC_GW_NODE_PORT,
  REGEX_HOST,
  SHOP_CART,
  STOREFRONT_AT_NODE_PORTS,
  STOREFRONT_HTTP_AT,
  STOREFRONT_ROUTE,
  STOREFRONT_ROUTE_WAITING,
  STOREFRONT_WAITING,
  WEB,
  WEB_LINES,
} from './fixtures/way-in-lines';
import { wayInEdgeText, type WayInEdgeText } from './way-in-edges';

describe("the words of the Internet's line to a workload", () => {
  // The Ingress has no address yet, so its sure line is left out; the line is solid because the external IP is sure,
  // and its label is the first sure address, since the only host line is one netatlas is not sure of.
  it('labels the line with the first address it is sure of, and lists the sure lines, then those it cannot tell', () => {
    expect(wayInEdgeText(WEB_LINES, 'exposure / web', 'web')).toStrictEqual<WayInEdgeText>({
      label: '203.0.113.10, public address',
      title: 'exposure / web from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
      ariaLabel: 'From Internet to web, ways in from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
      cannotTell: false,
    });
  });

  // An address line holds a comma, so the lines are joined by a semicolon.
  it('counts the other sure lines after the first, and joins every line with a semicolon', () => {
    const lines: readonly WayInLine[] = [wayInLine(null, PUBLIC_GW_BALANCER, true), wayInLine(null, PUBLIC_GW_NODE_PORT, true)];
    expect(wayInEdgeText(lines, 'exposure / public-gw', 'public-gw')).toStrictEqual<WayInEdgeText>({
      label: '10.0.0.7, private address and 1 more',
      title: "exposure / public-gw from outside: 10.0.0.7, private address; every node's address, port 30480",
      ariaLabel: "From Internet to public-gw, ways in from outside: 10.0.0.7, private address; every node's address, port 30480",
      cannotTell: false,
    });
  });

  it('draws the thin grey line where every line is one netatlas cannot tell, labelled with the first of them', () => {
    expect(wayInEdgeText([wayInLine(REGEX_HOST, STOREFRONT_ROUTE, false)], 'exposure / web', 'web')).toStrictEqual<WayInEdgeText>({
      label: 'shop.example.com, paths matching a regular expression: cannot tell',
      title: 'exposure / web from outside: cannot tell: shop.example.com, paths matching a regular expression',
      ariaLabel: 'From Internet to web, ways in from outside: cannot tell: shop.example.com, paths matching a regular expression',
      cannotTell: true,
    });
  });

  // Only a way with no address yet keeps a line off the map: a way that writes no address line at all still draws it,
  // named by its object, as a line with neither host nor address reads.
  it('draws the line of a way with no address line at all, labelled with its object', () => {
    const hostNetwork = wayIn({ kind: 'host-network', id: 'host-network/exposure/Deployment/web', namespace: 'exposure', object: 'Pod exposure / web' }, { behind: [behindOf(WEB)] });
    expect(wayInEdgeText([wayInLine(null, hostNetwork, true)], 'exposure / web', 'web')).toStrictEqual<WayInEdgeText>({
      label: 'Pod exposure / web',
      title: 'exposure / web from outside: Pod exposure / web',
      ariaLabel: 'From Internet to web, ways in from outside: Pod exposure / web',
      cannotTell: false,
    });
  });

  // Only a way none of whose address lines is there yet keeps its line off the map: this gateway's load balancer has no
  // address yet, but its node ports take requests today.
  it('draws the line of a way whose first address line is not there yet while another one is', () => {
    expect(wayInEdgeText([wayInLine('shop.example.com/', STOREFRONT_AT_NODE_PORTS, true, STOREFRONT_HTTP_AT)], 'shop / frontend', 'frontend')).toStrictEqual<WayInEdgeText>({
      label: 'shop.example.com/',
      title: 'shop / frontend from outside: shop.example.com/',
      ariaLabel: 'From Internet to frontend, ways in from outside: shop.example.com/',
      cannotTell: false,
    });
  });

  // A way with no address yet takes no request from outside today; the workload's panel lists it instead.
  it.each<[string, readonly WayInLine[]]>([
    ['only a line of a way with no address yet', [wayInLine('shop.example.com/', STOREFRONT_WAITING, true)]],
    // The route's address line names the Service its gateway is reached through after the words; it still has no address.
    ['only a line of an Istio route whose gateway has no address yet', [wayInLine('shop.example.com/recommend', STOREFRONT_ROUTE_WAITING, true)]],
    ['no line', []],
  ])('gives no line for %s', (_case, lines) => {
    expect(wayInEdgeText(lines, 'exposure / web', 'web')).toBe(null);
  });

  // The gateway's load balancer carries port 80 alone, so the tcp route to cart, on the TCP server on 5432, is no way
  // in: the map draws no line from the Internet to cart, though the way is reached on port 80.
  it('gives no line for a workload reached only by a tcp route on a port nothing outside carries', () => {
    expect(wayInEdgeText(linesTo(waysIn(storefrontBesideUncarriedTcp(), 'cluster.local'), SHOP_CART), 'shop / cart', 'cart')).toBe(null);
  });

  // A way of tcp routes alone: the load balancer carries 5432 and not 6379, so the map draws no line to checkout, behind
  // the tcp route on 6379, though the way is reached on 5432.
  it('gives no line for the workload of a tcp route on a port nothing outside carries, beside one on a carried port', () => {
    expect(wayInEdgeText(linesTo(waysIn(storefrontOnTwoTcpServers(), 'cluster.local'), 'shop/Deployment/checkout'), 'shop / checkout', 'checkout')).toBe(null);
  });
});
