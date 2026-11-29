import { expect, it } from 'vitest';
import { wrappedLines } from './map-text';

// 158 px, a box's inner width, holds 21 characters of 12 px JetBrains Mono (7.2 px each). A line breaks after a space
// or a hyphen when the next piece does not fit, and a piece longer than a line is cut at the width. A space a line
// breaks at stays at that line's end, so the lines joined are the text.
it.each<[string, string, number, readonly string[]]>([
  ['a text that fits', 'may call anything', 0, ['may call anything']],
  ['a text one character too long, with a space to break at', 'may call anything here', 0, ['may call anything ', 'here']],
  ['any caller', 'any caller', 0, ['any caller']],
  ['an empty text', '', 0, []],
  // The open and vulnerable mark's 12 px dot leaves its first line 20 characters.
  ['a first line shortened by a dot', 'open and vulnerable x', 12, ['open and vulnerable ', 'x']],
  // The cut piece's first line holds 20 characters, so the 21st, `u`, starts the next line.
  ['a first piece longer than an indented first line', 'abcdefghijklmnopqrstu', 12, ['abcdefghijklmnopqrst', 'u']],
  // atlas-b's local-path-provisioner: 22 characters, one more than a line holds.
  ['a name one character longer than a line', 'local-path-provisioner', 0, ['local-path-', 'provisioner']],
  // Left to wrap it, the browser broke it after each hyphen onto three lines, where the server counted two.
  ['a name that breaks after each hyphen', 'argocd-applicationset-controller', 0, ['argocd-', 'applicationset-', 'controller']],
  ['a name that just fits its line', 'recommender-v2-canary', 0, ['recommender-v2-canary']],
  ['a name of 30 characters with no hyphen', 'ordersreconciliationworkerpool', 0, ['ordersreconciliationw', 'orkerpool']],
  ['a name whose piece before a hyphen is longer than a line', 'externalsecretsoperator-webhook', 0, ['externalsecretsoperat', 'or-webhook']],
  // Our rule, not the browser's: the browser keeps a hyphen with the digit after it, and these lines break there as after any hyphen.
  ['a hyphen before a digit', 'inventory-reconciler-2025', 0, ['inventory-reconciler-', '2025']],
  // The line under a workload the Traffic map saw that no longer runs: the browser drew it on three lines, where the server counted two.
  ['a namespace that breaks after a hyphen', 'external-secrets-system · not running now', 0, ['external-secrets-', 'system · not running ', 'now']],
  // recommender-deny's mark, which the journeys read whole from the box's text.
  ['a mark that names a policy', 'any caller recommender-deny does not refuse', 0, ['any caller ', 'recommender-deny does ', 'not refuse']],
])('the lines a text is drawn on %#: %s', (_n, text, indent, expected) => expect(wrappedLines(text, 158, indent)).toStrictEqual(expected));
